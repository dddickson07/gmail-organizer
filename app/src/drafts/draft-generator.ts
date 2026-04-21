/**
 * draft-generator.ts
 * Background draft generation — pre-drafts replies before the user opens a thread.
 * Inspired by Exo's killer feature.
 *
 * The module:
 *  1. Fetches the thread body
 *  2. Summarizes the ask via LLM
 *  3. Generates a reply in the user's writing style
 *  4. Stores the result via draft-store
 *
 * It also exports `startBackgroundDraftLoop` which polls for High/Medium
 * priority unread threads and queues draft generation for each.
 */

import type { LLMProvider } from '../llm/types'
import type { WritingStyle } from './style-learner'
import { saveDraft, getDraft } from './draft-store'

// ---------------------------------------------------------------------------
// Domain types (kept local so drafts/ has no dep on the broader gmail/ tree)
// ---------------------------------------------------------------------------

export type ThreadPriority = 'high' | 'medium' | 'low'

export interface Thread {
  id: string
  subject: string
  snippet: string
  /** Plain-text full body of all messages, concatenated */
  body?: string
  date: string
  labels: string[]
  priority?: ThreadPriority
  isRead: boolean
  from: string
}

// ---------------------------------------------------------------------------
// Result type
// ---------------------------------------------------------------------------

export interface DraftResult {
  threadId: string
  summary: string
  body: string
}

// ---------------------------------------------------------------------------
// Core generation
// ---------------------------------------------------------------------------

/**
 * Build the system prompt that instructs the LLM to write in a specific style.
 */
function buildSystemPrompt(style: WritingStyle): string {
  const toneDesc = {
    formal: 'Write in a formal, professional tone.',
    casual: 'Write in a casual, conversational tone.',
    friendly: 'Write in a warm and friendly tone.',
  }[style.tone]

  const lengthDesc = {
    short: 'Keep replies concise — typically 2–4 sentences.',
    medium: 'Keep replies to a single focused paragraph (4–8 sentences).',
    long: 'Replies may be multiple paragraphs when the situation warrants it.',
  }[style.avgLength]

  const greeting =
    style.greetingOpeners.length > 0
      ? `Start replies with "${style.greetingOpeners[0]}" as a greeting.`
      : ''

  const signature =
    style.signatureLines.length > 0
      ? `End every reply with this sign-off (on separate lines):\n${style.signatureLines.join('\n')}`
      : ''

  return [
    'You are a helpful email assistant that drafts replies on behalf of the user.',
    toneDesc,
    lengthDesc,
    greeting,
    signature,
    'Do not invent facts. If you lack specific information, use a placeholder in [square brackets].',
  ]
    .filter(Boolean)
    .join('\n')
}

/**
 * Generate a draft reply for a single thread.
 *
 * @param thread  - The Gmail thread to reply to.
 * @param style   - The user's writing style profile (from style-learner).
 * @param llm     - Any LLMProvider implementation (Anthropic, Gemini, …).
 * @returns       A DraftResult with summary + suggested reply body.
 */
export async function generateDraft(
  thread: Thread,
  style: WritingStyle,
  llm: LLMProvider
): Promise<DraftResult> {
  const threadText = thread.body ?? thread.snippet

  // Step 1: Summarize what the thread is asking for
  const summaryResponse = await llm.complete(
    [
      {
        role: 'system',
        content:
          'You are a concise email summarizer. In one sentence (max 20 words), describe what action or response is needed.',
      },
      {
        role: 'user',
        content: `Email thread:\n\n${threadText}`,
      },
    ],
    { temperature: 0.1, maxTokens: 60 }
  )
  const summary = summaryResponse.text.trim()

  // Step 2: Generate the reply
  const replyResponse = await llm.complete(
    [
      {
        role: 'system',
        content: buildSystemPrompt(style),
      },
      {
        role: 'user',
        content: `Draft a reply to this email thread.\n\nThread summary: ${summary}\n\nFull thread:\n\n${threadText}`,
      },
    ],
    { temperature: 0.4, maxTokens: 512 }
  )
  const body = replyResponse.text.trim()

  // Step 3: Persist to store
  saveDraft(thread.id, { body, summary })

  return { threadId: thread.id, summary, body }
}

/**
 * Refine an existing draft body given a plain-language instruction.
 * e.g. "Make it shorter", "More formal", "Add a P.S. asking about the deadline"
 *
 * @param currentBody   - The current draft text.
 * @param instruction   - User's refinement instruction.
 * @param threadContext - Optional snippet from the original thread for context.
 * @param style         - The user's writing style (kept consistent).
 * @param llm           - LLM provider.
 * @returns             The refined draft body string.
 */
export async function refineDraft(
  currentBody: string,
  instruction: string,
  threadContext: string,
  style: WritingStyle,
  llm: LLMProvider
): Promise<string> {
  const systemPrompt = buildSystemPrompt(style)

  const response = await llm.complete(
    [
      { role: 'system', content: systemPrompt },
      {
        role: 'user',
        content: [
          'Original email thread context:',
          threadContext,
          '',
          'Current draft:',
          currentBody,
          '',
          `Instruction: ${instruction}`,
          '',
          'Return only the updated draft. Do not include explanations.',
        ].join('\n'),
      },
    ],
    { temperature: 0.4, maxTokens: 512 }
  )

  return response.text.trim()
}

// ---------------------------------------------------------------------------
// Background loop
// ---------------------------------------------------------------------------

/**
 * Options for the background draft loop.
 */
export interface BackgroundDraftLoopOptions {
  /** How often to check for unprocessed threads (ms). Default: 5 minutes. */
  intervalMs?: number
  /** Fetch unread high/medium priority threads to process */
  fetchThreads: () => Promise<Thread[]>
  /** Resolve the current writing style */
  getStyle: () => Promise<WritingStyle>
  /** LLM provider to use for generation */
  llm: LLMProvider
  /** Called when a draft is successfully generated */
  onDraftReady?: (result: DraftResult) => void
  /** Called on per-thread errors (non-fatal) */
  onError?: (threadId: string, err: unknown) => void
}

/**
 * Start a background interval that auto-generates drafts for unread
 * High/Medium priority threads that don't already have a cached draft.
 *
 * Returns a `stop()` function to cancel the loop.
 */
export function startBackgroundDraftLoop(opts: BackgroundDraftLoopOptions): { stop: () => void } {
  const { intervalMs = 5 * 60 * 1000 } = opts

  let active = true
  let running = false

  async function tick(): Promise<void> {
    if (!active || running) return
    running = true
    try {
      const threads = await opts.fetchThreads()
      const style = await opts.getStyle()

      // Filter: unread, high or medium priority, no draft cached yet
      const pending = threads.filter(
        (t) =>
          !t.isRead &&
          (t.priority === 'high' || t.priority === 'medium') &&
          !getDraft(t.id)
      )

      for (const thread of pending) {
        if (!active) break
        try {
          const result = await generateDraft(thread, style, opts.llm)
          opts.onDraftReady?.(result)
        } catch (err) {
          opts.onError?.(thread.id, err)
        }
      }
    } finally {
      running = false
    }
  }

  // Run immediately, then on interval
  void tick()
  const timer = setInterval(() => void tick(), intervalMs)

  return {
    stop() {
      active = false
      clearInterval(timer)
    },
  }
}
