/**
 * Frontend logic for the proposals UI.
 * This is bundled as proposals.js and loaded in proposals.html.
 */

import type { EventProposal } from "../calendar/types";
import * as gmail from "../gmail/client";

// API helpers for background script communication
async function getGoogleToken(interactive: boolean): Promise<string> {
  return new Promise((resolve, reject) => {
    chrome.identity.getAuthToken({ interactive }, (token) => {
      if (chrome.runtime.lastError) {
        reject(new Error(chrome.runtime.lastError.message));
        return;
      }
      if (!token) {
        reject(new Error("No Google OAuth token."));
        return;
      }
      resolve(token);
    });
  });
}

/**
 * Load all proposals from storage.
 */
async function loadProposals(): Promise<EventProposal[]> {
  return new Promise((resolve) => {
    chrome.storage.local.get(["sync_proposals"], (result) => {
      const proposals = (result.sync_proposals as EventProposal[] | undefined) ?? [];
      resolve(proposals);
    });
  });
}

/**
 * Confirm a proposal: create the calendar event.
 */
async function confirmProposal(proposal: EventProposal): Promise<void> {
  try {
    const token = await getGoogleToken(true);

    // Call background script to create the event
    const event = {
      summary: proposal.subject,
      description: `Created from Gmail thread ${proposal.threadId}`,
      start: {
        dateTime: proposal.slot.startTime,
        timeZone: "UTC",
      },
      end: {
        dateTime: proposal.slot.endTime,
        timeZone: "UTC",
      },
      attendees: proposal.attendees.map((email) => ({
        email,
        optional: false,
      })),
      guestCanModify: true,
      guestCanInviteOthers: false,
    };

    // Use messaging to call background script
    const response = await chrome.runtime.sendMessage({
      action: "create_calendar_event",
      event,
    });

    if (response.error) {
      throw new Error(response.error);
    }

    // Update status in storage
    updateProposalStatus(proposal.threadId, proposal.slot.startTime, "confirmed");

    showToast("Event created! 🎉", "success");
  } catch (error) {
    console.error("Failed to confirm proposal:", error);
    showToast(
      `Failed to create event: ${error instanceof Error ? error.message : String(error)}`,
      "error"
    );
  }
}

/**
 * Decline a proposal.
 */
async function declineProposal(threadId: string, startTime: string): Promise<void> {
  try {
    updateProposalStatus(threadId, startTime, "declined");
    showToast("Proposal declined", "success");
  } catch (error) {
    console.error("Failed to decline proposal:", error);
    showToast("Failed to decline proposal", "error");
  }
}

/**
 * Update proposal status in storage.
 */
function updateProposalStatus(
  threadId: string,
  startTime: string,
  status: "pending" | "confirmed" | "declined"
): void {
  chrome.storage.local.get(["sync_proposals"], (result) => {
    const proposals = (result.sync_proposals as EventProposal[] | undefined) ?? [];
    const updated = proposals.map((p) => {
      if (p.threadId === threadId && p.slot.startTime === startTime) {
        return {
          ...p,
          status,
          confirmedAt: status === "confirmed" ? new Date().toISOString() : p.confirmedAt,
        };
      }
      return p;
    });

    chrome.storage.local.set({ sync_proposals: updated }, () => {
      renderProposals();
    });
  });
}

/**
 * Render proposals grouped by status.
 */
async function renderProposals(): Promise<void> {
  const proposals = await loadProposals();

  const pending = proposals.filter((p) => p.status === "pending");
  const confirmed = proposals.filter((p) => p.status === "confirmed");
  const declined = proposals.filter((p) => p.status === "declined");

  // Update visibility
  document.getElementById("empty")!.style.display = proposals.length === 0 ? "block" : "none";
  document.getElementById("pending-section")!.style.display = pending.length > 0 ? "block" : "none";
  document.getElementById("confirmed-section")!.style.display = confirmed.length > 0 ? "block" : "none";
  document.getElementById("declined-section")!.style.display = declined.length > 0 ? "block" : "none";

  // Render sections
  renderProposalSection("pending-list", pending);
  renderProposalSection("confirmed-list", confirmed);
  renderProposalSection("declined-list", declined);
}

/**
 * Render a list of proposals in a container.
 */
