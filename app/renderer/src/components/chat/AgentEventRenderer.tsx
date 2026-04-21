/**
 * AgentEventRenderer.tsx
 * Renders the agent's streaming event stream into visually distinct UI elements.
 *
 * Event types handled:
 *   text_delta         → appended live to the current assistant bubble
 *   tool_call_start    → "🔧 Reading your calendar…" indicator
 *   tool_call_end      → collapses to a small "Used: <tool>" chip
 *   confirmation_required → ConfirmationCard (Confirm / Cancel buttons)
 *   error              → red error bubble
 *   done               → hides the thinking spinner
 */

import React, { useEffect, useRef } from 'react'

// ---------------------------------------------------------------------------
// Types
// ---------------------------------------------------------------------------

export type AgentEvent =
  | { type: 'text_delta'; text: string }
  | { type: 'tool_call_start'; id: string; name: string }
  | { type: 'tool_call_end'; id: string; name: string; inputJson?: string }
  | {
      type: 'confirmation_required'
      id: string
      action: string
      description: string
      payload?: unknown
    }
  | { type: 'error'; message: string }
  | { type: 'done' }

export interface ChatMessage {
  id: string
  role: 'user' | 'assistant'
  /** Accumulated text content (streamed in for assistant messages) */
  content: string
  /** True while this message is still receiving text_delta events */
  streaming?: boolean
  /** Tool-call events embedded in this assistant turn */
  toolEvents?: ToolEventState[]
  /** Pending confirmation card */
  confirmation?: {
    id: string
    action: string
    description: string
    payload?: unknown
  }
  isError?: boolean
}

export interface ToolEventState {
  id: string
  name: string
  status: 'running' | 'done'
}

// ---------------------------------------------------------------------------
// Sub-components
// ---------------------------------------------------------------------------

/** Animated "thinking" indicator dots */
const ThinkingDots: React.FC = () => (
  <div className="flex items-center gap-1 py-1" aria-label="Agent is thinking">
    {[0, 1, 2].map((i) => (
      <span
        key={i}
        className="w-1.5 h-1.5 rounded-full bg-neutral-400 animate-bounce"
        style={{ animationDelay: `${i * 0.15}s` }}
      />
    ))}
  </div>
)

/** A "Used: tool_name" chip shown after a tool call completes */
const ToolChip: React.FC<{ name: string }> = ({ name }) => (
  <span className="
    inline-flex items-center gap-1
    px-2 py-0.5 rounded-full
    bg-neutral-100 text-neutral-500
    text-xs font-mono
    border border-neutral-200
  ">
    <span>🔧</span>
    Used: {name}
  </span>
)

/** Running tool indicator */
const ToolRunningIndicator: React.FC<{ name: string }> = ({ name }) => {
  const label = toolLabel(name)
  return (
    <div className="flex items-center gap-2 text-xs text-neutral-500 py-0.5">
      <span className="animate-spin text-base">🔧</span>
      <span>{label}…</span>
    </div>
  )
}

/** Map raw tool names to friendlier labels */
function toolLabel(name: string): string {
  const map: Record<string, string> = {
    gmail_list_threads: 'Reading your inbox',
    gmail_get_thread: 'Reading email thread',
    gmail_send: 'Sending email',
    gmail_modify_labels: 'Updating labels',
    calendar_list_events: 'Reading your calendar',
    calendar_create_event: 'Creating calendar event',
    sheets_read: 'Reading spreadsheet',
    sheets_write: 'Writing to spreadsheet',
    memory_store: 'Saving to memory',
    memory_search: 'Searching memory',
  }
  return map[name] ?? `Calling ${name}`
}

/** Confirmation action card */
interface ConfirmationCardProps {
  action: string
  description: string
  onConfirm: () => void
  onCancel: () => void
}

