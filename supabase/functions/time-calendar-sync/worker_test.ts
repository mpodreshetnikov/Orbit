import { assertEquals } from "std/assert/assert-equals";
import {
  calendarKeyring,
  calendarWatchToken,
  encryptCalendarRefreshToken,
} from "../../calendar-credentials.ts";
import type { CalendarEvent } from "./events.ts";
import { calendarStore } from "./store.ts";
import type { AccountClaim, CalendarRangeClaim, OutboxClaim } from "./store.ts";
import { runCalendarWorker } from "./worker.ts";

const FIXED = Date.parse("2026-03-29T11:00:00Z");
const KEYS = calendarKeyring(JSON.stringify({ 1: btoa("x".repeat(32)) }));
const PLAN_ID = "bb309ca6-f28b-4c54-ba81-2ef7295fc51f";
const PROVIDER_EVENT_ID = "orbit1234567890a";
const ACCESS = "https://www.googleapis.com/auth/calendar.events";
const DEFAULT_CALENDAR: AccountClaim["calendars"][number] = {
  id: "cal-1",
  provider_calendar_id: "calendar@example.test",
  time_zone: "Europe/Berlin",
  access_role: "owner",
  sync_token: "old",
  window_from: "2026-02-27",
  window_to: "2026-06-28",
};

function event(extra: Record<string, unknown> = {}) {
  return {
    id: PROVIDER_EVENT_ID,
    etag: '"calendar-etag"',
    summary: "Meeting",
    start: { dateTime: "2026-03-29T01:30:00+01:00", timeZone: "Europe/Berlin" },
    end: { dateTime: "2026-03-29T03:30:00+02:00", timeZone: "Europe/Berlin" },
    extendedProperties: { private: { orbitPlanId: PLAN_ID } },
    ...extra,
  };
}

async function fixture(options: {
  account?: Partial<AccountClaim>;
  rpc?: (name: string, args: Record<string, unknown>) => unknown;
  google: (request: URL, init: RequestInit | undefined) => Response;
  watch?: boolean;
}) {
  const account: AccountClaim = {
    account_id: "account-1",
    provider_account_id: "google-account",
    access_mode: "read_write",
    granted_scopes: [ACCESS],
    settings: {},
    consecutive_failures: 0,
    member_time_zone: "Asia/Krasnoyarsk",
    credentials: await encryptCalendarRefreshToken("refresh-fixture", KEYS, "google-account"),
    calendars: [DEFAULT_CALENDAR],
    ...options.account,
  };
  const writes: [string, Record<string, unknown>][] = [];
  const requests: string[] = [];
  const stub = calendarStore(
    {
      rpc(name, args) {
        writes.push([name, args]);
        return Promise.resolve({
          data:
            name === "time_calendar_worker_claim"
              ? [account]
              : (options.rpc?.(name, args) ?? (name.endsWith("_ranges") ? [] : null)),
          error: null,
        });
      },
    },
    "worker-test",
  );

  const statuses = await runCalendarWorker(stub, {
    clientId: "fake-client",
    clientSecret: "fake-client-secret",
    keys: KEYS,
    now: () => FIXED,
    random: () => 0.5,
    wait: () => Promise.resolve(),
    publicUrl: "https://orbit.test",
    watchSecret: options.watch ? "watch-test-secret" : undefined,
    fetcher: ((input: RequestInfo | URL, init?: RequestInit) => {
      const url = new URL(String(input));
      requests.push(`${init?.method ?? "GET"} ${url.href}`);
      if (url.hostname === "oauth2.googleapis.com") {
        assertEquals((init?.body as URLSearchParams).get("refresh_token"), "refresh-fixture");
        return Promise.resolve(Response.json({ access_token: "access-fixture", expires_in: 3600 }));
      }
      assertEquals(new Headers(init?.headers).get("Authorization"), "Bearer access-fixture");
      return Promise.resolve(options.google(url, init));
    }) as typeof fetch,
  });
  return { writes, requests, statuses };
}

