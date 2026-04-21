/**
 * Unit tests for the ClassificationCacheStore (new in Electron app).
 */

import { describe, it, expect, beforeEach, vi } from "vitest";
import type { ClassificationResult } from "../../classify/types";

// ─── electron-store mock ──────────────────────────────────────────────────────

const mockData: Record<string, unknown> = {};

vi.mock("electron-store", () => ({
  default: vi.fn().mockImplementation(() => ({
    get: (key: string) => mockData[key],
    set: (key: string, value: unknown) => { mockData[key] = value; },
  })),
}));

import { ClassificationCacheStore } from "../classification-cache";

// ─── Helpers ──────────────────────────────────────────────────────────────────

const RESULT: ClassificationResult = {
  threadId: "t1",
  subject: "Meeting request",
  from: "alice@example.com",
  to: "bob@example.com",
  date: "2026-04-16T10:00:00Z",
  detectedIntent: "meeting_request",
  confidence: 0.9,
  proposedTimes: [],
  attendees: [],
  meetingPhrases: [],
};

beforeEach(() => {
  for (const k of Object.keys(mockData)) delete mockData[k];
});

// ─── Tests ────────────────────────────────────────────────────────────────────

describe("ClassificationCacheStore", () => {
  it("returns undefined on cache miss", () => {
    const cache = new ClassificationCacheStore();
    expect(cache.get("t1", "some snippet")).toBeUndefined();
  });

  it("returns cached result on hit (same snippet)", () => {
    const cache = new ClassificationCacheStore();
    cache.set("t1", "snippet text", RESULT);
    const result = cache.get("t1", "snippet text");
    expect(result?.detectedIntent).toBe("meeting_request");
  });

  it("returns undefined when snippet changes (cache miss)", () => {
    const cache = new ClassificationCacheStore();
    cache.set("t1", "original snippet", RESULT);
    expect(cache.get("t1", "different snippet")).toBeUndefined();
  });

  it("invalidate removes all entries for a threadId", () => {
    const cache = new ClassificationCacheStore();
    cache.set("t1", "snippet1", RESULT);
    cache.set("t1", "snippet2", { ...RESULT, confidence: 0.5 });
    cache.set("t2", "snippet3", RESULT);

    cache.invalidate("t1");

    expect(cache.get("t1", "snippet1")).toBeUndefined();
    expect(cache.get("t1", "snippet2")).toBeUndefined();
    expect(cache.get("t2", "snippet3")).toBeDefined();
  });

  it("clear removes all entries", () => {
    const cache = new ClassificationCacheStore();
    cache.set("t1", "s1", RESULT);
    cache.set("t2", "s2", RESULT);
    cache.clear();
    expect(cache.size()).toBe(0);
  });

  it("size returns the number of entries", () => {
    const cache = new ClassificationCacheStore();
    expect(cache.size()).toBe(0);
    cache.set("t1", "s1", RESULT);
    expect(cache.size()).toBe(1);
    cache.set("t2", "s2", RESULT);
    expect(cache.size()).toBe(2);
  });

  it("overwrites existing entry for same thread+snippet", () => {
    const cache = new ClassificationCacheStore();
    cache.set("t1", "snippet", RESULT);
    const updated: ClassificationResult = { ...RESULT, detectedIntent: "follow_up", confidence: 0.3 };
    cache.set("t1", "snippet", updated);
    expect(cache.size()).toBe(1);
    expect(cache.get("t1", "snippet")?.detectedIntent).toBe("follow_up");
  });
});
