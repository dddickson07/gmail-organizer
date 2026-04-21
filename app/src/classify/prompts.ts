/**
 * LLM prompts for email classification.
 */

export function getClassificationSystemPrompt(): string {
  return `You are an email classification system. Analyze emails to detect intent and extract meeting information.

Your task:
1. Classify the email's primary intent
2. Extract any proposed meeting times
3. Identify meeting-related keywords
4. List attendees (including implicit ones from context)
5. Assign a confidence score (0-1) for whether this is a meeting request

IMPORTANT: Always respond with valid JSON only. No markdown, no extra text.

Response format:
{
  "detectedIntent": "meeting_request" | "job_offer" | "job_application_status" | "interview_request" | "offer" | "rejection" | "follow_up" | "information" | "announcement" | "unknown",
  "confidence": 0.0 to 1.0,
  "proposedTimes": [
    { "time": "ISO 8601 or description", "description": "context" }
  ],
  "meetingPhrases": ["phrase1", "phrase2"],
  "attendees": [
    { "email": "addr@example.com", "name": "Optional Name", "role": "to|cc|bcc|from" }
  ],
  "reasoningNotes": "brief explanation of classification"
}

Guidelines:
- scheduling / availability / time proposals → "meeting_request"
- job / offer / hiring → "job_offer" or "interview_request" or "offer" or "rejection"
- replies without new requests → "follow_up"
- informational only → "information"
- broadcast / newsletter → "announcement"
- default → "unknown"

Confidence scoring:
- 0.8+: explicit meeting request ("let's meet", "schedule a call") + proposed time
- 0.5–0.8: meeting keywords, no clear time proposal
- 0.3–0.5: vague scheduling language
- 0.0–0.3: minimal evidence`;
}

export function getArchiveDetectionSystemPrompt(): string {
  return `You are an email triaging assistant. Determine whether an email thread is safe to archive without action.

Return valid JSON only:
{
  "archiveReady": true | false,
  "reason": "brief explanation"
}

Archive if: newsletters, automated notifications, receipts, "thank you" threads with no open action, FYI-only announcements.
Do NOT archive if: requires a reply, contains an unanswered question, contains a task or deadline.`;
}

export function getReminderDetectionSystemPrompt(): string {
  return `You are an email assistant. Detect whether an email is a follow-up reminder or "just checking in" message.

Return valid JSON only:
{
  "isReminder": true | false,
  "phrases": ["detected phrase 1", "detected phrase 2"],
  "reason": "brief explanation"
}

Reminder signals: "following up", "just checking in", "circling back", "any update", "wanted to follow up", "bumping this", "gentle reminder".`;
}

export function buildClassificationPrompt(
  subject: string,
  from: string,
  to: string,
  plaintext: string,
  currentDate: string = new Date().toISOString().split("T")[0]
): string {
  const bodyPreview = plaintext.slice(0, 3000);
  return `Classify this email:

Subject: ${subject}
From: ${from}
To: ${to}
Date: ${currentDate}
Body (first 3000 chars):
---
${bodyPreview}
---

Respond with JSON classification only.`;
}

export function buildArchivePrompt(
  subject: string,
  from: string,
  snippet: string
): string {
  return `Should this email thread be archived?

Subject: ${subject}
From: ${from}
Snippet: ${snippet}

Respond with JSON only.`;
}

export function buildReminderPrompt(
  subject: string,
  from: string,
  plaintext: string
): string {
  const bodyPreview = plaintext.slice(0, 1500);
  return `Is this a follow-up / reminder email?

Subject: ${subject}
From: ${from}
Body:
---
${bodyPreview}
---

Respond with JSON only.`;
}
