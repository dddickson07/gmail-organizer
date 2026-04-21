/**
 * SettingsView.tsx
 * Full settings panel for the Sync desktop app.
 *
 * Sections:
 *  1. API Keys — Anthropic, Gemini (show/hide toggle)
 *  2. Writing Style — tone dropdown, length preference
 *  3. Recruiting Sheet — Google Sheet ID + sheet name
 *  4. Memory Management — list + delete individual memories
 *  5. Account — logged-in email, logout button
 */

import React, { useState } from 'react'

// ---------------------------------------------------------------------------
// Types
// ---------------------------------------------------------------------------

export interface Memory {
  id: string
  content: string
  createdAt: string
  tags?: string[]
}

export interface SettingsViewProps {
  /** Current settings values */
  settings: AppSettings
  /** Memories stored for this account */
  memories: Memory[]
  /** Logged-in Google account email */
  accountEmail: string
  /** Persist changed settings */
  onSave: (updated: AppSettings) => Promise<void>
  /** Delete a single memory by id */
  onDeleteMemory: (id: string) => Promise<void>
  /** Log the user out */
  onLogout: () => Promise<void>
}

export interface AppSettings {
  anthropicApiKey: string
  geminiApiKey: string
  writingTone: 'formal' | 'casual' | 'friendly'
  writingLength: 'short' | 'medium' | 'long'
  recruitingSheetId: string
  recruitingSheetName: string
}

// ---------------------------------------------------------------------------
// Section wrapper
// ---------------------------------------------------------------------------

const Section: React.FC<{ title: string; children: React.ReactNode }> = ({
  title,
  children,
}) => (
  <section className="mb-8">
    <h2 className="text-xs font-semibold text-neutral-400 uppercase tracking-widest mb-3">
      {title}
    </h2>
    <div className="bg-white border border-neutral-200 rounded-xl overflow-hidden divide-y divide-neutral-100">
      {children}
    </div>
  </section>
)

// ---------------------------------------------------------------------------
// Form row helpers
// ---------------------------------------------------------------------------

interface RowProps {
  label: string
  hint?: string
  children: React.ReactNode
}

const Row: React.FC<RowProps> = ({ label, hint, children }) => (
  <div className="flex items-center gap-4 px-4 py-3">
    <div className="w-44 shrink-0">
      <p className="text-sm font-medium text-neutral-700">{label}</p>
      {hint && <p className="text-xs text-neutral-400 mt-0.5">{hint}</p>}
    </div>
    <div className="flex-1">{children}</div>
  </div>
)

// ---------------------------------------------------------------------------
// Secret input (show / hide toggle)
// ---------------------------------------------------------------------------

interface SecretInputProps {
  value: string
  onChange: (v: string) => void
  placeholder?: string
}

const SecretInput: React.FC<SecretInputProps> = ({ value, onChange, placeholder }) => {
  const [visible, setVisible] = useState(false)
  return (
    <div className="flex items-center gap-2">
      <input
        type={visible ? 'text' : 'password'}
        className="
          flex-1 px-3 py-1.5 rounded-lg border border-neutral-300
          text-sm font-mono outline-none
          focus:border-blue-400
          bg-neutral-50
        "
        value={value}
        onChange={(e) => onChange(e.target.value)}
        placeholder={placeholder ?? 'sk-…'}
        autoComplete="off"
        spellCheck={false}
      />
      <button
        type="button"
        className="text-neutral-400 hover:text-neutral-700 text-sm px-1"
        onClick={() => setVisible((v) => !v)}
        aria-label={visible ? 'Hide key' : 'Show key'}
      >
        {visible ? '🙈' : '👁'}
      </button>
    </div>
  )
}

// ---------------------------------------------------------------------------
// Memory item row
// ---------------------------------------------------------------------------

interface MemoryItemProps {
  memory: Memory
  onDelete: (id: string) => void
}

const MemoryItem: React.FC<MemoryItemProps> = ({ memory, onDelete }) => {
  const [confirming, setConfirming] = useState(false)
  const date = new Date(memory.createdAt).toLocaleDateString(undefined, {
    month: 'short',
    day: 'numeric',
  })

  return (
    <div className="flex items-start gap-3 px-4 py-3 group">
      <div className="flex-1 min-w-0">
        <p className="text-sm text-neutral-700 line-clamp-2">{memory.content}</p>
        <p className="text-xs text-neutral-400 mt-0.5">{date}</p>
      </div>
      <div className="shrink-0">
        {confirming ? (
          <div className="flex items-center gap-1.5">
            <button
              className="text-xs text-red-600 font-medium hover:underline"
              onClick={() => onDelete(memory.id)}
            >
              Delete
            </button>
            <button
              className="text-xs text-neutral-400 hover:text-neutral-600"
              onClick={() => setConfirming(false)}
            >
              Cancel
            </button>
          </div>
        ) : (
          <button
            className="
              opacity-0 group-hover:opacity-100 transition-opacity
              text-xs text-neutral-400 hover:text-red-500
              px-2 py-1
            "
            onClick={() => setConfirming(true)}
            aria-label="Delete memory"
          >
            Delete
          </button>
        )}
      </div>
    </div>
  )
}

// ---------------------------------------------------------------------------
// SettingsView
// ---------------------------------------------------------------------------

