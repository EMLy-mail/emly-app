import { GetUpdaterConfig, GetUpdaterSystemInfo } from '#lib/wailsjs/go/main/App.js';
import { LogDebug } from '#lib/wailsjs/runtime/runtime.js';
import { updaterStatusStore } from '#lib/stores/updater-status.svelte.js';
import {
  hostIntegrityPolicy,
  type HostIntegrityPolicy,
} from '#lib/stores/host-integrity-policy.svelte.js';
import { logIPCRequest, logIPCResponse, logIPCError } from './ipcLog';

/** The part of the remote configuration document (GET /v2/config) EMLy reads. */
export type UpdaterConfigDocument = {
  control?: {
    app?: {
      enabled?: boolean;
      mode?: string;
      reason?: string | null;
      until?: string | null;
    };
  };
  hostIntegrity?: {
    enabled?: boolean;
    whitelist?: {
      hostnames?: string[];
      hwids?: string[];
    };
  };
  [key: string]: unknown;
};

/** The updater's config response, as EMLy uses it. */
export type LoadedUpdaterConfig = {
  document: UpdaterConfigDocument;
  /** "remote", "cache", "default" (updater's config.ini) or "unspecified". */
  source: string;
  /** hostIntegrity.whitelist matched this host (hostname or HWID). */
  hostWhitelisted: boolean;
  /** This host's HWID is listed in hostIntegrity.whitelist.hwids. */
  hwidWhitelisted: boolean;
};

/** End-of-life state derived from control.app; null when the app is not EOL. */
export type ProductEol = { reason: string | null };

let startupLoad: Promise<LoadedUpdaterConfig | null> | null = null;
let lastLoggedRevision: number | null = null;

/**
 * Whether the document whitelists this host by HWID. The updater's
 * HostWhitelisted does not say if the hostname or the HWID matched, so the
 * HWID is compared here: the updater's own (SystemInfo), since EMLy's can be
 * a different identifier when wmic is not available. Never throws; false
 * when the HWID cannot be read.
 */
async function isHwidWhitelisted(
  document: UpdaterConfigDocument,
  hostWhitelisted: boolean,
): Promise<boolean> {
  const hwids = document.hostIntegrity?.whitelist?.hwids;
  if (!hostWhitelisted || !Array.isArray(hwids) || hwids.length === 0) return false;
  try {
    logIPCRequest('GetUpdaterSystemInfo');
    const sysInfo = await GetUpdaterSystemInfo();
    logIPCResponse('GetUpdaterSystemInfo', sysInfo);
    const hwid = sysInfo.HWID.trim().toLowerCase();
    return hwid !== '' && hwids.some((h) => typeof h === 'string' && h.trim().toLowerCase() === hwid);
  } catch (err) {
    logIPCError('GetUpdaterSystemInfo', err);
    LogDebug(`Host HWID IPC request failed: ${err}`);
    return false;
  }
}

/**
 * Fetches the EMLyUpdater's remote configuration over IPC and logs it to the
 * console like the other IPC calls. Never throws: on any failure (including
 * an updater older than 1.6.0, which answers ERROR_CODE_BAD_REQUEST, or a
 * document that is not valid JSON) it resolves to null, so it can run
 * alongside other IPC calls without affecting them.
 */
