import { addDays, dayStartUtc, localDate, normalizeEvent, writableRole } from "./events.ts";
import type { CalendarEvent, EventContext } from "./events.ts";
import { GoogleCalendarError } from "./google.ts";
import type { GoogleCalendarClient, GooglePage } from "./google.ts";
import type { AccountClaim, CalendarClaim, CalendarRosterEntry, CalendarStore } from "./store.ts";

const MAX_PAGES_PER_TICK = 4;
const MAX_INSTANCE_PAGES = 20;
const WINDOW_DAYS_AHEAD = 91;
const MAX_INGEST_EVENTS = 5000;

function backfillDays(value: number | undefined): number {
  return typeof value === "number" && [0, 30, 90, 365].includes(value) ? value : 30;
}

function calendarBoundary(date: string, context: EventContext, upper: boolean): string {
  const memberMidnight = dayStartUtc(date, context.memberZone);
  const calendarMidnight = dayStartUtc(date, context.calendarZone ?? context.memberZone);
  // Timed slots use the member's day and all-day events use the calendar's dates.
  return memberMidnight > calendarMidnight === upper ? memberMidnight : calendarMidnight;
}

function readBounds(
  account: AccountClaim,
  calendar: CalendarClaim,
  context: EventContext,
  now: Date,
) {
  const today = localDate(now, account.member_time_zone);
  const from =
    (calendar.page_token && calendar.window_from) ||
    addDays(today, -backfillDays(account.settings.backfill_days));
  const to = (calendar.page_token && calendar.window_to) || addDays(today, WINDOW_DAYS_AHEAD);
  return {
    from,
    to,
    timeMin: calendar.full_sync_time_min ?? calendarBoundary(from, context, false),
    timeMax: calendarBoundary(to, context, true),
    instantFrom: dayStartUtc(from, context.memberZone),
    instantTo: dayStartUtc(to, context.memberZone),
  };
}

function restrictImport(
  event: CalendarEvent,
  bounds: ReturnType<typeof readBounds>,
): CalendarEvent {
  const snapshot = event.snapshot;
  if (!event.importable || !snapshot) return event;
  const from = snapshot.all_day ? bounds.from : bounds.instantFrom;
  const to = snapshot.all_day ? bounds.to : bounds.instantTo;
  const overlaps = snapshot.start < to && (snapshot.start >= from || snapshot.end > from);
  return { ...event, importable: overlaps && !event.payload.orbit_plan_id };
}

export async function collectGooglePages<T>(
  read: (token?: string) => Promise<GooglePage<T>>,
  maxPages: number,
): Promise<T[]> {
  const items: T[] = [];
  let token: string | undefined;
  const seen = new Set<string>();
  for (let i = 0; i < maxPages; i++) {
    const page = await read(token);
    items.push(...page.items);
    token = page.nextPageToken;
    if (!token) return items;
    if (seen.has(token)) break;
    seen.add(token);
  }
  throw new GoogleCalendarError(0, "provider_page_limit");
}

export async function readRoster(google: GoogleCalendarClient): Promise<CalendarRosterEntry[]> {
  const calendars = await collectGooglePages(google.calendars, MAX_INSTANCE_PAGES);
  return calendars.map((calendar) => {
    if (
      !calendar ||
      typeof calendar.id !== "string" ||
      !calendar.id ||
      typeof calendar.accessRole !== "string"
    ) {
      throw new GoogleCalendarError(0, "invalid_provider_response");
    }
    const role =
      calendar.accessRole === "freeBusyReader" ? "free_busy_reader" : calendar.accessRole;
    if (!["owner", "writer", "reader", "free_busy_reader"].includes(role)) {
      throw new GoogleCalendarError(0, "invalid_provider_response");
    }
    const color = Number(calendar.colorId);
    return {
      provider_calendar_id: calendar.id,
      summary: calendar.summaryOverride || calendar.summary || "Google Calendar",
      color_index: Number.isInteger(color) && color > 0 ? (color - 1) % 5 : 0,
      time_zone: calendar.timeZone ?? null,
      access_role: role,
      is_primary: calendar.primary === true,
      is_reference:
        calendar.id.endsWith("#holiday@group.v.calendar.google.com") ||
        calendar.id.endsWith("#contacts@group.v.calendar.google.com"),
    };
  });
}

