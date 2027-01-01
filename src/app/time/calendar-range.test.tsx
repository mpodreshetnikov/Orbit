import React from "react";
import {
  focusManager,
  QueryClient,
  QueryClientProvider,
  useIsFetching,
} from "@tanstack/react-query";
import {
  act,
  fireEvent,
  render,
  renderHook,
  screen,
  waitFor,
  within,
} from "@testing-library/react";
import { NextIntlClientProvider } from "next-intl";
import { afterEach, beforeEach, expect, it, vi } from "vitest";
import {
  useTimeCalendarAvailability,
  useTimeCalendarConnect,
  useTimeCalendarRange,
  useTimeCalendarSettings,
} from "@/hooks/use-time-calendar";
import { plansKey } from "@/hooks/time-query-keys";
import type { TimeWorkspace } from "@/hooks/use-time-workspace";
import english from "@/messages/en.json";
import russian from "@/messages/ru.json";
import { WeekPlanner } from "./week-plan";
import type { CalendarView } from "./week-calendar-model";

const io = vi.hoisted(() => ({ fetch: vi.fn<typeof fetch>() }));

vi.mock("@/lib/supabase", async () => {
  const { createClient } = await import("@supabase/supabase-js");
  const session = { user: { id: "user" }, access_token: "session-token" };
  const db = createClient("https://orbit.test", "public", {
    accessToken: async () => session.access_token,
    global: { fetch: io.fetch },
  });
  return {
    createClient: () => ({
      from: db.from.bind(db),
      rpc: db.rpc.bind(db),
      auth: {
        getSession: async () => ({ data: { session } }),
        onAuthStateChange: (listener: (event: string, value: typeof session) => void) => {
          listener("INITIAL_SESSION", session);
          return { data: { subscription: { unsubscribe: () => {} } } };
        },
      },
    }),
  };
});

const me = {
  id: "me",
  display_name: "Ana",
  handle: "ana",
  status: "active",
  kind: "human",
  role: "member",
  email: null,
};
const workspace: TimeWorkspace = {
  workspace: {
    id: "w",
    name: "Home",
    mode: "family",
    time_zone: "UTC",
    team_creation_policy: "admins",
  },
  me,
  members: [me, { ...me, id: "peer", display_name: "Ben", handle: "ben" }],
  teams: [{ id: "home", key: "HOME", name: "Home", color_index: 0, archived_at: null }],
  links: [
    { team_id: "home", member_id: me.id, team_role: "member" },
    { team_id: "home", member_id: "peer", team_role: "member" },
  ],
  candidates: [],
  settings: {
    member_id: me.id,
    time_zone: "UTC",
    closed_on_top: false,
    show_time_tracking: true,
    default_team_id: null,
  },
};

function show(date: string, view: CalendarView, locale: "en" | "ru" = "en") {
  window.history.replaceState(null, "", `/time?section=planner&view=${view}&date=${date}`);
  const cache = new QueryClient();
  render(
    <QueryClientProvider client={cache}>
      <NextIntlClientProvider
        locale={locale}
        messages={locale === "en" ? english : russian}
        timeZone="UTC"
        now={new Date()}
      >
        <WeekPlanner data={workspace} initialDate={date} />
      </NextIntlClientProvider>
    </QueryClientProvider>,
  );
  return cache;
}

type RequestRange = { p_from: string; p_to: string; p_workspace_id: string };

