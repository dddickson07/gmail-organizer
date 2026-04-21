/**
 * Google Calendar API client for the Electron app.
 * Improvements over the extension version:
 *   - listUpcomingEvents(days) — next N days of events
 *   - deleteEvent(eventId) — write operation (requires confirmation)
 *   - checkConflict(startTime, endTime) — convenience conflict checker
 *   - Exponential backoff retry (3 attempts) on 429 / 5xx
 */

import type { BusyBlock, CalendarEvent } from "./types";

const BASE = "https://www.googleapis.com/calendar/v3";
const MAX_RETRIES = 3;

// ─── Internal fetch with retry ────────────────────────────────────────────────

async function calendarFetch<T>(
  token: string,
  path: string,
  init?: RequestInit,
  attempt = 0
): Promise<T> {
  const res = await fetch(`${BASE}${path}`, {
    ...init,
    headers: {
      Authorization: `Bearer ${token}`,
      ...(init?.headers as Record<string, string>),
    },
  });

  if ((res.status === 429 || res.status >= 500) && attempt < MAX_RETRIES) {
    const backoffMs = Math.pow(2, attempt) * 500 + Math.random() * 200;
    await sleep(backoffMs);
    return calendarFetch<T>(token, path, init, attempt + 1);
  }

  if (!res.ok) {
    const text = await res.text();
    throw new Error(`Calendar API ${res.status}: ${text.slice(0, 400)}`);
  }

  return res.json() as Promise<T>;
}

// ─── Busy slots (freebusy) ────────────────────────────────────────────────────

/**
 * Query the user's primary calendar for busy time blocks.
 * Uses the Calendar API freebusy endpoint.
 */
export async function listBusySlots(
  token: string,
  timeMin: string,
  timeMax: string,
  calendarId = "primary"
): Promise<BusyBlock[]> {
  const result = await calendarFetch<{
    calendars?: Record<
      string,
      { busy?: Array<{ start: string; end: string }>; errors?: unknown[] }
    >;
  }>(token, "/freeBusy", {
    method: "POST",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify({
      timeMin,
      timeMax,
      calendars: [{ id: calendarId }],
      items: [{ id: calendarId }],
    }),
  });

  const calendarData = result.calendars?.[calendarId];
  if (!calendarData) return [];

  return (calendarData.busy ?? []).map((block) => ({
    startTime: block.start,
    endTime: block.end,
  }));
}

// ─── Event listing ────────────────────────────────────────────────────────────

/**
 * List upcoming events for the next N days.
 */
export async function listUpcomingEvents(
  token: string,
  days: number,
  calendarId = "primary",
  maxResults = 100
): Promise<CalendarEvent[]> {
  const now = new Date();
  const timeMin = now.toISOString();
  const timeMax = new Date(
    now.getTime() + days * 24 * 60 * 60 * 1000
  ).toISOString();

  const q = new URLSearchParams({
    timeMin,
    timeMax,
    singleEvents: "true",
    orderBy: "startTime",
    maxResults: String(maxResults),
  });

  const result = await calendarFetch<{ items?: CalendarEvent[] }>(
    token,
    `/calendars/${encodeURIComponent(calendarId)}/events?${q}`
  );

  return result.items ?? [];
}

// ─── Event creation ───────────────────────────────────────────────────────────

/**
 * Create a calendar event.
 * IMPORTANT: only call after explicit user confirmation.
 */
export async function createEvent(
  token: string,
  event: {
    summary: string;
    description?: string;
    start: { dateTime: string; timeZone?: string };
    end: { dateTime: string; timeZone?: string };
    attendees?: Array<{
      email: string;
      displayName?: string;
      optional?: boolean;
    }>;
    guestCanModify?: boolean;
    guestCanInviteOthers?: boolean;
  },
  calendarId = "primary"
): Promise<CalendarEvent> {
  return calendarFetch<CalendarEvent>(
    token,
    `/calendars/${encodeURIComponent(calendarId)}/events`,
    {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify(event),
    }
  );
}

// ─── Event deletion ───────────────────────────────────────────────────────────

/**
 * Delete a calendar event.
 * IMPORTANT: only call after explicit user confirmation.
 * Returns void on 204 No Content.
 */
export async function deleteEvent(
  token: string,
  eventId: string,
  calendarId = "primary"
): Promise<void> {
  const res = await fetch(
    `${BASE}/calendars/${encodeURIComponent(calendarId)}/events/${encodeURIComponent(eventId)}`,
    {
      method: "DELETE",
      headers: { Authorization: `Bearer ${token}` },
    }
  );

  if (res.status === 404) {
    throw new Error(`Event ${eventId} not found`);
  }
  if (!res.ok && res.status !== 204) {
    const text = await res.text();
    throw new Error(`Calendar API ${res.status}: ${text.slice(0, 400)}`);
  }
}

// ─── Timezone ─────────────────────────────────────────────────────────────────

/**
 * Get the user's timezone from their primary calendar settings.
 */
export async function getCalendarTimeZone(
  token: string,
  calendarId = "primary"
): Promise<string> {
  const result = await calendarFetch<{ timeZone?: string }>(
    token,
    `/calendars/${encodeURIComponent(calendarId)}`
  );
  return result.timeZone ?? "UTC";
}

// ─── Conflict check ───────────────────────────────────────────────────────────

/**
 * Convenience method: check if a proposed time window conflicts with any
 * existing busy blocks on the primary calendar.
 *
 * @returns true if there is a conflict, false if the slot is free.
 */
export async function checkConflict(
  token: string,
  startTime: string,
  endTime: string,
  calendarId = "primary"
): Promise<boolean> {
  const busy = await listBusySlots(token, startTime, endTime, calendarId);

  const slotStart = new Date(startTime).getTime();
  const slotEnd = new Date(endTime).getTime();

  return busy.some((block) => {
    const busyStart = new Date(block.startTime).getTime();
    const busyEnd = new Date(block.endTime).getTime();
    return slotEnd > busyStart && slotStart < busyEnd;
  });
}

// ─── Internal helpers ─────────────────────────────────────────────────────────

function sleep(ms: number): Promise<void> {
  return new Promise((resolve) => setTimeout(resolve, ms));
}
