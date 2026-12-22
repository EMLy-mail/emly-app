import { settingsStore } from "#lib/stores/settings.svelte.js";

/**
 * HEIC/HEIF support switched off in Settings ("Supported Image Types").
 *
 * Unlike the other image types, which fall back to the "EMLy can't open this
 * file" toast when unticked, a disabled HEIC/HEIF still opens the image
 * viewer, which shows the preview error screen saying support is disabled.
 */

const HEIC_TYPES = ["heic", "heif"] as const;
type HeicType = (typeof HEIC_TYPES)[number];

/** The HEIC/HEIF extensions (no dot) currently unticked in Settings. */
export function disabledHeicTypes(): HeicType[] {
  const enabled = settingsStore.settings.previewFileSupportedTypes ?? [];
  return HEIC_TYPES.filter((type) => !enabled.includes(type));
}

/** filename's extension (no dot) if it is a disabled HEIC/HEIF one, else null. */
export function disabledHeicExtension(filename: string): HeicType | null {
  const ext = filename.toLowerCase().split(".").pop();
  return disabledHeicTypes().find((type) => type === ext) ?? null;
}
