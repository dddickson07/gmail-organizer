/**
 * Memory system — persists user-specific instructions and preferences.
 *
 * Memories are short natural-language rules keyed by scope:
 *   - "sender"  — tied to a specific sender email address
 *   - "topic"   — tied to a topic keyword (e.g. "recruiting", "invoices")
 *   - "global"  — applies to every agent interaction
 *
 * Persistence: electron-store under key "memories".
 * Retrieval: simple keyword + sender matching; top-5 most relevant memories
 *   are injected into the agent system prompt.
 *
 * NOTE: electron-store is imported dynamically so this module can also be
 * unit-tested in a Node.js environment without Electron.
 */

import { randomUUID } from 'crypto'

// ---------------------------------------------------------------------------
// Types
// ---------------------------------------------------------------------------

export interface Memory {
  id: string
  scope: 'sender' | 'topic' | 'global'
  /**
   * The key that scopes this memory:
   *  - scope "sender" → sender email address (lowercased)
   *  - scope "topic"  → topic keyword (lowercased, single word or short phrase)
   *  - scope "global" → empty string (ignored for matching)
   */
  key: string
  /** Natural language rule, e.g. "Always mark as high priority" */
  content: string
  /** ISO-8601 timestamp */
  createdAt: string
  /** ISO-8601 timestamp — updated on each use */
  lastUsedAt: string
}

// ---------------------------------------------------------------------------
// Storage abstraction
// Allows swapping electron-store for an in-memory store in tests.
// ---------------------------------------------------------------------------

export interface MemoryStore {
  get(): Memory[]
  set(memories: Memory[]): void
}

/**
 * In-memory store for testing and non-Electron environments.
 */
export class InMemoryStore implements MemoryStore {
  private _data: Memory[] = []

  get(): Memory[] {
    return [...this._data]
  }

  set(memories: Memory[]): void {
    this._data = [...memories]
  }
}

/**
 * electron-store backed persistent store.
 * Imported lazily to avoid crashing in test environments.
 */
export class ElectronStore implements MemoryStore {
  // eslint-disable-next-line @typescript-eslint/no-explicit-any
  private _store: any | null = null

  // eslint-disable-next-line @typescript-eslint/no-explicit-any
  private async getStore(): Promise<any> {
    if (!this._store) {
      // Dynamic import so tests can run without electron
      const { default: Store } = await import('electron-store')
      this._store = new Store({ name: 'sync-memories' })
    }
    return this._store
  }

  get(): Memory[] {
    // electron-store is synchronous; the async wrapper is only for the initial
    // lazy import.  After first access _store is available synchronously.
    if (!this._store) {
      throw new Error(
        'ElectronStore.get() called before initialisation. Await initStore() first.'
      )
    }
    // eslint-disable-next-line @typescript-eslint/no-unsafe-return, @typescript-eslint/no-unsafe-call, @typescript-eslint/no-unsafe-member-access
    return (this._store.get('memories') as Memory[]) ?? []
  }

  set(memories: Memory[]): void {
    if (!this._store) {
      throw new Error(
        'ElectronStore.set() called before initialisation. Await initStore() first.'
      )
    }
    // eslint-disable-next-line @typescript-eslint/no-unsafe-call, @typescript-eslint/no-unsafe-member-access
    this._store.set('memories', memories)
  }

  async init(): Promise<void> {
    await this.getStore()
  }
}

// ---------------------------------------------------------------------------
// MemoryManager
// ---------------------------------------------------------------------------

const MAX_INJECT = 5

export class MemoryManager {
  constructor(private readonly store: MemoryStore) {}

  // -------------------------------------------------------------------------
  // CRUD
  // -------------------------------------------------------------------------

  async saveMemory(
    input: Omit<Memory, 'id' | 'createdAt' | 'lastUsedAt'>
  ): Promise<Memory> {
    const now = new Date().toISOString()
    const memory: Memory = {
      ...input,
      id: randomUUID(),
      createdAt: now,
      lastUsedAt: now,
    }
    const all = this.store.get()
    all.push(memory)
    this.store.set(all)
    return memory
  }

  async deleteMemory(id: string): Promise<void> {
    const all = this.store.get().filter((m) => m.id !== id)
    this.store.set(all)
  }

  async listAllMemories(): Promise<Memory[]> {
    return this.store.get()
  }

