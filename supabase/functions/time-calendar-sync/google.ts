const API = "https://www.googleapis.com/calendar/v3/";
const OAUTH = "https://oauth2.googleapis.com/token";
const PAGE_SIZE = 250;

export interface GoogleDate {
  date?: string;
  dateTime?: string;
  timeZone?: string;
}

export interface GoogleEvent {
  id: string;
  recurringEventId?: string;
  originalStartTime?: GoogleDate;
  iCalUID?: string;
  etag?: string;
  updated?: string;
  status?: string;
  summary?: string;
  start?: GoogleDate;
  end?: GoogleDate;
  location?: string;
  description?: string;
  recurrence?: string[];
  eventType?: string;
  transparency?: string;
  visibility?: string;
  htmlLink?: string;
  hangoutLink?: string;
  conferenceData?: { entryPoints?: { entryPointType?: string; uri?: string }[] };
  attendees?: { self?: boolean; responseStatus?: string }[];
  attendeesOmitted?: boolean;
  organizer?: { self?: boolean };
  guestsCanModify?: boolean;
  extendedProperties?: { private?: Record<string, string> };
}

interface GoogleCalendar {
  id: string;
  summary?: string;
  summaryOverride?: string;
  timeZone?: string;
  colorId?: string;
  accessRole: string;
  primary?: boolean;
}

export interface GooglePage<T> {
  items: T[];
  nextPageToken?: string;
  nextSyncToken?: string;
}

export interface GoogleChangeQuery {
  syncToken?: string;
  timeMin?: string;
  pageToken?: string;
}

export interface GoogleEventWrite {
  id?: string;
  summary?: string;
  description?: string | null;
  location?: string | null;
  start?: GoogleDate;
  end?: GoogleDate;
  source?: { title: string; url: string };
  extendedProperties?: { private: Record<string, string> };
}

export interface GoogleWatch {
  resourceId: string;
  expiration: number;
}

export class GoogleCalendarError extends Error {
  constructor(
    readonly status: number,
    readonly code: string,
    readonly retryAfterMs = 0,
  ) {
    super(code);
    this.name = "GoogleCalendarError";
  }
}

function errorCode(status: number, body: unknown): string {
  const error = (body as { error?: string | { errors?: { reason?: string }[] } } | null)?.error;
  const reasons =
    typeof error === "string" ? [error] : (error?.errors?.map((row) => row.reason) ?? []);
  if (reasons.includes("admin_policy_enforced")) return "blocked_by_admin";
  if (status === 401 || reasons.includes("invalid_grant")) return "needs_reauth";
  if (
    status === 429 ||
    reasons.some((reason) =>
      ["rateLimitExceeded", "userRateLimitExceeded", "quotaExceeded", "usageLimits"].includes(
        reason ?? "",
      ),
    )
  ) {
    return "rate_limited";
  }
  if (status === 403) return "insufficient_scope";
  if (status === 404 || status === 410) return "not_found";
  if (status === 412) return "precondition_failed";
  if (status === 409) return "already_exists";
  if (status >= 500) return "provider_unavailable";
  return "provider_rejected";
}

function retryDelay(value: string | null, now: number): number {
  if (!value) return 0;
  if (/^\d+$/.test(value)) return Math.min(Number(value), 86_400) * 1_000;
  const after = Date.parse(value) - now;
  return Number.isFinite(after) ? Math.min(Math.max(0, after), 86_400_000) : 0;
}

async function json(response: Response): Promise<unknown> {
  try {
    return await response.json();
  } catch {
    return null;
  }
}

async function request(
  fetcher: typeof fetch,
  url: string,
  init: RequestInit,
  now: () => number,
): Promise<Response> {
  let response: Response;
  try {
    response = await fetcher(url, {
      ...init,
      redirect: "error",
      signal: AbortSignal.timeout(10_000),
    });
  } catch {
    throw new GoogleCalendarError(0, "network_error");
  }
  if (!response.ok) {
    throw new GoogleCalendarError(
      response.status,
      errorCode(response.status, await json(response)),
      retryDelay(response.headers.get("Retry-After"), now()),
    );
  }
  return response;
}

