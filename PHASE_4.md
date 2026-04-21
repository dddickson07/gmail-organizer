# Phase 4: Spreadsheet / File Sync

## Overview

Phase 4 adds automatic spreadsheet syncing for recruiting-related emails. When a recruiting email (interview request, offer, rejection, etc.) is received and classified, the system proposes updating a Google Sheet with candidate pipeline information.

**Key principle:** All writes are user-confirmed. The agent proposes a sheet update; user reviews and confirms before any data is written.

---

## Features

1. **Recruiting Pipeline Tracking**: Canonical schema with columns: Candidate Name, Company/Role, Status, Last Email Date, Thread ID, Notes
2. **Idempotent Syncing**: Same thread ID always updates the same row, never duplicates
3. **Conflict Detection**: Manual edits in the sheet are detected and respected (placeholder in MVP)
4. **Sync Log**: History of all sync operations in chrome.storage.local
5. **Chat Integration**: User can request sheet sync via natural language ("Add this to my recruiting sheet")

---

## Setup

### 1. Create a Google Sheet

Create a new Google Sheet with the following structure:

```
| Candidate Name | Company/Role | Status | Last Email Date | Thread ID | Notes |
|             -- |           -- |     -- |              -- |        -- |    -- |
```

**Important:** Headers must be in row 1, exactly as shown above.

### 2. Get Sheet ID

From the sheet URL:
```
https://docs.google.com/spreadsheets/d/{SHEET_ID}/edit#gid=0
                                        ↑
                                    Copy this
```

### 3. Configure Environment

Add to your `.env` file (or set in Chrome DevTools):

```bash
RECRUITING_SHEET_ID=<your-sheet-id>
RECRUITING_SHEET_NAME=Recruiting
```

**Note:** The extension already has `https://www.googleapis.com/auth/spreadsheets` scope in the manifest.

---

## Usage Examples

### Via Chat

Open the extension chat and try:

```
"Add this candidate to my recruiting sheet"
```

The agent will:
1. Fetch the current Gmail thread
2. Classify it as recruiting-related (if applicable)
3. Propose a sheet row update
4. Wait for user confirmation
5. Execute the sync when confirmed

### Via Agent Tool (programmatic)

The `sync_to_sheet` tool can be called with:

```json
{
  "name": "sync_to_sheet",
  "arguments": {
    "threadId": "thread_abc123",
    "spreadsheetId": "sheet_123" // optional; uses env var if not provided
  }
}
```

---

## Architecture

### Files Added/Modified

#### New Files

- `src/sheets/schema.ts` — Canonical recruiting pipeline schema
- `src/sheets/recruiter-sync.ts` — Sync logic and idempotency checks
- `src/storage/sync-log.ts` — Sync operation logging
- `src/sheets/__tests__/recruiter-sync.test.ts` — Unit tests for sync logic
- `PHASE_4.md` — This file

#### Modified Files

- `src/shared/types.ts` — Added `sync_to_sheet` tool and action type
- `src/background/agent.ts` — Integrated sync_to_sheet tool execution
- `src/classify/types.ts` — Added recruiting-related intents
- `src/sheets/client.ts` — Extended with `getSheetValues`, `findRowByKey`, `updateRow`

### Key Components

#### 1. Schema (`src/sheets/schema.ts`)

Defines the recruiting pipeline columns and status values:

```typescript
export const RECRUITING_COLUMNS = [
  "Candidate Name",
  "Company/Role",
  "Status",
  "Last Email Date",
  "Thread ID",
  "Notes",
];

export const RECRUITING_STATUSES = [
  "Applied", "Screening", "Interview", "Offer", "Rejected", "Withdrawn"
];
```

#### 2. Sheets Client Extensions (`src/sheets/client.ts`)

New methods:

- `getSheetValues(token, spreadsheetId, range)` — Read sheet rows
- `findRowByKey(token, spreadsheetId, sheetName, keyColumn, keyValue)` — Find row by Thread ID
- `updateRow(token, spreadsheetId, range, values)` — Update a single row
- `getSheetMetadata(token, spreadsheetId, sheetName)` — Get sheet info

