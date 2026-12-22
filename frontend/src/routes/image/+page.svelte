<script lang="ts">
  import { onMount } from "svelte";
  import type { PageData } from './$types';
  import {
    RotateCcw,
    RotateCw,
    ZoomIn,
    ZoomOut,
    AlignHorizontalSpaceAround,
    Download,
    Loader2
  } from "@lucide/svelte";
  import { sidebarOpen } from "#lib/stores/app.js";
  import { toast } from "svelte-sonner";
  import * as m from "#lib/paraglide/messages.js";
  import { logger } from "#lib/utils/logger.js";
  import { saveAttachmentNatively } from "#lib/utils/attachment-download.js";
  import { toDisplayableImageSrc, mimeTypeForFilename } from "#lib/utils/image-decode.js";
  import { disabledHeicExtension } from "#lib/utils/heic-support.js";
  import AttachmentPreviewError from "#lib/components/AttachmentPreviewError.svelte";
  import { OpenImage } from "#lib/wailsjs/go/main/App.js";

  let { data }: { data: PageData } = $props();

  let imageData = $state("");
  let filename = $state("");
  let displaySrc = $state("");
  let rotation = $state(0);
  let scale = $state(1);
  let error = $state("");
  /** Cause shown on the error screen; undefined keeps its generic text. */
  let errorCause = $state<string>();
  let loading = $state(true);
  let translateX = $state(0);
  let translateY = $state(0);
  let imgElement = $state<HTMLImageElement>();
  let containerElement = $state<HTMLDivElement>();
  /** Set only for HEIC/HEIF or mislabeled TIFF: the converted JPEG to offer on download,
   *  since most systems can't open the original format directly. */
  let downloadOverride: { base64: string; filename: string } | undefined;

  // Non-reactive state for drag calculations
  let isDragging = false;
  let startX = 0;
  let startY = 0;

  onMount(async () => {
    logger.debug("image_viewer: mount");
    try {
      const result = data?.data
      if (result) {
        imageData = result.data;
        filename = result.filename;
        logger.info("image_viewer: data received", { filename, dataLength: result.data.length });
        // Adjust title
        document.title = filename + " - EMLy " + m.image_viewer_title();
        sidebarOpen.set(false);

        // HEIC/HEIF turned off in Settings: say so, without decoding.
        const disabledExt = disabledHeicExtension(filename);
        if (disabledExt) {
          logger.info("image_viewer: extension disabled in settings", { filename });
          errorCause = m.preview_error_extension_disabled({ ext: disabledExt });
          error = errorCause;
          return;
        }

        if (!imageData) throw new Error("empty file");

        const decoded = await toDisplayableImageSrc(
          imageData,
          filename,
          mimeTypeForFilename(filename),
        );
        displaySrc = decoded.src;
        downloadOverride = decoded.download;
      } else {
        logger.warn("image_viewer: no data received");
        toast.error(m.image_error_no_data());
        error = m.image_error_no_data();
      }
    } catch (e) {
      logger.error("image_viewer: mount error", { error: String(e) });
      showLoadFailure(String(e));
    } finally {
      loading = false;
    }
  });

  // Empty or corrupted attachments: either decoding throws, or the bytes reach
  // the <img> and the browser can't decode them (onerror).
  function showLoadFailure(reason: string) {
    error = m.image_error_loading() + reason;
  }

  async function openExternally() {
    try {
      await OpenImage(imageData, filename);
    } catch (e) {
      logger.error("image_viewer: open externally failed", { error: String(e) });
      toast.error(m.attachment_open_external_error());
    }
  }

  function handleImageError() {
    logger.error("image_viewer: img decode error", { filename });
    showLoadFailure("invalid or corrupted image data");
  }

  // Hidden until the fitted transform has been painted (double rAF), then
  // faded in - avoids the visible zoom from natural size to fitted size.
  let fitted = $state(false);

  function handleImageLoad() {
    fitToScreen();
    requestAnimationFrame(() =>
      requestAnimationFrame(() => {
        fitted = true;
      }),
    );
  }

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
    // Ensure we don't end up with an invalid scale
    if (!Number.isFinite(scale) || scale <= 0) scale = 0.1;

    translateX = 0;
    translateY = 0;
    logger.debug("image_viewer: fit to screen", {
      filename,
      naturalWidth: iw,
      naturalHeight: ih,
      scale: Math.round(scale * 100) / 100,
    });
  }

  function rotate(deg: number) {
    rotation += deg;
  }

  function zoom(factor: number) {
    scale = Math.max(0.01, scale + factor);
  }

  function reset() {
    rotation = 0;
    fitToScreen();
  }

  function downloadImage() {
    if (downloadOverride) {
      logger.info("image_viewer: download initiated (converted jpg)", { filename: downloadOverride.filename });
      void saveAttachmentNatively(downloadOverride.base64, downloadOverride.filename);
      return;
    }
    if (!imageData || !filename) return;
    logger.info("image_viewer: download initiated", { filename });
    void saveAttachmentNatively(imageData, filename);
  }

  function handleWheel(e: WheelEvent) {
    e.preventDefault();
    if (!fitted) return;
    const delta = -e.deltaY * 0.001;
    scale = Math.max(0.01, Math.min(50, scale + delta));
  }

  function handleMouseDown(e: MouseEvent) {
    if (e.button !== 0 || !fitted) return; // Only left click, only once the image is shown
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
  }

  function handleMouseUp() {
    isDragging = false;
  }
