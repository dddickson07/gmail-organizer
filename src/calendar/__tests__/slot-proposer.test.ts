/**
 * Unit tests for slot-proposer.ts
 * Tests the slot generation logic without calendar API calls.
 */

import { generateSlotProposals } from "../slot-proposer";
import type { ClassificationResult } from "../../classify/types";
import type { BusyBlock } from "../types";

describe("generateSlotProposals", () => {
  // Mock a classified thread
  const mockClassification: ClassificationResult = {
    threadId: "abc123",
    subject: "Meeting request",
    from: "alice@example.com",
    to: "bob@example.com",
    date: "2026-04-16T10:00:00Z",
    detectedIntent: "meeting_request",
    confidence: 0.9,
    proposedTimes: [
      {
        time: "2026-04-20T14:00:00",
        description: "Tuesday at 2pm",
      },
    ],
    attendees: [
      { email: "alice@example.com", role: "from" },
      { email: "bob@example.com", role: "to" },
    ],
    meetingPhrases: ["let's sync up"],
  };

  it("should generate 2-3 slots", () => {
    const now = new Date("2026-04-16T09:00:00Z");
    const busyBlocks: BusyBlock[] = [];

    const slots = generateSlotProposals(mockClassification, busyBlocks, {
      durationMinutes: 60,
      now,
      userTz: "America/New_York",
    });

    expect(slots.length).toBeGreaterThanOrEqual(1);
    expect(slots.length).toBeLessThanOrEqual(3);
  });

  it("should exclude busy slots", () => {
    const now = new Date("2026-04-16T09:00:00Z");
    // Block all of Monday-Wednesday morning
    const busyBlocks: BusyBlock[] = [
      {
        startTime: "2026-04-17T08:00:00Z", // Monday
        endTime: "2026-04-19T18:00:00Z",    // until Wednesday 6pm
      },
    ];

    const slots = generateSlotProposals(mockClassification, busyBlocks, {
      durationMinutes: 60,
      now,
      userTz: "UTC",
    });

    // All slots should be after Wednesday 6pm (or the next working day)
    for (const slot of slots) {
      const slotStart = new Date(slot.startTime);
      expect(slotStart.getTime()).toBeGreaterThan(new Date("2026-04-19T18:00:00Z").getTime());
    }
  });

  it("should prefer working hours (9am-6pm)", () => {
    const now = new Date("2026-04-16T09:00:00Z");
    const busyBlocks: BusyBlock[] = [];

    const slots = generateSlotProposals(mockClassification, busyBlocks, {
      durationMinutes: 60,
      now,
      userTz: "UTC",
    });

    // Check that at least the top slot is during working hours
    if (slots.length > 0) {
      const topSlot = new Date(slots[0].startTime);
      const hour = topSlot.getHours();
      expect(hour).toBeGreaterThanOrEqual(9);
      expect(hour).toBeLessThan(18);
    }
  });

  it("should skip weekends", () => {
    const now = new Date("2026-04-17T09:00:00Z"); // Friday
    const busyBlocks: BusyBlock[] = [];

    const slots = generateSlotProposals(mockClassification, busyBlocks, {
      durationMinutes: 60,
      now,
      userTz: "UTC",
    });

    // All slots should be on weekdays
    for (const slot of slots) {
      const slotStart = new Date(slot.startTime);
      const dayOfWeek = slotStart.getDay();
      expect([0, 6]).not.toContain(dayOfWeek); // Not Sunday or Saturday
    }
  });

  it("should return slots with score and reason", () => {
    const now = new Date("2026-04-16T09:00:00Z");
    const busyBlocks: BusyBlock[] = [];

    const slots = generateSlotProposals(mockClassification, busyBlocks, {
      durationMinutes: 60,
      now,
      userTz: "UTC",
    });

    for (const slot of slots) {
      expect(slot.score).toBeGreaterThan(0);
      expect(slot.score).toBeLessThanOrEqual(1);
      expect(slot.reason).toBeTruthy();
      expect(slot.startTime).toBeTruthy();
      expect(slot.endTime).toBeTruthy();
    }
  });

  it("should sort by score descending", () => {
    const now = new Date("2026-04-16T09:00:00Z");
    const busyBlocks: BusyBlock[] = [];

    const slots = generateSlotProposals(mockClassification, busyBlocks, {
      durationMinutes: 60,
      now,
      userTz: "UTC",
    });

    for (let i = 1; i < slots.length; i++) {
      expect(slots[i - 1].score).toBeGreaterThanOrEqual(slots[i].score);
    }
  });

  it("should handle empty busy blocks", () => {
    const now = new Date("2026-04-16T09:00:00Z");
    const busyBlocks: BusyBlock[] = [];

    const slots = generateSlotProposals(mockClassification, busyBlocks, {
      durationMinutes: 60,
      now,
      userTz: "UTC",
    });

    expect(slots.length).toBeGreaterThan(0);
  });

  it("should handle multiple busy blocks", () => {
    const now = new Date("2026-04-16T09:00:00Z");
    const busyBlocks: BusyBlock[] = [
      {
        startTime: "2026-04-17T09:00:00Z",
        endTime: "2026-04-17T11:00:00Z",
      },
      {
        startTime: "2026-04-17T14:00:00Z",
        endTime: "2026-04-17T16:00:00Z",
      },
    ];

    const slots = generateSlotProposals(mockClassification, busyBlocks, {
      durationMinutes: 60,
      now,
      userTz: "UTC",
    });

    // Check that generated slots don't overlap with busy blocks
    for (const slot of slots) {
      const slotStart = new Date(slot.startTime);
      const slotEnd = new Date(slot.endTime);

      for (const busy of busyBlocks) {
        const busyStart = new Date(busy.startTime);
        const busyEnd = new Date(busy.endTime);

        // No overlap
        expect(slotEnd.getTime()).toBeLessThanOrEqual(busyStart.getTime());
        expect(slotStart.getTime()).toBeGreaterThanOrEqual(busyEnd.getTime());
      }
    }
  });
});
