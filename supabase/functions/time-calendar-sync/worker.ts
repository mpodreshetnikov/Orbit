import { decryptCalendarRefreshToken } from "../../calendar-credentials.ts";
import type { CalendarKeyring } from "../../calendar-credentials.ts";
import { GoogleCalendarError, googleCalendarClient } from "./google.ts";
import { isTransient, pushOutbox, retryIn } from "./outbox.ts";
import { pullCalendar, pullCalendarRange, readRoster } from "./pull.ts";
import type { AccountClaim, AccountStatus, CalendarStore } from "./store.ts";
import { maintainCalendarWatch } from "./watch.ts";

const SCOPE = "https://www.googleapis.com/auth/";
const ROSTER_INTERVAL = 86_400_000;
const WORKER_BUDGET = 35_000;
const MAX_RANGE_PAGES_PER_TICK = 4;

const WRITE_SCOPES = ["calendar", "calendar.events", "calendar.events.owned"].map(
  (scope) => SCOPE + scope,
);
const READ_SCOPES = [
  ...WRITE_SCOPES,
  ...["calendar.readonly", "calendar.events.readonly", "calendar.events.owned.readonly"].map(
    (scope) => SCOPE + scope,
  ),
];

export interface CalendarWorkerOptions {
  clientId: string;
  clientSecret: string;
  keys: CalendarKeyring;
  publicUrl?: string;
  watchSecret?: string;
  fetcher?: typeof fetch;
  now?: () => number;
  random?: () => number;
  wait?: (ms: number) => Promise<void>;
}

function statusFor(error: GoogleCalendarError, attempts: number): AccountStatus {
  if (
    error.code === "needs_reauth" ||
    error.code === "blocked_by_admin" ||
    error.code === "insufficient_scope"
  ) {
    return error.code;
  }
  return attempts >= 5 ? "delayed" : "error";
}

export async function runCalendarWorker(store: CalendarStore, options: CalendarWorkerOptions) {
  const now = options.now ?? Date.now;
  const random = options.random ?? Math.random;
  const wait = options.wait ?? ((ms) => new Promise<void>((resolve) => setTimeout(resolve, ms)));
  const deadline = now() + WORKER_BUDGET;
  const hasTime = () => now() < deadline;

  async function sync(account: AccountClaim): Promise<AccountStatus> {
    let status: AccountStatus = "active";
    let errorCode: string | undefined;
    let retryAt: string | undefined;
    try {
      let refreshToken: string;
      try {
        refreshToken = await decryptCalendarRefreshToken(
          account.credentials,
          options.keys,
          account.provider_account_id,
        );
      } catch {
        throw new GoogleCalendarError(0, "credential_unavailable");
      }
      const google = googleCalendarClient({ ...options, refreshToken, now });
      const access = await google.token();
      const grants = access.scopes ?? account.granted_scopes;
      if (!READ_SCOPES.some((scope) => grants.includes(scope))) {
        throw new GoogleCalendarError(403, "insufficient_scope");
      }
      const canWrite =
        account.access_mode === "read_write" &&
        WRITE_SCOPES.some((scope) => grants.includes(scope));

      const calendarListRead = [
        SCOPE + "calendar",
        SCOPE + "calendar.readonly",
        SCOPE + "calendar.calendarlist",
        SCOPE + "calendar.calendarlist.readonly",
      ].some((scope) => grants.includes(scope));
      const lastRoster = account.last_calendar_list_at
        ? Date.parse(account.last_calendar_list_at)
        : 0;
      let calendars = account.calendars;
      if (calendarListRead && hasTime() && now() - lastRoster >= ROSTER_INTERVAL) {
        calendars = await store.updateCalendars(account.account_id, await readRoster(google));
      }

      // Keep reading other calendars if this account loses access to one calendar.
      const unavailable = new Set<string>();
      const pull = async (calendarId: string, run: () => Promise<void>) => {
        try {
          await run();
        } catch (error) {
          if (
            !(error instanceof GoogleCalendarError) ||
            !["not_found", "insufficient_scope"].includes(error.code)
          )
            throw error;
          unavailable.add(calendarId);
          await store.calendarError(calendarId, error.code);
        }
      };
      for (const calendar of calendars) {
        if (!hasTime()) break;
        await pull(calendar.id, () =>
          pullCalendar(store, google, account, calendar, canWrite, new Date(now()), hasTime),
        );
      }

      if (canWrite && hasTime()) {
        await pushOutbox(store, google, account, {
          publicUrl: options.publicUrl,
          now,
          random,
          wait,
          hasTime,
        });
      }
      if (hasTime() && calendars.some((calendar) => !unavailable.has(calendar.id))) {
        const byId = new Map(calendars.map((calendar) => [calendar.id, calendar]));
        const ranges = await store.ranges(account.account_id);
        let pages = 0;
        for (const range of ranges) {
          if (!hasTime() || pages >= MAX_RANGE_PAGES_PER_TICK) break;
          const calendar = byId.get(range.calendar_id);
          if (!calendar || unavailable.has(calendar.id)) continue;
          pages++;
          await pull(calendar.id, () =>
            pullCalendarRange(store, google, account, calendar, range, canWrite),
          );
        }
      }
      if (options.publicUrl && options.watchSecret && hasTime()) {
        await maintainCalendarWatch({
          store,
          google,
          accountId: account.account_id,
          calendars: calendars.filter((calendar) => !unavailable.has(calendar.id)),
          watchRoster: calendarListRead,
          publicUrl: options.publicUrl,
          secret: options.watchSecret,
          now,
          hasTime,
        });
      }
      if (account.access_mode === "read_write" && !canWrite) {
        throw new GoogleCalendarError(403, "insufficient_scope");
      }
    } catch (error) {
      const failure =
        error instanceof GoogleCalendarError ? error : new GoogleCalendarError(0, "storage_error");
      const attempts = account.consecutive_failures + 1;
      status = statusFor(failure, attempts);
      errorCode = failure.code;
      if (isTransient(failure) || status === "error" || status === "delayed") {
        retryAt = new Date(now() + retryIn(failure, attempts, random)).toISOString();
      }
    }
    await store.finish(account.account_id, status, errorCode, retryAt);
    return status;
  }

  return Promise.all((await store.claim()).map(sync));
}