</script>

<div class="page-container">
  <!-- Toolbar -->
  <div class="toolbar">
    <h1 class="title" title={filename}>{filename || m.image_viewer_title()}</h1>

    <div class="controls">
       <button class="btn" onclick={() => downloadImage()} title={m.mail_download_btn_title()}>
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

  <!-- Image Area -->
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
    {#if loading}
      <div class="loading">
        <Loader2 size="20" class="spin" />
        <span>{m.layout_loading_text()}</span>
      </div>
    {:else if error && filename}
      <!-- Data received but unreadable (empty/corrupted): offer the default app. -->
      <AttachmentPreviewError
        viewerName={m.image_preview_error_viewer()}
        {filename}
        showToast={false}
        cause={errorCause}
        onOpenExternal={openExternally}
      />
    {:else if error}
      <div class="error-message">
        {error}
      </div>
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
  :global(body) {
    margin: 0;
    background: var(--background);
  }

  .page-container {
    height: 100vh;
    display: flex;
    flex-direction: column;
    overflow: hidden;
    background: var(--background);
    color: var(--foreground);
    font-family: system-ui, -apple-system, sans-serif;
  }

  .toolbar {
    height: 50px;
    background: var(--card);
    border-bottom: 1px solid var(--border);
    display: flex;
    align-items: center;
    justify-content: space-between;
    padding: 0 16px;
    flex-shrink: 0;
    z-index: 10;
  }

  .title {
    font-size: 14px;
    font-weight: 500;
    opacity: 0.9;
    white-space: nowrap;
    overflow: hidden;
    text-overflow: ellipsis;
    max-width: 50%;
  }

  .controls {
    display: flex;
    align-items: center;
    gap: 6px;
  }

  .separator {
    width: 1px;
    height: 18px;
    background: var(--border);
    margin: 0 4px;
  }

  .btn {
    display: inline-flex;
    align-items: center;
    justify-content: center;
    width: 32px;
    height: 32px;
    padding: 0;
    border-radius: 8px;
    border: 1px solid var(--border);
    background: var(--muted);
    color: var(--foreground);
    cursor: pointer;
    transition: all 0.2s;
  }

  .btn:hover {
    background: var(--accent);
    color: var(--accent-foreground);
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
    display: flex; /* Ensures content centers */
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

  .viewer-img {
    max-width: none;
    pointer-events: none;
    box-shadow: 0 20px 60px rgba(0, 0, 0, 0.5);
    border-radius: 2px;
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

  .error-message {
    color: var(--destructive);
    background: var(--destructive-foreground);
    padding: 12px 16px;
    border-radius: 8px;
    border: 1px solid var(--destructive);
    font-size: 14px;
  }
</style>
