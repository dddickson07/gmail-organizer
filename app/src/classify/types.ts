/**
 * Classification types for the email classifier.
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
  /** ISO 8601 or natural language (e.g. "2026-04-20T14:00:00" or "next Tuesday 2pm") */
  time: string;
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

  // Intent
  detectedIntent: DetectedIntent;
  confidence: number; // 0–1

  // Structured extraction
  proposedTimes: ProposedTime[];
  attendees: Attendee[];
  meetingPhrases: string[];

  // Debugging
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

/** Lightweight thread reference for classifier input (minimal payload). */
export interface Thread {
  id: string;
  subject: string;
  from: string;
  to: string;
  date: string;
  snippet?: string;
  labelIds?: string[];
}
