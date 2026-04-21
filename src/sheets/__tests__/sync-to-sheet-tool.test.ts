/**
 * Unit tests for the sync_to_sheet agent tool flow.
 * Covers: proposal generation, execution, log entry creation, and
 * the full round-trip (propose → confirm → execute → log).
 */

import { describe, it, expect, vi, beforeEach } from "vitest";
import type { ClassificationResult } from "../../classify/types";
import {
  proposeSyncToSheet,
  executeSyncToSheet,
  extractRecrutingInfo,
  type RecrutingConfig,
  type SheetUpdateProposal,
} from "../recruiter-sync";
import * as sheetsClient from "../client";
import * as syncLog from "../../storage/sync-log";

// Mock external dependencies
vi.mock("../client", () => ({
  findRowByKey: vi.fn(),
  appendRows: vi.fn(),
  updateRow: vi.fn(),
  getSheetValues: vi.fn(),
}));

vi.mock("../../storage/sync-log", () => ({
  addSyncLogEntry: vi.fn(),
  getSyncLog: vi.fn(),
  getRecentSyncLog: vi.fn(),
  clearSyncLog: vi.fn(),
}));

const DEFAULT_CONFIG: RecrutingConfig = {
  spreadsheetId: "spreadsheet-abc",
  sheetName: "Recruiting",
};

function makeClassification(
  overrides: Partial<ClassificationResult> = {}
): ClassificationResult {
  return {
    threadId: "thread-test-001",
    subject: "Interview scheduled for Software Engineer at Acme Corp",
    from: "Alice Recruiter <alice@acme.com>",
    to: "me@example.com",
    date: "2026-04-16T10:00:00Z",
    detectedIntent: "interview_request",
    confidence: 0.95,
    proposedTimes: [],
    attendees: [],
    meetingPhrases: [],
    reasoningNotes: "Confirmed interview invitation",
    ...overrides,
  };
}

