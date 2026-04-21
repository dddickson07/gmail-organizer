/**
 * Email classification pipeline entry point.
 *
 * Usage:
 *   const results = await classifyInboxThreads(token, settings, 'is:unread', 20);
 *
 * Canonical classifier: `app/src/agent/classifier.ts` (LLM-backed, with memory + learning).
 * The exports below re-export the canonical types so consumers of this package
 * continue to work without changes.
 */

// ---------------------------------------------------------------------------
// Re-export the canonical classifier from src/agent/classifier
// ---------------------------------------------------------------------------

export {
  ThreadClassifier,
  getDefaultClassifier,
  classifyThread,
  learnFromOverride,
} from "../agent/classifier";

export type {
  Classification,
  IntentType,
  Priority,
  Thread as AgentThread,
} from "../agent/classifier";

// ---------------------------------------------------------------------------
// Legacy pipeline-level exports (kept for backward compatibility)
// ---------------------------------------------------------------------------

export {
  classifyEmailThread,
  classifyEmailThreads,
  batchClassify,
  isArchiveReady,
  isReminderEmail,
} from "./classifier";
export { extractThreadWithBody, extractThreadsWithBodies } from "./thread-extractor";
export type {
  ClassificationResult,
  ThreadWithBody,
  Thread,
  DetectedIntent,
  ProposedTime,
  Attendee,
} from "./types";

import type { AppSettings } from "../shared/types";
import { GmailClient } from "../gmail/client";
import { extractThreadsWithBodies } from "./thread-extractor";
import { batchClassify } from "./classifier";

/**
 * Main pipeline: fetch threads → extract bodies → classify in parallel.
 */
export async function classifyInboxThreads(
  token: string,
  settings: AppSettings,
  query?: string,
  maxResults = 10
) {
  const gmail = new GmailClient(token);

  console.log(
    `Fetching up to ${maxResults} threads (query: "${query ?? "all"}")...`
  );
  const listResponse = await gmail.listThreads(query, maxResults);
  const threadIds = listResponse.threads?.map((t) => t.id) ?? [];
  console.log(`Found ${threadIds.length} threads.`);

  if (threadIds.length === 0) return [];

  console.log("Fetching full thread bodies...");
  const fullThreads = await Promise.allSettled(
    threadIds.map((id) => gmail.getThreadFull(id))
  );
  const threads = fullThreads
    .filter((r): r is PromiseFulfilledResult<Awaited<ReturnType<typeof gmail.getThreadFull>>> =>
      r.status === "fulfilled"
    )
    .map((r) => r.value);

  console.log("Extracting plaintext from MIME payloads...");
  const threadsWithBodies = extractThreadsWithBodies(threads);

  console.log("Classifying email intents (parallel, max 5 concurrent)...");
  return batchClassify(settings, threadsWithBodies);
}