function readPage<T>(value: unknown, kind: string): GooglePage<T> {
  const page = value as (Partial<GooglePage<T>> & { kind?: string }) | null;
  if (
    !page ||
    typeof page !== "object" ||
    (page.items === undefined && page.kind !== kind) ||
    (page.items !== undefined && !Array.isArray(page.items)) ||
    (page.nextPageToken !== undefined &&
      (typeof page.nextPageToken !== "string" || !page.nextPageToken)) ||
    (page.nextSyncToken !== undefined &&
      (typeof page.nextSyncToken !== "string" || !page.nextSyncToken))
  ) {
    throw new GoogleCalendarError(0, "invalid_provider_response");
  }
  return {
    items: page.items ?? [],
    nextPageToken: page.nextPageToken,
    nextSyncToken: page.nextSyncToken,
  };
}

function readEvent(value: unknown): GoogleEvent {
  const event = value as GoogleEvent | null;
  if (!event || typeof event.id !== "string" || !event.id) {
    throw new GoogleCalendarError(0, "invalid_provider_response");
  }
  return event;
}

function eventPath(calendar: string, event?: string): string {
  return `calendars/${encodeURIComponent(calendar)}/events${event ? `/${encodeURIComponent(event)}` : ""}`;
}

export interface GoogleAccessToken {
  accessToken: string;
  expiresAt: number;
  scopes?: string[];
}

