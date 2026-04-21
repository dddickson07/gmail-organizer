/**
 * Unit tests for the priority classifier.
 *
 * The LLM provider is mocked so tests run without API calls.
 *
 * Tests:
 *   - classifyThread returns correct Classification from a valid LLM response
 *   - handles JSON wrapped in markdown fences
 *   - returns fallback classification on invalid JSON
 *   - returns fallback classification on schema mismatch
 *   - learnFromOverride saves a sender-scoped memory
 *   - learnFromOverride is a no-op when priority did not change
 *   - memories are injected into the system prompt (via spy)
 */

import { describe, it, expect, vi, beforeEach } from 'vitest'
import type { LLMProvider, LLMMessage, CompletionOptions, CompletionResponse, StreamEvent } from '../../llm/types'
import { ThreadClassifier, type Thread, type Classification } from '../classifier'
import { MemoryManager, InMemoryStore } from '../memory'

// ---------------------------------------------------------------------------
// Mock LLM provider
// ---------------------------------------------------------------------------

function makeMockProvider(responseText: string): LLMProvider {
  return {
    name: 'mock',
    async complete(_messages: LLMMessage[], _opts?: CompletionOptions): Promise<CompletionResponse> {
      return {
        text: responseText,
        toolCalls: [],
        stopReason: 'end_turn',
      }
    },
    async *stream(): AsyncIterable<StreamEvent> {
      yield { type: 'done', response: { text: responseText, toolCalls: [], stopReason: 'end_turn' } }
    },
  }
}

// ---------------------------------------------------------------------------
// Sample data
// ---------------------------------------------------------------------------

const sampleThread: Thread = {
  id: 'thread_001',
  subject: 'Quick sync tomorrow?',
  from: 'manager@company.com',
  to: 'user@company.com',
  date: '2026-04-15T10:00:00Z',
  snippet: 'Are you free tomorrow at 2pm for a 30-min sync?',
  plaintext: 'Are you free tomorrow at 2pm for a 30-min sync?',
}

const validClassificationJson: Classification = {
  priority: 'high',
  confidence: 0.95,
  reasoning: 'Meeting request from manager requiring a reply.',
  detectedIntent: 'meeting_request',
  proposedTimes: ['2026-04-16T14:00:00'],
  attendees: ['manager@company.com'],
}

// ---------------------------------------------------------------------------
// Tests
// ---------------------------------------------------------------------------