export async function loadUpdaterConfig(): Promise<LoadedUpdaterConfig | null> {
  try {
    logIPCRequest('GetUpdaterConfig');
    const cfg = await GetUpdaterConfig();
    let document: UpdaterConfigDocument | null = null;
    try {
      document = JSON.parse(cfg.DocumentJSON);
    } catch (err) {
      logIPCError('GetUpdaterConfig (DocumentJSON is not valid JSON)', err);
    }
    // The whole document only when it changed: this also runs periodically
    // and the console ends up in app.log.
    if (cfg.Revision !== lastLoggedRevision) {
      lastLoggedRevision = cfg.Revision;
      logIPCResponse('GetUpdaterConfig', { ...cfg, Document: document });
    } else {
      logIPCResponse('GetUpdaterConfig', { ...cfg, DocumentJSON: '(unchanged)' });
    }
    if (!document || typeof document !== 'object') return null;
    const hostWhitelisted = !!cfg.HostWhitelisted;
    const hwidWhitelisted = await isHwidWhitelisted(document, hostWhitelisted);
    return { document, source: cfg.Source, hostWhitelisted, hwidWhitelisted };
  } catch (err) {
    logIPCError('GetUpdaterConfig', err);
    LogDebug(`Updater config IPC request failed: ${err}`);
    return null;
  }
}

/**
 * Loads the updater config once per session, after the (shared) updater
 * service + IPC status check. Resolves to null without touching the pipe
 * when the service is missing/stopped or the IPC is not responding.
 */
export function ensureUpdaterConfigLoaded(): Promise<LoadedUpdaterConfig | null> {
  startupLoad ??= (async () => {
    await updaterStatusStore.ensureChecked();
    if (!updaterStatusStore.ipcActive || !updaterStatusStore.ipcValid) {
      LogDebug('Updater config IPC request skipped: IPC not active/responding');
      return null;
    }
    return loadUpdaterConfig();
  })();
  return startupLoad;
}

/**
 * The app is end of life only when the document explicitly says so:
 * control.app.enabled === false with mode "eol". A missing document or
 * field never counts as EOL.
 */
export function productEolFromConfig(cfg: LoadedUpdaterConfig | null): ProductEol | null {
  const app = cfg?.document.control?.app;
  if (app?.enabled !== false || app.mode !== 'eol') return null;
  return { reason: typeof app.reason === 'string' && app.reason ? app.reason : null };
}

/**
 * The host integrity policy in the config, or null when it does not decide
 * anything: only a real document counts ("remote" or "cache"). The updater's
 * "default" policy is derived from its config.ini and always reads
 * `enabled: false` with an empty whitelist, which is no decision at all.
 */
export function hostIntegrityPolicyFromConfig(
  cfg: LoadedUpdaterConfig | null,
): HostIntegrityPolicy | null {
  if (!cfg || (cfg.source !== 'remote' && cfg.source !== 'cache')) return null;
  const hi = cfg.document.hostIntegrity;
  if (!hi || typeof hi !== 'object' || typeof hi.enabled !== 'boolean') return null;
  const raw = hi.whitelist?.hostnames;
  const hostnames = Array.isArray(raw)
    ? raw
        .filter((h): h is string => typeof h === 'string')
        .map((h) => h.trim())
        .filter((h) => h !== '')
    : null;
  return {
    enabled: hi.enabled,
    hostnames,
    hostWhitelisted: cfg.hostWhitelisted,
    hwidWhitelisted: cfg.hwidWhitelisted,
  };
}

/**
 * Puts the config's host integrity policy in force: its `enabled` overrides
 * the Host Integrity toggle and its whitelist is the one evaluateHostname
 * uses, until it expires (POLICY_TTL_MS) without being renewed. A config that
 * decides nothing (null, updater default policy) changes nothing: the policy
 * in force, if any, keeps its remaining validity. Returns whether a policy
 * was applied.
 */
export function applyHostIntegrityPolicyFromConfig(cfg: LoadedUpdaterConfig | null): boolean {
  const policy = hostIntegrityPolicyFromConfig(cfg);
  if (!policy) return false;
  hostIntegrityPolicy.set(policy);
  LogDebug(
    `Host integrity policy from remote config: enabled=${policy.enabled}, ` +
      `hostnames=${policy.hostnames?.length ?? 'built-in'}, hostWhitelisted=${policy.hostWhitelisted}, ` +
      `hwidWhitelisted=${policy.hwidWhitelisted}`,
  );
  return true;
}
