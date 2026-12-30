import { assertEquals } from "std/assert/assert-equals";
import {
  calendarKeyring,
  calendarWatchToken,
  encryptCalendarRefreshToken,
} from "../../calendar-credentials.ts";
import { calendarStore } from "./store.ts";
import type { AccountClaim, OutboxClaim } from "./store.ts";
import { runCalendarWorker } from "./worker.ts";

const FIXED = Date.parse("2026-03-29T11:00:00Z");
const KEYS = calendarKeyring(JSON.stringify({ 1: btoa("x".repeat(32)) }));
const PLAN_ID = "bb309ca6-f28b-4c54-ba81-2ef7295fc51f";
const PROVIDER_EVENT_ID = "orbit1234567890a";
const ACCESS = "https://www.googleapis.com/auth/calendar.events";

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
    calendars: [
      {
        id: "cal-1",
        provider_calendar_id: "calendar@example.test",
        time_zone: "Europe/Berlin",
        access_role: "owner",
        sync_token: "old",
        window_from: "2026-02-27",
        window_to: "2026-06-28",
      },
    ],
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
            name === "time_calendar_worker_claim" ? [account] : (options.rpc?.(name, args) ?? null),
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
            id: "cal-1",
            provider_calendar_id: "calendar@example.test",
            time_zone: "Europe/Berlin",
            access_role: "reader",
            sync_token: "old",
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
