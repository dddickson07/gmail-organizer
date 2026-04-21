/**
 * SnoozeModal.tsx
 * Modal shown when the user presses `s` on a thread.
 *
 * Offers:
 *  - Quick options: Tomorrow morning, Next week, In 3 hours, Custom
 *  - Custom: free-text NLP input with live parsed preview
 *  - Confirm button → calls onSnooze with the resolved Date
 */

import React, { useState, useEffect, useRef, useCallback } from 'react'
import {
  parseSnoozeTime,
  formatSnoozeDate,
} from '../../../../src/snooze/natural-language-parser'

// ---------------------------------------------------------------------------
// Types
// ---------------------------------------------------------------------------

export interface SnoozeModalProps {
  /** Whether the modal is visible */
  open: boolean
  /** Subject or snippet for the thread being snoozed — shown for context */
  threadSnippet?: string
  /** Called with the chosen wake Date when user confirms */
  onSnooze: (until: Date, label: string) => void
  /** Called when user dismisses without snoozing */
  onClose: () => void
}

interface QuickOption {
  label: string
  description: string
  resolve: (now: Date) => Date
}

// ---------------------------------------------------------------------------
// Quick option definitions
// ---------------------------------------------------------------------------

function tomorrowMorning(now: Date): Date {
  const d = new Date(now)
  d.setDate(d.getDate() + 1)
  d.setHours(8, 0, 0, 0)
  return d
}

function nextWeek(now: Date): Date {
  // Next Monday at 9am
  const d = new Date(now)
  const dayOfWeek = d.getDay()
  const daysUntilMonday = dayOfWeek === 0 ? 1 : 8 - dayOfWeek
  d.setDate(d.getDate() + daysUntilMonday)
  d.setHours(9, 0, 0, 0)
  return d
}

function inThreeHours(now: Date): Date {
  return new Date(now.getTime() + 3 * 3600 * 1000)
}

function thisEvening(now: Date): Date {
  const d = new Date(now)
  d.setHours(18, 0, 0, 0)
  // If it's already past 6pm, use tomorrow evening
  if (d <= now) d.setDate(d.getDate() + 1)
  return d
}

const QUICK_OPTIONS: QuickOption[] = [
  {
    label: 'Tomorrow morning',
    description: '',
    resolve: tomorrowMorning,
  },
  {
    label: 'This evening',
    description: '',
    resolve: thisEvening,
  },
  {
    label: 'In 3 hours',
    description: '',
    resolve: inThreeHours,
  },
  {
    label: 'Next week',
    description: '',
    resolve: nextWeek,
  },
]

// ---------------------------------------------------------------------------
// SnoozeModal
// ---------------------------------------------------------------------------

