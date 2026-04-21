const BASE = "https://gmail.googleapis.com/gmail/v1/users/me";

async function gmailFetch<T>(
  token: string,
  path: string,
  init?: RequestInit
): Promise<T> {
  const res = await fetch(`${BASE}${path}`, {
    ...init,
    headers: {
      Authorization: `Bearer ${token}`,
      ...(init?.headers as Record<string, string>),
    },
  });
  if (!res.ok) {
    const t = await res.text();
    throw new Error(`Gmail API ${res.status}: ${t.slice(0, 400)}`);
  }
  return res.json() as Promise<T>;
}

export async function listThreads(
  token: string,
  query: string | undefined,
  maxResults: number
) {
  const q = new URLSearchParams();
  if (query) q.set("q", query);
  q.set("maxResults", String(Math.min(maxResults, 50)));
  return gmailFetch<{
    threads?: { id: string; historyId: string }[];
    resultSizeEstimate?: number;
  }>(token, `/threads?${q}`);
}

export async function getThread(
  token: string,
  threadId: string,
  format: "full" | "metadata" | "minimal" = "metadata"
) {
  return gmailFetch<Record<string, unknown>>(
    token,
    `/threads/${encodeURIComponent(threadId)}?format=${format}`
  );
}

export async function getThreadFull(
  token: string,
  threadId: string
): Promise<{
  id: string;
  historyId?: string;
  messages?: Array<{
    id: string;
    threadId: string;
    labelIds?: string[];
    snippet?: string;
    payload?: {
      mimeType?: string;
      headers?: Array<{ name: string; value: string }>;
      parts?: unknown[];
      body?: { data?: string; size?: number };
    };
    sizeEstimate?: number;
    internalDate?: string;
  }>;
}> {
  return gmailFetch<Record<string, unknown>>(
    token,
    `/threads/${encodeURIComponent(threadId)}?format=full`
  ) as any;
}

export async function listLabels(token: string) {
  return gmailFetch<{ labels?: { id: string; name: string; type: string }[] }>(
    token,
    "/labels"
  );
}

export async function modifyThreadLabels(
  token: string,
  threadId: string,
  addLabelIds: string[] | undefined,
  removeLabelIds: string[] | undefined
) {
  return gmailFetch<Record<string, unknown>>(
    token,
    `/threads/${encodeURIComponent(threadId)}/modify`,
    {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({
        addLabelIds: addLabelIds ?? [],
        removeLabelIds: removeLabelIds ?? [],
      }),
    }
  );
}

export async function trashThread(token: string, threadId: string) {
  return gmailFetch<Record<string, unknown>>(
    token,
    `/threads/${encodeURIComponent(threadId)}/trash`,
    { method: "POST" }
  );
}

export async function createDraft(
  token: string,
  body: {
    message: {
      raw: string;
      threadId?: string;
    };
  }
) {
  return gmailFetch<{ id: string }>(token, "/drafts", {
    method: "POST",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify(body),
  });
}

export async function sendDraft(token: string, draftId: string) {
  return gmailFetch<Record<string, unknown>>(token, "/drafts/send", {
    method: "POST",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify({ id: draftId }),
  });
}

/** RFC 2822-ish MIME base64url for simple plain-text drafts */
export function buildRawRfc822(to: string | undefined, subject: string | undefined, body: string): string {
  const lines = [
    to ? `To: ${to}` : "",
    subject ? `Subject: ${subject}` : "",
    "Content-Type: text/plain; charset=utf-8",
    "",
    body,
  ]
    .filter(Boolean)
    .join("\r\n");
  const encoder = new TextEncoder();
  const bytes = encoder.encode(lines);
  let binary = "";
  bytes.forEach((b) => (binary += String.fromCharCode(b)));
  return btoa(binary).replace(/\+/g, "-").replace(/\//g, "_").replace(/=+$/, "");
}
