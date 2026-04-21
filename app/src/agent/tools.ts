/**
 * Tool registry — central catalogue of all tools available to the agent.
 *
 * Pattern:
 *   - Define Tool<TInput, TOutput> interface
 *   - Register concrete tools via `registerTool`
 *   - The agent loop resolves tools by name at runtime
 *
 * Actual network/API implementations are provided by other modules (gmail,
 * calendar, sheets, classify).  The stubs here wire up to those modules once
 * they exist; until then they throw a clear "not implemented" error.
 */

import type { AgentContext } from './context'
import { GmailClient, buildRawRfc822 } from '../gmail/client'
import { listUpcomingEvents, createEvent, listBusySlots } from '../calendar/client'
import { generateSlotProposals } from '../calendar/slot-proposer'
import { appendRows, updateRow } from '../sheets/client'
import { classifyEmailThread } from '../classify/classifier'
import { extractThreadWithBody } from '../classify/thread-extractor'
import { snoozeThread } from '../snooze/snooze-manager'
import { proposeSyncToSheet, executeSyncToSheet } from '../sheets/recruiter-sync'
import { DEFAULT_SETTINGS } from '../shared/types'

// ---------------------------------------------------------------------------
// JSON Schema type (minimal)
// ---------------------------------------------------------------------------

export type JSONSchema =
  | { type: 'object'; properties?: Record<string, JSONSchema>; required?: string[]; description?: string; additionalProperties?: boolean }
  | { type: 'string'; description?: string; enum?: string[] }
  | { type: 'number'; description?: string }
  | { type: 'integer'; description?: string }
  | { type: 'boolean'; description?: string }
  | { type: 'array'; items?: JSONSchema; description?: string }
  | { $ref: string }
  | { oneOf: JSONSchema[] }

// ---------------------------------------------------------------------------
// Tool interface
// ---------------------------------------------------------------------------

export interface Tool<TInput = unknown, TOutput = unknown> {
  /** Unique snake_case name, matches what the LLM refers to */
  name: string
  /** Human-readable description injected into the system prompt */
  description: string
  /** JSON Schema describing the tool's input parameters */
  inputSchema: JSONSchema
  /**
   * If true the agent will emit a `confirmation_required` event and pause
   * before calling `execute`.  Use for any write/destructive operation.
   */
  requiresConfirmation: boolean
  /**
   * Perform the tool action.
   * @param input  Validated input matching `inputSchema`
   * @param context  Current agent context (access token, account, etc.)
   */
  execute(input: TInput, context: AgentContext): Promise<TOutput>
}

// ---------------------------------------------------------------------------
// Registry
// ---------------------------------------------------------------------------

export const toolRegistry: Map<string, Tool<unknown, unknown>> = new Map()

export function registerTool<TInput, TOutput>(tool: Tool<TInput, TOutput>): void {
  if (toolRegistry.has(tool.name)) {
    throw new Error(`Tool "${tool.name}" is already registered.`)
  }
  toolRegistry.set(tool.name, tool as Tool<unknown, unknown>)
}

export function getTool(name: string): Tool<unknown, unknown> | undefined {
  return toolRegistry.get(name)
}

export function getAllTools(): Tool<unknown, unknown>[] {
  return Array.from(toolRegistry.values())
}

export function getReadTools(): Tool<unknown, unknown>[] {
  return getAllTools().filter((t) => !t.requiresConfirmation)
}

export function getWriteTools(): Tool<unknown, unknown>[] {
  return getAllTools().filter((t) => t.requiresConfirmation)
}

// (stub helper removed — all tools are now wired)

// ---------------------------------------------------------------------------
// Gmail — read tools
// ---------------------------------------------------------------------------

registerTool<
  { query?: string; maxResults?: number; pageToken?: string },
  unknown
>({
  name: 'gmail_list_threads',
  description:
    'List Gmail threads matching an optional search query. Returns thread IDs and snippet text. Use before fetching full thread content.',
  requiresConfirmation: false,
  inputSchema: {
    type: 'object',
    properties: {
      query: { type: 'string', description: 'Gmail search query (same syntax as Gmail search box). Omit for inbox.' },
      maxResults: { type: 'integer', description: 'Maximum threads to return (default 10, max 50).' },
      pageToken: { type: 'string', description: 'Pagination token from a previous call.' },
    },
  },
  async execute(input, ctx) {
    return new GmailClient(ctx.accessToken).listThreads(input.query, input.maxResults)
  },
})

