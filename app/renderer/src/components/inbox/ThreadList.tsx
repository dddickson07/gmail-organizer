import React, { useCallback, useEffect, useRef } from 'react'
import type { Thread } from '../../types'
import ThreadRow from './ThreadRow'

interface ThreadListProps {
  threads: Thread[]
  selectedThreadId: string | null
  onSelectThread: (threadId: string) => void
  onArchive: (threadId: string) => void
  onSnooze: (threadId: string) => void
}

export default function ThreadList({
  threads,
  selectedThreadId,
  onSelectThread,
  onArchive,
  onSnooze,
}: ThreadListProps): React.ReactElement {
  const listRef = useRef<HTMLDivElement>(null)

  // ---------------------------------------------------------------------------
  // Keyboard navigation: j = next, k = prev
  // ---------------------------------------------------------------------------
  const handleKeyDown = useCallback(
    (e: KeyboardEvent) => {
      if (document.activeElement?.closest('[data-thread-id]')) {
        // Handled by ThreadRow — skip
        return
      }
      if (!['j', 'k'].includes(e.key)) return
      e.preventDefault()

      const currentIndex = selectedThreadId
        ? threads.findIndex((t) => t.id === selectedThreadId)
        : -1

      let nextIndex: number
      if (e.key === 'j') {
        nextIndex = Math.min(currentIndex + 1, threads.length - 1)
      } else {
        nextIndex = Math.max(currentIndex - 1, 0)
      }

      const next = threads[nextIndex]
      if (next) {
        onSelectThread(next.id)
        // Scroll into view
        const el = listRef.current?.querySelector<HTMLElement>(
          `[data-thread-id="${next.id}"]`
        )
        el?.scrollIntoView({ block: 'nearest' })
      }
    },
    [threads, selectedThreadId, onSelectThread]
  )

  useEffect(() => {
    window.addEventListener('keydown', handleKeyDown)
    return () => window.removeEventListener('keydown', handleKeyDown)
  }, [handleKeyDown])

  // ---------------------------------------------------------------------------
  // Empty state
  // ---------------------------------------------------------------------------
  if (threads.length === 0) {
    return (
      <div className="flex flex-col items-center justify-center py-20 text-center text-gray-600">
        <svg className="mb-3 h-10 w-10 opacity-30" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth={1.5}>
          <path strokeLinecap="round" strokeLinejoin="round" d="M2.25 13.5h3.86a2.25 2.25 0 0 1 2.012 1.244l.256.512a2.25 2.25 0 0 0 2.013 1.244h3.218a2.25 2.25 0 0 0 2.013-1.244l.256-.512a2.25 2.25 0 0 1 2.013-1.244h3.859m-19.5.338V18a2.25 2.25 0 0 0 2.25 2.25h15A2.25 2.25 0 0 0 21.75 18v-4.162c0-.224-.034-.447-.1-.661L19.24 5.338a2.25 2.25 0 0 0-2.15-1.588H6.911a2.25 2.25 0 0 0-2.15 1.588L2.35 13.177a2.25 2.25 0 0 0-.1.661Z" />
        </svg>
        <p className="text-sm">No threads here</p>
      </div>
    )
  }

  return (
    <div ref={listRef} className="flex-1 overflow-y-auto">
      {threads.map((thread) => (
        <ThreadRow
          key={thread.id}
          thread={thread}
          isSelected={thread.id === selectedThreadId}
          onClick={() => onSelectThread(thread.id)}
          onArchive={onArchive}
          onSnooze={onSnooze}
        />
      ))}
    </div>
  )
}
