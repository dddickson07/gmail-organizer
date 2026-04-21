/**
 * Classification types for Phase 1: Intent detection & meeting time extraction.
 */

export type DetectedIntent =
  | "meeting_request"
  | "job_offer"
  | "job_application_status"
  | "interview_request"
  | "offer"
  | "rejection"
  | "follow_up"
  | "information"
  | "announcement"
  | "unknown";

export interface ProposedTime {
  time: string; // ISO 8601 or natural language (e.g. "2026-04-20T14:00:00" or "next Tuesday 2pm")
  description?: string;
}

export interface Attendee {
  email: string;
  name?: string;
  role: "to" | "cc" | "bcc" | "from";
}

export interface ClassificationResult {
  threadId: string;
  subject: string;
  from: string;
  to: string;
  date: string;

  // Intent classification
  detectedIntent: DetectedIntent;
  confidence: number; // 0-1; high = likely meeting_request, low = uncertain

  // Structured extraction
  proposedTimes: ProposedTime[];
  attendees: Attendee[];
  meetingPhrases: string[]; // Examples: "let's meet", "would you have time", etc.

  // For debugging
  reasoningNotes?: string;
  raw_body_length?: number;
}

export interface ThreadWithBody {
  id: string;
  subject: string;
  from: string;
  to: string;
  date: string;
  plaintext: string;
  html?: string;
}
