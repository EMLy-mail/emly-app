import {
  GetExtendedMachineData,
  GetUpdaterADStatus,
  GetUpdaterSystemInfo,
} from '#lib/wailsjs/go/main/App.js';
import { systemInfoStore } from '#lib/stores/system-info.svelte.js';
import { settingsStore } from '#lib/stores/settings.svelte.js';
import { hostIntegrityFailed, hostIntegrityStanding } from '#lib/stores/app.js';
import { updaterStatusStore } from '#lib/stores/updater-status.svelte.js';
import { hostIntegrityPolicy } from '#lib/stores/host-integrity-policy.svelte.js';
import { evaluateHostname, evaluateADDomain, deriveHostIntegrityStanding } from './hostIntegrity';
import { logIPCRequest, logIPCResponse, logIPCError } from './ipcLog';
import {
  ensureUpdaterConfigLoaded,
  loadUpdaterConfig,
  applyHostIntegrityPolicyFromConfig,
} from './updaterConfig';
import { LogDebug } from '#lib/wailsjs/runtime/runtime.js';

let checkPromise: Promise<boolean> | null = null;
let standingPromise: Promise<void> | null = null;

// How often the policy is fetched again over IPC: well within its validity
// (POLICY_TTL_MS), so a couple of failed attempts do not let it expire.
const POLICY_REFRESH_INTERVAL_MS = 5 * 60 * 1000;

type FastPathResult = 'disabled' | 'failed' | 'passed';

// Toggle + hostname/AD domain only, against the policy in effect now: the
// remote config's when in force (see HostIntegrityPolicyStore.remote),
// otherwise the toggle and built-in list.
function evaluateFastPath(hostname: string, adDomain: string): FastPathResult {
  if (!hostIntegrityPolicy.isCheckEnabled(settingsStore.settings.enableHostIntegrityCheck)) {
    return 'disabled';
  }
  const hostnameOk = evaluateHostname(hostname);
  const domainOk = evaluateADDomain(adDomain);
  return hostnameOk && domainOk ? 'passed' : 'failed';
}

function setFastPathStores(result: FastPathResult) {
  hostIntegrityFailed.set(result === 'failed');
  hostIntegrityStanding.set(result === 'failed' ? 'limited' : null);
}

/**
 * Runs the host integrity check exactly once per app session and resolves
 * only once `hostIntegrityFailed` reflects the result. The check itself is
 * async (it may need to fetch machine info from the backend), so callers
 * that gate behaviour on it — e.g. blocking a PEC opened via double-click
 * at startup, before the reactive check in the layout has had a chance to
 * run — must await this instead of reading the store synchronously.
 *
 * This only covers the fast path (hostname/AD domain/toggle) so callers
 * that await it (app mount, startup page load) are never blocked on the
 * slower Updater/IPC round trips. A background continuation (see
 * resolveFullStanding) then applies the remote config's host integrity
 * policy (enabled + whitelist), re-evaluates with it and refines the
 * result into the full tri-state standing (perfect/acceptable/limited),
 * updating the stores again if needed — callers reacting to the stores stay
 * eventually consistent even though this promise already resolved. From then
 * on the policy is refreshed periodically (see scheduleRefresh).
 */
export function ensureHostIntegrityChecked(): Promise<boolean> {
  if (checkPromise) return checkPromise;

  checkPromise = (async () => {
    try {
      if (!systemInfoStore.data) {
        const info = await GetExtendedMachineData();
        systemInfoStore.setData(info);
      }

      const machineInfo = systemInfoStore.data;
      if (!machineInfo) return false;

      const result = evaluateFastPath(machineInfo.Hostname, machineInfo.ADDomain);
      setFastPathStores(result);

      // Always, even when disabled or failed: the remote policy may enable
      // the check or whitelist this host.
      void resolveFullStanding(machineInfo.Hostname, machineInfo.ADDomain);

      return result === 'failed';
    } catch (e) {
      console.error('Host integrity check failed', e);
      return false;
    }
  })();

  return checkPromise;
}

