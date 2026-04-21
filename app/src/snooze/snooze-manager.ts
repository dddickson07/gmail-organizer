/**
 * snooze-manager.ts
 * Manages thread snooze state: scheduling, persistence, wake detection,
 * and desktop notification dispatch.
 *
 * Architecture:
 *  - Snooze records stored in electron-store (name: "snooze")
 *  - A setInterval polls every 5 minutes for threads whose wake time has passed
 *  - When woken: fires a desktop notification and calls the provided callbacks
 *    so the main process can un-archive the thread and move it back to inbox
 */

import Store from 'electron-store'
import { Notification } from 'electron'

// ---------------------------------------------------------------------------
// Types
// ---------------------------------------------------------------------------

export interface SnoozedThread {
  threadId: string
  /** ISO-8601 wake time */
  until: string
  /** Optional label shown in the snooze badge (e.g. "Friday morning") */
  label?: string
  /** ISO-8601 time when the snooze was created */
  snoozedAt: string
  /** Subject snippet for notification text */
  subjectSnippet?: string
}

type SnoozeStoreSchema = {
  snoozed: Record<string, SnoozedThread>
}

// ---------------------------------------------------------------------------
// Store singleton
// ---------------------------------------------------------------------------

const store = new Store<SnoozeStoreSchema>({
  name: 'snooze',
  defaults: { snoozed: {} },
})

// ---------------------------------------------------------------------------
// CRUD helpers
// ---------------------------------------------------------------------------

/**
 * Snooze a thread until the given Date.
 * Any existing snooze for the same threadId is replaced.
 */
export async function snoozeThread(
  threadId: string,
  until: Date,
  opts: { label?: string; subjectSnippet?: string } = {}
): Promise<void> {
  const record: SnoozedThread = {
    threadId,
    until: until.toISOString(),
    label: opts.label,
    subjectSnippet: opts.subjectSnippet,
    snoozedAt: new Date().toISOString(),
  }
  store.set(`snoozed.${threadId}`, record)
}

/**
 * Cancel an active snooze. No-op if the thread isn't snoozed.
 */
export async function cancelSnooze(threadId: string): Promise<void> {
  const all = store.get('snoozed')
  if (threadId in all) {
    const updated = { ...all }
    delete updated[threadId]
    store.set('snoozed', updated)
  }
}

/**
 * Return all currently snoozed threads.
 */
export async function getSnoozedThreads(): Promise<SnoozedThread[]> {
  return Object.values(store.get('snoozed'))
}

/**
 * Return whether a specific thread is currently snoozed.
 */
export function isThreadSnoozed(threadId: string): boolean {
  const all = store.get('snoozed')
  return threadId in all
}

// ---------------------------------------------------------------------------
// Wake detection loop
// ---------------------------------------------------------------------------

export interface SnoozeManagerCallbacks {
  /**
   * Called for each thread whose snooze time has elapsed.
   * The main process should un-archive the thread and move it to inbox here.
   */
  onWake: (threadId: string) => Promise<void> | void
  /**
   * Optional: called when an error occurs during wake processing.
   */
  onError?: (threadId: string, err: unknown) => void
}

/**
 * Start the background snooze wake-check loop.
 * Checks every `intervalMs` (default 5 min) for threads ready to wake.
 *
 * Returns a `stop()` function to cancel the loop.
 */
export function startSnoozeLoop(
  callbacks: SnoozeManagerCallbacks,
  intervalMs = 5 * 60 * 1000
): { stop: () => void } {
  let active = true

  async function checkWakes(): Promise<void> {
    if (!active) return

    const all = store.get('snoozed')
    const now = Date.now()

    for (const [threadId, record] of Object.entries(all)) {
      const wakeTime = new Date(record.until).getTime()
      if (now >= wakeTime) {
        // Remove from store first to prevent double-wake
        const updated = { ...store.get('snoozed') }
        delete updated[threadId]
        store.set('snoozed', updated)

        // Fire desktop notification
        try {
          if (Notification.isSupported()) {
            const notif = new Notification({
              title: 'Snoozed email is back',
              body: record.subjectSnippet
                ? `"${record.subjectSnippet}" is back in your inbox`
                : 'A snoozed thread has returned to your inbox',
              silent: false,
            })
            notif.show()
          }
        } catch {
          // Notifications are best-effort; swallow errors
        }

        // Invoke main-process callback to un-archive / move to inbox
        try {
          await callbacks.onWake(threadId)
        } catch (err) {
          callbacks.onError?.(threadId, err)
        }
      }
    }
  }

  // Run immediately on start
  void checkWakes()

  const timer = setInterval(() => void checkWakes(), intervalMs)

  return {
    stop() {
      active = false
      clearInterval(timer)
    },
  }
}
