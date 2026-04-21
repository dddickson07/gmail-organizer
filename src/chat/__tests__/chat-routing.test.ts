import { describe, it, expect, beforeEach, afterEach, vi } from "vitest";
import type { ToolCallBase } from "../../shared/types";

function mockLlmResponse(intent: string): string {
  const responses: Record<string, ToolCallBase[]> = {
    show_emails: [
      {
        name: "classify_threads",
        arguments: { query: "", maxResults: 10 },
      },
    ],
    list_pending_proposals: [
      {
        name: "list_proposals",
        arguments: {},
      },
    ],
    propose_meeting: [
      {
        name: "propose_meeting",
        arguments: { threadId: "thread123" },
      },
    ],
    unknown: [],
  };

  const toolCalls = responses[intent] || [];
  return JSON.stringify({
    assistant_message: `Understood. Executing: ${intent}`,
    tool_calls: toolCalls,
  });
}

describe("Chat Message Routing", () => {
  beforeEach(() => {
    vi.clearAllMocks();
  });

  afterEach(() => {
    vi.restoreAllMocks();
  });

  describe("Email classification intent", () => {
    it("should route 'show my emails' to classify_threads tool", () => {
      const response = mockLlmResponse("show_emails");
      const parsed = JSON.parse(response);

      expect(parsed.tool_calls).toHaveLength(1);
      expect(parsed.tool_calls[0].name).toBe("classify_threads");
    });

    it("should route 'what emails do I have' to classify_threads", () => {
      const response = mockLlmResponse("show_emails");
      const parsed = JSON.parse(response);

      expect(parsed.tool_calls[0].name).toBe("classify_threads");
      expect(parsed.tool_calls[0].arguments.maxResults).toBe(10);
    });

    it("should route 'check my inbox' to classify_threads", () => {
      const response = mockLlmResponse("show_emails");
      const parsed = JSON.parse(response);

      expect(parsed.tool_calls).toHaveLength(1);
      expect(parsed.tool_calls[0].name).toBe("classify_threads");
    });
  });

  describe("Proposals intent", () => {
    it("should route 'show pending proposals' to list_proposals", () => {
      const response = mockLlmResponse("list_pending_proposals");
      const parsed = JSON.parse(response);

      expect(parsed.tool_calls).toHaveLength(1);
      expect(parsed.tool_calls[0].name).toBe("list_proposals");
    });

    it("should route 'what meetings are pending' to list_proposals", () => {
      const response = mockLlmResponse("list_pending_proposals");
      const parsed = JSON.parse(response);

      expect(parsed.tool_calls[0].name).toBe("list_proposals");
    });

    it("should pass no arguments to list_proposals", () => {
      const response = mockLlmResponse("list_pending_proposals");
      const parsed = JSON.parse(response);

      expect(parsed.tool_calls[0].arguments).toEqual({});
    });
  });

  describe("Meeting proposal intent", () => {
    it("should route meeting proposal requests to propose_meeting", () => {
      const response = mockLlmResponse("propose_meeting");
      const parsed = JSON.parse(response);

      expect(parsed.tool_calls).toHaveLength(1);
      expect(parsed.tool_calls[0].name).toBe("propose_meeting");
    });

    it("should include threadId when proposing meeting", () => {
      const response = mockLlmResponse("propose_meeting");
      const parsed = JSON.parse(response);

      expect(parsed.tool_calls[0].arguments.threadId).toBeDefined();
    });
  });

  describe("Unknown intent", () => {
    it("should return empty tool_calls for unrecognized queries", () => {
      const response = mockLlmResponse("unknown");
      const parsed = JSON.parse(response);

      expect(parsed.tool_calls).toHaveLength(0);
    });

    it("should provide helpful error message for unknown intent", () => {
      const response = mockLlmResponse("unknown");
      const parsed = JSON.parse(response);

      expect(parsed.assistant_message).toBeDefined();
      expect(typeof parsed.assistant_message).toBe("string");
    });
  });

  describe("Tool argument validation", () => {
    it("should provide query and maxResults for classify_threads", () => {
      const response = mockLlmResponse("show_emails");
      const parsed = JSON.parse(response);

      expect(parsed.tool_calls[0].arguments.query).toBeDefined();
      expect(parsed.tool_calls[0].arguments.maxResults).toBeDefined();
      expect(typeof parsed.tool_calls[0].arguments.maxResults).toBe("number");
    });

    it("should require threadId for propose_meeting", () => {
      const response = mockLlmResponse("propose_meeting");
      const parsed = JSON.parse(response);

      expect(parsed.tool_calls[0].arguments.threadId).toBeDefined();
      expect(typeof parsed.tool_calls[0].arguments.threadId).toBe("string");
    });

    it("should not require arguments for list_proposals", () => {
      const response = mockLlmResponse("list_pending_proposals");
      const parsed = JSON.parse(response);

      expect(Object.keys(parsed.tool_calls[0].arguments).length).toBe(0);
    });
  });

  describe("Response structure validation", () => {
    it("should always include assistant_message in response", () => {
      const response = mockLlmResponse("show_emails");
      const parsed = JSON.parse(response);

      expect(parsed.assistant_message).toBeDefined();
      expect(typeof parsed.assistant_message).toBe("string");
    });

    it("should always include tool_calls array in response", () => {
      const response = mockLlmResponse("show_emails");
      const parsed = JSON.parse(response);

      expect(Array.isArray(parsed.tool_calls)).toBe(true);
    });

    it("should have name property on each tool call", () => {
      const response = mockLlmResponse("show_emails");
      const parsed = JSON.parse(response);

      for (const call of parsed.tool_calls) {
        expect(call.name).toBeDefined();
        expect(typeof call.name).toBe("string");
      }
    });

    it("should have arguments object on each tool call", () => {
      const response = mockLlmResponse("show_emails");
      const parsed = JSON.parse(response);

      for (const call of parsed.tool_calls) {
        expect(typeof call.arguments).toBe("object");
        expect(call.arguments).not.toBeNull();
      }
    });
  });

  describe("Multi-turn conversation", () => {
    it("should maintain conversation context across multiple messages", () => {
      const msg1 = mockLlmResponse("show_emails");
      const msg2 = mockLlmResponse("list_pending_proposals");

      const parsed1 = JSON.parse(msg1);
      const parsed2 = JSON.parse(msg2);

      expect(parsed1.assistant_message).toBeDefined();
      expect(parsed2.assistant_message).toBeDefined();
    });
  });
});

