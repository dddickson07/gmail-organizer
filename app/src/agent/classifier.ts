/**
 * Priority classifier — determines how important a Gmail thread is and what
 * kind of action it requires.
 *
 * Features:
 *   - Uses LLM with few-shot examples for high accuracy
 *   - Injects relevant memories for sender-specific rules
 *   - Learns from user overrides via `learnFromOverride`
 *   - Returns structured Classification with priority, confidence, and intent
 */

import type { LLMProvider, LLMMessage } from '../llm/types'
import type { Memory } from './memory'
import { MemoryManager, InMemoryStore } from './memory'
import { getDefaultAnthropicProvider } from '../llm/anthropic'

// ---------------------------------------------------------------------------
// Public types
// ---------------------------------------------------------------------------

export type Priority = 'high' | 'medium' | 'low' | 'skip'

export type IntentType =
  | 'meeting_request'
  | 'action_required'
  | 'fyi'
  | 'newsletter'
  | 'recruiting'
  | 'other'

export interface Classification {
  priority: Priority
  confidence: number      // 0–1
  reasoning: string
  detectedIntent: IntentType
  /** ISO-8601 strings of proposed meeting times, if detected */
  proposedTimes?: string[]
  /** Email addresses of meeting attendees, if detected */
  attendees?: string[]
}

export interface Thread {
  id: string
  subject: string
  from: string
  to: string
  date: string
  snippet: string
  /** Full plain-text body (may be truncated to 4000 chars before sending to LLM) */
  plaintext?: string
}

// ---------------------------------------------------------------------------
// Few-shot examples
// ---------------------------------------------------------------------------

const FEW_SHOT_EXAMPLES: Array<{
  thread: Omit<Thread, 'id'>
  expected: Classification
}> = [
  {
    thread: {
      subject: 'Quick sync tomorrow?',
      from: 'manager@company.com',
      to: 'user@company.com',
      date: '2026-04-15T10:00:00Z',
      snippet: "Hey, are you free tomorrow at 2pm for a quick 30-minute sync? Let me know if another time works better.",
      plaintext: "Hey, are you free tomorrow at 2pm for a quick 30-minute sync? Let me know if another time works better.",
    },
    expected: {
      priority: 'high',
      confidence: 0.95,
      reasoning: 'Meeting request from manager requiring a time commitment reply.',
      detectedIntent: 'meeting_request',
      proposedTimes: ['2026-04-16T14:00:00'],
      attendees: ['manager@company.com'],
    },
  },
  {
    thread: {
      subject: 'Your invoice #INV-2045 is due',
      from: 'billing@vendor.com',
      to: 'user@company.com',
      date: '2026-04-14T08:00:00Z',
      snippet: 'Invoice #INV-2045 for $1,200 is due on April 20, 2026. Please pay by the due date.',
      plaintext: 'Invoice #INV-2045 for $1,200 is due on April 20, 2026. Please pay by the due date.',
    },
    expected: {
      priority: 'high',
      confidence: 0.9,
      reasoning: 'Invoice due — requires payment action before deadline.',
      detectedIntent: 'action_required',
    },
  },
  {
    thread: {
      subject: 'Q1 Newsletter — product updates',
      from: 'noreply@product-newsletter.com',
      to: 'user@company.com',
      date: '2026-04-13T12:00:00Z',
      snippet: 'Read about our latest product features and upcoming events.',
      plaintext: 'Read about our latest product features and upcoming events.',
    },
    expected: {
      priority: 'skip',
      confidence: 0.92,
      reasoning: 'Mass newsletter from no-reply address — no action required.',
      detectedIntent: 'newsletter',
    },
  },
  {
    thread: {
      subject: "We'd love to have you join our team at Acme!",
      from: 'recruiter@acme.com',
      to: 'user@company.com',
      date: '2026-04-12T15:30:00Z',
      snippet: "Hi, I came across your profile and think you'd be a great fit for a Senior Engineer role at Acme.",
      plaintext: "Hi, I came across your profile and think you'd be a great fit for a Senior Engineer role at Acme.",
    },
    expected: {
      priority: 'low',
      confidence: 0.88,
      reasoning: 'Recruiting outreach — low urgency, worth reviewing when convenient.',
      detectedIntent: 'recruiting',
    },
  },
  {
    thread: {
      subject: 'FYI: Design docs updated',
      from: 'colleague@company.com',
      to: 'user@company.com',
      date: '2026-04-11T09:00:00Z',
      snippet: 'Just wanted to let you know I updated the design docs in Confluence.',
      plaintext: 'Just wanted to let you know I updated the design docs in Confluence.',
    },
    expected: {
      priority: 'low',
      confidence: 0.85,
      reasoning: 'Informational FYI — no reply needed.',
      detectedIntent: 'fyi',
    },
  },
]