  // -------------------------------------------------------------------------
  // Retrieval — relevance scoring
  // -------------------------------------------------------------------------

  /**
   * Return top-5 memories most relevant to the current thread/sender context.
   * Scoring rules (higher = more relevant):
   *   +10 — sender scope and key matches senderEmail exactly
   *   +5  — topic scope and key appears in threadSummary
   *   +2  — global scope (always relevant)
   *   +1  — any memory content keyword appears in threadSummary (word overlap)
   *   Recency tie-break: more recently used memories rank higher
   */
  async getMemoriesForContext(
    threadSummary: string,
    senderEmail: string
  ): Promise<Memory[]> {
    const all = this.store.get()
    if (all.length === 0) return []

    const summaryLower = threadSummary.toLowerCase()
    const senderLower = senderEmail.toLowerCase()

    const scored = all.map((m) => {
      let score = 0

      switch (m.scope) {
        case 'sender':
          if (m.key.toLowerCase() === senderLower) score += 10
          break
        case 'topic':
          if (m.key && summaryLower.includes(m.key.toLowerCase())) score += 5
          break
        case 'global':
          score += 2
          break
      }

      // Keyword overlap bonus
      const contentWords = m.content
        .toLowerCase()
        .split(/\W+/)
        .filter((w) => w.length > 3)
      const overlap = contentWords.filter((w) => summaryLower.includes(w)).length
      score += Math.min(overlap, 3) // cap at 3 to avoid bias toward long memories

      return { memory: m, score }
    })

    // Sort: score desc, then lastUsedAt desc
    scored.sort((a, b) => {
      if (b.score !== a.score) return b.score - a.score
      return b.memory.lastUsedAt.localeCompare(a.memory.lastUsedAt)
    })

    const top = scored
      .filter((s) => s.score > 0)
      .slice(0, MAX_INJECT)
      .map((s) => s.memory)

    // Update lastUsedAt for retrieved memories
    if (top.length > 0) {
      const now = new Date().toISOString()
      const topIds = new Set(top.map((m) => m.id))
      const updated = this.store.get().map((m) =>
        topIds.has(m.id) ? { ...m, lastUsedAt: now } : m
      )
      this.store.set(updated)
    }

    return top
  }

  // -------------------------------------------------------------------------
  // System prompt injection
  // -------------------------------------------------------------------------

  /**
   * Format memories as a block suitable for injection into a system prompt.
   */
  formatForSystemPrompt(memories: Memory[]): string {
    if (memories.length === 0) return ''

    const lines = memories.map((m) => {
      const scopeLabel =
        m.scope === 'sender'
          ? `[Sender: ${m.key}]`
          : m.scope === 'topic'
            ? `[Topic: ${m.key}]`
            : '[Global]'
      return `- ${scopeLabel} ${m.content}`
    })

    return [
      '## User Preferences & Memory',
      'The following rules were remembered from prior interactions. Apply them:',
      ...lines,
    ].join('\n')
  }
}

// ---------------------------------------------------------------------------
// Default singleton (electron-store backed)
// ---------------------------------------------------------------------------

let _defaultManager: MemoryManager | null = null

export async function getDefaultMemoryManager(): Promise<MemoryManager> {
  if (!_defaultManager) {
    const es = new ElectronStore()
    await es.init()
    _defaultManager = new MemoryManager(es)
  }
  return _defaultManager
}

// ---------------------------------------------------------------------------
// Convenience top-level functions (delegate to default manager)
// ---------------------------------------------------------------------------

export async function saveMemory(
  input: Omit<Memory, 'id' | 'createdAt' | 'lastUsedAt'>
): Promise<Memory> {
  const mgr = await getDefaultMemoryManager()
  return mgr.saveMemory(input)
}

export async function getMemoriesForContext(
  threadSummary: string,
  senderEmail: string
): Promise<Memory[]> {
  const mgr = await getDefaultMemoryManager()
  return mgr.getMemoriesForContext(threadSummary, senderEmail)
}

export async function deleteMemory(id: string): Promise<void> {
  const mgr = await getDefaultMemoryManager()
  return mgr.deleteMemory(id)
}

export async function listAllMemories(): Promise<Memory[]> {
  const mgr = await getDefaultMemoryManager()
  return mgr.listAllMemories()
}
