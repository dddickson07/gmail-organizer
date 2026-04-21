# Phase 0 Audit: Gmail Organizer / Workspace AI Agent

Date: 2026-04-16

## Executive Summary

**Workspace AI Agent** is a Chrome extension that provides a conversational assistant bar on Gmail, Google Docs, and Google Sheets. The architecture separates concerns into:
- **Background service worker** — runs agent logic via LLM (Gemini or OpenAI-compatible) with tool calls
- **Content script** — injects chat UI into webpages
- **Client libraries** — Gmail API, Sheets API, and LLM providers
- **Type safety** — TypeScript throughout; strict mode enabled

**Current state:** MVP-level. Core agent infrastructure exists (chat → tool calls → reads/writes with confirmation). No meeting time detection or classification logic yet.

---

## 1. Existing Code Architecture

### 1.1 Project Structure

```
src/
├── background/
│   ├── index.ts           — message listener, settings persistence
│   └── agent.ts           — core agent loop (chat → LLM → tool execution)
├── content/
│   └── index.ts           — injects chat UI (skeleton; not reviewed in detail)
├── gmail/
│   └── client.ts          — Gmail API wrapper (list/get threads, labels, drafts, send)
├── sheets/
│   └── client.ts          — Sheets API wrapper (append rows only)
├── llm/
│   ├── gemini.ts          — Gemini API client
│   └── openaiCompatible.ts — OpenAI-compatible LLM client
├── options/
│   └── options.ts         — settings UI (not reviewed)
└── shared/
    ├── types.ts           — TypeScript definitions (settings, pending writes, tools)
    └── messages.ts        — message types (BgRequest, BgResponse)

public/manifest.json      — OAuth scopes, permissions, extension metadata
tsconfig.json            — ES2022, strict mode
vite.config.ts           — Vite build config
```

### 1.2 OAuth Scopes & Permissions

**Scopes (in manifest.json):**
- `gmail.modify` — full Gmail access (read/trash/label/draft/send)
- `spreadsheets` — Google Sheets access (append only, for now)

**Host permissions:**
- `https://www.googleapis.com/*` — Gmail & Sheets APIs
- `https://generativelanguage.googleapis.com/*` — Gemini API
- `https://api.openai.com/*`, `https://api.groq.com/*` — LLM providers

### 1.3 Gmail Client Features

**Implemented read operations:**
- `listThreads(token, query?, maxResults)` — search/fetch threads
- `getThread(token, threadId, format?)` — fetch thread details (format: "full", "metadata", "minimal")
- `listLabels(token)` — fetch all labels

**Implemented write operations:**
- `modifyThreadLabels(token, threadId, addLabelIds?, removeLabelIds?)` — add/remove labels
- `trashThread(token, threadId)` — move to trash
- `createDraft(token, { message })` — create draft from RFC 2822 MIME
- `sendDraft(token, draftId)` — send existing draft
- `buildRawRfc822(to, subject, body)` — helper to construct RFC 2822 headers

**Missing (for Phase 1):**
- Fetch full message bodies with thread context (currently only metadata)
- Extract attachment metadata
- Add/remove stars, mark read/unread

### 1.4 Agent System (background/agent.ts)

**Tool-call architecture:**
- LLM receives system prompt with tool definitions (read-only and write)
- Tool calls returned as JSON from LLM
- Read tools executed immediately (async)
- Write tools batched and returned as `PendingWriteAction[]` for user confirmation
- User confirms → extension executes writes via `executePendingWrites()`

**Read tools (auto-execute):**
- `gmail_list_threads`
- `gmail_get_thread`
- `gmail_list_labels`

**Write tools (require confirm):**
- `gmail_modify_labels`
- `gmail_trash_thread`
- `gmail_create_draft`
- `gmail_send_draft`
- `sheets_append_rows`

**System prompt:** ~40 lines. Instructs LLM to output JSON with `assistant_message` and `tool_calls` array. Explains job/application tracking use case ("gather thread IDs via gmail_list_threads then propose sheets_append_rows").

**Agent loop (runChatTurn):**
1. User sends chat message
2. LLM generates response + tool calls
3. Execute all read tools in parallel
4. If writes present: return to UI for confirmation
5. If only reads: continue loop with tool results as new user message (up to 8 steps)

### 1.5 Sheets Client

Minimal: only `appendRows(token, spreadsheetId, range, values)` for appending data.

### 1.6 LLM Providers

**Gemini (llm/gemini.ts):**
- Uses API key from settings
- `generativelanguage.googleapis.com/v1beta/models/{model}:generateContent`
- System instruction support
- Temperature: 0.3 (deterministic)

**OpenAI-compatible (llm/openaiCompatible.ts):**
- Base URL configurable (defaults to Groq)
- Standard `/chat/completions` endpoint
- Temperature: 0.7 (slightly creative)

### 1.7 Extension Settings & Persistence

**Settings type (shared/types.ts):**
```typescript
{
  llmProvider: "gemini" | "openai_compatible",
  llmApiKey: string,
  llmModel: string,
  openaiBaseUrl: string
}
```

Stored in `chrome.storage.sync` under key `"workspaceAiSettings"`.

### 1.8 Write Confirmation Pattern

**Pending write representation:**
```typescript
{
  id: string (UUID),
  kind: WriteToolName,
  preview: string,
  payload: {...}
}
```

- Extension generates UUID for each pending write
- Content script shows preview in yellow panel
- User clicks "Confirm all" or "Cancel"
- Backend executes confirmed actions sequentially

---

## 2. Patterns from Exo

