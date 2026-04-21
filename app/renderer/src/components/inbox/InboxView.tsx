import React, { useState, useCallback, useEffect } from 'react'
import type { Thread, Priority } from '../../types'
import ThreadList from './ThreadList'
import ThreadDetail from './ThreadDetail'
import SnoozeModal from '../snooze/SnoozeModal'
import { useNavigate } from 'react-router-dom'

// ---------------------------------------------------------------------------
// Tabs
// ---------------------------------------------------------------------------

type Tab = 'priority' | 'other'

// ---------------------------------------------------------------------------
// Priority filter helpers
// ---------------------------------------------------------------------------

function isPriority(thread: Thread): boolean {
  return (
    thread.priorityLoading === true ||
    thread.priority === 'high' ||
    thread.priority === 'medium'
  )
}

function isOther(thread: Thread): boolean {
  return !isPriority(thread)
}

// ---------------------------------------------------------------------------
// Gmail thread normaliser
// Converts a raw Gmail API thread into the renderer Thread shape.
// ---------------------------------------------------------------------------

interface GmailApiMessage {
  id: string
  threadId: string
  snippet?: string
  internalDate?: string
  labelIds?: string[]
  payload?: {
    headers?: Array<{ name: string; value: string }>
    body?: { data?: string }
    parts?: Array<{
      mimeType?: string
      body?: { data?: string }
    }>
  }
}

interface GmailApiThread {
  id: string
  messages?: GmailApiMessage[]
}

function getHeader(msg: GmailApiMessage, name: string): string {
  return (
    msg.payload?.headers?.find(
      (h) => h.name.toLowerCase() === name.toLowerCase()
    )?.value ?? ''
  )
}

function decodeBase64(data: string): string {
  try {
    const base64 = data.replace(/-/g, '+').replace(/_/g, '/')
    return decodeURIComponent(
      atob(base64)
        .split('')
        .map((c) => '%' + ('00' + c.charCodeAt(0).toString(16)).slice(-2))
        .join('')
    )
  } catch {
    return ''
  }
}

function extractBody(msg: GmailApiMessage): string {
  const parts = msg.payload?.parts
  if (parts) {
    const textPart = parts.find((p) => p.mimeType === 'text/plain')
    if (textPart?.body?.data) return decodeBase64(textPart.body.data)
  }
  if (msg.payload?.body?.data) return decodeBase64(msg.payload.body.data)
  return msg.snippet ?? ''
}

function normaliseThread(raw: GmailApiThread): Thread {
  const messages = raw.messages ?? []
  const firstMsg = messages[0]
  const lastMsg = messages[messages.length - 1] ?? firstMsg

  const subject = firstMsg ? getHeader(firstMsg, 'Subject') : '(no subject)'
  const from = firstMsg ? getHeader(firstMsg, 'From') : ''
  const labels = lastMsg?.labelIds ?? ['INBOX']
  const date = lastMsg?.internalDate
    ? new Date(Number(lastMsg.internalDate)).toISOString()
    : new Date().toISOString()

  // Collect unique participant display names / emails
  const participants = Array.from(
    new Set(
      messages
        .map((m) => getHeader(m, 'From'))
        .filter(Boolean)
    )
  )

  const normalisedMessages = messages.map((m, i) => {
    const fromFull = getHeader(m, 'From')
    // Split "Name <email>" format
    const emailMatch = fromFull.match(/<(.+?)>/)
    const fromEmail = emailMatch ? emailMatch[1] : fromFull
    const fromName = emailMatch ? fromFull.replace(/<.+?>/, '').trim() : fromFull

    return {
      id: m.id,
      threadId: raw.id,
      from: fromName || fromEmail,
      fromEmail,
      to: getHeader(m, 'To')
        .split(',')
        .map((s) => s.trim())
        .filter(Boolean),
      subject: getHeader(m, 'Subject') || subject,
      snippet: m.snippet ?? '',
      body: extractBody(m),
      date: m.internalDate
        ? new Date(Number(m.internalDate)).toISOString()
        : date,
      isRead: !(m.labelIds ?? []).includes('UNREAD'),
      labels: m.labelIds ?? [],
    }
  })

  return {
    id: raw.id,
    subject,
    participants,
    snippet: lastMsg?.snippet ?? '',
    lastMessageDate: date,
    messageCount: messages.length,
    isRead: !(labels.includes('UNREAD')),
    labels,
    messages: normalisedMessages,
    priority: undefined,
    priorityLoading: true,
  }
}

// ---------------------------------------------------------------------------
// Component
// ---------------------------------------------------------------------------

