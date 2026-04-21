/**
 * Anthropic Claude provider.
 * Uses the Messages API with streaming via server-sent events.
 *
 * Environment variable: ANTHROPIC_API_KEY
 * Default model: claude-3-5-sonnet-20241022
 */

import type {
  LLMMessage,
  LLMProvider,
  CompletionOptions,
  CompletionResponse,
  StreamEvent,
  ToolCall,
  ToolDefinition,
} from './types'
import { TransientLLMError } from './types'

// ---------------------------------------------------------------------------
// Constants
// ---------------------------------------------------------------------------

const ANTHROPIC_API_BASE = 'https://api.anthropic.com/v1'
const DEFAULT_MODEL = 'claude-3-5-sonnet-20241022'
const DEFAULT_MAX_TOKENS = 8192
const DEFAULT_TEMPERATURE = 0.3
const API_VERSION = '2023-06-01'

// ---------------------------------------------------------------------------
// Request / response shapes (subset of the Anthropic API)
// ---------------------------------------------------------------------------

interface AnthropicContentBlockText {
  type: 'text'
  text: string
}

interface AnthropicContentBlockToolUse {
  type: 'tool_use'
  id: string
  name: string
  input: Record<string, unknown>
}

type AnthropicContentBlock = AnthropicContentBlockText | AnthropicContentBlockToolUse

interface AnthropicMessage {
  id: string
  type: 'message'
  role: 'assistant'
  content: AnthropicContentBlock[]
  model: string
  stop_reason: string | null
  usage: { input_tokens: number; output_tokens: number }
}

// SSE event data shapes
interface AnthropicStreamEventContentBlockDelta {
  type: 'content_block_delta'
  index: number
  delta:
    | { type: 'text_delta'; text: string }
    | { type: 'input_json_delta'; partial_json: string }
}

interface AnthropicStreamEventContentBlockStart {
  type: 'content_block_start'
  index: number
  content_block:
    | { type: 'text'; text: string }
    | { type: 'tool_use'; id: string; name: string; input: Record<string, unknown> }
}

interface AnthropicStreamEventContentBlockStop {
  type: 'content_block_stop'
  index: number
}

interface AnthropicStreamEventMessageDelta {
  type: 'message_delta'
  delta: { stop_reason: string; stop_sequence: string | null }
  usage: { output_tokens: number }
}

interface AnthropicStreamEventMessageStart {
  type: 'message_start'
  message: {
    id: string
    model: string
    role: string
    usage: { input_tokens: number; output_tokens: number }
  }
}

interface AnthropicStreamEventMessageStop {
  type: 'message_stop'
}

type AnthropicSSEData =
  | AnthropicStreamEventMessageStart
  | AnthropicStreamEventContentBlockStart
  | AnthropicStreamEventContentBlockDelta
  | AnthropicStreamEventContentBlockStop
  | AnthropicStreamEventMessageDelta
  | AnthropicStreamEventMessageStop
  | { type: 'ping' }
  | { type: 'error'; error: { type: string; message: string } }

// ---------------------------------------------------------------------------
// Helpers
// ---------------------------------------------------------------------------

function mapTools(tools: ToolDefinition[]): unknown[] {
  return tools.map((t) => ({
    name: t.name,
    description: t.description,
    input_schema: t.inputSchema,
  }))
}

function buildRequestBody(
  messages: LLMMessage[],
  model: string,
  opts: CompletionOptions
): Record<string, unknown> {
  // Anthropic requires system as a top-level field, not in the messages array
  const systemMessages = messages.filter((m) => m.role === 'system')
  const chatMessages = messages.filter((m) => m.role !== 'system')

  const system = systemMessages.map((m) => m.content).join('\n\n')

  const body: Record<string, unknown> = {
    model,
    max_tokens: opts.maxTokens ?? DEFAULT_MAX_TOKENS,
    temperature: opts.temperature ?? DEFAULT_TEMPERATURE,
    messages: chatMessages.map((m) => ({ role: m.role, content: m.content })),
  }

  if (system) body.system = system

  if (opts.tools && opts.tools.length > 0) {
    body.tools = mapTools(opts.tools)
    if (opts.toolChoice) {
      if (opts.toolChoice === 'any') {
        body.tool_choice = { type: 'any' }
      } else if (opts.toolChoice === 'auto') {
        body.tool_choice = { type: 'auto' }
      } else {
        body.tool_choice = { type: 'tool', name: opts.toolChoice }
      }
    }
  }

  return body
}

function getApiKey(): string {
  const key = process.env['ANTHROPIC_API_KEY']?.trim()
  if (!key) throw new Error('ANTHROPIC_API_KEY environment variable is not set.')
  return key
}

function checkStatus(status: number, body: string): void {
  if (status === 429 || status >= 500) {
    throw new TransientLLMError(`Anthropic HTTP ${status}`, status)
  }
  if (!String(status).startsWith('2')) {
    throw new Error(`Anthropic API error ${status}: ${body.slice(0, 500)}`)
  }
}

// ---------------------------------------------------------------------------
// AnthropicProvider
// ---------------------------------------------------------------------------

export class AnthropicProvider implements LLMProvider {
  readonly name = 'anthropic'

  private readonly model: string
  private readonly apiKey: string

  constructor(opts: { model?: string; apiKey?: string } = {}) {
    this.model = opts.model ?? DEFAULT_MODEL
    this.apiKey = opts.apiKey ?? getApiKey()
  }

  // -------------------------------------------------------------------------
  // Non-streaming
  // -------------------------------------------------------------------------

