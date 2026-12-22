<script lang="ts">
  import { onMount, onDestroy } from "svelte";
  import {
    RotateCcw,
    RotateCw,
    ZoomIn,
    ZoomOut,
    AlignHorizontalSpaceAround,
    Download,
    Loader2,
  } from "@lucide/svelte";
  import * as m from "#lib/paraglide/messages.js";
  import { saveAttachmentNatively } from "#lib/utils/attachment-download.js";
  import { toDisplayableImageFromBlob, mimeTypeForFilename } from "#lib/utils/image-decode.js";
  import {
    type AttachmentSource,
    attachmentSourceToBlob,
  } from "#lib/utils/mail/attachment-source.js";
  import { disabledHeicExtension } from "#lib/utils/heic-support.js";
  import "#lib/styles/viewer-toolbar.css";
  import { toast } from "svelte-sonner";
  import AttachmentPreviewError from "#lib/components/AttachmentPreviewError.svelte";
  import { isAttachmentRef } from "#lib/utils/mail/attachment-source.js";
  import { OpenAttachmentExternal, OpenImage } from "#lib/wailsjs/go/main/App.js";

  interface Props {
    /** Attachment reference (raw bytes via AssetServer) or base64 data. */
    source: AttachmentSource;
    filename: string;
  }

  let { source, filename }: Props = $props();

  let rotation = $state(0);
  let scale = $state(1);
  let translateX = $state(0);
  let translateY = $state(0);
  let imgElement = $state<HTMLImageElement>();
  let containerElement = $state<HTMLDivElement>();

  let displaySrc = $state("");
  let decoding = $state(true);
  let decodeError = $state("");
  /** Cause shown on the error screen; undefined keeps its generic text. */
  let errorCause = $state<string>();
  /** Set only for HEIC/HEIF or mislabeled TIFF: the converted JPEG to offer on download,
   *  since most systems can't open the original format directly. */
  let downloadOverride: { base64: string; filename: string } | undefined;
  /** Object URL backing displaySrc (native formats), revoked on destroy. */
  let objectUrl: string | null = null;
  let destroyed = false;

  let isDragging = false;
  let startX = 0;
  let startY = 0;

  onMount(async () => {
    // HEIC/HEIF turned off in Settings: say so, without fetching or decoding.
    const disabledExt = disabledHeicExtension(filename);
    if (disabledExt) {
      errorCause = m.preview_error_extension_disabled({ ext: disabledExt });
      decodeError = errorCause;
      decoding = false;
      return;
    }

    // Convert to a displayable <img> src: an object URL of the raw bytes for
    // regular formats (no base64 copy in the renderer), or a decoded JPEG
    // for HEIC/HEIF/TIFF (which the browser can't render natively). With
    // display: true the backend already converts HEIC/HEIF to JPEG via
    // libheif; the in-browser decoder only runs as a fallback.
    try {
      const blob = await attachmentSourceToBlob(source, undefined, { display: true });
      if (blob.size === 0) throw new Error("empty file");
      const result = await toDisplayableImageFromBlob(
        blob,
        filename,
        mimeTypeForFilename(filename),
      );
      if (result.objectUrl) objectUrl = result.src;
      if (destroyed) {
        if (objectUrl) URL.revokeObjectURL(objectUrl);
        return;
      }
      displaySrc = result.src;
      downloadOverride = result.download;
    } catch (e) {
      if (!destroyed) showLoadFailure(String(e));
    } finally {
      decoding = false;
    }
  });

  onDestroy(() => {
    destroyed = true;
    if (objectUrl) URL.revokeObjectURL(objectUrl);
  });

  function fitToScreen() {
    if (!imgElement || !containerElement) return;
    const padding = 60;
    const cw = containerElement.clientWidth - padding;
    const ch = containerElement.clientHeight - padding;
    const iw = imgElement.naturalWidth;
    const ih = imgElement.naturalHeight;
    if (!iw || !ih || !cw || !ch) return;
    const scaleW = cw / iw;
    const scaleH = ch / ih;
    scale = Math.min(scaleW, scaleH);
    if (!Number.isFinite(scale) || scale <= 0) scale = 0.1;
    translateX = 0;
    translateY = 0;
  }

  // The <img> first lays out at its natural size (scale 1) and is only fitted
  // once it has loaded. Keep it hidden until the fitted transform has been
  // painted, then fade it in - otherwise the user sees a zoom jump from the
  // natural size down to the fitted size.
  let fitted = $state(false);

  // Empty or corrupted attachments: either the fetch/decode step throws, or the
  // bytes reach the <img> and the browser can't decode them (onerror).
  function showLoadFailure(reason: string) {
    console.error("image_viewer: load failed", { filename, reason });
    decodeError = m.image_error_loading() + reason;
  }

  async function openExternally() {
    try {
      if (isAttachmentRef(source)) {
        await OpenAttachmentExternal(source.filePath, source.index, filename);
      } else {
        await OpenImage(source, filename);
      }
    } catch (e) {
      console.error("image_viewer: open externally failed", e);
      toast.error(m.attachment_open_external_error());
    }
  }

  function handleImageError() {
    if (!destroyed) showLoadFailure("invalid or corrupted image data");
  }

  function handleImageLoad() {
    fitToScreen();
    // Double rAF: the first callback still runs before the fitted transform's
    // first paint, so flipping the class there would let the transform
    // transition animate the fit. The second runs after that paint.
    requestAnimationFrame(() =>
      requestAnimationFrame(() => {
        if (!destroyed) fitted = true;
      }),
    );
  }

  function rotate(deg: number) {
    rotation += deg;
    clampTranslate();
  }

  // Keep translate anchored to the container center as scale changes,
  // otherwise the image drifts based on whatever pan offset was already applied.
  function zoomTo(newScaleRaw: number) {
    const newScale = Math.max(0.01, Math.min(50, newScaleRaw));
    const ratio = newScale / scale;
    translateX *= ratio;
    translateY *= ratio;
    scale = newScale;
    clampTranslate();
  }

  function zoom(factor: number) {
    zoomTo(scale + factor);
  }

  function reset() {
    rotation = 0;
    fitToScreen();
  }

  function downloadImage() {
    if (downloadOverride) {
      void saveAttachmentNatively(downloadOverride.base64, downloadOverride.filename);
      return;
    }
    if (!filename) return;
    void saveAttachmentNatively(source, filename);
  }

  function handleWheel(e: WheelEvent) {
    e.preventDefault();
    if (!fitted) return;
    const delta = -e.deltaY * 0.001;
    zoomTo(scale + delta);
  }

  function clampTranslate() {
    if (!imgElement || !containerElement) return;
    const rotated = (((rotation % 180) + 180) % 180) !== 0;
    const iw = rotated ? imgElement.naturalHeight : imgElement.naturalWidth;
    const ih = rotated ? imgElement.naturalWidth : imgElement.naturalHeight;
    const scaledW = iw * scale;
    const scaledH = ih * scale;
    const cw = containerElement.clientWidth;
    const ch = containerElement.clientHeight;
    const maxX = Math.max(0, (scaledW - cw) / 2);
    const maxY = Math.max(0, (scaledH - ch) / 2);
    translateX = Math.min(maxX, Math.max(-maxX, translateX));
    translateY = Math.min(maxY, Math.max(-maxY, translateY));
  }

  function handleMouseDown(e: MouseEvent) {
    if (e.button !== 0 || !fitted) return;
    e.preventDefault();
    isDragging = true;
    startX = e.clientX - translateX;
    startY = e.clientY - translateY;
  }

  function handleMouseMove(e: MouseEvent) {
    if (!isDragging) return;
    e.preventDefault();
    translateX = e.clientX - startX;
    translateY = e.clientY - startY;
    clampTranslate();
  }

  function handleMouseUp() {
    isDragging = false;
  }
