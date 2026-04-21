/**
 * style-learner.ts
 * Analyzes the user's sent mail to infer a WritingStyle profile.
 * The style is stored in electron-store under settings.writingStyle.
 */

import Store from 'electron-store'

// ---------------------------------------------------------------------------
// Types
// ---------------------------------------------------------------------------

export type ToneLevel = 'formal' | 'casual' | 'friendly'
export type LengthPreference = 'short' | 'medium' | 'long'

export interface WritingStyle {
  tone: ToneLevel
  avgLength: LengthPreference
  /** Lines extracted / synthesized from recent sign-offs, e.g. ["Best,", "Alice"] */
  signatureLines: string[]
  /** Common greeting openers, e.g. "Hi", "Hello", "Dear" */
  greetingOpeners: string[]
  /** ISO-8601 date this style was last learned from sent mail */
  learnedAt: string
}

type SettingsSchema = {
  writingStyle: WritingStyle | null
}

// ---------------------------------------------------------------------------
// Store singleton
// ---------------------------------------------------------------------------

const store = new Store<SettingsSchema>({
  name: 'settings',
  defaults: { writingStyle: null },
})

// ---------------------------------------------------------------------------
// Thread type (mirrors the shared domain type; kept local to avoid circular dep)
// ---------------------------------------------------------------------------

export interface Thread {
  id: string
  subject: string
  /** Plain-text snippet visible in the thread list */
  snippet: string
  /** Full body of the latest message in this thread, if available */
  body?: string
  /** ISO-8601 date of the last message */
  date: string
  labels: string[]
}

// ---------------------------------------------------------------------------
// Analysis helpers
// ---------------------------------------------------------------------------

/** Very rough word-count of a plain-text body string. */
function wordCount(text: string): number {
  return text.trim().split(/\s+/).filter(Boolean).length
}

/**
 * Detect tone signals from body text.
 * Returns a partial score object: higher casual/friendly scores push the style
 * away from formal.
 */
function scoreTone(body: string): { formal: number; casual: number; friendly: number } {
  const lower = body.toLowerCase()
  const scores = { formal: 0, casual: 0, friendly: 0 }

  // Formal signals
  if (/\bdear\b/.test(lower)) scores.formal += 2
  if (/\bsincerely\b|\bregards\b|\brespectfully\b/.test(lower)) scores.formal += 2
  if (/\bplease find\b|\bkindly\b|\bherewith\b/.test(lower)) scores.formal += 1

  // Casual signals
  if (/\bhey\b/.test(lower)) scores.casual += 2
  if (/\bthanks!\b|\bawesome\b|\bsounds good\b|\bcheers\b/.test(lower)) scores.casual += 2
  if (/\blol\b|\bhaha\b/.test(lower)) scores.casual += 3

  // Friendly signals
  if (/\bhi\b|\bhello\b/.test(lower)) scores.friendly += 1
  if (/\bhope you\b|\bhope this\b/.test(lower)) scores.friendly += 2
  if (/\bthanks\b|\bthank you\b/.test(lower)) scores.friendly += 1
  if (/\bbest\b|\bwarm regards\b/.test(lower)) scores.friendly += 1

  return scores
}

/**
 * Extract signature-like lines from the bottom of an email body.
 * Looks for the last 3 non-empty lines.
 */
function extractSignatureLines(body: string): string[] {
  const lines = body.split('\n').map((l) => l.trim()).filter(Boolean)
  return lines.slice(-3)
}

/**
 * Extract the greeting opener from the first non-empty line.
 */
function extractGreetingOpener(body: string): string | null {
  const firstLine = body.split('\n').map((l) => l.trim()).find(Boolean) ?? ''
  const match = /^(hi|hello|hey|dear|good\s+\w+)[,\s]/i.exec(firstLine)
  return match ? match[1].toLowerCase() : null
}

// ---------------------------------------------------------------------------
// Main export
// ---------------------------------------------------------------------------

/**
 * Analyze up to 20 sent threads and return a synthesized WritingStyle.
 * Automatically persists the result in electron-store.
 */
export async function learnWritingStyle(sentThreads: Thread[]): Promise<WritingStyle> {
  const sample = sentThreads.slice(0, 20)
  const bodies = sample.map((t) => t.body ?? t.snippet).filter(Boolean)

  if (bodies.length === 0) {
    // Return safe defaults when there is nothing to learn from
    const defaults: WritingStyle = {
      tone: 'friendly',
      avgLength: 'medium',
      signatureLines: [],
      greetingOpeners: ['hi'],
      learnedAt: new Date().toISOString(),
    }
    store.set('writingStyle', defaults)
    return defaults
  }

  // Aggregate tone scores
  const toneAccum = { formal: 0, casual: 0, friendly: 0 }
  let totalWords = 0
  const sigLinesCandidates: string[] = []
  const greetingCandidates: string[] = []

  for (const body of bodies) {
    const scores = scoreTone(body)
    toneAccum.formal += scores.formal
    toneAccum.casual += scores.casual
    toneAccum.friendly += scores.friendly
    totalWords += wordCount(body)
    sigLinesCandidates.push(...extractSignatureLines(body))
    const opener = extractGreetingOpener(body)
    if (opener) greetingCandidates.push(opener)
  }

  // Determine dominant tone
  const maxTone = Object.entries(toneAccum).sort((a, b) => b[1] - a[1])[0][0] as ToneLevel

  // Determine average length
  const avgWords = totalWords / bodies.length
  let avgLength: LengthPreference = 'medium'
  if (avgWords < 60) avgLength = 'short'
  else if (avgWords > 180) avgLength = 'long'

  // Deduplicate and take the 3 most frequent signature lines
  const sigFreq = sigLinesCandidates.reduce<Record<string, number>>((acc, line) => {
    acc[line] = (acc[line] ?? 0) + 1
    return acc
  }, {})
  const signatureLines = Object.entries(sigFreq)
    .sort((a, b) => b[1] - a[1])
    .slice(0, 3)
    .map(([line]) => line)

  // Deduplicate greeting openers
  const greetingFreq = greetingCandidates.reduce<Record<string, number>>((acc, g) => {
    acc[g] = (acc[g] ?? 0) + 1
    return acc
  }, {})
  const greetingOpeners = Object.entries(greetingFreq)
    .sort((a, b) => b[1] - a[1])
    .slice(0, 2)
    .map(([g]) => g)

  const style: WritingStyle = {
    tone: maxTone,
    avgLength,
    signatureLines,
    greetingOpeners: greetingOpeners.length ? greetingOpeners : ['hi'],
    learnedAt: new Date().toISOString(),
  }

  store.set('writingStyle', style)
  return style
}

/**
 * Return the most recently learned style, or a sensible default.
 */
export function getStoredWritingStyle(): WritingStyle {
  return (
    store.get('writingStyle') ?? {
      tone: 'friendly',
      avgLength: 'medium',
      signatureLines: [],
      greetingOpeners: ['hi'],
      learnedAt: new Date().toISOString(),
    }
  )
}
