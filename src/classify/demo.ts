/**
 * Demo script for Phase 1 classification (for testing/debugging).
 *
 * This is NOT part of the extension build. Use for manual testing:
 * - Load the extension
 * - Open browser console
 * - Paste a modified version of this to test classification
 *
 * Example usage in extension context (from background service worker):
 * ```
 * const token = await getGoogleToken(true);
 * const settings = await loadSettings();
 * const results = await classifyInboxThreads(token, settings, 'is:unread', 5);
 * console.log(JSON.stringify(results, null, 2));
 * ```
 */

import type { ExtensionSettings } from "../shared/types";
import { classifyInboxThreads } from "./index";

/**
 * Demo entry point (would be called from background worker in production).
 */
export async function runDemoClassification(
  token: string,
  settings: ExtensionSettings,
  query: string = "is:unread",
  maxResults: number = 5
) {
  console.log("=== Phase 1 Classification Demo ===");
  console.log(`Settings: ${settings.llmProvider} / ${settings.llmModel}`);
  console.log(`Query: "${query}"`);
  console.log(`Max results: ${maxResults}`);
  console.log("---");

  try {
    const results = await classifyInboxThreads(token, settings, query, maxResults);

    console.log(`\n=== Classification Results (${results.length} threads) ===\n`);

    for (const result of results) {
      console.log(`Thread: ${result.subject}`);
      console.log(`  From: ${result.from}`);
      console.log(`  Intent: ${result.detectedIntent} (confidence: ${result.confidence})`);
      console.log(`  Times: ${result.proposedTimes.length > 0 ? result.proposedTimes.map((t) => t.time).join(", ") : "(none)"}`);
      console.log(`  Keywords: ${result.meetingPhrases.join(", ") || "(none)"}`);
      console.log(`  Attendees: ${result.attendees.length} found`);
      if (result.reasoningNotes) {
        console.log(`  Notes: ${result.reasoningNotes}`);
      }
      console.log("");
    }

    // Export as JSON
    console.log("\n=== Full JSON Export ===");
    console.log(JSON.stringify(results, null, 2));

    return results;
  } catch (e) {
    console.error("Demo failed:", e);
    throw e;
  }
}
