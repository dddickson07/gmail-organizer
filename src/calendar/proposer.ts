/**
 * Main proposer function for Phase 2.
 * Orchestrates classification, calendar lookup, and proposal generation.
 */

import type { ExtensionSettings } from "../shared/types";
import type { EventProposal } from "./types";
import { classifyEmailThread } from "../classify/classifier";
import { extractThreadWithBody } from "../classify/thread-extractor";
import { generateSlotProposals } from "./slot-proposer";
import { listBusySlots, getCalendarTimeZone } from "./client";
import * as gmail from "../gmail/client";
import * as storage from "../storage/proposals";

/**
 * Propose meeting times for a given thread.
 * Main entry point for the propose_meeting agent tool.
 *
 * @param token Google OAuth token
 * @param threadId Gmail thread ID
 * @param settings LLM and calendar settings
 * @returns Array of proposed slots (not yet created)
 */
export async function proposeeMeetingTimes(
  token: string,
  threadId: string,
  settings: ExtensionSettings
): Promise<Array<{ startTime: string; endTime: string; reason: string; score: number }>> {
  // Step 1: Fetch the thread
  const threadFull = await gmail.getThreadFull(token, threadId);
  if (!threadFull.messages || threadFull.messages.length === 0) {
    throw new Error(`Thread ${threadId} has no messages`);
  }

  // Step 2: Extract plaintext from the thread
  const threadWithBody = await extractThreadWithBody(threadFull);

  // Step 3: Classify the thread to detect intent and extract meeting info
  const classification = await classifyEmailThread(settings, threadWithBody);

  // Step 4: Fetch calendar availability
  const userTz = await getCalendarTimeZone(token);
  const now = new Date();
  const endDate = new Date(now);
  endDate.setDate(endDate.getDate() + 7); // Look 7 days ahead

  const busyBlocks = await listBusySlots(
    token,
    now.toISOString(),
    endDate.toISOString()
  );

  // Step 5: Generate slot proposals
  const slots = generateSlotProposals(classification, busyBlocks, {
    durationMinutes: 60,
    now,
    userTz,
  });

  // Step 6: Extract attendees from classification
  const attendeeEmails = classification.attendees
    .map((a) => a.email)
    .filter((e) => e.length > 0);

  // Step 7: Store proposals as pending
  for (const slot of slots) {
    const proposal: EventProposal = {
      threadId,
      subject: threadWithBody.subject,
      attendees: attendeeEmails,
      slot,
      status: "pending",
      createdAt: new Date().toISOString(),
    };

    await storage.savePendingProposal(proposal);
  }

  return slots;
}

/**
 * Confirm a proposal and create the calendar event.
 * Called after user clicks Confirm in the UI.
 *
 * @param token Google OAuth token
 * @param threadId Gmail thread ID
 * @param startTime Slot start time (ISO 8601)
 * @param calendarClient Calendar API client (injected for testing)
 */
export async function confirmProposalAndCreateEvent(
  token: string,
  threadId: string,
  startTime: string,
  calendarClient: typeof import("./client")
): Promise<{ eventId: string }> {
  // Fetch proposal from storage
  const proposals = await storage.listPendingProposals();
  const proposal = proposals.find(
    (p) => p.threadId === threadId && p.slot.startTime === startTime
  );

  if (!proposal) {
    throw new Error(`No proposal found for thread ${threadId} at ${startTime}`);
  }

  // Create the calendar event
  const event = {
    summary: proposal.subject,
    description: `Created from Gmail thread: ${threadId}`,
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

  const result = await calendarClient.createEvent(token, event);

  // Update proposal status to confirmed
  await storage.updateProposalStatus(
    threadId,
    startTime,
    "confirmed",
    new Date().toISOString()
  );

  return { eventId: result.id as string };
}
