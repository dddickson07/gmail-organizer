/**
 * Slot proposal engine for the Electron app.
 * Improvements over the extension version:
 *   - Configurable duration with 30-minute default (was 60)
 *   - Duration preference exposed via SlotProposerOptions
 *   - Better scoring: requested-time matching is now a no-op placeholder
 *     replaced by a comment-annotated structure ready for NLP integration
 */

import type { ClassificationResult } from "../classify/types";
import type { ProposedSlot, BusyBlock, SlotProposerOptions } from "./types";

interface TimeRange {
  start: Date;
  end: Date;
}

// ─── Conflict detection ───────────────────────────────────────────────────────

function parseIso(ts: string): Date | null {
  try {
    const d = new Date(ts);
    return isNaN(d.getTime()) ? null : d;
  } catch {
    return null;
  }
}

export function isConflict(slot: TimeRange, busyBlocks: BusyBlock[]): boolean {
  for (const busy of busyBlocks) {
    const busyStart = parseIso(busy.startTime);
    const busyEnd = parseIso(busy.endTime);
    if (!busyStart || !busyEnd) continue;
    if (slot.end > busyStart && slot.start < busyEnd) return true;
  }
  return false;
}

// ─── Slot scoring ─────────────────────────────────────────────────────────────

/**
 * Score a proposed slot (0 if conflict, otherwise 0–1 based on time quality).
 *
 * Scoring components:
 *   0.20  free slot bonus
 *   0.30  working hours 9am–6pm
 *   0.10  morning preference 9am–12pm (stacked with working hours)
 *   0.20  early week preference (Mon–Wed scores 0.20, Thu 0.10, Fri 0.05)
 *   0.20  reserved for future: requested-time NLP match
 */
function scoreSlot(
  slot: TimeRange,
  busyBlocks: BusyBlock[],
  _requestedTimes: string[] | undefined
): number {
  if (isConflict(slot, busyBlocks)) return 0;

  let score = 0.2; // free bonus

  const hour = slot.start.getHours();
  const dow = slot.start.getDay(); // 0=Sun, 6=Sat

  // Working hours
  if (hour >= 9 && hour < 18) {
    score += 0.3;
  } else if (hour >= 7 && hour < 21) {
    score += 0.1;
  }

  // Morning preference
  if (hour >= 9 && hour < 12) {
    score += 0.1;
  }

  // Day-of-week preference (earlier in week = fresher)
  if (dow === 1 || dow === 2 || dow === 3) score += 0.2;
  else if (dow === 4) score += 0.1;
  else if (dow === 5) score += 0.05;

  // Placeholder: future NLP-based requested-time matching adds up to 0.20
  // score += matchRequestedTime(slot, _requestedTimes);

  return Math.min(score, 1.0);
}

// ─── Slot generation ──────────────────────────────────────────────────────────

/**
 * Generate up to 3 candidate meeting time slots.
 *
 * Strategy:
 *   1. Start from `now`, rounded to next 30-minute boundary
 *   2. Advance to working hours (9am–6pm, Mon–Fri) if needed
 *   3. Step in 30-minute increments for up to 7 days, collecting free slots
 *   4. Sort by score descending, return top 3
 *
 * @param classification  ClassificationResult from the email classifier
 * @param busyBlocks      Busy blocks from the Calendar API freebusy endpoint
 * @param options         durationMinutes (default 30), now, userTz
 */
export function generateSlotProposals(
  classification: ClassificationResult,
  busyBlocks: BusyBlock[],
  options?: SlotProposerOptions
): ProposedSlot[] {
  const durationMinutes = options?.durationMinutes ?? 30;
  const now = options?.now ?? new Date();
  const userTz = options?.userTz ?? "UTC";

  // Round up to next 30-min boundary
  let current = new Date(now);
  const m = current.getMinutes();
  if (m % 30 !== 0) {
    current.setMinutes(Math.ceil(m / 30) * 30, 0, 0);
  } else {
    current.setSeconds(0, 0);
  }

  // Push into working hours if needed
  current = advanceToWorkingHours(current);

  const endDate = new Date(now);
  endDate.setDate(endDate.getDate() + 7);

  const requestedTimes = classification.proposedTimes?.map((pt) => pt.time);
  const candidates: Array<ProposedSlot & { rawScore: number }> = [];

  while (current < endDate && candidates.length < 15) {
    const dow = current.getDay();

    // Skip weekends
    if (dow === 0 || dow === 6) {
      current = nextWorkday(current);
      continue;
    }

    // Skip if past working hours
    if (current.getHours() >= 18) {
      current = nextWorkday(current);
      continue;
    }

    const slotStart = new Date(current);
    const slotEnd = new Date(slotStart);
    slotEnd.setMinutes(slotEnd.getMinutes() + durationMinutes);

    // Don't propose slots that extend past 6pm
    if (slotEnd.getHours() >= 19) {
      current = nextWorkday(current);
      continue;
    }

    const rawScore = scoreSlot(
      { start: slotStart, end: slotEnd },
      busyBlocks,
      requestedTimes
    );

    if (rawScore > 0) {
      candidates.push({
        startTime: slotStart.toISOString(),
        endTime: slotEnd.toISOString(),
        score: rawScore,
        reason: describeSlot(slotStart, slotEnd, userTz),
        rawScore,
      });
    }

    current.setMinutes(current.getMinutes() + 30);
  }

  candidates.sort((a, b) => b.rawScore - a.rawScore);

  return candidates.slice(0, 3).map(({ rawScore: _r, ...slot }) => slot);
}

// ─── Helpers ──────────────────────────────────────────────────────────────────

function advanceToWorkingHours(d: Date): Date {
  const result = new Date(d);
  if (result.getHours() < 9) {
    result.setHours(9, 0, 0, 0);
  }
  if (result.getHours() >= 18) {
    result.setDate(result.getDate() + 1);
    result.setHours(9, 0, 0, 0);
  }
  return result;
}

function nextWorkday(d: Date): Date {
  const next = new Date(d);
  next.setDate(next.getDate() + 1);
  next.setHours(9, 0, 0, 0);
  // Skip to Monday if landing on weekend
  const dow = next.getDay();
  if (dow === 0) next.setDate(next.getDate() + 1); // Sun → Mon
  if (dow === 6) next.setDate(next.getDate() + 2); // Sat → Mon
  return next;
}

function describeSlot(start: Date, end: Date, tz: string): string {
  const DAYS = [
    "Sunday",
    "Monday",
    "Tuesday",
    "Wednesday",
    "Thursday",
    "Friday",
    "Saturday",
  ];
  const MONTHS = [
    "Jan",
    "Feb",
    "Mar",
    "Apr",
    "May",
    "Jun",
    "Jul",
    "Aug",
    "Sep",
    "Oct",
    "Nov",
    "Dec",
  ];

  const day = DAYS[start.getDay()];
  const month = MONTHS[start.getMonth()];
  const date = start.getDate();

  const fmt = (h: number, m: number): string => {
    const ampm = h < 12 ? "AM" : "PM";
    const displayH = h % 12 || 12;
    return `${displayH}:${String(m).padStart(2, "0")} ${ampm}`;
  };

  return `${day} ${month} ${date}, ${fmt(start.getHours(), start.getMinutes())} – ${fmt(end.getHours(), end.getMinutes())} (${tz})`;
}
