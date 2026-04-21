/**
 * Storage layer for pending event proposals.
 * Uses chrome.storage.local to persist proposals across session boundaries.
 */

import type { EventProposal } from "../calendar/types";

const STORAGE_KEY = "sync_proposals";

/**
 * Get all pending proposals from storage.
 * @returns Array of EventProposal objects
 */
export async function listPendingProposals(): Promise<EventProposal[]> {
  return new Promise((resolve) => {
    chrome.storage.local.get([STORAGE_KEY], (result) => {
      const proposals = (result[STORAGE_KEY] as EventProposal[] | undefined) ?? [];
      resolve(proposals);
    });
  });
}

/**
 * Save a new proposal or update an existing one.
 * Idempotent: keyed by threadId + slot.startTime.
 *
 * @param proposal EventProposal to save
 */
export async function savePendingProposal(proposal: EventProposal): Promise<void> {
  return new Promise((resolve) => {
    listPendingProposals().then((existing) => {
      // Check if we already have a proposal for this thread+slot
      const key = `${proposal.threadId}:${proposal.slot.startTime}`;
      const filtered = existing.filter(
        (p) => `${p.threadId}:${p.slot.startTime}` !== key
      );

      // Add the new/updated proposal
      filtered.push(proposal);

      chrome.storage.local.set({ [STORAGE_KEY]: filtered }, () => {
        resolve();
      });
    });
  });
}

/**
 * Update the status of a proposal (e.g., from "pending" to "confirmed" or "declined").
 *
 * @param threadId Thread ID
 * @param startTime Slot start time (ISO 8601)
 * @param status New status
 * @param confirmedAt Optional timestamp when confirmed
 */
export async function updateProposalStatus(
  threadId: string,
  startTime: string,
  status: "pending" | "confirmed" | "declined",
  confirmedAt?: string
): Promise<void> {
  return new Promise((resolve) => {
    listPendingProposals().then((proposals) => {
      const updated = proposals.map((p) => {
        if (p.threadId === threadId && p.slot.startTime === startTime) {
          return {
            ...p,
            status,
            confirmedAt: confirmedAt ?? p.confirmedAt,
          };
        }
        return p;
      });

      chrome.storage.local.set({ [STORAGE_KEY]: updated }, () => {
        resolve();
      });
    });
  });
}

/**
 * Remove a proposal from storage.
 *
 * @param threadId Thread ID
 * @param startTime Slot start time (ISO 8601)
 */
export async function removeProposal(
  threadId: string,
  startTime: string
): Promise<void> {
  return new Promise((resolve) => {
    listPendingProposals().then((proposals) => {
      const filtered = proposals.filter(
        (p) => !(p.threadId === threadId && p.slot.startTime === startTime)
      );

      chrome.storage.local.set({ [STORAGE_KEY]: filtered }, () => {
        resolve();
      });
    });
  });
}

/**
 * Get proposals by status.
 *
 * @param status Filter by status
 * @returns Filtered proposals
 */
export async function getProposalsByStatus(
  status: "pending" | "confirmed" | "declined"
): Promise<EventProposal[]> {
  return new Promise((resolve) => {
    listPendingProposals().then((proposals) => {
      resolve(proposals.filter((p) => p.status === status));
    });
  });
}

/**
 * Clear all proposals from storage (use with care).
 */
export async function clearAllProposals(): Promise<void> {
  return new Promise((resolve) => {
    chrome.storage.local.remove([STORAGE_KEY], () => {
      resolve();
    });
  });
}
