/**
 * Storage module barrel — re-exports all store classes and helpers.
 */

export { ProposalsStore, listPendingProposals, savePendingProposal, updateProposalStatus, removeProposal, getProposalsByStatus, clearAllProposals } from "./proposals";
export { SyncLogStore, getSyncLog, addSyncLogEntry, getRecentSyncLog, clearSyncLog } from "./sync-log";
export { ThreadCacheStore } from "./thread-cache";
export { ClassificationCacheStore } from "./classification-cache";
export type { SyncAction, SyncLogEntry } from "./sync-log";
