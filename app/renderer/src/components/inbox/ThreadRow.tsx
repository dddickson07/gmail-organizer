import React from 'react'
import type { Thread, Priority } from '../../types'

// ---------------------------------------------------------------------------
// Priority badge
// ---------------------------------------------------------------------------

interface PriorityBadgeProps {
  priority: Priority | undefined
  loading?: boolean
}

function PriorityBadge({ priority, loading }: PriorityBadgeProps): React.ReactElement | null {
  if (loading) {
    return (
      <span className="flex items-center gap-1 rounded-full bg-gray-800 px-2 py-0.5 text-xs text-gray-500">
        <span className="h-2 w-2 animate-spin rounded-full border border-gray-500 border-t-transparent" />
        <span>—</span>
      </span>
    )
  }

  if (!priority || priority === 'skip') return null

  const styles: Record<Exclude<Priority, 'skip'>, string> = {
    high: 'bg-red-900/40 text-red-400 border border-red-700/50',
    medium: 'bg-yellow-900/40 text-yellow-400 border border-yellow-700/50',
    low: 'bg-gray-800 text-gray-500 border border-gray-700',
  }

  const labels: Record<Exclude<Priority, 'skip'>, string> = {
    high: '🔴 High',
    medium: '🟡 Medium',
    low: '⚪ Low',
  }

  return (
    <span
      className={`rounded-full px-2 py-0.5 text-xs font-medium ${styles[priority]}`}
    >
      {labels[priority]}
    </span>
  )
}

// ---------------------------------------------------------------------------
// Helpers
// ---------------------------------------------------------------------------

function formatDate(iso: string): string {
  const date = new Date(iso)
  const now = new Date()
  const isToday =
    date.getFullYear() === now.getFullYear() &&
    date.getMonth() === now.getMonth() &&
    date.getDate() === now.getDate()

  if (isToday) {
    return date.toLocaleTimeString([], { hour: '2-digit', minute: '2-digit' })
  }
  const isThisYear = date.getFullYear() === now.getFullYear()
  if (isThisYear) {
    return date.toLocaleDateString([], { month: 'short', day: 'numeric' })
  }
  return date.toLocaleDateString([], { month: 'short', day: 'numeric', year: '2-digit' })
}

// ---------------------------------------------------------------------------
// Props
// ---------------------------------------------------------------------------

interface ThreadRowProps {
  thread: Thread
  isSelected: boolean
  onClick: () => void
  onArchive: (threadId: string) => void
  onSnooze: (threadId: string) => void
}

// ---------------------------------------------------------------------------
// Component
// ---------------------------------------------------------------------------

export default function ThreadRow({
  thread,
  isSelected,
  onClick,
  onArchive,
  onSnooze,
}: ThreadRowProps): React.ReactElement {
  function handleKeyDown(e: React.KeyboardEvent<HTMLDivElement>): void {
    if (e.key === 'Enter' || e.key === ' ') {
      e.preventDefault()
      onClick()
    }
    // j/k navigation is handled at ThreadList level
    if (e.key === 'e') {
      e.preventDefault()
      onArchive(thread.id)
    }
    if (e.key === 's') {
      e.preventDefault()
      onSnooze(thread.id)
    }
  }

  const sender =
    thread.participants.length > 0 ? (thread.participants[0] ?? thread.participants[0]) : '—'

  return (
    <div
      role="button"
      tabIndex={0}
      onClick={onClick}
      onKeyDown={handleKeyDown}
      data-thread-id={thread.id}
      className={[
        'group flex cursor-pointer items-start gap-3 border-b border-gray-800 px-4 py-3 transition focus:outline-none',
        isSelected ? 'bg-gray-800' : 'hover:bg-gray-800/60',
        !thread.isRead ? 'bg-gray-900' : 'bg-transparent',
      ].join(' ')}
    >
      {/* Unread dot */}
      <div className="mt-1.5 flex w-2 flex-shrink-0 items-center justify-center">
        {!thread.isRead && (
          <span className="h-2 w-2 rounded-full bg-blue-500" aria-label="Unread" />
        )}
      </div>

      {/* Thread content */}
      <div className="min-w-0 flex-1">
        {/* Row 1: sender + date */}
        <div className="flex items-center justify-between gap-2">
          <span
            className={[
              'truncate text-sm',
              thread.isRead ? 'text-gray-400' : 'font-semibold text-gray-100',
            ].join(' ')}
          >
            {sender}
            {thread.messageCount > 1 && (
              <span className="ml-1 text-xs text-gray-600">({thread.messageCount})</span>
            )}
          </span>
          <span className="flex-shrink-0 text-xs text-gray-600">
            {formatDate(thread.lastMessageDate)}
          </span>
        </div>

        {/* Row 2: subject */}
        <p
          className={[
            'truncate text-sm',
            thread.isRead ? 'text-gray-500' : 'font-medium text-gray-200',
          ].join(' ')}
        >
          {thread.subject}
        </p>

        {/* Row 3: snippet + priority badge */}
        <div className="flex items-center justify-between gap-2">
          <p className="truncate text-xs text-gray-600">{thread.snippet}</p>
          <PriorityBadge priority={thread.priority} loading={thread.priorityLoading} />
        </div>
      </div>

      {/* Hover action buttons */}
      <div className="flex flex-shrink-0 items-center gap-1 opacity-0 transition group-hover:opacity-100">
        <button
          onClick={(e) => { e.stopPropagation(); onArchive(thread.id) }}
          title="Archive (e)"
          className="rounded p-1 text-gray-600 hover:bg-gray-700 hover:text-gray-300"
        >
          <svg className="h-4 w-4" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth={2}>
            <path strokeLinecap="round" strokeLinejoin="round" d="m20.25 7.5-.625 10.632a2.25 2.25 0 0 1-2.247 2.118H6.622a2.25 2.25 0 0 1-2.247-2.118L3.75 7.5M10 11.25h4M3.375 7.5h17.25c.621 0 1.125-.504 1.125-1.125v-1.5c0-.621-.504-1.125-1.125-1.125H3.375c-.621 0-1.125.504-1.125 1.125v1.5c0 .621.504 1.125 1.125 1.125Z" />
          </svg>
        </button>
        <button
          onClick={(e) => { e.stopPropagation(); onSnooze(thread.id) }}
          title="Snooze (s)"
          className="rounded p-1 text-gray-600 hover:bg-gray-700 hover:text-gray-300"
        >
          <svg className="h-4 w-4" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth={2}>
            <path strokeLinecap="round" strokeLinejoin="round" d="M12 6v6h4.5m4.5 0a9 9 0 1 1-18 0 9 9 0 0 1 18 0Z" />
          </svg>
        </button>
      </div>
    </div>
  )
}
