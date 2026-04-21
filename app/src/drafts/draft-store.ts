/**
 * draft-store.ts
 * CRUD operations for AI-generated drafts stored in electron-store.
 * Drafts are indexed by Gmail threadId.
 */

import Store from 'electron-store'

// ---------------------------------------------------------------------------
// Types
// ---------------------------------------------------------------------------

export interface StoredDraft {
  threadId: string
  /** Generated reply body (plain-text or markdown) */
  body: string
  /** Short summary of what the thread is asking */
  summary: string
  /** ISO-8601 timestamp when the draft was generated */
  generatedAt: string
  /** Whether the user has viewed this draft */
  viewed: boolean
}

type DraftStoreSchema = {
  drafts: Record<string, StoredDraft>
}

// ---------------------------------------------------------------------------
// Store singleton
// ---------------------------------------------------------------------------

const store = new Store<DraftStoreSchema>({
  name: 'drafts',
  defaults: { drafts: {} },
})

// ---------------------------------------------------------------------------
// CRUD helpers
// ---------------------------------------------------------------------------

/**
 * Retrieve a stored draft by Gmail threadId.
 * Returns `undefined` when no draft exists for that thread.
 */
export function getDraft(threadId: string): StoredDraft | undefined {
  const all = store.get('drafts')
  return all[threadId]
}

/**
 * Persist (create or overwrite) a draft for the given threadId.
 */
export function saveDraft(
  threadId: string,
  content: Pick<StoredDraft, 'body' | 'summary'>
): StoredDraft {
  const draft: StoredDraft = {
    threadId,
    body: content.body,
    summary: content.summary,
    generatedAt: new Date().toISOString(),
    viewed: false,
  }
  store.set(`drafts.${threadId}`, draft)
  return draft
}

/**
 * Mark a draft as viewed (removes the "Draft ready" badge).
 */
export function markDraftViewed(threadId: string): void {
  const draft = getDraft(threadId)
  if (draft) {
    store.set(`drafts.${threadId}.viewed`, true)
  }
}

/**
 * Delete a draft by threadId. No-op if it does not exist.
 */
export function deleteDraft(threadId: string): void {
  const all = store.get('drafts')
  if (threadId in all) {
    const updated = { ...all }
    delete updated[threadId]
    store.set('drafts', updated)
  }
}

/**
 * Return all stored drafts as an array.
 */
export function getAllDrafts(): StoredDraft[] {
  return Object.values(store.get('drafts'))
}

/**
 * Return a set of threadIds that have unviewed drafts ready.
 * Used by the UI to show the DraftBadge.
 */
export function getUnviewedDraftThreadIds(): Set<string> {
  const all = store.get('drafts')
  const ids = new Set<string>()
  for (const [id, draft] of Object.entries(all)) {
    if (!draft.viewed) ids.add(id)
  }
  return ids
}
