/**
 * OpenAI-compatible provider.
 * Supports any API endpoint that follows the OpenAI Chat Completions format.
 *
 * Settings used:
 *   llmApiKey     - API key (Bearer token)
 *   llmModel      - model name (e.g. "gpt-4o", "mistral-medium")
 *   openaiBaseUrl - base URL (defaults to https://api.openai.com/v1)
 */

import type { AppSettings } from '../shared/types'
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

const DEFAULT_BASE_URL = 'https://api.openai.com/v1'
const DEFAULT_MODEL = 'gpt-4o'
const DEFAULT_MAX_TOKENS = 8192
const DEFAULT_TEMPERATURE = 0.3

// ---------------------------------------------------------------------------
// OpenAI API types (subset)
// ---------------------------------------------------------------------------

interface OpenAIMessage {
  role: 'system' | 'user' | 'assistant' | 'tool'
  content: string | null
  tool_calls?: OpenAIToolCall[]
  tool_call_id?: string
}

interface OpenAIToolCall {
  id: string
  type: 'function'
  function: {
    name: string
    arguments: string
  }
}

interface OpenAIFunction {
  name: string
  description: string
  parameters: Record<string, unknown>
}

interface OpenAITool {
  type: 'function'
  function: OpenAIFunction
}

interface OpenAIChoice {
  index: number
  message: {
    role: 'assistant'
    content: string | null
    tool_calls?: OpenAIToolCall[]
  }
  finish_reason: string
}

interface OpenAIResponse {
  id: string
  object: string
  choices: OpenAIChoice[]
  usage: {
    prompt_tokens: number
    completion_tokens: number
    total_tokens: number
  }
}

interface OpenAIStreamChunk {
  id: string
  object: string
  choices: Array<{
    index: number
    delta: {
      role?: string
      content?: string | null
      tool_calls?: Array<{
        index: number
        id?: string
        type?: 'function'
        function?: { name?: string; arguments?: string }
      }>
    }
    finish_reason: string | null
  }>
}

// ---------------------------------------------------------------------------
// Helpers
// ---------------------------------------------------------------------------

function mapTools(tools: ToolDefinition[]): OpenAITool[] {
  return tools.map((t) => ({
    type: 'function' as const,
    function: {
      name: t.name,
      description: t.description,
      parameters: t.inputSchema,
    },
  }))
}

function checkStatus(status: number, body: string): void {
  if (status === 429 || status >= 500) {
    throw new TransientLLMError(`OpenAI-compat HTTP ${status}`, status)
  }
  if (!String(status).startsWith('2')) {
    throw new Error(`OpenAI-compat API error ${status}: ${body.slice(0, 500)}`)
  }
}

// ---------------------------------------------------------------------------
// OpenAICompatProvider
// ---------------------------------------------------------------------------

export class OpenAICompatProvider implements LLMProvider {
  readonly name = 'openai_compatible'

  private readonly model: string
  private readonly apiKey: string
  private readonly baseUrl: string

  constructor(opts: { model?: string; apiKey?: string; baseUrl?: string } = {}) {
    this.model = opts.model ?? DEFAULT_MODEL
    this.apiKey = opts.apiKey ?? ''
    this.baseUrl = (opts.baseUrl ?? DEFAULT_BASE_URL).replace(/\/$/, '')
  }

  // -------------------------------------------------------------------------
  // Non-streaming
  // -------------------------------------------------------------------------

  async complete(
    messages: LLMMessage[],
    opts: CompletionOptions = {}
  ): Promise<CompletionResponse> {
    const body: Record<string, unknown> = {
      model: this.model,
      max_tokens: opts.maxTokens ?? DEFAULT_MAX_TOKENS,
      temperature: opts.temperature ?? DEFAULT_TEMPERATURE,
      messages: messages.map((m) => ({ role: m.role, content: m.content })) as OpenAIMessage[],
    }

    if (opts.tools && opts.tools.length > 0) {
      body.tools = mapTools(opts.tools)
      if (opts.toolChoice) {
        if (opts.toolChoice === 'any') {
          body.tool_choice = 'required'
        } else if (opts.toolChoice === 'auto') {
          body.tool_choice = 'auto'
        } else {
          body.tool_choice = { type: 'function', function: { name: opts.toolChoice } }
        }
      }
    }

    const res = await fetch(`${this.baseUrl}/chat/completions`, {
      method: 'POST',
      headers: {
        'Content-Type': 'application/json',
        Authorization: `Bearer ${this.apiKey}`,
      },
      body: JSON.stringify(body),
    })

    const raw = await res.text()
    checkStatus(res.status, raw)

    const data = JSON.parse(raw) as OpenAIResponse
    return parseOpenAIResponse(data)
  }

  // -------------------------------------------------------------------------
  // Streaming
  // -------------------------------------------------------------------------