function respond({
  enabled = true,
  history = 30,
  connected = true,
  visible = true,
  slotDate = "2028-08-05",
  rosterUnavailable = () => false,
  attention,
  range,
}: {
  enabled?: boolean;
  history?: number;
  connected?: boolean;
  visible?: boolean;
  slotDate?: string;
  rosterUnavailable?: () => boolean;
  attention?: () => Response | Promise<Response>;
  range?: (body: RequestRange, signal?: AbortSignal | null) => Response | Promise<Response>;
} = {}) {
  const requests: RequestRange[] = [];
  let imported = false;
  io.fetch.mockImplementation(async (input, init) => {
    if (String(input) === "/api/time/calendar/status") return Response.json({ enabled });
    const path = new URL(String(input)).pathname.slice("/rest/v1/".length);
    switch (path) {
      case "rpc/time_calendar_list_accounts":
        return Response.json(
          connected ? [{ id: "a", status: "active", settings: { backfill_days: history } }] : [],
        );
      case "rpc/time_calendar_list_calendars":
        if (rosterUnavailable()) return Response.json({ message: "Unavailable" }, { status: 503 });
        return Response.json(
          connected
            ? [
                {
                  id: "c",
                  account_id: "a",
                  state: "active",
                  read_enabled: true,
                  visible_in_view: visible,
                },
              ]
            : [],
        );
      case "rpc/time_planner_member_zone":
        return Response.json("UTC");
      case "rpc/time_calendar_attention":
        return attention?.() ?? Response.json([]);
      case "rpc/time_calendar_request_range": {
        const body = JSON.parse(String(init?.body)) as RequestRange;
        requests.push(body);
        const response = await (range?.(body, init?.signal) ??
          Response.json({ status: "pending", clipped: false }));
        if (response.ok && (await response.clone().json())?.status === "ready") imported = true;
        return response;
      }
      case "rpc/time_calendar_range": {
        const body = JSON.parse(String(init?.body)) as RequestRange;
        return Response.json(
          imported && body.p_from <= slotDate && slotDate <= body.p_to
            ? [
                {
                  id: "google-event",
                  member_id: me.id,
                  workspace_id: workspace.workspace.id,
                  source: "calendar",
                  kind: "meeting",
                  is_read_only: true,
                  plan_date: slotDate,
                  time_zone: "UTC",
                  title: "Imported appointment",
                  time_mode: "all_day",
                  span_days: 1,
                  calendar: { state: "read_only", visible_in_view: true },
                },
              ]
            : [],
        );
      }
      case "time_planner_preferences":
        return Response.json(null);
      default:
        return Response.json([]);
    }
  });
  return requests;
}

const now = new Date("2028-05-03T12:00:00Z");

beforeEach(() => {
  vi.useFakeTimers({ toFake: ["Date"] });
  vi.setSystemTime(now);
  vi.stubGlobal("fetch", io.fetch);
});

afterEach(() => {
  focusManager.setFocused(undefined);
  vi.useRealTimers();
  vi.unstubAllGlobals();
  localStorage.clear();
  window.history.replaceState(null, "", "/");
});

it("polls for month-grid dates beyond the normal window and displays newly imported events", async () => {
  vi.useRealTimers();
  vi.useFakeTimers({ toFake: ["Date", "setInterval", "clearInterval"] });
  vi.setSystemTime(now);
  let finished = false;
  const requests = respond({
    range: () => Response.json({ status: finished ? "ready" : "pending", clipped: false }),
  });
  const cache = show("2028-07-14", "month");

  const status = await screen.findByText(
    english.time.googleCalendar.rangeLoading,
    {},
    { timeout: 5_000 },
  );
  expect(status).toHaveAttribute("role", "status");
  expect(screen.queryByText(english.time.planner.emptyDay)).not.toBeInTheDocument();
  const bounds = { p_workspace_id: "w", p_from: "2028-06-26", p_to: "2028-08-06" };
  await act(async () => {
    await vi.waitFor(() => {
      expect(requests).toEqual([bounds]);
      expect(cache.isFetching()).toBe(0);
    });
  });
  finished = true;
  await act(async () => vi.advanceTimersByTimeAsync(3_000));

  expect(
    await screen.findByRole("button", { name: "Imported appointment" }, { timeout: 5_000 }),
  ).toBeVisible();
  await waitFor(() => expect(status).not.toBeInTheDocument());
  expect(requests).toEqual([bounds, bounds]);
});