describe('ThreadClassifier', () => {
  let memMgr: MemoryManager

  beforeEach(() => {
    memMgr = new MemoryManager(new InMemoryStore())
  })

  it('returns correct Classification for a valid LLM JSON response', async () => {
    const provider = makeMockProvider(JSON.stringify(validClassificationJson))
    const classifier = new ThreadClassifier(provider, memMgr)

    const result = await classifier.classifyThread(sampleThread, [])

    expect(result.priority).toBe('high')
    expect(result.confidence).toBe(0.95)
    expect(result.detectedIntent).toBe('meeting_request')
    expect(result.proposedTimes).toEqual(['2026-04-16T14:00:00'])
    expect(result.attendees).toEqual(['manager@company.com'])
  })

  it('handles JSON wrapped in markdown code fences', async () => {
    const fenced = '```json\n' + JSON.stringify(validClassificationJson) + '\n```'
    const provider = makeMockProvider(fenced)
    const classifier = new ThreadClassifier(provider, memMgr)

    const result = await classifier.classifyThread(sampleThread, [])
    expect(result.priority).toBe('high')
    expect(result.confidence).toBe(0.95)
  })

  it('returns fallback classification when LLM returns invalid JSON', async () => {
    const provider = makeMockProvider('This is not JSON at all.')
    const classifier = new ThreadClassifier(provider, memMgr)

    const result = await classifier.classifyThread(sampleThread, [])
    expect(result.priority).toBe('medium')
    expect(result.confidence).toBe(0)
    expect(result.detectedIntent).toBe('other')
    expect(result.reasoning).toContain('Failed to parse')
  })

  it('returns fallback when LLM JSON is missing required fields', async () => {
    const partial = { priority: 'high', confidence: 0.8 } // missing reasoning, detectedIntent
    const provider = makeMockProvider(JSON.stringify(partial))
    const classifier = new ThreadClassifier(provider, memMgr)

    const result = await classifier.classifyThread(sampleThread, [])
    expect(result.priority).toBe('medium')
    expect(result.confidence).toBe(0)
    expect(result.detectedIntent).toBe('other')
  })

  it('clamps confidence to [0, 1]', async () => {
    const bad = { ...validClassificationJson, confidence: 1.5 }
    const provider = makeMockProvider(JSON.stringify(bad))
    const classifier = new ThreadClassifier(provider, memMgr)

    const result = await classifier.classifyThread(sampleThread, [])
    expect(result.confidence).toBe(1)
  })

  it('omits proposedTimes and attendees when arrays are empty', async () => {
    const noArrays: Classification = {
      ...validClassificationJson,
      proposedTimes: [],
      attendees: [],
    }
    const provider = makeMockProvider(JSON.stringify(noArrays))
    const classifier = new ThreadClassifier(provider, memMgr)

    const result = await classifier.classifyThread(sampleThread, [])
    expect(result.proposedTimes).toBeUndefined()
    expect(result.attendees).toBeUndefined()
  })

  it('classifies newsletter as skip', async () => {
    const skipClassification: Classification = {
      priority: 'skip',
      confidence: 0.9,
      reasoning: 'Mass newsletter from no-reply address.',
      detectedIntent: 'newsletter',
    }
    const provider = makeMockProvider(JSON.stringify(skipClassification))
    const classifier = new ThreadClassifier(provider, memMgr)

    const newsletterThread: Thread = {
      ...sampleThread,
      from: 'noreply@newsletter.com',
      subject: 'Q1 Product Updates Newsletter',
    }

    const result = await classifier.classifyThread(newsletterThread, [])
    expect(result.priority).toBe('skip')
    expect(result.detectedIntent).toBe('newsletter')
  })

  // -------------------------------------------------------------------------
  // Learning from overrides
  // -------------------------------------------------------------------------

  it('learnFromOverride saves a sender-scoped memory', async () => {
    const provider = makeMockProvider(JSON.stringify(validClassificationJson))
    const classifier = new ThreadClassifier(provider, memMgr)

    await classifier.learnFromOverride(
      'thread_001',
      'low',
      'high',
      'boss@company.com'
    )

    const memories = await memMgr.listAllMemories()
    expect(memories).toHaveLength(1)

    const mem = memories[0]!
    expect(mem.scope).toBe('sender')
    expect(mem.key).toBe('boss@company.com')
    expect(mem.content).toContain('high priority')
    expect(mem.content).toContain('low')
  })

  it('learnFromOverride is a no-op when priority did not change', async () => {
    const provider = makeMockProvider(JSON.stringify(validClassificationJson))
    const classifier = new ThreadClassifier(provider, memMgr)

    await classifier.learnFromOverride('thread_001', 'high', 'high', 'same@company.com')

    const memories = await memMgr.listAllMemories()
    expect(memories).toHaveLength(0)
  })

  // -------------------------------------------------------------------------
  // Memory injection
  // -------------------------------------------------------------------------

  it('passes provided memories directly to classifyThread without re-fetching', async () => {
    const completeSpy = vi.fn().mockResolvedValue({
      text: JSON.stringify(validClassificationJson),
      toolCalls: [],
      stopReason: 'end_turn',
    } satisfies CompletionResponse)

    const provider: LLMProvider = {
      name: 'spy',
      complete: completeSpy,
      async *stream() { yield { type: 'done', response: { text: '', toolCalls: [], stopReason: 'end_turn' } } },
    }

    const classifier = new ThreadClassifier(provider, memMgr)

    // Pre-save a memory
    const savedMem = await memMgr.saveMemory({
      scope: 'sender',
      key: 'manager@company.com',
      content: 'Always treat as high priority',
    })

    await classifier.classifyThread(sampleThread, [savedMem])

    // The system prompt (first message) should mention the memory content
    const callArgs = completeSpy.mock.calls[0] as [LLMMessage[], CompletionOptions?]
    const systemMessage = callArgs[0].find((m: LLMMessage) => m.role === 'system')!
    expect(systemMessage.content).toContain('Always treat as high priority')
  })
})