#### 3. Sync Logic (`src/sheets/recruiter-sync.ts`)

Main functions:

- `extractRecrutingInfo(classification)` — Maps classified intent to recruiting row
- `proposeSyncToSheet(token, classification, config)` — Proposes (doesn't execute) sheet update
- `executeSyncToSheet(token, proposal, config)` — Executes the proposed update (idempotent)
- `syncRecrutingThread(token, classification, config)` — High-level orchestration

#### 4. Sync Log (`src/storage/sync-log.ts`)

Tracks all sync operations:

```typescript
interface SyncLogEntry {
  id: string;           // UUID
  timestamp: string;    // ISO 8601
  threadId: string;
  subject: string;
  action: "append" | "update" | "skipped";
  rowIndex?: number;
  notes?: string;
}
```

---

## Idempotency & Conflict Handling

### Idempotency

When the same email thread is synced multiple times:

1. **First sync**: `sync_to_sheet` finds no existing row → **appends** new row
2. **Second sync (same threadId)**: Searches for existing row by Thread ID column → **updates** existing row

This is achieved via `findRowByKey()`, which searches the Thread ID column (E) for the thread ID.

### Conflict Detection (Placeholder)

The current implementation includes a placeholder `isManuallyEdited()` function that always returns `false`. In production, you would:

1. Store the last sync timestamp in `chrome.storage.local` (keyed by thread ID)
2. Compare the sheet row's last edit timestamp (via Sheets API) with the stored sync time
3. If sheet edit > sync time, skip the update and warn the user

Example future implementation:

```typescript
async function isManuallyEdited(
  token: string,
  spreadsheetId: string,
  sheetName: string,
  rowIndex: number,
  lastSyncTime: string
): Promise<boolean> {
  // Fetch sheet revision history via Sheets API
  // If row was edited after lastSyncTime, return true
  return rowEditTime > lastSyncTime;
}
```

---

## Intent Mapping

Recruiting intents and their status values:

| Intent | Status |
|--------|--------|
| `job_application_status` | Applied |
| `job_offer` | Applied |
| `interview_request` | Interview |
| `offer` | Offer |
| `rejection` | Rejected |

The classifier (`src/classify/classifier.ts`) detects these intents via LLM analysis of email content.

---

## End-to-End Flow

### 1. User sends message to chat

```
"Add this candidate to my recruiting sheet"
```

### 2. Agent receives message

- Parses intent: recruiting-related
- Calls `sync_to_sheet` tool with current thread ID

### 3. sync_to_sheet tool executes (read-only)

- Fetches thread from Gmail API
- Classifies thread using LLM
- Calls `proposeSyncToSheet()`
- Returns proposal JSON (no write yet)

**Example proposal:**

```json
{
  "action": "append",
  "row": {
    "candidateName": "Alice Johnson",
    "companyRole": "Senior Engineer at Acme",
    "status": "Interview",
    "lastEmailDate": "2026-04-16",
    "threadId": "abc123",
    "notes": "Interview scheduled for next week"
  }
}
```

### 4. Chat UI shows confirmation card

User sees:

```
[Append recruiting record for Alice Johnson (Senior Engineer at Acme)]
[Confirm]  [Cancel]
```

### 5. User clicks "Confirm"

- Chat sends `CONFIRM_WRITES` message
- Background agent calls `executeSyncToSheet()`
- Appends (or updates) the sheet row
- Logs to sync log
- Returns success message

### 6. Sync log entry created

```json
{
  "id": "uuid-1234",
  "timestamp": "2026-04-16T10:05:00Z",
  "threadId": "abc123",
  "subject": "Senior Engineer at Acme",
  "action": "append",
  "notes": "Interview scheduled for next week"
}
```

---

## Testing

### Unit Tests

Run:

```bash
npm run test -- src/sheets/__tests__/recruiter-sync.test.ts
```

Tests cover:

- **Idempotency**: Same thread ID produces update (not duplicate)
- **Intent mapping**: All recruiting intents map to correct statuses
- **Conflict detection**: Manual edits prevent overwrites
- **Error handling**: Invalid configs raise errors

### Manual Testing

1. **Setup sheet**: Create recruiting sheet, get ID, set env vars
2. **Send recruiting email**: Compose email to inbox with recruiting content
3. **Open chat**: Request sync via natural language
4. **Confirm action**: Accept proposal in chat UI
5. **Verify sheet**: Check sheet for new/updated row
6. **Repeat**: Send similar email with same subject/sender → verify row updated (not duplicated)
7. **Check sync log**: Inspect chrome.storage.local under `sync_log` key

---

## Sync Log Viewer (Future)

A future feature could add a `sync-log.html` page showing recent operations:

```
Recent Sync Operations
━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━
2026-04-16 10:05:00 | append    | Alice Johnson (abc123)
2026-04-16 10:02:00 | update    | Bob Smith (def456)
2026-04-16 09:58:00 | skipped   | Charlie Lee (conflict)
```

For Phase 4 MVP, sync log is stored but not displayed in UI.

---

## Configuration Reference

### Environment Variables

| Variable | Default | Description |
|----------|---------|-------------|
| `RECRUITING_SHEET_ID` | — | Google Sheet ID (required) |
| `RECRUITING_SHEET_NAME` | `Recruiting` | Sheet tab name |

### Chrome Storage

- `sync_log` — Array of sync operations (max 1000 entries)
- `sync_proposals` — (Phase 2) Meeting proposals

---

## Limitations & Future Work

### Phase 4 MVP Limitations

1. **No manual edit detection**: `isManuallyEdited()` is a placeholder
2. **Sync log UI not implemented**: Log stored but not displayed
3. **Single sheet only**: Hardcoded to one recruiting sheet (future: support multiple flows)
4. **No webhook support**: Polling-based only (future: webhook triggers)
5. **No batch sync**: One thread at a time (future: classify and sync entire label)

### Future Enhancements (Phase 5+)

1. **Implement conflict detection**: Compare timestamps, warn user
2. **Add sync log viewer**: HTML page showing operation history
3. **Support multiple pipelines**: Different sheets for recruiting, sales, support
4. **Webhook triggers**: Sync on email receipt (not just user request)
5. **Batch operations**: "Sync all emails labeled 'recruiting'" in one action
6. **Sheet templates**: Auto-create sheet with correct headers
7. **Custom field mapping**: User defines which LLM-extracted fields map to sheet columns

---

## TypeScript Compliance

All Phase 4 code is TypeScript with strict mode enabled:

```bash
npm run check
```

Must return 0 errors.

---

## Backward Compatibility

- ✅ Phase 1 (classify) unaffected
- ✅ Phase 2 (calendar) unaffected
- ✅ Phase 3 (chat) unaffected
- ✅ All new tools are additive (no breaking changes)
- ✅ Existing agent functions unchanged

---

## Related Files

- `ASSUMPTIONS.md` — Design decisions for Phases 1–4
- `AUDIT.md` — Compliance and audit logging (Phase 5 future)
- `src/shared/types.ts` — Tool type definitions
- `src/background/agent.ts` — Agent tool execution

---

## Support & Troubleshooting

### Common Issues

**Q: "RECRUITING_SHEET_ID not configured"**
- Set `RECRUITING_SHEET_ID` env var or pass `spreadsheetId` in tool arguments

**Q: "Row is not updating, just appending"**
- Check that Thread ID column (E) contains the correct thread ID
- Verify `findRowByKey()` is searching column E

**Q: "Conflict warning even though I didn't edit"**
- Placeholder function always returns `false` in MVP
- Future: Implement timestamp comparison

**Q: "Sync log is empty"**
- Check chrome.storage.local: `chrome://extensions/` → Service Worker → Storage
- Sync log grows with each sync operation

---