export const SettingsView: React.FC<SettingsViewProps> = ({
  settings: initialSettings,
  memories,
  accountEmail,
  onSave,
  onDeleteMemory,
  onLogout,
}) => {
  const [settings, setSettings] = useState<AppSettings>(initialSettings)
  const [isDirty, setIsDirty] = useState(false)
  const [isSaving, setIsSaving] = useState(false)
  const [saveSuccess, setSaveSuccess] = useState(false)
  const [isLoggingOut, setIsLoggingOut] = useState(false)
  const [deletingMemoryId, setDeletingMemoryId] = useState<string | null>(null)

  function update<K extends keyof AppSettings>(key: K, value: AppSettings[K]) {
    setSettings((prev) => ({ ...prev, [key]: value }))
    setIsDirty(true)
    setSaveSuccess(false)
  }

  async function handleSave() {
    setIsSaving(true)
    try {
      await onSave(settings)
      setIsDirty(false)
      setSaveSuccess(true)
      setTimeout(() => setSaveSuccess(false), 2000)
    } finally {
      setIsSaving(false)
    }
  }

  async function handleDeleteMemory(id: string) {
    setDeletingMemoryId(id)
    try {
      await onDeleteMemory(id)
    } finally {
      setDeletingMemoryId(null)
    }
  }

  async function handleLogout() {
    setIsLoggingOut(true)
    try {
      await onLogout()
    } finally {
      setIsLoggingOut(false)
    }
  }

  // ---------------------------------------------------------------------------
  // Render
  // ---------------------------------------------------------------------------

  return (
    <div className="max-w-2xl mx-auto px-6 py-8 overflow-y-auto h-full">
      {/* Page header */}
      <div className="flex items-center justify-between mb-8">
        <h1 className="text-xl font-bold text-neutral-900">Settings</h1>
        <button
          className="
            px-4 py-2 bg-blue-600 text-white rounded-lg text-sm font-medium
            hover:bg-blue-700 disabled:opacity-40
            transition-colors
          "
          disabled={!isDirty || isSaving}
          onClick={handleSave}
        >
          {isSaving ? 'Saving…' : saveSuccess ? '✓ Saved' : 'Save changes'}
        </button>
      </div>

      {/* 1. API Keys */}
      <Section title="API Keys">
        <Row label="Anthropic" hint="Used for AI drafts + chat">
          <SecretInput
            value={settings.anthropicApiKey}
            onChange={(v) => update('anthropicApiKey', v)}
            placeholder="sk-ant-…"
          />
        </Row>
        <Row label="Gemini" hint="Optional fallback provider">
          <SecretInput
            value={settings.geminiApiKey}
            onChange={(v) => update('geminiApiKey', v)}
            placeholder="AIza…"
          />
        </Row>
      </Section>

      {/* 2. Writing Style */}
      <Section title="Writing Style">
        <Row label="Tone" hint="Applied to all AI drafts">
          <select
            className="
              px-3 py-1.5 rounded-lg border border-neutral-300
              text-sm outline-none focus:border-blue-400
              bg-neutral-50 cursor-pointer
            "
            value={settings.writingTone}
            onChange={(e) =>
              update('writingTone', e.target.value as AppSettings['writingTone'])
            }
          >
            <option value="formal">Formal</option>
            <option value="casual">Casual</option>
            <option value="friendly">Friendly</option>
          </select>
        </Row>
        <Row label="Reply length" hint="Target length for generated replies">
          <div className="flex gap-2">
            {(['short', 'medium', 'long'] as const).map((l) => (
              <button
                key={l}
                className={`
                  px-3 py-1.5 rounded-lg border text-sm capitalize transition-colors
                  ${settings.writingLength === l
                    ? 'border-blue-500 bg-blue-50 text-blue-700 font-medium'
                    : 'border-neutral-300 text-neutral-600 hover:bg-neutral-50'
                  }
                `}
                onClick={() => update('writingLength', l)}
              >
                {l}
              </button>
            ))}
          </div>
        </Row>
      </Section>

      {/* 3. Recruiting Sheet */}
      <Section title="Recruiting Sheet">
        <Row label="Sheet ID" hint="From the Google Sheets URL">
          <input
            className="
              w-full px-3 py-1.5 rounded-lg border border-neutral-300
              text-sm font-mono outline-none focus:border-blue-400
              bg-neutral-50
            "
            value={settings.recruitingSheetId}
            onChange={(e) => update('recruitingSheetId', e.target.value)}
            placeholder="1BxiMVs0XRA5nFMdKvBdBZjgmUUqptlbs74OgVE2upms"
            spellCheck={false}
          />
        </Row>
        <Row label="Sheet name" hint="Tab name inside the spreadsheet">
          <input
            className="
              w-full px-3 py-1.5 rounded-lg border border-neutral-300
              text-sm outline-none focus:border-blue-400
              bg-neutral-50
            "
            value={settings.recruitingSheetName}
            onChange={(e) => update('recruitingSheetName', e.target.value)}
            placeholder="Candidates"
          />
        </Row>
      </Section>

      {/* 4. Memory */}
      <Section title="Memory">
        {memories.length === 0 ? (
          <div className="px-4 py-6 text-center text-sm text-neutral-400">
            No memories stored yet. The AI will remember things you ask it to.
          </div>
        ) : (
          memories.map((mem) => (
            <MemoryItem
              key={mem.id}
              memory={mem}
              onDelete={handleDeleteMemory}
            />
          ))
        )}
      </Section>

      {/* 5. Account */}
      <Section title="Account">
        <Row label="Signed in as">
          <p className="text-sm text-neutral-800 font-medium">{accountEmail}</p>
        </Row>
        <div className="px-4 py-3">
          <button
            className="
              px-4 py-2 text-sm text-red-600 font-medium
              border border-red-200 rounded-lg
              hover:bg-red-50
              disabled:opacity-50
              transition-colors
            "
            onClick={handleLogout}
            disabled={isLoggingOut}
          >
            {isLoggingOut ? 'Signing out…' : 'Sign out'}
          </button>
        </div>
      </Section>
    </div>
  )
}

export default SettingsView
