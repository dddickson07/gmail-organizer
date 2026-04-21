/**
 * Unit tests for sync-log.ts storage layer.
 * Mocks chrome.storage.local for testing without extension context.
 */

import { describe, it, expect, beforeEach } from "vitest";

// Mock chrome.storage.local
const mockStorage: { [key: string]: unknown } = {};

(global as any).chrome = {
  storage: {
    local: {
      get: (keys: string[], callback: (result: Record<string, unknown>) => void) => {
        const result: Record<string, unknown> = {};
        for (const key of keys) {
          result[key] = mockStorage[key];
        }
        callback(result);
      },
      set: (obj: Record<string, unknown>, callback?: () => void) => {
        for (const [key, value] of Object.entries(obj)) {
          mockStorage[key] = value;
        }
        callback?.();
      },
      remove: (keys: string[], callback?: () => void) => {
        for (const key of keys) {
          delete mockStorage[key];
        }
        callback?.();
      },
    },
  },
};

import {
  getSyncLog,
  addSyncLogEntry,
  getRecentSyncLog,
  clearSyncLog,
  type SyncLogEntry,
} from "../sync-log";

function makeEntry(overrides: Partial<SyncLogEntry> = {}): SyncLogEntry {
  return {
    id: "entry-001",
    timestamp: "2026-04-16T10:00:00Z",
    threadId: "thread123",
    subject: "Interview at Acme Corp",
    action: "append",
    rowIndex: 5,
    notes: "New candidate added",
    ...overrides,
  };
}

describe("sync-log storage", () => {
  beforeEach(() => {
    Object.keys(mockStorage).forEach((key) => {
      delete mockStorage[key];
    });
  });

  describe("getSyncLog", () => {
    it("returns empty array when no log exists", async () => {
      const log = await getSyncLog();
      expect(log).toEqual([]);
    });

    it("returns all stored entries", async () => {
      const entry = makeEntry();
      mockStorage["sync_log"] = [entry];

      const log = await getSyncLog();
      expect(log).toHaveLength(1);
      expect(log[0].threadId).toBe("thread123");
    });
  });

  describe("addSyncLogEntry", () => {
    it("adds a new entry to an empty log", async () => {
      const entry = makeEntry();
      await addSyncLogEntry(entry);

      const log = await getSyncLog();
      expect(log).toHaveLength(1);
      expect(log[0]).toEqual(entry);
    });

    it("appends entries in order", async () => {
      const entry1 = makeEntry({ id: "e1", timestamp: "2026-04-16T10:00:00Z" });
      const entry2 = makeEntry({ id: "e2", timestamp: "2026-04-16T11:00:00Z" });

      await addSyncLogEntry(entry1);
      await addSyncLogEntry(entry2);

      const log = await getSyncLog();
      expect(log).toHaveLength(2);
      expect(log[0].id).toBe("e1");
      expect(log[1].id).toBe("e2");
    });

    it("stores all SyncAction types", async () => {
      await addSyncLogEntry(makeEntry({ id: "a", action: "append" }));
      await addSyncLogEntry(makeEntry({ id: "b", action: "update" }));
      await addSyncLogEntry(makeEntry({ id: "c", action: "skipped" }));

      const log = await getSyncLog();
      expect(log.map((e) => e.action)).toEqual(["append", "update", "skipped"]);
    });

    it("stores optional rowIndex when provided", async () => {
      const entry = makeEntry({ rowIndex: 12 });
      await addSyncLogEntry(entry);

      const log = await getSyncLog();
      expect(log[0].rowIndex).toBe(12);
    });

    it("stores entry without optional rowIndex", async () => {
      const entry = makeEntry();
      delete entry.rowIndex;
      await addSyncLogEntry(entry);

      const log = await getSyncLog();
      expect(log[0].rowIndex).toBeUndefined();
    });

    it("trims log to last 1000 entries", async () => {
      // Pre-fill storage with 1000 entries
      const existing: SyncLogEntry[] = Array.from({ length: 1000 }, (_, i) =>
        makeEntry({ id: `old-${i}`, timestamp: `2026-01-01T00:${String(i).padStart(2, "0")}:00Z` })
      );
      mockStorage["sync_log"] = existing;

      // Add one more
      const newEntry = makeEntry({ id: "new-entry" });
      await addSyncLogEntry(newEntry);

      const log = await getSyncLog();
      expect(log).toHaveLength(1000);
      // Oldest entries were trimmed; new entry is last
      expect(log[log.length - 1].id).toBe("new-entry");
      expect(log[0].id).toBe("old-1");
    });
  });

  describe("getRecentSyncLog", () => {
    it("returns empty array when no log exists", async () => {
      const recent = await getRecentSyncLog();
      expect(recent).toEqual([]);
    });

    it("returns the last N entries (default 50)", async () => {
      const entries: SyncLogEntry[] = Array.from({ length: 60 }, (_, i) =>
        makeEntry({ id: `e${i}` })
      );
      mockStorage["sync_log"] = entries;

      const recent = await getRecentSyncLog();
      expect(recent).toHaveLength(50);
      // Should be the last 50
      expect(recent[0].id).toBe("e10");
      expect(recent[49].id).toBe("e59");
    });

    it("respects custom limit", async () => {
      const entries: SyncLogEntry[] = Array.from({ length: 20 }, (_, i) =>
        makeEntry({ id: `e${i}` })
      );
      mockStorage["sync_log"] = entries;

      const recent = await getRecentSyncLog(5);
      expect(recent).toHaveLength(5);
      expect(recent[0].id).toBe("e15");
      expect(recent[4].id).toBe("e19");
    });

    it("returns all entries when log is smaller than limit", async () => {
      const entries: SyncLogEntry[] = [makeEntry({ id: "only" })];
      mockStorage["sync_log"] = entries;

      const recent = await getRecentSyncLog(50);
      expect(recent).toHaveLength(1);
      expect(recent[0].id).toBe("only");
    });
  });

  describe("clearSyncLog", () => {
    it("removes all entries from storage", async () => {
      await addSyncLogEntry(makeEntry({ id: "e1" }));
      await addSyncLogEntry(makeEntry({ id: "e2" }));

      await clearSyncLog();

      const log = await getSyncLog();
      expect(log).toEqual([]);
    });

    it("is safe to call on empty log", async () => {
      await expect(clearSyncLog()).resolves.toBeUndefined();
      const log = await getSyncLog();
      expect(log).toEqual([]);
    });
  });
});
