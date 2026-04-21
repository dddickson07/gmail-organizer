/**
 * Calendar integration types for the Electron app.
 */

export interface ProposedSlot {
  startTime: string; // ISO 8601 timestamp
  endTime: string;   // ISO 8601 timestamp
  score: number;     // 0–1; higher = better fit
  reason: string;    // Human-readable description
}

export interface EventProposal {
  threadId: string;
  subject: string;
  attendees: string[]; // Email addresses
  slot: ProposedSlot;
  status: "pending" | "confirmed" | "declined";
  createdAt: string;    // ISO 8601 timestamp
  confirmedAt?: string; // Set when user confirms
}

export interface BusyBlock {
  startTime: string; // ISO 8601
  endTime: string;
}

export interface CalendarAvailability {
  busyBlocks: BusyBlock[];
}

export interface CalendarEvent {
  id: string;
  summary?: string;
  description?: string;
  start: { dateTime?: string; date?: string; timeZone?: string };
  end: { dateTime?: string; date?: string; timeZone?: string };
  attendees?: Array<{
    email: string;
    displayName?: string;
    responseStatus?: string;
    optional?: boolean;
  }>;
  status?: string;
  htmlLink?: string;
}

export interface SlotProposerOptions {
  durationMinutes?: number; // default 30
  now?: Date;
  userTz?: string;
}