// ---------------------------------------------------------------------------
// System prompt builder
// ---------------------------------------------------------------------------

function buildSystemPrompt(memories: Memory[]): string {
  const base = `You are an email priority classifier. Given a Gmail thread, output a JSON classification.

OUTPUT: single JSON object — no markdown fences — with exactly these fields:
{
  "priority": "high" | "medium" | "low" | "skip",
  "confidence": 0.0–1.0,
  "reasoning": "one sentence",
  "detectedIntent": "meeting_request" | "action_required" | "fyi" | "newsletter" | "recruiting" | "other",
  "proposedTimes": ["ISO-8601", ...] or [],
  "attendees": ["email@example.com", ...] or []
}

Priority rules:
- high   → requires a response or action from the user this week
- medium → useful to read but not urgent
- low    → informational, recruiting, or newsletters the user might want
- skip   → unsubscribable newsletters, automated notifications, spam

Intent rules:
- meeting_request → someone is asking for a meeting or proposing times
- action_required → invoice, approval, deadline, or explicit "please do X"
- fyi             → informational update, no action needed
- newsletter      → marketing, digest, or mass-send email
- recruiting      → recruiter outreach or job opportunity
- other           → anything that does not fit above`

  const fewShot = FEW_SHOT_EXAMPLES.map(({ thread, expected }) => {
    const threadBlock = [
      `Subject: ${thread.subject}`,
      `From: ${thread.from}`,
      `Date: ${thread.date}`,
      `Body: ${thread.plaintext ?? thread.snippet}`,
    ].join('\n')

    return `Example thread:\n${threadBlock}\n\nExpected output:\n${JSON.stringify(expected, null, 2)}`
  }).join('\n\n---\n\n')

  let memoryBlock = ''
  if (memories.length > 0) {
    const lines = memories.map((m) => {
      const label =
        m.scope === 'sender' ? `[Sender: ${m.key}]` : m.scope === 'topic' ? `[Topic: ${m.key}]` : '[Global]'
      return `- ${label} ${m.content}`
    })
    memoryBlock = `\n\n## User Rules (apply these when classifying):\n${lines.join('\n')}`
  }

  return [base, '', fewShot, memoryBlock].join('\n')
}

// ---------------------------------------------------------------------------
// Classifier
// ---------------------------------------------------------------------------

export class ThreadClassifier {
  private readonly provider: LLMProvider
  private readonly memoryManager: MemoryManager

  constructor(
    provider?: LLMProvider,
    memoryManager?: MemoryManager
  ) {
    this.provider = provider ?? getDefaultAnthropicProvider()
    this.memoryManager = memoryManager ?? new MemoryManager(new InMemoryStore())
  }

  /**
   * Classify a single thread, injecting relevant memories.
   */
  async classifyThread(thread: Thread, memories?: Memory[]): Promise<Classification> {
    // Fetch memories if not provided
    const resolvedMemories =
      memories ??
      (await this.memoryManager.getMemoriesForContext(
        `${thread.subject} ${thread.snippet}`,
        thread.from
      ))

    const systemPrompt = buildSystemPrompt(resolvedMemories)

    const body = [
      `Subject: ${thread.subject}`,
      `From: ${thread.from}`,
      `To: ${thread.to}`,
      `Date: ${thread.date}`,
      `Body: ${(thread.plaintext ?? thread.snippet).slice(0, 4000)}`,
    ].join('\n')

    const messages: LLMMessage[] = [
      { role: 'system', content: systemPrompt },
      { role: 'user', content: `Classify this thread:\n\n${body}` },
    ]

    const response = await this.provider.complete(messages, {
      temperature: 0.1,
      maxTokens: 512,
    })

    return parseClassification(response.text)
  }

