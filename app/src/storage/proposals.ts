/**
 * Persistent storage for pending event proposals.
 * Uses electron-store instead of chrome.storage.local.
 *
 * electron-store is a simple key/value store backed by a JSON file in the
 * Electron userData directory. It is synchronous for reads and writes.
 */

import ElectronStore from "electron-store";
import type { EventProposal } from "../calendar/types";

const STORE_KEY = "sync_proposals";

interface ProposalsStoreSchema {
  [STORE_KEY]: EventProposal[];
}

// ─── ProposalsStore class ─────────────────────────────────────────────────────

export class ProposalsStore {
  private store: ElectronStore<ProposalsStoreSchema>;

  constructor(
    store?: ElectronStore<ProposalsStoreSchema>
  ) {
    this.store = store ?? new ElectronStore<ProposalsStoreSchema>({
      name: "proposals",
      defaults: { [STORE_KEY]: [] },
    });
  }

  /** Get all stored proposals. */
  async list(): Promise<EventProposal[]> {
    return (this.store.get(STORE_KEY) as EventProposal[]) ?? [];
  }

  /**
   * Save a proposal.
   * Idempotent: keyed by threadId + slot.startTime.
   */
  async save(proposal: EventProposal): Promise<void> {
    const existing = await this.list();
    const key = proposalKey(proposal.threadId, proposal.slot.startTime);
    const filtered = existing.filter(
      (p) => proposalKey(p.threadId, p.slot.startTime) !== key
    );
    filtered.push(proposal);
    this.store.set(STORE_KEY, filtered);
  }

  /** Update the status of a proposal. */
  async updateStatus(
    threadId: string,
    startTime: string,
    status: "pending" | "confirmed" | "declined",
    confirmedAt?: string
  ): Promise<void> {
    const existing = await this.list();
    const key = proposalKey(threadId, startTime);
    const updated = existing.map((p) =>
      proposalKey(p.threadId, p.slot.startTime) === key
        ? { ...p, status, confirmedAt: confirmedAt ?? p.confirmedAt }
        : p
    );
    this.store.set(STORE_KEY, updated);
  }

  /** Remove a proposal. */
  async remove(threadId: string, startTime: string): Promise<void> {
    const existing = await this.list();
    const key = proposalKey(threadId, startTime);
    this.store.set(
      STORE_KEY,
      existing.filter((p) => proposalKey(p.threadId, p.slot.startTime) !== key)
    );
  }

  /** Get proposals filtered by status. */
  async getByStatus(
    status: "pending" | "confirmed" | "declined"
  ): Promise<EventProposal[]> {
    const all = await this.list();
    return all.filter((p) => p.status === status);
  }

  /** Clear all proposals. */
  async clear(): Promise<void> {
    this.store.set(STORE_KEY, []);
  }
}

// ─── Functional helpers (backward compat) ─────────────────────────────────────

const _default = new ProposalsStore();

export async function listPendingProposals(): Promise<EventProposal[]> {
  return _default.list();
}

export async function savePendingProposal(
  proposal: EventProposal
): Promise<void> {
  return _default.save(proposal);
}

export async function updateProposalStatus(
  threadId: string,
  startTime: string,
  status: "pending" | "confirmed" | "declined",
  confirmedAt?: string
): Promise<void> {
  return _default.updateStatus(threadId, startTime, status, confirmedAt);
}

export async function removeProposal(
  threadId: string,
  startTime: string
): Promise<void> {
  return _default.remove(threadId, startTime);
}

export async function getProposalsByStatus(
  status: "pending" | "confirmed" | "declined"
): Promise<EventProposal[]> {
  return _default.getByStatus(status);
}

export async function clearAllProposals(): Promise<void> {
  return _default.clear();
}

// ─── Helpers ──────────────────────────────────────────────────────────────────

function proposalKey(threadId: string, startTime: string): string {
  return `${threadId}:${startTime}`;
}
