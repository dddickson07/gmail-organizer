/**
 * Append rows to a spreadsheet.
 */
export async function appendRows(
  token: string,
  spreadsheetId: string,
  range: string,
  values: string[][]
) {
  const encId = encodeURIComponent(spreadsheetId);
  const encRange = encodeURIComponent(range);
  const url = `https://sheets.googleapis.com/v4/spreadsheets/${encId}/values/${encRange}:append?valueInputOption=USER_ENTERED`;
  const res = await fetch(url, {
    method: "POST",
    headers: {
      Authorization: `Bearer ${token}`,
      "Content-Type": "application/json",
    },
    body: JSON.stringify({ values }),
  });
  if (!res.ok) {
    const t = await res.text();
    throw new Error(`Sheets API ${res.status}: ${t.slice(0, 400)}`);
  }
  return res.json() as Promise<Record<string, unknown>>;
}

/**
 * Read sheet values from a range.
 * @param token OAuth token
 * @param spreadsheetId Spreadsheet ID
 * @param range A1 notation range (e.g., "Sheet1!A:F")
 * @returns Array of rows (each row is array of cell values)
 */
export async function getSheetValues(
  token: string,
  spreadsheetId: string,
  range: string
): Promise<(string | null)[][]> {
  const encId = encodeURIComponent(spreadsheetId);
  const encRange = encodeURIComponent(range);
  const url = `https://sheets.googleapis.com/v4/spreadsheets/${encId}/values/${encRange}`;
  const res = await fetch(url, {
    method: "GET",
    headers: {
      Authorization: `Bearer ${token}`,
    },
  });
  if (!res.ok) {
    const t = await res.text();
    throw new Error(`Sheets API ${res.status}: ${t.slice(0, 400)}`);
  }
  const data = (await res.json()) as { values?: (string | null)[][] };
  return data.values ?? [];
}

/**
 * Get the last modified time of a specific cell.
 * Requires reading the sheet's metadata via batchGet with includeGridData.
 * For simplicity, we read the entire sheet's value range and assume the timestamp
 * from the last write operation. In practice, this returns when we last synced.
 *
 * For idempotency checking, we recommend storing sync timestamps in separate
 * storage (chrome.storage.local), not in the sheet itself.
 */
export async function getSheetMetadata(
  token: string,
  spreadsheetId: string,
  sheetName: string
): Promise<{ title: string; gridId: number } | null> {
  const encId = encodeURIComponent(spreadsheetId);
  const url = `https://sheets.googleapis.com/v4/spreadsheets/${encId}?fields=sheets(properties)`;
  const res = await fetch(url, {
    method: "GET",
    headers: {
      Authorization: `Bearer ${token}`,
    },
  });
  if (!res.ok) {
    const t = await res.text();
    throw new Error(`Sheets API ${res.status}: ${t.slice(0, 400)}`);
  }
  const data = (await res.json()) as {
    sheets?: Array<{ properties?: { title?: string; sheetId?: number } }>;
  };
  const sheet = data.sheets?.find((s) => s.properties?.title === sheetName);
  if (!sheet || !sheet.properties) {
    return null;
  }
  return {
    title: sheet.properties.title || sheetName,
    gridId: sheet.properties.sheetId ?? 0,
  };
}

/**
 * Update a single row by row index.
 * @param token OAuth token
 * @param spreadsheetId Spreadsheet ID
 * @param range A1 notation range (e.g., "Sheet1!A2:F2" for row 2)
 * @param values Array of cell values for the row
 */
export async function updateRow(
  token: string,
  spreadsheetId: string,
  range: string,
  values: string[]
): Promise<Record<string, unknown>> {
  const encId = encodeURIComponent(spreadsheetId);
  const encRange = encodeURIComponent(range);
  const url = `https://sheets.googleapis.com/v4/spreadsheets/${encId}/values/${encRange}?valueInputOption=USER_ENTERED`;
  const res = await fetch(url, {
    method: "PUT",
    headers: {
      Authorization: `Bearer ${token}`,
      "Content-Type": "application/json",
    },
    body: JSON.stringify({ values: [values] }),
  });
  if (!res.ok) {
    const t = await res.text();
    throw new Error(`Sheets API ${res.status}: ${t.slice(0, 400)}`);
  }
  return (await res.json()) as Record<string, unknown>;
}

/**
 * Find a row by searching a key column for a specific value.
 * Returns the row number (1-indexed) or null if not found.
 * @param token OAuth token
 * @param spreadsheetId Spreadsheet ID
 * @param sheetName Sheet name (e.g., "Sheet1")
 * @param keyColumn Column letter (e.g., "E" for Thread ID column)
 * @param keyValue Value to search for
 */
export async function findRowByKey(
  token: string,
  spreadsheetId: string,
  sheetName: string,
  keyColumn: string,
  keyValue: string
): Promise<number | null> {
  // Read the entire column
  const range = `${sheetName}!${keyColumn}:${keyColumn}`;
  const rows = await getSheetValues(token, spreadsheetId, range);

  for (let i = 0; i < rows.length; i++) {
    const row = rows[i];
    if (row && row.length > 0 && row[0] === keyValue) {
      // Row number is 1-indexed (row 0 is header, so i+1)
      return i + 1;
    }
  }

  return null;
}
