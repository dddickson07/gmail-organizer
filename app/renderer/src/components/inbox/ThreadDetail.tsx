import React, { useState } from 'react'
import type { Thread, Message } from '../../types'

// ---------------------------------------------------------------------------
// Single message bubble
// ---------------------------------------------------------------------------

interface MessageBubbleProps {
  message: Message
  isFirst: boolean
}

function MessageBubble({ message, isFirst }: MessageBubbleProps): React.ReactElement {
  const [collapsed, setCollapsed] = useState(!isFirst)

  return (
    <div className="border-b border-gray-800 px-6 py-4">
      {/* Header */}
      <div
        className="flex cursor-pointer items-start justify-between gap-3"
        onClick={() => setCollapsed((c) => !c)}
      >
        <div className="min-w-0">
          <p className="text-sm font-semibold text-gray-200">{message.from}</p>
          <p className="text-xs text-gray-500">{message.fromEmail}</p>
        </div>
        <div className="flex flex-shrink-0 items-center gap-2">
          <span className="text-xs text-gray-600">
            {new Date(message.date).toLocaleString([], {
              month: 'short',
              day: 'numeric',
              hour: '2-digit',
              minute: '2-digit',
            })}
          </span>
          <svg
            className={`h-4 w-4 text-gray-600 transition-transform ${collapsed ? '' : 'rotate-180'}`}
            viewBox="0 0 24 24"
            fill="none"
            stroke="currentColor"
            strokeWidth={2}
          >
            <path strokeLinecap="round" strokeLinejoin="round" d="m19.5 8.25-7.5 7.5-7.5-7.5" />
          </svg>
        </div>
      </div>

      {/* Body */}
      {!collapsed && (
        <div className="mt-3">
          {/* Render as HTML if it looks like HTML, otherwise as plain text */}
          {message.body.startsWith('<') ? (
            <div
              className="prose prose-sm prose-invert max-w-none text-gray-300"
              dangerouslySetInnerHTML={{ __html: message.body }}
            />
          ) : (
            <pre className="whitespace-pre-wrap font-sans text-sm text-gray-300 leading-relaxed">
              {message.body}
            </pre>
          )}
        </div>
      )}

      {/* Collapsed snippet */}
      {collapsed && (
        <p className="mt-1 truncate text-xs text-gray-600">{message.snippet}</p>
      )}
    </div>
  )
}

// ---------------------------------------------------------------------------
// Action buttons
// ---------------------------------------------------------------------------

interface ActionButtonProps {
  label: string
  icon: React.ReactElement
  onClick: () => void
  variant?: 'default' | 'primary' | 'danger'
}

function ActionButton({ label, icon, onClick, variant = 'default' }: ActionButtonProps): React.ReactElement {
  const styles: Record<string, string> = {
    default: 'bg-gray-800 text-gray-300 hover:bg-gray-700',
    primary: 'bg-blue-600 text-white hover:bg-blue-500',
    danger: 'bg-red-900/50 text-red-400 hover:bg-red-900',
  }
  return (
    <button
      onClick={onClick}
      className={`flex items-center gap-1.5 rounded-lg px-3 py-2 text-sm font-medium transition ${styles[variant]}`}
    >
      {icon}
      {label}
    </button>
  )
}

// ---------------------------------------------------------------------------
// Props
// ---------------------------------------------------------------------------

interface ThreadDetailProps {
  thread: Thread
  onReply: (threadId: string) => void
  onArchive: (threadId: string) => void
  onSnooze: (threadId: string) => void
  onLabel: (threadId: string) => void
  onClose: () => void
}

// ---------------------------------------------------------------------------
// Component
// ---------------------------------------------------------------------------

export default function ThreadDetail({
  thread,
  onReply,
  onArchive,
  onSnooze,
  onLabel,
  onClose,
}: ThreadDetailProps): React.ReactElement {
  return (
    <div className="flex h-full flex-col bg-gray-900">
      {/* Sticky header */}
      <div className="flex items-start justify-between border-b border-gray-800 px-6 py-4">
        <div className="min-w-0 flex-1">
          <h2 className="truncate text-lg font-semibold text-gray-100">{thread.subject}</h2>
          <p className="mt-0.5 text-xs text-gray-500">
            {thread.participants.join(', ')}
            {thread.messageCount > 1 && (
              <span className="ml-1 text-gray-600">· {thread.messageCount} messages</span>
            )}
          </p>
        </div>
        <button
          onClick={onClose}
          className="ml-4 rounded p-1 text-gray-600 transition hover:text-gray-300"
          aria-label="Close thread"
        >
          <svg className="h-5 w-5" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth={2}>
            <path strokeLinecap="round" strokeLinejoin="round" d="M6 18 18 6M6 6l12 12" />
          </svg>
        </button>
      </div>

      {/* Messages */}
      <div className="flex-1 overflow-y-auto">
        {thread.messages.length === 0 ? (
          <div className="flex h-full items-center justify-center text-gray-600">
            <p className="text-sm">No messages loaded</p>
          </div>
        ) : (
          thread.messages.map((msg, i) => (
            <MessageBubble key={msg.id} message={msg} isFirst={i === 0} />
          ))
        )}
      </div>

      {/* Action bar */}
      <div className="border-t border-gray-800 px-6 py-3">
        <div className="flex flex-wrap items-center gap-2">
          <ActionButton
            label="Reply"
            variant="primary"
            onClick={() => onReply(thread.id)}
            icon={
              <svg className="h-4 w-4" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth={2}>
                <path strokeLinecap="round" strokeLinejoin="round" d="M9 15 3 9m0 0 6-6M3 9h12a6 6 0 0 1 0 12h-3" />
              </svg>
            }
          />
          <ActionButton
            label="Archive"
            onClick={() => onArchive(thread.id)}
            icon={
              <svg className="h-4 w-4" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth={2}>
                <path strokeLinecap="round" strokeLinejoin="round" d="m20.25 7.5-.625 10.632a2.25 2.25 0 0 1-2.247 2.118H6.622a2.25 2.25 0 0 1-2.247-2.118L3.75 7.5M10 11.25h4M3.375 7.5h17.25c.621 0 1.125-.504 1.125-1.125v-1.5c0-.621-.504-1.125-1.125-1.125H3.375c-.621 0-1.125.504-1.125 1.125v1.5c0 .621.504 1.125 1.125 1.125Z" />
              </svg>
            }
          />
          <ActionButton
            label="Snooze"
            onClick={() => onSnooze(thread.id)}
            icon={
              <svg className="h-4 w-4" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth={2}>
                <path strokeLinecap="round" strokeLinejoin="round" d="M12 6v6h4.5m4.5 0a9 9 0 1 1-18 0 9 9 0 0 1 18 0Z" />
              </svg>
            }
          />
          <ActionButton
            label="Label"
            onClick={() => onLabel(thread.id)}
            icon={
              <svg className="h-4 w-4" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth={2}>
                <path strokeLinecap="round" strokeLinejoin="round" d="M9.568 3H5.25A2.25 2.25 0 0 0 3 5.25v4.318c0 .597.237 1.17.659 1.591l9.581 9.581c.699.699 1.78.872 2.607.33a18.095 18.095 0 0 0 5.223-5.223c.542-.827.369-1.908-.33-2.607L11.16 3.66A2.25 2.25 0 0 0 9.568 3Z" />
                <path strokeLinecap="round" strokeLinejoin="round" d="M6 6h.008v.008H6V6Z" />
              </svg>
            }
          />
        </div>
      </div>
    </div>
  )
}