  async *stream(
    messages: LLMMessage[],
    opts: CompletionOptions = {}
  ): AsyncIterable<StreamEvent> {
    const body: Record<string, unknown> = {
      model: this.model,
      max_tokens: opts.maxTokens ?? DEFAULT_MAX_TOKENS,
      temperature: opts.temperature ?? DEFAULT_TEMPERATURE,
      messages: messages.map((m) => ({ role: m.role, content: m.content })) as OpenAIMessage[],
      stream: true,
    }

    if (opts.tools && opts.tools.length > 0) {
      body.tools = mapTools(opts.tools)
    }

    const res = await fetch(`${this.baseUrl}/chat/completions`, {
      method: 'POST',
      headers: {
        'Content-Type': 'application/json',
        Authorization: `Bearer ${this.apiKey}`,
      },
      body: JSON.stringify(body),
    })

    if (!res.ok) {
      const raw = await res.text()
      checkStatus(res.status, raw)
    }

    if (!res.body) throw new Error('OpenAI-compat stream: no response body')

    let fullText = ''
    const toolCallBuffers = new Map<number, { id: string; name: string; inputJson: string }>()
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

          let chunk: OpenAIStreamChunk
          try {
            chunk = JSON.parse(dataStr) as OpenAIStreamChunk
          } catch {
            continue
          }

          const choice = chunk.choices[0]
          if (!choice) continue

          if (choice.finish_reason) {
            stopReason =
              choice.finish_reason === 'tool_calls' ? 'tool_use' : choice.finish_reason
          }

          const delta = choice.delta

          if (delta.content) {
            fullText += delta.content
            yield { type: 'text_delta', text: delta.content }
          }

          if (delta.tool_calls) {
            for (const tc of delta.tool_calls) {
              const idx = tc.index
              if (tc.id && tc.function?.name) {
                toolCallBuffers.set(idx, { id: tc.id, name: tc.function.name, inputJson: '' })
                yield { type: 'tool_call_start', id: tc.id, name: tc.function.name }
              }
              if (tc.function?.arguments) {
                const buf = toolCallBuffers.get(idx)
                if (buf) {
                  buf.inputJson += tc.function.arguments
                  yield { type: 'tool_call_delta', id: buf.id, inputDelta: tc.function.arguments }
                }
              }
            }
          }
        }
      }
    } finally {
      reader.releaseLock()
    }

    // Finalize tool calls
    const toolCalls: ToolCall[] = []
    for (const tc of toolCallBuffers.values()) {
      yield { type: 'tool_call_end', id: tc.id, inputJson: tc.inputJson }
      toolCalls.push({ id: tc.id, name: tc.name, inputJson: tc.inputJson })
    }

    const response: CompletionResponse = {
      text: fullText,
      toolCalls,
      stopReason,
    }

    yield { type: 'done', response }
  }
}

// ---------------------------------------------------------------------------
// Parse non-streaming response
// ---------------------------------------------------------------------------

function parseOpenAIResponse(data: OpenAIResponse): CompletionResponse {
  const choice = data.choices[0]
  const text = choice?.message.content ?? ''
  const toolCalls: ToolCall[] = (choice?.message.tool_calls ?? []).map((tc) => ({
    id: tc.id,
    name: tc.function.name,
    inputJson: tc.function.arguments,
  }))

  return {
    text: text.trim(),
    toolCalls,
    stopReason: choice?.finish_reason === 'tool_calls' ? 'tool_use' : (choice?.finish_reason ?? 'end_turn'),
    usage: {
      inputTokens: data.usage.prompt_tokens,
      outputTokens: data.usage.completion_tokens,
    },
  }
}

// ---------------------------------------------------------------------------
// Legacy helper (used by classifier.ts)
// ---------------------------------------------------------------------------

type LegacyMsg = { role: 'user' | 'assistant'; content: string }

/**
 * Drop-in for openai-compatible completions, matching the geminiComplete signature.
 */
export async function openAiCompatibleComplete(
  settings: AppSettings,
  system: string,
  messages: LegacyMsg[]
): Promise<string> {
  const provider = new OpenAICompatProvider({
    apiKey: settings.llmApiKey,
    model: settings.llmModel ?? DEFAULT_MODEL,
    baseUrl: settings.openaiBaseUrl ?? DEFAULT_BASE_URL,
  })

  const llmMessages: LLMMessage[] = [
    { role: 'system', content: system },
    ...messages.map((m) => ({ role: m.role, content: m.content } as LLMMessage)),
  ]

  const response = await provider.complete(llmMessages)
  return response.text
}

// ---------------------------------------------------------------------------
// Default singleton
// ---------------------------------------------------------------------------

let _defaultProvider: OpenAICompatProvider | null = null

export function getDefaultOpenAICompatProvider(): OpenAICompatProvider {
  if (!_defaultProvider) {
    _defaultProvider = new OpenAICompatProvider()
  }
  return _defaultProvider
}