  /**
   * Learn from a user override — saves a memory that adjusts future
   * classifications for emails from the same sender.
   */
  async learnFromOverride(
    threadId: string,
    oldPriority: Priority,
    newPriority: Priority,
    senderEmail: string
  ): Promise<void> {
    if (oldPriority === newPriority) return

    const content =
      `When I receive emails from this sender, treat them as ${newPriority} priority ` +
      `(I changed a classification from ${oldPriority} to ${newPriority} for thread ${threadId}).`

    await this.memoryManager.saveMemory({
      scope: 'sender',
      key: senderEmail.toLowerCase(),
      content,
    })
  }
}

// ---------------------------------------------------------------------------
// JSON parsing helper
// ---------------------------------------------------------------------------

function parseClassification(raw: string): Classification {
  let text = raw.trim()

  // Strip markdown fences if any
  const fence = /^```(?:json)?\s*([\s\S]*?)```$/i.exec(text)
  if (fence) text = fence[1].trim()

  let parsed: unknown
  try {
    parsed = JSON.parse(text)
  } catch {
    // LLM returned free text — extract what we can
    return fallbackClassification(`Failed to parse LLM JSON: ${text.slice(0, 200)}`)
  }

  if (!isClassificationShape(parsed)) {
    return fallbackClassification('LLM response did not match Classification schema.')
  }

  return {
    priority: parsed.priority,
    confidence: Math.min(1, Math.max(0, parsed.confidence)),
    reasoning: parsed.reasoning,
    detectedIntent: parsed.detectedIntent,
    proposedTimes:
      Array.isArray(parsed.proposedTimes) && parsed.proposedTimes.length > 0
        ? parsed.proposedTimes.map(String)
        : undefined,
    attendees:
      Array.isArray(parsed.attendees) && parsed.attendees.length > 0
        ? parsed.attendees.map(String)
        : undefined,
  }
}

function fallbackClassification(reasoning: string): Classification {
  return {
    priority: 'medium',
    confidence: 0,
    reasoning,
    detectedIntent: 'other',
  }
}

function isClassificationShape(
  v: unknown
): v is {
  priority: Priority
  confidence: number
  reasoning: string
  detectedIntent: IntentType
  proposedTimes?: unknown[]
  attendees?: unknown[]
} {
  if (typeof v !== 'object' || !v) return false
  const o = v as Record<string, unknown>
  return (
    typeof o['priority'] === 'string' &&
    ['high', 'medium', 'low', 'skip'].includes(o['priority'] as string) &&
    typeof o['confidence'] === 'number' &&
    typeof o['reasoning'] === 'string' &&
    typeof o['detectedIntent'] === 'string' &&
    ['meeting_request', 'action_required', 'fyi', 'newsletter', 'recruiting', 'other'].includes(
      o['detectedIntent'] as string
    )
  )
}

// ---------------------------------------------------------------------------
// Default singleton
// ---------------------------------------------------------------------------

let _defaultClassifier: ThreadClassifier | null = null

export function getDefaultClassifier(): ThreadClassifier {
  if (!_defaultClassifier) {
    _defaultClassifier = new ThreadClassifier()
  }
  return _defaultClassifier
}

// ---------------------------------------------------------------------------
// Convenience top-level functions
// ---------------------------------------------------------------------------

export async function classifyThread(
  thread: Thread,
  memories: Memory[]
): Promise<Classification> {
  return getDefaultClassifier().classifyThread(thread, memories)
}

export async function learnFromOverride(
  threadId: string,
  oldPriority: Priority,
  newPriority: Priority,
  senderEmail: string
): Promise<void> {
  return getDefaultClassifier().learnFromOverride(
    threadId,
    oldPriority,
    newPriority,
    senderEmail
  )
}
