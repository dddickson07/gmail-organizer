# Phase 1 API Reference

Quick reference for using Phase 1 classification functionality.

---

## Main Entry Point

### `classifyInboxThreads(token, settings, query?, maxResults?)`

Classify Gmail threads with meeting detection.

**Signature:**
```typescript
async function classifyInboxThreads(
  token: string,
  settings: ExtensionSettings,
  query?: string,
  maxResults: number = 10
): Promise<ClassificationResult[]>
```

**Parameters:**
- `token` — Google OAuth token (from `chrome.identity.getAuthToken`)
- `settings` — Extension settings with LLM provider and API key
- `query` — Optional Gmail search query (e.g., `"is:unread"`, `"from:alice@example.com"`)
- `maxResults` — Max threads to classify (default 10, max 50)

**Returns:** Array of `ClassificationResult` objects

**Example:**
```typescript
const settings = await loadSettings();
const token = await getGoogleToken(true);

const results = await classifyInboxThreads(
  token,
  settings,
  'is:unread',  // Gmail query
  10            // max results
);

console.log(JSON.stringify(results, null, 2));
```

**Error handling:**
- LLM failures → returns results with `detectedIntent: "unknown"`
- MIME parsing errors → falls back to snippet
- Network errors → thrown and logged

---

## Types

### `ClassificationResult`

```typescript
interface ClassificationResult {
  // Email metadata
  threadId: string;                    // Gmail thread ID
  subject: string;                     // Email subject
  from: string;                        // Sender email
  to: string;                          // Primary recipient
  date: string;                        // Email date (ISO 8601)

  // Classification output
  detectedIntent: DetectedIntent;      // meeting_request | job_offer | follow_up | information | announcement | unknown
  confidence: number;                  // 0.0 to 1.0

  // Structured extraction
  proposedTimes: ProposedTime[];       // Extracted meeting times
  attendees: Attendee[];               // Email participants
  meetingPhrases: string[];            // Keywords indicating meeting

  // Debug info
  reasoningNotes?: string;             // Explanation from LLM
  raw_body_length?: number;            // Character count of email body
}
```

### `DetectedIntent`

```typescript
type DetectedIntent = 
  | "meeting_request"   // "Let's meet", "schedule a call", etc.
  | "job_offer"         // "We'd like to offer you", hiring language
  | "follow_up"         // Reply to previous email, no new request
  | "information"       // FYI, informational only
  | "announcement"      // Broadcast, newsletter
  | "unknown";          // Insufficient context
```

### `ProposedTime`

```typescript
interface ProposedTime {
  time: string;        // ISO 8601 timestamp or description
  description?: string; // Original phrase (e.g., "next Tuesday 2pm")
}
```

### `Attendee`

```typescript
interface Attendee {
  email: string;              // Email address
  name?: string;              // Display name (if available)
  role: "to" | "cc" | "bcc" | "from"; // Email role
}
```

### `ThreadWithBody`

Used internally; represents a thread with extracted plaintext.

```typescript
interface ThreadWithBody {
  id: string;          // Gmail thread ID
  subject: string;
  from: string;
  to: string;
  date: string;        // ISO 8601
  plaintext: string;   // Extracted email body
  html?: string;       // Optional HTML body (not returned in classifications)
}
```

---

## Lower-Level Functions

### Batch Classification

```typescript
import { classifyEmailThreads } from "./classify/classifier";

async function classifyBatch(
  settings: ExtensionSettings,
  threads: ThreadWithBody[]
): Promise<ClassificationResult[]>
```

Classify multiple threads. Called internally by `classifyInboxThreads`.

### Thread Extraction

```typescript
import { extractThreadWithBody, extractThreadsWithBodies } from "./classify/thread-extractor";

function extractThreadWithBody(thread: GmailThread): ThreadWithBody
function extractThreadsWithBodies(threads: GmailThread[]): ThreadWithBody[]
```

Convert Gmail API thread response to plaintext-body format.

### MIME Parsing

```typescript
import { parseMimeBody, extractEmailMetadata, stripHtml } from "./gmail/mime-parser";

function parseMimeBody(rawMessage: string): ParsedMimeBody
function extractEmailMetadata(headers: Record<string, string>): { from, to, subject, date }
function stripHtml(html: string): string
```

Parse RFC 2822 MIME messages and extract metadata.

---

## Agent Tool Integration

### Tool Name

```
classify_threads
```

### Tool Arguments

```json
{
  "query": "is:unread",
  "maxResults": 10
}
```

Both arguments are optional.

### Tool Call Example

LLM generates:
```json
{
  "name": "classify_threads",
  "arguments": {
    "query": "from:alice@example.com",
    "maxResults": 5
  }
}
```

