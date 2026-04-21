/**
 * Unit tests for Phase 4 recruiter sync logic.
 * Tests: idempotency, conflict detection, status mapping.
 */

import { describe, it, expect, vi, beforeEach } from "vitest";
import type { ClassificationResult } from "../../classify/types";
import {
  extractRecrutingInfo,
  proposeSyncToSheet,
  executeSyncToSheet,
} from "../recruiter-sync";
import * as sheetsClient from "../client";

// Mock the sheets client
vi.mock("../client", () => ({
  findRowByKey: vi.fn(),
  updateRow: vi.fn(),
  appendRows: vi.fn(),
  getSheetValues: vi.fn(),
}));

describe("Recruiter Sync", () => {
  beforeEach(() => {
    vi.clearAllMocks();
  });

  describe("extractRecrutingInfo", () => {
    it("extracts recruiting info for interview_request intent", () => {
      const classification: ClassificationResult = {
        threadId: "thread123",
        subject: "Interview scheduled for Software Engineer at Acme Corp",
        from: "John Doe <john@acme.com>",
        to: "candidate@example.com",
        date: "2026-04-16T10:00:00Z",
        detectedIntent: "interview_request",
        confidence: 0.95,
        proposedTimes: [],
        attendees: [],
        meetingPhrases: [],
        reasoningNotes: "Interview confirmation email",
      };

      const result = extractRecrutingInfo(classification);

      expect(result).toBeTruthy();
      expect(result?.candidateName).toBe("John Doe");
      expect(result?.status).toBe("Interview");
      expect(result?.threadId).toBe("thread123");
    });

    it("extracts recruiting info for offer intent", () => {
      const classification: ClassificationResult = {
        threadId: "thread456",
        subject: "Offer: Software Engineer Role at TechCorp",
        from: "Jane Smith <jane@techcorp.com>",
        to: "candidate@example.com",
        date: "2026-04-15T14:00:00Z",
        detectedIntent: "offer",
        confidence: 0.98,
        proposedTimes: [],
        attendees: [],
        meetingPhrases: [],
        reasoningNotes: "Job offer email",
      };

      const result = extractRecrutingInfo(classification);

      expect(result).toBeTruthy();
      expect(result?.status).toBe("Offer");
      expect(result?.companyRole).toContain("TechCorp");
    });

    it("returns null for non-recruiting intents", () => {
      const classification: ClassificationResult = {
        threadId: "thread789",
        subject: "Let's schedule a meeting",
        from: "alice@example.com",
        to: "bob@example.com",
        date: "2026-04-16T10:00:00Z",
        detectedIntent: "meeting_request",
        confidence: 0.8,
        proposedTimes: [],
        attendees: [],
        meetingPhrases: [],
      };

      const result = extractRecrutingInfo(classification);

      expect(result).toBeNull();
    });

    it("maps rejection intent to Rejected status", () => {
      const classification: ClassificationResult = {
        threadId: "thread999",
        subject: "Application Status Update",
        from: "recruiter@company.com",
        to: "candidate@example.com",
        date: "2026-04-16T09:00:00Z",
        detectedIntent: "rejection",
        confidence: 0.9,
        proposedTimes: [],
        attendees: [],
        meetingPhrases: [],
      };

      const result = extractRecrutingInfo(classification);

      expect(result?.status).toBe("Rejected");
    });
  });

  describe("proposeSyncToSheet (idempotency)", () => {
    it("proposes append for new thread", async () => {
      const classification: ClassificationResult = {
        threadId: "thread_new",
        subject: "Interview next week",
        from: "hr@company.com",
        to: "candidate@example.com",
        date: "2026-04-16",
        detectedIntent: "interview_request",
        confidence: 0.9,
        proposedTimes: [],
        attendees: [],
        meetingPhrases: [],
      };

      vi.mocked(sheetsClient.findRowByKey).mockResolvedValue(null);

      const proposal = await proposeSyncToSheet(
        "token",
        classification,
        {
          spreadsheetId: "sheet123",
          sheetName: "Recruiting",
        }
      );

      expect(proposal).toBeTruthy();
      expect(proposal?.action).toBe("append");
      expect(proposal?.rowIndex).toBeUndefined();
    });

    it("proposes update for existing thread (idempotent)", async () => {
      const classification: ClassificationResult = {
        threadId: "thread_existing",
        subject: "Interview rescheduled",
        from: "hr@company.com",
        to: "candidate@example.com",
        date: "2026-04-17",
        detectedIntent: "interview_request",
        confidence: 0.9,
        proposedTimes: [],
        attendees: [],
        meetingPhrases: [],
      };

      // Simulate existing row at row 5
      vi.mocked(sheetsClient.findRowByKey).mockResolvedValue(5);

      const proposal = await proposeSyncToSheet(
        "token",
        classification,
        {
          spreadsheetId: "sheet123",
          sheetName: "Recruiting",
        }
      );

      expect(proposal).toBeTruthy();
      expect(proposal?.action).toBe("update");
      expect(proposal?.rowIndex).toBe(5);
    });

    it("running sync twice with same thread updates (not duplicates)", async () => {
      const classification: ClassificationResult = {
        threadId: "thread_dup",
        subject: "Interview update",
        from: "hr@company.com",
        to: "candidate@example.com",
        date: "2026-04-16",
        detectedIntent: "interview_request",
        confidence: 0.9,
        proposedTimes: [],
        attendees: [],
        meetingPhrases: [],
      };

      // First call: no existing row
      vi.mocked(sheetsClient.findRowByKey).mockResolvedValueOnce(null);
      const proposal1 = await proposeSyncToSheet("token", classification, {
        spreadsheetId: "sheet123",
        sheetName: "Recruiting",
      });
      expect(proposal1?.action).toBe("append");

      // Second call: row exists
      vi.mocked(sheetsClient.findRowByKey).mockResolvedValueOnce(5);
      const proposal2 = await proposeSyncToSheet("token", classification, {
        spreadsheetId: "sheet123",
        sheetName: "Recruiting",
      });
      expect(proposal2?.action).toBe("update");
    });
  });

  describe("executeSyncToSheet", () => {
    it("executes append action", async () => {
      const proposal = {
        action: "append" as const,
        row: {
          candidateName: "Alice",
          companyRole: "Senior Engineer",
          status: "Interview" as const,
          lastEmailDate: "2026-04-16",
          threadId: "thread123",
          notes: "Promising candidate",
        },
      };

      await executeSyncToSheet("token", proposal, {
        spreadsheetId: "sheet123",
        sheetName: "Recruiting",
      });

      expect(sheetsClient.appendRows).toHaveBeenCalledOnce();
    });

    it("executes update action", async () => {
      const proposal = {
        action: "update" as const,
        row: {
          candidateName: "Bob",
          companyRole: "Frontend Dev",
          status: "Offer" as const,
          lastEmailDate: "2026-04-17",
          threadId: "thread456",
          notes: "Sent offer",
        },
        rowIndex: 5,
      };

      await executeSyncToSheet("token", proposal, {
        spreadsheetId: "sheet123",
        sheetName: "Recruiting",
      });

      expect(sheetsClient.updateRow).toHaveBeenCalledOnce();
    });

    it("skips update if conflict warning present", async () => {
      const proposal = {
        action: "update" as const,
        row: {
          candidateName: "Charlie",
          companyRole: "QA",
          status: "Screening" as const,
          lastEmailDate: "2026-04-16",
          threadId: "thread789",
          notes: "Manual edits",
        },
        rowIndex: 3,
        conflictWarning: "Row was manually edited",
      };

      const result = await executeSyncToSheet("token", proposal, {
        spreadsheetId: "sheet123",
        sheetName: "Recruiting",
      });

      expect(result).toBe("skipped");
      expect(sheetsClient.updateRow).not.toHaveBeenCalled();
    });
  });

  describe("Recruiting status values", () => {
    it("maps all intents to valid statuses", () => {
      const intents = [
        { intent: "job_offer", expectedStatus: "Applied" },
        { intent: "job_application_status", expectedStatus: "Screening" },
        { intent: "interview_request", expectedStatus: "Interview" },
        { intent: "offer", expectedStatus: "Offer" },
        { intent: "rejection", expectedStatus: "Rejected" },
      ];

      for (const { intent, expectedStatus } of intents) {
        const classification: ClassificationResult = {
          threadId: "thread",
          subject: "Test",
          from: "sender@example.com",
          to: "recipient@example.com",
          date: "2026-04-16",
          detectedIntent: intent as any,
          confidence: 0.9,
          proposedTimes: [],
          attendees: [],
          meetingPhrases: [],
        };

        const result = extractRecrutingInfo(classification);
        expect(result?.status).toBe(expectedStatus);
      }
    });
  });
});