const ConfirmationCard: React.FC<ConfirmationCardProps> = ({
  action,
  description,
  onConfirm,
  onCancel,
}) => (
  <div className="
    rounded-lg border border-amber-300
    bg-amber-50
    p-3
    text-sm
    max-w-sm
  ">
    <p className="font-medium text-amber-800 mb-1">{action}</p>
    <p className="text-amber-700 text-xs mb-3">{description}</p>
    <div className="flex gap-2">
      <button
        onClick={onConfirm}
        className="
          px-3 py-1.5 bg-amber-600 text-white
          rounded-lg text-xs font-medium
          hover:bg-amber-700
        "
      >
        Confirm
      </button>
      <button
        onClick={onCancel}
        className="
          px-3 py-1.5 text-amber-700
          hover:bg-amber-100 rounded-lg text-xs
        "
      >
        Cancel
      </button>
    </div>
  </div>
)

// ---------------------------------------------------------------------------
// Message bubble
// ---------------------------------------------------------------------------

interface MessageBubbleProps {
  message: ChatMessage
  onConfirm?: (id: string) => void
  onCancel?: (id: string) => void
}

const MessageBubble: React.FC<MessageBubbleProps> = ({ message, onConfirm, onCancel }) => {
  const isUser = message.role === 'user'

  return (
    <div className={`flex ${isUser ? 'justify-end' : 'justify-start'} mb-3`}>
      <div className={`flex flex-col gap-1.5 max-w-[80%] ${isUser ? 'items-end' : 'items-start'}`}>
        {/* Tool events (assistant only) */}
        {message.toolEvents && message.toolEvents.length > 0 && (
          <div className="flex flex-wrap gap-1">
            {message.toolEvents.map((te) =>
              te.status === 'running' ? (
                <ToolRunningIndicator key={te.id} name={te.name} />
              ) : (
                <ToolChip key={te.id} name={te.name} />
              )
            )}
          </div>
        )}

        {/* Text bubble */}
        {(message.content || message.streaming) && (
          <div
            className={`
              px-4 py-2.5 rounded-2xl text-sm whitespace-pre-wrap
              ${isUser
                ? 'bg-blue-600 text-white rounded-br-sm'
                : message.isError
                  ? 'bg-red-50 text-red-700 border border-red-200 rounded-bl-sm'
                  : 'bg-neutral-100 text-neutral-800 rounded-bl-sm'
              }
            `}
          >
            {message.content}
            {message.streaming && !message.content && <ThinkingDots />}
            {message.streaming && message.content && (
              <span className="inline-block w-0.5 h-3.5 bg-current opacity-70 animate-pulse ml-0.5" />
            )}
          </div>
        )}

        {/* Confirmation card */}
        {message.confirmation && (
          <ConfirmationCard
            action={message.confirmation.action}
            description={message.confirmation.description}
            onConfirm={() => onConfirm?.(message.confirmation!.id)}
            onCancel={() => onCancel?.(message.confirmation!.id)}
          />
        )}
      </div>
    </div>
  )
}

// ---------------------------------------------------------------------------
// AgentEventRenderer
// ---------------------------------------------------------------------------

export interface AgentEventRendererProps {
  messages: ChatMessage[]
  isThinking: boolean
  onConfirm?: (confirmationId: string) => void
  onCancel?: (confirmationId: string) => void
}

export const AgentEventRenderer: React.FC<AgentEventRendererProps> = ({
  messages,
  isThinking,
  onConfirm,
  onCancel,
}) => {
  const bottomRef = useRef<HTMLDivElement>(null)

  // Auto-scroll to bottom on new messages
  useEffect(() => {
    bottomRef.current?.scrollIntoView({ behavior: 'smooth' })
  }, [messages, isThinking])

  return (
    <div className="flex flex-col py-4 px-4 overflow-y-auto flex-1">
      {messages.map((msg) => (
        <MessageBubble
          key={msg.id}
          message={msg}
          onConfirm={onConfirm}
          onCancel={onCancel}
        />
      ))}

      {/* Global thinking indicator (before first assistant response token) */}
      {isThinking && (
        <div className="flex justify-start mb-3">
          <div className="px-4 py-3 rounded-2xl rounded-bl-sm bg-neutral-100">
            <ThinkingDots />
          </div>
        </div>
      )}

      <div ref={bottomRef} />
    </div>
  )
}

export default AgentEventRenderer
