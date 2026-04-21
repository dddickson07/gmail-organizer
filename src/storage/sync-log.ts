/**
 * Sync log storage for Phase 4: Tracking sheet sync operations.
 * Uses chrome.storage.local to persist sync history.
 */

export type SyncAction = "append" | "update" | "skipped";

export interface SyncLogEntry {
  id: string; // UUID
  timestamp: string; // ISO 8601
  threadId: string;
  subject: string;
  action: SyncAction;
  rowIndex?: number; // Row number affected (1-indexed)
  notes?: string;
}

const STORAGE_KEY = "sync_log";

/**
 * Get all sync log entries from storage.
 */
export async function getSyncLog(): Promise<SyncLogEntry[]> {
  return new Promise((resolve) => {
    chrome.storage.local.get([STORAGE_KEY], (result) => {
      const log = (result[STORAGE_KEY] as SyncLogEntry[] | undefined) ?? [];
      resolve(log);
    });
  });
}

/**
 * Add a new sync log entry.
 */
export async function addSyncLogEntry(entry: SyncLogEntry): Promise<void> {
  return new Promise((resolve) => {
    getSyncLog().then((log) => {
      log.push(entry);
      // Keep only the last 1000 entries to avoid bloating storage
      const trimmed = log.slice(-1000);
      chrome.storage.local.set({ [STORAGE_KEY]: trimmed }, () => {
        resolve();
      });
    });
  });
}

/**
 * Get recent sync log entries (default last 50).
 */
export async function getRecentSyncLog(limit: number = 50): Promise<SyncLogEntry[]> {
  return new Promise((resolve) => {
    getSyncLog().then((log) => {
      resolve(log.slice(-limit));
    });
  });
}

/**
 * Clear all sync log entries.
 */
export async function clearSyncLog(): Promise<void> {
  return new Promise((resolve) => {
    chrome.storage.local.remove([STORAGE_KEY], () => {
      resolve();
    });
  });
}
