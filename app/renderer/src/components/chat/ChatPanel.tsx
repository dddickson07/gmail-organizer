/**
 * ChatPanel.tsx
 * Slide-in AI chat panel — activated with Cmd+J (like Exo).
 *
 * Features:
 *  - Streaming message history via AgentEventRenderer
 *  - Typing indicator while agent is thinking
 *  - Confirmation cards for pending write actions
 *  - Suggested commands when empty
 *  - Thread context: if a thread is currently open, agent gets its context
 *  - Keyboard shortcut: Cmd+J toggles the panel
 */

import React, {
  useState,
  useEffect,
  useRef,
  useCallback,
  useId,
} from 'react'
import {
  AgentEventRenderer,
  type ChatMessage,
  type AgentEvent,
  type ToolEventState,
} from './AgentEventRenderer'

// ---------------------------------------------------------------------------
// Types
// ---------------------------------------------------------------------------

export interface ChatPanelProps {
  /** Whether the panel is visible */
  open: boolean
  /** Called when the panel should close (e.g. Escape key) */
  onClose: () => void
  /**
   * The Gmail threadId of the currently-open email (if any).
   * Passed to the agent so it has email context automatically.
   */
  activeThreadId?: string
  /** Subject + snippet of the active thread for display */
  activeThreadSnippet?: string
  /**
   * Send a user message to the agent and receive a stream of events.
   * Optional — if omitted, `window.sync.agent.sendMessage` is used directly.
   * The prop is kept for testing and compositional use.
   */
  onSendMessage?: (
    text: string,
    threadId?: string
  ) => AsyncIterable<AgentEvent>
  /**
   * Called when the user confirms a pending agent action.
   */
  onConfirmAction?: (confirmationId: string) => Promise<void>
  /**
   * Called when the user cancels a pending agent action.
   */
  onCancelAction?: (confirmationId: string) => Promise<void>
}

// ---------------------------------------------------------------------------
// Suggested commands
// ---------------------------------------------------------------------------

const SUGGESTED_COMMANDS = [
  'Show my high priority emails',
  'Draft a reply to the last thread',
  'Schedule a meeting with the last sender',
  'Summarize my unread threads',
  'Add to recruiting sheet',
]

// ---------------------------------------------------------------------------
// ID generator helper
// ---------------------------------------------------------------------------

let _msgCounter = 0
function nextMsgId(): string {
  return `msg-${++_msgCounter}-${Date.now()}`
}

// ---------------------------------------------------------------------------
// ChatPanel
// ---------------------------------------------------------------------------

