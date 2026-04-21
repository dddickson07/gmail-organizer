/**
 * Agent context — shared state threaded through the agent loop.
 * Every tool call, LLM completion, and memory lookup receives this object.
 */

import type { Memory } from './memory'

// ---------------------------------------------------------------------------
// Core domain types (re-declared here so agent/ has no hard dep on shared/)
// ---------------------------------------------------------------------------

export interface Account {
  /** Google account email address */
  email: string
  /** Display name from the Google profile */
  displayName?: string
  /** Google OAuth scopes granted for this account */
  scopes: string[]
}

/**
 * Single turn in the conversation history.
 * Mirrors the OpenAI / Anthropic message format.
 */
export interface Message {
  role: 'user' | 'assistant' | 'system' | 'tool'
  content: string
  /** Present when role === 'tool' */
  toolCallId?: string
  /** Present when role === 'assistant' and a tool was called */
  toolName?: string
}

// ---------------------------------------------------------------------------
// AgentContext
// ---------------------------------------------------------------------------

/**
 * Immutable snapshot of everything the agent needs for a single turn.
 * Build it before calling `runAgentTurn`; do not mutate during execution.
 */
export interface AgentContext {
  /** The authenticated Google account being acted on */
  account: Account

  /** Short-lived Google OAuth2 access token */
  accessToken: string

  /**
   * If the agent is working on a specific Gmail thread (e.g. "summarise this
   * thread" or "reply to this email"), set threadId so tools can scope their
   * operations automatically.
   */
  threadId?: string

  /**
   * Full conversation history — oldest first.
   * The agent loop appends new turns here before each LLM call.
   */
  conversationHistory: Message[]

  /**
   * Relevant memories injected from the memory store for this context.
   * Call `getMemoriesForContext` before constructing AgentContext and pass
   * the result here.  The agent loop injects them into the system prompt.
   */
  memories: Memory[]

  /**
   * ISO-8601 date string for "today" (e.g. "2026-04-17").
   * Injected into the system prompt so the LLM reasons about dates correctly
   * without relying on its training-time knowledge.
   */
  currentDate: string
}

// ---------------------------------------------------------------------------
// Factory helpers
// ---------------------------------------------------------------------------

/**
 * Create a minimal AgentContext for a fresh conversation.
 */
export function createAgentContext(
  account: Account,
  accessToken: string,
  opts: {
    threadId?: string
    memories?: Memory[]
    currentDate?: string
  } = {}
): AgentContext {
  return {
    account,
    accessToken,
    threadId: opts.threadId,
    conversationHistory: [],
    memories: opts.memories ?? [],
    currentDate: opts.currentDate ?? new Date().toISOString().slice(0, 10),
  }
}

/**
 * Return a new context with the given message appended to history.
 * The original is not mutated.
 */
export function appendMessage(ctx: AgentContext, message: Message): AgentContext {
  return {
    ...ctx,
    conversationHistory: [...ctx.conversationHistory, message],
  }
}
