/**
 * Unit tests for sync-log storage.
 * Mocks electron-store instead of chrome.storage.
 */

import { describe, it, expect, beforeEach, vi } from "vitest";

// ─── electron-store mock ──────────────────────────────────────────────────────

const mockData: Record<string, unknown> = {};

vi.mock("electron-store", () => ({
  default: vi.fn().mockImplementation(() => ({
    get: (key: string) => mockData[key],
    set: (key: string, value: unknown) => { mockData[key] = value; },
  })),
}));

import { SyncLogStore, type SyncLogEntry } from "../sync-log";

// ─── Helpers ──────────────────────────────────────────────────────────────────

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

beforeEach(() => {
  for (const k of Object.keys(mockData)) delete mockData[k];
});

// ─── Tests ────────────────────────────────────────────────────────────────────

describe("SyncLogStore", () => {
  describe("getAll", () => {
    it("returns empty array when no log exists", async () => {
      const store = new SyncLogStore();
      expect(await store.getAll()).toEqual([]);
    });

    it("returns stored entries", async () => {
      const store = new SyncLogStore();
      await store.add(makeEntry());
      const log = await store.getAll();
      expect(log).toHaveLength(1);
      expect(log[0].threadId).toBe("thread123");
    });
  });

  describe("add", () => {
    it("appends entries in insertion order", async () => {
      const store = new SyncLogStore();
      const e1 = makeEntry({ id: "e1", timestamp: "2026-04-16T10:00:00Z" });
      const e2 = makeEntry({ id: "e2", timestamp: "2026-04-16T11:00:00Z" });
      await store.add(e1);
      await store.add(e2);
      const log = await store.getAll();
      expect(log[0].id).toBe("e1");
      expect(log[1].id).toBe("e2");
    });

    it("stores all SyncAction types", async () => {
      const store = new SyncLogStore();
      await store.add(makeEntry({ id: "a", action: "append" }));
      await store.add(makeEntry({ id: "b", action: "update" }));
      await store.add(makeEntry({ id: "c", action: "skipped" }));
      const log = await store.getAll();
      expect(log.map((e) => e.action)).toEqual(["append", "update", "skipped"]);
    });

    it("trims log to last 1000 entries", async () => {
      const store = new SyncLogStore();
      // Pre-fill with 1000 entries via the backing store
      const existing: SyncLogEntry[] = Array.from({ length: 1000 }, (_, i) =>
        makeEntry({ id: `old-${i}` })
      );
      mockData["sync_log"] = existing;

      await store.add(makeEntry({ id: "new-entry" }));

      const log = await store.getAll();
      expect(log).toHaveLength(1000);
      expect(log[log.length - 1].id).toBe("new-entry");
      expect(log[0].id).toBe("old-1");
    });
  });

  describe("getRecent", () => {
    it("returns empty array when no log exists", async () => {
      const store = new SyncLogStore();
      expect(await store.getRecent()).toEqual([]);
    });

    it("returns the last N entries (default 50)", async () => {
      const store = new SyncLogStore();
      const entries: SyncLogEntry[] = Array.from({ length: 60 }, (_, i) =>
        makeEntry({ id: `e${i}` })
      );
      mockData["sync_log"] = entries;
      const recent = await store.getRecent();
      expect(recent).toHaveLength(50);
      expect(recent[0].id).toBe("e10");
      expect(recent[49].id).toBe("e59");
    });

    it("respects custom limit", async () => {
      const store = new SyncLogStore();
      const entries: SyncLogEntry[] = Array.from({ length: 20 }, (_, i) =>
        makeEntry({ id: `e${i}` })
      );
      mockData["sync_log"] = entries;
      const recent = await store.getRecent(5);
      expect(recent).toHaveLength(5);
      expect(recent[0].id).toBe("e15");
      expect(recent[4].id).toBe("e19");
    });

    it("returns all entries when log is smaller than limit", async () => {
      const store = new SyncLogStore();
      await store.add(makeEntry({ id: "only" }));
      const recent = await store.getRecent(50);
      expect(recent).toHaveLength(1);
      expect(recent[0].id).toBe("only");
    });
  });

  describe("clear", () => {
    it("removes all entries from storage", async () => {
      const store = new SyncLogStore();
      await store.add(makeEntry({ id: "e1" }));
      await store.add(makeEntry({ id: "e2" }));
      await store.clear();
      expect(await store.getAll()).toEqual([]);
    });

    it("is safe to call on an empty log", async () => {
      const store = new SyncLogStore();
      await expect(store.clear()).resolves.toBeUndefined();
    });
  });
});