export function googleCalendarClient(options: {
  clientId: string;
  clientSecret: string;
  refreshToken: string;
  fetcher?: typeof fetch;
  now?: () => number;
}) {
  const fetcher = options.fetcher ?? fetch;
  const now = options.now ?? Date.now;
  let access: GoogleAccessToken | undefined;

  async function token(): Promise<GoogleAccessToken> {
    if (access && access.expiresAt > now() + 30_000) return access;
    const body = new URLSearchParams({
      client_id: options.clientId,
      client_secret: options.clientSecret,
      refresh_token: options.refreshToken,
      grant_type: "refresh_token",
    });
    const result = (await json(await request(fetcher, OAUTH, { method: "POST", body }, now))) as {
      access_token?: string;
      expires_in?: number;
      scope?: string;
    } | null;
    if (!result?.access_token || typeof result.access_token !== "string") {
      throw new GoogleCalendarError(0, "invalid_provider_response");
    }
    const lifetime =
      typeof result.expires_in === "number" && result.expires_in > 0 ? result.expires_in : 3_600;
    access = {
      accessToken: result.access_token,
      expiresAt: now() + lifetime * 1_000,
      scopes:
        typeof result.scope === "string" ? result.scope.split(/\s+/).filter(Boolean) : undefined,
    };
    return access;
  }

  async function call(
    path: string,
    query: Record<string, string | undefined>,
    init: RequestInit = {},
  ): Promise<Response> {
    const url = new URL(path, API);
    for (const [key, value] of Object.entries(query)) {
      if (value !== undefined) url.searchParams.set(key, value);
    }
    const headers = new Headers(init.headers);
    if (init.body) headers.set("Content-Type", "application/json");
    async function send() {
      headers.set("Authorization", `Bearer ${(await token()).accessToken}`);
      return request(fetcher, url.href, { ...init, headers }, now);
    }
    const initial = await token();
    try {
      return await send();
    } catch (error) {
      if (!(error instanceof GoogleCalendarError) || error.status !== 401) throw error;
      if (access === initial) access = undefined;
      return send();
    }
  }

  async function writeEvent(
    method: "POST" | "PATCH",
    path: string,
    event: GoogleEventWrite,
    sendUpdates: "none" | "all",
    etag?: string,
  ): Promise<GoogleEvent> {
    const response = await call(
      path,
      { sendUpdates },
      {
        method,
        body: JSON.stringify(event),
        headers: etag ? { "If-Match": etag } : undefined,
      },
    );
    return readEvent(await json(response));
  }

  return {
    token,
    async calendars(pageToken?: string): Promise<GooglePage<GoogleCalendar>> {
      return readPage(
        await json(
          await call("users/me/calendarList", {
            pageToken,
            maxResults: String(PAGE_SIZE),
            minAccessRole: "reader",
          }),
        ),
        "calendar#calendarList",
      );
    },
    async calendarAccess(calendar: string): Promise<string> {
      const path = `users/me/calendarList/${encodeURIComponent(calendar)}`;
      const entry = (await json(await call(path, {}))) as Partial<GoogleCalendar> | null;
      if (typeof entry?.accessRole !== "string") {
        throw new GoogleCalendarError(0, "invalid_provider_response");
      }
      return entry.accessRole;
    },
    async watch(
      calendar: string | null,
      id: string,
      token: string,
      address: string,
    ): Promise<GoogleWatch> {
      const path = calendar ? `${eventPath(calendar)}/watch` : "users/me/calendarList/watch";
      const body = JSON.stringify({
        id,
        token,
        address,
        type: "web_hook",
        params: { ttl: "604800" },
      });
      const channel = (await json(await call(path, {}, { method: "POST", body }))) as {
        id?: string;
        resourceId?: string;
        expiration?: string;
      } | null;
      const expiration = Number(channel?.expiration);
      if (
        channel?.id !== id ||
        typeof channel.resourceId !== "string" ||
        !channel.resourceId ||
        !Number.isFinite(expiration) ||
        expiration <= now() ||
        expiration > now() + 30 * 86_400_000
      ) {
        throw new GoogleCalendarError(0, "invalid_provider_response");
      }
      return { resourceId: channel.resourceId, expiration };
    },
    async stopChannel(id: string, resourceId: string): Promise<void> {
      await call("channels/stop", {}, { method: "POST", body: JSON.stringify({ id, resourceId }) });
    },
    async changes(calendar: string, query: GoogleChangeQuery): Promise<GooglePage<GoogleEvent>> {
      return readPage(
        await json(
          await call(eventPath(calendar), {
            maxResults: String(PAGE_SIZE),
            singleEvents: "false",
            syncToken: query.syncToken,
            timeMin: query.syncToken ? undefined : query.timeMin,
            pageToken: query.pageToken,
          }),
        ),
        "calendar#events",
      );
    },
    async range(
      calendar: string,
      timeMin: string,
      timeMax: string,
      pageToken?: string,
      pageSize = PAGE_SIZE,
    ): Promise<GooglePage<GoogleEvent>> {
      const page = readPage<GoogleEvent>(
        await json(
          await call(eventPath(calendar), {
            maxResults: String(pageSize),
            singleEvents: "true",
            timeMin,
            timeMax,
            pageToken,
          }),
        ),
        "calendar#events",
      );
      if (page.items.length > pageSize) {
        throw new GoogleCalendarError(0, "invalid_provider_response");
      }
      return page;
    },
    async instances(
      calendar: string,
      master: string,
      timeMin: string,
      timeMax: string,
      pageToken?: string,
    ): Promise<GooglePage<GoogleEvent>> {
      return readPage(
        await json(
          await call(`${eventPath(calendar, master)}/instances`, {
            maxResults: String(PAGE_SIZE),
            timeMin,
            timeMax,
            showDeleted: "true",
            pageToken,
          }),
        ),
        "calendar#events",
      );
    },
    async get(calendar: string, event: string): Promise<GoogleEvent> {
      return readEvent(await json(await call(eventPath(calendar, event), {})));
    },
    insert(calendar: string, event: GoogleEventWrite, sendUpdates: "none" | "all") {
      return writeEvent("POST", eventPath(calendar), event, sendUpdates);
    },
    patch(
      calendar: string,
      id: string,
      event: GoogleEventWrite,
      sendUpdates: "none" | "all",
      etag: string,
    ) {
      return writeEvent("PATCH", eventPath(calendar, id), event, sendUpdates, etag);
    },
    async remove(calendar: string, id: string, sendUpdates: "none" | "all", etag: string) {
      await call(
        eventPath(calendar, id),
        { sendUpdates },
        { method: "DELETE", headers: { "If-Match": etag } },
      );
    },
  };
}

export type GoogleCalendarClient = ReturnType<typeof googleCalendarClient>;
