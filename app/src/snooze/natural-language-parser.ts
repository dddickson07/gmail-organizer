/**
 * natural-language-parser.ts
 * Parse human-readable snooze time expressions into Date objects.
 *
 * Handles: "tomorrow", "next Monday", "in 3 hours", "in 30 minutes",
 *          "Friday morning", "next week", "tonight", "this evening",
 *          "next Friday at 9am", "in 2 days"
 *
 * Uses regex + date arithmetic — no LLM needed.
 */

// ---------------------------------------------------------------------------
// Day-of-week helpers
// ---------------------------------------------------------------------------

const DAY_NAMES = ['sunday', 'monday', 'tuesday', 'wednesday', 'thursday', 'friday', 'saturday']

/**
 * Return a new Date set to the *next* occurrence of `targetDow` (0=Sun…6=Sat)
 * after `now`. If `targetDow` equals today's dow, adds 7 days ("next Sunday").
 */
function nextWeekday(now: Date, targetDow: number): Date {
  const d = new Date(now)
  const todayDow = d.getDay()
  let diff = targetDow - todayDow
  if (diff <= 0) diff += 7
  d.setDate(d.getDate() + diff)
  return d
}

/**
 * Set the time portion of a Date and return the modified copy.
 */
function withTime(date: Date, hours: number, minutes: number = 0): Date {
  const d = new Date(date)
  d.setHours(hours, minutes, 0, 0)
  return d
}

// ---------------------------------------------------------------------------
// Named time-of-day slots
// ---------------------------------------------------------------------------

const TOD_MAP: Record<string, number> = {
  morning: 8,
  afternoon: 13,
  evening: 18,
  tonight: 20,
  night: 20,
  noon: 12,
  midnight: 0,
}

/** Parse "9am", "3pm", "14:30" → { hours, minutes } | null */
function parseClock(s: string): { hours: number; minutes: number } | null {
  // 12-hour format: "9am", "10:30am", "3pm"
  const ampm = /^(\d{1,2})(?::(\d{2}))?\s*(am|pm)$/i.exec(s)
  if (ampm) {
    let h = parseInt(ampm[1], 10)
    const m = ampm[2] ? parseInt(ampm[2], 10) : 0
    const meridiem = ampm[3].toLowerCase()
    if (meridiem === 'pm' && h < 12) h += 12
    if (meridiem === 'am' && h === 12) h = 0
    return { hours: h, minutes: m }
  }
  // 24-hour format: "14:30"
  const hhmm = /^(\d{1,2}):(\d{2})$/.exec(s)
  if (hhmm) {
    return { hours: parseInt(hhmm[1], 10), minutes: parseInt(hhmm[2], 10) }
  }
  return null
}

// ---------------------------------------------------------------------------
// Main parser
// ---------------------------------------------------------------------------

/**
 * Parse a free-text snooze expression relative to `now`.
 * Returns a `Date` or `null` when the input cannot be parsed.
 *
 * All returned dates are clamped to at least 1 minute in the future.
 */
