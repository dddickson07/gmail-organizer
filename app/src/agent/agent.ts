/**
 * Streaming agent loop — the core of the Sync AI agent.
 *
 * Inspired by Exo's event-driven agent architecture.
 *
 * Flow per turn:
 *   1. Build system prompt (injecting memories, current date, account info)
 *   2. Call LLM with streaming; yield `text_delta` events
 *   3. When LLM requests tool calls:
 *      a. Read tools  → execute immediately, yield tool_call_start/end
 *      b. Write tools → yield confirmation_required, pause until confirmed
 *   4. Add tool results to conversation history; repeat (max 10 iterations)
 *   5. Yield `done` event with summary
 *
 * Error handling:
 *   - Transient LLM errors are retried up to 3 times with exponential back-off
 *   - Other errors yield an `error` event and stop the loop
 */

import type { AgentContext } from './context'
import { appendMessage } from './context'
import type { LLMProvider, LLMMessage, ToolDefinition, CompletionResponse } from '../llm/types'
import { isTransientError } from '../llm/types'
import { getDefaultAnthropicProvider } from '../llm/anthropic'
import { toolRegistry, type Tool } from './tools'
import type { Memory } from './memory'
import { MemoryManager, InMemoryStore } from './memory'

// ---------------------------------------------------------------------------
// Public event types
// ---------------------------------------------------------------------------

export interface PendingAction {
  /** Unique ID for this pending action (matches toolCallId) */
  id: string
  /** Tool name */
  toolName: string
  /** Human-readable preview of what will happen */
  preview: string
  /** Raw parsed input to the tool */
  input: unknown
}

export type AgentEvent =
  | { type: 'text_delta'; text: string }
  | { type: 'tool_call_start'; toolName: string; toolCallId: string }
  | { type: 'tool_call_end'; toolCallId: string; result: unknown }
  | { type: 'confirmation_required'; action: PendingAction }
  | { type: 'error'; message: string }
  | { type: 'done'; summary: string }

// ---------------------------------------------------------------------------
// Confirmation resume mechanism
// The caller receives a `confirmation_required` event and must call
// `confirm(true)` or `confirm(false)` on the handle to resume the loop.
// ---------------------------------------------------------------------------

export interface ConfirmationHandle {
  /** Resolve the pending confirmation: true = proceed, false = cancel */
  confirm(approved: boolean): void
}

// ---------------------------------------------------------------------------
// Agent options
// ---------------------------------------------------------------------------

export interface AgentOptions {
  provider?: LLMProvider
  memoryManager?: MemoryManager
  /** Max tool-call iterations per turn (default 10) */
  maxIterations?: number
  /** Max LLM retry attempts on transient errors (default 3) */
  maxRetries?: number
}

// ---------------------------------------------------------------------------
// Constants
// ---------------------------------------------------------------------------

const MAX_ITERATIONS = 10
const MAX_RETRIES = 3

// ---------------------------------------------------------------------------
// System prompt builder
// ---------------------------------------------------------------------------

function buildSystemPrompt(ctx: AgentContext, memories: Memory[]): string {
  const sections: string[] = []

  sections.push(`You are Sync, an AI assistant that helps manage Gmail and Google Workspace.
You have access to tools for reading and writing Gmail, Calendar, and Sheets.
Always prefer reading before writing. For writes, clearly explain what you are about to do.
Today's date is ${ctx.currentDate}.
User account: ${ctx.account.email}${ctx.account.displayName ? ` (${ctx.account.displayName})` : ''}.`)

  if (ctx.threadId) {
    sections.push(`You are currently working on thread ID: ${ctx.threadId}.`)
  }

  if (memories.length > 0) {
    const lines = memories.map((m) => {
      const label =
        m.scope === 'sender'
          ? `[Sender: ${m.key}]`
          : m.scope === 'topic'
            ? `[Topic: ${m.key}]`
            : '[Global]'
      return `  - ${label} ${m.content}`
    })
    sections.push(`## User Preferences & Memory\nApply these rules:\n${lines.join('\n')}`)
  }

  sections.push(`## Rules
- Use tools to retrieve information before making claims about the user's email.
- For write operations, always describe the action clearly in your message before calling the tool.
- If a tool call fails, report the error and suggest alternatives.
- Do not invent email content or events; base responses on tool results.
- When done, provide a concise summary of what was accomplished.`)

  return sections.join('\n\n')
}