registerTool<{ threadId: string; format?: 'full' | 'metadata' | 'minimal' }, unknown>({
  name: 'gmail_get_thread',
  description:
    'Fetch the full content of a single Gmail thread by ID, including all messages, headers, and body.',
  requiresConfirmation: false,
  inputSchema: {
    type: 'object',
    properties: {
      threadId: { type: 'string', description: 'The Gmail thread ID.' },
      format: {
        type: 'string',
        enum: ['full', 'metadata', 'minimal'],
        description: 'Detail level. Defaults to "full".',
      },
    },
    required: ['threadId'],
  },
  async execute(input, ctx) {
    return new GmailClient(ctx.accessToken).getThread(input.threadId, input.format ?? 'full')
  },
})

registerTool<{ query: string; maxResults?: number }, unknown>({
  name: 'gmail_search',
  description:
    'Search Gmail with a query string and return matching threads. Supports advanced Gmail operators.',
  requiresConfirmation: false,
  inputSchema: {
    type: 'object',
    properties: {
      query: { type: 'string', description: 'Gmail search query.' },
      maxResults: { type: 'integer', description: 'Maximum results to return (default 10).' },
    },
    required: ['query'],
  },
  async execute(input, ctx) {
    return new GmailClient(ctx.accessToken).searchThreads(input.query, input.maxResults)
  },
})

// ---------------------------------------------------------------------------
// Gmail — write tools (require confirmation)
// ---------------------------------------------------------------------------

registerTool<
  { threadId?: string; to?: string; subject?: string; body: string; cc?: string },
  { draftId: string }
>({
  name: 'gmail_create_draft',
  description:
    'Create a Gmail draft. Optionally reply to an existing thread by providing threadId. Does NOT send — call gmail_send_draft to send.',
  requiresConfirmation: true,
  inputSchema: {
    type: 'object',
    properties: {
      threadId: { type: 'string', description: 'Reply to this thread (optional).' },
      to: { type: 'string', description: 'Recipient email address(es), comma-separated.' },
      subject: { type: 'string', description: 'Email subject.' },
      body: { type: 'string', description: 'Plain-text email body.' },
      cc: { type: 'string', description: 'CC recipients, comma-separated (optional).' },
    },
    required: ['body'],
  },
  async execute(input, ctx) {
    const raw = buildRawRfc822(input.to, input.subject, input.body)
    const result = await new GmailClient(ctx.accessToken).createDraft({
      message: { raw, threadId: input.threadId },
    })
    return { draftId: result.id }
  },
})

registerTool<{ draftId: string }, { messageId: string }>({
  name: 'gmail_send_draft',
  description:
    'Send an existing Gmail draft. This is irreversible — the email will be delivered to recipients.',
  requiresConfirmation: true,
  inputSchema: {
    type: 'object',
    properties: {
      draftId: { type: 'string', description: 'The draft ID returned by gmail_create_draft.' },
    },
    required: ['draftId'],
  },
  async execute(input, ctx) {
    const msg = await new GmailClient(ctx.accessToken).sendDraft(input.draftId)
    return { messageId: msg.id }
  },
})

registerTool<{ threadId: string }, void>({
  name: 'gmail_archive',
  description:
    'Archive a Gmail thread — removes the INBOX label. The thread remains in All Mail and is searchable.',
  requiresConfirmation: true,
  inputSchema: {
    type: 'object',
    properties: {
      threadId: { type: 'string', description: 'The thread to archive.' },
    },
    required: ['threadId'],
  },
  async execute(input, ctx) {
    await new GmailClient(ctx.accessToken).modifyThreadLabels(input.threadId, [], ['INBOX'])
  },
})

registerTool<
  {
    threadId: string
    snoozeUntil: string
  },
  void
