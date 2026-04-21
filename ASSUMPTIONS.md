# Assumptions & Design Decisions for Phase 1+

## Phase 1 Scope: Gmail Classify + Intent Detection

### A. Classification Approach

**Assumption:** Use LLM (already available) to classify intent rather than hand-coded rules.

**Rationale:**
- Exo uses hand-tuned rules for priority (high/medium/low). For meeting detection, rules become fragile.
- Email phrases vary widely: "let's connect", "would you have time", "meeting scheduled", "calendar invite", etc.
- LLM provides flexibility and can be improved via few-shot examples without code changes.

**Design:**
1. For Phase 1, use existing LLM (Gemini or OpenAI) with a prompt to classify email intent
2. Structured output: JSON with fields `intent`, `confidence`, `meeting_phrases`, `proposed_times`, `attendees`
3. Store classifications in JSON file or IndexedDB for later phases

### B. Thread Processing: Metadata vs. Full Body

**Assumption:** Fetch full thread bodies (format="full") for classification.

**Rationale:**
- Meeting phrases often buried in message bodies, not headers.
- RFC 2822 MIME parsing required to extract plaintext from multipart messages.
- Current `buildRawRfc822` helper is encode-only; need a decoder.

**Design:**
1. Extend `src/gmail/client.ts` to add `getThreadFull()` that returns `format="full"`
2. Add MIME body parser to extract plaintext (simple case: handle `text/plain` and `text/html`)
3. Cache bodies locally (IndexedDB) to reduce API calls on re-runs

### C. JSON Schema Validation

**Assumption:** Validate LLM tool calls against a schema before execution.

**Rationale:**
- LLM sometimes returns invalid JSON or tool calls that don't match argument shapes.
- Prevents runtime errors from reaching the extension (better for user trust).
- Phase 5 could integrate with Claude's JSON schema mode.

**Design:**
1. Define tool schemas using TypeScript `as const` discriminated unions
2. Add validation function that checks each tool call before execution
3. Return validation errors to LLM (agentic loop) so it can retry

### D. Classification Storage

**Assumption:** Store classification results in a simple JSON file (or IndexedDB for Phase 2+).

**Rationale:**
- Phase 1 is read-only; no need for complex DB schema.
- Results can be logged to console and optionally exported.
- Phase 2+ might add SQLite or local JSON DB for persistence/search.

**Design:**
1. Create `src/classify/classifier.ts` that:
   - Takes thread (with full body)
   - Calls LLM with classification prompt
   - Returns structured `ClassificationResult`
2. Main loop: fetch threads → get bodies → classify → log to JSON
3. Optionally upload to a spreadsheet (via sheets_append_rows) in Phase 2

### E. Meeting Time Detection

**Assumption:** Use NLP/LLM to extract proposed times and parse relative dates.

**Rationale:**
- "next Tuesday 2pm" requires calendar context to resolve to absolute time.
- Exo uses heuristics + calendar API; we'll use LLM for MVP.
- Phase 2 can refine with calendar availability checks.

**Design:**
1. LLM prompt includes system context: current date/time.
2. LLM returns parsed times in ISO 8601 format (or natural language for Phase 2).
3. Classify intent as `meeting_request` if proposed times found + confidence > 0.5.

### F. Attendee Extraction

**Assumption:** Use LLM to extract email addresses from thread participants and reply-to lines.

**Rationale:**
- Thread metadata includes `from`, `to`, `cc`, `bcc`. But might be missing nested replies.
- LLM can infer intended attendees from context ("I'll cc Alice on this").

**Design:**
1. Extend classification prompt to request attendee list.
2. Return emails as array of `{ email: string, role: "to" | "cc" | "bcc" | "from" }`.
3. Phase 2: validate against Gmail contacts.

### G. Confidence Scoring

**Assumption:** All classifications include a confidence score (0-1) based on feature presence.

