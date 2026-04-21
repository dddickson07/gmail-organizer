/**
 * Extract plaintext body and metadata from Gmail API thread responses.
 * Node.js / Electron compatible (uses Buffer for base64 decoding).
 */

import { parseMimeBody, extractEmailMetadata } from "../gmail/mime-parser";
import type { GmailThread, GmailMessage, GmailMessagePart } from "../gmail/client";
import type { ThreadWithBody } from "./types";

// ─── Body extraction ──────────────────────────────────────────────────────────

function decodeBase64Url(data: string): string {
  const standard = data.replace(/-/g, "+").replace(/_/g, "/");
  if (typeof Buffer !== "undefined") {
    return Buffer.from(standard, "base64").toString("utf-8");
  }
  try {
    return atob(standard);
  } catch {
    return "";
  }
}

/**
 * Recursively walk MIME parts to extract the best plaintext representation.
 */
function extractTextFromParts(
  parts: GmailMessagePart[],
  preferHtml = false
): { plaintext: string; html?: string } {
  let plaintext = "";
  let html = "";

  for (const part of parts) {
    const mime = (part.mimeType ?? "").toLowerCase();

    if (mime.includes("text/plain") && part.body?.data) {
      plaintext += decodeBase64Url(part.body.data) + "\n";
    } else if (mime.includes("text/html") && part.body?.data) {
      html = decodeBase64Url(part.body.data);
    } else if (mime.includes("multipart") && part.parts) {
      const nested = extractTextFromParts(part.parts, preferHtml);
      if (!plaintext && nested.plaintext) plaintext = nested.plaintext;
      if (!html && nested.html) html = nested.html;
    }
  }

  return { plaintext: plaintext.trim(), html: html || undefined };
}

function extractMessageBody(message: GmailMessage): string {
  const { payload } = message;
  if (!payload) return message.snippet ?? "";

  // Single-part
  if (payload.body?.data) {
    try {
      return decodeBase64Url(payload.body.data);
    } catch {
      return message.snippet ?? "";
    }
  }

  // Multipart
  if (payload.parts) {
    const { plaintext, html } = extractTextFromParts(payload.parts);
    if (plaintext) return plaintext;
    if (html) {
      // Strip HTML tags as a fallback
      const { parseMimeBody: pmb } = require("../gmail/mime-parser") as typeof import("../gmail/mime-parser");
      try {
        return pmb(`Content-Type: text/html\r\n\r\n${html}`).plaintext;
      } catch {
        return html.replace(/<[^>]+>/g, " ").trim();
      }
    }
  }

  // Reconstruct raw MIME for the parser
  if (payload.headers) {
    const lines: string[] = payload.headers.map(
      (h) => `${h.name}: ${h.value}`
    );
    lines.push("", "[multipart body omitted]");
    try {
      return parseMimeBody(lines.join("\r\n")).plaintext;
    } catch {
      /* fall through */
    }
  }

  return message.snippet ?? "";
}

function getPlaintextFromMessage(message: GmailMessage): string {
  const raw = extractMessageBody(message);
  if (!raw) return "";
  try {
    return parseMimeBody(raw).plaintext || raw;
  } catch {
    return raw;
  }
}

// ─── Metadata extraction ──────────────────────────────────────────────────────

function getMetadataFromMessage(
  message: GmailMessage
): { subject: string; from: string; to: string; date: string } {
  const headers = message.payload?.headers ?? [];
  const map: Record<string, string> = {};
  for (const h of headers) {
    map[h.name.toLowerCase()] = h.value;
  }
  return {
    subject: map["subject"] ?? "",
    from: map["from"] ?? "",
    to: map["to"] ?? "",
    date: map["date"] ?? new Date().toISOString(),
  };
}

// ─── Thread extraction ────────────────────────────────────────────────────────

/**
 * Combine all message bodies in a thread (most-recent first).
 */
function getCombinedThreadBody(thread: GmailThread): string {
  if (!thread.messages?.length) return "";
  const bodies: string[] = [];
  for (const msg of [...thread.messages].reverse()) {
    const text = getPlaintextFromMessage(msg);
    if (text) bodies.push(text);
  }
  return bodies.join("\n\n---\n\n");
}

/**
 * Extract a ThreadWithBody from a Gmail API thread response.
 */
export function extractThreadWithBody(thread: GmailThread): ThreadWithBody {
  if (!thread.messages?.length) {
    return {
      id: thread.id,
      subject: "",
      from: "",
      to: "",
      date: new Date().toISOString(),
      plaintext: "",
    };
  }

  const firstMsg = thread.messages[0];
  const { subject, from, to, date } = getMetadataFromMessage(firstMsg);
  const plaintext = getCombinedThreadBody(thread);

  return { id: thread.id, subject, from, to, date, plaintext };
}

/**
 * Extract multiple threads with bodies.
 */
export function extractThreadsWithBodies(
  threads: GmailThread[]
): ThreadWithBody[] {
  return threads.map(extractThreadWithBody);
}