// Applies the remote config's host integrity policy as soon as the IPC
// delivers it, evaluates the full standing with it and starts the periodic
// refresh. Runs once per session, in the background, without blocking
// anything awaiting ensureHostIntegrityChecked().
function resolveFullStanding(hostname: string, adDomain: string): Promise<void> {
  standingPromise ??= (async () => {
    try {
      await updaterStatusStore.ensureChecked();
      // Shared with the EOL check (one IPC request at startup). Never
      // throws; null when the IPC is down: then the persisted policy stays
      // in force for what is left of its validity.
      applyHostIntegrityPolicyFromConfig(await ensureUpdaterConfigLoaded());
      hostIntegrityPolicy.dropIfExpired();
      await evaluateFullStanding(hostname, adDomain);
    } catch (e) {
      console.error('Host integrity standing check failed', e);
      hostIntegrityPolicy.dropIfExpired();
    } finally {
      scheduleRefresh(hostname, adDomain);
    }
  })();

  return standingPromise;
}

// Fetches the policy again over IPC every POLICY_REFRESH_INTERVAL_MS, or
// right when the current one expires if that comes first, and re-evaluates
// the standing with the outcome. A chain of timeouts rather than an interval,
// so two refreshes never overlap.
function scheduleRefresh(hostname: string, adDomain: string) {
  const delay = Math.min(
    POLICY_REFRESH_INTERVAL_MS,
    Math.max(1000, hostIntegrityPolicy.msUntilExpiry()),
  );
  setTimeout(() => void refreshPolicy(hostname, adDomain), delay);
}

async function refreshPolicy(hostname: string, adDomain: string) {
  try {
    // The updater or its IPC may have been started or stopped meanwhile.
    await updaterStatusStore.refreshUpdaterStatus();
    await updaterStatusStore.checkUpdaterIPCStatus();
    if (updaterStatusStore.ipcActive && updaterStatusStore.ipcValid) {
      applyHostIntegrityPolicyFromConfig(await loadUpdaterConfig());
    }
    hostIntegrityPolicy.dropIfExpired();
    await evaluateFullStanding(hostname, adDomain);
  } catch (e) {
    console.error('Host integrity policy refresh failed', e);
    hostIntegrityPolicy.dropIfExpired();
  } finally {
    scheduleRefresh(hostname, adDomain);
  }
}

// Runs the fast path against the policy in force and, if it passes, refines
// it into the full tri-state standing by also checking the EMLy Updater's
// local + IPC status, plus a cross-check of AD domain/hostname as seen by the
// IPC-connected SYSTEM-privileged service vs. this (unprivileged) process.
async function evaluateFullStanding(hostname: string, adDomain: string): Promise<void> {
  const fastPath = evaluateFastPath(hostname, adDomain);
  if (fastPath !== 'passed') {
    setFastPathStores(fastPath);
    return;
  }

  const ipcActive = !!updaterStatusStore.ipcActive;
  const ipcResponding = !!updaterStatusStore.ipcValid;

  let crossCheckOk = false;
  if (ipcActive && ipcResponding) {
    try {
      logIPCRequest('GetUpdaterADStatus');
      logIPCRequest('GetUpdaterSystemInfo');
      const [adStatus, sysInfo] = await Promise.all([
        GetUpdaterADStatus(),
        GetUpdaterSystemInfo(),
      ]);
      logIPCResponse('GetUpdaterADStatus', adStatus);
      logIPCResponse('GetUpdaterSystemInfo', sysInfo);
      crossCheckOk = adStatus.ADDomain === adDomain && sysInfo.Hostname === hostname;
    } catch (err) {
      logIPCError('GetUpdaterADStatus/GetUpdaterSystemInfo', err);
      LogDebug(`Host integrity IPC cross-check failed: ${err}`);
      crossCheckOk = false;
    }
  }

  const standing = deriveHostIntegrityStanding({
    hostnameOk: true,
    adDomainOk: true,
    hostIntegrityToggleOk: true,
    updaterInstalled: !!updaterStatusStore.installed,
    updaterRunning: !!updaterStatusStore.running,
    ipcActive,
    ipcResponding,
    crossCheckOk,
  });

  hostIntegrityStanding.set(standing);
  // Also clears an earlier failure when the policy now in force whitelists
  // this host.
  hostIntegrityFailed.set(standing === 'limited');
}
