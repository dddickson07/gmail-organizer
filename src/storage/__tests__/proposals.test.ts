/**
 * Unit tests for proposals.ts storage layer.
 * Mocks chrome.storage.local for testing without extension context.
 */

import type { EventProposal } from "../../calendar/types";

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

import * as proposals from "../proposals";

describe("proposals storage", () => {
  beforeEach(() => {
    // Clear mock storage before each test
    Object.keys(mockStorage).forEach((key) => {
      delete mockStorage[key];
    });
  });

  const mockProposal: EventProposal = {
    threadId: "thread123",
    subject: "Meeting Request",
    attendees: ["alice@example.com"],
    slot: {
      startTime: "2026-04-20T14:00:00Z",
      endTime: "2026-04-20T15:00:00Z",
      score: 0.85,
      reason: "Tuesday 2:00 PM - 3:00 PM (EST)",
    },
    status: "pending",
    createdAt: "2026-04-16T10:00:00Z",
  };

  describe("listPendingProposals", () => {
    it("should return empty array when no proposals", async () => {
      const result = await proposals.listPendingProposals();
      expect(result).toEqual([]);
    });

    it("should return all stored proposals", async () => {
      mockStorage["sync_proposals"] = [mockProposal];

      const result = await proposals.listPendingProposals();
      expect(result).toHaveLength(1);
      expect(result[0].threadId).toBe("thread123");
    });
  });

  describe("savePendingProposal", () => {
    it("should save a new proposal", async () => {
      await proposals.savePendingProposal(mockProposal);

      const stored = await proposals.listPendingProposals();
      expect(stored).toHaveLength(1);
      expect(stored[0]).toEqual(mockProposal);
    });

    it("should be idempotent (update existing)", async () => {
      await proposals.savePendingProposal(mockProposal);
      await proposals.savePendingProposal(mockProposal);

      const stored = await proposals.listPendingProposals();
      expect(stored).toHaveLength(1);
    });

    it("should save multiple different proposals", async () => {
      const proposal2: EventProposal = {
        ...mockProposal,
        threadId: "thread456",
        slot: {
          ...mockProposal.slot,
          startTime: "2026-04-21T09:00:00Z",
          endTime: "2026-04-21T10:00:00Z",
        },
      };

      await proposals.savePendingProposal(mockProposal);
      await proposals.savePendingProposal(proposal2);

      const stored = await proposals.listPendingProposals();
      expect(stored).toHaveLength(2);
    });
  });

  describe("updateProposalStatus", () => {
    it("should update status from pending to confirmed", async () => {
      await proposals.savePendingProposal(mockProposal);

      await proposals.updateProposalStatus(
        "thread123",
        "2026-04-20T14:00:00Z",
        "confirmed",
        "2026-04-16T11:00:00Z"
      );

      const stored = await proposals.listPendingProposals();
      expect(stored[0].status).toBe("confirmed");
      expect(stored[0].confirmedAt).toBe("2026-04-16T11:00:00Z");
    });

    it("should update status to declined", async () => {
      await proposals.savePendingProposal(mockProposal);

      await proposals.updateProposalStatus(
        "thread123",
        "2026-04-20T14:00:00Z",
        "declined"
      );

      const stored = await proposals.listPendingProposals();
      expect(stored[0].status).toBe("declined");
    });

    it("should not affect other proposals", async () => {
      const proposal2: EventProposal = {
        ...mockProposal,
        threadId: "thread456",
        slot: {
          ...mockProposal.slot,
          startTime: "2026-04-21T09:00:00Z",
        },
      };

      await proposals.savePendingProposal(mockProposal);
      await proposals.savePendingProposal(proposal2);

      await proposals.updateProposalStatus(
        "thread123",
        "2026-04-20T14:00:00Z",
        "confirmed"
      );

      const stored = await proposals.listPendingProposals();
      expect(stored[0].status).toBe("confirmed");
      expect(stored[1].status).toBe("pending");
    });
  });

  describe("removeProposal", () => {
    it("should remove a specific proposal", async () => {
      await proposals.savePendingProposal(mockProposal);

      await proposals.removeProposal("thread123", "2026-04-20T14:00:00Z");

      const stored = await proposals.listPendingProposals();
      expect(stored).toHaveLength(0);
    });

    it("should not affect other proposals", async () => {
      const proposal2: EventProposal = {
        ...mockProposal,
        threadId: "thread456",
        slot: {
          ...mockProposal.slot,
          startTime: "2026-04-21T09:00:00Z",
        },
      };

      await proposals.savePendingProposal(mockProposal);
      await proposals.savePendingProposal(proposal2);

      await proposals.removeProposal("thread123", "2026-04-20T14:00:00Z");

      const stored = await proposals.listPendingProposals();
      expect(stored).toHaveLength(1);
      expect(stored[0].threadId).toBe("thread456");
    });
  });

  describe("getProposalsByStatus", () => {
    it("should filter by pending status", async () => {
      const proposal2: EventProposal = {
        ...mockProposal,
        threadId: "thread456",
        status: "confirmed",
        slot: {
          ...mockProposal.slot,
          startTime: "2026-04-21T09:00:00Z",
        },
      };

      await proposals.savePendingProposal(mockProposal);
      await proposals.savePendingProposal(proposal2);

      const pending = await proposals.getProposalsByStatus("pending");
      expect(pending).toHaveLength(1);
      expect(pending[0].threadId).toBe("thread123");
    });

    it("should filter by confirmed status", async () => {
      const proposal2: EventProposal = {
        ...mockProposal,
        threadId: "thread456",
        status: "confirmed",
        slot: {
          ...mockProposal.slot,
          startTime: "2026-04-21T09:00:00Z",
        },
      };

      await proposals.savePendingProposal(mockProposal);
      await proposals.savePendingProposal(proposal2);

      const confirmed = await proposals.getProposalsByStatus("confirmed");
      expect(confirmed).toHaveLength(1);
      expect(confirmed[0].threadId).toBe("thread456");
    });
  });

  describe("clearAllProposals", () => {
    it("should remove all proposals", async () => {
      await proposals.savePendingProposal(mockProposal);

      await proposals.clearAllProposals();

      const stored = await proposals.listPendingProposals();
      expect(stored).toHaveLength(0);
    });
  });
});