// ---------------------------------------------------------------------------
// Convert toolRegistry to LLM tool definitions
// ---------------------------------------------------------------------------

function buildToolDefinitions(tools: Map<string, Tool>): ToolDefinition[] {
  return Array.from(tools.values()).map((t) => ({
    name: t.name,
    description: t.description,
    inputSchema: t.inputSchema as Record<string, unknown>,
  }))
}

// ---------------------------------------------------------------------------
// Retry helper
// ---------------------------------------------------------------------------

async function withRetry<T>(
  fn: () => Promise<T>,
  maxRetries: number
): Promise<T> {
  let lastError: unknown
  for (let attempt = 0; attempt < maxRetries; attempt++) {
    try {
      return await fn()
    } catch (err) {
      lastError = err
      if (!isTransientError(err) || attempt === maxRetries - 1) throw err
      const delayMs = 1000 * Math.pow(2, attempt) // 1s, 2s, 4s
      await new Promise((r) => setTimeout(r, delayMs))
    }
  }
  throw lastError
}

// ---------------------------------------------------------------------------
// Main agent loop
// ---------------------------------------------------------------------------

/**
 * Run a single agent turn, streaming events to the caller.
 *
 * The caller must handle `confirmation_required` events by calling
 * `handle.confirm(true/false)` before the generator resumes.
 *
 * Usage:
 * ```ts
 * for await (const event of runAgentTurn(message, ctx)) {
 *   if (event.type === 'confirmation_required') {
 *     event.action.handle.confirm(await askUser(event.action.preview))
 *   }
 * }
 * ```
 */
