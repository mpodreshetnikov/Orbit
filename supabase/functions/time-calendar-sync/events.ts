import type { GoogleDate, GoogleEvent } from "./google.ts";

const DAY_MS = 86_400_000;
const DATE = /^\d{4}-\d{2}-\d{2}$/;
const MOMENT =
  /^(\d{4}-\d{2}-\d{2})T(?:[01]\d|2[0-3]):[0-5]\d:[0-5]\d(?:\.\d+)?(Z|[+-]\d\d:\d\d)?$/i;
const UUID = /^[\da-f]{8}-(?:[\da-f]{4}-){3}[\da-f]{12}$/i;

export interface CalendarSnapshot {
  title: string;
  start: string;
  end: string;
  all_day: boolean;
  time_zone: string;
  notes: string;
  location: string;
}

export interface CalendarEvent {
  provider_event_id: string;
  recurring_event_id: string | null;
  original_start: string | null;
  ical_uid: string | null;
  etag: string | null;
  remote_updated_at: string | null;
  status: "confirmed" | "tentative" | "cancelled";
  kind: "single" | "master" | "instance" | "exception";
  snapshot?: CalendarSnapshot;
  payload: {
    description_has_markup: boolean;
    recurrence: string[];
    event_type: string;
    transparency: string;
    visibility: string;
    html_link: string | null;
    conference_url: string | null;
    has_guests: boolean;
    guest_count: number;
    self_response: string | null;
    organizer_is_self: boolean;
    guests_can_modify: boolean;
    orbit_plan_id: string | null;
  };
  can_write: boolean;
  importable: boolean;
}

export interface EventContext {
  calendarZone?: string | null;
  memberZone: string;
  writableCalendar: boolean;
  importDeclined: boolean;
}

function zoneIsValid(value: string | null | undefined): value is string {
  if (!value) return false;
  try {
    new Intl.DateTimeFormat("en", { timeZone: value });
    return !/^[+-]/.test(value);
  } catch {
    return false;
  }
}

function validDate(value: string | undefined): value is string {
  if (typeof value !== "string" || !DATE.test(value)) return false;
  const time = Date.parse(`${value}T00:00:00Z`);
  return Number.isFinite(time) && new Date(time).toISOString().slice(0, 10) === value;
}

function dateParts(instant: Date, zone: string): string {
  const parts = Object.fromEntries(
    new Intl.DateTimeFormat("en-CA", {
      timeZone: zone,
      hourCycle: "h23",
      year: "numeric",
      month: "2-digit",
      day: "2-digit",
      hour: "2-digit",
      minute: "2-digit",
      second: "2-digit",
    })
      .formatToParts(instant)
      .map(({ type, value }) => [type, value]),
  );
  return `${parts.year.padStart(4, "0")}-${parts.month}-${parts.day}T${parts.hour}:${parts.minute}:${parts.second}`;
}

export function localDate(instant: Date, zone: string): string {
  return dateParts(instant, zoneIsValid(zone) ? zone : "UTC").slice(0, 10);
}

export function addDays(date: string, days: number): string {
  return new Date(Date.parse(`${date}T00:00:00Z`) + days * DAY_MS).toISOString().slice(0, 10);
}

function asUtcSecond(instant: number): string {
  return new Date(Math.floor(instant / 1000) * 1000).toISOString().replace(".000Z", "Z");
}

function localTimeUtc(value: string, zone: string): string | null {
  const wall = value.slice(0, 19);
  const naive = Date.parse(`${wall}Z`);
  // Sample both sides of a transition. A fall-back fold selects its first occurrence.
  for (const reference of [naive - DAY_MS, naive + DAY_MS]) {
    const offset = Date.parse(`${dateParts(new Date(reference), zone)}Z`) - reference;
    const instant = naive - offset;
    if (dateParts(new Date(instant), zone) === wall) return asUtcSecond(instant);
  }
  return null;
}

export function dayStartUtc(date: string, zone: string): string {
  const validatedZone = zoneIsValid(zone) ? zone : "UTC";
  for (const hour of ["00", "01", "02", "03"]) {
    const instant = localTimeUtc(`${date}T${hour}:00:00`, validatedZone);
    if (instant) return instant;
  }
  // An entire civil day can be skipped during a time zone reform.
  return localTimeUtc(`${addDays(date, 1)}T00:00:00`, validatedZone) ?? `${date}T00:00:00Z`;
}

function eventMoment(value: GoogleDate | undefined, defaultZone: string): string | null {
  if (typeof value?.dateTime !== "string") return null;
  const match = MOMENT.exec(value.dateTime);
  if (!match || !validDate(match[1])) return null;
  if (!match[2])
    return localTimeUtc(value.dateTime, zoneIsValid(value.timeZone) ? value.timeZone : defaultZone);
  const instant = Date.parse(value.dateTime);
  return Number.isFinite(instant) ? asUtcSecond(instant) : null;
}

