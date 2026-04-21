/**
 * Google Sheets API client for the Electron app.
 * Improvements over the extension version:
 *   - Exponential backoff retry on 429 / 5xx
 *   - createSheet(title, headers) — create a new sheet tab
 *   - getOrCreateSheet(spreadsheetId, sheetName, headers) — idempotent setup
 */

const SHEETS_BASE = "https://sheets.googleapis.com/v4/spreadsheets";
const MAX_RETRIES = 3;

// ─── Internal fetch with retry ────────────────────────────────────────────────

async function sheetsFetch<T>(
  token: string,
  url: string,
  init?: RequestInit,
  attempt = 0
): Promise<T> {
  const res = await fetch(url, {
    ...init,
    headers: {
      Authorization: `Bearer ${token}`,
      ...(init?.headers as Record<string, string>),
    },
  });

  if ((res.status === 429 || res.status >= 500) && attempt < MAX_RETRIES) {
    const backoffMs = Math.pow(2, attempt) * 500 + Math.random() * 200;
    await sleep(backoffMs);
    return sheetsFetch<T>(token, url, init, attempt + 1);
  }

  if (!res.ok) {
    const text = await res.text();
    throw new Error(`Sheets API ${res.status}: ${text.slice(0, 400)}`);
  }

  return res.json() as Promise<T>;
}

// ─── Read operations ──────────────────────────────────────────────────────────

/**
 * Read sheet values from a range (A1 notation, e.g. "Sheet1!A:F").
 */
export async function getSheetValues(
  token: string,
  spreadsheetId: string,
  range: string
): Promise<(string | null)[][]> {
  const url = `${SHEETS_BASE}/${encodeURIComponent(spreadsheetId)}/values/${encodeURIComponent(range)}`;
  const data = await sheetsFetch<{ values?: (string | null)[][] }>(
    token,
    url
  );
  return data.values ?? [];
}

/**
 * Get metadata for a specific sheet tab.
 * Returns null if no tab with that name exists.
 */
export async function getSheetMetadata(
  token: string,
  spreadsheetId: string,
  sheetName: string
): Promise<{ title: string; gridId: number } | null> {
  const url = `${SHEETS_BASE}/${encodeURIComponent(spreadsheetId)}?fields=sheets(properties)`;
  const data = await sheetsFetch<{
    sheets?: Array<{ properties?: { title?: string; sheetId?: number } }>;
  }>(token, url);

  const sheet = data.sheets?.find((s) => s.properties?.title === sheetName);
  if (!sheet?.properties) return null;

  return {
    title: sheet.properties.title ?? sheetName,
    gridId: sheet.properties.sheetId ?? 0,
  };
}

/**
 * Find a row by searching a key column for a value.
 * Returns the 1-indexed row number, or null if not found.
 */
export async function findRowByKey(
  token: string,
  spreadsheetId: string,
  sheetName: string,
  keyColumn: string,
  keyValue: string
): Promise<number | null> {
  const range = `${sheetName}!${keyColumn}:${keyColumn}`;
  const rows = await getSheetValues(token, spreadsheetId, range);

  for (let i = 0; i < rows.length; i++) {
    const row = rows[i];
    if (row?.[0] === keyValue) {
      return i + 1; // 1-indexed
    }
  }
  return null;
}

// ─── Write operations ─────────────────────────────────────────────────────────

/**
 * Append one or more rows to a sheet range.
 */
export async function appendRows(
  token: string,
  spreadsheetId: string,
  range: string,
  values: string[][]
): Promise<Record<string, unknown>> {
  const url = `${SHEETS_BASE}/${encodeURIComponent(spreadsheetId)}/values/${encodeURIComponent(range)}:append?valueInputOption=USER_ENTERED`;
  return sheetsFetch<Record<string, unknown>>(token, url, {
    method: "POST",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify({ values }),
  });
}

/**
 * Update a single row by its A1-notation range (e.g. "Sheet1!A2:F2").
 */
export async function updateRow(
  token: string,
  spreadsheetId: string,
  range: string,
  values: string[]
): Promise<Record<string, unknown>> {
  const url = `${SHEETS_BASE}/${encodeURIComponent(spreadsheetId)}/values/${encodeURIComponent(range)}?valueInputOption=USER_ENTERED`;
  return sheetsFetch<Record<string, unknown>>(token, url, {
    method: "PUT",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify({ values: [values] }),
  });
}

// ─── Sheet creation helpers ───────────────────────────────────────────────────

/**
 * Create a new sheet tab in an existing spreadsheet with optional headers.
 * Returns the new sheet's gridId.
 */
export async function createSheet(
  token: string,
  spreadsheetId: string,
  title: string,
  headers?: string[]
): Promise<number> {
  const url = `${SHEETS_BASE}/${encodeURIComponent(spreadsheetId)}:batchUpdate`;
  const result = await sheetsFetch<{
    replies?: Array<{ addSheet?: { properties?: { sheetId?: number } } }>;
  }>(token, url, {
    method: "POST",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify({
      requests: [{ addSheet: { properties: { title } } }],
    }),
  });

  const gridId =
    result.replies?.[0]?.addSheet?.properties?.sheetId ?? 0;

  // Write header row if provided
  if (headers && headers.length > 0) {
    const range = `${title}!A1:${columnLetter(headers.length)}1`;
    await appendRows(token, spreadsheetId, range, [headers]);
  }

  return gridId;
}

/**
 * Get an existing sheet tab or create it if it doesn't exist.
 * Idempotent: safe to call multiple times.
 *
 * @returns gridId of the sheet tab
 */
export async function getOrCreateSheet(
  token: string,
  spreadsheetId: string,
  sheetName: string,
  headers?: string[]
): Promise<number> {
  const existing = await getSheetMetadata(token, spreadsheetId, sheetName);
  if (existing) {
    return existing.gridId;
  }
  return createSheet(token, spreadsheetId, sheetName, headers);
}

// ─── Internal helpers ─────────────────────────────────────────────────────────

function sleep(ms: number): Promise<void> {
  return new Promise((resolve) => setTimeout(resolve, ms));
}

/** Convert a 1-based column number to a letter (1=A, 26=Z, 27=AA). */
function columnLetter(n: number): string {
  let result = "";
  while (n > 0) {
    n--;
    result = String.fromCharCode(65 + (n % 26)) + result;
    n = Math.floor(n / 26);
  }
  return result;
}
