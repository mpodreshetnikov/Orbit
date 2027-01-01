import { localDate, normalizeEvent, writableRole } from "./events.ts";
import type { CalendarEvent } from "./events.ts";
import { GoogleCalendarError } from "./google.ts";
import type { GoogleCalendarClient, GoogleEvent, GoogleEventWrite } from "./google.ts";
import { eventContext } from "./pull.ts";
import type { AccountClaim, CalendarStore, OutboxClaim } from "./store.ts";

const MAX_OPERATIONS = 12;
const MAX_EVENT_AGE = 14 * 86_400_000;
const MIN_WRITE_SPACING = 334;

interface OutboxOptions {
  publicUrl?: string;
  now: () => number;
  random: () => number;
  wait: (ms: number) => Promise<void>;
  hasTime: () => boolean;
}

export function googleWrite(
  op: OutboxClaim,
  memberZone: string,
  publicUrl?: string,
): GoogleEventWrite {
  const { payload } = op;
  const body: GoogleEventWrite = {};
  if (typeof payload.title === "string") body.summary = payload.title;
  if (payload.notes === null) body.description = null;
  else if (typeof payload.notes === "string") {
    body.description = payload.notes
      .replaceAll("&", "&amp;")
      .replaceAll("<", "&lt;")
      .replaceAll(">", "&gt;");
  }
  if (payload.location === null) body.location = null;
  else if (typeof payload.location === "string") body.location = payload.location;
  if (payload.start !== undefined || payload.end !== undefined || payload.all_day !== undefined) {
    if (!payload.start || !payload.end || typeof payload.all_day !== "boolean") {
      throw new GoogleCalendarError(400, "invalid_event_time");
    }
    const zone = payload.time_zone || memberZone;
    body.start = payload.all_day
      ? { date: payload.start }
      : { dateTime: payload.start, timeZone: zone };
    body.end = payload.all_day ? { date: payload.end } : { dateTime: payload.end, timeZone: zone };
  }
  if (op.op === "insert") {
    if (
      !op.plan_id ||
      !/^[a-v0-9]{5,1024}$/.test(op.provider_event_id) ||
      !body.start ||
      !body.end
    ) {
      throw new GoogleCalendarError(400, "invalid_event_insert");
    }
    body.id = op.provider_event_id;
    body.extendedProperties = { private: { orbitPlanId: op.plan_id } };
    if (op.series_id) body.extendedProperties.private.orbitSeriesId = op.series_id;
    if (publicUrl && payload.start) {
      const url = new URL("/time", publicUrl);
      const date =
        op.plan_date ??
        (payload.all_day ? payload.start : localDate(new Date(payload.start), memberZone));
      url.search = new URLSearchParams({ section: "planner", plan: op.plan_id, date }).toString();
      body.source = { title: "Orbit", url: url.href };
    }
  }
  return body;
}

function isMissing(error: unknown): boolean {
  return error instanceof GoogleCalendarError && (error.status === 404 || error.status === 410);
}

async function currentEvent(google: GoogleCalendarClient, op: OutboxClaim): Promise<GoogleEvent> {
  try {
    return await google.get(op.provider_calendar_id, op.provider_event_id);
  } catch (error) {
    if (!isMissing(error)) throw error;
    if (!writableRole(await google.calendarAccess(op.provider_calendar_id))) {
      throw new GoogleCalendarError(403, "insufficient_scope");
    }
    return { id: op.provider_event_id, status: "cancelled" };
  }
}

function normalizePushed(raw: GoogleEvent, op: OutboxClaim, account: AccountClaim): CalendarEvent {
  const { event } = normalizeEvent(raw, eventContext(account, op, true));
  if (!event || event.provider_event_id !== op.provider_event_id || event.kind === "master") {
    throw new GoogleCalendarError(0, "invalid_provider_response");
  }
  return event;
}

export function isTransient(error: GoogleCalendarError): boolean {
  return error.status === 0 || error.status >= 500 || error.code === "rate_limited";
}

export function retryIn(
  error: GoogleCalendarError,
  attempts: number,
  random: () => number,
): number {
  const minutes = attempts <= 1 ? 1 : attempts === 2 ? 5 : 15;
  return Math.max(error.retryAfterMs, Math.min(15, minutes * (0.75 + 0.5 * random())) * 60_000);
}

