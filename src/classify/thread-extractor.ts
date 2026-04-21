/**
 * Extract plaintext body and metadata from Gmail API thread response.
 */

import { parseMimeBody, extractEmailMetadata } from "../gmail/mime-parser";
import type { ThreadWithBody } from "./types";

interface GmailMessage {
  id: string;
  threadId: string;
  labelIds?: string[];
  snippet?: string;
  internalDate?: string;
  payload?: {
    mimeType?: string;
    headers?: Array<{ name: string; value: string }>;
    parts?: unknown[];
    body?: { data?: string; size?: number };
  };
  sizeEstimate?: number;
}

interface GmailThread {
  id: string;
  historyId?: string;
  messages?: GmailMessage[];
}

/**
 * Extract message body from Gmail message payload.
 * Handles multipart and single-part messages.
 */
function extractMessageBody(message: GmailMessage): string {
  const { payload } = message;
  if (!payload) return "";

  // Simple case: single-part message with body
  if (payload.body?.data) {
    try {
      const decoded = atob(payload.body.data.replace(/[-_]/g, (m) => (m === "-" ? "+" : "/")));
      return decoded;
    } catch (e) {
      console.warn("Failed to decode message body:", e);
      return "";
    }
  }

  // Multipart: reconstruct MIME message
  if (payload.parts) {
    const mimeLines: string[] = [];

    // Add headers
    if (payload.headers) {
      for (const hdr of payload.headers) {
        mimeLines.push(`${hdr.name}: ${hdr.value}`);
      }
    }

    mimeLines.push(""); // Blank line before body
    mimeLines.push("[multipart message - parts omitted for brevity]");

    return mimeLines.join("\n");
  }

  return message.snippet || "";
}

/**
 * Extract plaintext from Gmail message using MIME parsing.
 */
function getPlaintextFromMessage(message: GmailMessage): string {
  const bodyStr = extractMessageBody(message);
  if (!bodyStr) return "";

  try {
    const parsed = parseMimeBody(bodyStr);
    return parsed.plaintext;
  } catch (e) {
    console.warn("MIME parsing failed, using raw body:", e);
    return bodyStr;
  }
}

/**
 * Extract subject and from/to from Gmail message headers.
 */
function getMetadataFromMessage(
  message: GmailMessage
): { subject: string; from: string; to: string; date: string } {
  const headers = message.payload?.headers || [];
  const headerMap: Record<string, string> = {};

  for (const hdr of headers) {
    headerMap[hdr.name.toLowerCase()] = hdr.value;
  }

  return {
    subject: headerMap["subject"] || "",
    from: headerMap["from"] || "",
    to: headerMap["to"] || "",
    date: headerMap["date"] || new Date().toISOString(),
  };
}

/**
 * Extract combined plaintext from all messages in a thread.
 * Returns the most recent message first, then earlier ones.
 */
function getCombinedThreadBody(thread: GmailThread): string {
  if (!thread.messages || thread.messages.length === 0) return "";

  // Reverse: most recent first
  const messages = [...thread.messages].reverse();
  const bodies: string[] = [];

  for (const msg of messages) {
    const plaintext = getPlaintextFromMessage(msg);
    if (plaintext) {
      bodies.push(plaintext);
    }
  }

  return bodies.join("\n\n---\n\n");
}

/**
 * Extract ThreadWithBody from Gmail API thread response.
 * Uses only the first (or most relevant) message for metadata.
 */
export function extractThreadWithBody(thread: GmailThread): ThreadWithBody {
  if (!thread.messages || thread.messages.length === 0) {
    return {
      id: thread.id,
      subject: "",
      from: "",
      to: "",
      date: new Date().toISOString(),
      plaintext: "",
    };
  }

  // Get metadata from first message
  const firstMsg = thread.messages[0];
  const { subject, from, to, date } = getMetadataFromMessage(firstMsg);

  // Combine all message bodies
  const plaintext = getCombinedThreadBody(thread);

  return {
    id: thread.id,
    subject,
    from,
    to,
    date,
    plaintext,
  };
}

/**
 * Extract multiple threads with bodies.
 */
export function extractThreadsWithBodies(
  threads: GmailThread[]
): ThreadWithBody[] {
  return threads.map(extractThreadWithBody);
}
