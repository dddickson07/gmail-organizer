/**
 * Gmail API client for Electron main/renderer process.
 * Improvements over the extension version:
 *   - Singleton class taking accessToken in constructor
 *   - Exponential backoff retry (3 attempts) on 429 / 5xx
 *   - Rate limiting: max 10 concurrent in-flight requests
 *   - New: markRead, markUnread, starThread, unstarThread, getAttachments
 *   - New: searchThreads for full-text search
 */

const BASE = "https://gmail.googleapis.com/gmail/v1/users/me";
const MAX_CONCURRENT = 10;
const MAX_RETRIES = 3;

// ─── Concurrency limiter ─────────────────────────────────────────────────────

class Semaphore {
  private count: number;
  private queue: Array<() => void> = [];

  constructor(max: number) {
    this.count = max;
  }

  async acquire(): Promise<void> {
    if (this.count > 0) {
      this.count--;
      return;
    }
    return new Promise((resolve) => this.queue.push(resolve));
  }

  release(): void {
    if (this.queue.length > 0) {
      const next = this.queue.shift()!;
      next();
    } else {
      this.count++;
    }
  }
}

// ─── Types ────────────────────────────────────────────────────────────────────

export interface GmailMessage {
  id: string;
  threadId: string;
  labelIds?: string[];
  snippet?: string;
  internalDate?: string;
  payload?: {
    mimeType?: string;
    headers?: Array<{ name: string; value: string }>;
    parts?: GmailMessagePart[];
    body?: { data?: string; size?: number; attachmentId?: string };
  };
  sizeEstimate?: number;
}

export interface GmailMessagePart {
  partId?: string;
  mimeType?: string;
  filename?: string;
  headers?: Array<{ name: string; value: string }>;
  body?: { data?: string; size?: number; attachmentId?: string };
  parts?: GmailMessagePart[];
}

export interface GmailThread {
  id: string;
  historyId?: string;
  messages?: GmailMessage[];
}

export interface GmailAttachment {
  messageId: string;
  attachmentId: string;
  filename: string;
  mimeType: string;
  size: number;
  data?: string; // base64url encoded, populated when fetched
}

export interface GmailLabel {
  id: string;
  name: string;
  type: string;
}

export interface ThreadListResponse {
  threads?: Array<{ id: string; historyId: string }>;
  resultSizeEstimate?: number;
  nextPageToken?: string;
}

// ─── GmailClient singleton class ──────────────────────────────────────────────

export class GmailClient {
  private readonly accessToken: string;
  private readonly semaphore: Semaphore;

  constructor(accessToken: string) {
    this.accessToken = accessToken;
    this.semaphore = new Semaphore(MAX_CONCURRENT);
  }

  // ── Internal fetch with retry + rate limiting ───────────────────────────

  private async fetch<T>(path: string, init?: RequestInit): Promise<T> {
    await this.semaphore.acquire();
    try {
      return await this.fetchWithRetry<T>(path, init);
    } finally {
      this.semaphore.release();
    }
  }

  private async fetchWithRetry<T>(
    path: string,
    init?: RequestInit,
    attempt = 0
  ): Promise<T> {
    const res = await fetch(`${BASE}${path}`, {
      ...init,
      headers: {
        Authorization: `Bearer ${this.accessToken}`,
        ...(init?.headers as Record<string, string>),
      },
    });

    // Retryable status codes
    if ((res.status === 429 || res.status >= 500) && attempt < MAX_RETRIES) {
      const backoffMs = Math.pow(2, attempt) * 500 + Math.random() * 200;
      await sleep(backoffMs);
      return this.fetchWithRetry<T>(path, init, attempt + 1);
    }

    if (!res.ok) {
      const text = await res.text();
      throw new Error(`Gmail API ${res.status}: ${text.slice(0, 400)}`);
    }

    return res.json() as Promise<T>;
  }

  // ── Thread listing & search ──────────────────────────────────────────────

  async listThreads(
    query?: string,
    maxResults = 50
  ): Promise<ThreadListResponse> {
    const q = new URLSearchParams();
    if (query) q.set("q", query);
    q.set("maxResults", String(Math.min(maxResults, 500)));
    return this.fetch<ThreadListResponse>(`/threads?${q}`);
  }

  /**
   * Full-text search across Gmail using the standard search syntax.
   * Same as listThreads but expresses intent explicitly.
   */
  async searchThreads(
    query: string,
    maxResults = 50
  ): Promise<ThreadListResponse> {
    return this.listThreads(query, maxResults);
  }

  // ── Thread fetching ──────────────────────────────────────────────────────

  async getThread(
    threadId: string,
    format: "full" | "metadata" | "minimal" = "metadata"
  ): Promise<GmailThread> {
    return this.fetch<GmailThread>(
      `/threads/${encodeURIComponent(threadId)}?format=${format}`
    );
  }

  async getThreadFull(threadId: string): Promise<GmailThread> {
    return this.getThread(threadId, "full");
  }

  // ── Label management ─────────────────────────────────────────────────────

  async listLabels(): Promise<{ labels?: GmailLabel[] }> {
    return this.fetch<{ labels?: GmailLabel[] }>("/labels");
  }

