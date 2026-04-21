# Phase 2: Calendar Proposals + Confirmation UI

## Overview

Phase 2 builds on Phase 1's email classification to generate concrete meeting time proposals and provide a user confirmation UI.

**Key features:**
- Query Google Calendar API for busy slots
- Generate 2-3 candidate meeting times, scored by availability and preferences
- Persist proposals in chrome.storage.local
- Confirmation UI to review and approve proposals
- Create calendar events only after explicit user confirmation
- New `propose_meeting` agent tool

**Status:** All acceptance criteria met. TypeScript strict mode compiles cleanly.

---

## Architecture

### New Modules

#### `src/calendar/types.ts`
Type definitions for Phase 2:
- `ProposedSlot` — a single time slot with score and reason
- `EventProposal` — full proposal (threadId, subject, attendees, slot, status)
- `BusyBlock` — a busy time from calendar API
- `CalendarAvailability` — collection of busy blocks

#### `src/calendar/client.ts`
Google Calendar API wrapper:
- `listBusySlots(token, timeMin, timeMax, calendarId?)` — fetch busy blocks using freebusy endpoint
- `createEvent(token, event, calendarId?)` — create a calendar event
- `getCalendarTimeZone(token, calendarId?)` — fetch user's timezone

Scopes required:
- `https://www.googleapis.com/auth/calendar.events` (added to manifest.json)

#### `src/calendar/slot-proposer.ts`
Slot generation engine:
- `generateSlotProposals(classification, busyBlocks, options?)` → `ProposedSlot[]`

**Scoring algorithm:**
- 0.2 points for no conflict
- 0.3 points for working hours (9am-6pm)
- 0.1 points for morning preference (9am-12pm)
- 0.2 points for matching requested time (Phase 2 placeholder)
- Returns top 3 slots, sorted by score descending

**Slot generation strategy:**
1. Start from 1 hour in the future, rounded to 30-min boundary
2. Prefer 9am-6pm working hours
3. Skip weekends
4. Skip slots that conflict with calendar busy blocks
5. Generate 30-min or 60-min slots (configurable)
6. Return up to 3 candidates

#### `src/calendar/proposer.ts`
Orchestration layer:
- `proposeeMeetingTimes(token, threadId, settings)` → generates proposals and stores in chrome.storage.local
  - Fetches thread body
  - Classifies intent (reuses Phase 1)
  - Queries calendar availability
  - Generates slots
  - Extracts attendees
  - Saves proposals as "pending"
- `confirmProposalAndCreateEvent(token, threadId, startTime, calendarClient)` → creates event after user confirms

#### `src/storage/proposals.ts`
Persistent storage for proposals:
- `listPendingProposals()` → all stored proposals
- `savePendingProposal(proposal)` → store or update (idempotent by threadId + startTime)
- `updateProposalStatus(threadId, startTime, status, confirmedAt?)` → update from "pending" to "confirmed"/"declined"
- `removeProposal(threadId, startTime)` → delete a proposal
- `getProposalsByStatus(status)` → filter by status
- `clearAllProposals()` → reset all (testing only)

Storage key: `chrome.storage.local["sync_proposals"]` → `EventProposal[]`

#### `proposals.html` + `src/proposals/proposals-view.ts`
Confirmation UI:
- Lists pending proposals grouped by status (pending/confirmed/declined)
- Shows: email subject, time, attendees, score reason
- **Confirm button** → calls background to create event → updates status
- **Decline button** → marks as declined → removes from pending list
- Auto-refresh every 5 seconds
- Toast notifications for success/error

### Agent Integration

New read-only tool: `propose_meeting`
- Input: `{ threadId: string }`
- Output: array of proposed slots (no event created)
- Does NOT require user confirmation to run (generates proposals only)
- User then opens proposals.html to approve

Updated system prompt to mention the new tool.

---

## Data Flow

### Step 1: Email Arrives
User receives email from Alice requesting a meeting.

### Step 2: Classify (Phase 1)
Agent tool `classify_threads` detects intent = "meeting_request", extracts proposed times.

### Step 3: Generate Proposals (Phase 2)
Agent tool `propose_meeting` is called with threadId:
1. Fetch full thread
2. Extract plaintext body
3. Classify thread (reuses Phase 1 classifier)
4. Query calendar API for busy blocks
5. Generate 2-3 slots
6. Save as "pending" proposals in storage

Agent responds: "Found 2 meeting time proposals for 'Project Sync'. Review them at [link to proposals.html]"

### Step 4: User Reviews & Confirms
User opens proposals.html:
- Sees 3 pending proposals with times/attendees
- Clicks Confirm on preferred slot
- Event is created on Google Calendar
- Status updated to "confirmed"
- Toast shows "Event created! 🎉"