function noteEntities(value: string): string {
  const named: Record<string, string> = {
    amp: "&",
    lt: "<",
    gt: ">",
    quot: '"',
    apos: "'",
    nbsp: " ",
  };
  return value.replace(/&(#x[\da-f]+|#\d+|[a-z]+);/gi, (whole, entity: string) => {
    if (!entity.startsWith("#")) {
      const key = entity.toLowerCase();
      return Object.hasOwn(named, key) ? named[key] : whole;
    }
    const hex = entity[1].toLowerCase() === "x";
    const value = Number.parseInt(entity.slice(hex ? 2 : 1), hex ? 16 : 10);
    return value > 0 && value <= 0x10ffff && !(value >= 0xd800 && value <= 0xdfff)
      ? String.fromCodePoint(value)
      : whole;
  });
}

function htmlTagEnd(value: string, start: number): number {
  let quote = "";
  for (let index = start + 1; index < value.length; index++) {
    const character = value[index];
    if (quote) {
      if (character === quote) quote = "";
    } else if (character === '"' || character === "'") {
      quote = character;
    } else if (character === "<") {
      return -1;
    } else if (character === ">") {
      return index;
    }
  }
  return -1;
}

function parseHtmlTag(
  value: string,
  start: number,
): {
  end: number;
  name: string;
  closing: boolean;
  selfClosing: boolean;
  href: string | null;
} | null {
  if (value[start] !== "<") return null;
  if (value.startsWith("<!--", start)) {
    const end = value.indexOf("-->", start + 4);
    return end < 0
      ? null
      : {
          end: end + 2,
          name: "!comment",
          closing: false,
          selfClosing: true,
          href: null,
        };
  }

  let index = start + 1;
  let closing = false;
  if (value[index] === "/") {
    closing = true;
    index++;
  }
  const nameStart = index;
  if (!/[a-z]/i.test(value[index] ?? "")) return null;
  while (/[a-z\d:-]/i.test(value[index] ?? "")) index++;
  const name = value.slice(nameStart, index).toLowerCase();
  const end = htmlTagEnd(value, start);
  if (end < 0) return null;

  let href: string | null = null;
  let selfClosing = false;
  if (!closing) {
    while (index < end) {
      while (index < end && /[\s/]/.test(value[index])) {
        if (value[index] === "/") selfClosing = true;
        index++;
      }
      const attributeStart = index;
      while (index < end && !/[\s=/>]/.test(value[index])) index++;
      if (index === attributeStart) {
        index++;
        continue;
      }
      const attribute = value.slice(attributeStart, index).toLowerCase();
      while (index < end && /\s/.test(value[index])) index++;
      let attributeValue = "";
      if (value[index] === "=") {
        index++;
        while (index < end && /\s/.test(value[index])) index++;
        const quote = value[index] === '"' || value[index] === "'" ? value[index++] : "";
        const valueStart = index;
        if (quote) {
          while (index < end && value[index] !== quote) index++;
          attributeValue = value.slice(valueStart, index);
          if (value[index] === quote) index++;
        } else {
          while (index < end && !/[\s>]/.test(value[index])) index++;
          attributeValue = value.slice(valueStart, index);
        }
      }
      if (attribute === "href") href = attributeValue;
    }
  }
  return { end, name, closing, selfClosing, href };
}

function googleNotes(value: string): { text: string; markup: boolean } {
  let text = "";
  let markup = false;
  const links: Array<string | null> = [];
  for (let index = 0; index < value.length; ) {
    const tag = value[index] === "<" ? parseHtmlTag(value, index) : null;
    if (!tag) {
      const nextTag = value.indexOf("<", index + 1);
      const end = nextTag < 0 ? value.length : nextTag;
      text += noteEntities(value.slice(index, end));
      index = end;
      continue;
    }
    markup = tag.name !== "!comment" || markup;
    index = tag.end + 1;
    if (tag.name === "!comment") continue;

    if (!tag.closing && (tag.name === "script" || tag.name === "style")) {
      // Match on the original input. Unicode case conversion can change offsets.
      const endTag = tag.name === "script" ? /<\/script\s*>/gi : /<\/style\s*>/gi;
      endTag.lastIndex = index;
      if (!endTag.test(value)) break;
      index = endTag.lastIndex;
      continue;
    }

    if (tag.name === "a") {
      if (tag.closing) {
        const href = links.pop();
        if (href) {
          const safe = safeWebUrl(noteEntities(href));
          if (safe) text += ` (${encodeURI(safe)})`;
        }
      } else {
        links.push(tag.href);
        if (tag.selfClosing) links.pop();
      }
    }
    if (!tag.closing && tag.name === "br") text += "\n";
    if (tag.closing && (tag.name === "p" || tag.name === "div" || tag.name === "li")) text += "\n";
  }
  return { text: text.trim(), markup };
}