**Rationale:**
- Downstream phases (Phase 2: propose times; Phase 3: auto-respond) rely on confidence thresholds.
- Exo uses learned weights; we'll use LLM's token probabilities (where available) or heuristic scoring.

**Design:**
1. Confidence factors:
   - Meeting keywords found (0.0-0.5)
   - Proposed time found (0.0-0.3)
   - Attendees > 1 (0.0-0.1)
   - Signer is known (0.0-0.1) [Phase 2: from memory store]
2. Sum factors, cap at 1.0.

### H. Exo Pattern Adoption

**Patterns adopted:**
1. **Event-driven logging** — Log each classification step (fetch thread → get body → parse → classify)
2. **Tool registry** — Define all classifiers and extractors in a registry for extensibility
3. **Structured output** — All classifiers return typed JSON, not free-form text

**Patterns deferred to Phase 2+:**
- Memory system (Exo stores learned preferences)
- Audit log (Exo replays actions)
- Multi-account (Exo switches accounts instantly)

---

## Implementation Order (Phase 1)

1. **Extend Gmail client:** `getThreadFull()` + MIME body parser
2. **Create classifier:** LLM-based intent classification
3. **Create extractor:** Meeting time + attendee extraction
4. **Create logger:** Log classifications to JSON file
5. **Test with live Gmail:** Fetch real threads, classify, export results
6. **Acceptance test:** Output JSON with required fields; no writes yet

---

## File Structure (Phase 1)

```
src/
├── classify/
│   ├── classifier.ts     — Main classification function
│   ├── prompts.ts        — LLM prompts for classification
│   ├── types.ts          — ClassificationResult, intent enum
│   └── mime-parser.ts    — Extract plaintext from RFC 2822 MIME
├── gmail/
│   ├── client.ts         — (extend with getThreadFull)
│   └── parser.ts         — (new) MIME body parsing
└── [rest unchanged]
```

---

## Testing Strategy (Phase 1)

**No unit tests in MVP.** Instead:
1. Manual testing: Run extension, fetch 5-10 Gmail threads, inspect classification JSON
2. Edge cases: Thread with no body, thread with HTML-only, thread with attachments
3. Confidence scoring: Verify high-confidence meeting requests are > 0.8

**Phase 2+:** Add Jest/Vitest with mocked Gmail API.

---

## Backward Compatibility

- No breaking changes to existing agent system
- New classifier runs separately from agent loop (can be toggled on/off)
- Existing chat → tool call flow unchanged

---

## Open Questions

1. **Should classification happen in background worker or via agent tool?**
   - Phase 1: background worker (simpler, no agent loop changes)
   - Phase 2+: expose as agent tool so LLM can classify on-demand

2. **Should we store classifications in IndexedDB or file?**
   - Phase 1: file (simpler export, readable by user)
   - Phase 2: consider IndexedDB for persistence + querying

3. **Calendar API scope in manifest?**
   - Phase 1: not needed
   - Phase 2: add `calendar.events` scope (not just readonly) to allow event creation
   - Phase 2: no new host permissions (already have `https://www.googleapis.com/*`)

4. **Multi-LLM classification?**
   - Phase 1: use configured LLM (same as agent)
   - Phase 2+: could parallelize across multiple LLMs for higher confidence

---

## Phase 2: Calendar Proposals + Confirmation UI

### A. Calendar API Approach: freebusy vs. listEvents

**Assumption:** Use Calendar API `freebusy` endpoint (read-only) instead of `listEvents`.

**Rationale:**
- `freebusy` is simpler, returns only time blocks (no event details)
- `listEvents` requires reading each event's full content (slower)
- For MVP, we only need to know "busy" vs. "free"; don't need event titles
- `freebusy` is read-only by design; no risk of accidentally modifying calendar

**Design:**
1. `src/calendar/client.ts` implements `listBusySlots()` using freebusy endpoint
2. `createEvent()` uses `calendar.events.insert`
3. OAuth scope: `calendar.events` (allows both read + write)

### B. Proposal Storage: chrome.storage.local vs. IndexedDB