it("offers a localized retry and keeps the clipped-range warning after the import", async () => {
  let retry = false;
  respond({
    slotDate: "2029-05-02",
    range: () => Response.json({ status: retry ? "ready" : "error", clipped: true }),
  });
  show("2029-05-02", "month", "ru");

  const alert = await screen.findByRole("alert", {}, { timeout: 5_000 });
  expect(alert).toHaveTextContent(russian.time.googleCalendar.rangeConnectionError);
  expect(screen.getByText(russian.time.googleCalendar.rangeClipped)).toBeVisible();
  retry = true;
  fireEvent.click(screen.getByRole("button", { name: russian.time.googleCalendar.rangeRetry }));

  const month = within(screen.getByRole("region", { name: russian.time.planner.monthCalendar }));
  expect(
    await month.findByRole("button", { name: "Imported appointment" }, { timeout: 5_000 }),
  ).toBeVisible();
  expect(alert).not.toBeInTheDocument();
  expect(screen.getByText(russian.time.googleCalendar.rangeClipped)).toBeVisible();
});

it("recovers a failed roster lookup without briefly declaring the day empty after failure", async () => {
  let unavailable = true;
  respond({
    rosterUnavailable: () => unavailable,
    slotDate: "2028-03-15",
    range: () => Response.json({ status: "ready", clipped: false }),
  });
  show("2028-03-15", "day");
  const alert = await screen.findByRole("alert", {}, { timeout: 5_000 });
  expect(alert).toHaveTextContent(english.time.googleCalendar.rangeRosterError);
  expect(screen.queryByText(english.time.planner.emptyDay)).not.toBeInTheDocument();
  unavailable = false;
  fireEvent.click(screen.getByRole("button", { name: english.time.googleCalendar.rangeRetry }));

  const slots = await screen.findByRole(
    "list",
    { name: english.time.planner.daySlots },
    { timeout: 5_000 },
  );
  expect(within(slots).getByRole("button", { name: "Imported appointment" })).toBeVisible();
  expect(alert).not.toBeInTheDocument();
});

it("moves the request with agenda extensions and ignores a late failure from a previous view", async () => {
  let oldSignal: AbortSignal | null | undefined;
  let release!: (response: Response) => void;
  const old = new Promise<Response>((resolve) => {
    release = resolve;
  });
  const requests = respond({
    range: ({ p_from }, signal) => {
      if (p_from === "2027-05-10") {
        oldSignal = signal;
        return old;
      }
      return Response.json({ status: "ready", clipped: true });
    },
  });
  show("2027-05-10", "list");
  await waitFor(() =>
    expect(requests).toEqual([{ p_workspace_id: "w", p_from: "2027-05-10", p_to: "2027-05-16" }]),
  );
  fireEvent.click(await screen.findByRole("button", { name: "Earlier days" }));
  expect(await screen.findByText(english.time.googleCalendar.rangeClipped)).toBeVisible();
  await act(async () => release(Response.json({ status: "error", clipped: false })));
  expect(oldSignal?.aborted).toBe(true);
  expect(screen.queryByRole("alert")).not.toBeInTheDocument();
  expect(requests.at(-1)).toEqual({
    p_workspace_id: "w",
    p_from: "2027-05-03",
    p_to: "2027-05-16",
  });
});

it("checks a pending day immediately when the browser regains focus", async () => {
  focusManager.setFocused(false);
  let finished = false;
  const date = "2028-08-05";
  const requests = respond({
    range: () => Response.json({ status: finished ? "ready" : "pending", clipped: false }),
  });
  show(date, "day");
  const bounds = { p_workspace_id: "w", p_from: date, p_to: date };
  await waitFor(() => expect(requests).toEqual([bounds]));
  expect(screen.getByText(english.time.googleCalendar.rangeLoading)).toBeVisible();
  finished = true;
  act(() => focusManager.setFocused(true));

  const slots = await screen.findByRole("list", { name: english.time.planner.daySlots });
  expect(within(slots).getByRole("button", { name: "Imported appointment" })).toBeVisible();
  expect(requests).toEqual([bounds, bounds]);
});

