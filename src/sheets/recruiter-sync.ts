/**
 * Phase 4: Sync logic for recruiting-related emails to Google Sheets.
 * Takes a classified email thread and proposes or executes sheet updates.
 */

import type { ClassificationResult } from "../classify/types";
import {
  RECRUITING_COLUMNS,
  RECRUITING_STATUSES,
  recruringRowToValues,
  parseRecrutingRow,
  type RecrutingRow,
  type RecrutingStatus,
} from "./schema";
import * as sheetsClient from "./client";
import { addSyncLogEntry, type SyncAction } from "../storage/sync-log";

/**
 * Environment configuration for recruiting pipeline.
 * Expected to be set via process.env or chrome storage.
 */
export interface RecrutingConfig {
  spreadsheetId: string;
  sheetName: string;
}

/**
 * Proposed sheet update for a classified email thread.
 * User must confirm this before actual write happens.
 */
export interface SheetUpdateProposal {
  action: "append" | "update";
  row: RecrutingRow;
  rowIndex?: number; // For updates: the 1-indexed row number
  conflictWarning?: string; // If row was manually edited more recently
}

/**
 * Extract recruiting information from a classified email thread.
 * Uses LLM classification result to infer candidate name, status, etc.
 *
 * @param classification Classification result from Phase 1
 * @returns Recruiting row data, or null if not recruiting-related
 */
export function extractRecrutingInfo(
  classification: ClassificationResult
): RecrutingRow | null {
  const intent = classification.detectedIntent;

  // Check if this is recruiting-related
  const recruiterIntents = [
    "job_offer",
    "job_application_status",
    "interview_request",
    "offer",
    "rejection",
  ];

  if (!recruiterIntents.includes(intent)) {
    return null;
  }

  // Map intent to status
  let status: RecrutingStatus = "Applied";
  if (intent === "interview_request") status = "Interview";
  if (intent === "offer") status = "Offer";
  if (intent === "rejection") status = "Rejected";
  if (intent === "job_application_status") status = "Screening";

  // Extract candidate name from "from" field (sender's name)
  // Format is usually "First Last <email@example.com>"
  let candidateName = classification.from;
  const nameMatch = classification.from.match(/^([^<]+)\s*</);
  if (nameMatch) {
    candidateName = nameMatch[1].trim();
  }

  // Extract company/role from subject or "to" field
  let companyRole = "Unknown";
  const subjectLower = classification.subject.toLowerCase();
  if (subjectLower.includes("interview")) {
    const match = classification.subject.match(/interview.*?(at|for)\s+(.+?)(?:\s|$|[:-])/i);
    if (match) companyRole = match[2];
  } else if (subjectLower.includes("offer")) {
    const match = classification.subject.match(/offer.*?(for|at)\s+(.+?)(?:\s|$|[:-])/i);
    if (match) companyRole = match[2];
  } else {
    companyRole = classification.subject.slice(0, 50);
  }

  // Extract date
  const lastEmailDate = classification.date.split("T")[0]; // ISO date

  // Notes from reasoning
  const notes = classification.reasoningNotes || classification.subject.slice(0, 100);

  return {
    candidateName,
    companyRole,
    status,
    lastEmailDate,
    threadId: classification.threadId,
    notes,
  };
}

/**
 * Map a recruiting status to a Google Sheets column value.
 * Ensures consistency with schema.
 */
function statusToString(status: RecrutingStatus): string {
  return status; // Enum values are strings
}

/**
 * Check if a row was manually edited more recently than the last sync.
 * For MVP, this is a placeholder that always returns false.
 * In production, you'd compare sheet edit timestamp with lastSyncTime.
 *
 * @returns true if row was manually edited and should not be overwritten
 */
async function isManuallyEdited(
  token: string,
  spreadsheetId: string,
  sheetName: string,
  rowIndex: number
): Promise<boolean> {
  // Placeholder: always return false for Phase 4 MVP
  // Future: implement actual timestamp comparison via Sheets API
  // For now, assume sheets are not manually edited after sync
  console.log(
    `isManuallyEdited check (placeholder): row ${rowIndex} in ${sheetName}`
  );
  return false;
}

/**
 * Propose a sheet update for a classified email.
 * Does NOT write to the sheet; user must confirm via agent tool.
 *
 * @param token OAuth token
 * @param classification Classified email thread
 * @param config Recruiting pipeline config (spreadsheetId, sheetName)
 * @returns Proposal object, or null if not recruiting-related
 */
export async function proposeSyncToSheet(
  token: string,
  classification: ClassificationResult,
  config: RecrutingConfig
): Promise<SheetUpdateProposal | null> {
  // Check if recruiting-related
  const recruiter = extractRecrutingInfo(classification);
  if (!recruiter) {
    return null;
  }

  // Check if a row already exists for this thread
  const existingRowIndex = await sheetsClient.findRowByKey(
    token,
    config.spreadsheetId,
    config.sheetName,
    "E", // Column E: Thread ID
    recruiter.threadId
  );

  let action: "append" | "update" = "append";
  let conflictWarning: string | undefined;

  if (existingRowIndex !== null) {
    action = "update";

    // Check if the existing row was manually edited
    const isManual = await isManuallyEdited(
      token,
      config.spreadsheetId,
      config.sheetName,
      existingRowIndex
    );

    if (isManual) {
      conflictWarning =
        `Row ${existingRowIndex} appears to have been manually edited. Update skipped to avoid overwriting your changes.`;
    }
  }

  return {
    action,
    row: recruiter,
    rowIndex: existingRowIndex ?? undefined,
    conflictWarning,
  };
}

/**
 * Execute a proposed sheet update (idempotent).
 * Called after user confirms in the UI.
 *
 * @param token OAuth token
 * @param proposal The proposed update
 * @param config Recruiting pipeline config
 * @returns SyncAction that was taken (append, update, or skipped)
 */
export async function executeSyncToSheet(
  token: string,
  proposal: SheetUpdateProposal,
  config: RecrutingConfig
): Promise<SyncAction> {
  // If conflict warning exists, skip
  if (proposal.conflictWarning) {
    console.warn(`Skipping sync: ${proposal.conflictWarning}`);
    return "skipped";
  }

  const values = recruringRowToValues(proposal.row);

  try {
    if (proposal.action === "append") {
      // Append new row
      const range = `${config.sheetName}!A:F`;
      await sheetsClient.appendRows(token, config.spreadsheetId, range, [values]);
      return "append";
    } else {
      // Update existing row
      if (!proposal.rowIndex) {
        throw new Error("Update action requires rowIndex");
      }

      const colLetters = ["A", "B", "C", "D", "E", "F"];
      const range = `${config.sheetName}!${colLetters[0]}${proposal.rowIndex}:${colLetters[5]}${proposal.rowIndex}`;
      await sheetsClient.updateRow(token, config.spreadsheetId, range, values);
      return "update";
    }
  } catch (e) {
    console.error(`Failed to sync to sheet: ${e}`);
    throw e;
  }
}

/**
 * Full flow: classify email -> propose sync -> (user confirms) -> execute sync.
 * This is the high-level function that orchestrates the entire flow.
 * In Phase 4, this is called from the agent tool "sync_to_sheet".
 *
 * @param token OAuth token
 * @param classification Classified email
 * @param config Recruiting pipeline config
 * @returns Proposal (user must confirm), or null if not recruiting-related
 */
export async function syncRecrutingThread(
  token: string,
  classification: ClassificationResult,
  config: RecrutingConfig
): Promise<SheetUpdateProposal | null> {
  return proposeSyncToSheet(token, classification, config);
}