export const SnoozeModal: React.FC<SnoozeModalProps> = ({
  open,
  threadSnippet,
  onSnooze,
  onClose,
}) => {
  const [mode, setMode] = useState<'quick' | 'custom'>('quick')
  const [selected, setSelected] = useState<number | null>(null)
  const [customInput, setCustomInput] = useState('')
  const [parsedDate, setParsedDate] = useState<Date | null>(null)
  const [parseError, setParseError] = useState(false)
  const inputRef = useRef<HTMLInputElement>(null)

  // Enrich quick option descriptions with live dates
  const now = new Date()
  const enrichedOptions = QUICK_OPTIONS.map((opt) => ({
    ...opt,
    resolvedDate: opt.resolve(now),
    description: formatSnoozeDate(opt.resolve(now)),
  }))

  // Parse custom input live
  useEffect(() => {
    if (mode !== 'custom' || !customInput.trim()) {
      setParsedDate(null)
      setParseError(false)
      return
    }
    const result = parseSnoozeTime(customInput, new Date())
    if (result) {
      setParsedDate(result)
      setParseError(false)
    } else {
      setParsedDate(null)
      setParseError(customInput.length > 3)
    }
  }, [customInput, mode])

  // Focus input when custom mode opens
  useEffect(() => {
    if (mode === 'custom') {
      setTimeout(() => inputRef.current?.focus(), 50)
    }
  }, [mode])

  // ESC key handler
  useEffect(() => {
    function handleKey(e: KeyboardEvent) {
      if (!open) return
      if (e.key === 'Escape') onClose()
    }
    window.addEventListener('keydown', handleKey)
    return () => window.removeEventListener('keydown', handleKey)
  }, [open, onClose])

  // ---------------------------------------------------------------------------
  // Handlers
  // ---------------------------------------------------------------------------

  function handleConfirm() {
    const now = new Date()

    if (mode === 'custom') {
      if (!parsedDate) return
      onSnooze(parsedDate, customInput || formatSnoozeDate(parsedDate))
    } else {
      if (selected === null) return
      const opt = enrichedOptions[selected]
      onSnooze(opt.resolvedDate, opt.label)
    }
    // Reset
    setSelected(null)
    setCustomInput('')
    setMode('quick')
  }

  const canConfirm =
    mode === 'custom' ? !!parsedDate : selected !== null

  if (!open) return null

  // ---------------------------------------------------------------------------
  // Render
  // ---------------------------------------------------------------------------

  return (
    <>
      {/* Backdrop */}
      <div
        className="fixed inset-0 bg-black/30 z-50 flex items-center justify-center"
        onClick={onClose}
      >
        {/* Modal */}
        <div
          className="
            bg-white rounded-2xl shadow-2xl
            w-full max-w-sm mx-4
            overflow-hidden
          "
          onClick={(e) => e.stopPropagation()}
          role="dialog"
          aria-modal="true"
          aria-label="Snooze email"
        >
          {/* Header */}
          <div className="px-5 pt-5 pb-3 border-b border-neutral-100">
            <div className="flex items-center justify-between mb-1">
              <h2 className="font-semibold text-neutral-800 text-base">Snooze</h2>
              <button
                onClick={onClose}
                className="text-neutral-400 hover:text-neutral-700 text-xl leading-none"
                aria-label="Close"
              >
                ×
              </button>
            </div>
            {threadSnippet && (
              <p className="text-xs text-neutral-400 truncate">"{threadSnippet}"</p>
            )}
          </div>

          <div className="px-5 py-4">
            {/* Mode tabs */}
            <div className="flex bg-neutral-100 rounded-lg p-0.5 mb-4">
              {(['quick', 'custom'] as const).map((m) => (
                <button
                  key={m}
                  className={`
                    flex-1 py-1.5 text-xs font-medium rounded-md transition-colors
                    ${mode === m
                      ? 'bg-white text-neutral-800 shadow-sm'
                      : 'text-neutral-500 hover:text-neutral-700'
                    }
                  `}
                  onClick={() => { setMode(m); setSelected(null) }}
                >
                  {m === 'quick' ? 'Quick pick' : 'Custom'}
                </button>
              ))}
            </div>

            {/* Quick options */}
            {mode === 'quick' && (
              <div className="grid grid-cols-2 gap-2">
                {enrichedOptions.map((opt, i) => (
                  <button
                    key={opt.label}
                    className={`
                      px-3 py-3 rounded-xl text-left transition-colors
                      border
                      ${selected === i
                        ? 'border-blue-500 bg-blue-50'
                        : 'border-neutral-200 hover:border-neutral-300 hover:bg-neutral-50'
                      }
                    `}
                    onClick={() => setSelected(i)}
                  >
                    <p className="text-sm font-medium text-neutral-800">{opt.label}</p>
                    <p className="text-xs text-neutral-400 mt-0.5">{opt.description}</p>
                  </button>
                ))}
              </div>
            )}

            {/* Custom NLP input */}
            {mode === 'custom' && (
              <div className="space-y-3">
                <div>
                  <input
                    ref={inputRef}
                    className={`
                      w-full px-3 py-2.5 rounded-lg border text-sm outline-none
                      ${parseError
                        ? 'border-red-300 focus:border-red-400 bg-red-50'
                        : parsedDate
                          ? 'border-green-300 focus:border-green-400 bg-green-50'
                          : 'border-neutral-300 focus:border-blue-400 bg-white'
                      }
                    `}
                    value={customInput}
                    onChange={(e) => setCustomInput(e.target.value)}
                    onKeyDown={(e) => {
                      if (e.key === 'Enter' && canConfirm) handleConfirm()
                    }}
                    placeholder='e.g. "next Friday at 9am", "in 3 hours"'
                  />
                  {/* Suggestions */}
                  {!customInput && (
                    <div className="flex flex-wrap gap-1.5 mt-2">
                      {['tomorrow', 'next Monday', 'in 3 hours', 'Friday morning'].map(
                        (hint) => (
                          <button
                            key={hint}
                            className="text-xs text-neutral-500 bg-neutral-100 hover:bg-neutral-200 px-2 py-1 rounded-full"
                            onClick={() => setCustomInput(hint)}
                          >
                            {hint}
                          </button>
                        )
                      )}
                    </div>
                  )}
                </div>

                {/* Parsed preview */}
                {parsedDate && (
                  <div className="flex items-center gap-2 px-3 py-2 bg-green-50 border border-green-200 rounded-lg">
                    <span className="text-green-600 text-sm">✓</span>
                    <p className="text-sm text-green-800 font-medium">
                      {formatSnoozeDate(parsedDate)}
                    </p>
                  </div>
                )}
                {parseError && (
                  <p className="text-xs text-red-500 px-1">
                    Could not parse — try "tomorrow morning" or "in 2 hours"
                  </p>
                )}
              </div>
            )}
          </div>

          {/* Footer */}
          <div className="px-5 pb-5 flex items-center gap-2">
            <button
              className="
                flex-1 py-2.5 bg-blue-600 text-white
                rounded-xl text-sm font-medium
                hover:bg-blue-700
                disabled:opacity-40
                transition-colors
              "
              disabled={!canConfirm}
              onClick={handleConfirm}
            >
              Snooze
            </button>
            <button
              className="
                px-4 py-2.5 text-sm text-neutral-500
                hover:bg-neutral-100 rounded-xl
              "
              onClick={onClose}
            >
              Cancel
            </button>
          </div>
        </div>
      </div>
    </>
  )
}

export default SnoozeModal
