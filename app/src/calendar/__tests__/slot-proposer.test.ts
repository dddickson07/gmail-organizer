/**
 * Unit tests for the slot proposer.
 * Ported from the extension with additional tests for the new 30-min default.
 */

import { describe, it, expect } from "vitest";
import { generateSlotProposals, isConflict } from "../slot-proposer";
import type { ClassificationResult } from "../../classify/types";
import type { BusyBlock } from "../types";

// ─── Fixture ──────────────────────────────────────────────────────────────────

const mockClassification: ClassificationResult = {
  threadId: "abc123",
  subject: "Meeting request",
  from: "alice@example.com",
  to: "bob@example.com",
  date: "2026-04-16T10:00:00Z",
  detectedIntent: "meeting_request",
  confidence: 0.9,
  proposedTimes: [{ time: "2026-04-20T14:00:00", description: "Tuesday at 2pm" }],
  attendees: [
    { email: "alice@example.com", role: "from" },
    { email: "bob@example.com", role: "to" },
  ],
  meetingPhrases: ["let's sync up"],
};

// ─── Tests ────────────────────────────────────────────────────────────────────

describe("generateSlotProposals", () => {
  it("generates 1–3 slots", () => {
    const now = new Date("2026-04-16T09:00:00Z");
    const slots = generateSlotProposals(mockClassification, [], { now, userTz: "UTC" });
    expect(slots.length).toBeGreaterThanOrEqual(1);
    expect(slots.length).toBeLessThanOrEqual(3);
  });

  it("defaults to 30-minute slots", () => {
    const now = new Date("2026-04-16T09:00:00Z");
    const slots = generateSlotProposals(mockClassification, [], { now, userTz: "UTC" });
    for (const slot of slots) {
      const durationMs =
        new Date(slot.endTime).getTime() - new Date(slot.startTime).getTime();
      expect(durationMs).toBe(30 * 60 * 1000);
    }
  });

  it("respects custom durationMinutes=60", () => {
    const now = new Date("2026-04-16T09:00:00Z");
    const slots = generateSlotProposals(mockClassification, [], {
      durationMinutes: 60,
      now,
      userTz: "UTC",
    });
    for (const slot of slots) {
      const durationMs =
        new Date(slot.endTime).getTime() - new Date(slot.startTime).getTime();
      expect(durationMs).toBe(60 * 60 * 1000);
    }
  });

  it("excludes busy slots", () => {
    const now = new Date("2026-04-16T09:00:00Z");
    const busyBlocks: BusyBlock[] = [
      { startTime: "2026-04-17T08:00:00Z", endTime: "2026-04-19T18:00:00Z" },
    ];
    const slots = generateSlotProposals(mockClassification, busyBlocks, { now, userTz: "UTC" });
    for (const slot of slots) {
      const slotStart = new Date(slot.startTime);
      expect(slotStart.getTime()).toBeGreaterThan(
        new Date("2026-04-19T18:00:00Z").getTime()
      );
    }
  });

  it("stays within working hours (9am–6pm)", () => {
    const now = new Date("2026-04-16T09:00:00Z");
    const slots = generateSlotProposals(mockClassification, [], { now, userTz: "UTC" });
    for (const slot of slots) {
      const hour = new Date(slot.startTime).getHours();
      expect(hour).toBeGreaterThanOrEqual(9);
      expect(hour).toBeLessThan(18);
    }
  });

  it("skips weekends", () => {
    const now = new Date("2026-04-17T09:00:00Z"); // Friday
    const slots = generateSlotProposals(mockClassification, [], { now, userTz: "UTC" });
    for (const slot of slots) {
      const dow = new Date(slot.startTime).getDay();
      expect([0, 6]).not.toContain(dow);
    }
  });

  it("slots have score (0,1] and non-empty reason", () => {
    const now = new Date("2026-04-16T09:00:00Z");
    const slots = generateSlotProposals(mockClassification, [], { now, userTz: "UTC" });
    for (const slot of slots) {
      expect(slot.score).toBeGreaterThan(0);
      expect(slot.score).toBeLessThanOrEqual(1);
      expect(slot.reason).toBeTruthy();
    }
  });

  it("sorts by score descending", () => {
    const now = new Date("2026-04-16T09:00:00Z");
    const slots = generateSlotProposals(mockClassification, [], { now, userTz: "UTC" });
    for (let i = 1; i < slots.length; i++) {
      expect(slots[i - 1].score).toBeGreaterThanOrEqual(slots[i].score);
    }
  });

  it("handles multiple busy blocks without overlap", () => {
    const now = new Date("2026-04-16T09:00:00Z");
    const busyBlocks: BusyBlock[] = [
      { startTime: "2026-04-17T09:00:00Z", endTime: "2026-04-17T11:00:00Z" },
      { startTime: "2026-04-17T14:00:00Z", endTime: "2026-04-17T16:00:00Z" },
    ];
    const slots = generateSlotProposals(mockClassification, busyBlocks, { now, userTz: "UTC" });
    for (const slot of slots) {
      const s = new Date(slot.startTime).getTime();
      const e = new Date(slot.endTime).getTime();
      for (const busy of busyBlocks) {
        const bs = new Date(busy.startTime).getTime();
        const be = new Date(busy.endTime).getTime();
        expect(e).toBeLessThanOrEqual(bs);
        // OR slotStart >= busyEnd — at least one must be true
        const noOverlap = e <= bs || s >= be;
        expect(noOverlap).toBe(true);
      }
    }
  });
});

describe("isConflict", () => {
  it("returns false when no busy blocks", () => {
    const slot = { start: new Date("2026-04-20T10:00:00Z"), end: new Date("2026-04-20T11:00:00Z") };
    expect(isConflict(slot, [])).toBe(false);
  });

  it("returns true when slot overlaps a busy block", () => {
    const slot = { start: new Date("2026-04-20T10:00:00Z"), end: new Date("2026-04-20T11:00:00Z") };
    const busy: BusyBlock[] = [{ startTime: "2026-04-20T10:30:00Z", endTime: "2026-04-20T12:00:00Z" }];
    expect(isConflict(slot, busy)).toBe(true);
  });

  it("returns false when slot is entirely before busy block", () => {
    const slot = { start: new Date("2026-04-20T08:00:00Z"), end: new Date("2026-04-20T09:00:00Z") };
    const busy: BusyBlock[] = [{ startTime: "2026-04-20T10:00:00Z", endTime: "2026-04-20T11:00:00Z" }];
    expect(isConflict(slot, busy)).toBe(false);
  });

  it("returns false when slot is entirely after busy block", () => {
    const slot = { start: new Date("2026-04-20T12:00:00Z"), end: new Date("2026-04-20T13:00:00Z") };
    const busy: BusyBlock[] = [{ startTime: "2026-04-20T10:00:00Z", endTime: "2026-04-20T11:00:00Z" }];
    expect(isConflict(slot, busy)).toBe(false);
  });
});
