/**
 * ComposeView.tsx
 * Full compose panel for the Sync desktop app.
 *
 * Features:
 *  - To / CC / BCC fields with contact autocomplete
 *  - Subject line
 *  - Rich-text body (textarea for MVP, ready to swap for Tiptap)
 *  - "Use AI Draft" — loads the pre-generated draft for this thread
 *  - "Refine with AI" — inline chat input for quick adjustments
 *  - Send with confirmation dialog
 *  - "Send later" — opens the SnoozeTimePicker for scheduled send
 */

import React, { useState, useCallback, useRef, useEffect } from 'react'

// ---------------------------------------------------------------------------
// Domain types (mirrored locally; replace with shared types once available)
// ---------------------------------------------------------------------------

export interface Contact {
  email: string
  name?: string
}

export interface StoredDraft {
  threadId: string
  body: string
  summary: string
  generatedAt: string
  viewed: boolean
}

export interface ComposeViewProps {
  /** The Gmail threadId this compose is a reply to (undefined for new mail) */
  threadId?: string
  /** Pre-populated To address */
  initialTo?: string
  /** Pre-populated subject */
  initialSubject?: string
  /** Pre-populated body */
  initialBody?: string
  /** Contacts for autocomplete */
  contacts?: Contact[]
  /** If a background draft exists for this thread, pass it here */
  pendingDraft?: StoredDraft | null
  /** Called when the user sends the email */
  onSend: (payload: SendPayload) => Promise<void>
  /** Called when the compose panel is dismissed */
  onClose: () => void
  /** Called when the user schedules a send — passes the wake Date back */
  onScheduleSend?: (payload: SendPayload, sendAt: Date) => Promise<void>
  /** Called when the AI refine endpoint is invoked */
  onRefine?: (currentBody: string, instruction: string) => Promise<string>
  /** Called when the user clicks "Use AI Draft" */
  onMarkDraftViewed?: (threadId: string) => void
}

export interface SendPayload {
  to: string[]
  cc: string[]
  bcc: string[]
  subject: string
  body: string
}

// ---------------------------------------------------------------------------
// Address-chip input
// ---------------------------------------------------------------------------

interface AddressFieldProps {
  label: string
  addresses: string[]
  onAdd: (addr: string) => void
  onRemove: (addr: string) => void
  contacts: Contact[]
  placeholder?: string
}

const AddressField: React.FC<AddressFieldProps> = ({
  label,
  addresses,
  onAdd,
  onRemove,
  contacts,
  placeholder = 'Add address…',
}) => {
  const [input, setInput] = useState('')
  const [suggestions, setSuggestions] = useState<Contact[]>([])

  function handleInput(val: string) {
    setInput(val)
    if (val.length > 1) {
      const lower = val.toLowerCase()
      setSuggestions(
        contacts
          .filter(
            (c) =>
              c.email.toLowerCase().includes(lower) ||
              c.name?.toLowerCase().includes(lower)
          )
          .slice(0, 6)
      )
    } else {
      setSuggestions([])
    }
  }

  function commit(value: string) {
    const trimmed = value.trim()
    if (trimmed && !addresses.includes(trimmed)) {
      onAdd(trimmed)
    }
    setInput('')
    setSuggestions([])
  }

  function handleKeyDown(e: React.KeyboardEvent<HTMLInputElement>) {
    if (e.key === 'Enter' || e.key === ',') {
      e.preventDefault()
      commit(input)
    } else if (e.key === 'Backspace' && input === '' && addresses.length > 0) {
      onRemove(addresses[addresses.length - 1])
    }
  }

  return (
    <div className="flex items-start gap-2 py-1.5 border-b border-neutral-200">
      <span className="text-xs text-neutral-400 w-8 shrink-0 pt-1.5">{label}</span>
      <div className="flex flex-wrap gap-1 flex-1 relative">
        {addresses.map((addr) => (
          <span
            key={addr}
            className="
              inline-flex items-center gap-1
              px-2 py-0.5 rounded-full
              bg-neutral-100 text-neutral-700
              text-xs
            "
          >
            {addr}
            <button
              onClick={() => onRemove(addr)}
              className="text-neutral-400 hover:text-neutral-700 leading-none"
              aria-label={`Remove ${addr}`}
            >
              ×
            </button>
          </span>
        ))}
        <input
          className="flex-1 min-w-32 text-sm outline-none bg-transparent"
          value={input}
          onChange={(e) => handleInput(e.target.value)}
          onKeyDown={handleKeyDown}
          onBlur={() => { if (input) commit(input) }}
          placeholder={addresses.length === 0 ? placeholder : ''}
        />
        {suggestions.length > 0 && (
          <ul className="
            absolute top-full left-0 z-50
            bg-white border border-neutral-200 rounded-lg shadow-lg
            w-72 max-h-48 overflow-y-auto
            text-sm
          ">
            {suggestions.map((c) => (
              <li key={c.email}>
                <button
                  className="w-full text-left px-3 py-2 hover:bg-neutral-50"
                  onMouseDown={(e) => {
                    e.preventDefault()
                    commit(c.email)
                  }}
                >
                  {c.name && (
                    <span className="font-medium text-neutral-800">{c.name} </span>
                  )}
                  <span className="text-neutral-500">{c.email}</span>
                </button>
              </li>
            ))}
          </ul>
        )}
      </div>
    </div>
  )
}

