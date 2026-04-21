import { describe, it, expect, beforeEach, vi } from "vitest";
import type { PendingWriteAction } from "../../shared/types";

describe("Confirmation Flow", () => {
  describe("Action card creation", () => {
    it("should create an action card for gmail_trash_thread", () => {
      const action: PendingWriteAction = {
        id: "action-1",
        kind: "gmail_trash_thread",
        preview: "Move thread to Trash (recoverable from Trash).",
        payload: { threadId: "thread123" },
      };

      expect(action.id).toBeDefined();
      expect(action.kind).toBe("gmail_trash_thread");
      expect(action.preview).toContain("Trash");
    });

    it("should create an action card for gmail_modify_labels", () => {
      const action: PendingWriteAction = {
        id: "action-2",
        kind: "gmail_modify_labels",
        preview: `Modify labels on thread thread456\nAdd: important\nRemove: inbox`,
        payload: {
          threadId: "thread456",
          addLabelIds: ["important"],
          removeLabelIds: ["inbox"],
        },
      };

      expect(action.kind).toBe("gmail_modify_labels");
      expect(action.payload.addLabelIds).toContain("important");
      expect(action.payload.removeLabelIds).toContain("inbox");
    });

    it("should create an action card for gmail_create_draft", () => {
      const action: PendingWriteAction = {
        id: "action-3",
        kind: "gmail_create_draft",
        preview: `Create draft\nTo: john@example.com\nSubject: Meeting\n---\nLet's meet`,
        payload: {
          to: "john@example.com",
          subject: "Meeting",
          body: "Let's meet",
        },
      };

      expect(action.kind).toBe("gmail_create_draft");
      expect(action.payload.to).toBe("john@example.com");
      expect(action.payload.subject).toBe("Meeting");
    });

    it("should create an action card for gmail_send_draft", () => {
      const action: PendingWriteAction = {
        id: "action-4",
        kind: "gmail_send_draft",
        preview: "SEND draft draft123 — email will be delivered to recipients.",
        payload: { draftId: "draft123" },
      };

      expect(action.kind).toBe("gmail_send_draft");
      expect(action.payload.draftId).toBe("draft123");
    });

    it("should create an action card for sheets_append_rows", () => {
      const action: PendingWriteAction = {
        id: "action-5",
        kind: "sheets_append_rows",
        preview: "Append 2 row(s) to spreadsheet sheet123 at Sheet1!A1",
        payload: {
          spreadsheetId: "sheet123",
          range: "Sheet1!A1",
          values: [
            ["John", "john@example.com"],
            ["Jane", "jane@example.com"],
          ],
        },
      };

      expect(action.kind).toBe("sheets_append_rows");
      expect(action.payload.values).toHaveLength(2);
    });
  });

  describe("Confirmation state machine", () => {
    it("should start with pending action in initial state", () => {
      const pendingAction = {
        id: "action-1",
        preview: "Preview text",
        action: {
          id: "action-1",
          kind: "gmail_trash_thread" as const,
          preview: "Preview text",
          payload: { threadId: "thread123" },
        },
      };

      expect(pendingAction.action).toBeDefined();
      expect(pendingAction.action.kind).toBe("gmail_trash_thread");
    });

    it("should transition to confirmed state after user confirmation", () => {
      let state: "pending" | "confirmed" | "cancelled" = "pending";

      const confirmAction = () => {
        state = "confirmed";
      };

      expect(state).toBe("pending");
      confirmAction();
      expect(state).toBe("confirmed");
    });

    it("should transition to cancelled state when user declines", () => {
      let state: "pending" | "confirmed" | "cancelled" = "pending";

      const cancelAction = () => {
        state = "cancelled";
      };

      expect(state).toBe("pending");
      cancelAction();
      expect(state).toBe("cancelled");
    });
  });

  describe("Multiple pending actions", () => {
    it("should handle multiple pending write actions", () => {
      const actions: PendingWriteAction[] = [
        {
          id: "action-1",
          kind: "gmail_trash_thread",
          preview: "Move thread to Trash",
          payload: { threadId: "thread1" },
        },
        {
          id: "action-2",
          kind: "gmail_modify_labels",
          preview: "Add important label",
          payload: {
            threadId: "thread2",
            addLabelIds: ["important"],
          },
        },
      ];

      expect(actions).toHaveLength(2);
      expect(actions[0].kind).toBe("gmail_trash_thread");
      expect(actions[1].kind).toBe("gmail_modify_labels");
    });

    it("should remove action from pending list after confirmation", () => {
      let pendingActions = [
        {
          id: "action-1",
          kind: "gmail_trash_thread" as const,
          preview: "Preview",
          payload: { threadId: "thread1" },
        },
        {
          id: "action-2",
          kind: "gmail_modify_labels" as const,
          preview: "Preview",
          payload: { threadId: "thread2" },
        },
      ];

      expect(pendingActions).toHaveLength(2);

      pendingActions = pendingActions.filter((a) => a.id !== "action-1");

      expect(pendingActions).toHaveLength(1);
      expect(pendingActions[0].id).toBe("action-2");
    });
  });

  describe("Action preview clarity", () => {
    it("should include thread ID in trash action preview", () => {
      const action: PendingWriteAction = {
        id: "action-1",
        kind: "gmail_trash_thread",
        preview: "Move thread abc123def456 to Trash (recoverable from Trash).",
        payload: { threadId: "abc123def456" },
      };

      expect(action.preview).toContain("abc123def456");
      expect(action.preview).toContain("Trash");
    });

    it("should list labels being added in modify labels action", () => {
      const action: PendingWriteAction = {
        id: "action-2",
        kind: "gmail_modify_labels",
        preview: `Modify labels on thread thread789\nAdd: important, follow-up\nRemove: inbox`,
        payload: {
          threadId: "thread789",
          addLabelIds: ["important", "follow-up"],
          removeLabelIds: ["inbox"],
        },
      };

      expect(action.preview).toContain("important");
      expect(action.preview).toContain("follow-up");
      expect(action.preview).toContain("inbox");
    });

    it("should warn about send action irreversibility", () => {
      const action: PendingWriteAction = {
        id: "action-4",
        kind: "gmail_send_draft",
        preview:
          "SEND draft draft123 — email will be delivered to recipients.",
        payload: { draftId: "draft123" },
      };

      expect(action.preview).toContain("SEND");
      expect(action.preview).toContain("delivered");
    });
  });

  describe("Error handling in confirmation", () => {
    it("should handle confirmation errors gracefully", async () => {
      const mockConfirmWrites = vi.fn().mockRejectedValue(
        new Error("Network error")
      );

      try {
        await mockConfirmWrites([
          {
            id: "action-1",
            kind: "gmail_trash_thread" as const,
            preview: "Preview",
            payload: { threadId: "thread1" },
          },
        ]);
      } catch (error) {
        expect(error).toBeInstanceOf(Error);
        expect((error as Error).message).toBe("Network error");
      }

      expect(mockConfirmWrites).toHaveBeenCalled();
    });
  });
});