it("explains when a date is wholly outside the import limit", async () => {
  respond({ range: () => Response.json({ status: "outside", clipped: true }) });
  show("2030-01-02", "day");
  const info = await screen.findByText(english.time.googleCalendar.rangeOutside);
  expect(info).toHaveAttribute("role", "status");
  expect(
    screen.queryByRole("button", { name: english.time.googleCalendar.rangeRetry }),
  ).not.toBeInTheDocument();
});

it("keeps a clipped range silent when the server finds no eligible calendars", async () => {
  const requests = respond({ range: () => Response.json({ status: "idle", clipped: true }) });
  const cache = show("2029-05-02", "month");

  // Wait for the roster and range response, not just dispatch or a transient empty calendar.
  await waitFor(
    () => {
      expect(requests).toHaveLength(1);
      expect(cache.isFetching()).toBe(0);
    },
    { timeout: 5_000 },
  );
  expect(await screen.findByText(english.time.planner.emptyDay)).toBeVisible();
  expect(screen.queryByText(english.time.googleCalendar.rangeClipped)).not.toBeInTheDocument();
});

it("keeps Google range requests off while viewing someone else’s dates", async () => {
  const requests = respond();
  show("2028-08-01", "day");
  fireEvent.click(await screen.findByRole("button", { name: english.time.planner.filters }));
  const owner = await screen.findByRole("combobox", { name: english.time.planner.person });
  fireEvent.change(owner, { target: { value: "peer" } });
  expect(owner).toHaveDisplayValue("Ben");
  fireEvent.click(screen.getByRole("button", { name: english.time.planner.followingPeriod }));
  expect(await screen.findByText(english.time.planner.emptyDay)).toBeVisible();
  expect(window.location.search).toContain("date=2028-08-02");
  expect(screen.queryByText(english.time.googleCalendar.rangeLoading)).not.toBeInTheDocument();
  expect(requests).toEqual([]);
});

it.each([
  ["disabled", { enabled: false }],
  ["disconnected", { connected: false }],
  ["hidden", { visible: false }],
  ["already within configured history", { history: 90 }],
])("shows the day’s usual empty state when calendars are %s", async (_label, options) => {
  const requests = respond(options);
  show("2028-03-15", "day");
  expect(await screen.findByText(english.time.planner.emptyDay)).toBeVisible();
  expect(screen.queryByText(english.time.googleCalendar.rangeLoading)).not.toBeInTheDocument();
  expect(requests).toEqual([]);
});

function renderCalendarHook<T>(read: () => T) {
  const cache = new QueryClient();
  const rendered = renderHook(read, {
    wrapper: ({ children }) => <QueryClientProvider client={cache}>{children}</QueryClientProvider>,
  });
  return { ...rendered, cache };
}

const monthRange = { from: "2028-08-01", to: "2028-08-31" };
const viewerDate = { today: "2028-05-03", zone: "UTC" };
const rangeKey = ["time-google-calendar-range", "user", "w", monthRange, viewerDate, ["c"]];

it("does not start a second request when focus returns before the first range response", async () => {
  const first = Promise.withResolvers<Response>();
  const calls = respond({ range: () => first.promise });
  const { result, cache } = renderCalendarHook(() =>
    useTimeCalendarRange("w", monthRange, viewerDate, ["c"]),
  );
  await waitFor(() => expect(calls).toHaveLength(1));
  expect(cache.getQueryState(rangeKey)?.data).toBeUndefined();
  const query = cache.getQueryCache().find({ queryKey: rangeKey, exact: true });
  if (!query) throw new Error("Missing range query");
  act(() => query.onFocus());
  expect(calls).toHaveLength(1);
  await act(async () => first.resolve(Response.json({ status: "ready", clipped: false })));
  await waitFor(() => expect(result.current.status).toBe("ready"));
  expect(calls).toEqual([{ p_workspace_id: "w", p_from: monthRange.from, p_to: monthRange.to }]);
});