export async function* runAgentTurn(
  userMessage: string,
  context: AgentContext,
  opts: AgentOptions = {}
): AsyncIterable<AgentEvent> {
  const provider = opts.provider ?? getDefaultAnthropicProvider()
  const memoryMgr = opts.memoryManager ?? new MemoryManager(new InMemoryStore())
  const maxIterations = opts.maxIterations ?? MAX_ITERATIONS
  const maxRetries = opts.maxRetries ?? MAX_RETRIES

  // Resolve memories for this context
  const memories = context.memories.length > 0
    ? context.memories
    : await memoryMgr.getMemoriesForContext(userMessage, context.account.email)

  const systemPrompt = buildSystemPrompt(context, memories)
  const toolDefs = buildToolDefinitions(toolRegistry)

  // Build LLM message history
  let ctx = appendMessage(context, { role: 'user', content: userMessage })

  function buildMessages(): LLMMessage[] {
    return [
      { role: 'system', content: systemPrompt },
      ...ctx.conversationHistory.map((m): LLMMessage => ({
        role: m.role === 'tool' ? 'user' : (m.role as 'user' | 'assistant'),
        content: m.role === 'tool'
          ? `[Tool result for ${m.toolName ?? '?'}]\n${m.content}`
          : m.content,
      })),
    ]
  }

  let assistantTextAccum = ''

  for (let iteration = 0; iteration < maxIterations; iteration++) {
    // ------------------------------------------------------------------
    // Stream LLM response
    // ------------------------------------------------------------------
    let completionResponse: CompletionResponse | null = null
    assistantTextAccum = ''
    const toolCallInputs = new Map<string, string>() // id → accumulated inputJson

    try {
      const streamIterable = await withRetry(
        () => Promise.resolve(provider.stream(buildMessages(), { tools: toolDefs })),
        maxRetries
      )

      for await (const event of streamIterable) {
        switch (event.type) {
          case 'text_delta':
            assistantTextAccum += event.text
            yield { type: 'text_delta', text: event.text }
            break

          case 'tool_call_start':
            toolCallInputs.set(event.id, '')
            yield { type: 'tool_call_start', toolName: event.name, toolCallId: event.id }
            break

          case 'tool_call_delta': {
            const existing = toolCallInputs.get(event.id) ?? ''
            toolCallInputs.set(event.id, existing + event.inputDelta)
            break
          }

          case 'tool_call_end': {
            toolCallInputs.set(event.id, event.inputJson)
            break
          }

          case 'done':
            completionResponse = event.response
            break

          case 'error':
            yield { type: 'error', message: event.message }
            return
        }
      }
    } catch (err) {
      yield {
        type: 'error',
        message: err instanceof Error ? err.message : String(err),
      }
      return
    }

    if (!completionResponse) {
      yield { type: 'error', message: 'Agent: LLM stream ended without a done event.' }
      return
    }

    // Append assistant turn to history
    if (assistantTextAccum) {
      ctx = appendMessage(ctx, { role: 'assistant', content: assistantTextAccum })
    }

    // ------------------------------------------------------------------
    // No tool calls → we are done
    // ------------------------------------------------------------------
    if (completionResponse.toolCalls.length === 0) {
      yield {
        type: 'done',
        summary: assistantTextAccum.trim() || 'Done.',
      }
      return
    }

    // ------------------------------------------------------------------
    // Execute tool calls
    // ------------------------------------------------------------------
    const toolResultParts: string[] = []

    for (const tc of completionResponse.toolCalls) {
      const tool = toolRegistry.get(tc.name)

      if (!tool) {
        const errMsg = `Unknown tool: ${tc.name}`
        toolResultParts.push(`[${tc.name}] ERROR: ${errMsg}`)
        continue
      }

      let input: unknown
      try {
        input = JSON.parse(tc.inputJson)
      } catch {
        const errMsg = `Failed to parse tool input JSON`
        toolResultParts.push(`[${tc.name}] ERROR: ${errMsg}`)
        continue
      }

      // Write tools: emit confirmation_required and wait for user
      if (tool.requiresConfirmation) {
        const preview = formatToolPreview(tc.name, input)

        let resolveConfirmation!: (approved: boolean) => void
        const confirmationPromise = new Promise<boolean>((resolve) => {
          resolveConfirmation = resolve
        })

        const action: PendingAction & { handle: ConfirmationHandle } = {
          id: tc.id,
          toolName: tc.name,
          preview,
          input,
          handle: { confirm: resolveConfirmation },
        }

        // Yield the confirmation event — caller must call action.handle.confirm()
        yield { type: 'confirmation_required', action }

        const approved = await confirmationPromise

        if (!approved) {
          toolResultParts.push(`[${tc.name}] CANCELLED by user.`)
          yield {
            type: 'tool_call_end',
            toolCallId: tc.id,
            result: { cancelled: true },
          }
          continue
        }
      }

      // Execute the tool
      let result: unknown
      try {
        result = await tool.execute(input, context)
      } catch (err) {
        result = { error: err instanceof Error ? err.message : String(err) }
      }

      toolResultParts.push(
        `[${tc.name}]\n${typeof result === 'string' ? result : JSON.stringify(result, null, 2)}`
      )

      yield { type: 'tool_call_end', toolCallId: tc.id, result }
    }

    // Append tool results to conversation history as a single user message
    const toolResultsMessage = toolResultParts.join('\n\n---\n\n')
    ctx = appendMessage(ctx, {
      role: 'tool',
      content: toolResultsMessage,
      toolName: 'batch',
    })
  }

  // Reached max iterations
  yield {
    type: 'done',
    summary: `Stopped after ${maxIterations} iterations.`,
  }
}

// ---------------------------------------------------------------------------
// Helpers
// ---------------------------------------------------------------------------

function formatToolPreview(toolName: string, input: unknown): string {
  try {
    const inputStr = JSON.stringify(input, null, 2)
    return `${toolName}\n${inputStr}`
  } catch {
    return toolName
  }
}
