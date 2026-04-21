/**
 * Shared LLM provider interface with streaming support.
 * All providers must implement this contract.
 */

// ---------------------------------------------------------------------------
// Message types
// ---------------------------------------------------------------------------

export interface LLMMessage {
  role: 'system' | 'user' | 'assistant'
  content: string
}

// ---------------------------------------------------------------------------
// Tool / function calling
// ---------------------------------------------------------------------------

export interface ToolDefinition {
  name: string
  description: string
  /** JSON Schema for the tool's input parameters */
  inputSchema: Record<string, unknown>
}

export interface ToolCall {
  id: string
  name: string
  /** Raw JSON string of the input arguments */
  inputJson: string
}

// ---------------------------------------------------------------------------
// Completion options
// ---------------------------------------------------------------------------

export interface CompletionOptions {
  /** Defaults to 0.3 */
  temperature?: number
  /** Defaults to 8192 */
  maxTokens?: number
  /** Tool definitions to expose in this completion */
  tools?: ToolDefinition[]
  /**
   * If set to "any" the model must call a tool.
   * If set to a specific tool name the model must call that tool.
   */
  toolChoice?: 'auto' | 'any' | string
}

// ---------------------------------------------------------------------------
// Non-streaming response
// ---------------------------------------------------------------------------

export interface CompletionResponse {
  /** Full text content of the response (may be empty when only tool calls are returned) */
  text: string
  /** Tool calls requested by the model (empty array when none) */
  toolCalls: ToolCall[]
  /** Why the model stopped generating */
  stopReason: 'end_turn' | 'tool_use' | 'max_tokens' | 'stop_sequence' | string
  /** Token usage, when available */
  usage?: {
    inputTokens: number
    outputTokens: number
  }
}

// ---------------------------------------------------------------------------
// Streaming delta events
// ---------------------------------------------------------------------------

export type StreamEvent =
  | { type: 'text_delta'; text: string }
  | { type: 'tool_call_start'; id: string; name: string }
  | { type: 'tool_call_delta'; id: string; inputDelta: string }
  | { type: 'tool_call_end'; id: string; inputJson: string }
  | { type: 'done'; response: CompletionResponse }
  | { type: 'error'; message: string }

// ---------------------------------------------------------------------------
// Provider interface
// ---------------------------------------------------------------------------

export interface LLMProvider {
  /**
   * Identifier used in settings / logs (e.g. "anthropic", "gemini").
   */
  readonly name: string

  /**
   * One-shot completion — awaits the full response before returning.
   */
  complete(
    messages: LLMMessage[],
    opts?: CompletionOptions
  ): Promise<CompletionResponse>

  /**
   * Streaming completion — yields `StreamEvent` objects.
   * Implementations must yield a `done` event as the final event.
   */
  stream(
    messages: LLMMessage[],
    opts?: CompletionOptions
  ): AsyncIterable<StreamEvent>
}

// ---------------------------------------------------------------------------
// Transient error helper (used by retry logic in the agent loop)
// ---------------------------------------------------------------------------

export class TransientLLMError extends Error {
  constructor(
    message: string,
    public readonly statusCode?: number
  ) {
    super(message)
    this.name = 'TransientLLMError'
  }
}

export function isTransientError(err: unknown): boolean {
  if (err instanceof TransientLLMError) return true
  if (err instanceof Error) {
    // 429 rate-limit, 500/502/503 server errors
    const match = /\b(429|500|502|503)\b/.exec(err.message)
    if (match) return true
    if (/rate.?limit|overloaded|temporarily unavailable/i.test(err.message)) return true
  }
  return false
}