Deno.test(
  "expired incremental cursor resets without sending cancellation on an empty full pass",
  async () => {
    const { writes, requests } = await fixture({
      account: {
        calendars: [
          {
            ...DEFAULT_CALENDAR,
            loaded_ranges: [{ window_from: "2025-11-01", window_to: "2025-11-02" }],
          },
        ],
      },
      google(url) {
        return url.searchParams.has("syncToken")
          ? Response.json({ error: { code: 410 } }, { status: 410 })
          : Response.json({ items: [], nextSyncToken: "full-new" });
      },
    });
    const ingest = writes.find(([name]) => name === "time_calendar_worker_ingest")?.[1];
    assertEquals(writes.filter(([name]) => name === "time_calendar_worker_reset_cursor").length, 1);
    assertEquals(ingest?.p_events, []);
    assertEquals(ingest?.p_next_sync_token, "full-new");
    const incremental = new URL(requests[1].slice(4));
    const full = new URL(requests[2].slice(4));
    assertEquals(incremental.searchParams.get("timeMin"), null);
    assertEquals(full.searchParams.get("timeMin"), "2026-02-26T17:00:00Z");
    assertEquals(full.searchParams.get("singleEvents"), "false");
  },
);

Deno.test(
  "pagination expands recurring occurrences and keeps cancellation until final sync token",
  async () => {
    const { writes } = await fixture({
      google(url) {
        if (url.pathname.endsWith("/instances")) {
          return Response.json({
            items: [
              event({
                recurringEventId: "recurring-1",
                originalStartTime: { dateTime: "2026-03-29T01:00:00+01:00" },
                attendees: [{ email: "private@example.test", self: true }],
                description: '<p>Agenda <a href="https://orbit.test/a">here</a></p>',
              }),
            ],
          });
        }
        if (url.searchParams.get("pageToken") === "next") {
          return Response.json({
            items: [{ id: "removed", status: "cancelled" }],
            nextSyncToken: "final",
          });
        }
        return Response.json({
          items: [event({ id: "recurring-1", recurrence: ["RRULE:FREQ=WEEKLY"] })],
          nextPageToken: "next",
        });
      },
    });
    const pages = writes
      .filter(([name]) => name === "time_calendar_worker_ingest")
      .map(([, args]) => args);
    assertEquals(
      pages.map((page) => [page.p_next_page_token, page.p_next_sync_token]),
      [
        ["next", null],
        [null, "final"],
      ],
    );
    const occurrences = pages[0].p_events as Record<string, unknown>[];
    const instance = occurrences.find((item) => item.provider_event_id === PROVIDER_EVENT_ID);
    assertEquals(instance?.kind, "instance");
    assertEquals(instance?.original_start, "2026-03-29T00:00:00Z");
    assertEquals(instance?.snapshot, {
      title: "Meeting",
      start: "2026-03-29T00:30:00Z",
      end: "2026-03-29T01:30:00Z",
      all_day: false,
      time_zone: "Europe/Berlin",
      notes: "Agenda here (https://orbit.test/a)",
      location: "",
    });
    assertEquals(JSON.stringify(pages).includes("private@example.test"), false);
  },
);

Deno.test(
  "a rate-limited poll keeps the cursor and schedules the Retry-After deadline",
  async () => {
    const { writes, statuses } = await fixture({
      account: { consecutive_failures: 4 },
      google() {
        return Response.json(
          { error: { errors: [{ reason: "rateLimitExceeded" }] } },
          {
            status: 429,
            headers: { "Retry-After": "2400" },
          },
        );
      },
    });
    assertEquals(statuses, ["delayed"]);
    assertEquals(
      writes.some(([name]) => name.endsWith("_ingest")),
      false,
    );
    assertEquals(
      writes.find(([name]) => name.endsWith("_finish"))?.[1].p_retry_at,
      "2026-03-29T11:40:00.000Z",
    );
  },
);

