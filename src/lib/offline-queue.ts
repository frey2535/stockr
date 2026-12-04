import type { InventoryAction } from "./types";

export const OFFLINE_QUEUE_KEY = "stockr_offline_actions";
export const SCANNER_PREFS_KEY = "stockr_scanner_prefs";
export const LEGACY_OFFLINE_QUEUE_KEY = OFFLINE_QUEUE_KEY;
export const LEGACY_SCANNER_PREFS_KEY = SCANNER_PREFS_KEY;

export type QueuedAction = InventoryAction & {
  queueId: string;
  queuedAt: string;
  scope: string;
};

export type ScannerPrefs = {
  actionType?: InventoryAction["type"];
  fromId?: string;
  toId?: string;
  project?: string;
};

function canUseStorage() {
  return typeof window !== "undefined" && typeof localStorage !== "undefined";
}

export function scopedStorageKey(base: string, scope: string) {
  return scope ? `${base}:${encodeURIComponent(scope)}` : "";
}

function readRows(key: string): QueuedAction[] {
  if (!canUseStorage() || !key) return [];
  try {
    const parsed = JSON.parse(localStorage.getItem(key) || "[]") as QueuedAction[];
    return Array.isArray(parsed) ? parsed : [];
  } catch {
    return [];
  }
}

/**
 * Old versions used a single unscoped queue. Never auto-replay it: its company
 * and user ownership cannot be proven after a workspace switch or shared-device
 * login. Keep the legacy records for manual reconciliation instead.
 */
export function readLegacyOfflineQueueCount() {
  if (!canUseStorage()) return 0;
  try {
    const parsed = JSON.parse(localStorage.getItem(LEGACY_OFFLINE_QUEUE_KEY) || "[]");
    return Array.isArray(parsed) ? parsed.length : 0;
  } catch {
    return 0;
  }
}

export function readOfflineQueue(scope: string): QueuedAction[] {
  if (!scope) return [];
  return readRows(scopedStorageKey(OFFLINE_QUEUE_KEY, scope)).filter((row) => row.scope === scope);
}

export function writeOfflineQueue(rows: QueuedAction[], scope: string) {
  if (!canUseStorage() || !scope) return;
  localStorage.setItem(scopedStorageKey(OFFLINE_QUEUE_KEY, scope), JSON.stringify(rows));
}

export function prepareQueuedAction(
  action: InventoryAction,
  queueId: string,
  queuedAt: string,
  scope: string,
): QueuedAction {
  if (!scope) throw new Error("A signed-in user and company are required to queue offline inventory actions.");
  return {
    ...action,
    operationId: action.operationId || queueId,
    queueId,
    queuedAt,
    scope,
  };
}

export function enqueueOfflineAction(action: InventoryAction, scope: string): QueuedAction {
  const queueId = `off_${Date.now()}_${Math.random().toString(36).slice(2, 8)}`;
  const item = prepareQueuedAction(action, queueId, new Date().toISOString(), scope);
  writeOfflineQueue([...readOfflineQueue(scope), item], scope);
  return item;
}

export function dropOfflineAction(queueId: string, scope: string) {
  writeOfflineQueue(readOfflineQueue(scope).filter((row) => row.queueId !== queueId), scope);
}

export async function flushOfflineQueue(
  scope: string,
  apply: (action: InventoryAction) => Promise<{ ok: boolean; error?: string }>,
) {
  if (!scope) return { flushed: 0, remaining: 0 };
  const pending = readOfflineQueue(scope);
  let flushed = 0;
  for (const item of pending) {
    if (item.scope !== scope) continue;
    const { queueId, queuedAt, scope: queuedScope, ...action } = item;
    void queuedAt;
    if (queuedScope !== scope) break;
    const result = await apply(action);
    if (!result.ok) break;
    dropOfflineAction(queueId, scope);
    flushed += 1;
  }
  return { flushed, remaining: readOfflineQueue(scope).length };
}

export function readScannerPrefs(scope: string): ScannerPrefs {
  if (!canUseStorage() || !scope) return {};
  try {
    return (
      (JSON.parse(localStorage.getItem(scopedStorageKey(SCANNER_PREFS_KEY, scope)) || "{}") as ScannerPrefs) ||
      {}
    );
  } catch {
    return {};
  }
}

export function writeScannerPrefs(prefs: ScannerPrefs, scope: string) {
  if (!canUseStorage() || !scope) return;
  localStorage.setItem(scopedStorageKey(SCANNER_PREFS_KEY, scope), JSON.stringify(prefs));
}
