/**
 * Google Calendar API client for Phase 2.
 * Provides methods to query busy slots and create events.
 */

import type { BusyBlock, CalendarAvailability } from "./types";

const BASE = "https://www.googleapis.com/calendar/v3";

async function calendarFetch<T>(
  token: string,
  path: string,
  init?: RequestInit
): Promise<T> {
  const res = await fetch(`${BASE}${path}`, {
    ...init,
    headers: {
      Authorization: `Bearer ${token}`,
      ...(init?.headers as Record<string, string>),
    },
  });
  if (!res.ok) {
    const t = await res.text();
    throw new Error(`Calendar API ${res.status}: ${t.slice(0, 400)}`);
  }
  return res.json() as Promise<T>;
}

/**
 * Query the user's primary calendar for busy time blocks.
 * Uses the Calendar API freebusy endpoint.
 *
 * @param token OAuth token with calendar.readonly or calendar scope
 * @param timeMin ISO 8601 start time
 * @param timeMax ISO 8601 end time
 * @param calendarId Calendar ID; defaults to "primary"
 * @returns BusyBlocks array
 */
export async function listBusySlots(
  token: string,
  timeMin: string,
  timeMax: string,
  calendarId: string = "primary"
): Promise<BusyBlock[]> {
  const body = {
    timeMin,
    timeMax,
    calendars: [calendarId],
  };

  const result = await calendarFetch<{
    calendars?: {
      [key: string]: {
        busy?: Array<{ start: string; end: string }>;
        errors?: Array<{ reason: string; message: string }>;
      };
    };
  }>(token, "/freeBusy", {
    method: "POST",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify(body),
  });

  const calendarData = result.calendars?.[calendarId];
  if (!calendarData) return [];

  return (calendarData.busy ?? []).map((block) => ({
    startTime: block.start,
    endTime: block.end,
  }));
}

/**
 * Create a calendar event.
 * IMPORTANT: This should only be called after explicit user confirmation.
 *
 * @param token OAuth token with calendar scope
 * @param event Event object to create
 * @returns Created event object with ID
 */
export async function createEvent(
  token: string,
  event: {
    summary: string;
    description?: string;
    start: { dateTime: string; timeZone?: string };
    end: { dateTime: string; timeZone?: string };
    attendees?: Array<{ email: string; displayName?: string; optional?: boolean }>;
    guestCanModify?: boolean;
    guestCanInviteOthers?: boolean;
  },
  calendarId: string = "primary"
): Promise<{ id: string; [key: string]: unknown }> {
  return calendarFetch<{ id: string; [key: string]: unknown }>(
    token,
    `/calendars/${encodeURIComponent(calendarId)}/events`,
    {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify(event),
    }
  );
}

/**
 * Get the user's timezone from their primary calendar settings.
 *
 * @param token OAuth token with calendar scope
 * @returns Timezone string (e.g. "America/New_York")
 */
export async function getCalendarTimeZone(
  token: string,
  calendarId: string = "primary"
): Promise<string> {
  const result = await calendarFetch<{ timeZone?: string }>(
    token,
    `/calendars/${encodeURIComponent(calendarId)}`
  );
  return result.timeZone ?? "UTC";
}