function safeWebUrl(value: unknown): string | null {
  if (typeof value !== "string") return null;
  try {
    const parsed = new URL(value);
    return parsed.protocol === "https:" || parsed.protocol === "http:" ? parsed.href : null;
  } catch {
    return null;
  }
}

function optionalText(value: unknown): string | null {
  return typeof value === "string" && value ? value : null;
}

export function normalizeEvent(
  raw: GoogleEvent,
  context: EventContext,
  expanded = false,
): { event: CalendarEvent | null; warnings: number } {
  if (
    !raw ||
    typeof raw.id !== "string" ||
    !raw.id ||
    (raw.status && !["confirmed", "tentative", "cancelled"].includes(raw.status))
  ) {
    return { event: null, warnings: 1 };
  }

  const zone =
    [raw.start?.timeZone, context.calendarZone, context.memberZone].find(zoneIsValid) ?? "UTC";
  const warnings = raw.start?.timeZone && !zoneIsValid(raw.start.timeZone) ? 1 : 0;
  const allDay = validDate(raw.start?.date) && validDate(raw.end?.date);
  const start = allDay ? raw.start!.date! : eventMoment(raw.start, zone);
  const end = allDay ? raw.end!.date! : eventMoment(raw.end, zone);
  const duration = start && end ? Date.parse(end) - Date.parse(start) : -1;
  const cancelled = raw.status === "cancelled";
  if (!cancelled && (!start || !end || duration < 0 || (allDay && duration === 0))) {
    return { event: null, warnings: warnings + 1 };
  }

  const recurring = optionalText(raw.recurringEventId);
  const recurrence = Array.isArray(raw.recurrence)
    ? raw.recurrence.filter((line) => typeof line === "string")
    : [];
  const originalStart = validDate(raw.originalStartTime?.date)
    ? raw.originalStartTime.date
    : eventMoment(raw.originalStartTime, zone);
  const kind = recurring
    ? expanded
      ? "instance"
      : "exception"
    : recurrence.length
      ? "master"
      : "single";
  const guests = Array.isArray(raw.attendees) ? raw.attendees : [];
  const guestCount = guests.filter((guest) => guest && !guest.self).length;
  const hasGuests = guestCount > 0 || raw.attendeesOmitted === true;
  const selfResponse = optionalText(guests.find((guest) => guest?.self)?.responseStatus);
  const organizer = raw.organizer?.self === true;
  const guestsCanModify = raw.guestsCanModify === true;
  const eventType = optionalText(raw.eventType) ?? "default";
  const notes = googleNotes(optionalText(raw.description) ?? "");
  const mark = optionalText(raw.extendedProperties?.private?.orbitPlanId);
  const conference = Array.isArray(raw.conferenceData?.entryPoints)
    ? raw.conferenceData.entryPoints.find((entry) => entry?.entryPointType === "video")?.uri
    : undefined;
  const supportedDuration = allDay ? duration <= 366 * DAY_MS : duration > 0 && duration <= DAY_MS;
  const canWrite =
    context.writableCalendar &&
    !cancelled &&
    supportedDuration &&
    (!hasGuests || organizer || guestsCanModify) &&
    eventType === "default";

  return {
    warnings,
    event: {
      provider_event_id: raw.id,
      recurring_event_id: recurring,
      original_start: originalStart,
      ical_uid: optionalText(raw.iCalUID),
      etag: optionalText(raw.etag),
      remote_updated_at: eventMoment({ dateTime: raw.updated }, "UTC"),
      status: cancelled ? "cancelled" : raw.status === "tentative" ? "tentative" : "confirmed",
      kind,
      ...(start && end
        ? {
            snapshot: {
              title: optionalText(raw.summary) ?? "",
              start,
              end,
              all_day: allDay,
              time_zone: allDay ? "UTC" : zone,
              notes: notes.text,
              location: optionalText(raw.location)?.trim() ?? "",
            },
          }
        : {}),
      payload: {
        description_has_markup: notes.markup,
        recurrence,
        event_type: eventType,
        transparency: raw.transparency === "transparent" ? "transparent" : "opaque",
        visibility: optionalText(raw.visibility) ?? "default",
        html_link: safeWebUrl(raw.htmlLink),
        conference_url: safeWebUrl(raw.hangoutLink) ?? safeWebUrl(conference),
        has_guests: hasGuests,
        guest_count: guestCount,
        self_response: selfResponse,
        organizer_is_self: organizer,
        guests_can_modify: guestsCanModify,
        orbit_plan_id: mark && UUID.test(mark) ? mark.toLowerCase() : null,
      },
      can_write: canWrite,
      importable:
        !cancelled &&
        kind !== "master" &&
        eventType === "default" &&
        (!allDay || supportedDuration) &&
        (context.importDeclined || selfResponse !== "declined"),
    },
  };
}

export function writableRole(role: string): boolean {
  return role === "owner" || role === "writer";
}
