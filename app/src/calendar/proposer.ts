/**
 * Meeting proposer orchestrator for the Electron app.
 * Coordinates: Gmail fetch → classify → calendar lookup → slot proposals → storage.
 */

import type { AppSettings } from "../shared/types";
import type { EventProposal } from "./types";
import { classifyEmailThread } from "../classify/classifier";
import { extractThreadWithBody } from "../classify/thread-extractor";
import { generateSlotProposals } from "./slot-proposer";
import { listBusySlots, getCalendarTimeZone } from "./client";
import { GmailClient } from "../gmail/client";
import { ProposalsStore } from "../storage/proposals";

/**
 * Propose meeting times for a given Gmail thread.
 * Main entry point for the propose_meeting tool.
 */
export async function proposeMeetingTimes(
  token: string,
  threadId: string,
  settings: AppSettings
): Promise<Array<{ startTime: string; endTime: string; reason: string; score: number }>> {
  const gmail = new GmailClient(token);

  // 1. Fetch thread
  const threadFull = await gmail.getThreadFull(threadId);
  if (!threadFull.messages || threadFull.messages.length === 0) {
    throw new Error(`Thread ${threadId} has no messages`);
  }

  // 2. Extract plaintext
  const threadWithBody = extractThreadWithBody(threadFull);

  // 3. Classify
  const classification = await classifyEmailThread(settings, threadWithBody);

  // 4. Fetch calendar availability (next 7 days)
  const userTz = await getCalendarTimeZone(token);
  const now = new Date();
  const endDate = new Date(now);
  endDate.setDate(endDate.getDate() + 7);

  const busyBlocks = await listBusySlots(
    token,
    now.toISOString(),
    endDate.toISOString()
  );

  // 5. Generate slots (configurable duration, defaulting to 30 min)
  const durationMinutes = settings.defaultMeetingDurationMinutes ?? 30;
  const slots = generateSlotProposals(classification, busyBlocks, {
    durationMinutes,
    now,
    userTz,
  });

  // 6. Persist proposals
  const store = new ProposalsStore();
  const attendeeEmails = classification.attendees
    .map((a) => a.email)
    .filter((e) => e.length > 0);

  for (const slot of slots) {
    const proposal: EventProposal = {
      threadId,
      subject: threadWithBody.subject,
      attendees: attendeeEmails,
      slot,
      status: "pending",
      createdAt: new Date().toISOString(),
    };
    await store.save(proposal);
  }

  return slots;
}

/**
 * Confirm a pending proposal and create the calendar event.
 * Called after the user clicks Confirm in the UI.
 */
export async function confirmProposalAndCreateEvent(
  token: string,
  threadId: string,
  startTime: string,
  calendarClient: typeof import("./client")
): Promise<{ eventId: string }> {
  const store = new ProposalsStore();
  const proposals = await store.list();
  const proposal = proposals.find(
    (p) => p.threadId === threadId && p.slot.startTime === startTime
  );

  if (!proposal) {
    throw new Error(`No proposal found for thread ${threadId} at ${startTime}`);
  }

  const result = await calendarClient.createEvent(token, {
    summary: proposal.subject,
    description: `Created from Gmail thread: ${threadId}`,
    start: { dateTime: proposal.slot.startTime, timeZone: "UTC" },
    end: { dateTime: proposal.slot.endTime, timeZone: "UTC" },
    attendees: proposal.attendees.map((email) => ({ email, optional: false })),
    guestCanModify: true,
    guestCanInviteOthers: false,
  });

  await store.updateStatus(threadId, startTime, "confirmed", new Date().toISOString());

  return { eventId: result.id };
}
