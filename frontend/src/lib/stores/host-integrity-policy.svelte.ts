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

/**
 * How long a received policy stays in force without being renewed over IPC
 * (see the periodic refresh in hostIntegrityCheck.ts).
 */
export const POLICY_TTL_MS = 15 * 60 * 1000;

type StoredPolicy = {
    policy: HostIntegrityPolicy;
    /** Date.now() when the IPC delivered it; 0 when unknown (older builds). */
    receivedAt: number;
};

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

function readCached(): StoredPolicy | null {
    const stored = getFromLocalStorage(STORAGE_KEY);
    if (!stored) return null;
    try {
        const raw = JSON.parse(stored);
        const policy = parsePolicy(raw);
        if (!policy) return null;
        return { policy, receivedAt: typeof raw.receivedAt === "number" ? raw.receivedAt : 0 };
    } catch {
        return null;
    }
}

class HostIntegrityPolicyStore {
    #cached = browser ? readCached() : null;
    #receivedAt = this.#cached?.receivedAt ?? 0;

    /**
     * The policy in force, or null when there is none (never received, or
     * expired): then the Host Integrity toggle and the built-in whitelist
     * apply. Persisted with the time it was received, so it survives a
     * restart and an unreachable updater for up to POLICY_TTL_MS.
     *
     * At startup the persisted policy is loaded even if expired: it stands
     * in for the one the IPC is about to deliver, so a PEC opened by
     * double-click cannot slip past a remotely enforced check during that
     * round trip. dropIfExpired() ends this once the attempt is over.
     */
    remote = $state<HostIntegrityPolicy | null>(this.#cached?.policy ?? null);

    /**
     * The remote `enabled` wins over the Host Integrity toggle (which is
     * then locked in Settings) as long as a policy is in force.
     */
    get managedByRemote(): boolean {
        return this.remote !== null;
    }

    /** Whether the check runs, given the user's Host Integrity toggle. */
    isCheckEnabled(userToggle: boolean | undefined): boolean {
        return this.remote ? this.remote.enabled : !!userToggle;
    }

    /** Puts a policy just received over IPC in force and restarts its validity. */
    set(policy: HostIntegrityPolicy) {
        this.remote = policy;
        this.#receivedAt = Date.now();
        if (browser) {
            saveToLocalStorage(
                STORAGE_KEY,
                JSON.stringify({ ...policy, receivedAt: this.#receivedAt }),
            );
        }
    }

    /** Milliseconds of validity left: 0 when expired, Infinity without a policy. */
    msUntilExpiry(): number {
        if (!this.remote) return Infinity;
        const age = Date.now() - this.#receivedAt;
        // A negative age means the clock was moved back: not trustworthy.
        return age < 0 ? 0 : Math.max(0, POLICY_TTL_MS - age);
    }

    /**
     * Takes the policy out of force if its validity is over. Call it only
     * after trying to renew it over IPC. The persisted copy is kept, for the
     * startup use described on `remote`.
     */
    dropIfExpired() {
        if (this.msUntilExpiry() === 0) this.remote = null;
    }
}

export const hostIntegrityPolicy = new HostIntegrityPolicyStore();