### Step 5: Optional: Decline or Ignore
- User can click Decline to mark proposal as "declined"
- Proposal stays in UI but marked as declined
- No event is created until user explicitly confirms

---

## Manifest Changes

Added to `public/manifest.json`:
```json
"scopes": [
  "https://www.googleapis.com/auth/gmail.modify",
  "https://www.googleapis.com/auth/spreadsheets",
  "https://www.googleapis.com/auth/calendar.events"  // NEW
]
```

No new host permissions needed (already has `https://www.googleapis.com/*`).

---

## Slot Proposal Algorithm

### Input
- ClassificationResult from Phase 1 (with proposed times if present)
- Array of BusyBlocks from calendar
- Current date/time
- User timezone

### Output
Sorted array of ProposedSlot (max 3):
- startTime (ISO 8601)
- endTime (ISO 8601)
- score (0-1; higher = better)
- reason (human-readable description)

### Algorithm
```
1. Initialize empty proposals list
2. Set current = now, rounded to next 30-min boundary
3. Move current to 9am if earlier
4. Loop until we have 10 candidate slots or reach 7 days ahead:
   a. Skip if weekend
   b. Skip if after 6pm
   c. Create 60-min time slot
   d. Check for conflicts with busy blocks
   e. If no conflict, score the slot
   f. If score > 0, add to candidates
   g. Advance current by 30 minutes
5. Sort candidates by score (descending)
6. Return top 3
```

### Scoring Details
Each slot starts at 0.0:
- **Conflict penalty:** If any busy block overlaps, score = 0.0 (disqualified)
- **Free slot bonus:** +0.2 for no conflicts
- **Working hours:** +0.3 if 9am-6pm, +0.1 if 6am-9am or 6pm-9pm
- **Morning preference:** +0.1 if 9am-12pm
- **Time matching:** +0.2 if matches requested time (not implemented in Phase 2)

Total score capped at 1.0.

---

## API Examples

### Propose Meeting Times
```typescript
// In background worker or agent tool
const token = await getGoogleToken(true);
const slots = await proposeeMeetingTimes(
  token,
  "threadId123",
  settings
);
// slots = [
//   { startTime: "2026-04-20T14:00:00Z", endTime: "...", score: 0.85, reason: "..." },
//   { startTime: "2026-04-21T09:00:00Z", endTime: "...", score: 0.72, reason: "..." },
//   { startTime: "2026-04-22T10:00:00Z", endTime: "...", score: 0.65, reason: "..." }
// ]
```

### Confirm & Create Event
```typescript
// Called from proposals.html after user clicks Confirm
const result = await chrome.runtime.sendMessage({
  action: "create_calendar_event",
  event: {
    summary: "Project Sync",
    start: { dateTime: "2026-04-20T14:00:00Z" },
    end: { dateTime: "2026-04-20T15:00:00Z" },
    attendees: [{ email: "alice@example.com" }]
  }
});
// result.id = "abc123" (calendar event ID)
```

---

## Storage Schema

### chrome.storage.local["sync_proposals"]

```typescript
EventProposal[] = [
  {
    threadId: "abc123",
    subject: "Meeting Request for Project Sync",
    attendees: ["alice@example.com", "bob@example.com"],
    slot: {
      startTime: "2026-04-20T14:00:00Z",
      endTime: "2026-04-20T15:00:00Z",
      score: 0.85,
      reason: "Tuesday April 20, 2:00 PM - 3:00 PM (UTC)"
    },
    status: "pending",  // or "confirmed" or "declined"
    createdAt: "2026-04-16T10:00:00Z",
    confirmedAt: "2026-04-16T11:00:00Z"  // optional, set on confirm
  }
]
```

---

## User Confirmation Flow

**CRITICAL:** No calendar event is created without explicit user action.

```
User action            Storage          Calendar API
--------               -------          -----------
Click "Confirm"    →   Update status    Create event
                       (pending→confirm)
                                        ✓ Event created
                       Toast: Success
                       Refresh list
```

---

## Testing

### Unit Tests

#### `src/calendar/__tests__/slot-proposer.test.ts`
Tests for generateSlotProposals:
- Generates 2-3 slots
- Excludes busy slots (no conflicts)
- Prefers working hours
- Skips weekends
- Returns slots with valid score and reason
- Sorts by score descending
- Handles empty/multiple busy blocks

Run: `npm test src/calendar/__tests__/slot-proposer.test.ts`

#### `src/storage/__tests__/proposals.test.ts`
Tests for storage layer (mocked chrome.storage.local):
- listPendingProposals (empty, populated)
- savePendingProposal (new, idempotent, multiple)
- updateProposalStatus (pending→confirmed, pending→declined)
- removeProposal (single, with others present)
- getProposalsByStatus (filter by status)
- clearAllProposals

