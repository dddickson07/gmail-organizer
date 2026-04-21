/**
 * Unit tests for the Electron Gmail client.
 * Tests: retry logic, concurrency semaphore, helper methods.
 */

import { describe, it, expect, vi, beforeEach, afterEach } from "vitest";
import { GmailClient, buildRawRfc822 } from "../client";

// ─── Fetch mock ───────────────────────────────────────────────────────────────

const mockFetch = vi.fn();
(global as unknown as { fetch: typeof mockFetch }).fetch = mockFetch;

function mockOk(body: unknown, status = 200) {
  return Promise.resolve({
    ok: status >= 200 && status < 300,
    status,
    json: () => Promise.resolve(body),
    text: () => Promise.resolve(JSON.stringify(body)),
  });
}

function mockError(status: number, body = "error") {
  return Promise.resolve({
    ok: false,
    status,
    json: () => Promise.reject(new Error("not json")),
    text: () => Promise.resolve(body),
  });
}

beforeEach(() => {
  vi.useFakeTimers();
  mockFetch.mockReset();
});

afterEach(() => {
  vi.useRealTimers();
});

// ─── Tests ────────────────────────────────────────────────────────────────────

describe("GmailClient", () => {
  describe("listThreads", () => {
    it("calls the correct endpoint with token", async () => {
      mockFetch.mockResolvedValueOnce(
        mockOk({ threads: [{ id: "t1", historyId: "h1" }] })
      );
      const client = new GmailClient("my-token");
      const result = await client.listThreads("is:unread", 10);
      expect(result.threads).toHaveLength(1);
      expect(mockFetch).toHaveBeenCalledWith(
        expect.stringContaining("/threads?"),
        expect.objectContaining({
          headers: expect.objectContaining({
            Authorization: "Bearer my-token",
          }),
        })
      );
    });

    it("caps maxResults at 500", async () => {
      mockFetch.mockResolvedValueOnce(mockOk({ threads: [] }));
      const client = new GmailClient("tok");
      await client.listThreads(undefined, 9999);
      const url: string = mockFetch.mock.calls[0][0];
      expect(url).toContain("maxResults=500");
    });
  });

  describe("searchThreads", () => {
    it("is an alias for listThreads with a query", async () => {
      mockFetch.mockResolvedValueOnce(mockOk({ threads: [] }));
      const client = new GmailClient("tok");
      await client.searchThreads("from:boss@example.com", 5);
      const url: string = mockFetch.mock.calls[0][0];
      expect(url).toContain("q=from");
      expect(url).toContain("maxResults=5");
    });
  });

  describe("markRead / markUnread", () => {
    it("markRead removes UNREAD label", async () => {
      mockFetch.mockResolvedValueOnce(mockOk({ id: "t1" }));
      const client = new GmailClient("tok");
      await client.markRead("t1");
      const body = JSON.parse(mockFetch.mock.calls[0][1].body);
      expect(body.removeLabelIds).toContain("UNREAD");
      expect(body.addLabelIds).not.toContain("UNREAD");
    });

    it("markUnread adds UNREAD label", async () => {
      mockFetch.mockResolvedValueOnce(mockOk({ id: "t1" }));
      const client = new GmailClient("tok");
      await client.markUnread("t1");
      const body = JSON.parse(mockFetch.mock.calls[0][1].body);
      expect(body.addLabelIds).toContain("UNREAD");
    });
  });

  describe("starThread / unstarThread", () => {
    it("starThread adds STARRED label", async () => {
      mockFetch.mockResolvedValueOnce(mockOk({ id: "t1" }));
      const client = new GmailClient("tok");
      await client.starThread("t1");
      const body = JSON.parse(mockFetch.mock.calls[0][1].body);
      expect(body.addLabelIds).toContain("STARRED");
    });

    it("unstarThread removes STARRED label", async () => {
      mockFetch.mockResolvedValueOnce(mockOk({ id: "t1" }));
      const client = new GmailClient("tok");
      await client.unstarThread("t1");
      const body = JSON.parse(mockFetch.mock.calls[0][1].body);
      expect(body.removeLabelIds).toContain("STARRED");
    });
  });

  describe("getAttachments", () => {
    it("collects attachment metadata from message parts", async () => {
      const msg = {
        id: "msg1",
        threadId: "t1",
        payload: {
          mimeType: "multipart/mixed",
          parts: [
            {
              mimeType: "text/plain",
              body: { data: "aGVsbG8=" },
            },
            {
              mimeType: "application/pdf",
              filename: "resume.pdf",
              body: { attachmentId: "att1", size: 12345 },
            },
          ],
        },
      };
      mockFetch.mockResolvedValueOnce(mockOk(msg));
      const client = new GmailClient("tok");
      const attachments = await client.getAttachments("msg1");
      expect(attachments).toHaveLength(1);
      expect(attachments[0].filename).toBe("resume.pdf");
      expect(attachments[0].attachmentId).toBe("att1");
    });
  });

  describe("retry on 429 / 5xx", () => {
    it("retries on 429 and succeeds on second attempt", async () => {
      mockFetch
        .mockResolvedValueOnce(mockError(429))
        .mockResolvedValueOnce(mockOk({ threads: [] }));

      const client = new GmailClient("tok");
      const promise = client.listThreads();

      // Advance timer past first backoff
      await vi.runAllTimersAsync();

      const result = await promise;
      expect(result.threads).toEqual([]);
      expect(mockFetch).toHaveBeenCalledTimes(2);
    });

    it("throws after 3 failed attempts", async () => {
      mockFetch.mockResolvedValue(mockError(500, "server error"));

      const client = new GmailClient("tok");
      const promise = client.listThreads();

      await vi.runAllTimersAsync();

      await expect(promise).rejects.toThrow("Gmail API 500");
      expect(mockFetch).toHaveBeenCalledTimes(4); // 1 + 3 retries
    });
  });

  describe("trashThread", () => {
    it("calls the trash endpoint", async () => {
      mockFetch.mockResolvedValueOnce(mockOk({ id: "t1" }));
      const client = new GmailClient("tok");
      await client.trashThread("t1");
      const url: string = mockFetch.mock.calls[0][0];
      expect(url).toContain("/threads/t1/trash");
    });
  });
});

describe("buildRawRfc822", () => {
  it("produces a non-empty base64url string", () => {
    const raw = buildRawRfc822("to@example.com", "Hello", "Body text");
    expect(raw).toBeTruthy();
    expect(raw).not.toContain("+");
    expect(raw).not.toContain("/");
    expect(raw).not.toContain("=");
  });

  it("decodes back to include subject and to", () => {
    const raw = buildRawRfc822("to@example.com", "My Subject", "Hello world");
    const standard = raw.replace(/-/g, "+").replace(/_/g, "/");
    const decoded = Buffer.from(standard, "base64").toString("utf-8");
    expect(decoded).toContain("To: to@example.com");
    expect(decoded).toContain("Subject: My Subject");
    expect(decoded).toContain("Hello world");
  });
});