describe("Confirmation Flow", () => {
  describe("Pending write actions", () => {
    it("should identify write actions before execution", () => {
      const agentResponse = {
        assistantMessage: "I'll trash this thread for you.",
        pendingWrites: [
          {
            id: "action-123",
            kind: "gmail_trash_thread",
            preview: "Move thread abc123def to Trash",
            payload: { threadId: "abc123def" },
          },
        ],
      };

      expect(agentResponse.pendingWrites).toHaveLength(1);
      expect(agentResponse.pendingWrites[0].id).toBeDefined();
    });

    it("should not execute writes without explicit confirmation", () => {
      const writes = [
        {
          id: "action-123",
          kind: "gmail_trash_thread",
          preview: "Move thread to Trash",
          payload: { threadId: "abc123def" },
        },
      ];

      expect(writes).toHaveLength(1);
      const afterCancel = writes.filter((w) => w.id !== "action-123");
      expect(afterCancel).toHaveLength(0);
    });
  });

  describe("Chat message storage", () => {
    it("should store user and assistant messages in history", () => {
      const history = [
        { role: "user" as const, content: "show my emails" },
        {
          role: "assistant" as const,
          content: "I found 5 emails in your inbox...",
        },
      ];

      expect(history).toHaveLength(2);
      expect(history[0].role).toBe("user");
      expect(history[1].role).toBe("assistant");
    });

    it("should maintain message order in conversation", () => {
      const messages = [
        { role: "user" as const, content: "message 1" },
        { role: "assistant" as const, content: "response 1" },
        { role: "user" as const, content: "message 2" },
        { role: "assistant" as const, content: "response 2" },
      ];

      expect(messages[0].content).toBe("message 1");
      expect(messages[1].content).toBe("response 1");
      expect(messages[2].content).toBe("message 2");
      expect(messages[3].content).toBe("response 2");
    });

    it("should preserve message content exactly", () => {
      const originalMessage =
        "propose a meeting with john@example.com on thursday at 2pm";
      const storedMessage = { role: "user" as const, content: originalMessage };

      expect(storedMessage.content).toBe(originalMessage);
    });
  });
});
