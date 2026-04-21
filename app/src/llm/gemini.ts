/**
 * Google Gemini provider.
 * Ported from the Chrome extension's src/llm/gemini.ts and extended with:
 *  - streaming via the Gemini streamGenerateContent endpoint
 *  - tool / function calling support
 *  - LLMProvider interface compliance
 *
 * Environment variable: GEMINI_API_KEY
 * Default model: gemini-2.0-flash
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

const GEMINI_API_BASE = 'https://generativelanguage.googleapis.com/v1beta'
const DEFAULT_MODEL = 'gemini-2.0-flash'
const DEFAULT_MAX_TOKENS = 8192
const DEFAULT_TEMPERATURE = 0.3

// ---------------------------------------------------------------------------
// Gemini API types (subset)
// ---------------------------------------------------------------------------

interface GeminiPart {
  text?: string
  functionCall?: { name: string; args: Record<string, unknown> }
  functionResponse?: { name: string; response: Record<string, unknown> }
}

interface GeminiContent {
  role: 'user' | 'model'
  parts: GeminiPart[]
}

interface GeminiFunctionDeclaration {
  name: string
  description: string
  parameters: Record<string, unknown>
}

interface GeminiCandidate {
  content: GeminiContent
  finishReason?: string
}

interface GeminiResponse {
  candidates?: GeminiCandidate[]
  usageMetadata?: { promptTokenCount: number; candidatesTokenCount: number }
}

// ---------------------------------------------------------------------------
// Helpers
// ---------------------------------------------------------------------------

function getApiKey(): string {
  const key = process.env['GEMINI_API_KEY']?.trim()
  if (!key) throw new Error('GEMINI_API_KEY environment variable is not set.')
  return key
}

function mapMessages(messages: LLMMessage[]): {
  systemInstruction: { parts: GeminiPart[] } | undefined
  contents: GeminiContent[]
} {
  const systemParts: GeminiPart[] = []
  const contents: GeminiContent[] = []

  for (const msg of messages) {
    if (msg.role === 'system') {
      systemParts.push({ text: msg.content })
    } else {
      contents.push({
        role: msg.role === 'assistant' ? 'model' : 'user',
        parts: [{ text: msg.content }],
      })
    }
  }

  return {
    systemInstruction: systemParts.length > 0 ? { parts: systemParts } : undefined,
    contents,
  }
}

function mapTools(tools: ToolDefinition[]): unknown {
  const functionDeclarations: GeminiFunctionDeclaration[] = tools.map((t) => ({
    name: t.name,
    description: t.description,
    parameters: t.inputSchema as Record<string, unknown>,
  }))
  return [{ functionDeclarations }]
}

function buildRequestBody(
  messages: LLMMessage[],
  opts: CompletionOptions
): Record<string, unknown> {
  const { systemInstruction, contents } = mapMessages(messages)

  const body: Record<string, unknown> = {
    contents,
    generationConfig: {
      temperature: opts.temperature ?? DEFAULT_TEMPERATURE,
      maxOutputTokens: opts.maxTokens ?? DEFAULT_MAX_TOKENS,
    },
  }

  if (systemInstruction) body.systemInstruction = systemInstruction

  if (opts.tools && opts.tools.length > 0) {
    body.tools = mapTools(opts.tools)
    if (opts.toolChoice) {
      const mode =
        opts.toolChoice === 'any' ? 'ANY' : opts.toolChoice === 'auto' ? 'AUTO' : 'ANY'
      body.toolConfig = { functionCallingConfig: { mode } }
    }
  }

  return body
}

function parseCandidate(candidate: GeminiCandidate): {
  text: string
  toolCalls: ToolCall[]
  stopReason: string
} {
  let text = ''
  const toolCalls: ToolCall[] = []

  for (const part of candidate.content.parts ?? []) {
    if (part.text) {
      text += part.text
    }
    if (part.functionCall) {
      toolCalls.push({
        id: `gemini-${Date.now()}-${Math.random().toString(36).slice(2)}`,
        name: part.functionCall.name,
        inputJson: JSON.stringify(part.functionCall.args ?? {}),
      })
    }
  }

  return {
    text: text.trim(),
    toolCalls,
    stopReason: candidate.finishReason ?? 'STOP',
  }
}

function checkStatus(status: number, body: string): void {
  if (status === 429 || status >= 500) {
    throw new TransientLLMError(`Gemini HTTP ${status}`, status)
  }
  if (!String(status).startsWith('2')) {
    throw new Error(`Gemini API error ${status}: ${body.slice(0, 500)}`)
  }
}

// ---------------------------------------------------------------------------
// GeminiProvider
// ---------------------------------------------------------------------------

export class GeminiProvider implements LLMProvider {
  readonly name = 'gemini'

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
    const encodedModel = encodeURIComponent(this.model)
    const encodedKey = encodeURIComponent(this.apiKey)
    const url = `${GEMINI_API_BASE}/models/${encodedModel}:generateContent?key=${encodedKey}`

    const body = buildRequestBody(messages, opts)

    const res = await fetch(url, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify(body),
    })

    const raw = await res.text()
    checkStatus(res.status, raw)

    const data = JSON.parse(raw) as GeminiResponse

    const candidate = data.candidates?.[0]
    if (!candidate) {
      return { text: '', toolCalls: [], stopReason: 'no_candidates' }
    }

    const { text, toolCalls, stopReason } = parseCandidate(candidate)

    return {
      text,
      toolCalls,
      stopReason,
      usage: data.usageMetadata
        ? {
            inputTokens: data.usageMetadata.promptTokenCount,
            outputTokens: data.usageMetadata.candidatesTokenCount,
          }
        : undefined,
    }
  }

  // -------------------------------------------------------------------------
  // Streaming
  // -------------------------------------------------------------------------

  async *stream(
    messages: LLMMessage[],
    opts: CompletionOptions = {}
  ): AsyncIterable<StreamEvent> {
    const encodedModel = encodeURIComponent(this.model)
    const encodedKey = encodeURIComponent(this.apiKey)
    const url = `${GEMINI_API_BASE}/models/${encodedModel}:streamGenerateContent?alt=sse&key=${encodedKey}`

    const body = buildRequestBody(messages, opts)

    const res = await fetch(url, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify(body),
    })

    if (!res.ok) {
      const raw = await res.text()
      checkStatus(res.status, raw)
    }

    if (!res.body) throw new Error('Gemini stream: no response body')

    let fullText = ''
    const allToolCalls: ToolCall[] = []
    let stopReason = 'STOP'
    let inputTokens = 0
    let outputTokens = 0

    const reader = res.body.getReader()
    const decoder = new TextDecoder()
    let buffer = ''

    // Gemini SSE streams JSON objects prefixed with "data: "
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
          if (!dataStr || dataStr === '[DONE]') continue

          let chunk: GeminiResponse
          try {
            chunk = JSON.parse(dataStr) as GeminiResponse
          } catch {
            continue
          }

          const candidate = chunk.candidates?.[0]
          if (!candidate) continue

          const { text, toolCalls } = parseCandidate(candidate)
          stopReason = candidate.finishReason ?? stopReason

          if (text) {
            fullText += text
            yield { type: 'text_delta', text }
          }

          for (const tc of toolCalls) {
            allToolCalls.push(tc)
            yield { type: 'tool_call_start', id: tc.id, name: tc.name }
            yield { type: 'tool_call_delta', id: tc.id, inputDelta: tc.inputJson }
            yield { type: 'tool_call_end', id: tc.id, inputJson: tc.inputJson }
          }

          if (chunk.usageMetadata) {
            inputTokens = chunk.usageMetadata.promptTokenCount
            outputTokens = chunk.usageMetadata.candidatesTokenCount
          }
        }
      }
    } finally {
      reader.releaseLock()
    }

    const response: CompletionResponse = {
      text: fullText,
      toolCalls: allToolCalls,
      stopReason,
      usage: { inputTokens, outputTokens },
    }

    yield { type: 'done', response }
  }
}

// ---------------------------------------------------------------------------
// Default singleton
// ---------------------------------------------------------------------------

let _defaultProvider: GeminiProvider | null = null

export function getDefaultGeminiProvider(): GeminiProvider {
  if (!_defaultProvider) {
    _defaultProvider = new GeminiProvider()
  }
  return _defaultProvider
}

// ---------------------------------------------------------------------------
// Legacy compatibility shim (matches chrome extension signature)
// ---------------------------------------------------------------------------

type LegacyMsg = { role: 'user' | 'assistant'; content: string }

/**
 * Drop-in replacement for the chrome extension's `geminiComplete`.
 * Accepts the old `ExtensionSettings`-like object to ease migration.
 */
export async function geminiComplete(
  settings: { llmApiKey: string; llmModel?: string },
  system: string,
  messages: LegacyMsg[]
): Promise<string> {
  const provider = new GeminiProvider({
    apiKey: settings.llmApiKey,
    model: settings.llmModel ?? DEFAULT_MODEL,
  })

  const llmMessages: LLMMessage[] = [
    { role: 'system', content: system },
    ...messages.map((m) => ({ role: m.role, content: m.content } as LLMMessage)),
  ]

  const response = await provider.complete(llmMessages)
  return response.text
}
