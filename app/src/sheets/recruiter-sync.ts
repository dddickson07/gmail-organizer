/**
 * Recruiter sync: classify email → propose sheet update → execute (on confirm).
 * Ported from the extension with idempotency and conflict detection preserved.
 */

import type { ClassificationResult } from "../classify/types";
import {
  RECRUITING_STATUSES,
  recruitingRowToValues,
  type RecruitingRow,
  type RecruitingStatus,
} from "./schema";
import * as sheetsClient from "./client";
import { SyncLogStore, type SyncAction } from "../storage/sync-log";

// ─── Configuration ────────────────────────────────────────────────────────────

export interface RecruitingConfig {
  spreadsheetId: string;
  sheetName: string;
}

// ─── Proposal type ────────────────────────────────────────────────────────────

export interface SheetUpdateProposal {
  action: "append" | "update";
  row: RecruitingRow;
  rowIndex?: number;         // 1-indexed, present on update
  conflictWarning?: string;  // If row was manually edited more recently
}

// ── Backward-compat re-exports ────────────────────────────────────────────────
export type RecrutingConfig = RecruitingConfig;

// ─── Info extraction ──────────────────────────────────────────────────────────

const RECRUITER_INTENTS = new Set([
  "job_offer",
  "job_application_status",
  "interview_request",
  "offer",
  "rejection",
]);

/**
 * Extract recruiting information from a classified email.
 * Returns null if the thread is not recruiting-related.
 */
export function extractRecrutingInfo(
  classification: ClassificationResult
): RecruitingRow | null {
  if (!RECRUITER_INTENTS.has(classification.detectedIntent)) {
    return null;
  }

  const status = intentToStatus(classification.detectedIntent);

  // Candidate name: "First Last <email>" → "First Last"
  let candidateName = classification.from;
  const nameMatch = classification.from.match(/^([^<]+)\s*</);
  if (nameMatch) {
    candidateName = nameMatch[1].trim();
  }

  // Company/role from subject
  let companyRole = extractCompanyRole(
    classification.subject,
    classification.detectedIntent
  );

  const lastEmailDate = classification.date.split("T")[0];
  const notes =
    classification.reasoningNotes ??
    classification.subject.slice(0, 100);

  return {
    candidateName,
    companyRole,
    status,
    lastEmailDate,
    threadId: classification.threadId,
    notes,
  };
}

function intentToStatus(intent: string): RecruitingStatus {
  switch (intent) {
    case "interview_request":
      return "Interview";
    case "offer":
      return "Offer";
    case "rejection":
      return "Rejected";
    case "job_application_status":
      return "Screening";
    default:
      return "Applied";
  }
}

function extractCompanyRole(subject: string, intent: string): string {
  const lower = subject.toLowerCase();
  if (lower.includes("interview")) {
    const m = subject.match(/interview.*?(?:at|for)\s+(.+?)(?:\s|$|[:\-])/i);
    if (m) return m[1].trim();
  }
  if (lower.includes("offer")) {
    const m = subject.match(/offer.*?(?:for|at)\s+(.+?)(?:\s|$|[:\-])/i);
    if (m) return m[1].trim();
  }
  return subject.slice(0, 50);
}

// ─── Conflict detection (placeholder) ────────────────────────────────────────

async function isManuallyEdited(
  _token: string,
  _spreadsheetId: string,
  _sheetName: string,
  rowIndex: number
): Promise<boolean> {
  // MVP placeholder: always returns false.
  // Future: compare sheet revision timestamp against last sync timestamp.
  console.debug(`isManuallyEdited (placeholder): row ${rowIndex}`);
  return false;
}

// ─── Propose ──────────────────────────────────────────────────────────────────

/**
 * Propose a sheet update for a classified email thread.
 * Does NOT write to the sheet; user must confirm first.
 */
export async function proposeSyncToSheet(
  token: string,
  classification: ClassificationResult,
  config: RecruitingConfig
): Promise<SheetUpdateProposal | null> {
  const row = extractRecrutingInfo(classification);
  if (!row) return null;

  const existingRowIndex = await sheetsClient.findRowByKey(
    token,
    config.spreadsheetId,
    config.sheetName,
    "E", // Column E = Thread ID
    row.threadId
  );

  let action: "append" | "update" = "append";
  let conflictWarning: string | undefined;

  if (existingRowIndex !== null) {
    action = "update";

    const isManual = await isManuallyEdited(
      token,
      config.spreadsheetId,
      config.sheetName,
      existingRowIndex
    );

    if (isManual) {
      conflictWarning = `Row ${existingRowIndex} appears to have been manually edited. Update skipped to avoid overwriting your changes.`;
    }
  }

  return {
    action,
    row,
    rowIndex: existingRowIndex ?? undefined,
    conflictWarning,
  };
}

// ─── Execute ──────────────────────────────────────────────────────────────────

/**
 * Execute a proposed sheet update (idempotent).
 * Called after the user confirms the proposed action.
 */
export async function executeSyncToSheet(
  token: string,
  proposal: SheetUpdateProposal,
  config: RecruitingConfig
): Promise<SyncAction> {
  if (proposal.conflictWarning) {
    console.warn(`Skipping sync: ${proposal.conflictWarning}`);
    return "skipped";
  }

  const values = recruitingRowToValues(proposal.row);

  if (proposal.action === "append") {
    const range = `${config.sheetName}!A:F`;
    await sheetsClient.appendRows(token, config.spreadsheetId, range, [values]);
    return "append";
  } else {
    if (!proposal.rowIndex) {
      throw new Error("Update action requires rowIndex");
    }
    const range = `${config.sheetName}!A${proposal.rowIndex}:F${proposal.rowIndex}`;
    await sheetsClient.updateRow(
      token,
      config.spreadsheetId,
      range,
      values
    );
    return "update";
  }
}

// ─── Full flow ────────────────────────────────────────────────────────────────

/**
 * High-level: classify → propose.
 * Returns proposal for user confirmation, or null if not recruiting-related.
 */
export async function syncRecruitingThread(
  token: string,
  classification: ClassificationResult,
  config: RecruitingConfig
): Promise<SheetUpdateProposal | null> {
  return proposeSyncToSheet(token, classification, config);
}
