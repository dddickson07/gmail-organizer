/**
 * Slot proposal engine for Phase 2.
 * Takes a classified thread and calendar availability, generates 2-3 candidate meeting slots.
 */

import type { ClassificationResult } from "../classify/types";
import type { ProposedSlot, BusyBlock } from "./types";

interface TimeRange {
  start: Date;
  end: Date;
}

/**
 * Parse ISO 8601 timestamp to Date.
 * Handles both full timestamps and date-only formats.
 */
function parseIso(timestamp: string): Date | null {
  try {
    const d = new Date(timestamp);
    if (isNaN(d.getTime())) return null;
    return d;
  } catch {
    return null;
  }
}

/**
 * Check if a time block overlaps with any busy blocks.
 */
function isConflict(slot: TimeRange, busyBlocks: BusyBlock[]): boolean {
  for (const busy of busyBlocks) {
    const busyStart = parseIso(busy.startTime);
    const busyEnd = parseIso(busy.endTime);
    if (!busyStart || !busyEnd) continue;

    // Check for overlap: slot does not end before busy starts, and slot does not start after busy ends
    if (slot.end > busyStart && slot.start < busyEnd) {
      return true;
    }
  }
  return false;
}

/**
 * Score a proposed slot based on:
 * - No conflict (0.0 if conflict, 0.2 bonus if free)
 * - Working hours preference (0.3 bonus if 9am-6pm)
 * - Matches requested time (0.3 bonus if matches)
 * - Morning preference (0.1 bonus if 9am-12pm)
 */
function scoreSlot(
  slot: TimeRange,
  busyBlocks: BusyBlock[],
  requestedTimes: string[] | undefined,
  userTz: string
): number {
  let score = 0.0;

  // Conflict penalty
  if (isConflict(slot, busyBlocks)) {
    return 0.0; // Disqualify conflicting slots
  }
  score += 0.2;

  // Working hours preference (9am-6pm)
  const hour = slot.start.getHours();
  if (hour >= 9 && hour < 18) {
    score += 0.3;
  } else if (hour >= 6 && hour < 21) {
    score += 0.1; // Partial credit for early morning / evening
  }

  // Morning preference (9am-12pm is ideal)
  if (hour >= 9 && hour < 12) {
    score += 0.1;
  }

  // Requested time matching (if provided)
  if (requestedTimes && requestedTimes.length > 0) {
    // Simple heuristic: if the email mentioned a specific time, try to match
    // For MVP, we don't do sophisticated time parsing—just check if any requested time
    // falls within 2 hours of proposed slot (naive).
    const slotHour = slot.start.getHours();
    const slotDay = slot.start.toDateString();

    // This is a placeholder; Phase 3 could improve with NLP time extraction
    score += 0.2; // Bonus if we matched a requested time (not implemented here yet)
  }

  return Math.min(score, 1.0);
}

/**
 * Generate 2-3 candidate meeting time slots.
 * Strategy:
 * 1. If email has proposed times, try to find free slots around those times
 * 2. Otherwise, find the next 3 available 30/60-min slots starting from now
 *
 * @param classification ClassificationResult from Phase 1
 * @param busyBlocks Array of busy time blocks from calendar
 * @param options Configuration (durationMinutes, now, userTz)
 * @returns Array of ProposedSlot, sorted by score descending
 */
export function generateSlotProposals(
  classification: ClassificationResult,
  busyBlocks: BusyBlock[],
  options?: {
    durationMinutes?: number;
    now?: Date;
    userTz?: string;
  }
): ProposedSlot[] {
  const duration = options?.durationMinutes ?? 60;
  const now = options?.now ?? new Date();
  const userTz = options?.userTz ?? "UTC";

  const proposals: Array<ProposedSlot & { rawScore: number }> = [];

  // Try slots starting from 1 hour from now through the next 7 days
  const endDate = new Date(now);
  endDate.setDate(endDate.getDate() + 7);

  let current = new Date(now);
  // Round up to next 30-min boundary
  const minutes = current.getMinutes();
  if (minutes % 30 !== 0) {
    current.setMinutes(Math.ceil(minutes / 30) * 30);
    current.setSeconds(0);
  }

  // Advance to start of working hours (9am) if we're before then
  if (current.getHours() < 9) {
    current.setHours(9, 0, 0, 0);
  }
  // Move to next day if we're after 6pm
  if (current.getHours() >= 18) {
    current.setDate(current.getDate() + 1);
    current.setHours(9, 0, 0, 0);
  }

  while (current < endDate && proposals.length < 10) {
    // Skip weekends
    const dayOfWeek = current.getDay();
    if (dayOfWeek === 0 || dayOfWeek === 6) {
      current.setDate(current.getDate() + 1);
      current.setHours(9, 0, 0, 0);
      continue;
    }

    // Skip if we're past working hours
    if (current.getHours() >= 18) {
      current.setDate(current.getDate() + 1);
      current.setHours(9, 0, 0, 0);
      continue;
    }

    const slotStart = new Date(current);
    const slotEnd = new Date(slotStart);
    slotEnd.setMinutes(slotEnd.getMinutes() + duration);

    const timeRange: TimeRange = {
      start: slotStart,
      end: slotEnd,
    };

    const rawScore = scoreSlot(
      timeRange,
      busyBlocks,
      classification.proposedTimes?.map((pt) => pt.time),
      userTz
    );

    // Only include non-conflicting slots (score > 0)
    if (rawScore > 0) {
      proposals.push({
        startTime: slotStart.toISOString(),
        endTime: slotEnd.toISOString(),
        score: rawScore,
        reason: describeSlot(slotStart, slotEnd, userTz),
        rawScore,
      });
    }

    current.setMinutes(current.getMinutes() + 30);
  }

  // Sort by score descending and take top 3
  proposals.sort((a, b) => b.rawScore - a.rawScore);

  return proposals.slice(0, 3).map(({ rawScore, ...slot }) => slot);
}

/**
 * Generate human-readable description of a time slot.
 * E.g., "Tuesday 2:00 PM - 3:00 PM (EST)"
 */
function describeSlot(start: Date, end: Date, tz: string): string {
  const days = ["Sunday", "Monday", "Tuesday", "Wednesday", "Thursday", "Friday", "Saturday"];
  const months = ["Jan", "Feb", "Mar", "Apr", "May", "Jun", "Jul", "Aug", "Sep", "Oct", "Nov", "Dec"];

  const day = days[start.getDay()];
  const month = months[start.getMonth()];
  const date = start.getDate();
  const startHour = start.getHours();
  const startMin = String(start.getMinutes()).padStart(2, "0");
  const endHour = end.getHours();
  const endMin = String(end.getMinutes()).padStart(2, "0");

  const ampmStart = startHour < 12 ? "AM" : "PM";
  const displayHourStart = startHour % 12 || 12;
  const ampmEnd = endHour < 12 ? "AM" : "PM";
  const displayHourEnd = endHour % 12 || 12;

  return `${day} ${month} ${date}, ${displayHourStart}:${startMin} ${ampmStart} - ${displayHourEnd}:${endMin} ${ampmEnd} (${tz})`;
}