async function push(
  store: CalendarStore,
  google: GoogleCalendarClient,
  account: AccountClaim,
  op: OutboxClaim,
  waitForWrite: () => Promise<void>,
  publicUrl?: string,
): Promise<void> {
  if (!writableRole(op.access_role)) throw new GoogleCalendarError(403, "insufficient_scope");

  if (op.op === "delete") {
    if (!op.remote_etag || op.remote_etag.trim() === "*") {
      throw new GoogleCalendarError(412, "precondition_failed");
    }
    try {
      await waitForWrite();
      await google.remove(
        op.provider_calendar_id,
        op.provider_event_id,
        op.send_updates,
        op.remote_etag,
      );
    } catch (error) {
      if (!isMissing(error)) throw error;
      if (!writableRole(await google.calendarAccess(op.provider_calendar_id))) {
        throw new GoogleCalendarError(403, "insufficient_scope");
      }
    }
    await store.completeOutbox(op.id);
    return;
  }

  if (op.op === "insert") {
    const body = googleWrite(op, account.member_time_zone, publicUrl);
    await waitForWrite();
    let raw: GoogleEvent;
    try {
      raw = await google.insert(op.provider_calendar_id, body, "none");
    } catch (error) {
      if (!(error instanceof GoogleCalendarError) || error.status !== 409) throw error;
      raw = await google.get(op.provider_calendar_id, op.provider_event_id);
    }
    const event = normalizePushed(raw, op, account);
    if (event.payload.orbit_plan_id !== op.plan_id || event.status === "cancelled") {
      throw new GoogleCalendarError(409, "event_identity_conflict");
    }
    await store.completeOutbox(op.id, { event });
    return;
  }

  for (let attempt = 0; attempt < 3; attempt++) {
    const event = normalizePushed(await currentEvent(google, op), op, account);
    const prepared = await store.preparePatch(op, event);
    if (!prepared) return;
    if (!event.can_write || event.status === "cancelled") {
      throw new GoogleCalendarError(403, "insufficient_scope");
    }
    if (!event.etag) throw new GoogleCalendarError(0, "invalid_provider_response");
    const body = googleWrite(prepared, account.member_time_zone, publicUrl);
    if (!Object.keys(body).length) {
      await store.completeOutbox(op.id, { event });
      return;
    }
    try {
      await waitForWrite();
      const raw = await google.patch(
        op.provider_calendar_id,
        op.provider_event_id,
        body,
        op.send_updates,
        event.etag,
      );
      await store.completeOutbox(op.id, { event: normalizePushed(raw, op, account) });
      return;
    } catch (error) {
      if (!(error instanceof GoogleCalendarError) || error.status !== 412) throw error;
    }
  }

  const event = normalizePushed(await currentEvent(google, op), op, account);
  if (await store.preparePatch(op, event)) {
    await store.completeOutbox(op.id, { event, errorCode: "precondition_failed" });
  }
}

export async function pushOutbox(
  store: CalendarStore,
  google: GoogleCalendarClient,
  account: AccountClaim,
  options: OutboxOptions,
): Promise<void> {
  let nextWrite = 0;
  async function waitForWrite() {
    const delay = nextWrite - options.now();
    if (delay > 0) await options.wait(delay);
    if (!options.hasTime()) throw new GoogleCalendarError(0, "worker_time_limit");
    nextWrite = options.now() + MIN_WRITE_SPACING;
  }

  for (let i = 0; i < MAX_OPERATIONS && options.hasTime(); i++) {
    const op = await store.claimOutbox(account.account_id);
    if (!op) return;
    if (options.now() - Date.parse(op.created_at) >= MAX_EVENT_AGE) {
      await store.completeOutbox(op.id, { errorCode: "operation_expired" });
      continue;
    }
    try {
      await push(store, google, account, op, waitForWrite, options.publicUrl);
    } catch (error) {
      if (!(error instanceof GoogleCalendarError)) throw error;
      const retryAt = isTransient(error)
        ? new Date(options.now() + retryIn(error, op.attempts, options.random)).toISOString()
        : undefined;
      await store.completeOutbox(op.id, { errorCode: error.code, retryAt });
      if (
        retryAt ||
        ["needs_reauth", "blocked_by_admin", "insufficient_scope"].includes(error.code)
      )
        throw error;
    }
  }
}
