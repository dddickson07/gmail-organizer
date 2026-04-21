/**
 * Sync log storage for tracking sheet sync operations.
 * Switched from chrome.storage to electron-store.
 */

import ElectronStore from "electron-store";

export type SyncAction = "append" | "update" | "skipped";

export interface SyncLogEntry {
  id: string;        // UUID
  timestamp: string; // ISO 8601
  threadId: string;
  subject: string;
  action: SyncAction;
  rowIndex?: number; // 1-indexed row number (for append/update)
  notes?: string;
}

const STORE_KEY = "sync_log";
const MAX_ENTRIES = 1000;

interface SyncLogSchema {
  [STORE_KEY]: SyncLogEntry[];
}

// ─── SyncLogStore class ───────────────────────────────────────────────────────

export class SyncLogStore {
  private store: ElectronStore<SyncLogSchema>;

  constructor(store?: ElectronStore<SyncLogSchema>) {
    this.store = store ?? new ElectronStore<SyncLogSchema>({
      name: "sync-log",
      defaults: { [STORE_KEY]: [] },
    });
  }

  async getAll(): Promise<SyncLogEntry[]> {
    return (this.store.get(STORE_KEY) as SyncLogEntry[]) ?? [];
  }

  async add(entry: SyncLogEntry): Promise<void> {
    const log = await this.getAll();
    log.push(entry);
    // Keep only the last MAX_ENTRIES
    const trimmed = log.slice(-MAX_ENTRIES);
    this.store.set(STORE_KEY, trimmed);
  }

  async getRecent(limit = 50): Promise<SyncLogEntry[]> {
    const log = await this.getAll();
    return log.slice(-limit);
  }

  async clear(): Promise<void> {
    this.store.set(STORE_KEY, []);
  }
}

// ─── Functional helpers (backward compat) ─────────────────────────────────────

const _default = new SyncLogStore();

export async function getSyncLog(): Promise<SyncLogEntry[]> {
  return _default.getAll();
}

export async function addSyncLogEntry(entry: SyncLogEntry): Promise<void> {
  return _default.add(entry);
}

export async function getRecentSyncLog(limit = 50): Promise<SyncLogEntry[]> {
  return _default.getRecent(limit);
}

export async function clearSyncLog(): Promise<void> {
  return _default.clear();
}