Agent executes and returns classifications as JSON array to LLM.

### LLM Prompt Reference

From agent system prompt:
```
- classify_threads — arguments: { "query": string optional Gmail search, "maxResults": number optional default 10 } 
  — returns JSON array of detected intents, meeting times, attendees
```

---

## Example Workflows

### Workflow 1: Classify Unread Emails

```typescript
// User asks: "What unread emails are meeting requests?"

const results = await classifyInboxThreads(token, settings, 'is:unread', 20);
const meetingRequests = results.filter(r => r.detectedIntent === 'meeting_request' && r.confidence > 0.7);

console.log(`Found ${meetingRequests.length} meeting requests`);
meetingRequests.forEach(r => {
  console.log(`${r.subject} - ${r.proposedTimes[0]?.time || 'no time proposed'}`);
});
```

### Workflow 2: Export Classifications to Sheet

```typescript
// Phase 2+: Append classifications to Google Sheet

const results = await classifyInboxThreads(token, settings, 'is:unread', 10);
const rows = results.map(r => [
  r.threadId,
  r.subject,
  r.from,
  r.detectedIntent,
  String(r.confidence),
  r.proposedTimes.map(t => t.time).join('; '),
  r.attendees.map(a => a.email).join('; ')
]);

// Would call: sheets.appendRows(token, spreadsheetId, 'Classifications!A1', rows)
```

### Workflow 3: Filter by Confidence

```typescript
// Only show high-confidence meeting requests

const results = await classifyInboxThreads(token, settings, undefined, 30);
const highConfidence = results.filter(
  r => r.detectedIntent === 'meeting_request' && r.confidence >= 0.8
);

return highConfidence;
```

---

## Configuration

### Settings Type

```typescript
interface ExtensionSettings {
  llmProvider: "gemini" | "openai_compatible";
  llmApiKey: string;        // Must be set; checked at runtime
  llmModel: string;         // e.g., "gemini-2.0-flash" or "llama-3.3-70b-versatile"
  openaiBaseUrl: string;    // For OpenAI-compatible providers
}
```

### OAuth Scopes Required

For classification (Phase 1), only Gmail read access needed:
- `gmail.modify` — already enabled in manifest.json

(Phase 2+ will add `calendar.readonly`)

---

## Performance & Costs

### Per-Thread Cost

- **API calls:** 1 LLM call per thread
- **Time:** ~2-5 seconds per thread (LLM latency)
- **Tokens:** ~500-2000 tokens per call (depends on email length)

### Pricing Estimates (10 threads)

- **Gemini:** $0.01-0.05
- **Groq (free tier):** Free
- **OpenAI GPT-4:** $0.05-0.20

### Parallelization

Current implementation processes threads sequentially (safe, simple). Phase 2 could parallelize for better UX.

---

## Debugging

### Enable Logging

Classification logs to browser console (DevTools):

```
Fetching up to 10 threads (query: "is:unread")...
Found 8 threads.
Extracting plaintext from MIME payloads...
Classifying email intents...
```

### Inspect Results

```typescript
const results = await classifyInboxThreads(token, settings, 'is:unread', 5);
results.forEach(r => {
  console.log(`${r.threadId}: ${r.detectedIntent} (${r.confidence})`);
  if (r.reasoningNotes) console.log(`  → ${r.reasoningNotes}`);
});
```

### Check MIME Parsing

```typescript
import { parseMimeBody } from "./gmail/mime-parser";

const thread = await gmail.getThreadFull(token, threadId);
const message = thread.messages?.[0];
if (message?.payload?.body?.data) {
  const decoded = atob(message.payload.body.data);
  const parsed = parseMimeBody(decoded);
  console.log('Plaintext:', parsed.plaintext.slice(0, 200));
}
```

---

## Error Codes & Messages

| Error | Cause | Recovery |
|-------|-------|----------|
| `LLM call failed` | API error, network, invalid key | Logs and returns `{..., confidence: 0, detectedIntent: "unknown"}` |
| `Failed to parse JSON` | LLM returned invalid JSON | Falls back to `detectedIntent: "unknown"` |
| `MIME parsing failed` | Unsupported encoding | Uses email snippet instead |
| `No Google OAuth token` | `getGoogleToken()` failed | Thrown; caller must handle auth |
| `No LLM API key` | Settings missing key | Thrown; user must configure in options |

---

## See Also

- **PHASE_1.md** — Detailed Phase 1 guide and implementation notes
- **ASSUMPTIONS.md** — Design decisions and architecture
- **AUDIT.md** — Full code audit and existing system review
- **IMPLEMENTATION_SUMMARY.md** — Project status and deliverables

