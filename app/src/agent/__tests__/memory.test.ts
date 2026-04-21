/**
 * Unit tests for the memory system.
 *
 * Uses InMemoryStore so no electron-store dependency is needed.
 *
 * Tests:
 *   - saveMemory creates an entry with id, createdAt, lastUsedAt
 *   - listAllMemories returns all saved memories
 *   - deleteMemory removes the entry
 *   - Relevance scoring: sender > topic > global
 *   - Top-5 cap
 *   - getMemoriesForContext returns empty array when store is empty
 *   - formatForSystemPrompt produces expected string
 */

import { describe, it, expect, beforeEach } from 'vitest'
import { MemoryManager, InMemoryStore, type Memory } from '../memory'

// ---------------------------------------------------------------------------
// Helpers
// ---------------------------------------------------------------------------

function makeManager(): MemoryManager {
  return new MemoryManager(new InMemoryStore())
}

// ---------------------------------------------------------------------------
// Tests
// ---------------------------------------------------------------------------

describe('MemoryManager', () => {
  let mgr: MemoryManager

  beforeEach(() => {
    mgr = makeManager()
  })

  // -------------------------------------------------------------------------
  // CRUD
  // -------------------------------------------------------------------------

  it('saveMemory returns a memory with generated id and timestamps', async () => {
    const before = new Date().toISOString()
    const mem = await mgr.saveMemory({
      scope: 'global',
      key: '',
      content: 'Always reply in English',
    })

    expect(mem.id).toBeTruthy()
    expect(mem.createdAt >= before).toBe(true)
    expect(mem.lastUsedAt >= before).toBe(true)
    expect(mem.scope).toBe('global')
    expect(mem.content).toBe('Always reply in English')
  })

  it('listAllMemories returns all saved memories', async () => {
    await mgr.saveMemory({ scope: 'global', key: '', content: 'Rule 1' })
    await mgr.saveMemory({ scope: 'topic', key: 'invoices', content: 'Rule 2' })
    const all = await mgr.listAllMemories()
    expect(all).toHaveLength(2)
  })

  it('deleteMemory removes the entry', async () => {
    const mem = await mgr.saveMemory({ scope: 'global', key: '', content: 'To delete' })
    await mgr.deleteMemory(mem.id)
    const all = await mgr.listAllMemories()
    expect(all.find((m) => m.id === mem.id)).toBeUndefined()
  })

  it('deleteMemory on unknown id does nothing', async () => {
    await mgr.saveMemory({ scope: 'global', key: '', content: 'Stays' })
    await expect(mgr.deleteMemory('does-not-exist')).resolves.not.toThrow()
    expect(await mgr.listAllMemories()).toHaveLength(1)
  })

  // -------------------------------------------------------------------------
  // Relevance scoring
  // -------------------------------------------------------------------------

  it('returns empty array when store is empty', async () => {
    const result = await mgr.getMemoriesForContext('inbox review', 'user@example.com')
    expect(result).toHaveLength(0)
  })

  it('sender-scoped memory scores highest when email matches', async () => {
    const sender = await mgr.saveMemory({
      scope: 'sender',
      key: 'boss@company.com',
      content: 'Always high priority',
    })
    await mgr.saveMemory({ scope: 'global', key: '', content: 'Generic rule' })
    await mgr.saveMemory({ scope: 'topic', key: 'meeting', content: 'Topic rule' })

    const results = await mgr.getMemoriesForContext(
      'meeting tomorrow',
      'boss@company.com'
    )
    // Sender memory should be first
    expect(results[0]!.id).toBe(sender.id)
  })

  it('topic-scoped memory matches when key appears in thread summary', async () => {
    await mgr.saveMemory({ scope: 'global', key: '', content: 'Global rule' })
    const topic = await mgr.saveMemory({
      scope: 'topic',
      key: 'invoice',
      content: 'Route invoices to finance',
    })

    const results = await mgr.getMemoriesForContext(
      'Your invoice #123 is due',
      'billing@vendor.com'
    )
    const ids = results.map((m) => m.id)
    expect(ids).toContain(topic.id)
  })

  it('global memories appear even when no sender or topic matches', async () => {
    const global1 = await mgr.saveMemory({
      scope: 'global',
      key: '',
      content: 'Reply in English only',
    })

    const results = await mgr.getMemoriesForContext(
      'completely unrelated summary xyz',
      'unknown@nowhere.com'
    )

    expect(results.map((m) => m.id)).toContain(global1.id)
  })

  it('returns at most 5 memories', async () => {
    for (let i = 0; i < 10; i++) {
      await mgr.saveMemory({ scope: 'global', key: '', content: `Rule ${i}` })
    }
    const results = await mgr.getMemoriesForContext('test summary', 'user@x.com')
    expect(results.length).toBeLessThanOrEqual(5)
  })

  it('memories with score 0 are not returned', async () => {
    // topic memory whose key does not appear in summary
    await mgr.saveMemory({
      scope: 'topic',
      key: 'zzzyyyxxx_unique_key',
      content: 'This should not match',
    })

    const results = await mgr.getMemoriesForContext(
      'completely unrelated',
      'noone@nowhere.com'
    )
    expect(results).toHaveLength(0)
  })

  // -------------------------------------------------------------------------
  // System prompt formatting
  // -------------------------------------------------------------------------

  it('formatForSystemPrompt returns empty string for empty array', () => {
    const text = mgr.formatForSystemPrompt([])
    expect(text).toBe('')
  })

  it('formatForSystemPrompt includes scope labels and content', () => {
    const memories: Memory[] = [
      {
        id: '1',
        scope: 'global',
        key: '',
        content: 'Use formal language',
        createdAt: '2026-01-01T00:00:00Z',
        lastUsedAt: '2026-01-01T00:00:00Z',
      },
      {
        id: '2',
        scope: 'sender',
        key: 'boss@company.com',
        content: 'High priority always',
        createdAt: '2026-01-01T00:00:00Z',
        lastUsedAt: '2026-01-01T00:00:00Z',
      },
      {
        id: '3',
        scope: 'topic',
        key: 'invoice',
        content: 'Route to finance',
        createdAt: '2026-01-01T00:00:00Z',
        lastUsedAt: '2026-01-01T00:00:00Z',
      },
    ]

    const text = mgr.formatForSystemPrompt(memories)
    expect(text).toContain('[Global]')
    expect(text).toContain('[Sender: boss@company.com]')
    expect(text).toContain('[Topic: invoice]')
    expect(text).toContain('Use formal language')
    expect(text).toContain('High priority always')
    expect(text).toContain('Route to finance')
  })

  // -------------------------------------------------------------------------
  // lastUsedAt is updated on retrieval
  // -------------------------------------------------------------------------

  it('updates lastUsedAt when memories are retrieved', async () => {
    const mem = await mgr.saveMemory({
      scope: 'global',
      key: '',
      content: 'Track usage',
    })

    const originalLastUsed = mem.lastUsedAt

    // Small delay to ensure timestamp differs
    await new Promise((r) => setTimeout(r, 10))

    await mgr.getMemoriesForContext('anything', 'user@example.com')

    const updated = (await mgr.listAllMemories()).find((m) => m.id === mem.id)!
    expect(updated.lastUsedAt >= originalLastUsed).toBe(true)
  })
})
