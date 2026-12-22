<script lang="ts" module>
  /** Keys whose warning toast was already shown this session. */
  const toastedKeys = new Set<string>();
</script>

<script lang="ts">
  import { CircleX, ExternalLink } from "@lucide/svelte";
  import * as m from "#lib/paraglide/messages.js";
  import { onMount } from "svelte";
  import { toast } from "svelte-sonner";

  // Preview-failure screen shared by the image and PDF viewers: shown when an
  // attachment is empty or corrupted, with a link to the system default app.
  interface Props {
    /** Bold line naming the previewer that failed, e.g. "EMLy PDF Previewer". */
    viewerName: string;
    /** Attachment name, shown in the warning toast raised on mount. */
    filename: string;
    /** Shows the toast only the first time this key is seen. Tabs pass their
     *  id: viewers remount on every tab switch, which would re-toast. */
    toastKey?: string;
    /** Raise the warning toast on mount (default true). The image viewers
     *  turn it off: the error screen already says the file can't be opened. */
    showToast?: boolean;
    /** Why the preview failed. Defaults to the generic "empty, corrupted or
     *  unsupported" line. */
    cause?: string;
    /** Opens the file with the system's default application. */
    onOpenExternal: () => void | Promise<void>;
  }

  let {
    viewerName,
    filename,
    toastKey,
    showToast = true,
    cause = m.preview_error_cause(),
    onOpenExternal,
  }: Props = $props();

  onMount(() => {
    if (!showToast) return;
    if (toastKey) {
      if (toastedKeys.has(toastKey)) return;
      toastedKeys.add(toastKey);
    }
    toast.warning(m.attachment_open_failed_toast({ filename }), { duration: 10_000 });
  });

  let opening = $state(false);

  async function handleOpen() {
    if (opening) return;
    opening = true;
    // Same pattern as ZIP extraction: writing the temp file and launching the
    // app can take a moment, so acknowledge the click right away.
    toast.loading(m.attachment_opening_external_toast(), {
      id: "attachment-opening-external",
      duration: 2000,
    });
    try {
      await onOpenExternal();
    } finally {
      opening = false;
    }
  }
</script>

<div class="preview-error" role="alert">
  <CircleX class="preview-error-icon" size="24" strokeWidth={1.5} aria-hidden="true" />
  <div class="preview-error-text">
    <p>{m.preview_error_message()}</p>
    <p class="viewer-name">{viewerName}</p>
    <p class="cause">{cause}</p>
    <p>
      {m.preview_error_open_prefix()}
      <button type="button" class="open-link" onclick={handleOpen} disabled={opening}>
        {m.preview_error_open_link()}
        <ExternalLink size="13" aria-hidden="true" />
      </button>
    </p>
  </div>
</div>

<style>
  .preview-error {
    position: absolute;
    top: 0;
    left: 0;
    right: 0;
    display: flex;
    align-items: flex-start;
    gap: 14px;
    padding: 18px 20px;
    color: var(--foreground);
    font-size: 13px;
    line-height: 1.4;
    cursor: default;
  }

  .preview-error :global(.preview-error-icon) {
    flex-shrink: 0;
    color: var(--destructive);
  }

  .preview-error-text {
    display: flex;
    flex-direction: column;
    gap: 14px;
    padding-top: 3px;
  }

  .preview-error-text p {
    margin: 0;
  }

  .viewer-name {
    font-weight: 600;
  }

  .cause {
    text-decoration: underline;
    text-underline-offset: 2px;
  }

  .open-link {
    display: inline-flex;
    align-items: center;
    gap: 4px;
    padding: 0;
    border: 0;
    background: none;
    font: inherit;
    color: var(--primary);
    text-decoration: underline;
    text-underline-offset: 2px;
    cursor: pointer;
  }

  .open-link:hover {
    opacity: 0.8;
  }

  .open-link:disabled {
    cursor: progress;
    opacity: 0.6;
  }

  .open-link:focus-visible {
    outline: 2px solid var(--ring);
    outline-offset: 2px;
    border-radius: 2px;
  }
</style>
