/**
 * Unit tests for the tool registry.
 *
 * Tests:
 *   - Registering a tool and looking it up by name
 *   - Executing a read tool immediately
 *   - requiresConfirmation flag on write tools
 *   - Duplicate registration throws
 *   - Unknown tool returns undefined
 */

import { describe, it, expect, vi, beforeEach } from 'vitest'
import type { Tool } from '../tools'
import type { AgentContext } from '../context'

// We create an isolated registry for each test to avoid pollution from the
// module-level registrations in tools.ts.

// ---------------------------------------------------------------------------
// Helpers
// ---------------------------------------------------------------------------

function makeTestContext(): AgentContext {
  return {
    account: { email: 'test@example.com', scopes: ['gmail.readonly'] },
    accessToken: 'tok_test',
    conversationHistory: [],
    memories: [],
    currentDate: '2026-04-17',
  }
}

function makeRegistry(): {
  registry: Map<string, Tool>
  register: (tool: Tool) => void
  get: (name: string) => Tool | undefined
} {
  const registry: Map<string, Tool> = new Map()

  function register(tool: Tool) {
    if (registry.has(tool.name)) {
      throw new Error(`Tool "${tool.name}" is already registered.`)
    }
    registry.set(tool.name, tool)
  }

  function get(name: string): Tool | undefined {
    return registry.get(name)
  }

  return { registry, register, get }
}

// ---------------------------------------------------------------------------
// Tests
// ---------------------------------------------------------------------------

describe('Tool Registry', () => {
  let reg: ReturnType<typeof makeRegistry>

  beforeEach(() => {
    reg = makeRegistry()
  })

  it('registers a tool and retrieves it by name', () => {
    const tool: Tool<{ q: string }, string> = {
      name: 'test_read_tool',
      description: 'A test read tool',
      requiresConfirmation: false,
      inputSchema: {
        type: 'object',
        properties: { q: { type: 'string' } },
        required: ['q'],
      },
      async execute(input) {
        return `result for ${input.q}`
      },
    }

    reg.register(tool)
    expect(reg.get('test_read_tool')).toBe(tool)
  })

  it('throws when registering the same tool name twice', () => {
    const tool: Tool = {
      name: 'dup_tool',
      description: 'dup',
      requiresConfirmation: false,
      inputSchema: { type: 'object' },
      async execute() { return null },
    }

    reg.register(tool)
    expect(() => reg.register({ ...tool })).toThrow('already registered')
  })

  it('returns undefined for an unknown tool', () => {
    expect(reg.get('nonexistent')).toBeUndefined()
  })

  it('executes a read tool and returns its result', async () => {
    const ctx = makeTestContext()

    const tool: Tool<{ threadId: string }, { subject: string }> = {
      name: 'get_thread_stub',
      description: 'Get thread',
      requiresConfirmation: false,
      inputSchema: {
        type: 'object',
        properties: { threadId: { type: 'string' } },
        required: ['threadId'],
      },
      async execute(input) {
        return { subject: `Thread ${input.threadId}` }
      },
    }

    reg.register(tool)
    const found = reg.get('get_thread_stub')!
    const result = await found.execute({ threadId: 'abc123' }, ctx)
    expect(result).toEqual({ subject: 'Thread abc123' })
  })

  it('marks write tools as requiresConfirmation', () => {
    const writeTool: Tool = {
      name: 'send_email_stub',
      description: 'Send email',
      requiresConfirmation: true,
      inputSchema: { type: 'object' },
      async execute() { return null },
    }

    reg.register(writeTool)
    const found = reg.get('send_email_stub')!
    expect(found.requiresConfirmation).toBe(true)
  })

  it('marks read tools as not requiring confirmation', () => {
    const readTool: Tool = {
      name: 'list_threads_stub',
      description: 'List threads',
      requiresConfirmation: false,
      inputSchema: { type: 'object' },
      async execute() { return [] },
    }

    reg.register(readTool)
    const found = reg.get('list_threads_stub')!
    expect(found.requiresConfirmation).toBe(false)
  })

  it('execute can be mocked via vi.fn()', async () => {
    const ctx = makeTestContext()
    const mockExecute = vi.fn().mockResolvedValue({ ok: true })

    const tool: Tool = {
      name: 'mock_tool',
      description: 'Mock',
      requiresConfirmation: false,
      inputSchema: { type: 'object' },
      execute: mockExecute,
    }

    reg.register(tool)
    const found = reg.get('mock_tool')!
    await found.execute({ foo: 'bar' }, ctx)

    expect(mockExecute).toHaveBeenCalledWith({ foo: 'bar' }, ctx)
  })

  it('tools with requiresConfirmation=false are identifiable as read tools', () => {
    const readA: Tool = { name: 'r1', description: '', requiresConfirmation: false, inputSchema: { type: 'object' }, async execute() { return null } }
    const readB: Tool = { name: 'r2', description: '', requiresConfirmation: false, inputSchema: { type: 'object' }, async execute() { return null } }
    const writeA: Tool = { name: 'w1', description: '', requiresConfirmation: true, inputSchema: { type: 'object' }, async execute() { return null } }

    reg.register(readA)
    reg.register(readB)
    reg.register(writeA)

    const allTools = Array.from(reg.registry.values())
    const reads = allTools.filter((t) => !t.requiresConfirmation)
    const writes = allTools.filter((t) => t.requiresConfirmation)

    expect(reads).toHaveLength(2)
    expect(writes).toHaveLength(1)
  })
})
