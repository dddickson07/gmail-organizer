# Phase 1: Email Classification & Meeting Intent Detection

## Overview

Phase 1 implements **read-only** email classification:
- Fetch Gmail threads with full message bodies (via Gmail API format=full)
- Extract plaintext from RFC 2822 MIME payloads
- Use LLM (Gemini or OpenAI-compatible) to classify email intent
- Output structured JSON with detected intent, meeting times, attendees, and confidence scores

**No writes, no user confirmation needed.** Classification runs read-only and logs results.

---

## Architecture

### New Modules

#### `src/classify/types.ts`
- `ClassificationResult` — output schema for classified emails
- `DetectedIntent` — enum of intent types: `meeting_request`, `job_offer`, `follow_up`, `information`, `announcement`, `unknown`
- `ProposedTime`, `Attendee` — structured extraction of times and people

#### `src/classify/prompts.ts`
- LLM system prompts for classification
- Classification prompt builder with email metadata

#### `src/classify/classifier.ts`
- `classifyEmailThread()` — classify a single thread
- `classifyEmailThreads()` — batch classify multiple threads
- LLM response parsing and validation

#### `src/classify/thread-extractor.ts`
- `extractThreadWithBody()` — convert Gmail API thread → `ThreadWithBody`
- Extract plaintext from MIME payloads using the new MIME parser
- Combine all message bodies in a thread

#### `src/classify/index.ts`
- Main entry point: `classifyInboxThreads(token, settings, query?, maxResults?)`
- Full pipeline: fetch → extract → classify

#### `src/gmail/mime-parser.ts` (new)
- `parseMimeBody()` — parse RFC 2822 MIME message
- Handle multipart messages (text/plain, text/html, etc.)
- Decode base64 and quoted-printable content
- `stripHtml()` — convert HTML to plaintext

#### `src/gmail/client.ts` (extended)
- `getThreadFull(token, threadId)` — fetch thread with format=full

### Agent Integration

The agent system now has a new **read-only tool**:
```json
{
  "name": "classify_threads",
  "arguments": {
    "query": "is:unread",        // optional Gmail search query
    "maxResults": 10              // optional limit
  }
}
```

Calling this tool returns classifications as JSON array, which the LLM can analyze and present to the user.

---

## Data Schemas

### ClassificationResult

```typescript
interface ClassificationResult {
  threadId: string;
  subject: string;
  from: string;
  to: string;
  date: string;

  // Intent classification
  detectedIntent: DetectedIntent;      // "meeting_request", etc.
  confidence: number;                  // 0-1; high = likely meeting

  // Structured extraction
  proposedTimes: ProposedTime[];       // e.g. { time: "2026-04-20T14:00:00", description: "next Tuesday 2pm" }
  attendees: Attendee[];               // email, name, role
  meetingPhrases: string[];            // e.g. ["let's meet", "would you have time"]

  // Debug
  reasoningNotes?: string;
  raw_body_length?: number;
}
```

### ProposedTime

```typescript
interface ProposedTime {
  time: string;           // ISO 8601 or description
  description?: string;   // context/original phrase
}
```

### Attendee

```typescript
interface Attendee {
  email: string;
  name?: string;
  role: "to" | "cc" | "bcc" | "from";
}
```

---

## Usage

### Via Agent Chat

Ask the agent to classify unread emails:

```
User: "Classify my unread emails and tell me which are meeting requests."

Agent calls: classify_threads with query="is:unread", maxResults=10

Agent receives JSON with classifications and presents them in user-facing text.
```

### Programmatic (for testing)

From the background service worker:

```typescript
import { classifyInboxThreads } from "./classify";

async function testClassification() {
  const token = await getGoogleToken(true);
  const settings = await loadSettings();
  
  const results = await classifyInboxThreads(
    token,
    settings,
    'is:unread',    // Gmail query
    10              // max results
  );
  
  console.log(JSON.stringify(results, null, 2));
}
```

### JSON Output Example

```json
[
  {
    "threadId": "abc123",
    "subject": "Meeting Request for Project Sync",
    "from": "alice@example.com",
    "to": "me@example.com",
    "date": "2026-04-16T10:00:00Z",
    "detectedIntent": "meeting_request",
    "confidence": 0.92,
    "proposedTimes": [
      {
        "time": "2026-04-20T14:00:00",
        "description": "Tuesday at 2pm"
      }
    ],
    "attendees": [
      {
        "email": "alice@example.com",
        "name": "Alice Smith",
        "role": "from"
      },
      {
        "email": "me@example.com",
        "role": "to"
      }
    ],
    "meetingPhrases": [
      "let's sync up on the project",
      "would Tuesday 2pm work for you"
    ],
    "reasoningNotes": "Clear meeting request with specific time proposal.",
    "raw_body_length": 450
  }
]
```

---

## MIME Parsing Details

### Supported Formats

- **Single-part plain text** — extracted directly
- **Single-part HTML** — HTML tags stripped, plaintext returned
- **Multipart messages** — all text/plain parts extracted; if none, HTML converted to plaintext
- **Base64 and quoted-printable encoding** — automatically decoded

### Known Limitations