function renderProposalSection(containerId: string, proposals: EventProposal[]): void {
  const container = document.getElementById(containerId);
  if (!container) return;

  container.innerHTML = "";

  for (const proposal of proposals) {
    const card = document.createElement("div");
    card.className = `proposal-card ${proposal.status}`;

    const infoDiv = document.createElement("div");
    infoDiv.className = "proposal-info";

    const subject = document.createElement("div");
    subject.className = "proposal-subject";
    subject.textContent = proposal.subject;
    infoDiv.appendChild(subject);

    const threadId = document.createElement("div");
    threadId.className = "proposal-thread-id";
    threadId.textContent = `Thread: ${proposal.threadId.slice(0, 12)}...`;
    infoDiv.appendChild(threadId);

    const meta = document.createElement("div");
    meta.className = "proposal-meta";

    // Time field
    const timeField = document.createElement("div");
    timeField.className = "proposal-field";
    const timeLabel = document.createElement("div");
    timeLabel.className = "proposal-field-label";
    timeLabel.textContent = "Time:";
    const timeValue = document.createElement("div");
    timeValue.className = "proposal-field-value proposal-time";
    timeValue.textContent = proposal.slot.reason;
    timeField.appendChild(timeLabel);
    timeField.appendChild(timeValue);
    meta.appendChild(timeField);

    // Attendees field
    const attendeeField = document.createElement("div");
    attendeeField.className = "proposal-field";
    const attendeeLabel = document.createElement("div");
    attendeeLabel.className = "proposal-field-label";
    attendeeLabel.textContent = "Attendees:";
    const attendeeValue = document.createElement("div");
    attendeeValue.className = "proposal-field-value";
    for (const email of proposal.attendees) {
      const badge = document.createElement("span");
      badge.className = "attendee-badge";
      badge.textContent = email;
      attendeeValue.appendChild(badge);
    }
    attendeeField.appendChild(attendeeLabel);
    attendeeField.appendChild(attendeeValue);
    meta.appendChild(attendeeField);

    infoDiv.appendChild(meta);

    // Reason
    const reason = document.createElement("div");
    reason.className = "proposal-reason";
    reason.innerHTML = `💡 ${proposal.slot.reason.split(" at ")[0]}: Available at proposed time`;
    infoDiv.appendChild(reason);

    // Status badge
    const statusBadge = document.createElement("div");
    statusBadge.className = `proposal-status status-${proposal.status}`;
    statusBadge.textContent = proposal.status.toUpperCase();
    infoDiv.appendChild(statusBadge);

    card.appendChild(infoDiv);

    // Actions
    if (proposal.status === "pending") {
      const actions = document.createElement("div");
      actions.className = "proposal-actions";

      const confirmBtn = document.createElement("button");
      confirmBtn.className = "btn-confirm";
      confirmBtn.textContent = "Confirm";
      confirmBtn.onclick = () => confirmProposal(proposal);

      const declineBtn = document.createElement("button");
      declineBtn.className = "btn-decline";
      declineBtn.textContent = "Decline";
      declineBtn.onclick = () => declineProposal(proposal.threadId, proposal.slot.startTime);

      actions.appendChild(confirmBtn);
      actions.appendChild(declineBtn);

      card.appendChild(actions);
    }

    container.appendChild(card);
  }
}

/**
 * Show a toast notification.
 */
function showToast(message: string, type: "success" | "error" = "success"): void {
  const toast = document.createElement("div");
  toast.className = `toast ${type}`;
  toast.textContent = message;

  document.body.appendChild(toast);

  setTimeout(() => {
    toast.remove();
  }, 3000);
}

/**
 * Show an error message in the error container.
 */
function showError(message: string): void {
  const container = document.getElementById("error-container");
  if (!container) return;

  const errorDiv = document.createElement("div");
  errorDiv.className = "error-message";
  errorDiv.textContent = message;

  container.appendChild(errorDiv);

  setTimeout(() => {
    errorDiv.remove();
  }, 5000);
}

/**
 * Initialize the UI.
 */
async function init(): Promise<void> {
  try {
    const loading = document.getElementById("loading");
    if (loading) loading.style.display = "flex";

    await renderProposals();

    if (loading) loading.style.display = "none";
  } catch (error) {
    console.error("Failed to initialize proposals view:", error);
    showError(`Failed to load proposals: ${error instanceof Error ? error.message : String(error)}`);
  }

  // Refresh every 5 seconds
  setInterval(() => {
    renderProposals();
  }, 5000);
}

// Run on page load
if (document.readyState === "loading") {
  document.addEventListener("DOMContentLoaded", init);
} else {
  init();
}