export const ChatPanel: React.FC<ChatPanelProps> = ({
  open,
  onClose,
  activeThreadId,
  activeThreadSnippet,
  onSendMessage,
  onConfirmAction,
  onCancelAction,
}) => {
  const [messages, setMessages] = useState<ChatMessage[]>([])
  const [input, setInput] = useState('')
  const [isThinking, setIsThinking] = useState(false)
  const inputRef = useRef<HTMLInputElement>(null)
  const isStreaming = useRef(false)

  // Focus input when panel opens
  useEffect(() => {
    if (open) {
      setTimeout(() => inputRef.current?.focus(), 50)
    }
  }, [open])

  // Cmd+J global shortcut (handled here in case the parent doesn't wire it)
  useEffect(() => {
    function handleKey(e: KeyboardEvent) {
      if ((e.metaKey || e.ctrlKey) && e.key === 'j') {
        e.preventDefault()
        if (open) onClose()
      }
      if (e.key === 'Escape' && open) {
        onClose()
      }
    }
    window.addEventListener('keydown', handleKey)
    return () => window.removeEventListener('keydown', handleKey)
  }, [open, onClose])

  // ---------------------------------------------------------------------------
  // Message dispatch
  // ---------------------------------------------------------------------------

  const sendMessage = useCallback(
    async (text: string) => {
      if (!text.trim() || isStreaming.current) return
      isStreaming.current = true

      // Add user message
      const userMsg: ChatMessage = {
        id: nextMsgId(),
        role: 'user',
        content: text.trim(),
      }
      setMessages((prev) => [...prev, userMsg])
      setInput('')
      setIsThinking(true)

      // Placeholder assistant message for streaming
      const assistantMsgId = nextMsgId()
      const assistantMsg: ChatMessage = {
        id: assistantMsgId,
        role: 'assistant',
        content: '',
        streaming: true,
        toolEvents: [],
      }
      setMessages((prev) => [...prev, assistantMsg])

      try {
        // Register event listener before invoking the agent
        window.sync.agent.onEvent((event) => {
          setIsThinking(false)

          if (event.type === 'text_delta') {
            setMessages((prev) =>
              prev.map((m) =>
                m.id === assistantMsgId
                  ? { ...m, content: m.content + event.text }
                  : m
              )
            )
          } else if (event.type === 'tool_call_start') {
            // Map preload event shape (toolName/toolCallId) to renderer shape (id/name)
            const toolId = (event as unknown as { toolCallId?: string; id?: string }).toolCallId
              ?? (event as unknown as { id?: string }).id
              ?? nextMsgId()
            const toolName = (event as unknown as { toolName?: string; name?: string }).toolName
              ?? (event as unknown as { name?: string }).name
              ?? 'unknown'
            const newTool: ToolEventState = { id: toolId, name: toolName, status: 'running' }
            setMessages((prev) =>
              prev.map((m) =>
                m.id === assistantMsgId
                  ? { ...m, toolEvents: [...(m.toolEvents ?? []), newTool] }
                  : m
              )
            )
          } else if (event.type === 'tool_call_end') {
            const toolId = (event as unknown as { toolCallId?: string; id?: string }).toolCallId
              ?? (event as unknown as { id?: string }).id
              ?? ''
            setMessages((prev) =>
              prev.map((m) =>
                m.id === assistantMsgId
                  ? {
                      ...m,
                      toolEvents: (m.toolEvents ?? []).map((te) =>
                        te.id === toolId ? { ...te, status: 'done' as const } : te
                      ),
                    }
                  : m
              )
            )
          } else if (event.type === 'confirmation_required') {
            const actionData = (event as unknown as {
              action?: { id?: string; toolName?: string; preview?: string; input?: unknown }
              id?: string
              description?: string
              payload?: unknown
            })
            const confirmId = actionData.action?.id ?? actionData.id ?? nextMsgId()
            const actionLabel = actionData.action?.toolName ?? 'Confirm action'
            const description = actionData.action?.preview ?? actionData.description ?? ''
            const payload = actionData.action?.input ?? actionData.payload
            setMessages((prev) =>
              prev.map((m) =>
                m.id === assistantMsgId
                  ? {
                      ...m,
                      confirmation: {
                        id: confirmId,
                        action: actionLabel,
                        description,
                        payload,
                      },
                    }
                  : m
              )
            )
          } else if (event.type === 'error') {
            setMessages((prev) =>
              prev.map((m) =>
                m.id === assistantMsgId
                  ? { ...m, content: event.message, isError: true, streaming: false }
                  : m
              )
            )
          } else if (event.type === 'done') {
            setMessages((prev) =>
              prev.map((m) =>
                m.id === assistantMsgId ? { ...m, streaming: false } : m
              )
            )
          }
        })

        // Invoke the agent — this resolves when the turn is complete
        await window.sync.agent.sendMessage(text.trim(), activeThreadId)

        // Ensure streaming flag cleared even if 'done' event wasn't emitted
        setMessages((prev) =>
          prev.map((m) =>
            m.id === assistantMsgId ? { ...m, streaming: false } : m
          )
        )
      } catch (err) {
        setMessages((prev) =>
          prev.map((m) =>
            m.id === assistantMsgId
              ? {
                  ...m,
                  content: err instanceof Error ? err.message : 'Something went wrong.',
                  isError: true,
                  streaming: false,
                }
              : m
          )
        )
      } finally {
        setIsThinking(false)
        isStreaming.current = false
        // Clean up event listeners for this turn
        window.sync.agent.removeEventListeners()
      }
    },
    [activeThreadId]
  )

  // ---------------------------------------------------------------------------
  // Confirmation handlers
  // ---------------------------------------------------------------------------

  async function handleConfirm(confirmationId: string) {
    // Remove confirmation card from message
    setMessages((prev) =>
      prev.map((m) =>
        m.confirmation?.id === confirmationId ? { ...m, confirmation: undefined } : m
      )
    )
    // Confirm via agent IPC (takes priority over prop callback)
    if (window.sync?.agent?.confirm) {
      await window.sync.agent.confirm(true)
    } else {
      await onConfirmAction?.(confirmationId)
    }
  }

  async function handleCancel(confirmationId: string) {
    setMessages((prev) =>
      prev.map((m) =>
        m.confirmation?.id === confirmationId ? { ...m, confirmation: undefined } : m
      )
    )
    if (window.sync?.agent?.confirm) {
      await window.sync.agent.confirm(false)
    } else {
      await onCancelAction?.(confirmationId)
    }
  }

  // ---------------------------------------------------------------------------
  // Render
  // ---------------------------------------------------------------------------

  if (!open) return null

  return (
    <>
      {/* Backdrop */}
      <div
        className="fixed inset-0 bg-black/20 z-40"
        onClick={onClose}
        aria-hidden="true"
      />

      {/* Panel */}
      <div
        className="
          fixed right-0 top-0 bottom-0
          w-96 z-50
          bg-white shadow-2xl
          flex flex-col
          border-l border-neutral-200
        "
        role="dialog"
        aria-label="AI assistant"
      >
        {/* Header */}
        <div className="flex items-center justify-between px-4 py-3 border-b border-neutral-200 bg-neutral-50 shrink-0">
          <div className="flex items-center gap-2">
            <span className="text-base">✨</span>
            <span className="font-semibold text-sm text-neutral-800">Sync AI</span>
            <kbd className="text-xs text-neutral-400 bg-neutral-100 px-1.5 py-0.5 rounded border border-neutral-200">
              ⌘J
            </kbd>
          </div>
          {activeThreadSnippet && (
            <span className="text-xs text-neutral-400 truncate max-w-[160px]" title={activeThreadSnippet}>
              📧 {activeThreadSnippet}
            </span>
          )}
          <button
            onClick={onClose}
            className="text-neutral-400 hover:text-neutral-700 text-lg leading-none ml-2"
            aria-label="Close chat"
          >
            ×
          </button>
        </div>

        {/* Messages / empty state */}
        {messages.length === 0 ? (
          <div className="flex flex-col gap-3 px-4 py-6 flex-1">
            <p className="text-xs font-medium text-neutral-400 uppercase tracking-wide">
              Suggested
            </p>
            {SUGGESTED_COMMANDS.map((cmd) => (
              <button
                key={cmd}
                className="
                  text-left px-3 py-2
                  rounded-lg border border-neutral-200
                  text-sm text-neutral-700
                  hover:bg-neutral-50 hover:border-neutral-300
                  transition-colors
                "
                onClick={() => void sendMessage(cmd)}
              >
                {cmd}
              </button>
            ))}
          </div>
        ) : (
          <AgentEventRenderer
            messages={messages}
            isThinking={isThinking}
            onConfirm={handleConfirm}
            onCancel={handleCancel}
          />
        )}

        {/* Input */}
        <div className="shrink-0 border-t border-neutral-200 px-3 py-3 bg-white">
          <div className="flex items-center gap-2 px-3 py-2 bg-neutral-50 border border-neutral-200 rounded-xl">
            <input
              ref={inputRef}
              className="flex-1 text-sm outline-none bg-transparent placeholder-neutral-400"
              placeholder="Ask anything about your email…"
              value={input}
              onChange={(e) => setInput(e.target.value)}
              onKeyDown={(e) => {
                if (e.key === 'Enter' && !e.shiftKey) {
                  e.preventDefault()
                  void sendMessage(input)
                }
              }}
              disabled={isStreaming.current}
            />
            <button
              className="
                shrink-0 w-7 h-7
                flex items-center justify-center
                bg-blue-600 text-white rounded-lg
                hover:bg-blue-700
                disabled:opacity-40
              "
              disabled={!input.trim() || isStreaming.current}
              onClick={() => void sendMessage(input)}
              aria-label="Send message"
            >
              <svg width="14" height="14" viewBox="0 0 14 14" fill="none">
                <path
                  d="M13 7L1 1l2.5 6L1 13l12-6z"
                  fill="currentColor"
                />
              </svg>
            </button>
          </div>
        </div>
      </div>
    </>
  )
}

export default ChatPanel