>({
  name: 'gmail_snooze',
  description:
    'Snooze a Gmail thread until a specified date/time — it will reappear in the inbox at that time.',
  requiresConfirmation: true,
  inputSchema: {
    type: 'object',
    properties: {
      threadId: { type: 'string', description: 'The thread to snooze.' },
      snoozeUntil: {
        type: 'string',
        description: 'ISO-8601 datetime when the thread should reappear (e.g. "2026-04-20T09:00:00").',
      },
    },
    required: ['threadId', 'snoozeUntil'],
  },
  async execute(input, ctx) {
    // Archive the thread (remove from INBOX)
    await new GmailClient(ctx.accessToken).modifyThreadLabels(input.threadId, [], ['INBOX'])
    // Store snooze record so the wake loop can restore it to inbox
    await snoozeThread(input.threadId, new Date(input.snoozeUntil))
  },
})

registerTool<
  {
    threadId: string
    addLabelIds?: string[]
    removeLabelIds?: string[]
  },
  void
>({
  name: 'gmail_modify_labels',
  description:
    'Add or remove labels on a Gmail thread. Use gmail_list_threads with a label query to discover label IDs first.',
  requiresConfirmation: true,
  inputSchema: {
    type: 'object',
    properties: {
      threadId: { type: 'string', description: 'The thread to modify.' },
      addLabelIds: {
        type: 'array',
        items: { type: 'string' },
        description: 'Label IDs to add.',
      },
      removeLabelIds: {
        type: 'array',
        items: { type: 'string' },
        description: 'Label IDs to remove.',
      },
    },
    required: ['threadId'],
  },
  async execute(input, ctx) {
    await new GmailClient(ctx.accessToken).modifyThreadLabels(
      input.threadId,
      input.addLabelIds ?? [],
      input.removeLabelIds ?? [],
    )
  },
})

// ---------------------------------------------------------------------------
// Calendar — read tools
// ---------------------------------------------------------------------------

registerTool<
  {
    timeMin?: string
    timeMax?: string
    maxResults?: number
    calendarId?: string
  },
  unknown
>({
  name: 'calendar_list_events',
  description:
    'List upcoming Google Calendar events within an optional time range. Defaults to the next 7 days.',
  requiresConfirmation: false,
  inputSchema: {
    type: 'object',
    properties: {
      timeMin: {
        type: 'string',
        description: 'ISO-8601 start of range (default: now).',
      },
      timeMax: {
        type: 'string',
        description: 'ISO-8601 end of range (default: now + 7 days).',
      },
      maxResults: { type: 'integer', description: 'Max events to return (default 10).' },
      calendarId: {
        type: 'string',
        description: 'Calendar ID (default "primary").',
      },
    },
  },
  async execute(input, ctx) {
    // Derive days from timeMax if provided; default to 7
    let days = 7
    if (input.timeMax) {
      const msPerDay = 24 * 60 * 60 * 1000
      const from = input.timeMin ? new Date(input.timeMin).getTime() : Date.now()
      const to = new Date(input.timeMax).getTime()
      days = Math.max(1, Math.ceil((to - from) / msPerDay))
    }
    return listUpcomingEvents(
      ctx.accessToken,
      days,
      input.calendarId ?? 'primary',
      input.maxResults ?? 100,
    )
  },
})

// ---------------------------------------------------------------------------
// Calendar — write tools
// ---------------------------------------------------------------------------

registerTool<
  {
    summary: string
    start: string
    end: string
    attendees?: string[]
    description?: string
    calendarId?: string
  },
  { eventId: string; htmlLink: string }
>({
  name: 'calendar_create_event',
  description:
    'Create a new Google Calendar event. Attendees will receive email invitations.',
  requiresConfirmation: true,
  inputSchema: {
    type: 'object',
    properties: {
      summary: { type: 'string', description: 'Event title.' },
      start: { type: 'string', description: 'ISO-8601 start datetime.' },
      end: { type: 'string', description: 'ISO-8601 end datetime.' },
      attendees: {
        type: 'array',
        items: { type: 'string' },
        description: 'List of attendee email addresses.',
      },
      description: { type: 'string', description: 'Event description / notes.' },
      calendarId: {
        type: 'string',
        description: 'Calendar to create event in (default "primary").',
      },
    },
    required: ['summary', 'start', 'end'],
  },
  async execute(input, ctx) {
    const event = await createEvent(
      ctx.accessToken,
      {
        summary: input.summary,
        description: input.description,
        start: { dateTime: input.start },
        end: { dateTime: input.end },
        attendees: input.attendees?.map((email) => ({ email })),
      },
      input.calendarId ?? 'primary',
    )
    return { eventId: event.id, htmlLink: event.htmlLink ?? '' }
  },
})