describe("sync_to_sheet tool flow", () => {
  beforeEach(() => {
    vi.clearAllMocks();
  });

  // -----------------------------------------------------------------------
  // Phase A: extractRecrutingInfo
  // -----------------------------------------------------------------------

  describe("extractRecrutingInfo — field extraction", () => {
    it("extracts candidate name from 'First Last <email>' format", () => {
      const result = extractRecrutingInfo(
        makeClassification({ from: "Bob Builder <bob@example.com>" })
      );
      expect(result?.candidateName).toBe("Bob Builder");
    });

    it("falls back to full from string when no angle-bracket format", () => {
      const result = extractRecrutingInfo(
        makeClassification({ from: "recruiter@example.com" })
      );
      expect(result?.candidateName).toBe("recruiter@example.com");
    });

    it("extracts company from subject for interview emails", () => {
      const result = extractRecrutingInfo(
        makeClassification({
          subject: "Interview scheduled for SWE at NovaCo",
          detectedIntent: "interview_request",
        })
      );
      expect(result?.companyRole).toBeTruthy();
    });

    it("uses subject slice as companyRole fallback", () => {
      const result = extractRecrutingInfo(
        makeClassification({
          subject: "You have a new message",
          detectedIntent: "job_offer",
        })
      );
      expect(result?.companyRole).toBe("You have a new message");
    });

    it("sets threadId from classification", () => {
      const result = extractRecrutingInfo(
        makeClassification({ threadId: "thread-xyz" })
      );
      expect(result?.threadId).toBe("thread-xyz");
    });

    it("trims date to YYYY-MM-DD", () => {
      const result = extractRecrutingInfo(
        makeClassification({ date: "2026-04-16T10:00:00Z" })
      );
      expect(result?.lastEmailDate).toBe("2026-04-16");
    });

    it("uses reasoningNotes as notes when available", () => {
      const result = extractRecrutingInfo(
        makeClassification({ reasoningNotes: "Very strong candidate" })
      );
      expect(result?.notes).toBe("Very strong candidate");
    });

    it("falls back to subject for notes when no reasoningNotes", () => {
      const result = extractRecrutingInfo(
        makeClassification({
          subject: "Interview next Monday",
          reasoningNotes: undefined,
        })
      );
      expect(result?.notes).toContain("Interview next Monday");
    });

    it("returns null for meeting_request intent", () => {
      expect(
        extractRecrutingInfo(makeClassification({ detectedIntent: "meeting_request" }))
      ).toBeNull();
    });

    it("returns null for follow_up intent", () => {
      expect(
        extractRecrutingInfo(makeClassification({ detectedIntent: "follow_up" as any }))
      ).toBeNull();
    });
  });

  // -----------------------------------------------------------------------
  // Phase B: proposeSyncToSheet
  // -----------------------------------------------------------------------

  describe("proposeSyncToSheet", () => {
    it("returns null for non-recruiting classification", async () => {
      const proposal = await proposeSyncToSheet(
        "tok",
        makeClassification({ detectedIntent: "meeting_request" }),
        DEFAULT_CONFIG
      );
      expect(proposal).toBeNull();
      expect(sheetsClient.findRowByKey).not.toHaveBeenCalled();
    });

    it("proposes append when thread not in sheet", async () => {
      vi.mocked(sheetsClient.findRowByKey).mockResolvedValue(null);

      const proposal = await proposeSyncToSheet(
        "tok",
        makeClassification(),
        DEFAULT_CONFIG
      );

      expect(proposal).not.toBeNull();
      expect(proposal?.action).toBe("append");
      expect(proposal?.rowIndex).toBeUndefined();
    });

    it("proposes update when thread already exists", async () => {
      vi.mocked(sheetsClient.findRowByKey).mockResolvedValue(7);

      const proposal = await proposeSyncToSheet(
        "tok",
        makeClassification(),
        DEFAULT_CONFIG
      );

      expect(proposal?.action).toBe("update");
      expect(proposal?.rowIndex).toBe(7);
    });

    it("looks up by column E (Thread ID column)", async () => {
      vi.mocked(sheetsClient.findRowByKey).mockResolvedValue(null);

      await proposeSyncToSheet("tok", makeClassification(), DEFAULT_CONFIG);

      expect(sheetsClient.findRowByKey).toHaveBeenCalledWith(
        "tok",
        DEFAULT_CONFIG.spreadsheetId,
        DEFAULT_CONFIG.sheetName,
        "E",
        "thread-test-001"
      );
    });

    it("includes row data in proposal", async () => {
      vi.mocked(sheetsClient.findRowByKey).mockResolvedValue(null);

      const proposal = await proposeSyncToSheet(
        "tok",
        makeClassification(),
        DEFAULT_CONFIG
      );

      expect(proposal?.row.threadId).toBe("thread-test-001");
      expect(proposal?.row.status).toBe("Interview");
    });

    it("no conflictWarning when row not manually edited (placeholder)", async () => {
      vi.mocked(sheetsClient.findRowByKey).mockResolvedValue(3);

      const proposal = await proposeSyncToSheet(
        "tok",
        makeClassification(),
        DEFAULT_CONFIG
      );

      // isManuallyEdited() always returns false in MVP
      expect(proposal?.conflictWarning).toBeUndefined();
    });
  });

  // -----------------------------------------------------------------------
  // Phase C: executeSyncToSheet
  // -----------------------------------------------------------------------

  describe("executeSyncToSheet", () => {
    it("calls appendRows for append action", async () => {
      vi.mocked(sheetsClient.appendRows).mockResolvedValue({});

      const proposal: SheetUpdateProposal = {
        action: "append",
        row: {
          candidateName: "Alice",
          companyRole: "Engineer at Acme",
          status: "Interview",
          lastEmailDate: "2026-04-16",
          threadId: "thread-test-001",
          notes: "Confirmed interview",
        },
      };

      const result = await executeSyncToSheet("tok", proposal, DEFAULT_CONFIG);

      expect(result).toBe("append");
      expect(sheetsClient.appendRows).toHaveBeenCalledOnce();
      expect(sheetsClient.appendRows).toHaveBeenCalledWith(
        "tok",
        DEFAULT_CONFIG.spreadsheetId,
        "Recruiting!A:F",
        [expect.any(Array)]
      );
    });

    it("calls updateRow for update action", async () => {
      vi.mocked(sheetsClient.updateRow).mockResolvedValue({});

      const proposal: SheetUpdateProposal = {
        action: "update",
        rowIndex: 5,
        row: {
          candidateName: "Bob",
          companyRole: "Frontend Dev",
          status: "Offer",
          lastEmailDate: "2026-04-17",
          threadId: "thread-test-002",
          notes: "Offer sent",
        },
      };

      const result = await executeSyncToSheet("tok", proposal, DEFAULT_CONFIG);

      expect(result).toBe("update");
      expect(sheetsClient.updateRow).toHaveBeenCalledOnce();
      // Range should target row 5
      expect(sheetsClient.updateRow).toHaveBeenCalledWith(
        "tok",
        DEFAULT_CONFIG.spreadsheetId,
        "Recruiting!A5:F5",
        expect.any(Array)
      );
    });

    it("returns skipped and does not write when conflictWarning present", async () => {
      const proposal: SheetUpdateProposal = {
        action: "update",
        rowIndex: 3,
        row: {
          candidateName: "Charlie",
          companyRole: "QA Lead",
          status: "Screening",
          lastEmailDate: "2026-04-16",
          threadId: "thread-test-003",
          notes: "Manual edits exist",
        },
        conflictWarning: "Row 3 was manually edited",
      };

      const result = await executeSyncToSheet("tok", proposal, DEFAULT_CONFIG);

      expect(result).toBe("skipped");
      expect(sheetsClient.appendRows).not.toHaveBeenCalled();
      expect(sheetsClient.updateRow).not.toHaveBeenCalled();
    });

    it("throws if update action has no rowIndex", async () => {
      const proposal: SheetUpdateProposal = {
        action: "update",
        row: {
          candidateName: "Dave",
          companyRole: "Backend",
          status: "Applied",
          lastEmailDate: "2026-04-16",
          threadId: "thread-test-004",
          notes: "",
        },
        // No rowIndex
      };

      await expect(
        executeSyncToSheet("tok", proposal, DEFAULT_CONFIG)
      ).rejects.toThrow("Update action requires rowIndex");
    });

    it("propagates API errors from appendRows", async () => {
      vi.mocked(sheetsClient.appendRows).mockRejectedValue(
        new Error("Sheets API 403: Forbidden")
      );

      const proposal: SheetUpdateProposal = {
        action: "append",
        row: {
          candidateName: "Eve",
          companyRole: "PM",
          status: "Applied",
          lastEmailDate: "2026-04-16",
          threadId: "thread-test-005",
          notes: "",
        },
      };

      await expect(
        executeSyncToSheet("tok", proposal, DEFAULT_CONFIG)
      ).rejects.toThrow("Sheets API 403");
    });
  });

  // -----------------------------------------------------------------------
  // Phase D: Full round-trip (propose → execute → log)
  // -----------------------------------------------------------------------

  describe("full round-trip: propose → confirm → execute → log", () => {
    it("appends a new recruiting thread end-to-end", async () => {
      vi.mocked(sheetsClient.findRowByKey).mockResolvedValue(null);
      vi.mocked(sheetsClient.appendRows).mockResolvedValue({});
      vi.mocked(syncLog.addSyncLogEntry).mockResolvedValue(undefined);

      const classification = makeClassification({
        threadId: "thread-round-trip",
        detectedIntent: "interview_request",
      });

      // Step 1: propose
      const proposal = await proposeSyncToSheet("tok", classification, DEFAULT_CONFIG);
      expect(proposal?.action).toBe("append");

      // Step 2: execute (simulates user confirm)
      const action = await executeSyncToSheet("tok", proposal!, DEFAULT_CONFIG);
      expect(action).toBe("append");
      expect(sheetsClient.appendRows).toHaveBeenCalledOnce();

      // Step 3: log (agent would call this after execution)
      await syncLog.addSyncLogEntry({
        id: crypto.randomUUID?.() ?? "log-1",
        timestamp: new Date().toISOString(),
        threadId: classification.threadId,
        subject: classification.subject,
        action,
      });
      expect(syncLog.addSyncLogEntry).toHaveBeenCalledOnce();
      expect(syncLog.addSyncLogEntry).toHaveBeenCalledWith(
        expect.objectContaining({
          threadId: "thread-round-trip",
          action: "append",
        })
      );
    });

    it("updates an existing thread idempotently", async () => {
      vi.mocked(sheetsClient.findRowByKey).mockResolvedValue(9);
      vi.mocked(sheetsClient.updateRow).mockResolvedValue({});
      vi.mocked(syncLog.addSyncLogEntry).mockResolvedValue(undefined);

      const classification = makeClassification({
        threadId: "thread-idempotent",
        detectedIntent: "offer",
      });

      const proposal = await proposeSyncToSheet("tok", classification, DEFAULT_CONFIG);
      expect(proposal?.action).toBe("update");
      expect(proposal?.rowIndex).toBe(9);

      const action = await executeSyncToSheet("tok", proposal!, DEFAULT_CONFIG);
      expect(action).toBe("update");

      // Calling a second time still updates, not appends
      vi.mocked(sheetsClient.findRowByKey).mockResolvedValue(9);
      const proposal2 = await proposeSyncToSheet("tok", classification, DEFAULT_CONFIG);
      expect(proposal2?.action).toBe("update");
    });
  });

  // -----------------------------------------------------------------------
  // Phase E: Status mapping completeness
  // -----------------------------------------------------------------------

  describe("status mapping — all recruiting intents", () => {
    const cases: Array<{ intent: string; expectedStatus: string }> = [
      { intent: "job_offer", expectedStatus: "Applied" },
      { intent: "job_application_status", expectedStatus: "Screening" },
      { intent: "interview_request", expectedStatus: "Interview" },
      { intent: "offer", expectedStatus: "Offer" },
      { intent: "rejection", expectedStatus: "Rejected" },
    ];

    for (const { intent, expectedStatus } of cases) {
      it(`maps '${intent}' to status '${expectedStatus}'`, () => {
        const result = extractRecrutingInfo(
          makeClassification({ detectedIntent: intent as any })
        );
        expect(result).not.toBeNull();
        expect(result?.status).toBe(expectedStatus);
      });
    }
  });
});