export default function InboxView(): React.ReactElement {
  const navigate = useNavigate()
  const [activeTab, setActiveTab] = useState<Tab>('priority')
  const [selectedThreadId, setSelectedThreadId] = useState<string | null>(null)
  const [threads, setThreads] = useState<Thread[]>([])
  const [loading, setLoading] = useState(true)
  const [error, setError] = useState<string | null>(null)

  // Snooze modal state
  const [snoozeThreadId, setSnoozeThreadId] = useState<string | null>(null)
  const snoozeThread = snoozeThreadId
    ? threads.find((t) => t.id === snoozeThreadId) ?? null
    : null

  // ---------------------------------------------------------------------------
  // Load threads on mount
  // ---------------------------------------------------------------------------

  useEffect(() => {
    let cancelled = false

    async function loadThreads() {
      setLoading(true)
      setError(null)
      try {
        const response = await window.sync.gmail.listThreads(undefined, 50) as {
          threads?: Array<{ id: string; historyId: string }>
        }
        if (cancelled) return

        const threadIds = response.threads?.map((t) => t.id) ?? []

        // Fetch full thread details in parallel (batches of 10)
        const BATCH = 10
        const fullThreads: Thread[] = []
        for (let i = 0; i < threadIds.length; i += BATCH) {
          const slice = threadIds.slice(i, i + BATCH)
          const settled = await Promise.allSettled(
            slice.map((id) => window.sync.gmail.getThread(id) as Promise<GmailApiThread>)
          )
          if (cancelled) return
          for (const result of settled) {
            if (result.status === 'fulfilled') {
              fullThreads.push(normaliseThread(result.value))
            }
          }
        }

        if (!cancelled) {
          setThreads(fullThreads)
          setLoading(false)

          // Background classification for all threads
          for (const thread of fullThreads) {
            classifyInBackground(thread.id)
          }
        }
      } catch (err) {
        if (!cancelled) {
          setError(err instanceof Error ? err.message : 'Failed to load threads')
          setLoading(false)
        }
      }
    }

    void loadThreads()
    return () => { cancelled = true }
  }, [])

  // ---------------------------------------------------------------------------
  // Background classification
  // ---------------------------------------------------------------------------

  const classifyInBackground = useCallback((threadId: string) => {
    window.sync.gmail.classifyThread(threadId)
      .then((result) => {
        const classification = result as { priority?: Priority }
        if (classification?.priority) {
          setThreads((prev) =>
            prev.map((t) =>
              t.id === threadId
                ? { ...t, priority: classification.priority, priorityLoading: false }
                : t
            )
          )
        } else {
          // Mark as done loading even without a priority
          setThreads((prev) =>
            prev.map((t) =>
              t.id === threadId ? { ...t, priorityLoading: false } : t
            )
          )
        }
      })
      .catch(() => {
        // On error, unset loading flag so thread still shows
        setThreads((prev) =>
          prev.map((t) =>
            t.id === threadId ? { ...t, priorityLoading: false } : t
          )
        )
      })
  }, [])

  const displayedThreads =
    activeTab === 'priority' ? threads.filter(isPriority) : threads.filter(isOther)

  const selectedThread = selectedThreadId
    ? threads.find((t) => t.id === selectedThreadId) ?? null
    : null

  // ---------------------------------------------------------------------------
  // Actions
  // ---------------------------------------------------------------------------

  const handleArchive = useCallback((threadId: string) => {
    // Call Gmail IPC and optimistically remove from view
    window.sync.gmail.archive(threadId).catch(console.error)
    setThreads((prev) => prev.filter((t) => t.id !== threadId))
    setSelectedThreadId((prev) => (prev === threadId ? null : prev))
  }, [])

  const handleSnooze = useCallback((threadId: string) => {
    setSnoozeThreadId(threadId)
  }, [])

  const handleSnoozeConfirm = useCallback((until: Date) => {
    if (!snoozeThreadId) return
    window.sync.gmail.snooze(snoozeThreadId, until.toISOString()).catch(console.error)
    setThreads((prev) => prev.filter((t) => t.id !== snoozeThreadId))
    setSelectedThreadId((prev) => (prev === snoozeThreadId ? null : prev))
    setSnoozeThreadId(null)
  }, [snoozeThreadId])

  const handleSnoozeClose = useCallback(() => {
    setSnoozeThreadId(null)
  }, [])

  const handleReply = useCallback(
    (threadId: string) => {
      navigate(`/compose/${threadId}`)
    },
    [navigate]
  )

  const handleLabel = useCallback((threadId: string) => {
    const event = new CustomEvent('sync:label', { detail: { threadId } })
    window.dispatchEvent(event)
  }, [])

  // ---------------------------------------------------------------------------
  // Keyboard shortcuts: e = archive, s = snooze (on selected thread)
  // ---------------------------------------------------------------------------

  useEffect(() => {
    function handleKey(e: KeyboardEvent) {
      if (!selectedThreadId) return
      // Don't fire when typing in an input
      if (
        e.target instanceof HTMLInputElement ||
        e.target instanceof HTMLTextAreaElement
      ) return

      if (e.key === 'e') {
        handleArchive(selectedThreadId)
      } else if (e.key === 's') {
        handleSnooze(selectedThreadId)
      }
    }
    window.addEventListener('keydown', handleKey)
    return () => window.removeEventListener('keydown', handleKey)
  }, [selectedThreadId, handleArchive, handleSnooze])

  // ---------------------------------------------------------------------------
  // Render
  // ---------------------------------------------------------------------------

  if (loading) {
    return (
      <div className="flex h-full items-center justify-center bg-gray-900">
        <div className="flex flex-col items-center gap-3">
          <div className="h-8 w-8 animate-spin rounded-full border-4 border-gray-600 border-t-blue-500" />
          <p className="text-sm text-gray-500">Loading inbox…</p>
        </div>
      </div>
    )
  }

  if (error) {
    return (
      <div className="flex h-full items-center justify-center bg-gray-900">
        <div className="text-center">
          <p className="text-sm text-red-400">{error}</p>
          <button
            className="mt-3 rounded-lg bg-gray-800 px-4 py-2 text-sm text-gray-300 hover:bg-gray-700"
            onClick={() => window.location.reload()}
          >
            Retry
          </button>
        </div>
      </div>
    )
  }

  return (
    <>
      <div className="flex h-full overflow-hidden">
        {/* Left pane: thread list */}
        <div
          className={[
            'flex flex-col border-r border-gray-800 bg-gray-900 transition-all',
            selectedThread ? 'w-80 flex-shrink-0' : 'flex-1',
          ].join(' ')}
        >
          {/* Tabs */}
          <div className="flex border-b border-gray-800 px-4">
            {(['priority', 'other'] as Tab[]).map((tab) => (
              <button
                key={tab}
                onClick={() => setActiveTab(tab)}
                className={[
                  'py-3 pr-4 text-sm font-medium capitalize transition',
                  activeTab === tab
                    ? 'border-b-2 border-blue-500 text-blue-400'
                    : 'text-gray-500 hover:text-gray-300',
                ].join(' ')}
              >
                {tab}
                <span className="ml-1.5 text-xs text-gray-600">
                  {tab === 'priority'
                    ? `(${threads.filter(isPriority).length})`
                    : `(${threads.filter(isOther).length})`}
                </span>
              </button>
            ))}
          </div>

          {/* Thread list */}
          <ThreadList
            threads={displayedThreads}
            selectedThreadId={selectedThreadId}
            onSelectThread={setSelectedThreadId}
            onArchive={handleArchive}
            onSnooze={handleSnooze}
          />
        </div>

        {/* Right pane: thread detail */}
        {selectedThread && (
          <div className="min-w-0 flex-1 overflow-hidden">
            <ThreadDetail
              thread={selectedThread}
              onReply={handleReply}
              onArchive={handleArchive}
              onSnooze={handleSnooze}
              onLabel={handleLabel}
              onClose={() => setSelectedThreadId(null)}
            />
          </div>
        )}

        {/* Empty state when no thread selected and detail pane exists */}
        {!selectedThread && displayedThreads.length > 0 && (
          <div className="hidden flex-1 items-center justify-center text-gray-700 lg:flex">
            <div className="text-center">
              <svg className="mx-auto mb-3 h-12 w-12 opacity-20" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth={1}>
                <path strokeLinecap="round" strokeLinejoin="round" d="M21.75 9v.906a2.25 2.25 0 0 1-1.183 1.981l-6.478 3.488M2.25 9v.906a2.25 2.25 0 0 0 1.183 1.981l6.478 3.488m8.839 2.51-4.66-2.51m0 0-1.023-.55a2.25 2.25 0 0 0-2.134 0l-1.022.55m0 0-4.661 2.51m16.5 1.615a2.25 2.25 0 0 1-2.25 2.25h-15a2.25 2.25 0 0 1-2.25-2.25V8.844a2.25 2.25 0 0 1 1.183-1.981l7.5-4.039a2.25 2.25 0 0 1 2.134 0l7.5 4.039a2.25 2.25 0 0 1 1.183 1.98V19.5Z" />
              </svg>
              <p className="text-sm">Select a thread to read</p>
            </div>
          </div>
        )}
      </div>

      {/* Snooze modal */}
      <SnoozeModal
        open={snoozeThreadId !== null}
        threadSnippet={snoozeThread?.snippet}
        onSnooze={handleSnoozeConfirm}
        onClose={handleSnoozeClose}
      />
    </>
  )
}