Deno.test("outgoing PATCH re-reads on 412 and writes only the selected field group", async () => {
  const operation: OutboxClaim = {
    id: "operation",
    calendar_id: "cal-1",
    provider_calendar_id: "calendar@example.test",
    provider_event_id: PROVIDER_EVENT_ID,
    access_role: "owner",
    time_zone: "Europe/Berlin",
    plan_id: PLAN_ID,
    op: "patch",
    payload: { location: "Second room" },
    send_updates: "none",
    attempts: 1,
    created_at: "2026-03-28T15:00:00Z",
  };
  const sent: { etag: string | null; body: unknown }[] = [];
  let claimed = false;
  const { writes } = await fixture({
    account: { calendars: [] },
    rpc(name) {
      if (name.endsWith("_prepare_patch")) return operation;
      if (!name.endsWith("_claim_outbox") || claimed) return null;
      claimed = true;
      return operation;
    },
    google(url, init) {
      if (init?.method === "PATCH") {
        sent.push({
          etag: new Headers(init.headers).get("If-Match"),
          body: JSON.parse(String(init.body)),
        });
        assertEquals(url.searchParams.get("sendUpdates"), "none");
        if (sent.length === 1) return Response.json({ error: { code: 412 } }, { status: 412 });
        return Response.json(event({ location: "Second room" }));
      }
      return Response.json(event({ etag: sent.length ? '"new-etag"' : '"old-etag"' }));
    },
  });
  assertEquals(sent, [
    { etag: '"old-etag"', body: { location: "Second room" } },
    { etag: '"new-etag"', body: { location: "Second room" } },
  ]);
  assertEquals(writes.filter(([name]) => name.endsWith("_prepare_patch")).length, 2);
  assertEquals(writes.find(([name]) => name.endsWith("_complete_outbox"))?.[1].p_error_code, null);
});

Deno.test("outgoing PATCH preserves explicit clears for notes and location", async () => {
  const operation: OutboxClaim = {
    id: "clear-operation",
    calendar_id: "cal-1",
    provider_calendar_id: "calendar@example.test",
    provider_event_id: PROVIDER_EVENT_ID,
    access_role: "owner",
    time_zone: "Europe/Berlin",
    plan_id: PLAN_ID,
    op: "patch",
    payload: { notes: null, location: null },
    send_updates: "none",
    attempts: 1,
    created_at: "2026-03-28T15:00:00Z",
  };
  let claimed = false;
  const sent: unknown[] = [];
  await fixture({
    account: { calendars: [] },
    rpc(name) {
      if (name.endsWith("_prepare_patch")) return operation;
      if (!name.endsWith("_claim_outbox") || claimed) return null;
      claimed = true;
      return operation;
    },
    google(_url, init) {
      if (init?.method === "PATCH") sent.push(JSON.parse(String(init.body)));
      return Response.json(event({ location: "", description: "" }));
    },
  });
  assertEquals(sent, [{ description: null, location: null }]);
});

Deno.test(
  "watch renewal registers and persists a new signed channel before stopping the old one",
  async () => {
    const old = {
      channel_id: "old-id",
      calendar_id: "cal-1",
      resource_id: "old-resource",
      registered_at: "2026-03-22T11:30:00Z",
      expires_at: "2026-03-29T11:30:00Z",
    };
    const calls: string[] = [];
    let newChannel: { id: string; token: string; address: string } | undefined;
    const { statuses } = await fixture({
      watch: true,
      rpc(name, args) {
        if (name.endsWith("_channels")) return [old];
        if (name.endsWith("_set_channel")) {
          assertEquals(args.p_channel_id, newChannel?.id);
          calls.push("persist");
        }
        return null;
      },
      google(url, init) {
        if (url.pathname.endsWith("/watch")) {
          calls.push("register");
          newChannel = JSON.parse(String(init?.body));
          return Response.json({
            id: newChannel?.id,
            resourceId: "new-resource",
            expiration: String(FIXED + 86_400_000),
          });
        }
        if (url.pathname.endsWith("/channels/stop")) {
          calls.push("stop");
          assertEquals(JSON.parse(String(init?.body)), {
            id: "old-id",
            resourceId: "old-resource",
          });
          return new Response(null, { status: 204 });
        }
        return Response.json({ items: [], nextSyncToken: "recent" });
      },
    });
    assertEquals(statuses, ["active"]);
    assertEquals(calls, ["register", "persist", "stop"]);
    assertEquals(newChannel?.address, "https://orbit.test/api/time/calendar/webhook");
    assertEquals(newChannel?.token, await calendarWatchToken(newChannel!.id, "watch-test-secret"));
  },
);