Exo (https://github.com/ankitvgupta/exo) is a full-featured AI-native desktop email client. Key patterns worth adopting:

### 2.1 Agent Architecture

**Event-driven agent:** Instead of a simple request-response model, Exo uses an event stream:
```typescript
type AgentEvent = 
  | { type: "text_delta"; text: string }
  | { type: "tool_call_start"; toolName: string; toolCallId: string; input: unknown }
  | { type: "tool_call_end"; toolCallId: string; result: unknown }
  | { type: "tool_call_pending"; /* requires user approval */ }
  | { type: "confirmation_required"; /* + description */ }
  | { type: "error"; message: string }
  | { type: "done"; summary: string }
```

**Why adopt:** Allows streaming LLM tokens, better UX (user sees agent thinking in real-time), clear audit trail.

### 2.2 Tool Registry & Type Safety

Exo uses a registry pattern:
```typescript
const toolRegistry = {
  "email_search": { fn, schema, requiresConfirmation }
  "calendar_add_event": { fn, schema, requiresConfirmation }
  // ...
}
```

**Why adopt:** Decouples tool definitions from agent loop; makes adding new tools (e.g., Calendar API) trivial.

### 2.3 Classification & Analysis

Exo's `analysis-tools.ts` performs email classification:
- Sender priority (learn from user overrides)
- Thread priority (high/medium/low/skip)
- Archive-ready detection
- Reminder detection

For Phase 1, we should adopt a similar pattern: structured intent classification (`meeting_request`, `job_offer`, `follow_up`, etc.) with confidence scores.

### 2.4 Memory System

Exo persists "memories" — user preferences, sender priorities, learned style cues. Injected into system prompt for future turns.

For Phase 1, not essential but worth designing for extensibility.

### 2.5 Audit Log

Exo logs all agent actions for undo/replay. Uses structured events (timestamp, agent id, action, result).

For Phase 5, but mention in ASSUMPTIONS.

---

## 3. Reference: Exo Scheduling Agent

Exo has a `CalendaringAgent` that identifies scheduling emails and suggests integration with executive assistants. Key techniques:

1. **Phrase detection:** regex for "let's meet", "would 2pm work", "tuesday", etc.
2. **Intent classification:** returns `{ isScheduling: boolean, suggestedTimes?: string[], attendees?: string[] }`
3. **Calendar context:** pulls busy times from Google Calendar API
4. **Draft integration:** proposes reply drafts with auto-deferred scheduling language

**Adopting for Phase 1:** We should implement structured extraction of:
- Meeting phrases
- Proposed times (including fuzzy parsing like "next Tuesday 2pm")
- Attendee email addresses
- Confidence score (0-1)

---

## 4. Current Limitations & Gaps

1. **No message body extraction:** `getThread(..., "metadata")` returns only headers, not full body. Phase 1 needs this.
2. **No classification logic:** Agent can only read/write, not categorize intent. Need custom classifier.
3. **No JSON schema validation:** LLM-generated tool calls not validated against schema. Could cause runtime errors.
4. **No rate limiting:** API calls unbounded. Phase 5 should add exponential backoff.
5. **No audit log:** All writes are immediate, no undo. Phase 5 should add transaction log.
6. **No Calendar API integration:** For meeting time proposals, need Google Calendar read access.
7. **No retry logic:** API errors fail hard. Should add exponential backoff.
8. **Settings stored in sync storage:** Works for single-account extension; multi-account (Phase 3+) would need per-account keys.

---

## 5. Assumptions for Phase 1 Implementation

See `ASSUMPTIONS.md` for design decisions.

---

## 6. Security & Privacy Notes

- OAuth token stored in Chrome's identity service (not in code)
- LLM API keys stored in `chrome.storage.sync` (user must configure)
- Gmail API key never embedded; extension must be registered with OAuth consent screen
- All writes require user confirmation before execution
- Message bodies fetched on-demand, not cached (Phase 4 could add local DB)

---

## Summary Table

| Component | Status | Notes |
|-----------|--------|-------|
| OAuth flow | ✓ Working | Per manifest, uses chrome.identity |
| Gmail read API | ✓ Implemented | List/get threads, labels |
| Gmail write API | ✓ Implemented | Modify labels, trash, draft, send |
| Sheets append | ✓ Implemented | Append-only for now |
| LLM integration | ✓ Implemented | Gemini + OpenAI-compatible |
| Tool call parsing | ✓ Basic | No schema validation |
| Confirmation UI | ✓ Basic | Yellow preview panel |
| Agent loop | ✓ Working | 8-step max, reads first then writes |
| Classification/intent | ✓ Implemented | `src/classify/classifier.ts` (Phase 1) |
| Meeting time extraction | ✓ Implemented | `src/classify/thread-extractor.ts` (Phase 1) |
| JSON schema validation | ✓ Basic | Tool call validation in agent loop (Phase 1) |
| Calendar API | ✓ Implemented | `src/calendar/client.ts` + slot proposer (Phase 2) |
| Chat UI | ✓ Implemented | `chat.html` + `src/chat/chat-view.ts` (Phase 3) |
| **Recruiting sheet sync** | **✓ Implemented** | **`src/sheets/recruiter-sync.ts` (Phase 4)** |
| **Sync log storage** | **✓ Implemented** | **`src/storage/sync-log.ts` (Phase 4)** |
| **Sync log UI** | **✓ Implemented** | **`sync-log.html` (Phase 4)** |
| **Vitest test suite** | **✓ Implemented** | **`vitest.config.ts`, 4 test suites (Phase 4)** |
| Audit log (undo/replay) | ✗ Not started | Phase 5 scope |
| Rate limiting | ✗ Not started | Phase 5 scope |
| Multi-account | ✗ Not started | Phase 5+ scope |