1. **No attachments** — inline images/attachments not extracted (Phase 2 scope)
2. **No nested multipart** — only one level of multipart handled (Phase 2: improve)
3. **MIME headers only** — doesn't parse charset=utf-8 properly; assumes UTF-8 (Phase 2: fix)
4. **Large bodies truncated** — classification prompt limits body to 3000 chars (Phase 2: summarize long threads)

---

## LLM Classification Logic

### System Prompt

The LLM receives a system prompt (in `src/classify/prompts.ts`) that:
1. Defines intent categories
2. Provides confidence scoring guidelines
3. Requests JSON-only output (no markdown)
4. Explains how to extract times, attendees, keywords

### Response Validation

Responses are validated against the expected schema:
- Must be valid JSON
- Must have `detectedIntent` and `confidence` fields
- Invalid responses logged; fallback to `unknown` intent with 0 confidence

### Confidence Scoring Guidelines

- **0.8+** — Explicit meeting request ("let's meet", "schedule a call", etc.) + proposed time
- **0.5-0.8** — Meeting keywords ("calendar", "available", "meeting") but no clear time
- **0.3-0.5** — Vague scheduling language ("let's chat sometime")
- **0.0-0.3** — Minimal evidence of meeting intent

---

## Error Handling

All errors are caught and logged:

1. **LLM call fails** — returns `{..., detectedIntent: "unknown", confidence: 0, reasoningNotes: "Classification failed: ..."}`
2. **MIME parsing fails** — falls back to using snippet or raw message
3. **JSON parsing fails** — returns `{..., detectedIntent: "unknown", reasoningNotes: "Failed to parse JSON: ..."}`
4. **Thread fetch fails** — skipped with console.error logged

---

## Testing

### Manual Testing

1. Load the extension in Chrome (Developer mode)
2. Open Gmail
3. Open DevTools Console (background page)
4. Run (from Chrome console on background service worker):

```javascript
// Requires pasting modified code that has access to getGoogleToken, loadSettings
const token = await new Promise(resolve => 
  chrome.identity.getAuthToken({interactive: true}, resolve)
);
const settings = {
  llmProvider: "gemini",
  llmApiKey: "your-key",
  llmModel: "gemini-2.0-flash",
  openaiBaseUrl: ""
};
import('./src/classify/index.ts').then(m => 
  m.classifyInboxThreads(token, settings, 'is:unread', 3)
).then(r => console.log(JSON.stringify(r, null, 2)));
```

### Edge Cases to Test

1. Thread with no body (snippet only)
2. HTML-only thread (no plaintext)
3. Multipart with multiple text sections
4. Thread with base64-encoded body
5. Very long thread (> 3000 chars)
6. Non-English email

---

## Performance Considerations

- **Per-thread cost:** ~1-2 LLM API calls (classify + optionally re-rank)
- **Rate limits:** No backoff implemented (Phase 5 scope)
- **Parallelization:** Threads classified sequentially (could parallelize in Phase 2)
- **Local caching:** No cache yet (Phase 2: consider IndexedDB)

For 10 threads at typical LLM pricing:
- Gemini: ~1-2 cents
- OpenAI: ~1-5 cents
- Groq: free-tier friendly

---

## Integration with Phase 2+

### Phase 2: Propose Meeting Times
- Use `proposedTimes` from classifications
- Call Google Calendar API to check availability
- Return 2-3 candidate slots

### Phase 3: Chat Interface
- Let user ask "classify my meeting requests"
- Agent calls `classify_threads` tool
- Agent proposes actions (create calendar events, draft replies)

### Phase 4: Spreadsheet Sync
- Extract classifications to rows: Thread ID, Subject, Intent, Confidence, Proposed Times, Attendees
- Append to "Email Classifications" sheet via `sheets_append_rows`

### Phase 5: Audit Log
- Store classifications in IndexedDB with timestamp
- Track changes (if same thread re-classified)
- Enable undo/replay

---

## File Checklist

- [x] `src/classify/types.ts` — Classification schema
- [x] `src/classify/prompts.ts` — LLM prompts
- [x] `src/classify/classifier.ts` — Main classification logic
- [x] `src/classify/thread-extractor.ts` — Gmail thread → plaintext
- [x] `src/classify/index.ts` — Public API & pipeline
- [x] `src/classify/demo.ts` — Testing helper
- [x] `src/gmail/mime-parser.ts` — RFC 2822 parsing
- [x] `src/gmail/client.ts` (extended) — `getThreadFull()`
- [x] `src/shared/types.ts` (updated) — Added `classify_threads` read tool
- [x] `src/background/agent.ts` (updated) — Integrated classify tool

---

## Success Criteria (Acceptance)

- [x] Fetch Gmail threads with full bodies (format=full)
- [x] Extract plaintext from MIME payloads
- [x] Classify email intent using LLM
- [x] Output JSON with: threadId, subject, intent, confidence, times, attendees
- [x] No writes; read-only pipeline
- [x] No auto-send or user prompts required
- [x] Agent can call `classify_threads` tool
- [ ] Tested on 5+ real Gmail threads (manual test in extension)

---

## Known Issues & Future Work

1. **MIME parsing incomplete** — Nested multipart, complex encodings not handled
2. **Time extraction naive** — Relies on LLM; no calendar resolution
3. **No persistence** — Classifications not stored; re-classify each run
4. **Single-language bias** — Prompts in English; non-English emails may be misclassified
5. **Confidence scores heuristic** — Should use LLM token probabilities (Phase 2)