Deno.test(
  "deleting an event is conditional on the owner-confirmed version and never retries a 412",
  async () => {
    const operation: OutboxClaim = {
      id: "delete-one",
      calendar_id: "cal-1",
      provider_calendar_id: "calendar@example.test",
      provider_event_id: PROVIDER_EVENT_ID,
      access_role: "owner",
      time_zone: "UTC",
      plan_id: PLAN_ID,
      op: "delete",
      payload: {},
      remote_etag: '"original"',
      send_updates: "none",
      attempts: 1,
      created_at: "2026-03-28T15:00:00Z",
    };
    let queued = true;
    const observed: Array<string | null> = [];
    const { writes } = await fixture({
      account: { calendars: [] },
      rpc(name) {
        if (!name.endsWith("_claim_outbox") || !queued) return null;
        queued = false;
        return operation;
      },
      google(_, init) {
        if (init?.method === "DELETE") observed.push(new Headers(init.headers).get("If-Match"));
        return Response.json({ error: { code: 412 } }, { status: 412 });
      },
    });
    assertEquals(observed, ['"original"']);
    const result = writes.find(([name]) => name.endsWith("_complete_outbox"))?.[1];
    assertEquals(result?.p_error_code, "precondition_failed");
    assertEquals(result?.p_retry_at, null);
  },
);

Deno.test(
  "advancing the calendar window loads unchanged occurrences using a bounded expanded list",
  async () => {
    const { writes, requests } = await fixture({
      account: {
        calendars: [
          {
            ...DEFAULT_CALENDAR,
            access_role: "reader",
            window_from: "2026-02-26",
            window_to: "2026-06-27",
          },
        ],
      },
      google(url) {
        if (url.searchParams.get("singleEvents") === "true") {
          return Response.json({
            items: [
              event({
                id: "unchanged-instance",
                recurringEventId: "master",
                originalStartTime: { date: "2026-06-27" },
                start: { date: "2026-06-27" },
                end: { date: "2026-06-28" },
                extendedProperties: {},
              }),
            ],
          });
        }
        return Response.json({
          items: [
            event({
              id: "far-future",
              start: { date: "2026-11-10" },
              end: { date: "2026-11-11" },
              extendedProperties: {},
            }),
          ],
          nextSyncToken: "delta",
        });
      },
    });
    const ingest = writes.find(([name]) => name.endsWith("_ingest"))?.[1];
    assertEquals(ingest?.p_next_sync_token, "delta");
    assertEquals(ingest?.p_window_to, "2026-06-28");
    const events = ingest?.p_events as { provider_event_id: string; importable: boolean }[];
    assertEquals(
      events.map((event) => [event.provider_event_id, event.importable]),
      [
        ["far-future", false],
        ["unchanged-instance", true],
      ],
    );

    const query = new URL(requests[2].slice(4)).searchParams;
    assertEquals(query.get("syncToken"), null);
    assertEquals(query.get("timeMin"), "2026-06-26T17:00:00Z");
    assertEquals(query.get("timeMax"), "2026-06-27T22:00:00Z");
  },
);

const VIEW_RANGE: CalendarRangeClaim = {
  id: "october-view",
  calendar_id: "cal-1",
  window_from: "2026-10-25",
  window_to: "2026-10-26",
  page_token: null,
};