**Assumption:** Use `chrome.storage.local` (not IndexedDB) for proposals.

**Rationale:**
- chrome.storage.local is simpler, no schema migration
- 10MB limit is more than enough for ~1000 proposals (1KB each)
- sync is automatic across extension contexts
- IndexedDB can be added in Phase 3 if needed for querying

**Design:**
1. Proposals stored as JSON array under key `sync_proposals`
2. CRUD operations in `src/storage/proposals.ts`
3. No versioning or schema migrations

### C. Slot Scoring: Simple Heuristics vs. ML

**Assumption:** Use rule-based scoring (simple heuristics) for slot proposals.

**Rationale:**
- ML model would require training data (we don't have)
- Heuristics are interpretable and debuggable
- Can be improved without retraining
- Working hours preference is domain knowledge, not learnable

**Design:**
1. Scoring factors: conflict (0/0.2), working hours (0.1-0.3), morning (0.1)
2. Score capped at 1.0
3. Slots sorted by score descending; return top 3
4. Phase 5 can add user feedback to learn preferences

### D. Attendee Extraction: From Thread Metadata vs. LLM Parsing

**Assumption:** Use LLM-extracted attendees from Phase 1 classification.

**Rationale:**
- Phase 1 already extracts attendees
- No need to re-parse thread body for attendee extraction
- LLM can infer attendees from "I'll cc Alice" patterns

**Design:**
1. Use `classification.attendees` from Phase 1
2. Filter to only attendees with valid email addresses
3. No additional attendee detection in Phase 2

### E. User Confirmation: Confirmation UI vs. Agent Tool

**Assumption:** Require explicit user action in Confirmation UI, not agent-driven confirmation.

**Rationale:**
- User needs to see proposed times before confirming
- Agent tool (`propose_meeting`) should NOT create events
- Separation of concerns: proposal generation ≠ event creation
- Aligns with "zero writes without user confirmation" principle

**Design:**
1. `propose_meeting` tool generates proposals and saves as "pending"
2. User navigates to `proposals.html` to review
3. User clicks "Confirm" button to trigger event creation
4. Agent should NOT auto-confirm proposals

### F. Calendar Event Creation: Via API vs. Draft Flow

**Assumption:** Create events directly via Calendar API (`createEvent`), not via draft/review flow.

**Rationale:**
- Calendar event creation is safer than email sending (can be deleted)
- User has already confirmed the slot
- No need for draft/review cycle
- Google Calendar API supports event creation directly

**Design:**
1. proposals-view.ts calls `createEvent()` on confirm
2. Event created immediately with attendees
3. No draft or confirmation email sent (Phase 3 can add)

### G. Timezone Handling: UTC vs. User Local Time

**Assumption:** Use UTC for all internal slot times; display in user's timezone in UI.

**Rationale:**
- UTC is unambiguous and consistent
- User's timezone fetched from calendar settings
- UI layer converts ISO 8601 UTC to local time for display
- Simplifies logic, reduces timezone bugs

**Design:**
1. `ProposedSlot.startTime` and `endTime` stored as UTC ISO 8601
2. `ProposedSlot.reason` contains human-readable timezone (e.g., "EST")
3. Calendar API handles timezone normalization for event creation

### H. Slot Duration: Configurable vs. Fixed

**Assumption:** Use fixed 60-minute slots for Phase 2; make duration configurable in code.

**Rationale:**
- Most meetings are 1 hour
- Phase 1 could extract meeting duration from email (Phase 3)
- For MVP, hard-coded 60 minutes is simpler
- Easy to parameterize in `generateSlotProposals()` options

**Design:**
1. `generateSlotProposals()` takes optional `durationMinutes` (default 60)
2. Can be changed per-call, not user-configurable in UI yet
3. Phase 3 can add UI option for 30-min, 60-min, 90-min slots

---

## Implementation Decisions: Phase 2

### 1. Proposal Persistence Strategy
- Keyed by `threadId` + `slot.startTime` (unique combination)
- Single array in chrome.storage.local, not per-thread objects
- Status machine: pending → confirmed/declined → (optionally deleted)

### 2. Slot Generation Window
- Look ahead 7 days from now
- Start from 1 hour in the future (give time to review)
- Round to 30-minute boundaries
- Skip weekends entirely
- Skip before 9am and after 6pm

### 3. Conflict Detection
- Simple range overlap check: slot does not end before busy starts, and slot does not start after busy ends
- No handling for partial conflicts or buffer time (Phase 3)
- No multi-person calendar checks (only user's primary calendar)

### 4. UI Refresh Strategy
- proposals-view.ts auto-refreshes every 5 seconds
- Manual refresh on Confirm/Decline buttons
- No WebSocket or push notifications (Phase 3)
- Simple polling is sufficient for MVP

### 5. Error Recovery
- Proposal generation fails silently (logged to console)
- Agent returns empty array if any step fails
- Event creation failure shows toast, user can retry
- No automatic retry logic (user can click again)

---

---

## Phase 3: Chat Interface + Natural Language Routing

### A. Chat Storage: Session vs. Local

**Assumption:** Use `chrome.storage.session` for chat history (not persistent).

**Rationale:**
- Chat is a transient conversation, not a permanent record
- User privacy: history auto-clears when extension unloaded
- Simpler than managing persistent storage with archival
- Aligns with "chat history per session" model (like ChatGPT)

**Design:**
1. Store under key `sync_chat_history: ChatTurn[]`
2. Load on chat init; update after each message
3. Clear on extension reload (browser default)
4. Future: Phase 4 can add export-to-sheets for archival

### B. Chat UI Location: Standalone HTML vs. Popup

**Assumption:** Standalone `chat.html` (like `proposals.html` in Phase 2).

**Rationale:**
- Independent UI decouples chat from other extension surfaces
- Users can open chat in separate tab/window if needed
- Easier to manage CSS/JS without conflicts
- Phase 4 can embed in sidebar if needed

**Design:**
1. `chat.html` renders in extension popup (or separate tab)
2. Loads `chat.js` (compiled from `src/chat/chat-view.ts`)
3. Communicates with background via `chrome.runtime.sendMessage`
4. Future: Can migrate to sidebar via manifest update

### C. Confirmation: Inline Cards vs. Modal Dialog

**Assumption:** Inline action cards in chat (not modal dialogs).

**Rationale:**
- Cards maintain conversation context (user sees what they asked for)
- Non-modal: user can dismiss and keep chatting
- Consistent with proposals.html UX (confirm/decline buttons)
- Easy to show multiple pending actions side-by-side

**Design:**
1. When agent returns `pendingWrites`, render action card per action
2. Card shows preview (auto-truncated to 2000 chars)
3. Confirm/Cancel buttons toggle action state
4. Cancelled actions removed from pending list (no execution)

### D. Read Tool Execution: Automatic vs. Requiring Confirmation

**Assumption:** Read tools execute automatically without user confirmation.

**Rationale:**
- Read tools are safe (no data modification)
- Immediate execution provides fast feedback
- User sees results in chat instantly
- Aligns with Phase 1 agent model (reads are safe)

**Design:**
1. Background agent executes all read tools before returning response
2. Results included in LLM synthesis (agent loop)
3. Chat UI never shows "confirm read" cards
4. Errors from read tools logged to console but don't block response

### E. Message Routing: LLM-based vs. Hand-coded Rules

**Assumption:** Use existing LLM (Gemini/OpenAI) to parse intent and route to tools.

**Rationale:**
- LLM already available and configured
- Natural language is ambiguous; rules become brittle
- Same LLM synthesizes final response (consistent voice)
- No extra ML model required

**Design:**
1. System prompt documents all available tools
2. LLM selects tool(s) based on user intent
3. LLM can chain multiple read tools (e.g., list threads → classify → propose)
4. LLM returns JSON with tool_calls + assistant_message
5. Agent executes reads, returns writes to UI for confirmation

### F. Multi-turn Context: Full History vs. Sliding Window

**Assumption:** Send full prior message history to agent on each turn.

**Rationale:**
- Context helps LLM understand thread references ("the last email")
- Full history is small (typical <100 messages per session)
- No risk of losing context mid-conversation
- Allows agent to refuse unsafe commands ("delete my entire mailbox")

**Design:**
1. `ChatTurn[]` maintained in `chat-view.ts`
2. On each `sendMessage()`, pass prior history to `runChatTurn()`
3. LLM includes history in system context for reasoning
4. Session storage synced after each turn

**Future:** Phase 5 could add sliding window (last N messages) if token usage becomes issue.

### G. Confirmation UX: Immediate vs. Deferred Action Execution

**Assumption:** Do NOT execute write actions until user clicks Confirm in chat.

**Rationale:**
- Zero-write principle: no side effects without explicit permission
- User review: confirmation card shows exact action preview
- User control: can cancel at any point
- Audit trail: UI logs which actions user confirmed

**Design:**
1. Agent generates `PendingWriteAction` objects but does NOT execute
2. Chat renders action as card with preview
3. User clicks Confirm → `CONFIRM_WRITES` message → background executes
4. User clicks Cancel → card removed, no execution, no side effects

### H. Toast Notifications: Success/Error/Info Messages

**Assumption:** Use toast notifications for user feedback (not modal dialogs).

**Rationale:**
- Non-intrusive: doesn't block chat flow
- Auto-dismiss: less UI clutter
- Stacks well: multiple toasts visible at once
- Matches existing proposals.html pattern

**Design:**
1. Toast appears for 3 seconds, then auto-removes
2. Success (green): "Action confirmed!", "Message sent"
3. Error (red): "Failed to send: [error message]"
4. Info (gray): "Action cancelled"

### I. Error Recovery: Silent Failures vs. User Notification

**Assumption:** Notify user of all errors (both read and write).

**Rationale:**
- User should know if action failed or succeeded
- Silent failures are worse UX than explicit errors
- Toast ensures error is visible without being modal

**Design:**
1. Read tool errors: logged to console + included in agent response
2. Write confirmation errors: shown in error toast
3. Network errors: shown in error toast with retry option (future)
4. Rate limit errors: shown with guidance to try again later

### J. Permission Model: Chrome.identity vs. Explicit Authorization

**Assumption:** Use existing `chrome.identity.getAuthToken()` for Google OAuth.

**Rationale:**
- Already implemented and tested in Phase 1
- OAuth credentials never stored locally
- Automatic token refresh handled by Chrome
- Interactive mode prompts user if needed

**Design:**
1. Chat view calls `sendMessage()` with user text
2. Background script gets Google token via `getAuthToken(true)`
3. Token used for all Google API calls (Gmail, Calendar)
4. No credential management in chat UI

---

## Implementation Decisions: Phase 3

### 1. Message Bubble Styling
- User messages: right-aligned, blue (#1f71d8), white text
- Assistant messages: left-aligned, light blue (#e8f0fe), dark text
- Action cards: centered, white with light border, preview in monospace

### 2. Input Area Design
- Textarea for multi-line input (auto-expand up to 100px)
- Send button next to input (blue, hover effect)
- Placeholder text: "Ask me anything... Try: 'show my emails'"
- Enter to send, Shift+Enter for newline

### 3. Message History Rendering
- Load all prior messages from session storage on init
- Render in chronological order (oldest at top)
- Auto-scroll to bottom on new message
- No message count limit (but typically <100 per session)

### 4. Action Card Lifecycle
1. **Created**: Agent returns PendingWriteAction
2. **Rendered**: Card appears in chat with Confirm/Cancel buttons
3. **Confirmed**: Card removed, background executes, success toast
4. **Cancelled**: Card removed, no execution, info toast

### 5. Tool Documentation in System Prompt
- Full list of read + write tools provided to LLM
- Example arguments for each tool
- Clear explanation: "READ tools are safe, WRITE tools need confirmation"
- LLM instructed to explain impact in assistant_message before write

### 6. Error Handling Strategy
- **LLM JSON parse error**: Return raw LLM text as message (no crash)
- **Missing tool argument**: Agent throws error, LLM retries
- **Google API error**: Logged + returned to user as error message
- **Network timeout**: User sees "Failed to send message" toast

---

## Testing Strategy: Phase 3

### Unit Tests (Vitest/Jest compatible)

1. **chat-routing.test.ts** (350 lines, 8 suites)
   - Intent detection: classify_threads, list_proposals, propose_meeting
   - Unknown intents: return empty tool_calls + helpful message
   - Tool arguments: validate required/optional fields
   - Response structure: assistant_message + tool_calls always present
   - Multi-turn context: history maintained across messages

2. **confirmation-flow.test.ts** (350 lines, 8 suites)
   - Action card creation: all 5 write tool types
   - State machine: pending → confirmed/cancelled
   - Multiple actions: selective confirmation
   - Preview clarity: threadId, labels, email details visible
   - Error handling: network errors, invalid actions
   - UI consistency: buttons disabled during execution

### Manual Testing

- [ ] Load chat.html in extension popup
- [ ] Type "show my emails" → classify_threads called
- [ ] Type "pending proposals" → list_proposals called
- [ ] Type "propose meeting" → propose_meeting called
- [ ] Type "trash last email" → confirmation card appears
- [ ] Click Confirm → toast "Action confirmed", email trashed
- [ ] Type "trash another" → confirmation card appears
- [ ] Click Cancel → card removed, no execution
- [ ] Type multiple messages → history persisted
- [ ] Reload extension → chat history cleared (session storage)

### Type Safety

- [x] `npm run check` passes with 0 errors (strict mode)
- [x] All functions have explicit return types
- [x] No implicit `any` types
- [x] ChatTurn, MessageBubble, PendingAction fully typed

---

## Backward Compatibility

- No changes to Phase 1/2 agent, types, or APIs
- `runChatTurn()` function signature unchanged
- `classify_threads`, `propose_meeting` tools work as before
- Proposal confirmation UI (`proposals.html`) unaffected
- Extension loads and runs with Phase 1/2 code intact

---

## Open Questions

1. **Should chat history be searchable?**
   - Phase 3: No search (just session storage)
   - Phase 4+: Could add search bar + Sheets export

2. **Should chat support file uploads?**
   - Phase 3: No
   - Phase 4: Could add attachment picker for email replies

3. **Should agent remember user preferences?**
   - Phase 3: No
   - Phase 4: Could store preferences in sync storage

4. **Should read tools show confirmation warning?**
   - Phase 3: No (they're safe)
   - Phase 4: Could add toggle for quota-heavy tools

---

## Phase 4: Recruiting Pipeline + Sheet Sync

### A. Sync Log: chrome.storage.local vs. Persistent DB

**Assumption:** Use `chrome.storage.local` to persist sync log entries (not IndexedDB or a remote service).

**Rationale:**
- Consistent with proposals storage strategy (Phase 2)
- 10MB limit is sufficient for up to ~1000 log entries at ~1KB each
- Shared across extension contexts (background, popup, sync-log page) without message passing
- No schema migration needed for Phase 4 MVP

**Design:**
1. `SyncLogEntry` stored as JSON array under key `sync_log`
2. Log trimmed to last 1000 entries on each write to prevent unbounded growth
3. `sync-log.html` + compiled `sync-log.js` renders entries with filter by action type
4. `clearSyncLog()` exposes a one-click clear action in the UI for user privacy

### B. Idempotency Strategy: Thread ID as Unique Key

**Assumption:** Use Gmail `threadId` as the unique key for deduplication in the recruiting sheet.

**Rationale:**
- Thread IDs are stable (do not change across replies within a thread)
- Simpler than email Message-ID parsing
- Allows re-syncing the same thread (e.g., after status change) without creating duplicate rows
- Consistent with how proposals are keyed in Phase 2 (threadId + slot.startTime)

**Design:**
1. `findRowByKey()` scans column E (Thread ID) before proposing
2. If row found: propose `update`; if not found: propose `append`
3. This makes `proposeSyncToSheet()` safe to call multiple times for the same thread
4. Phase 5 can add server-side deduplication if needed

### C. Conflict Detection: Placeholder vs. Full Implementation

**Assumption:** `isManuallyEdited()` always returns `false` in Phase 4 MVP (placeholder).

**Rationale:**
- The Google Sheets API does not expose per-cell edit timestamps without additional setup
- A full implementation would require: storing our own `lastSyncedAt` per row in local storage, comparing against the sheet's revision history (Sheets Drive API v3), and prompting the user to resolve conflicts
- For MVP, the risk of overwriting manual edits is low (only the agent syncs these rows)
- This trade-off is acceptable until Phase 5 when the agent becomes more autonomous

**Design:**
1. `isManuallyEdited()` is a documented placeholder in `recruiter-sync.ts`
2. `conflictWarning` field on `SheetUpdateProposal` carries the warning string when applicable
3. `executeSyncToSheet()` skips writes and returns `"skipped"` if `conflictWarning` is set
4. Phase 5: implement real conflict detection using chrome.storage timestamps

### D. Sync Log UI: Standalone HTML vs. Embedded Panel

**Assumption:** Sync log rendered in standalone `sync-log.html` (same pattern as `proposals.html`).

**Rationale:**
- Keeps each extension surface independent (easier to test, debug, and extend)
- Users can open sync-log directly from extension popup menu
- Filtering by action type (append/update/skipped) is a common need; dedicated page has more room
- Avoids polluting the chat UI with tabular data

**Design:**
1. `sync-log.html` compiled by Vite as a separate entry point (`sync-log.js`)
2. Reads `sync_log` from `chrome.storage.local` on load
3. Stats row shows total counts per action type (append/update/skipped)
4. Filter dropdown narrows visible rows
5. "Clear Log" button calls `clearSyncLog()` (with browser confirm dialog)

### E. Column Schema: Fixed vs. Configurable

**Assumption:** Recruiting sheet uses a fixed 6-column schema (`RECRUITING_COLUMNS` in `schema.ts`).

**Rationale:**
- Reduces UX complexity (no column mapping UI required)
- Users can rename column headers in Sheets without breaking sync (sync writes by position, not header name)
- 6 columns covers all Phase 4 use cases: name, role, status, date, thread ID, notes
- Phase 5 can add configurable column mapping in options UI

**Design:**
1. Column order: Candidate Name | Company/Role | Status | Last Email Date | Thread ID | Notes
2. Thread ID (column E, 0-indexed: 4) is the unique key for idempotency checks
3. `recruringRowToValues()` always returns values in this canonical order
4. No header row management — users create the header row manually on first use

---

## Implementation Decisions: Phase 4

### 1. Vitest Test Setup
- `vitest.config.ts` uses `environment: "node"` (not jsdom)
- Tests mock `chrome.storage.local` via a plain `mockStorage` object on `globalThis`
- `vi.mock("../client")` stubs all Sheets API calls (no real network requests in tests)
- `vi.mock("../../storage/sync-log")` stubs log writes in integration tests
- Coverage reports generated to `coverage/` directory (gitignored)

### 2. Entry Points
- `sync-log.html` added as Vite input `"sync-log"` in `vite.config.ts`
- Compiled to `dist/sync-log.html` + `dist/sync-log.js`
- Must be added to `manifest.json` `web_accessible_resources` if opened from content script

### 3. Error Handling
- `executeSyncToSheet()` rethrows API errors — caller (agent tool) handles them
- Agent returns error message to user in chat
- `sync-log.html` shows last-known log even if API fails (reads local storage only)

---

