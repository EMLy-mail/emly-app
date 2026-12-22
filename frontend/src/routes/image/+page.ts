import type { PageLoad } from './$types';
import { GetImageViewerData } from "#lib/wailsjs/go/main/App.js";
import { disabledHeicTypes } from "#lib/utils/heic-support.js";

export const load = (async () => {
    try {
        // Disabled HEIC/HEIF files come back as their original bytes, so that
        // download and "open in default app" don't get a converted JPEG.
        const data = await GetImageViewerData(disabledHeicTypes());
        return { data };
    } catch (error) {
        console.error("Error fetching image viewer data:", error);
        return { data: null };
    }
}) satisfies PageLoad;
