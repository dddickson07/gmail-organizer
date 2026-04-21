/**
 * Phase 1: Email classification pipeline.
 *
 * Entry point for classifying Gmail threads:
 * 1. Fetch threads with full bodies via Gmail API
 * 2. Extract plaintext from MIME payloads
 * 3. Classify intent using LLM
 * 4. Return structured JSON with classifications
 */

export { classifyEmailThread, classifyEmailThreads } from "./classifier";
export { extractThreadWithBody, extractThreadsWithBodies } from "./thread-extractor";
export type { ClassificationResult, ThreadWithBody, DetectedIntent } from "./types";
export type { ProposedTime, Attendee } from "./types";

import type { ExtensionSettings } from "../shared/types";
import * as gmail from "../gmail/client";
import { extractThreadsWithBodies } from "./thread-extractor";
import { classifyEmailThreads } from "./classifier";

/**
 * Main Phase 1 pipeline: fetch threads, extract bodies, classify.
 *
 * Usage:
 * ```typescript
 * const settings = await loadSettings();
 * const token = await getGoogleToken(true);
 * const results = await classifyInboxThreads(
 *   token,
 *   settings,
 *   'is:unread',  // Gmail query
 *   10            // max threads
 * );
 * console.log(JSON.stringify(results, null, 2));
 * ```
 */
export async function classifyInboxThreads(
  token: string,
  settings: ExtensionSettings,
  query?: string,
  maxResults: number = 10
) {
  try {
    // Step 1: List threads
    const queryStr = query || "all";
    console.log(`Fetching up to ${maxResults} threads (query: "${queryStr}")...`);
    const listResponse = await gmail.listThreads(token, query, maxResults);
    const threadIds = listResponse.threads?.map((t) => t.id) || [];
    console.log(`Found ${threadIds.length} threads.`);

    if (threadIds.length === 0) {
      return [];
    }

    // Step 2: Fetch full thread details with bodies
    console.log("Fetching full thread bodies...");
    const fullThreads = [];
    for (const threadId of threadIds) {
      try {
        const thread = await gmail.getThreadFull(token, threadId);
        fullThreads.push(thread);
      } catch (e) {
        console.error(`Failed to fetch thread ${threadId}:`, e);
      }
    }

    // Step 3: Extract plaintext bodies
    console.log("Extracting plaintext from MIME payloads...");
    const threadsWithBodies = extractThreadsWithBodies(fullThreads as any);

    // Step 4: Classify using LLM
    console.log("Classifying email intents...");
    const classifications = await classifyEmailThreads(settings, threadsWithBodies);

    return classifications;
  } catch (e) {
    console.error("Error in classification pipeline:", e);
    throw e;
  }
}