// ---------------------------------------------------------------------------
// Sheets — write tools
// ---------------------------------------------------------------------------

registerTool<
  {
    spreadsheetId: string
    sheetName?: string
    values: unknown[]
  },
  { updatedRange: string; updatedRows: number }
>({
  name: 'sheets_append_row',
  description:
    'Append a new row to a Google Sheet. Values should be ordered to match the sheet columns.',
  requiresConfirmation: true,
  inputSchema: {
    type: 'object',
    properties: {
      spreadsheetId: { type: 'string', description: 'Google Sheets spreadsheet ID.' },
      sheetName: { type: 'string', description: 'Tab name (default "Sheet1").' },
      values: {
        type: 'array',
        items: { type: 'string' },
        description: 'Array of cell values for the new row.',
      },
    },
    required: ['spreadsheetId', 'values'],
  },
  async execute(input, ctx) {
    const sheetName = input.sheetName ?? 'Sheet1'
    const range = `${sheetName}!A:A`
    const row = (input.values as unknown[]).map((v) => String(v ?? ''))
    const result = await appendRows(ctx.accessToken, input.spreadsheetId, range, [row])
    const updates = result as { updates?: { updatedRange?: string; updatedRows?: number } }
    return {
      updatedRange: updates.updates?.updatedRange ?? '',
      updatedRows: updates.updates?.updatedRows ?? 1,
    }
  },
})

registerTool<
  {
    spreadsheetId: string
    sheetName?: string
    rowIndex: number
    values: unknown[]
  },
  { updatedRange: string }
>({
  name: 'sheets_update_row',
  description:
    'Update an existing row in a Google Sheet by its 1-based row index.',
  requiresConfirmation: true,
  inputSchema: {
    type: 'object',
    properties: {
      spreadsheetId: { type: 'string', description: 'Google Sheets spreadsheet ID.' },
      sheetName: { type: 'string', description: 'Tab name (default "Sheet1").' },
      rowIndex: { type: 'integer', description: '1-based row number to update.' },
      values: {
        type: 'array',
        items: { type: 'string' },
        description: 'Array of cell values to write.',
      },
    },
    required: ['spreadsheetId', 'rowIndex', 'values'],
  },
  async execute(input, ctx) {
    const sheetName = input.sheetName ?? 'Sheet1'
    const row = (input.values as unknown[]).map((v) => String(v ?? ''))
    const range = `${sheetName}!A${input.rowIndex}:${String.fromCharCode(64 + row.length)}${input.rowIndex}`
    const result = await updateRow(ctx.accessToken, input.spreadsheetId, range, row)
    const r = result as { updatedRange?: string }
    return { updatedRange: r.updatedRange ?? range }
  },
})

// ---------------------------------------------------------------------------
// Classification — read tools
// ---------------------------------------------------------------------------

registerTool<
  { threadId: string },
  {
    priority: 'high' | 'medium' | 'low' | 'skip'
    confidence: number
    reasoning: string
    detectedIntent: string
    proposedTimes?: string[]
    attendees?: string[]
  }
>({
  name: 'classify_thread',
  description:
    'Classify a Gmail thread to determine its priority, intent, and extract meeting times or attendees if relevant.',
  requiresConfirmation: false,
  inputSchema: {
    type: 'object',
    properties: {
      threadId: { type: 'string', description: 'The thread to classify.' },
    },
    required: ['threadId'],
  },
  async execute(input, ctx) {
    const gmail = new GmailClient(ctx.accessToken)
    const thread = await gmail.getThreadFull(input.threadId)
    const threadWithBody = extractThreadWithBody(thread)
    const result = await classifyEmailThread(DEFAULT_SETTINGS, threadWithBody)
    return {
      priority: result.confidence >= 0.7
        ? (result.detectedIntent === 'unknown' ? 'low' : 'high')
        : result.confidence >= 0.4 ? 'medium' : 'low',
      confidence: result.confidence,
      reasoning: result.reasoningNotes ?? '',
      detectedIntent: result.detectedIntent,
      proposedTimes: result.proposedTimes?.map((pt) => pt.time),
      attendees: result.attendees?.map((a) => a.email),
    }
  },
})