Deno.test(
  "viewed ranges use bounded Google pages and resume independently of incremental sync",
  async () => {
    let pending: CalendarRangeClaim | undefined = VIEW_RANGE;
    const runTick = () =>
      fixture({
        rpc(name, args) {
          if (name.endsWith("_ranges")) return pending ? [pending] : [];
          if (name.endsWith("_ingest_range")) {
            const next = args.p_next_page_token as string | null;
            pending = next ? { ...VIEW_RANGE, page_token: next } : undefined;
          }
          return null;
        },
        google(url) {
          if (url.searchParams.get("singleEvents") !== "true") {
            return Response.json({ items: [], nextSyncToken: "incremental" });
          }
          if (url.searchParams.has("pageToken")) {
            return Response.json({ kind: "calendar#events" });
          }
          const allDay = (id: string, start: string, end: string) =>
            event({ id, start: { date: start }, end: { date: end }, extendedProperties: {} });
          return Response.json({
            items: [
              event({
                id: "moved-instance",
                recurringEventId: "series",
                originalStartTime: { date: "2026-10-24" },
                start: { date: "2026-10-25" },
                end: { date: "2026-10-26" },
                extendedProperties: {},
              }),
              allDay("overlapping-all-day", "2026-10-23", "2026-10-26"),
              event({
                id: "overlapping-timed",
                start: { dateTime: "2026-10-24T16:00:00Z" },
                end: { dateTime: "2026-10-24T18:00:00Z" },
                extendedProperties: {},
              }),
              event({
                id: "next-member-day",
                start: { dateTime: "2026-10-25T17:00:00Z" },
                end: { dateTime: "2026-10-25T18:00:00Z" },
                extendedProperties: {},
              }),
              allDay("next-calendar-day", "2026-10-26", "2026-10-27"),
              { id: "remote-tombstone", status: "cancelled" },
              {},
              ...Array.from({ length: 393 }, (_, index) =>
                allDay(`additional-${index}`, "2026-10-25", "2026-10-26"),
              ),
            ],
            nextPageToken: "page-two",
          });
        },
      });

    const first = await runTick();
    const second = await runTick();
    const done = await runTick();
    const expandedRequests = [...first.requests, ...second.requests, ...done.requests]
      .map((request) => new URL(request.slice(4)).searchParams)
      .filter((query) => query.get("singleEvents") === "true");
    assertEquals(
      expandedRequests.map((query) => Object.fromEntries(query)),
      [
        {
          maxResults: "400",
          singleEvents: "true",
          timeMin: "2026-10-24T17:00:00Z",
          timeMax: "2026-10-25T23:00:00Z",
        },
        {
          maxResults: "400",
          singleEvents: "true",
          timeMin: "2026-10-24T17:00:00Z",
          timeMax: "2026-10-25T23:00:00Z",
          pageToken: "page-two",
        },
      ],
    );
    const pages = [...first.writes, ...second.writes, ...done.writes]
      .filter(([name]) => name.endsWith("_ingest_range"))
      .map(([, args]) => args);
    assertEquals(
      pages.map((page) => page.p_request_id),
      [VIEW_RANGE.id, VIEW_RANGE.id],
    );
    assertEquals(
      pages.map((page) => page.p_next_page_token),
      ["page-two", null],
    );
    assertEquals(
      pages.map((page) => page.p_warning_count),
      [1, 0],
    );
    const events = pages[0].p_events as CalendarEvent[];
    assertEquals(
      events.map((item) => item.provider_event_id),
      [
        "moved-instance",
        "overlapping-all-day",
        "overlapping-timed",
        ...Array.from({ length: 393 }, (_, index) => `additional-${index}`),
      ],
    );
    assertEquals(
      events.every((item) => item.importable),
      true,
    );
    assertEquals([events[0].kind, events[0].original_start], ["instance", "2026-10-24"]);
    assertEquals(pages[1].p_events, []);
    for (const tick of [first, second, done]) {
      const ingest = tick.writes.find(([name]) => name.endsWith("_ingest"))?.[1];
      assertEquals(ingest?.p_next_sync_token, "incremental");
      assertEquals(ingest?.p_window_to, "2026-06-28");
    }
  },
);

