/**
 * Unit tests for recruiter sync — ported from extension.
 * Mocks: sheets client (no changes needed vs extension version).
 */

import { describe, it, expect, vi, beforeEach } from "vitest";
import type { ClassificationResult } from "../../classify/types";
import {
  extractRecrutingInfo,
  proposeSyncToSheet,
  executeSyncToSheet,
  type RecruitingConfig,
  type SheetUpdateProposal,
} from "../recruiter-sync";
import * as sheetsClient from "../client";

vi.mock("../client", () => ({
  findRowByKey: vi.fn(),
  updateRow: vi.fn(),
  appendRows: vi.fn(),
  getSheetValues: vi.fn(),
}));

const DEFAULT_CONFIG: RecruitingConfig = {
  spreadsheetId: "sheet-abc",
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

describe("Recruiter Sync", () => {
  beforeEach(() => vi.clearAllMocks());

  // ── extractRecrutingInfo ─────────────────────────────────────────────────

  describe("extractRecrutingInfo", () => {
    it("extracts name from 'First Last <email>' format", () => {
      const r = extractRecrutingInfo(makeClassification({ from: "Bob Builder <bob@example.com>" }));
      expect(r?.candidateName).toBe("Bob Builder");
    });

    it("falls back to full from string when no angle-bracket format", () => {
      const r = extractRecrutingInfo(makeClassification({ from: "recruiter@example.com" }));
      expect(r?.candidateName).toBe("recruiter@example.com");
    });

    it("maps interview_request → Interview", () => {
      const r = extractRecrutingInfo(makeClassification({ detectedIntent: "interview_request" }));
      expect(r?.status).toBe("Interview");
    });

    it("maps offer → Offer", () => {
      const r = extractRecrutingInfo(makeClassification({ detectedIntent: "offer" }));
      expect(r?.status).toBe("Offer");
    });

    it("maps rejection → Rejected", () => {
      const r = extractRecrutingInfo(makeClassification({ detectedIntent: "rejection" }));
      expect(r?.status).toBe("Rejected");
    });

    it("maps job_application_status → Screening", () => {
      const r = extractRecrutingInfo(makeClassification({ detectedIntent: "job_application_status" }));
      expect(r?.status).toBe("Screening");
    });

    it("maps job_offer → Applied", () => {
      const r = extractRecrutingInfo(makeClassification({ detectedIntent: "job_offer" }));
      expect(r?.status).toBe("Applied");
    });

    it("returns null for non-recruiting intent", () => {
      expect(
        extractRecrutingInfo(makeClassification({ detectedIntent: "meeting_request" }))
      ).toBeNull();
    });

    it("sets threadId from classification", () => {
      const r = extractRecrutingInfo(makeClassification({ threadId: "xyz" }));
      expect(r?.threadId).toBe("xyz");
    });

    it("trims date to YYYY-MM-DD", () => {
      const r = extractRecrutingInfo(makeClassification({ date: "2026-04-16T10:00:00Z" }));
      expect(r?.lastEmailDate).toBe("2026-04-16");
    });

    it("uses reasoningNotes as notes when available", () => {
      const r = extractRecrutingInfo(makeClassification({ reasoningNotes: "Very strong" }));
      expect(r?.notes).toBe("Very strong");
    });

    it("falls back to subject for notes when no reasoningNotes", () => {
      const r = extractRecrutingInfo(
        makeClassification({ subject: "Interview next Monday", reasoningNotes: undefined })
      );
      expect(r?.notes).toContain("Interview next Monday");
    });
  });

  // ── proposeSyncToSheet ───────────────────────────────────────────────────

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
      const proposal = await proposeSyncToSheet("tok", makeClassification(), DEFAULT_CONFIG);
      expect(proposal?.action).toBe("append");
      expect(proposal?.rowIndex).toBeUndefined();
    });

    it("proposes update when thread already exists", async () => {
      vi.mocked(sheetsClient.findRowByKey).mockResolvedValue(7);
      const proposal = await proposeSyncToSheet("tok", makeClassification(), DEFAULT_CONFIG);
      expect(proposal?.action).toBe("update");
      expect(proposal?.rowIndex).toBe(7);
    });

    it("looks up by column E (Thread ID)", async () => {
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

    it("second call with same thread proposes update", async () => {
      vi.mocked(sheetsClient.findRowByKey).mockResolvedValueOnce(null);
      const p1 = await proposeSyncToSheet("tok", makeClassification(), DEFAULT_CONFIG);
      expect(p1?.action).toBe("append");

      vi.mocked(sheetsClient.findRowByKey).mockResolvedValueOnce(5);
      const p2 = await proposeSyncToSheet("tok", makeClassification(), DEFAULT_CONFIG);
      expect(p2?.action).toBe("update");
    });
  });

  // ── executeSyncToSheet ───────────────────────────────────────────────────

  describe("executeSyncToSheet", () => {
    it("calls appendRows for append action", async () => {
      vi.mocked(sheetsClient.appendRows).mockResolvedValue({});
      const proposal: SheetUpdateProposal = {
        action: "append",
        row: {
          candidateName: "Alice",
          companyRole: "Engineer",
          status: "Interview",
          lastEmailDate: "2026-04-16",
          threadId: "t1",
          notes: "note",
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
          companyRole: "Dev",
          status: "Offer",
          lastEmailDate: "2026-04-17",
          threadId: "t2",
          notes: "",
        },
      };
      const result = await executeSyncToSheet("tok", proposal, DEFAULT_CONFIG);
      expect(result).toBe("update");
      expect(sheetsClient.updateRow).toHaveBeenCalledWith(
        "tok",
        DEFAULT_CONFIG.spreadsheetId,
        "Recruiting!A5:F5",
        expect.any(Array)
      );
    });

    it("returns skipped and skips write when conflictWarning present", async () => {
      const proposal: SheetUpdateProposal = {
        action: "update",
        rowIndex: 3,
        row: {
          candidateName: "Charlie",
          companyRole: "QA",
          status: "Screening",
          lastEmailDate: "2026-04-16",
          threadId: "t3",
          notes: "",
        },
        conflictWarning: "Row 3 was manually edited",
      };
      const result = await executeSyncToSheet("tok", proposal, DEFAULT_CONFIG);
      expect(result).toBe("skipped");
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
          threadId: "t4",
          notes: "",
        },
      };
      await expect(
        executeSyncToSheet("tok", proposal, DEFAULT_CONFIG)
      ).rejects.toThrow("rowIndex");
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
          threadId: "t5",
          notes: "",
        },
      };
      await expect(
        executeSyncToSheet("tok", proposal, DEFAULT_CONFIG)
      ).rejects.toThrow("Sheets API 403");
    });
  });

  // ── Full round-trip ──────────────────────────────────────────────────────

  describe("full round-trip: propose → execute", () => {
    it("appends a new recruiting thread end-to-end", async () => {
      vi.mocked(sheetsClient.findRowByKey).mockResolvedValue(null);
      vi.mocked(sheetsClient.appendRows).mockResolvedValue({});

      const classification = makeClassification({ detectedIntent: "interview_request" });
      const proposal = await proposeSyncToSheet("tok", classification, DEFAULT_CONFIG);
      expect(proposal?.action).toBe("append");

      const action = await executeSyncToSheet("tok", proposal!, DEFAULT_CONFIG);
      expect(action).toBe("append");
    });

    it("updates an existing thread idempotently", async () => {
      vi.mocked(sheetsClient.findRowByKey).mockResolvedValue(9);
      vi.mocked(sheetsClient.updateRow).mockResolvedValue({});

      const classification = makeClassification({ detectedIntent: "offer" });
      const proposal = await proposeSyncToSheet("tok", classification, DEFAULT_CONFIG);
      expect(proposal?.action).toBe("update");
      expect(proposal?.rowIndex).toBe(9);

      const action = await executeSyncToSheet("tok", proposal!, DEFAULT_CONFIG);
      expect(action).toBe("update");

      // Second call still proposes update, not append
      vi.mocked(sheetsClient.findRowByKey).mockResolvedValue(9);
      const proposal2 = await proposeSyncToSheet("tok", classification, DEFAULT_CONFIG);
      expect(proposal2?.action).toBe("update");
    });
  });
});
