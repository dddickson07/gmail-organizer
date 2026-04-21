/**
 * Recruiting pipeline schema for Phase 4: Spreadsheet sync.
 * Defines the canonical column structure for candidate tracking.
 */

/**
 * Canonical column order for the recruiting pipeline spreadsheet.
 * This determines the order of values in rows appended/updated.
 */
export const RECRUITING_COLUMNS = [
  "Candidate Name",
  "Company/Role",
  "Status",
  "Last Email Date",
  "Thread ID",
  "Notes",
] as const;

export type RecrutingColumnName = typeof RECRUITING_COLUMNS[number];

/**
 * Valid status values for the recruiting pipeline.
 */
export const RECRUITING_STATUSES = [
  "Applied",
  "Screening",
  "Interview",
  "Offer",
  "Rejected",
  "Withdrawn",
] as const;

export type RecrutingStatus = typeof RECRUITING_STATUSES[number];

/**
 * A row in the recruiting pipeline, keyed by column name.
 */
export interface RecrutingRow {
  candidateName: string;
  companyRole: string;
  status: RecrutingStatus;
  lastEmailDate: string; // ISO 8601 date (YYYY-MM-DD)
  threadId: string; // Gmail thread ID (unique key)
  notes: string;
}

/**
 * Convert a RecrutingRow to an array of strings in canonical column order.
 */
export function recruringRowToValues(row: RecrutingRow): string[] {
  return [
    row.candidateName,
    row.companyRole,
    row.status,
    row.lastEmailDate,
    row.threadId,
    row.notes,
  ];
}

/**
 * Parse a row (array of strings) into a RecrutingRow.
 * Assumes columns are in canonical order.
 * Returns undefined if row doesn't have enough columns.
 */
export function parseRecrutingRow(values: (string | null)[]): RecrutingRow | undefined {
  if (values.length < RECRUITING_COLUMNS.length) {
    return undefined;
  }

  const status = values[2];
  if (!status || !RECRUITING_STATUSES.includes(status as RecrutingStatus)) {
    return undefined;
  }

  return {
    candidateName: String(values[0] || ""),
    companyRole: String(values[1] || ""),
    status: status as RecrutingStatus,
    lastEmailDate: String(values[3] || ""),
    threadId: String(values[4] || ""),
    notes: String(values[5] || ""),
  };
}
