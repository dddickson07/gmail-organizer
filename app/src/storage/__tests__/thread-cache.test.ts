/**
 * Unit tests for the ThreadCacheStore (new in Electron app).
 */

import { describe, it, expect, beforeEach, vi, afterEach } from "vitest";
import type { GmailThread } from "../../gmail/client";

// ─── electron-store mock ──────────────────────────────────────────────────────

const mockData: Record<string, unknown> = {};

vi.mock("electron-store", () => ({
  default: vi.fn().mockImplementation(() => ({
    get: (key: string) => mockData[key],
    set: (key: string, value: unknown) => { mockData[key] = value; },
  })),
}));

import { ThreadCacheStore } from "../thread-cache";

// ─── Helpers ──────────────────────────────────────────────────────────────────

const THREAD: GmailThread = {
  id: "t1",
  historyId: "h1",
  messages: [],
};

beforeEach(() => {
  for (const k of Object.keys(mockData)) delete mockData[k];
  vi.useFakeTimers();
});

afterEach(() => {
  vi.useRealTimers();
});

// ─── Tests ────────────────────────────────────────────────────────────────────

describe("ThreadCacheStore", () => {
  it("returns undefined on cache miss", () => {
    const cache = new ThreadCacheStore();
    expect(cache.get("missing")).toBeUndefined();
  });

  it("returns the cached thread on hit", () => {
    const cache = new ThreadCacheStore();
    cache.set("t1", THREAD);
    const result = cache.get("t1");
    expect(result?.id).toBe("t1");
  });

  it("returns undefined after TTL expires (1 hour)", () => {
    const cache = new ThreadCacheStore();
    cache.set("t1", THREAD);
    // Advance time by 61 minutes
    vi.advanceTimersByTime(61 * 60 * 1000);
    expect(cache.get("t1")).toBeUndefined();
  });

  it("returns cached thread before TTL expires", () => {
    const cache = new ThreadCacheStore();
    cache.set("t1", THREAD);
    vi.advanceTimersByTime(59 * 60 * 1000);
    expect(cache.get("t1")).toBeDefined();
  });

  it("evicts a specific entry", () => {
    const cache = new ThreadCacheStore();
    cache.set("t1", THREAD);
    cache.evict("t1");
    expect(cache.get("t1")).toBeUndefined();
  });

  it("evictExpired removes only expired entries", () => {
    const cache = new ThreadCacheStore();
    cache.set("t1", THREAD);
    vi.advanceTimersByTime(30 * 60 * 1000); // 30 min
    cache.set("t2", { ...THREAD, id: "t2" });
    vi.advanceTimersByTime(35 * 60 * 1000); // total: 65 min (t1 expired, t2 still valid)

    cache.evictExpired();
    expect(cache.get("t1")).toBeUndefined();
    expect(cache.get("t2")).toBeDefined();
  });

  it("clear removes all entries", () => {
    const cache = new ThreadCacheStore();
    cache.set("t1", THREAD);
    cache.set("t2", { ...THREAD, id: "t2" });
    cache.clear();
    expect(cache.size()).toBe(0);
  });

  it("size counts all entries (including expired)", () => {
    const cache = new ThreadCacheStore();
    cache.set("t1", THREAD);
    cache.set("t2", { ...THREAD, id: "t2" });
    expect(cache.size()).toBe(2);
  });
});
