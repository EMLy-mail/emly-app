import { browser } from "$app/env";
import { getFromLocalStorage, saveToLocalStorage } from "#lib/utils/localStorageHelper.js";

/**
 * The host integrity policy decided by the remote configuration
 * (`hostIntegrity` in GET /v2/config), as the EMLyUpdater hands it over IPC.
 */
export type HostIntegrityPolicy = {
    /**
     * Whether the check runs. Overrides the Host Integrity toggle whenever
     * the policy is in force (see HostIntegrityPolicyStore.managedByRemote).
     */
    enabled: boolean;
    /**
     * Replaces the built-in hostname whitelist; matched case-insensitively,
     * like the updater does. null when the document has no hostname list:
     * the built-in list stays in use.
     */
    hostnames: string[] | null;
    /**
     * The updater's own verdict: this host is listed in
     * hostIntegrity.whitelist, by hostname or by HWID.
     */
    hostWhitelisted: boolean;
    /**
     * This host's HWID, as reported by the updater, is listed in
     * hostIntegrity.whitelist.hwids. Unlike a hostname match (a PC can be
     * renamed), it also exempts the host from the AD domain requirement.
     */
    hwidWhitelisted: boolean;
};

const STORAGE_KEY = "emly_host_integrity_policy";

function parsePolicy(raw: unknown): HostIntegrityPolicy | null {
    if (!raw || typeof raw !== "object") return null;
    const p = raw as Record<string, unknown>;
    if (typeof p.enabled !== "boolean") return null;
    const hostnames = Array.isArray(p.hostnames)
        ? p.hostnames.filter((h): h is string => typeof h === "string")
        : null;
    return {
        enabled: p.enabled,
        hostnames,
        hostWhitelisted: p.hostWhitelisted === true,
        hwidWhitelisted: p.hwidWhitelisted === true,
    };
}

function readCached(): HostIntegrityPolicy | null {
    const stored = getFromLocalStorage(STORAGE_KEY);
    if (!stored) return null;
    try {
        return parsePolicy(JSON.parse(stored));
    } catch {
        return null;
    }
}

class HostIntegrityPolicyStore {
    /**
     * The last policy received from the remote configuration, or null if
     * none was ever received (the built-in defaults apply). Persisted, so
     * the startup fast path already uses it before the IPC round trip
     * answers, and an offline/stopped updater keeps the last known policy.
     */
    remote = $state<HostIntegrityPolicy | null>(browser ? readCached() : null);

    /** A policy came from the updater over IPC during this session. */
    receivedThisSession = $state(false);

    /**
     * The startup attempt to read the config over IPC is over, whatever its
     * outcome. Until then the cached policy stands in for the one the IPC
     * is about to deliver, so a user-disabled toggle cannot slip past a
     * remotely enforced check during the startup round trip.
     */
    startupResolved = $state(false);

    /**
     * The remote `enabled` wins over the Host Integrity toggle (which is
     * then locked in Settings). When the IPC did not deliver a policy this
     * session (updater missing/stopped, IPC down, no remote document) the
     * toggle works as before.
     */
    get managedByRemote(): boolean {
        return this.remote !== null && (this.receivedThisSession || !this.startupResolved);
    }

    /** Whether the check runs, given the user's Host Integrity toggle. */
    isCheckEnabled(userToggle: boolean | undefined): boolean {
        return this.managedByRemote ? this.remote!.enabled : !!userToggle;
    }

    set(policy: HostIntegrityPolicy) {
        this.remote = policy;
        this.receivedThisSession = true;
        if (browser) saveToLocalStorage(STORAGE_KEY, JSON.stringify(policy));
    }

    markStartupResolved() {
        this.startupResolved = true;
    }
}

export const hostIntegrityPolicy = new HostIntegrityPolicyStore();
