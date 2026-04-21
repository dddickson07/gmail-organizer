/**
 * Simple RFC 2822 MIME body parser.
 * Extracts plaintext from multipart messages.
 * For Phase 1: handles text/plain and basic text/html stripping.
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
  const [headerSection, ...bodyLines] = rawMessage.split('\r\n\r\n');
  const headers = parseHeaders(headerSection || '');
  const body = bodyLines.join('\r\n\r\n');

  // Handle multipart messages
  const contentType = headers['content-type'] || '';
  if (contentType.includes('multipart')) {
    return parseMultipart(body, contentType, headers);
  }

  // Single-part message
  if (contentType.includes('text/html')) {
    return {
      plaintext: stripHtml(body),
      html: body,
      headers,
    };
  }

  // Default: treat as plaintext
  return {
    plaintext: body,
    headers,
  };
}

function parseHeaders(headerText: string): Record<string, string> {
  const headers: Record<string, string> = {};
  const lines = headerText.split('\r\n');

  let currentHeader = '';
  let currentValue = '';

  for (const line of lines) {
    if (/^\s/.test(line)) {
      // Continuation of previous header
      currentValue += ' ' + line.trim();
    } else {
      // New header
      if (currentHeader) {
        headers[currentHeader.toLowerCase()] = currentValue.trim();
      }
      const [key, ...valueParts] = line.split(':');
      currentHeader = key.trim();
      currentValue = valueParts.join(':').trim();
    }
  }

  if (currentHeader) {
    headers[currentHeader.toLowerCase()] = currentValue.trim();
  }

  return headers;
}

function parseMultipart(
  body: string,
  contentType: string,
  parentHeaders: Record<string, string>
): ParsedMimeBody {
  // Extract boundary from Content-Type header
  const boundaryMatch = contentType.match(/boundary=([^;\s]+)/i);
  if (!boundaryMatch) {
    return {
      plaintext: body,
      headers: parentHeaders,
    };
  }

  const boundary = boundaryMatch[1].replace(/^["']|["']$/g, '');
  const parts = body.split(`--${boundary}`);

  let plaintext = '';
  let html = '';

  for (const part of parts) {
    if (part.startsWith('--')) break; // End boundary
    if (!part.trim()) continue;

    const [partHeadersStr, ...contentParts] = part.split('\r\n\r\n');
    const partHeaders = parseHeaders(partHeadersStr);
    const partContent = contentParts.join('\r\n\r\n').trim();

    const partContentType = (partHeaders['content-type'] || '').toLowerCase();
    const contentEncoding = (partHeaders['content-transfer-encoding'] || '').toLowerCase();

    let decodedContent = partContent;
    if (contentEncoding === 'quoted-printable') {
      decodedContent = decodeQuotedPrintable(partContent);
    } else if (contentEncoding === 'base64') {
      try {
        decodedContent = atob(partContent);
      } catch {
        decodedContent = partContent;
      }
    }

    if (partContentType.includes('text/plain')) {
      plaintext += decodedContent + '\n';
    } else if (partContentType.includes('text/html')) {
      html = decodedContent;
      if (!plaintext) {
        plaintext = stripHtml(decodedContent);
      }
    }
  }

  return {
    plaintext: plaintext.trim(),
    html: html || undefined,
    headers: parentHeaders,
  };
}

function decodeQuotedPrintable(encoded: string): string {
  return encoded
    .replace(/=\r\n/g, '') // Remove soft line breaks
    .replace(/=([0-9A-Fa-f]{2})/g, (_match, hex) => {
      return String.fromCharCode(parseInt(hex, 16));
    });
}

function stripHtml(html: string): string {
  return (
    html
      .replace(/<style[^>]*>[\s\S]*?<\/style>/gi, '')
      .replace(/<script[^>]*>[\s\S]*?<\/script>/gi, '')
      .replace(/<[^>]+>/g, '')
      .replace(/&nbsp;/g, ' ')
      .replace(/&lt;/g, '<')
      .replace(/&gt;/g, '>')
      .replace(/&amp;/g, '&')
      .replace(/\s+/g, ' ')
      .trim()
  );
}

/**
 * Extract sender, recipient, and subject from parsed headers.
 */
export function extractEmailMetadata(headers: Record<string, string>) {
  return {
    from: headers['from'] || '',
    to: headers['to'] || '',
    cc: headers['cc'] || '',
    subject: headers['subject'] || '',
    date: headers['date'] || '',
  };
}
