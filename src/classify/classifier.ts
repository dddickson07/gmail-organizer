/**
 * Phase 1: Email classification and meeting detection.
 * Uses LLM to classify email intent and extract meeting information.
 */

import type { ExtensionSettings } from "../shared/types";
import { geminiComplete } from "../llm/gemini";
import { openAiCompatibleComplete } from "../llm/openaiCompatible";
import {
  getClassificationSystemPrompt,
  buildClassificationPrompt,
} from "./prompts";
import type { ClassificationResult, ThreadWithBody, DetectedIntent } from "./types";

type Msg = { role: "user" | "assistant"; content: string };

async function llmComplete(
  settings: ExtensionSettings,
  system: string,
  messages: Msg[]
): Promise<string> {
  if (settings.llmProvider === "gemini") {
    return geminiComplete(settings, system, messages);
  }
  return openAiCompatibleComplete(settings, system, messages);
}

interface LlmClassificationResponse {
  detectedIntent?: DetectedIntent;
  confidence?: number;
  proposedTimes?: Array<{ time: string; description?: string }>;
  meetingPhrases?: string[];
  attendees?: Array<{ email: string; name?: string; role: string }>;
  reasoningNotes?: string;
}

function validateClassificationResponse(
  response: unknown
): response is LlmClassificationResponse {
  if (typeof response !== "object" || !response) return false;
  const obj = response as Record<string, unknown>;

  // Minimal validation: should have detectedIntent and confidence
  if (typeof obj.detectedIntent === "string" && typeof obj.confidence === "number") {
    return true;
  }

  return false;
}

export async function classifyEmailThread(
  settings: ExtensionSettings,
  thread: ThreadWithBody
): Promise<ClassificationResult> {
  const systemPrompt = getClassificationSystemPrompt();
  const userPrompt = buildClassificationPrompt(
    thread.subject,
    thread.from,
    thread.to,
    thread.plaintext
  );

  let llmResponse: string;
  try {
    llmResponse = await llmComplete(settings, systemPrompt, [
      { role: "user", content: userPrompt },
    ]);
  } catch (e) {
    console.error("LLM call failed during classification:", e);
    return {
      threadId: thread.id,
      subject: thread.subject,
      from: thread.from,
      to: thread.to,
      date: thread.date,
      detectedIntent: "unknown",
      confidence: 0,
      proposedTimes: [],
      attendees: [],
      meetingPhrases: [],
      reasoningNotes: `Classification failed: ${e instanceof Error ? e.message : String(e)}`,
      raw_body_length: thread.plaintext.length,
    };
  }

  // Parse JSON response
  let parsed: LlmClassificationResponse;
  try {
    // Strip markdown code fences if present
    let cleaned = llmResponse.trim();
    const fenceMatch = /^```(?:json)?\s*([\s\S]*?)```$/i.exec(cleaned);
    if (fenceMatch) {
      cleaned = fenceMatch[1].trim();
    }
    parsed = JSON.parse(cleaned) as LlmClassificationResponse;
  } catch (e) {
    console.error("Failed to parse LLM response as JSON:", llmResponse);
    return {
      threadId: thread.id,
      subject: thread.subject,
      from: thread.from,
      to: thread.to,
      date: thread.date,
      detectedIntent: "unknown",
      confidence: 0,
      proposedTimes: [],
      attendees: [],
      meetingPhrases: [],
      reasoningNotes: `Failed to parse JSON: ${e instanceof Error ? e.message : String(e)}`,
      raw_body_length: thread.plaintext.length,
    };
  }

  if (!validateClassificationResponse(parsed)) {
    console.warn("LLM response did not match expected schema:", parsed);
    return {
      threadId: thread.id,
      subject: thread.subject,
      from: thread.from,
      to: thread.to,
      date: thread.date,
      detectedIntent: "unknown",
      confidence: 0,
      proposedTimes: [],
      attendees: [],
      meetingPhrases: [],
      reasoningNotes: `LLM response validation failed`,
      raw_body_length: thread.plaintext.length,
    };
  }

  // Build result from validated response
  return {
    threadId: thread.id,
    subject: thread.subject,
    from: thread.from,
    to: thread.to,
    date: thread.date,
    detectedIntent: parsed.detectedIntent || "unknown",
    confidence: parsed.confidence ?? 0,
    proposedTimes: Array.isArray(parsed.proposedTimes) ? parsed.proposedTimes : [],
    attendees:
      Array.isArray(parsed.attendees) && parsed.attendees.length > 0
        ? parsed.attendees.map((a) => ({
            email: String(a.email || ""),
            name: a.name ? String(a.name) : undefined,
            role: (a.role as "to" | "cc" | "bcc" | "from") || "to",
          }))
        : [],
    meetingPhrases: Array.isArray(parsed.meetingPhrases)
      ? parsed.meetingPhrases.map(String)
      : [],
    reasoningNotes: parsed.reasoningNotes,
    raw_body_length: thread.plaintext.length,
  };
}

/**
 * Batch classify multiple threads.
 * @param settings LLM settings
 * @param threads Array of threads with bodies
 * @returns Array of classification results
 */
export async function classifyEmailThreads(
  settings: ExtensionSettings,
  threads: ThreadWithBody[]
): Promise<ClassificationResult[]> {
  const results: ClassificationResult[] = [];
  for (const thread of threads) {
    try {
      const result = await classifyEmailThread(settings, thread);
      results.push(result);
    } catch (e) {
      console.error(`Error classifying thread ${thread.id}:`, e);
      results.push({
        threadId: thread.id,
        subject: thread.subject,
        from: thread.from,
        to: thread.to,
        date: thread.date,
        detectedIntent: "unknown",
        confidence: 0,
        proposedTimes: [],
        attendees: [],
        meetingPhrases: [],
        reasoningNotes: `Classification error: ${e instanceof Error ? e.message : String(e)}`,
      });
    }
  }
  return results;
}
