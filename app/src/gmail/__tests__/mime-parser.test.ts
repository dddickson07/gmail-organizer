/**
 * Unit tests for the MIME parser.
 */

import { describe, it, expect } from "vitest";
import { parseMimeBody, extractEmailMetadata, stripHtml } from "../mime-parser";

describe("parseMimeBody", () => {
  it("parses a simple plain-text message", () => {
    const raw = "Content-Type: text/plain\r\n\r\nHello world";
    const result = parseMimeBody(raw);
    expect(result.plaintext).toBe("Hello world");
    expect(result.html).toBeUndefined();
  });

  it("strips HTML when content-type is text/html", () => {
    const raw =
      "Content-Type: text/html\r\n\r\n<html><body><p>Hello <b>world</b></p></body></html>";
    const result = parseMimeBody(raw);
    expect(result.plaintext).toContain("Hello");
    expect(result.plaintext).toContain("world");
    expect(result.html).toBeTruthy();
  });

  it("parses headers correctly (case-insensitive keys)", () => {
    const raw =
      "From: Alice <alice@example.com>\r\nSubject: Test\r\n\r\nBody";
    const result = parseMimeBody(raw);
    expect(result.headers["from"]).toBe("Alice <alice@example.com>");
    expect(result.headers["subject"]).toBe("Test");
  });

  it("handles multipart/alternative with plain and html parts", () => {
    const boundary = "abc123";
    const raw = [
      `Content-Type: multipart/alternative; boundary="${boundary}"`,
      "",
      `--${boundary}`,
      "Content-Type: text/plain",
      "",
      "Plain text part",
      `--${boundary}`,
      "Content-Type: text/html",
      "",
      "<p>HTML part</p>",
      `--${boundary}--`,
    ].join("\r\n");

    const result = parseMimeBody(raw);
    expect(result.plaintext).toContain("Plain text part");
    expect(result.html).toContain("HTML part");
  });

  it("handles missing body gracefully", () => {
    const result = parseMimeBody("");
    expect(result.plaintext).toBe("");
  });
});

describe("extractEmailMetadata", () => {
  it("extracts from, to, subject, date", () => {
    const headers = {
      from: "Alice <alice@example.com>",
      to: "Bob <bob@example.com>",
      subject: "Meeting",
      date: "Thu, 17 Apr 2026 10:00:00 +0000",
    };
    const meta = extractEmailMetadata(headers);
    expect(meta.from).toBe("Alice <alice@example.com>");
    expect(meta.to).toBe("Bob <bob@example.com>");
    expect(meta.subject).toBe("Meeting");
    expect(meta.date).toBe("Thu, 17 Apr 2026 10:00:00 +0000");
  });

  it("returns empty strings for missing headers", () => {
    const meta = extractEmailMetadata({});
    expect(meta.from).toBe("");
    expect(meta.to).toBe("");
    expect(meta.subject).toBe("");
  });
});

describe("stripHtml", () => {
  it("removes HTML tags", () => {
    expect(stripHtml("<p>Hello <b>world</b></p>")).toBe("Hello world");
  });

  it("removes style and script blocks entirely", () => {
    const html = "<style>body{color:red}</style><p>visible</p><script>alert(1)</script>";
    expect(stripHtml(html)).toBe("visible");
  });

  it("decodes HTML entities", () => {
    expect(stripHtml("&lt;tag&gt; &amp; &nbsp;")).toBe("<tag> &  ");
  });
});
