<script lang="ts">
  import { onMount, onDestroy } from "svelte";
  import NativePDFViewer from "./NativePDFViewer.svelte";
  import PdfjsViewer from "./PdfjsViewer.svelte";
  import { settingsStore } from "#lib/stores/settings.svelte.js";
  import * as m from "#lib/paraglide/messages.js";
  import { toast } from "svelte-sonner";
  import AttachmentPreviewError from "./AttachmentPreviewError.svelte";
  import {
    type AttachmentSource,
    attachmentSourceToBlob,
    isAttachmentRef,
  } from "#lib/utils/mail/attachment-source.js";
  import { OpenAttachmentExternal, OpenPDF } from "#lib/wailsjs/go/main/App.js";

  interface Props {
    source: AttachmentSource;
    filename: string;
    /** Owning tab, so the failure toast shows only on the tab's first view. */
    tabId?: string;
  }

  let { source, filename, tabId }: Props = $props();

  let blobUrl = $state<string | null>(null);
  let error = $state("");
  let destroyed = false;

  onMount(async () => {
    // The PDF is fetched as raw bytes (AssetServer) straight into a Blob:
    // no base64 copy of the document lives in the renderer.
    try {
      const blob = await attachmentSourceToBlob(source, "application/pdf");
      if (destroyed) return;
      blobUrl = URL.createObjectURL(blob);
    } catch (e) {
      console.error("pdf_tab: fetch failed", { filename, error: String(e) });
      error = m.pdf_error_loading() + e;
    }
  });

  async function openExternally() {
    try {
      if (isAttachmentRef(source)) {
        await OpenAttachmentExternal(source.filePath, source.index, filename);
      } else {
        await OpenPDF(source, filename);
      }
    } catch (e) {
      console.error("pdf_tab: open externally failed", e);
      toast.error(m.attachment_open_external_error());
    }
  }

  onDestroy(() => {
    destroyed = true;
    if (blobUrl) URL.revokeObjectURL(blobUrl);
  });
</script>

{#if error}
  <div class="state">
    <AttachmentPreviewError
      viewerName={m.pdf_preview_error_viewer()}
      {filename}
      toastKey={tabId}
      onOpenExternal={openExternally}
    />
  </div>
{:else if blobUrl}
  {#if settingsStore.settings.pdfRenderer === "native"}
    <NativePDFViewer
      src={blobUrl}
      {filename}
      saveSource={source}
      height="100%"
      onOpenExternal={openExternally}
      toastKey={tabId}
    />
  {:else}
    <PdfjsViewer
      src={blobUrl}
      {filename}
      saveSource={source}
      height="100%"
      onOpenExternal={openExternally}
      toastKey={tabId}
    />
  {/if}
{:else}
  <div class="state">
    <div class="spinner"></div>
    <span>{m.pdf_loading()}</span>
  </div>
{/if}

<style>
  .state {
    position: relative;
    display: flex;
    flex-direction: column;
    align-items: center;
    justify-content: center;
    height: 100%;
    gap: 10px;
    background: var(--background);
    color: var(--foreground);
  }

  .spinner {
    width: 32px;
    height: 32px;
    border: 2px solid var(--border);
    border-top-color: var(--primary);
    border-radius: 50%;
    animation: spin 0.6s linear infinite;
  }

  @keyframes spin {
    to { transform: rotate(360deg); }
  }
</style>