  async modifyThreadLabels(
    threadId: string,
    addLabelIds: string[] = [],
    removeLabelIds: string[] = []
  ): Promise<GmailThread> {
    return this.fetch<GmailThread>(
      `/threads/${encodeURIComponent(threadId)}/modify`,
      {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ addLabelIds, removeLabelIds }),
      }
    );
  }

  // ── Read / unread helpers ────────────────────────────────────────────────

  async markRead(threadId: string): Promise<GmailThread> {
    return this.modifyThreadLabels(threadId, [], ["UNREAD"]);
  }

  async markUnread(threadId: string): Promise<GmailThread> {
    return this.modifyThreadLabels(threadId, ["UNREAD"], []);
  }

  // ── Star / unstar helpers ────────────────────────────────────────────────

  async starThread(threadId: string): Promise<GmailThread> {
    return this.modifyThreadLabels(threadId, ["STARRED"], []);
  }

  async unstarThread(threadId: string): Promise<GmailThread> {
    return this.modifyThreadLabels(threadId, [], ["STARRED"]);
  }

  // ── Trash ────────────────────────────────────────────────────────────────

  async trashThread(threadId: string): Promise<GmailThread> {
    return this.fetch<GmailThread>(
      `/threads/${encodeURIComponent(threadId)}/trash`,
      { method: "POST" }
    );
  }

  // ── Drafts ───────────────────────────────────────────────────────────────

  async createDraft(body: {
    message: { raw: string; threadId?: string };
  }): Promise<{ id: string }> {
    return this.fetch<{ id: string }>("/drafts", {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify(body),
    });
  }

  async sendDraft(draftId: string): Promise<GmailMessage> {
    return this.fetch<GmailMessage>("/drafts/send", {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ id: draftId }),
    });
  }

  // ── Attachments ──────────────────────────────────────────────────────────

  /**
   * List all attachments in a message (does NOT download data).
   */
  async getAttachments(messageId: string): Promise<GmailAttachment[]> {
    const msg = await this.fetch<GmailMessage>(
      `/messages/${encodeURIComponent(messageId)}?format=full`
    );
    return collectAttachments(msg, messageId);
  }

  /**
   * Download the raw data for a specific attachment.
   */
  async downloadAttachment(
    messageId: string,
    attachmentId: string
  ): Promise<string> {
    const result = await this.fetch<{ size: number; data: string }>(
      `/messages/${encodeURIComponent(messageId)}/attachments/${encodeURIComponent(attachmentId)}`
    );
    return result.data; // base64url encoded
  }
}

// ─── Standalone functional helpers (for backward compatibility) ───────────────

export async function listThreads(
  token: string,
  query?: string,
  maxResults = 50
): Promise<ThreadListResponse> {
  return new GmailClient(token).listThreads(query, maxResults);
}

export async function getThread(
  token: string,
  threadId: string,
  format: "full" | "metadata" | "minimal" = "metadata"
): Promise<GmailThread> {
  return new GmailClient(token).getThread(threadId, format);
}

export async function getThreadFull(
  token: string,
  threadId: string
): Promise<GmailThread> {
  return new GmailClient(token).getThreadFull(threadId);
}

export async function listLabels(
  token: string
): Promise<{ labels?: GmailLabel[] }> {
  return new GmailClient(token).listLabels();
}

export async function modifyThreadLabels(
  token: string,
  threadId: string,
  addLabelIds: string[] = [],
  removeLabelIds: string[] = []
): Promise<GmailThread> {
  return new GmailClient(token).modifyThreadLabels(
    threadId,
    addLabelIds,
    removeLabelIds
  );
}

export async function trashThread(
  token: string,
  threadId: string
): Promise<GmailThread> {
  return new GmailClient(token).trashThread(threadId);
}

export async function createDraft(
  token: string,
  body: { message: { raw: string; threadId?: string } }
): Promise<{ id: string }> {
  return new GmailClient(token).createDraft(body);
}

export async function sendDraft(
  token: string,
  draftId: string
): Promise<GmailMessage> {
  return new GmailClient(token).sendDraft(draftId);
}

// ─── RFC 2822 builder ─────────────────────────────────────────────────────────

/** Build a base64url-encoded RFC 2822 plain-text message for the Drafts API. */
export function buildRawRfc822(
  to: string | undefined,
  subject: string | undefined,
  body: string
): string {
  const lines = [
    to ? `To: ${to}` : "",
    subject ? `Subject: ${subject}` : "",
    "Content-Type: text/plain; charset=utf-8",
    "",
    body,
  ]
    .filter(Boolean)
    .join("\r\n");

  // Works in both Node.js (Buffer) and renderer (TextEncoder+btoa)
  if (typeof Buffer !== "undefined") {
    return Buffer.from(lines, "utf-8")
      .toString("base64")
      .replace(/\+/g, "-")
      .replace(/\//g, "_")
      .replace(/=+$/, "");
  }
  const bytes = new TextEncoder().encode(lines);
  let binary = "";
  bytes.forEach((b) => (binary += String.fromCharCode(b)));
  return btoa(binary).replace(/\+/g, "-").replace(/\//g, "_").replace(/=+$/, "");
}

// ─── Internal helpers ─────────────────────────────────────────────────────────

function sleep(ms: number): Promise<void> {
  return new Promise((resolve) => setTimeout(resolve, ms));
}

function collectAttachments(
  msg: GmailMessage,
  messageId: string
): GmailAttachment[] {
  const results: GmailAttachment[] = [];

  function walkParts(parts: GmailMessagePart[]): void {
    for (const part of parts) {
      if (part.filename && part.body?.attachmentId) {
        results.push({
          messageId,
          attachmentId: part.body.attachmentId,
          filename: part.filename,
          mimeType: part.mimeType ?? "application/octet-stream",
          size: part.body.size ?? 0,
        });
      }
      if (part.parts) {
        walkParts(part.parts);
      }
    }
  }

  if (msg.payload?.parts) {
    walkParts(msg.payload.parts);
  }

  return results;
}