  async complete(
    messages: LLMMessage[],
    opts: CompletionOptions = {}
  ): Promise<CompletionResponse> {
    const body = buildRequestBody(messages, this.model, opts)

    const res = await fetch(`${ANTHROPIC_API_BASE}/messages`, {
      method: 'POST',
      headers: {
        'Content-Type': 'application/json',
        'x-api-key': this.apiKey,
        'anthropic-version': API_VERSION,
      },
      body: JSON.stringify(body),
    })

    const raw = await res.text()
    checkStatus(res.status, raw)

    const msg = JSON.parse(raw) as AnthropicMessage
    return parseAnthropicMessage(msg)
  }

  // -------------------------------------------------------------------------
  // Streaming
  // -------------------------------------------------------------------------

  async *stream(
    messages: LLMMessage[],
    opts: CompletionOptions = {}
  ): AsyncIterable<StreamEvent> {
    const body = { ...buildRequestBody(messages, this.model, opts), stream: true }

    const res = await fetch(`${ANTHROPIC_API_BASE}/messages`, {
      method: 'POST',
      headers: {
        'Content-Type': 'application/json',
        'x-api-key': this.apiKey,
        'anthropic-version': API_VERSION,
      },
      body: JSON.stringify(body),
    })

    if (!res.ok) {
      const raw = await res.text()
      checkStatus(res.status, raw)
    }

    if (!res.body) throw new Error('Anthropic stream: no response body')

    // Accumulation state
    let fullText = ''
    const toolCallBuffers: Map<number, { id: string; name: string; inputJson: string }> =
      new Map()
    let inputTokens = 0
    let outputTokens = 0
    let stopReason = 'end_turn'

    const reader = res.body.getReader()
    const decoder = new TextDecoder()
    let buffer = ''

    try {
      while (true) {
        const { done, value } = await reader.read()
        if (done) break

        buffer += decoder.decode(value, { stream: true })
        const lines = buffer.split('\n')
        buffer = lines.pop() ?? ''

        for (const line of lines) {
          if (!line.startsWith('data: ')) continue
          const dataStr = line.slice(6).trim()
          if (dataStr === '[DONE]') break

          let event: AnthropicSSEData
          try {
            event = JSON.parse(dataStr) as AnthropicSSEData
          } catch {
            continue
          }

          const yieldedEvents = yield* handleSSEEvent(
            event,
            toolCallBuffers,
            fullText
          )
          for (const ev of yieldedEvents) {
            if (ev.type === 'text_delta') fullText += ev.text
            yield ev
          }

          // Track usage
          if (event.type === 'message_start') {
            inputTokens = event.message.usage.input_tokens
            outputTokens = event.message.usage.output_tokens
          }
          if (event.type === 'message_delta') {
            outputTokens = event.usage.output_tokens
            stopReason = event.delta.stop_reason
          }
        }
      }
    } finally {
      reader.releaseLock()
    }

    // Build final tool calls list
    const toolCalls: ToolCall[] = []
    for (const tc of toolCallBuffers.values()) {
      toolCalls.push({ id: tc.id, name: tc.name, inputJson: tc.inputJson })
    }

    const response: CompletionResponse = {
      text: fullText,
      toolCalls,
      stopReason,
      usage: { inputTokens, outputTokens },
    }

    yield { type: 'done', response }
  }
}

// ---------------------------------------------------------------------------
// SSE event handler (generator)
// ---------------------------------------------------------------------------

function* handleSSEEvent(
  event: AnthropicSSEData,
  toolCallBuffers: Map<number, { id: string; name: string; inputJson: string }>,
  _fullText: string
): Generator<StreamEvent> {
  switch (event.type) {
    case 'content_block_start': {
      if (event.content_block.type === 'tool_use') {
        toolCallBuffers.set(event.index, {
          id: event.content_block.id,
          name: event.content_block.name,
          inputJson: '',
        })
        yield {
          type: 'tool_call_start',
          id: event.content_block.id,
          name: event.content_block.name,
        }
      }
      break
    }

    case 'content_block_delta': {
      if (event.delta.type === 'text_delta') {
        yield { type: 'text_delta', text: event.delta.text }
      } else if (event.delta.type === 'input_json_delta') {
        const buf = toolCallBuffers.get(event.index)
        if (buf) {
          buf.inputJson += event.delta.partial_json
          yield {
            type: 'tool_call_delta',
            id: buf.id,
            inputDelta: event.delta.partial_json,
          }
        }
      }
      break
    }

    case 'content_block_stop': {
      const buf = toolCallBuffers.get(event.index)
      if (buf) {
        yield { type: 'tool_call_end', id: buf.id, inputJson: buf.inputJson }
      }
      break
    }

    case 'error': {
      yield { type: 'error', message: event.error.message }
      break
    }
  }
}

// ---------------------------------------------------------------------------
// Parse non-streaming Anthropic message
// ---------------------------------------------------------------------------

function parseAnthropicMessage(msg: AnthropicMessage): CompletionResponse {
  let text = ''
  const toolCalls: ToolCall[] = []

  for (const block of msg.content) {
    if (block.type === 'text') {
      text += block.text
    } else if (block.type === 'tool_use') {
      toolCalls.push({
        id: block.id,
        name: block.name,
        inputJson: JSON.stringify(block.input),
      })
    }
  }

  return {
    text: text.trim(),
    toolCalls,
    stopReason: msg.stop_reason ?? 'end_turn',
    usage: {
      inputTokens: msg.usage.input_tokens,
      outputTokens: msg.usage.output_tokens,
    },
  }
}

// ---------------------------------------------------------------------------
// Default singleton
// ---------------------------------------------------------------------------

let _defaultProvider: AnthropicProvider | null = null

export function getDefaultAnthropicProvider(): AnthropicProvider {
  if (!_defaultProvider) {
    _defaultProvider = new AnthropicProvider()
  }
  return _defaultProvider
}
