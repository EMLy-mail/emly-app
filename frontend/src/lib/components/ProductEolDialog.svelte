<script module lang="ts">
    // Module-level so the check runs once per app start, even if the
    // layout that hosts this dialog is remounted.
    let checked = false;
</script>

<script lang="ts">
    import { onMount } from "svelte";
    import { MoonStar } from "@lucide/svelte";
    import * as AlertDialog from "#lib/components/ui/alert-dialog/index.js";
    import * as m from "#lib/paraglide/messages.js";
    import { productEndOfLife } from "#lib/stores/app.js";
    import {
        ensureUpdaterConfigLoaded,
        productEolFromConfig,
    } from "#lib/utils/updaterConfig.js";

    let open = $state(false);
    let reason = $state<string | null>(null);

    // EOL comes from the updater's remote config (control.app: enabled=false,
    // mode="eol"), read over IPC. If the updater is missing/stopped, the IPC
    // is not responding or the request fails, the config is null and no
    // warning is shown: a failed check must never block the app.
    onMount(async () => {
        if (checked) return;
        checked = true;
        const eol = productEolFromConfig(await ensureUpdaterConfigLoaded());
        if (eol) {
            productEndOfLife.set(true);
            reason = eol.reason;
            open = true;
        }
    });
</script>

<AlertDialog.Root bind:open>
    <AlertDialog.Content>
        <AlertDialog.Header>
            <AlertDialog.Title>
                <MoonStar class="inline mr-1 -translate-y-0.5" />
                {m.layout_eol_title()}
            </AlertDialog.Title>
            <AlertDialog.Description>
                <p>{m.layout_eol_description()}</p>
                {#if reason}
                    <p class="mt-2">{reason}</p>
                {/if}
                <p class="mt-2">{m.layout_eol_thanks()}</p>
            </AlertDialog.Description>
        </AlertDialog.Header>
        <AlertDialog.Footer>
            <AlertDialog.Action onclick={() => (open = false)}
                >{m.layout_eol_understood()}</AlertDialog.Action
            >
        </AlertDialog.Footer>
    </AlertDialog.Content>
</AlertDialog.Root>
