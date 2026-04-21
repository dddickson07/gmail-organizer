/**
 * Email classifier for the Electron app.
 * Improvements over the extension:
 *   - batchClassify: parallel classification with max 5 concurrent
 *   - isArchiveReady: detect threads safe to archive
 *   - isReminderEmail: detect "following up", "just checking in", etc.
 */

import type { AppSettings } from "../shared/types";
import {
  getClassificationSystemPrompt,
  getArchiveDetectionSystemPrompt,
  getReminderDetectionSystemPrompt,
  buildClassificationPrompt,
  buildArchivePrompt,
  buildReminderPrompt,
} from "./prompts";
import type {
  ClassificationResult,
  ThreadWithBody,
  Thread,
  DetectedIntent,
} from "./types";

type Msg = { role: "user" | "assistant"; content: string };

// ─── LLM abstraction ──────────────────────────────────────────────────────────

async function llmComplete(
  settings: AppSettings,
  system: string,
  messages: Msg[]
): Promise<string> {
  // Dynamic imports avoid circular dependencies when modules are tree-shaken.
  if (settings.llmProvider === "gemini") {
    const { geminiComplete } = await import("../llm/gemini");
    return geminiComplete(settings, system, messages);
  }
  const { openAiCompatibleComplete } = await import("../llm/openaiCompatible");
  return openAiCompatibleComplete(settings, system, messages);
}

// ─── JSON parsing helper ──────────────────────────────────────────────────────

function parseJsonResponse<T>(raw: string): T {
  let cleaned = raw.trim();
  const fence = /^```(?:json)?\s*([\s\S]*?)```$/i.exec(cleaned);
  if (fence) cleaned = fence[1].trim();
  return JSON.parse(cleaned) as T;
}

// ─── Single thread classification ─────────────────────────────────────────────

interface LlmClassificationResponse {
  detectedIntent?: DetectedIntent;
  confidence?: number;
  proposedTimes?: Array<{ time: string; description?: string }>;
  meetingPhrases?: string[];
  attendees?: Array<{ email: string; name?: string; role: string }>;
  reasoningNotes?: string;
}

function validateClassification(
  r: unknown
): r is LlmClassificationResponse {
  if (typeof r !== "object" || !r) return false;
  const obj = r as Record<string, unknown>;
  return (
    typeof obj.detectedIntent === "string" &&
    typeof obj.confidence === "number"
  );
}

function makeErrorResult(
  thread: ThreadWithBody,
  message: string
): ClassificationResult {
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
    reasoningNotes: message,
    raw_body_length: thread.plaintext.length,
  };
}

export async function classifyEmailThread(
  settings: AppSettings,
  thread: ThreadWithBody
): Promise<ClassificationResult> {
  const systemPrompt = getClassificationSystemPrompt();
  const userPrompt = buildClassificationPrompt(
    thread.subject,
    thread.from,
    thread.to,
    thread.plaintext
  );

  let raw: string;
  try {
    raw = await llmComplete(settings, systemPrompt, [
      { role: "user", content: userPrompt },
    ]);
  } catch (e) {
    return makeErrorResult(
      thread,
      `LLM call failed: ${e instanceof Error ? e.message : String(e)}`
    );
  }

  let parsed: LlmClassificationResponse;
  try {
    parsed = parseJsonResponse<LlmClassificationResponse>(raw);
  } catch (e) {
    return makeErrorResult(
      thread,
      `Failed to parse JSON: ${e instanceof Error ? e.message : String(e)}`
    );
  }

  if (!validateClassification(parsed)) {
    return makeErrorResult(thread, "LLM response validation failed");
  }

  return {
    threadId: thread.id,
    subject: thread.subject,
    from: thread.from,
    to: thread.to,
    date: thread.date,
    detectedIntent: parsed.detectedIntent ?? "unknown",
    confidence: parsed.confidence ?? 0,
    proposedTimes: Array.isArray(parsed.proposedTimes)
      ? parsed.proposedTimes
      : [],
    attendees: Array.isArray(parsed.attendees)
      ? parsed.attendees.map((a) => ({
          email: String(a.email ?? ""),
          name: a.name ? String(a.name) : undefined,
          role: (a.role as "to" | "cc" | "bcc" | "from") ?? "to",
        }))
      : [],
    meetingPhrases: Array.isArray(parsed.meetingPhrases)
      ? parsed.meetingPhrases.map(String)
      : [],
    reasoningNotes: parsed.reasoningNotes,
    raw_body_length: thread.plaintext.length,
  };
}

// ─── Sequential batch (original behaviour) ────────────────────────────────────

export async function classifyEmailThreads(
  settings: AppSettings,
  threads: ThreadWithBody[]
): Promise<ClassificationResult[]> {
  const results: ClassificationResult[] = [];
  for (const thread of threads) {
    try {
      results.push(await classifyEmailThread(settings, thread));
    } catch (e) {
      results.push(
        makeErrorResult(
          thread,
          `Classification error: ${e instanceof Error ? e.message : String(e)}`
        )
      );
    }
  }
  return results;
}

// ─── Parallel batch (new) ─────────────────────────────────────────────────────

const BATCH_CONCURRENCY = 5;

/**
 * Classify multiple threads in parallel (max 5 concurrent LLM calls).
 */
export async function batchClassify(
  settings: AppSettings,
  threads: ThreadWithBody[]
): Promise<ClassificationResult[]> {
  const results: ClassificationResult[] = new Array(threads.length);

  // Process in windows of BATCH_CONCURRENCY
  for (let i = 0; i < threads.length; i += BATCH_CONCURRENCY) {
    const slice = threads.slice(i, i + BATCH_CONCURRENCY);
    const settled = await Promise.allSettled(
      slice.map((t) => classifyEmailThread(settings, t))
    );
    for (let j = 0; j < settled.length; j++) {
      const s = settled[j];
      if (s.status === "fulfilled") {
        results[i + j] = s.value;
      } else {
        results[i + j] = makeErrorResult(
          slice[j],
          `Batch classification error: ${s.reason instanceof Error ? s.reason.message : String(s.reason)}`
        );
      }
    }
  }

  return results;
}

// ─── Archive-ready detection (new) ───────────────────────────────────────────

/**
 * Determine whether a thread is safe to archive without action.
 * Returns true if the LLM judges no reply or task is required.
 */
export async function isArchiveReady(
  settings: AppSettings,
  thread: Thread
): Promise<boolean> {
  const system = getArchiveDetectionSystemPrompt();
  const prompt = buildArchivePrompt(
    thread.subject,
    thread.from,
    thread.snippet ?? ""
  );

  try {
    const raw = await llmComplete(settings, system, [
      { role: "user", content: prompt },
    ]);
    const parsed = parseJsonResponse<{ archiveReady?: boolean }>(raw);
    return parsed.archiveReady === true;
  } catch {
    return false;
  }
}

// ─── Reminder / follow-up detection (new) ────────────────────────────────────

/**
 * Detect "following up", "just checking in", "any update?" style emails.
 */
export async function isReminderEmail(
  settings: AppSettings,
  thread: ThreadWithBody
): Promise<boolean> {
  const system = getReminderDetectionSystemPrompt();
  const prompt = buildReminderPrompt(
    thread.subject,
    thread.from,
    thread.plaintext
  );

  try {
    const raw = await llmComplete(settings, system, [
      { role: "user", content: prompt },
    ]);
    const parsed = parseJsonResponse<{ isReminder?: boolean }>(raw);
    return parsed.isReminder === true;
  } catch {
    return false;
  }
}
