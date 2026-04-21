/**
 * Unit tests for the email classifier.
 * Mocks the LLM provider to test classification logic in isolation.
 */

import { describe, it, expect, vi, beforeEach } from "vitest";
import {
  classifyEmailThread,
  batchClassify,
  isArchiveReady,
  isReminderEmail,
} from "../classifier";
import type { AppSettings } from "../../shared/types";
import type { ThreadWithBody, Thread } from "../types";

// ─── LLM mock ─────────────────────────────────────────────────────────────────

// We mock the dynamic-import paths used inside classifier.ts
vi.mock("../../llm/gemini", () => ({
  geminiComplete: vi.fn(),
}));
vi.mock("../../llm/openaiCompatible", () => ({
  openAiCompatibleComplete: vi.fn(),
}));

import { geminiComplete } from "../../llm/gemini";
const mockLlm = vi.mocked(geminiComplete);

const SETTINGS: AppSettings = {
  llmProvider: "gemini",
  llmApiKey: "key",
  llmModel: "gemini-2.0-flash",
  openaiBaseUrl: "",
};

function makeThread(overrides: Partial<ThreadWithBody> = {}): ThreadWithBody {
  return {
    id: "thread1",
    subject: "Let's meet next week",
    from: "alice@example.com",
    to: "bob@example.com",
    date: "2026-04-16T10:00:00Z",
    plaintext: "Would you be available for a 30-minute call?",
    ...overrides,
  };
}

beforeEach(() => vi.clearAllMocks());

// ─── Tests ────────────────────────────────────────────────────────────────────

describe("classifyEmailThread", () => {
  it("parses a valid LLM response", async () => {
    mockLlm.mockResolvedValueOnce(
      JSON.stringify({
        detectedIntent: "meeting_request",
        confidence: 0.9,
        proposedTimes: [{ time: "2026-04-20T14:00:00", description: "Tuesday 2pm" }],
        meetingPhrases: ["30-minute call"],
        attendees: [{ email: "alice@example.com", name: "Alice", role: "from" }],
        reasoningNotes: "Clear meeting request",
      })
    );

    const result = await classifyEmailThread(SETTINGS, makeThread());
    expect(result.detectedIntent).toBe("meeting_request");
    expect(result.confidence).toBe(0.9);
    expect(result.proposedTimes).toHaveLength(1);
    expect(result.attendees[0].email).toBe("alice@example.com");
  });

  it("returns unknown intent on LLM failure", async () => {
    mockLlm.mockRejectedValueOnce(new Error("network error"));
    const result = await classifyEmailThread(SETTINGS, makeThread());
    expect(result.detectedIntent).toBe("unknown");
    expect(result.confidence).toBe(0);
    expect(result.reasoningNotes).toContain("LLM call failed");
  });

  it("returns unknown intent on invalid JSON from LLM", async () => {
    mockLlm.mockResolvedValueOnce("not valid json {{");
    const result = await classifyEmailThread(SETTINGS, makeThread());
    expect(result.detectedIntent).toBe("unknown");
    expect(result.reasoningNotes).toContain("Failed to parse");
  });

  it("strips markdown code fences from response", async () => {
    mockLlm.mockResolvedValueOnce(
      "```json\n{\"detectedIntent\":\"follow_up\",\"confidence\":0.7}\n```"
    );
    const result = await classifyEmailThread(SETTINGS, makeThread());
    expect(result.detectedIntent).toBe("follow_up");
  });

  it("returns unknown when LLM response lacks required fields", async () => {
    mockLlm.mockResolvedValueOnce(JSON.stringify({ foo: "bar" }));
    const result = await classifyEmailThread(SETTINGS, makeThread());
    expect(result.detectedIntent).toBe("unknown");
  });
});

describe("batchClassify", () => {
  it("classifies multiple threads in parallel (max 5)", async () => {
    const threads = Array.from({ length: 8 }, (_, i) =>
      makeThread({ id: `thread${i}`, subject: `Thread ${i}` })
    );
    mockLlm.mockResolvedValue(
      JSON.stringify({ detectedIntent: "information", confidence: 0.5 })
    );

    const results = await batchClassify(SETTINGS, threads);
    expect(results).toHaveLength(8);
    for (const r of results) {
      expect(r.detectedIntent).toBe("information");
    }
    // LLM called once per thread
    expect(mockLlm).toHaveBeenCalledTimes(8);
  });

  it("handles partial failures without failing the whole batch", async () => {
    const threads = [
      makeThread({ id: "t1" }),
      makeThread({ id: "t2" }),
      makeThread({ id: "t3" }),
    ];
    mockLlm
      .mockResolvedValueOnce(
        JSON.stringify({ detectedIntent: "meeting_request", confidence: 0.9 })
      )
      .mockRejectedValueOnce(new Error("LLM error"))
      .mockResolvedValueOnce(
        JSON.stringify({ detectedIntent: "information", confidence: 0.4 })
      );

    const results = await batchClassify(SETTINGS, threads);
    expect(results).toHaveLength(3);
    expect(results[0].detectedIntent).toBe("meeting_request");
    expect(results[1].detectedIntent).toBe("unknown");
    expect(results[2].detectedIntent).toBe("information");
  });

  it("returns empty array for empty input", async () => {
    const results = await batchClassify(SETTINGS, []);
    expect(results).toHaveLength(0);
  });
});

describe("isArchiveReady", () => {
  const thread: Thread = {
    id: "t1",
    subject: "Newsletter: April Edition",
    from: "newsletter@example.com",
    to: "me@example.com",
    date: "2026-04-16",
    snippet: "This month's digest...",
  };

  it("returns true when LLM says archiveReady", async () => {
    mockLlm.mockResolvedValueOnce(
      JSON.stringify({ archiveReady: true, reason: "Newsletter" })
    );
    expect(await isArchiveReady(SETTINGS, thread)).toBe(true);
  });

  it("returns false when LLM says not ready", async () => {
    mockLlm.mockResolvedValueOnce(
      JSON.stringify({ archiveReady: false, reason: "Needs reply" })
    );
    expect(await isArchiveReady(SETTINGS, thread)).toBe(false);
  });

  it("returns false on LLM error", async () => {
    mockLlm.mockRejectedValueOnce(new Error("timeout"));
    expect(await isArchiveReady(SETTINGS, thread)).toBe(false);
  });
});

describe("isReminderEmail", () => {
  const thread = makeThread({
    subject: "Following up on our conversation",
    plaintext: "Just checking in — any update on the proposal?",
  });

  it("returns true when LLM detects reminder", async () => {
    mockLlm.mockResolvedValueOnce(
      JSON.stringify({ isReminder: true, phrases: ["just checking in"] })
    );
    expect(await isReminderEmail(SETTINGS, thread)).toBe(true);
  });

  it("returns false for non-reminder emails", async () => {
    mockLlm.mockResolvedValueOnce(
      JSON.stringify({ isReminder: false, phrases: [] })
    );
    expect(await isReminderEmail(SETTINGS, thread)).toBe(false);
  });

  it("returns false on LLM failure", async () => {
    mockLlm.mockRejectedValueOnce(new Error("fail"));
    expect(await isReminderEmail(SETTINGS, thread)).toBe(false);
  });
});
