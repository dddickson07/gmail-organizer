/**
 * LLM prompts for email classification and meeting detection.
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
  "detectedIntent": "meeting_request" | "job_offer" | "follow_up" | "information" | "announcement" | "unknown",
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
- If email mentions scheduling, availability, or time: likely "meeting_request"
- If it discusses a job, offer, or hiring: "job_offer"
- If it replies to previous email without new request: "follow_up"
- If it's informational only: "information"
- If broadcast/newsletter: "announcement"
- Unknown: default to "unknown"

Confidence scoring:
- 0.8+: Contains explicit meeting request ("let's meet", "schedule a call", etc.) + proposed time
- 0.5-0.8: Mentions meeting keywords but no clear time proposal
- 0.3-0.5: Vague scheduling language
- 0.0-0.3: Minimal evidence of meeting intent`;
}

export function getBodyExtractionSystemPrompt(): string {
  return `You are a structured data extractor for email bodies.
Extract any time proposals, attendees mentioned, and keywords suggesting a meeting.

Response format (JSON only):
{
  "times": ["description of proposed time"],
  "keywords": ["keyword1", "keyword2"],
  "attendees": ["email1@example.com", "email2@example.com"]
}`;
}

export function buildClassificationPrompt(
  subject: string,
  from: string,
  to: string,
  plaintext: string,
  currentDate: string = new Date().toISOString().split('T')[0]
): string {
  const bodyPreview = plaintext.slice(0, 3000); // Limit body length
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
