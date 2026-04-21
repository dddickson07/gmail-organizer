/**
 * RFC 2822 MIME body parser for Electron (Node.js + renderer compatible).
 * Handles multipart messages, quoted-printable, and base64 decoding.
 * Uses Buffer (Node.js) or atob (renderer) depending on context.
 */

export interface ParsedMimeBody {
  plaintext: string;
  html?: string;
  headers: Record<string, string>;
}

/**
 * Parse RFC 2822 message body (headers + content).
 * Returns plaintext and optional HTML, plus headers.
 */
export function parseMimeBody(rawMessage: string): ParsedMimeBody {
  const [headerSection, ...bodyLines] = rawMessage.split("\r\n\r\n");
  const headers = parseHeaders(headerSection || "");
  const body = bodyLines.join("\r\n\r\n");

  const contentType = headers["content-type"] || "";
  if (contentType.includes("multipart")) {
    return parseMultipart(body, contentType, headers);
  }

  if (contentType.includes("text/html")) {
    return { plaintext: stripHtml(body), html: body, headers };
  }

  return { plaintext: body, headers };
}

// ─── Header parsing ───────────────────────────────────────────────────────────

function parseHeaders(headerText: string): Record<string, string> {
  const headers: Record<string, string> = {};
  const lines = headerText.split("\r\n");
  let currentHeader = "";
  let currentValue = "";

  for (const line of lines) {
    if (/^\s/.test(line)) {
      currentValue += " " + line.trim();
    } else {
      if (currentHeader) {
        headers[currentHeader.toLowerCase()] = currentValue.trim();
      }
      const colonIdx = line.indexOf(":");
      if (colonIdx === -1) continue;
      currentHeader = line.slice(0, colonIdx).trim();
      currentValue = line.slice(colonIdx + 1).trim();
    }
  }
  if (currentHeader) {
    headers[currentHeader.toLowerCase()] = currentValue.trim();
  }
  return headers;
}

// ─── Multipart parsing ────────────────────────────────────────────────────────

function parseMultipart(
  body: string,
  contentType: string,
  parentHeaders: Record<string, string>
): ParsedMimeBody {
  const boundaryMatch = contentType.match(/boundary=([^;\s"]+)|boundary="([^"]+)"/i);
  if (!boundaryMatch) {
    return { plaintext: body, headers: parentHeaders };
  }

  const boundary = (boundaryMatch[1] ?? boundaryMatch[2]).replace(/^["']|["']$/g, "");
  const parts = body.split(`--${boundary}`);

  let plaintext = "";
  let html = "";

  for (const part of parts) {
    if (part.startsWith("--")) break;
    if (!part.trim()) continue;

    const [partHeadersStr, ...contentParts] = part.split("\r\n\r\n");
    const partHeaders = parseHeaders(partHeadersStr ?? "");
    const partContent = contentParts.join("\r\n\r\n").trim();

    const partContentType = (partHeaders["content-type"] || "").toLowerCase();
    const contentEncoding = (
      partHeaders["content-transfer-encoding"] || ""
    ).toLowerCase();

    let decoded = partContent;
    if (contentEncoding === "quoted-printable") {
      decoded = decodeQuotedPrintable(partContent);
    } else if (contentEncoding === "base64") {
      decoded = decodeBase64(partContent.replace(/\s/g, ""));
    }

    // Recurse into nested multipart
    if (partContentType.includes("multipart")) {
      const nested = parseMultipart(decoded, partContentType, partHeaders);
      if (!plaintext) plaintext = nested.plaintext;
      if (!html && nested.html) html = nested.html;
      continue;
    }

    if (partContentType.includes("text/plain")) {
      plaintext += decoded + "\n";
    } else if (partContentType.includes("text/html")) {
      html = decoded;
      if (!plaintext) plaintext = stripHtml(decoded);
    }
  }

  return {
    plaintext: plaintext.trim(),
    html: html || undefined,
    headers: parentHeaders,
  };
}

// ─── Decoding helpers ─────────────────────────────────────────────────────────

function decodeQuotedPrintable(encoded: string): string {
  return encoded
    .replace(/=\r\n/g, "")
    .replace(/=([0-9A-Fa-f]{2})/g, (_match, hex: string) =>
      String.fromCharCode(parseInt(hex, 16))
    );
}

function decodeBase64(data: string): string {
  // Normalize base64url -> standard base64
  const standard = data.replace(/-/g, "+").replace(/_/g, "/");
  if (typeof Buffer !== "undefined") {
    return Buffer.from(standard, "base64").toString("utf-8");
  }
  try {
    return atob(standard);
  } catch {
    return data;
  }
}

// ─── HTML stripping ───────────────────────────────────────────────────────────

export function stripHtml(html: string): string {
  return html
    .replace(/<style[^>]*>[\s\S]*?<\/style>/gi, "")
    .replace(/<script[^>]*>[\s\S]*?<\/script>/gi, "")
    .replace(/<[^>]+>/g, "")
    .replace(/&nbsp;/g, " ")
    .replace(/&lt;/g, "<")
    .replace(/&gt;/g, ">")
    .replace(/&amp;/g, "&")
    .replace(/&quot;/g, '"')
    .replace(/&#39;/g, "'")
    .replace(/\s+/g, " ")
    .trim();
}

// ─── Metadata extraction ──────────────────────────────────────────────────────

/**
 * Extract sender, recipient, subject, and date from parsed headers.
 */
export function extractEmailMetadata(headers: Record<string, string>) {
  return {
    from: headers["from"] || "",
    to: headers["to"] || "",
    cc: headers["cc"] || "",
    subject: headers["subject"] || "",
    date: headers["date"] || "",
    messageId: headers["message-id"] || "",
  };
}
