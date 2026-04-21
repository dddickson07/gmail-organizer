/**
 * Unit tests for proposals storage.
 * Mocks electron-store rather than chrome.storage.
 */

import { describe, it, expect, beforeEach, vi } from "vitest";
import type { EventProposal } from "../../calendar/types";

// ─── electron-store mock ──────────────────────────────────────────────────────

const mockData: Record<string, unknown> = {};

vi.mock("electron-store", () => {
  return {
    default: vi.fn().mockImplementation(() => ({
      get: (key: string) => mockData[key],
      set: (key: string, value: unknown) => { mockData[key] = value; },
    })),
  };
});

// Import AFTER mock is set up
import { ProposalsStore } from "../proposals";

// ─── Helpers ──────────────────────────────────────────────────────────────────

const BASE_PROPOSAL: EventProposal = {
  threadId: "thread123",
  subject: "Meeting Request",
  attendees: ["alice@example.com"],
  slot: {
    startTime: "2026-04-20T14:00:00Z",
    endTime: "2026-04-20T14:30:00Z",
    score: 0.85,
    reason: "Monday 2:00 PM – 2:30 PM (UTC)",
  },
  status: "pending",
  createdAt: "2026-04-16T10:00:00Z",
};

beforeEach(() => {
  // Reset backing store
  for (const k of Object.keys(mockData)) delete mockData[k];
});

// ─── Tests ────────────────────────────────────────────────────────────────────

describe("ProposalsStore", () => {
  describe("list", () => {
    it("returns empty array when no proposals stored", async () => {
      const store = new ProposalsStore();
      expect(await store.list()).toEqual([]);
    });

    it("returns all stored proposals", async () => {
      const store = new ProposalsStore();
      await store.save(BASE_PROPOSAL);
      const results = await store.list();
      expect(results).toHaveLength(1);
      expect(results[0].threadId).toBe("thread123");
    });
  });

  describe("save (idempotent)", () => {
    it("saves a new proposal", async () => {
      const store = new ProposalsStore();
      await store.save(BASE_PROPOSAL);
      expect(await store.list()).toHaveLength(1);
    });

    it("does not duplicate on repeated save of same threadId+startTime", async () => {
      const store = new ProposalsStore();
      await store.save(BASE_PROPOSAL);
      await store.save(BASE_PROPOSAL);
      expect(await store.list()).toHaveLength(1);
    });

    it("stores multiple proposals with different keys", async () => {
      const store = new ProposalsStore();
      const p2: EventProposal = {
        ...BASE_PROPOSAL,
        threadId: "thread456",
        slot: { ...BASE_PROPOSAL.slot, startTime: "2026-04-21T09:00:00Z" },
      };
      await store.save(BASE_PROPOSAL);
      await store.save(p2);
      expect(await store.list()).toHaveLength(2);
    });

    it("updates existing proposal fields on re-save", async () => {
      const store = new ProposalsStore();
      await store.save(BASE_PROPOSAL);
      await store.save({ ...BASE_PROPOSAL, subject: "Updated Subject" });
      const stored = await store.list();
      expect(stored).toHaveLength(1);
      expect(stored[0].subject).toBe("Updated Subject");
    });
  });

  describe("updateStatus", () => {
    it("updates status from pending to confirmed", async () => {
      const store = new ProposalsStore();
      await store.save(BASE_PROPOSAL);
      await store.updateStatus(
        "thread123",
        "2026-04-20T14:00:00Z",
        "confirmed",
        "2026-04-16T11:00:00Z"
      );
      const stored = await store.list();
      expect(stored[0].status).toBe("confirmed");
      expect(stored[0].confirmedAt).toBe("2026-04-16T11:00:00Z");
    });

    it("updates status to declined", async () => {
      const store = new ProposalsStore();
      await store.save(BASE_PROPOSAL);
      await store.updateStatus("thread123", "2026-04-20T14:00:00Z", "declined");
      expect((await store.list())[0].status).toBe("declined");
    });

    it("does not affect unrelated proposals", async () => {
      const store = new ProposalsStore();
      const p2: EventProposal = {
        ...BASE_PROPOSAL,
        threadId: "thread456",
        slot: { ...BASE_PROPOSAL.slot, startTime: "2026-04-21T09:00:00Z" },
      };
      await store.save(BASE_PROPOSAL);
      await store.save(p2);
      await store.updateStatus("thread123", "2026-04-20T14:00:00Z", "confirmed");
      const stored = await store.list();
      const unrelated = stored.find((p) => p.threadId === "thread456")!;
      expect(unrelated.status).toBe("pending");
    });
  });

  describe("remove", () => {
    it("removes a specific proposal", async () => {
      const store = new ProposalsStore();
      await store.save(BASE_PROPOSAL);
      await store.remove("thread123", "2026-04-20T14:00:00Z");
      expect(await store.list()).toHaveLength(0);
    });

    it("does not affect other proposals", async () => {
      const store = new ProposalsStore();
      const p2: EventProposal = {
        ...BASE_PROPOSAL,
        threadId: "thread456",
        slot: { ...BASE_PROPOSAL.slot, startTime: "2026-04-21T09:00:00Z" },
      };
      await store.save(BASE_PROPOSAL);
      await store.save(p2);
      await store.remove("thread123", "2026-04-20T14:00:00Z");
      const stored = await store.list();
      expect(stored).toHaveLength(1);
      expect(stored[0].threadId).toBe("thread456");
    });
  });

  describe("getByStatus", () => {
    it("filters by pending", async () => {
      const store = new ProposalsStore();
      const p2: EventProposal = {
        ...BASE_PROPOSAL,
        threadId: "thread456",
        status: "confirmed",
        slot: { ...BASE_PROPOSAL.slot, startTime: "2026-04-21T09:00:00Z" },
      };
      await store.save(BASE_PROPOSAL);
      await store.save(p2);
      const pending = await store.getByStatus("pending");
      expect(pending).toHaveLength(1);
      expect(pending[0].threadId).toBe("thread123");
    });

    it("filters by confirmed", async () => {
      const store = new ProposalsStore();
      const p2: EventProposal = {
        ...BASE_PROPOSAL,
        threadId: "thread456",
        status: "confirmed",
        slot: { ...BASE_PROPOSAL.slot, startTime: "2026-04-21T09:00:00Z" },
      };
      await store.save(BASE_PROPOSAL);
      await store.save(p2);
      const confirmed = await store.getByStatus("confirmed");
      expect(confirmed).toHaveLength(1);
      expect(confirmed[0].threadId).toBe("thread456");
    });
  });

  describe("clear", () => {
    it("removes all proposals", async () => {
      const store = new ProposalsStore();
      await store.save(BASE_PROPOSAL);
      await store.clear();
      expect(await store.list()).toHaveLength(0);
    });
  });
});
