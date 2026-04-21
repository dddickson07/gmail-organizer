/**
 * Recruiting pipeline schema for Spreadsheet sync.
 * Canonical column structure and status values.
 */

export const RECRUITING_COLUMNS = [
  "Candidate Name",
  "Company/Role",
  "Status",
  "Last Email Date",
  "Thread ID",
  "Notes",
] as const;

export type RecruitingColumnName = (typeof RECRUITING_COLUMNS)[number];

export const RECRUITING_STATUSES = [
  "Applied",
  "Screening",
  "Interview",
  "Offer",
  "Rejected",
  "Withdrawn",
] as const;

export type RecruitingStatus = (typeof RECRUITING_STATUSES)[number];

export interface RecruitingRow {
  candidateName: string;
  companyRole: string;
  status: RecruitingStatus;
  lastEmailDate: string; // ISO date YYYY-MM-DD
  threadId: string;      // Gmail thread ID (unique key)
  notes: string;
}

/** Convert a RecruitingRow to an ordered array of strings for the Sheets API. */
export function recruitingRowToValues(row: RecruitingRow): string[] {
  return [
    row.candidateName,
    row.companyRole,
    row.status,
    row.lastEmailDate,
    row.threadId,
    row.notes,
  ];
}

/** Parse an ordered array of strings into a RecruitingRow. Returns undefined on invalid data. */
export function parseRecruitingRow(
  values: (string | null)[]
): RecruitingRow | undefined {
  if (values.length < RECRUITING_COLUMNS.length) return undefined;

  const status = values[2];
  if (!status || !RECRUITING_STATUSES.includes(status as RecruitingStatus)) {
    return undefined;
  }

  return {
    candidateName: String(values[0] ?? ""),
    companyRole: String(values[1] ?? ""),
    status: status as RecruitingStatus,
    lastEmailDate: String(values[3] ?? ""),
    threadId: String(values[4] ?? ""),
    notes: String(values[5] ?? ""),
  };
}

// ── Deprecated aliases for backward compatibility ─────────────────────────────
/** @deprecated Use RecruitingRow */
export type RecrutingRow = RecruitingRow;
/** @deprecated Use RecruitingStatus */
export type RecrutingStatus = RecruitingStatus;
/** @deprecated Use recruitingRowToValues */
export const recruringRowToValues = recruitingRowToValues;
/** @deprecated Use parseRecruitingRow */
export const parseRecrutingRow = parseRecruitingRow;