it("keeps settings pending until the roster and attention have both been fetched", async () => {
  const pendingAttention = Promise.withResolvers<Response>();
  respond({ attention: () => pendingAttention.promise });
  const { result, cache } = renderCalendarHook(() => ({
    available: useTimeCalendarAvailability(true),
    settings: useTimeCalendarSettings("w", true),
  }));
  await waitFor(() => {
    expect(cache.getQueryData(["time-calendar-availability", "user"])).toBe(true);
    expect(cache.getQueryData([plansKey, "user", "w", "google-calendar", "roster"])).toMatchObject({
      accounts: [{ id: "a" }],
      calendars: [{ id: "c" }],
    });
  });
  expect(result.current.available.data).toBe(true);
  expect(result.current.settings.isPending).toBe(true);
  expect(result.current.settings.data).toBeUndefined();
  await act(async () => pendingAttention.resolve(Response.json([{ id: "held" }])));
  await waitFor(() => {
    expect(result.current.settings.isPending).toBe(false);
    expect(result.current.settings.data).toMatchObject({ attention: [{ id: "held" }] });
  });
});

it.each([
  { data: null },
  { data: "pending" },
  { data: [] },
  { data: { status: "unknown", clipped: false } },
  { data: { status: "ready", clipped: 1 } },
])("rejects malformed range status %j without refreshing planner data", async ({ data }) => {
  respond({ range: () => Response.json(data) });
  const { result, cache } = renderCalendarHook(() =>
    useTimeCalendarRange("w", monthRange, viewerDate, ["c"]),
  );
  const plans = [plansKey, "user", "w", "range"];
  cache.setQueryData(plans, []);
  await waitFor(() => expect(result.current.status).toBe("error"));
  expect(cache.getQueryState(rangeKey)?.error?.message).toBe(
    "Could not read the Google Calendar range status",
  );
  expect(cache.getQueryState(plans)?.isInvalidated).toBe(false);
});

it("pauses polling after a failed range read, resumes on retry, and refreshes plans only when ready", async () => {
  vi.useRealTimers();
  vi.useFakeTimers({ toFake: ["setInterval", "clearInterval"] });
  focusManager.setFocused(true);
  let fetchRange = () => Promise.resolve(Response.json({ status: "pending", clipped: false }));
  const requests = respond({ range: () => fetchRange() });
  const { result, cache } = renderCalendarHook(() =>
    useTimeCalendarRange("w", monthRange, viewerDate, ["c"]),
  );
  const plans = [plansKey, "user", "w", "range"];
  cache.setQueryData(plans, []);
  await act(async () => {
    await vi.waitFor(() =>
      expect(cache.getQueryState(rangeKey)).toMatchObject({
        status: "success",
        data: { status: "pending", clipped: false },
      }),
    );
  });
  expect(cache.getQueryState(plans)?.isInvalidated).toBe(false);

  fetchRange = () => Promise.resolve(Response.json({ message: "Unavailable" }, { status: 503 }));
  await act(async () => {
    await result.current.retry();
  });
  // Testing Library polls with setInterval, which is paused here alongside the range poller.
  // A renderHook update does not trigger a DOM mutation for its observer either.
  await vi.waitFor(() => expect(result.current.status).toBe("error"));
  expect(cache.getQueryState(rangeKey)?.error?.message).toBe(
    "Could not request the Google Calendar range",
  );
  await act(async () => vi.advanceTimersByTimeAsync(6_000));
  expect(requests).toHaveLength(2);
  vi.useRealTimers();

  const recovered = Promise.withResolvers<Response>();
  fetchRange = () => recovered.promise;
  act(() => {
    void result.current.retry();
  });
  await waitFor(() => expect(result.current.status).toBe("pending"));
  vi.useFakeTimers({ toFake: ["setInterval", "clearInterval"] });
  await act(async () => {
    recovered.resolve(Response.json({ status: "ready", clipped: false }));
    await vi.waitFor(() =>
      expect(cache.getQueryData(rangeKey)).toEqual({ status: "ready", clipped: false }),
    );
  });
  expect(cache.getQueryState(plans)?.isInvalidated).toBe(true);
  focusManager.setFocused(false);
  await act(async () => {
    await cache.invalidateQueries({ queryKey: rangeKey, exact: true, refetchType: "none" });
    focusManager.setFocused(true);
    await vi.advanceTimersByTimeAsync(6_000);
  });
  expect(requests).toHaveLength(3);
});