Deno.test("range continuation failures preserve the normal sync cursor", async () => {
  for (const status of [400, 410, 429]) {
    const { statuses, writes } = await fixture({
      rpc(name) {
        if (name.endsWith("_ranges")) return [{ ...VIEW_RANGE, page_token: "resume" }];
        return null;
      },
      google(url) {
        return url.searchParams.has("pageToken")
          ? Response.json({ error: { code: status } }, { status })
          : Response.json({ items: [], nextSyncToken: "incremental" });
      },
    });
    assertEquals(statuses, status === 429 ? ["error"] : ["active"]);
    assertEquals(
      writes.find(([name]) => name.endsWith("_ingest"))?.[1].p_next_sync_token,
      "incremental",
    );
    assertEquals(
      writes.some(([name]) => name.endsWith("_reset_cursor")),
      false,
    );
    assertEquals(
      writes.some(([name]) => name.endsWith("_ingest_range")),
      false,
    );
    assertEquals(
      writes.find(([name]) => name.endsWith("_reset_range"))?.[1].p_request_id,
      status === 429 ? undefined : VIEW_RANGE.id,
    );
  }
});

Deno.test("range backlog is limited to four pages per account per worker tick", async () => {
  const { requests, writes } = await fixture({
    rpc(name) {
      if (name.endsWith("_ranges")) {
        return Array.from({ length: 6 }, (_, index) => ({
          ...VIEW_RANGE,
          id: `range-${index}`,
        }));
      }
      return null;
    },
    google(url) {
      return url.searchParams.get("singleEvents") === "true"
        ? Response.json({ items: [], nextPageToken: "more" })
        : Response.json({ items: [], nextSyncToken: "incremental" });
    },
  });
  assertEquals(requests.filter((request) => request.includes("singleEvents=true")).length, 4);
  assertEquals(
    writes.filter(([name]) => name.endsWith("_ingest_range")).map(([, args]) => args.p_request_id),
    ["range-0", "range-1", "range-2", "range-3"],
  );
});

Deno.test(
  "incremental sync can import into disjoint loaded ranges without filling their gaps",
  async () => {
    const { requests, writes } = await fixture({
      account: {
        calendars: [
          {
            ...DEFAULT_CALENDAR,
            access_role: "reader",
            window_to: "2026-06-27",
            loaded_ranges: [
              { window_from: "2026-06-27", window_to: "2026-06-30" },
              { window_from: "2026-10-24", window_to: "2026-10-26" },
            ],
          },
        ],
      },
      google(url) {
        const allDay = (id: string, date: string, end: string) =>
          event({ id, start: { date }, end: { date: end }, extendedProperties: {} });
        if (url.pathname.endsWith("/instances")) {
          return Response.json({
            items: url.searchParams.get("timeMin")?.startsWith("2026-10")
              ? [
                  {
                    ...allDay("loaded-occurrence", "2026-10-24", "2026-10-25"),
                    recurringEventId: "series",
                    originalStartTime: { date: "2026-10-24" },
                  },
                ]
              : [],
          });
        }
        return Response.json({
          items: [
            event({ id: "series", recurrence: ["RRULE:FREQ=DAILY"] }),
            allDay("loaded-single", "2026-10-25", "2026-10-26"),
            allDay("unloaded-gap", "2026-08-01", "2026-08-02"),
          ],
          nextSyncToken: "incremental",
        });
      },
    });
    const expanded = requests.map((request) => new URL(request.slice(4))).slice(2);
    assertEquals(
      expanded.map((url) => url.pathname.endsWith("/instances")),
      [true, true],
    );
    assertEquals(
      expanded.map((url) => [url.searchParams.get("timeMin"), url.searchParams.get("timeMax")]),
      [
        ["2026-02-26T17:00:00Z", "2026-06-29T22:00:00Z"],
        ["2026-10-23T17:00:00Z", "2026-10-25T23:00:00Z"],
      ],
    );
    const ingest = writes.find(([name]) => name.endsWith("_ingest"))?.[1];
    assertEquals(ingest?.p_window_to, "2026-06-28");
    assertEquals(
      (ingest?.p_events as CalendarEvent[]).map((item) => [
        item.provider_event_id,
        item.importable,
      ]),
      [
        ["loaded-occurrence", true],
        ["series", false],
        ["loaded-single", true],
        ["unloaded-gap", false],
      ],
    );
  },
);