// ---------------------------------------------------------------------------
// Refine panel (inline AI chat)
// ---------------------------------------------------------------------------

interface RefinePanelProps {
  onSubmit: (instruction: string) => void
  isLoading: boolean
  onClose: () => void
}

const RefinePanel: React.FC<RefinePanelProps> = ({ onSubmit, isLoading, onClose }) => {
  const [instruction, setInstruction] = useState('')

  return (
    <div className="flex items-center gap-2 p-2 bg-violet-50 border border-violet-200 rounded-lg">
      <span className="text-violet-500 text-sm shrink-0">✨</span>
      <input
        autoFocus
        className="flex-1 text-sm outline-none bg-transparent placeholder-violet-300"
        placeholder='e.g. "Make it shorter", "More formal", "Add a P.S."'
        value={instruction}
        onChange={(e) => setInstruction(e.target.value)}
        onKeyDown={(e) => {
          if (e.key === 'Enter' && instruction.trim()) {
            onSubmit(instruction.trim())
            setInstruction('')
          } else if (e.key === 'Escape') {
            onClose()
          }
        }}
        disabled={isLoading}
      />
      <button
        className="text-xs text-violet-600 hover:text-violet-800 px-2 py-1 rounded"
        disabled={!instruction.trim() || isLoading}
        onClick={() => {
          if (instruction.trim()) {
            onSubmit(instruction.trim())
            setInstruction('')
          }
        }}
      >
        {isLoading ? '…' : 'Refine'}
      </button>
      <button
        className="text-neutral-400 hover:text-neutral-600 text-sm"
        onClick={onClose}
        aria-label="Close refine panel"
      >
        ×
      </button>
    </div>
  )
}

// ---------------------------------------------------------------------------
// Send-later picker (minimal inline date picker)
// ---------------------------------------------------------------------------

interface SendLaterPickerProps {
  onConfirm: (date: Date) => void
  onCancel: () => void
}

const SendLaterPicker: React.FC<SendLaterPickerProps> = ({ onConfirm, onCancel }) => {
  const [value, setValue] = useState('')

  return (
    <div className="flex items-center gap-2 p-2 bg-amber-50 border border-amber-200 rounded-lg text-sm">
      <span className="text-amber-500 shrink-0">🕐</span>
      <input
        autoFocus
        type="datetime-local"
        className="flex-1 outline-none bg-transparent text-neutral-700"
        value={value}
        onChange={(e) => setValue(e.target.value)}
      />
      <button
        className="px-2 py-1 bg-amber-500 text-white rounded text-xs hover:bg-amber-600 disabled:opacity-40"
        disabled={!value}
        onClick={() => value && onConfirm(new Date(value))}
      >
        Schedule
      </button>
      <button
        className="text-neutral-400 hover:text-neutral-600"
        onClick={onCancel}
      >
        ×
      </button>
    </div>
  )
}

// ---------------------------------------------------------------------------
// ComposeView
// ---------------------------------------------------------------------------