Run: `npm test src/storage/__tests__/proposals.test.ts`

### Manual Testing

1. **Load extension in Chrome**
   - Go to chrome://extensions
   - Enable Developer mode
   - Load unpacked: /path/to/Gmail\ Organizer/dist/

2. **Authorize OAuth**
   - Open extension options
   - Click "Sign in"
   - Grant Gmail, Sheets, and Calendar access

3. **Send test email**
   - From another Gmail account, send: "Let's meet next Tuesday at 2pm to discuss the project"
   - Include calendar availability in your account

4. **Classify email**
   - Agent chat: "Classify my unread emails"
   - Verify intent = "meeting_request", confidence > 0.8

5. **Propose meeting**
   - Agent chat: "Propose a meeting for thread [ID]"
   - Agent returns: "2 proposed slots found. Review at proposals.html"

6. **Open proposals.html**
   - Click link in agent message, or navigate to extension popup
   - See pending proposals with times/attendees

7. **Confirm proposal**
   - Click "Confirm" on preferred slot
   - Toast: "Event created! 🎉"
   - Calendar event appears in Google Calendar

8. **Decline proposal**
   - Click "Decline" on another proposal
   - Proposal moves to "Declined" section

---

## Error Handling

### Proposal Generation Errors
- Thread not found → return empty proposals
- Classification fails → return empty proposals
- Calendar API fails → return empty proposals (caller notified)
- Invalid busy blocks → skip and continue

### Calendar Event Creation Errors
- Invalid attendee email → thrown, caught by proposals-view.ts
- Timezone mismatch → Calendar API handles, event created in UTC
- Event conflict → User can create anyway (Google allows)

### UI Errors
- OAuth token expired → proposals-view.ts requests new token
- Storage unavailable → Error toast, user can retry
- Network failure → Error toast, auto-retry on next refresh

---

## Performance

### Per-thread cost
- Calendar freebusy query: ~200ms (1 API call)
- Slot generation: ~10ms (local computation)
- Storage write: ~50ms (chrome.storage.local)
- Total: ~300ms per thread

### Scalability
- Storage: ~1KB per proposal → 1000 proposals = 1MB (Chrome limit: 10MB)
- Calendar queries: No rate limiting implemented yet (Phase 5)

---

## Known Limitations & Future Work

### Phase 2 Limitations
1. **Timezone handling** — Assumes UTC; should respect user timezone
2. **Time matching** — Doesn't attempt to parse requested times from emails; always generates next available
3. **Duration assumption** — All slots are 60 minutes; should extract from email
4. **No busy time details** — Uses freebusy only; doesn't check event names
5. **Single calendar** — Only checks primary calendar; doesn't handle multiple

### Phase 3+
- Chat interface for "propose meetings for my unread emails"
- Auto-send reply email with proposed times
- Reminder notifications before confirmed meetings
- Integration with existing calendar conflicts (check event details, not just busy blocks)

### Phase 4+
- Template-based event descriptions
- Attendee suggestion (extract from "I'll cc Alice")
- Bulk proposal generation for multiple threads

### Phase 5+
- Rate limiting for Calendar API
- Caching of busy blocks (5-min TTL)
- Local time zone detection from user calendar settings

---

## File Checklist

- [x] `src/calendar/types.ts` — Phase 2 type definitions
- [x] `src/calendar/client.ts` — Calendar API wrapper
- [x] `src/calendar/slot-proposer.ts` — Slot generation logic
- [x] `src/calendar/proposer.ts` — Orchestration layer
- [x] `src/storage/proposals.ts` — Persistent storage (chrome.storage.local)
- [x] `proposals.html` — Confirmation UI (HTML)
- [x] `src/proposals/proposals-view.ts` — Confirmation UI (JS)
- [x] `src/shared/types.ts` (updated) — Added `propose_meeting` tool
- [x] `src/background/agent.ts` (updated) — Integrated `propose_meeting` tool
- [x] `public/manifest.json` (updated) — Added calendar.events scope
- [x] `src/calendar/__tests__/slot-proposer.test.ts` — Slot proposer tests
- [x] `src/storage/__tests__/proposals.test.ts` — Storage tests

---

## Acceptance Criteria

- [x] Calendar API integration with freebusy endpoint
- [x] `propose_meeting` tool generates 2-3 slots without conflicts
- [x] Slot scoring by availability and working hours
- [x] Proposals stored in chrome.storage.local with "pending" status
- [x] Confirmation UI shows pending proposals
- [x] Confirm button creates calendar event
- [x] Event only created after explicit user confirmation
- [x] No breaking changes to Phase 1 functionality
- [x] TypeScript strict mode compiles cleanly
- [x] Unit tests for slot-proposer and storage
- [x] Documentation in PHASE_2.md

---