export function parseSnoozeTime(input: string, now: Date): Date | null {
  const raw = input.trim().toLowerCase()

  // Helper: clamp to at least 1 minute from now
  function clamp(d: Date): Date {
    const minFuture = new Date(now.getTime() + 60_000)
    return d < minFuture ? minFuture : d
  }

  // --- "in N minutes/hours/days" ---
  const inMatch = /^in\s+(\d+)\s+(minute|minutes|min|hour|hours|hr|day|days)$/.exec(raw)
  if (inMatch) {
    const n = parseInt(inMatch[1], 10)
    const unit = inMatch[2]
    const ms =
      /min/.test(unit) ? n * 60_000
      : /hr|hour/.test(unit) ? n * 3_600_000
      : n * 86_400_000
    return clamp(new Date(now.getTime() + ms))
  }

  // --- "tomorrow [morning/afternoon/evening/at <time>]" ---
  const tomorrowMatch = /^tomorrow(?:\s+(morning|afternoon|evening|night|noon|midnight|at\s+\S+))?$/.exec(raw)
  if (tomorrowMatch) {
    const qualifier = tomorrowMatch[1] ?? 'morning'
    const tomorrow = new Date(now)
    tomorrow.setDate(tomorrow.getDate() + 1)
    const atMatch = /^at\s+(\S+)$/.exec(qualifier)
    if (atMatch) {
      const clock = parseClock(atMatch[1])
      if (clock) return clamp(withTime(tomorrow, clock.hours, clock.minutes))
    }
    const h = TOD_MAP[qualifier] ?? 8
    return clamp(withTime(tomorrow, h))
  }

  // --- "next week" → Monday of next week at 9am ---
  if (raw === 'next week') {
    const d = nextWeekday(now, 1) // Monday
    return clamp(withTime(d, 9))
  }

  // --- "tonight" / "this evening" ---
  if (raw === 'tonight' || raw === 'this evening') {
    return clamp(withTime(new Date(now), TOD_MAP.evening))
  }
  if (raw === 'this morning') {
    return clamp(withTime(new Date(now), TOD_MAP.morning))
  }
  if (raw === 'this afternoon') {
    return clamp(withTime(new Date(now), TOD_MAP.afternoon))
  }

  // --- "[next] <DayName> [morning/afternoon/at <time>]" ---
  const dayMatch =
    /^(next\s+)?(sunday|monday|tuesday|wednesday|thursday|friday|saturday)(?:\s+(morning|afternoon|evening|night|noon|midnight))?(?:\s+at\s+(\S+))?$/.exec(
      raw
    )
  if (dayMatch) {
    const forceNext = !!dayMatch[1]
    const dayName = dayMatch[2]
    const tod = dayMatch[3]
    const clockStr = dayMatch[4]

    const targetDow = DAY_NAMES.indexOf(dayName)
    let d = nextWeekday(now, targetDow)

    // If "next Monday" is specified and the next occurrence is only a few days
    // away, bump an extra week to respect the explicit "next" keyword.
    if (forceNext) {
      const todayDow = now.getDay()
      const diff = targetDow - todayDow
      if (diff > 0 && diff <= 6) {
        // The natural "next occurrence" lands this week — skip to the week after
        d.setDate(d.getDate() + 7)
      }
    }

    if (clockStr) {
      const clock = parseClock(clockStr)
      if (clock) return clamp(withTime(d, clock.hours, clock.minutes))
    }

    const h = tod ? TOD_MAP[tod] ?? 8 : 8
    return clamp(withTime(d, h))
  }

  // --- "<DayName> at <time>" (shorthand, no "next") ---
  const dayAtMatch = /^(sunday|monday|tuesday|wednesday|thursday|friday|saturday)\s+at\s+(\S+)$/.exec(raw)
  if (dayAtMatch) {
    const targetDow = DAY_NAMES.indexOf(dayAtMatch[1])
    const clock = parseClock(dayAtMatch[2])
    const d = nextWeekday(now, targetDow)
    if (clock) return clamp(withTime(d, clock.hours, clock.minutes))
    return clamp(withTime(d, 9))
  }

  // --- "Friday morning" / "Monday" (standalone day, treated as "this/next") ---
  const standaloneDay = /^(sunday|monday|tuesday|wednesday|thursday|friday|saturday)(?:\s+(morning|afternoon|evening|night))?$/.exec(raw)
  if (standaloneDay) {
    const targetDow = DAY_NAMES.indexOf(standaloneDay[1])
    const tod = standaloneDay[2]
    const d = nextWeekday(now, targetDow)
    const h = tod ? TOD_MAP[tod] ?? 8 : 8
    return clamp(withTime(d, h))
  }

  // No match
  return null
}

// ---------------------------------------------------------------------------
// Human-readable formatter
// ---------------------------------------------------------------------------

/**
 * Format a Date into a short human-readable label for the snooze preview.
 * e.g. "Thu Apr 24 at 9:00 AM"
 */
export function formatSnoozeDate(date: Date): string {
  const days = ['Sun', 'Mon', 'Tue', 'Wed', 'Thu', 'Fri', 'Sat']
  const months = ['Jan', 'Feb', 'Mar', 'Apr', 'May', 'Jun', 'Jul', 'Aug', 'Sep', 'Oct', 'Nov', 'Dec']

  const day = days[date.getDay()]
  const month = months[date.getMonth()]
  const dateNum = date.getDate()
  const hours = date.getHours()
  const minutes = date.getMinutes()
  const ampm = hours >= 12 ? 'PM' : 'AM'
  const displayHour = hours % 12 === 0 ? 12 : hours % 12
  const displayMinute = minutes.toString().padStart(2, '0')

  return `${day} ${month} ${dateNum} at ${displayHour}:${displayMinute} ${ampm}`
}