export const ComposeView: React.FC<ComposeViewProps> = ({
  threadId,
  initialTo = '',
  initialSubject = '',
  initialBody = '',
  contacts = [],
  pendingDraft = null,
  onSend,
  onClose,
  onScheduleSend,
  onRefine,
  onMarkDraftViewed,
}) => {
  const [to, setTo] = useState<string[]>(initialTo ? [initialTo] : [])
  const [cc, setCc] = useState<string[]>([])
  const [bcc, setBcc] = useState<string[]>([])
  const [showCc, setShowCc] = useState(false)
  const [showBcc, setShowBcc] = useState(false)
  const [subject, setSubject] = useState(initialSubject)
  const [body, setBody] = useState(initialBody)

  // AI draft state
  const [draftLoaded, setDraftLoaded] = useState(false)
  const [showRefine, setShowRefine] = useState(false)
  const [isRefining, setIsRefining] = useState(false)

  // Send state
  const [isSending, setIsSending] = useState(false)
  const [showSendConfirm, setShowSendConfirm] = useState(false)
  const [showSendLater, setShowSendLater] = useState(false)

  const bodyRef = useRef<HTMLTextAreaElement>(null)

  // Auto-grow textarea
  useEffect(() => {
    const el = bodyRef.current
    if (!el) return
    el.style.height = 'auto'
    el.style.height = `${el.scrollHeight}px`
  }, [body])

  // ---------------------------------------------------------------------------
  // Handlers
  // ---------------------------------------------------------------------------

  function loadAIDraft() {
    if (!pendingDraft) return
    setBody(pendingDraft.body)
    setDraftLoaded(true)
    if (threadId) onMarkDraftViewed?.(threadId)
  }

  async function handleRefine(instruction: string) {
    if (!onRefine) return
    setIsRefining(true)
    try {
      const refined = await onRefine(body, instruction)
      setBody(refined)
    } finally {
      setIsRefining(false)
    }
  }

  function buildPayload(): SendPayload {
    return { to, cc, bcc, subject, body }
  }

  async function handleSend() {
    setIsSending(true)
    try {
      await onSend(buildPayload())
      onClose()
    } finally {
      setIsSending(false)
      setShowSendConfirm(false)
    }
  }

  async function handleScheduleSend(sendAt: Date) {
    if (!onScheduleSend) return
    setIsSending(true)
    try {
      await onScheduleSend(buildPayload(), sendAt)
      onClose()
    } finally {
      setIsSending(false)
      setShowSendLater(false)
    }
  }

  // ---------------------------------------------------------------------------
  // Render
  // ---------------------------------------------------------------------------

  return (
    <div className="
      flex flex-col
      bg-white rounded-xl shadow-2xl
      w-full max-w-2xl
      border border-neutral-200
      overflow-hidden
    ">
      {/* Header */}
      <div className="flex items-center justify-between px-4 py-3 border-b border-neutral-200 bg-neutral-50">
        <h2 className="text-sm font-semibold text-neutral-700">
          {threadId ? 'Reply' : 'New Message'}
        </h2>
        <div className="flex items-center gap-2">
          {!showCc && (
            <button
              className="text-xs text-neutral-400 hover:text-neutral-600"
              onClick={() => setShowCc(true)}
            >
              CC
            </button>
          )}
          {!showBcc && (
            <button
              className="text-xs text-neutral-400 hover:text-neutral-600"
              onClick={() => setShowBcc(true)}
            >
              BCC
            </button>
          )}
          <button
            onClick={onClose}
            className="text-neutral-400 hover:text-neutral-700 text-lg leading-none"
            aria-label="Close compose"
          >
            ×
          </button>
        </div>
      </div>

      {/* Address fields */}
      <div className="px-4 pt-1">
        <AddressField
          label="To"
          addresses={to}
          onAdd={(a) => setTo((p) => [...p, a])}
          onRemove={(a) => setTo((p) => p.filter((x) => x !== a))}
          contacts={contacts}
        />
        {showCc && (
          <AddressField
            label="CC"
            addresses={cc}
            onAdd={(a) => setCc((p) => [...p, a])}
            onRemove={(a) => setCc((p) => p.filter((x) => x !== a))}
            contacts={contacts}
          />
        )}
        {showBcc && (
          <AddressField
            label="BCC"
            addresses={bcc}
            onAdd={(a) => setBcc((p) => [...p, a])}
            onRemove={(a) => setBcc((p) => p.filter((x) => x !== a))}
            contacts={contacts}
          />
        )}

        {/* Subject */}
        <div className="flex items-center gap-2 py-1.5 border-b border-neutral-200">
          <span className="text-xs text-neutral-400 w-8 shrink-0">Sub</span>
          <input
            className="flex-1 text-sm outline-none"
            value={subject}
            onChange={(e) => setSubject(e.target.value)}
            placeholder="Subject"
          />
        </div>
      </div>

      {/* AI Draft banner */}
      {pendingDraft && !draftLoaded && (
        <div className="mx-4 mt-3 flex items-center justify-between gap-2 px-3 py-2 bg-violet-50 border border-violet-200 rounded-lg">
          <div className="flex items-center gap-2">
            <span className="text-violet-500">✨</span>
            <div>
              <p className="text-xs font-medium text-violet-700">AI draft ready</p>
              <p className="text-xs text-violet-500 line-clamp-1">{pendingDraft.summary}</p>
            </div>
          </div>
          <button
            onClick={loadAIDraft}
            className="shrink-0 text-xs font-medium px-3 py-1 bg-violet-600 text-white rounded-lg hover:bg-violet-700"
          >
            Use draft
          </button>
        </div>
      )}

      {/* Body */}
      <div className="px-4 pt-3 pb-2 flex-1">
        <textarea
          ref={bodyRef}
          className="
            w-full min-h-36 resize-none
            text-sm text-neutral-800
            outline-none
            placeholder-neutral-400
          "
          value={body}
          onChange={(e) => setBody(e.target.value)}
          placeholder="Write your message…"
          rows={6}
        />
      </div>

      {/* Refine panel */}
      {showRefine && (
        <div className="px-4 pb-2">
          <RefinePanel
            onSubmit={handleRefine}
            isLoading={isRefining}
            onClose={() => setShowRefine(false)}
          />
        </div>
      )}

      {/* Send-later picker */}
      {showSendLater && (
        <div className="px-4 pb-2">
          <SendLaterPicker
            onConfirm={handleScheduleSend}
            onCancel={() => setShowSendLater(false)}
          />
        </div>
      )}

      {/* Send confirmation */}
      {showSendConfirm && (
        <div className="mx-4 mb-3 p-3 bg-neutral-50 border border-neutral-200 rounded-lg text-sm">
          <p className="font-medium text-neutral-700 mb-2">
            Send this email to {to.join(', ')}?
          </p>
          <div className="flex gap-2">
            <button
              className="px-4 py-1.5 bg-blue-600 text-white rounded-lg text-xs font-medium hover:bg-blue-700 disabled:opacity-50"
              onClick={handleSend}
              disabled={isSending}
            >
              {isSending ? 'Sending…' : 'Confirm Send'}
            </button>
            <button
              className="px-4 py-1.5 text-neutral-600 hover:text-neutral-800 text-xs"
              onClick={() => setShowSendConfirm(false)}
            >
              Cancel
            </button>
          </div>
        </div>
      )}

      {/* Toolbar */}
      <div className="px-4 py-3 border-t border-neutral-200 flex items-center gap-2">
        {/* Send button */}
        <button
          className="
            px-4 py-2 bg-blue-600 text-white
            rounded-lg text-sm font-medium
            hover:bg-blue-700
            disabled:opacity-50
            flex items-center gap-1
          "
          disabled={to.length === 0 || isSending}
          onClick={() => setShowSendConfirm(true)}
        >
          Send
        </button>

        {/* Send later */}
        {onScheduleSend && (
          <button
            className="px-3 py-2 text-sm text-neutral-600 hover:text-neutral-800 hover:bg-neutral-100 rounded-lg"
            onClick={() => {
              setShowSendLater(true)
              setShowSendConfirm(false)
            }}
            title="Schedule send"
          >
            🕐
          </button>
        )}

        <div className="flex-1" />

        {/* AI actions */}
        {draftLoaded && onRefine && (
          <button
            className="
              inline-flex items-center gap-1.5
              px-3 py-2
              text-xs text-violet-700
              bg-violet-50 hover:bg-violet-100
              border border-violet-200
              rounded-lg
            "
            onClick={() => setShowRefine((s) => !s)}
          >
            <span>✨</span>
            Refine with AI
          </button>
        )}
      </div>
    </div>
  )
}

export default ComposeView