</script>

<div class="viewer">
  <div class="toolbar">
    <h1 class="title" title={filename}>{filename || m.image_viewer_title()}</h1>
    <div class="controls">
      <button class="btn" onclick={downloadImage} title={m.mail_download_btn_title()}>
        <Download size="16" />
      </button>
      <div class="separator"></div>
      <button class="btn" disabled={!fitted} onclick={() => zoom(0.1)} title={m.pdf_zoom_in()}>
        <ZoomIn size="16" />
      </button>
      <button class="btn" disabled={!fitted} onclick={() => zoom(-0.1)} title={m.pdf_zoom_out()}>
        <ZoomOut size="16" />
      </button>
      <div class="separator"></div>
      <button class="btn" disabled={!fitted} onclick={() => rotate(-90)} title={m.pdf_rotate_left()}>
        <RotateCcw size="16" />
      </button>
      <button class="btn" disabled={!fitted} onclick={() => rotate(90)} title={m.pdf_rotate_right()}>
        <RotateCw size="16" />
      </button>
      <div class="separator"></div>
      <button class="btn" disabled={!fitted} onclick={reset} title={m.image_reset_btn()}>
        <AlignHorizontalSpaceAround size="16" />
      </button>
    </div>
  </div>

  <!-- svelte-ignore a11y_no_noninteractive_element_interactions -->
  <div
    bind:this={containerElement}
    class="image-area"
    onwheel={handleWheel}
    onmousedown={handleMouseDown}
    onmousemove={handleMouseMove}
    onmouseup={handleMouseUp}
    onmouseleave={handleMouseUp}
    role="region"
    aria-label={m.image_viewer_area_label()}
  >
    {#if decoding}
      <div class="loading">
        <Loader2 size="20" class="spin" />
        <span>{m.layout_loading_text()}</span>
      </div>
    {:else if decodeError}
      <AttachmentPreviewError
        viewerName={m.image_preview_error_viewer()}
        {filename}
        showToast={false}
        cause={errorCause}
        onOpenExternal={openExternally}
      />
    {:else if displaySrc}
      <div
        class="transform-layer"
        class:fitted
        style="transform: translate({translateX}px, {translateY}px) scale({scale}) rotate({rotation}deg);"
      >
        <!-- svelte-ignore a11y_img_redundant_alt -->
        <img
          bind:this={imgElement}
          onload={handleImageLoad}
          onerror={handleImageError}
          src={displaySrc}
          alt={filename}
          class="viewer-img"
          draggable="false"
        />
      </div>
    {/if}
  </div>
</div>

<style>
  .viewer {
    display: flex;
    flex-direction: column;
    height: 100%;
    overflow: hidden;
    background: var(--background);
    color: var(--foreground);
  }

  .image-area {
    flex: 1;
    background: var(--muted);
    position: relative;
    overflow: hidden;
    display: flex;
    align-items: center;
    justify-content: center;
    cursor: grab;
  }

  .image-area:active {
    cursor: grabbing;
  }

  .transform-layer {
    /* Hidden and without a transform transition until fitted, so the initial
       natural-size -> fitted-size change is never visible. */
    opacity: 0;
    transform-origin: center center;
    will-change: transform;
    display: flex;
  }

  .transform-layer.fitted {
    opacity: 1;
    transition:
      opacity 0.15s ease-out,
      transform 0.05s linear;
  }

  @media (prefers-reduced-motion: reduce) {
    .transform-layer.fitted {
      transition: none;
    }
  }

  .loading {
    display: flex;
    flex-direction: column;
    align-items: center;
    gap: 10px;
    color: var(--muted-foreground);
    font-size: 14px;
  }

  .loading :global(.spin) {
    animation: spin 0.8s linear infinite;
  }

  @keyframes spin {
    to {
      transform: rotate(360deg);
    }
  }

  .viewer-img {
    max-width: none;
    pointer-events: none;
    box-shadow: 0 20px 60px rgba(0, 0, 0, 0.5);
    border-radius: 2px;
  }
</style>
