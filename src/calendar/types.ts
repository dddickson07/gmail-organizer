/**
 * Phase 2: Calendar integration types for event proposals.
 */

export interface ProposedSlot {
  startTime: string; // ISO 8601 timestamp
  endTime: string;   // ISO 8601 timestamp
  score: number;     // 0-1; higher = better fit
  reason: string;    // Human-readable explanation
}

export interface EventProposal {
  threadId: string;
  subject: string;
  attendees: string[]; // Email addresses
  slot: ProposedSlot;
  status: "pending" | "confirmed" | "declined";
  createdAt: string;  // ISO 8601 timestamp
  confirmedAt?: string; // Set when user confirms
}

export interface BusyBlock {
  startTime: string; // ISO 8601
  endTime: string;
}

export interface CalendarAvailability {
  busyBlocks: BusyBlock[];
}