registerTool<
  { threadId: string; attendees?: string[] },
  { proposedSlots: string[]; reasoning: string }
>({
  name: 'propose_meeting_slots',
  description:
    'Analyse a thread and the user\'s calendar to propose 3–5 available meeting time slots. Does NOT create events.',
  requiresConfirmation: false,
  inputSchema: {
    type: 'object',
    properties: {
      threadId: { type: 'string', description: 'The thread containing the meeting request.' },
      attendees: {
        type: 'array',
        items: { type: 'string' },
        description: 'Email addresses of additional attendees to check availability for.',
      },
    },
    required: ['threadId'],
  },
  async execute(input, ctx) {
    // Classify the thread to get context (intent, requested times)
    const gmail = new GmailClient(ctx.accessToken)
    const thread = await gmail.getThreadFull(input.threadId)
    const threadWithBody = extractThreadWithBody(thread)
    const classification = await classifyEmailThread(DEFAULT_SETTINGS, threadWithBody)

    // Fetch busy blocks for the next 14 days
    const now = new Date()
    const timeMin = now.toISOString()
    const timeMax = new Date(now.getTime() + 14 * 24 * 60 * 60 * 1000).toISOString()
    const busyBlocks = await listBusySlots(ctx.accessToken, timeMin, timeMax)

    const slots = generateSlotProposals(classification, busyBlocks)

    return {
      proposedSlots: slots.map((s) => `${s.startTime} – ${s.endTime}: ${s.reason}`),
      reasoning: `Generated ${slots.length} available slot(s) based on calendar availability.`,
    }
  },
})

// ---------------------------------------------------------------------------
// Recruiting / Sheets sync — write tool
// ---------------------------------------------------------------------------

registerTool<
  {
    threadId: string
    spreadsheetId: string
    action?: 'append' | 'update'
    rowIndex?: number
  },
  { action: 'appended' | 'updated'; range: string }
>({
  name: 'sync_to_recruiting_sheet',
  description:
    'Extract recruiting information from a Gmail thread and sync it to the recruiting Google Sheet. Appends a new row or updates an existing one.',
  requiresConfirmation: true,
  inputSchema: {
    type: 'object',
    properties: {
      threadId: { type: 'string', description: 'Gmail thread ID to sync.' },
      spreadsheetId: { type: 'string', description: 'Target Google Sheets spreadsheet ID.' },
      action: {
        type: 'string',
        enum: ['append', 'update'],
        description: 'Whether to append a new row or update an existing one (default "append").',
      },
      rowIndex: {
        type: 'integer',
        description: '1-based row index to update (required when action is "update").',
      },
    },
    required: ['threadId', 'spreadsheetId'],
  },
  async execute(input, ctx) {
    // Classify the thread to extract recruiting info
    const gmail = new GmailClient(ctx.accessToken)
    const thread = await gmail.getThreadFull(input.threadId)
    const threadWithBody = extractThreadWithBody(thread)
    const classification = await classifyEmailThread(DEFAULT_SETTINGS, threadWithBody)

    const config = { spreadsheetId: input.spreadsheetId, sheetName: 'Recruiting' }
    const proposal = await proposeSyncToSheet(ctx.accessToken, classification, config)
    if (!proposal) {
      throw new Error('Thread does not appear to be recruiting-related; cannot sync.')
    }

    // If caller specified action/rowIndex, override the proposal
    if (input.action) proposal.action = input.action
    if (input.rowIndex != null) proposal.rowIndex = input.rowIndex

    const syncAction = await executeSyncToSheet(ctx.accessToken, proposal, config)
    return {
      action: syncAction === 'append' ? 'appended' : 'updated',
      range: `${config.sheetName}!A${proposal.rowIndex ?? '?'}`,
    }
  },
})