export function eventContext(
  account: AccountClaim,
  calendar: Pick<CalendarClaim, "time_zone" | "access_role">,
  canWrite: boolean,
): EventContext {
  return {
    calendarZone: calendar.time_zone,
    memberZone: account.member_time_zone,
    writableCalendar: canWrite && writableRole(calendar.access_role),
    importDeclined: account.settings.import_declined === true,
  };
}

export async function pullCalendar(
  store: CalendarStore,
  google: GoogleCalendarClient,
  account: AccountClaim,
  calendar: CalendarClaim,
  canWrite: boolean,
  now: Date,
  hasTime: () => boolean,
): Promise<void> {
  const context = eventContext(account, calendar, canWrite);
  let pageToken = calendar.page_token ?? undefined;
  let syncToken = calendar.sync_token ?? undefined;
  let bounds = readBounds(account, calendar, context, now);
  const seen = new Set<string>(pageToken ? [pageToken] : []);

  for (let pageNumber = 0; pageNumber < MAX_PAGES_PER_TICK && hasTime(); pageNumber++) {
    const read = () =>
      google.changes(calendar.provider_calendar_id, {
        pageToken,
        syncToken,
        timeMin: syncToken ? undefined : bounds.timeMin,
      });
    let page;
    try {
      page = await read();
    } catch (error) {
      if (!(error instanceof GoogleCalendarError) || error.status !== 410 || !syncToken)
        throw error;
      await store.resetCursor(calendar.id);
      pageToken = undefined;
      syncToken = undefined;
      seen.clear();
      bounds = readBounds(
        account,
        { ...calendar, page_token: null, full_sync_time_min: null },
        context,
        now,
      );
      page = await read();
    }

    if (
      Boolean(page.nextPageToken) === Boolean(page.nextSyncToken) ||
      (page.nextPageToken && seen.has(page.nextPageToken))
    ) {
      throw new GoogleCalendarError(0, "invalid_provider_response");
    }
    const events = new Map<string, CalendarEvent>();
    let warningCount = 0;
    for (const raw of page.items) {
      const normalized = normalizeEvent(raw, context);
      warningCount += normalized.warnings;
      const event = normalized.event;
      if (!event) continue;
      if (
        event.kind === "master" &&
        event.status !== "cancelled" &&
        event.payload.event_type === "default"
      ) {
        const occurrences = await collectGooglePages(
          (token) =>
            google.instances(
              calendar.provider_calendar_id,
              event.provider_event_id,
              bounds.timeMin,
              bounds.timeMax,
              token,
            ),
          MAX_INSTANCE_PAGES,
        );
        for (const occurrence of occurrences) {
          const instance = normalizeEvent(occurrence, context, true);
          warningCount += instance.warnings;
          if (instance.event) {
            events.set(instance.event.provider_event_id, restrictImport(instance.event, bounds));
          }
        }
      }
      events.set(event.provider_event_id, restrictImport(event, bounds));
    }

    // An incremental list cannot return an unchanged event just because its date entered
    // the window. Read Google's expanded events for the newly reached dates on the terminal page.
    if (
      syncToken &&
      page.nextSyncToken &&
      (!calendar.window_to || calendar.window_to < bounds.to)
    ) {
      const start =
        calendar.window_to && calendar.window_to > bounds.from ? calendar.window_to : bounds.from;
      const timeMin = calendarBoundary(start, context, false);
      const horizon = await collectGooglePages(
        (token) => google.range(calendar.provider_calendar_id, timeMin, bounds.timeMax, token),
        MAX_INSTANCE_PAGES,
      );
      for (const raw of horizon) {
        const { event, warnings } = normalizeEvent(raw, context, true);
        warningCount += warnings;
        if (event && !events.has(event.provider_event_id)) {
          events.set(event.provider_event_id, restrictImport(event, bounds));
        }
      }
    }

    if (events.size > MAX_INGEST_EVENTS) throw new GoogleCalendarError(0, "provider_page_limit");

    await store.ingest({
      calendarId: calendar.id,
      events: [...events.values()],
      warningCount,
      pageToken: page.nextPageToken ?? null,
      syncToken: page.nextSyncToken ?? null,
      timeMin: syncToken ? null : bounds.timeMin,
      from: bounds.from,
      to: bounds.to,
    });
    if (!page.nextPageToken) return;
    pageToken = page.nextPageToken;
    seen.add(pageToken);
  }
}