it("keeps ready data during a refresh but shows progress while retrying a failed refresh", async () => {
  const ready = () => Response.json({ status: "ready", clipped: false });
  let response = Promise.resolve(ready());
  respond({ range: () => response });
  const { result } = renderCalendarHook(() => ({
    ...useTimeCalendarRange("w", monthRange, viewerDate, ["c"]),
    fetching: useIsFetching({ queryKey: rangeKey }),
  }));
  await waitFor(() => expect(result.current.status).toBe("ready"));
  const refresh = Promise.withResolvers<Response>();
  response = refresh.promise;
  act(() => {
    void result.current.retry();
  });
  await waitFor(() => expect(result.current.fetching).toBe(1));
  expect(result.current.status).toBe("ready");
  await act(async () => refresh.resolve(Response.json({}, { status: 503 })));
  await waitFor(() => expect(result.current.status).toBe("error"));
  const retry = Promise.withResolvers<Response>();
  response = retry.promise;
  act(() => {
    void result.current.retry();
  });
  await waitFor(() => expect(result.current.status).toBe("pending"));
  await act(async () => retry.resolve(ready()));
  await waitFor(() => expect(result.current.status).toBe("ready"));
});

it("returns to loading while retrying a connection error reported by the provider", async () => {
  let response = Promise.resolve(Response.json({ status: "error", clipped: true }));
  respond({ range: () => response });
  const { result } = renderCalendarHook(() =>
    useTimeCalendarRange("w", monthRange, viewerDate, ["c"]),
  );
  await waitFor(() => expect(result.current.status).toBe("error"));
  expect(result.current.connectionError).toBe(true);
  const retry = Promise.withResolvers<Response>();
  response = retry.promise;
  act(() => {
    void result.current.retry();
  });
  await waitFor(() => expect(result.current.status).toBe("pending"));
  await act(async () => retry.resolve(Response.json({ status: "ready", clipped: false })));
  await waitFor(() => expect(result.current.status).toBe("ready"));
  expect(result.current.connectionError).toBe(false);
});

it("posts the consent request and rejects a redirect to an unrelated origin", async () => {
  io.fetch
    .mockReset()
    .mockResolvedValueOnce(Response.json({ url: "https://example.test/consent" }));
  const { result } = renderCalendarHook(() => useTimeCalendarConnect("w"));
  await act(async () => {
    await expect(
      result.current.mutateAsync({ accessMode: "read_write", accountId: "a" }),
    ).rejects.toThrow("Unexpected Google consent location");
  });
  expect(io.fetch).toHaveBeenCalledExactlyOnceWith("/api/time/calendar/connect", {
    method: "POST",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify({ workspaceId: "w", accessMode: "read_write", accountId: "a" }),
  });
});

it("navigates to the trusted origin returned for Google consent", async () => {
  const url = "https://accounts.google.com/o/oauth2/v2/auth?state=consent";
  io.fetch.mockReset().mockResolvedValueOnce(Response.json({ url }));
  const { result } = renderCalendarHook(() => useTimeCalendarConnect("w"));
  const browser = window;
  const assign = vi.fn();
  vi.stubGlobal("window", Object.create(browser, { location: { value: { assign } } }));
  try {
    await act(async () => {
      await result.current.mutateAsync({ accessMode: "read_only" });
    });
  } finally {
    vi.stubGlobal("window", browser);
  }
  await waitFor(() => expect(result.current.isSuccess).toBe(true));
  expect(assign).toHaveBeenCalledExactlyOnceWith(url);
});
