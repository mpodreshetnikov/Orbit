import React from "react";
import { QueryClient, QueryClientProvider } from "@tanstack/react-query";
import { act, fireEvent, render, screen, waitFor, within } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { NextIntlClientProvider } from "next-intl";
import { renderToString } from "react-dom/server";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { plannerDefaults, type TimePlan } from "@/hooks/use-time-plans";
import type { TimeWorkspace } from "@/hooks/use-time-workspace";
import messages from "@/messages/en.json";
import * as trackingTimer from "./tracking-timer";
import { WeekPlanner } from "./week-plan";
import { plannerMembers } from "./week-plan-model";
import type { CalendarView } from "./week-calendar-model";

const fetchDb = vi.hoisted(() => vi.fn<typeof fetch>());

vi.mock("@/lib/supabase", async () => {
  const { createClient } = await import("@supabase/supabase-js");
  const session = { user: { id: "user" }, access_token: "test-token" };
  const db = createClient("https://orbit.test", "public", {
    accessToken: async () => session.access_token,
    global: { fetch: fetchDb },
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

const today = "2028-03-15";
const me = {
  id: "ana",
  display_name: "Ana",
  handle: "ana",
  kind: "human",
  role: "member",
  status: "active",
  email: null,
};
const peer = { ...me, id: "ben", display_name: "Ben", handle: "ben" };
const team = { id: "home", name: "Home", key: "HOME", color_index: 0, archived_at: null };
const workspace: TimeWorkspace = {
  workspace: {
    id: "w",
    name: "Home",
    mode: "family",
    time_zone: "UTC",
    team_creation_policy: "admins",
  },
  me,
  members: [
    me,
    peer,
    { ...peer, id: "outsider", display_name: "Outside" },
    { ...peer, id: "bot", display_name: "Bot", kind: "agent" },
    { ...peer, id: "deactivated", display_name: "Inactive member", status: "deactivated" },
  ],
  teams: [team, { ...team, id: "office", name: "Office", key: "WORK" }],
  links: [
    { member_id: me.id, team_id: team.id, team_role: "team_admin" },
    { member_id: peer.id, team_id: team.id, team_role: "member" },
    { member_id: "bot", team_id: team.id, team_role: "member" },
    { member_id: "deactivated", team_id: team.id, team_role: "member" },
    { member_id: "outsider", team_id: "office", team_role: "member" },
  ],
  candidates: [],
  settings: {
    member_id: me.id,
    time_zone: "UTC",
    default_team_id: "home",
    closed_on_top: false,
    show_time_tracking: false,
  },
};
function plan(id: string, title: string | null, fields: Partial<TimePlan> = {}) {
  return {
    id,
    title,
    workspace_id: "w",
    member_id: me.id,
    team_id: team.id,
    revision: 5,
    plan_date: today,
    time_zone: "UTC",
    source: "native",
    kind: "meeting",
    time_mode: "date_only",
    sort_order: 0,
    ...fields,
  } as TimePlan;
}

function planTransfer(planId: string) {
  return { getData: (type: string) => (type === "application/x-orbit-plan" ? planId : "") };
}

type Fields = Record<string, unknown>;
type Request = { endpoint: string; fields: Fields };
type Options = {
  plans?: TimePlan[];
  respond?: (request: Request) => Response | Promise<Response> | undefined;
};
function backend({ plans = [], respond }: Options = {}) {
  let prefs = { ...plannerDefaults };
  const requests: Request[] = [];
  const reads: Record<string, unknown> = {
    time_tasks: [
      {
        id: "draft",
        title: "Budget task",
        team_id: "home",
        project_id: "budget",
        due_date: "2028-03-17",
        number: 42,
        priority: 2,
        state_id: "todo",
      },
    ],
    time_task_identifiers: [{ task_id: "draft", identifier: "HOME-42", is_current: true }],
    time_workflow_states: [{ id: "todo", team_id: "home", name: "Todo", type: "unstarted" }],
    time_teams: [{ id: "home", estimate_unit: "minutes" }],
    time_projects: [
      { id: "budget", name: "Budget", status: "active" },
      { id: "removed", name: "Deleted project", deleted_at: today },
    ],
    time_directions: [],
    time_project_teams: [],
    time_read_goal_periods: [],
    time_weekly_goals: [],
    time_recurrence_series: [],
  };
  fetchDb.mockImplementation(async (input, init) => {
    const url = new URL(String(input));
    const endpoint = url.pathname.split("/").at(-1)!;
    const fields = JSON.parse(String(init?.body ?? "{}")) as Fields;
    const request = { endpoint, fields };
    requests.push(request);
    const response = respond?.(request);
    if (response) return response;
    const filter = (value: string) => url.searchParams.get(value)?.slice(3) ?? "";
    switch (endpoint) {
      case "time_calendar_range":
        return Response.json(
          plans.filter(
            (entry) =>
              !entry.deleted_at &&
              entry.member_id === fields.p_member_id &&
              entry.plan_date >= String(fields.p_from) &&
              entry.plan_date <= String(fields.p_to),
          ),
        );
      case "time_plans":
        return Response.json(
          plans.filter(
            (entry) =>
              entry.deleted_at &&
              !entry.hidden_by_series &&
              entry.member_id === filter("member_id") &&
              entry.plan_date >= (url.searchParams.get("plan_date")?.slice(4) ?? "") &&
              entry.plan_date <= (url.searchParams.getAll("plan_date")[1]?.slice(4) ?? ""),
          ),
        );
      case "time_planner_preferences":
        return Response.json([prefs]);
      case "time_planner_member_zone":
        return Response.json("UTC");
      case "time_save_planner_preferences":
        prefs = { ...prefs, ...(fields.p_patch as Partial<typeof prefs>) };
        return Response.json(null);
      case "time_reorder_plans":
        (fields.p_items as { id: string }[]).forEach(({ id }, index) => {
          const entry = plans.find((item) => item.id === id);
          if (entry) entry.sort_order = index;
        });
        return Response.json(null);
      case "time_apply_plan_action": {
        const entry = plans.find((item) => item.id === fields.p_plan_id);
        if (!entry) throw new Error("Missing plan");
        const action = fields.p_action as { type: string; plan_date?: string };
        if (action.type === "trash") entry.deleted_at = today;
        if (action.type === "restore") entry.deleted_at = null;
        if (action.type === "move") entry.plan_date = action.plan_date!;
        entry.revision++;
        return Response.json(entry);
      }
      default:
        if (endpoint in reads) return Response.json(reads[endpoint]);
        throw new Error(`Unexpected Supabase request: ${endpoint}`);
    }
  });
  return (endpoint: string) =>
    requests.filter((request) => request.endpoint === endpoint).map(({ fields }) => fields);
}

function show({
  view,
  date = today,
  initialPlanId,
  calendar,
  section = "planner",
  data = workspace,
  useInitialDate = true,
  cache = new QueryClient(),
}: {
  view?: CalendarView;
  date?: string;
  initialPlanId?: string;
  calendar?: string;
  section?: string;
  data?: TimeWorkspace;
  useInitialDate?: boolean;
  cache?: QueryClient;
} = {}) {
  const params = new URLSearchParams({ section, date });
  if (view) params.set("view", view);
  if (initialPlanId) params.set("plan", initialPlanId);
  if (calendar) params.set("calendar", calendar);
  window.history.replaceState(null, "", `/time?${params}`);
  const user = userEvent.setup();
  render(
    <QueryClientProvider client={cache}>
      <NextIntlClientProvider locale="en" timeZone="UTC" messages={messages}>
        <WeekPlanner
          data={data}
          initialDate={useInitialDate ? date : undefined}
          initialPlanId={initialPlanId}
        />
      </NextIntlClientProvider>
    </QueryClientProvider>,
  );
  return user;
}

const button = (name: string) => screen.getByRole("button", { name });
const select = (name: string) => screen.getByRole("combobox", { name });
const openSelect = (name: string) => {
  fireEvent.keyDown(select(name), { key: "Enter" });
  return within(screen.getByRole("listbox"));
};
const chooseOption = (options: ReturnType<typeof within>, name: string) =>
  fireEvent.keyDown(options.getByRole("option", { name }), { key: "Enter" });
const sourceButton = (name: string) =>
  within(screen.getByRole("group", { name: "Slot source" })).getByRole("button", {
    name,
  });
const failure = (code: string, status = 400) =>
  Response.json({ code, message: "Failed" }, { status });

beforeEach(() => {
  vi.useFakeTimers({ toFake: ["Date"] });
  vi.setSystemTime(new Date(`${today}T12:00:00Z`));
  vi.stubGlobal(
    "fetch",
    vi.fn(async () => Response.json({ enabled: false })),
  );
});
afterEach(() => {
  vi.useRealTimers();
  vi.unstubAllGlobals();
  localStorage.clear();
  window.history.replaceState(null, "", "/");
});

it("uses the portrait default without changing an explicitly chosen calendar view", async () => {
  backend();
  let matches = true;
  const listeners = new Set<() => void>();
  const media = {
    get matches() {
      return matches;
    },
    addEventListener: (_event: string, listener: () => void) => listeners.add(listener),
    removeEventListener: (_event: string, listener: () => void) => listeners.delete(listener),
  };
  vi.stubGlobal(
    "matchMedia",
    vi.fn(() => media),
  );
  show();
  const list = button(messages.time.planner.byDays);
  expect(
    screen.getByText(/^Mar 13.*19, 2028$/, { selector: "header [aria-live=polite]" }),
  ).toBeVisible();
  expect(list).toHaveAttribute("aria-pressed", "true");
  act(() => {
    matches = false;
    listeners.forEach((listener) => listener());
  });
  expect(button(messages.time.planner.week)).toHaveAttribute("aria-pressed", "true");
  fireEvent.click(button(messages.time.planner.dayView));
  expect(await screen.findByRole("region", { name: messages.time.planner.dayGrid })).toBeVisible();
  act(() => {
    matches = true;
    listeners.forEach((listener) => listener());
  });
  expect(button(messages.time.planner.dayView)).toHaveAttribute("aria-pressed", "true");
  expect(localStorage.getItem("time:calendar:view:w:ana")).toBe("day");
  expect(new URLSearchParams(location.search).get("view")).toBe("day");
});

it.each([
  [undefined, "month", messages.time.planner.monthView],
  ["day", "month", messages.time.planner.dayView],
] as const)(
  "prefers a valid deep-linked view over the remembered view",
  async (view, stored, active) => {
    backend();
    localStorage.setItem("time:calendar:view:w:ana", stored);
    show({ view });
    expect(button(active)).toHaveAttribute("aria-pressed", "true");
    expect(await screen.findByText(/0\/0 done/)).toBeVisible();
  },
);

it("dismisses a recognized Calendar callback without removing the planner date or view", () => {
  backend();
  show({ view: "day", calendar: "connected" });
  const calendar = screen.getByRole("dialog", { name: messages.time.googleCalendar.title });
  expect(within(calendar).getByText(messages.time.googleCalendar.feedback.connected)).toBeVisible();
  expect(Object.fromEntries(new URLSearchParams(location.search))).toEqual({
    section: "planner",
    date: today,
    view: "day",
  });
  fireEvent.keyDown(document, { key: "Escape" });
  expect(screen.queryByRole("dialog", { name: messages.time.googleCalendar.title })).toBeNull();
  fireEvent.click(button(messages.time.googleCalendar.title));
  expect(
    within(screen.getByRole("dialog", { name: messages.time.googleCalendar.title })).queryByText(
      messages.time.googleCalendar.feedback.connected,
    ),
  ).not.toBeInTheDocument();
});

it("keeps the saved planner view when a calendar preference belongs to another section", async () => {
  backend();
  localStorage.setItem("time:calendar:view:w:ana", "list");
  show({ section: "tasks", view: "month", calendar: "unrecognized" });
  expect(await screen.findByRole("group", { name: messages.time.planner.days })).toBeVisible();
  expect(button(messages.time.planner.byDays)).toHaveAttribute("aria-pressed", "true");
  expect(screen.queryByRole("dialog")).not.toBeInTheDocument();
  expect(new URLSearchParams(location.search).get("calendar")).toBe("unrecognized");
});

it("does not start Google availability checks or add controls for a guest viewer", async () => {
  backend();
  const network = vi.fn();
  vi.stubGlobal("fetch", network);
  show({
    view: "day",
    data: { ...workspace, me: { ...workspace.me, role: "guest" } },
  });
  expect(await screen.findByRole("region", { name: messages.time.planner.dayGrid })).toBeVisible();
  expect(screen.queryByRole("button", { name: messages.time.googleCalendar.title })).toBeNull();
  expect(screen.queryByRole("button", { name: messages.time.planner.add })).toBeNull();
  expect(network).not.toHaveBeenCalled();
});

it("keeps Google discovery unavailable to an agent with the member role", async () => {
  backend();
  const network = vi.fn();
  vi.stubGlobal("fetch", network);
  show({ view: "day", data: { ...workspace, me: { ...workspace.me, kind: "agent" } } });
  expect(await screen.findByRole("region", { name: messages.time.planner.dayGrid })).toBeVisible();
  expect(
    screen.queryByRole("button", { name: messages.time.googleCalendar.title }),
  ).not.toBeInTheDocument();
  expect(network).not.toHaveBeenCalled();
});

it("requests an older connected Google range and distinguishes connection failure from a clipped result", async () => {
  let result: "failed request" | "provider error" | "ready" = "failed request";
  vi.stubGlobal(
    "fetch",
    vi.fn(async () => Response.json({ enabled: true })),
  );
  const requests = backend({
    respond: ({ endpoint }) => {
      if (endpoint === "time_calendar_list_accounts")
        return Response.json([{ id: "account", status: "active", settings: { backfill_days: 0 } }]);
      if (endpoint === "time_calendar_list_calendars")
        return Response.json([
          {
            id: "calendar",
            account_id: "account",
            state: "active",
            read_enabled: true,
            visible_in_view: true,
          },
        ]);
      if (endpoint === "time_calendar_request_range") {
        if (result === "failed request") return failure("503", 503);
        return Response.json(
          result === "ready"
            ? { status: "ready", clipped: true }
            : { status: "error", clipped: false },
        );
      }
    },
  });
  const day = "2028-03-08";
  show({ view: "day", date: day });
  expect(await screen.findByText(messages.time.googleCalendar.rangeError)).toHaveAttribute(
    "role",
    "alert",
  );
  result = "provider error";
  fireEvent.click(button(messages.time.googleCalendar.rangeRetry));
  expect(await screen.findByText(messages.time.googleCalendar.rangeConnectionError)).toBeVisible();
  result = "ready";
  fireEvent.click(button(messages.time.googleCalendar.rangeRetry));
  expect(await screen.findByText(messages.time.googleCalendar.rangeClipped)).toBeVisible();
  expect(screen.queryByText(messages.time.googleCalendar.rangeConnectionError)).toBeNull();
  expect(requests("time_calendar_request_range")).toEqual([
    { p_workspace_id: "w", p_from: day, p_to: day },
    { p_workspace_id: "w", p_from: day, p_to: day },
    { p_workspace_id: "w", p_from: day, p_to: day },
  ]);
});

it("starts Google range work and recurrence backfill on the first day beyond 90 days", async () => {
  vi.stubGlobal(
    "fetch",
    vi.fn(async () => Response.json({ enabled: true })),
  );
  const plans: TimePlan[] = [];
  const requests = backend({
    plans,
    respond: ({ endpoint }) => {
      switch (endpoint) {
        case "time_calendar_list_accounts":
          return Response.json([
            { id: "account", status: "active", settings: { backfill_days: 0 } },
          ]);
        case "time_calendar_list_calendars":
          return Response.json([
            {
              id: "calendar",
              account_id: "account",
              state: "active",
              read_enabled: true,
              visible_in_view: true,
            },
          ]);
        case "time_calendar_request_range":
          plans.push(
            plan("future", "Future Google meeting", {
              source: "calendar",
              time_mode: "all_day",
              plan_date: "2028-06-14",
            }),
          );
          return Response.json({ status: "ready", clipped: false });
        case "time_backfill_series":
          return Response.json(0);
      }
    },
  });
  show({ view: "day", date: "2028-06-13" });
  expect(await screen.findByRole("region", { name: messages.time.planner.dayGrid })).toBeVisible();
  expect(requests("time_calendar_list_accounts")).toEqual([]);
  expect(requests("time_backfill_series")).toEqual([]);
  fireEvent.click(button(messages.time.planner.followingPeriod));
  const day = within(await screen.findByRole("region", { name: messages.time.planner.dayGrid }));
  expect(await day.findByText("Future Google meeting")).toBeVisible();
  expect(requests("time_calendar_request_range")).toEqual([
    { p_workspace_id: "w", p_from: "2028-06-14", p_to: "2028-06-14" },
  ]);
  expect(requests("time_backfill_series")).toEqual([
    { p_workspace_id: "w", p_through: "2028-06-14" },
  ]);
});

it("stores explicit week and agenda views and navigates to the requested weeks", async () => {
  const requests = backend();
  show({ view: "week" });
  await screen.findByRole("region", { name: messages.time.planner.weekGrid });
  fireEvent.click(button(messages.time.planner.byDays));
  await screen.findByRole("group", { name: messages.time.planner.days });
  await waitFor(() => expect(button(messages.time.planner.byDays)).toBeEnabled());
  expect(button(messages.time.planner.byDays)).toHaveAttribute("aria-pressed", "true");
  expect(localStorage.getItem("time:calendar:view:w:ana")).toBe("list");
  expect(requests("time_save_planner_preferences")).toEqual([
    { p_workspace_id: "w", p_patch: { planner_agenda: "by_day" } },
  ]);
  fireEvent.click(button(messages.time.planner.byDays));
  expect(requests("time_save_planner_preferences")).toHaveLength(1);
  fireEvent.click(button(messages.time.planner.week));
  expect(await screen.findByRole("region", { name: messages.time.planner.weekGrid })).toBeVisible();
  await waitFor(() => expect(button(messages.time.planner.week)).toBeEnabled());
  expect(requests("time_save_planner_preferences").at(-1)).toEqual({
    p_workspace_id: "w",
    p_patch: { planner_agenda: "week_grid" },
  });
  fireEvent.click(button(messages.time.planner.nextWeek));
  expect(new URLSearchParams(location.search).get("date")).toBe("2028-03-22");
  fireEvent.click(button(messages.time.planner.previousWeek));
  expect(new URLSearchParams(location.search).get("date")).toBe(today);
  fireEvent.click(button(messages.time.planner.followingWeek));
  fireEvent.click(button(messages.time.planner.currentWeek));
  expect(Object.fromEntries(new URLSearchParams(location.search))).toEqual({
    section: "planner",
    date: today,
    view: "week",
  });
});

it("caps recurrence backfill on the inclusive future limit and never backfills another member's view", async () => {
  const requests = backend({
    respond: ({ endpoint }) => {
      if (endpoint === "time_backfill_series") return Response.json(0);
      if (endpoint === "time_planner_member_zone") return Response.json("Pacific/Kiritimati");
    },
  });
  show({ view: "week", date: "2029-03-16" });
  await waitFor(() =>
    expect(requests("time_backfill_series")).toEqual([
      { p_workspace_id: "w", p_through: "2029-03-16" },
    ]),
  );
  fireEvent.click(button(messages.time.planner.filters));
  fireEvent.change(select(messages.time.planner.person), { target: { value: peer.id } });
  await waitFor(() =>
    expect(requests("time_planner_member_zone")).toEqual([
      { p_workspace_id: "w", p_member_id: peer.id },
    ]),
  );
  expect(requests("time_backfill_series")).toHaveLength(1);
  expect(screen.queryByRole("button", { name: messages.time.planner.add })).toBeNull();
});

it("keeps Google range requests off until a failed roster lookup is retried successfully", async () => {
  let rosterAvailable = false;
  const roster = Promise.withResolvers<Response>();
  vi.stubGlobal(
    "fetch",
    vi.fn(async () => Response.json({ enabled: true })),
  );
  const requests = backend({
    respond: ({ endpoint }) => {
      if (endpoint === "time_calendar_list_accounts")
        return rosterAvailable ? roster.promise : failure("503", 503);
      if (endpoint === "time_calendar_list_calendars")
        return Response.json([
          {
            id: "calendar",
            account_id: "account",
            state: "active",
            read_enabled: true,
            visible_in_view: true,
          },
        ]);
      if (endpoint === "time_calendar_request_range")
        return Response.json({ status: "outside", clipped: true });
    },
  });
  show({ view: "day", date: "2028-03-08" });
  expect(await screen.findByText(messages.time.googleCalendar.rangeRosterError)).toBeVisible();
  expect(requests("time_calendar_request_range")).toEqual([]);
  rosterAvailable = true;
  fireEvent.click(button(messages.time.googleCalendar.rangeRetry));
  expect(await screen.findByText(messages.time.googleCalendar.rangeLoading)).toBeVisible();
  expect(screen.queryByText(messages.time.googleCalendar.rangeRosterError)).not.toBeInTheDocument();
  expect(screen.queryByText(messages.time.planner.emptyDay)).not.toBeInTheDocument();
  expect(requests("time_calendar_request_range")).toEqual([]);
  roster.resolve(
    Response.json([{ id: "account", status: "active", settings: { backfill_days: 0 } }]),
  );
  expect(await screen.findByText(messages.time.googleCalendar.rangeOutside)).toBeVisible();
  expect(requests("time_calendar_request_range")).toHaveLength(1);
});

it("extends the day list in both directions and clears the extension when changing weeks", async () => {
  const requests = backend({
    plans: [
      plan("earlier", "Earlier meeting", { plan_date: "2028-03-11" }),
      plan("later", "Later meeting", { plan_date: "2028-03-21" }),
    ],
  });
  show({ view: "list" });
  fireEvent.click(
    await screen.findByRole("button", { name: messages.time.planner.loadEarlierDays }),
  );
  expect(await screen.findByText(/Saturday, March 11/)).toBeVisible();
  fireEvent.click(button("Go to Thursday, March 16"));
  expect(button("Go to Thursday, March 16")).toHaveAttribute("aria-pressed", "true");
  expect(screen.getByText(/Saturday, March 11/)).toBeVisible();
  fireEvent.click(button(messages.time.planner.loadLaterDays));
  expect(await screen.findByText(/Tuesday, March 21/)).toBeVisible();
  fireEvent.click(button(messages.time.planner.followingWeek));
  await waitFor(() => {
    expect(requests("time_calendar_range").at(-1)).toMatchObject({
      p_from: "2028-03-20",
      p_to: "2028-03-26",
    });
  });
  expect(screen.queryByText(/Saturday, March 11/)).toBeNull();
  expect(requests("time_calendar_range")).toEqual([
    { p_workspace_id: "w", p_member_id: me.id, p_from: "2028-03-13", p_to: "2028-03-19" },
    { p_workspace_id: "w", p_member_id: me.id, p_from: "2028-03-06", p_to: "2028-03-19" },
    { p_workspace_id: "w", p_member_id: me.id, p_from: "2028-03-06", p_to: "2028-03-26" },
    { p_workspace_id: "w", p_member_id: me.id, p_from: "2028-03-20", p_to: "2028-03-26" },
  ]);
});

it("keeps extended agenda days across layouts until a date in another week opens", async () => {
  const requests = backend({
    plans: [plan("earlier", "Earlier meeting", { plan_date: "2028-03-11" })],
  });
  show({ view: "list" });
  fireEvent.click(
    await screen.findByRole("button", { name: messages.time.planner.loadEarlierDays }),
  );
  expect(await screen.findByText(/Saturday, March 11/)).toBeVisible();
  fireEvent.click(button(messages.time.planner.dayView));
  expect(await screen.findByRole("region", { name: messages.time.planner.dayGrid })).toBeVisible();
  fireEvent.click(button(messages.time.planner.byDays));
  expect(await screen.findByText(/Saturday, March 11/)).toBeVisible();
  await waitFor(() => expect(button(messages.time.planner.monthView)).toBeEnabled());
  fireEvent.click(button(messages.time.planner.monthView));
  const month = within(
    await screen.findByRole("region", { name: messages.time.planner.monthCalendar }),
  );
  fireEvent.click(month.getByRole("button", { name: "Monday, March 20, 2028" }));
  expect(await screen.findByRole("region", { name: messages.time.planner.dayGrid })).toBeVisible();
  const agenda = button(messages.time.planner.byDays);
  await waitFor(() => expect(agenda).toBeEnabled());
  fireEvent.click(agenda);
  expect(agenda).toHaveAttribute("aria-pressed", "true");
  expect(new URLSearchParams(location.search).get("date")).toBe("2028-03-20");
  expect(
    await screen.findByRole("button", { name: "Go to Monday, March 20" }, { timeout: 5000 }),
  ).toHaveAttribute("aria-pressed", "true");
  expect(screen.queryByText(/Saturday, March 11/)).not.toBeInTheDocument();
  expect(requests("time_calendar_range").at(-1)).toEqual({
    p_workspace_id: "w",
    p_member_id: me.id,
    p_from: "2028-03-20",
    p_to: "2028-03-26",
  });
});

it("does not apply planner navigation shortcuts inside a slot editor or with a modifier", async () => {
  const slot = plan("linked", "Initial meeting");
  backend({ plans: [slot] });
  show({ view: "day", initialPlanId: slot.id });
  const title = await screen.findByRole("textbox", { name: "Title" });
  fireEvent.keyDown(title, { key: "ArrowRight" });
  fireEvent.keyDown(title, { key: "3" });
  let params = new URLSearchParams(location.search);
  expect(params.get("date")).toBe(today);
  expect(params.get("view")).toBe("day");
  fireEvent.click(screen.getByRole("button", { name: messages.common.cancel }));
  const calendar = screen.getByRole("region", { name: messages.time.planner.dayHeading });
  fireEvent.keyDown(calendar, { key: "ArrowRight", ctrlKey: true });
  expect(new URLSearchParams(location.search).get("date")).toBe(today);
  fireEvent.keyDown(calendar, { key: "ArrowRight" });
  params = new URLSearchParams(location.search);
  expect(params.get("date")).toBe("2028-03-16");
  expect(params.has("plan")).toBe(false);
  for (const modifier of [{ altKey: true }, { metaKey: true }]) {
    fireEvent.keyDown(calendar, { key: "ArrowLeft", ...modifier });
    expect(new URLSearchParams(location.search).get("date")).toBe("2028-03-16");
  }
  fireEvent.click(button(messages.time.planner.filters));
  const member = select(messages.time.planner.person);
  fireEvent.keyDown(member, { key: "ArrowLeft" });
  expect(new URLSearchParams(location.search).get("date")).toBe("2028-03-16");
  fireEvent.keyDown(member, { key: "Escape" });
  const intercepted = new KeyboardEvent("keydown", {
    key: "ArrowLeft",
    bubbles: true,
    cancelable: true,
  });
  intercepted.preventDefault();
  fireEvent(calendar, intercepted);
  expect(new URLSearchParams(location.search).get("date")).toBe("2028-03-16");
  fireEvent.keyDown(calendar, { key: "ArrowLeft" });
  expect(new URLSearchParams(location.search).get("date")).toBe(today);
});

it("retains settings after a failed save and persists the day goal and hidden weekends on retry", async () => {
  const failedSaves = [failure("503", 503), failure("PT409", 409)];
  const requests = backend({
    respond: ({ endpoint }) =>
      endpoint === "time_save_planner_preferences" ? failedSaves.shift() : undefined,
  });
  const user = show({ view: "week" });
  const grid = within(await screen.findByRole("region", { name: "Week calendar" }));
  expect(grid.getAllByRole("meter", { name: "Day goal" })).toHaveLength(7);
  await user.click(button("Planner settings"));
  const settings = within(screen.getByRole("dialog", { name: "Planner settings" }));
  const minutes = settings.getByRole("spinbutton", { name: "Day goal in minutes" });
  expect(minutes).toHaveValue(240);
  await user.clear(minutes);
  await user.type(minutes, "315");
  const weekends = settings.getByRole("checkbox", { name: "Hide weekend columns" });
  await user.click(weekends);
  await user.click(settings.getByRole("button", { name: "Save" }));
  expect(await settings.findByRole("alert")).toHaveTextContent(
    "Could not save the planner change.",
  );
  expect(minutes).toHaveValue(315);
  expect(weekends).toBeChecked();
  await user.click(settings.getByRole("button", { name: "Save" }));
  await waitFor(() => expect(requests("time_save_planner_preferences")).toHaveLength(2));
  expect(await settings.findByRole("alert")).toHaveTextContent(
    "Could not save the planner change.",
  );
  expect(minutes).toHaveValue(315);
  expect(weekends).toBeChecked();
  await user.click(settings.getByRole("button", { name: "Save" }));
  await waitFor(() => expect(screen.queryByRole("dialog")).not.toBeInTheDocument());
  const meters = grid.getAllByRole("meter", { name: "Day goal" });
  expect(meters).toHaveLength(5);
  expect(meters[0]).toHaveAttribute("aria-valuemax", "315");
  expect(grid.queryByRole("button", { name: "Add slot · 2028-03-18" })).not.toBeInTheDocument();
  expect(localStorage.getItem("time:calendar:hide-weekends:w:ana")).toBe("1");
  expect(requests("time_save_planner_preferences")).toEqual(
    Array(3).fill({ p_workspace_id: "w", p_patch: { goal_minutes: 315 } }),
  );
});

it("filters slots by source, team, project and planner owner", async () => {
  backend({
    plans: [
      plan("draft", null, { kind: "task", task_id: "draft", estimate_minutes: 40 }),
      plan("home-meeting", "Home meeting", { estimate_minutes: 15 }),
      plan("orbit", "Orbit meeting", { team_id: "office", estimate_minutes: 25 }),
      plan("google", "Google meeting", {
        team_id: "office",
        source: "calendar",
        time_mode: "all_day",
      }),
      plan("peer", "Ben's slot", { member_id: peer.id }),
    ],
  });
  show({ view: "week" });
  await screen.findByText("Budget task");
  const projectOptions = openSelect("Project");
  expect(projectOptions.getAllByRole("option").map((option) => option.textContent)).toEqual([
    "All projects",
    "Budget",
  ]);
  chooseOption(projectOptions, "All projects");
  fireEvent.click(sourceButton("Calendar"));
  expect(screen.getByText("Google meeting")).toBeVisible();
  expect(screen.queryByText("Budget task")).not.toBeInTheDocument();
  fireEvent.click(sourceButton("All"));
  fireEvent.click(button("Planner filters"));
  fireEvent.change(select("Team"), { target: { value: "home" } });
  expect(screen.queryByText("Google meeting")).not.toBeInTheDocument();
  expect(screen.queryByText("Orbit meeting")).not.toBeInTheDocument();
  expect(screen.getByText("Home meeting")).toBeVisible();
  fireEvent.keyDown(select("Team"), { key: "Escape" });
  chooseOption(openSelect("Project"), "Budget");
  expect(screen.queryByText("Home meeting")).not.toBeInTheDocument();
  expect(screen.getByText("Week plan · 0/1 done").parentElement).toHaveTextContent("40 min");
  expect(screen.getByRole("button", { name: /^Planner filters/ })).toHaveTextContent(
    /^Planner filters\s*2$/,
  );
  chooseOption(openSelect("Project"), "All projects");
  fireEvent.click(screen.getByRole("button", { name: /^Planner filters/ }));
  fireEvent.change(select("Team"), { target: { value: "" } });
  expect(
    within(select("Whose plan"))
      .getAllByRole("option")
      .map((option) => option.textContent),
  ).toEqual(["My plan", "Ben"]);
  fireEvent.change(select("Whose plan"), { target: { value: "ben" } });
  expect(await screen.findByText("Ben's slot", { exact: true })).toBeVisible();
  expect(screen.queryByRole("button", { name: "Add slot" })).not.toBeInTheDocument();
  expect(screen.queryByRole("meter", { name: "Day goal" })).not.toBeInTheDocument();
});

it("keeps the active source filter clearable when a teammate has only Orbit slots", async () => {
  backend({
    plans: [
      plan("google", "My Google event", { source: "calendar", time_mode: "all_day" }),
      plan("peer", "Ben's Orbit meeting", { member_id: peer.id }),
    ],
  });
  show({ view: "week" });
  expect(await screen.findByText("My Google event")).toBeVisible();
  const filters = button("Planner filters");
  fireEvent.click(filters);
  fireEvent.click(sourceButton("Calendar"));
  fireEvent.change(select("Whose plan"), { target: { value: peer.id } });
  await waitFor(() => expect(screen.queryByText("My Google event")).not.toBeInTheDocument());
  expect(await screen.findByRole("region", { name: messages.time.planner.weekGrid })).toBeVisible();
  expect(sourceButton("Calendar")).toHaveAttribute("aria-pressed", "true");
  expect(filters).toHaveTextContent(/^Planner filters\s*2$/);
  expect(screen.queryByText("Ben's Orbit meeting")).not.toBeInTheDocument();
  fireEvent.click(sourceButton("All"));
  expect(screen.getByText("Ben's Orbit meeting")).toBeVisible();
  expect(filters).toHaveTextContent(/^Planner filters\s*1$/);
  expect(sourceButton("Calendar")).toHaveAttribute("aria-pressed", "false");
});

it("keeps seven days visible and highlights a slot added to a collapsed day", async () => {
  const plans = [plan("today", "Today meeting", { estimate_minutes: 75 })];
  const requests = backend({
    plans,
    respond: ({ endpoint, fields }) => {
      if (endpoint !== "time_create_plan") return;
      const { plan_date, title } = fields.p_fields as { plan_date: string; title: string };
      const created = plan("new", title, { plan_date });
      plans.push(created);
      return Response.json(created);
    },
  });
  show({ view: "list" });
  await screen.findByRole("button", { name: "Today meeting" });
  const monday = button("Monday, March 13");
  expect(monday).toHaveAttribute("aria-expanded", "false");
  expect(button("Wednesday, March 15")).toHaveAttribute("aria-expanded", "true");
  expect(button("Sunday, March 19")).toHaveAttribute("aria-expanded", "true");
  expect(monday).toHaveTextContent("0/0");
  expect(screen.getAllByRole("heading", { level: 3, name: /March/ })).toHaveLength(7);

  fireEvent.click(button("Add slot on Monday, March 13"));
  const dialog = within(await screen.findByRole("dialog", { name: "Add slot" }));
  expect(dialog.getByLabelText("Date", { exact: true })).toHaveValue("2028-03-13");
  fireEvent.click(dialog.getByRole("button", { name: "Cancel" }));
  expect(monday).toHaveAttribute("aria-expanded", "false");
  expect(requests("time_create_plan")).toEqual([]);
  fireEvent.click(button("Add slot on Monday, March 13"));
  const editor = within(await screen.findByRole("dialog", { name: "Add slot" }));
  fireEvent.change(editor.getByRole("combobox", { name: messages.time.planner.slotType }), {
    target: { value: "meeting" },
  });
  fireEvent.change(editor.getByRole("textbox", { name: messages.time.planner.slotTitle }), {
    target: { value: "Monday review" },
  });
  fireEvent.click(editor.getByRole("button", { name: messages.time.planner.save }));
  expect(requests("time_create_plan")).toEqual([]);
  fireEvent.click(editor.getByRole("button", { name: messages.time.planner.saveAnyway }));
  const created = await screen.findByRole("button", { name: "Monday review" });
  expect(created.closest("li")).toHaveClass("bg-teal-50");
  expect(monday).toHaveAttribute("aria-expanded", "true");
  expect(monday).toHaveTextContent("0/1");
  expect(requests("time_create_plan")).toHaveLength(1);
});

it("keeps the weekly goals date range visible when collapsed", async () => {
  backend();
  show({ view: "list" });
  const goals = within(await screen.findByRole("region", { name: "Weekly goals" }));
  const goalToggle = goals.getByRole("button", { name: /Weekly goals/ });
  expect(goalToggle).toHaveTextContent(/Mar.*13.*19/);
  fireEvent.click(goalToggle);
  expect(goalToggle).toHaveAttribute("aria-expanded", "false");
  expect(goalToggle).toHaveTextContent(/Mar.*13.*19/);
});

it("finds an unscheduled task by key and prefills the slot editor", async () => {
  backend();
  show({ view: "list" });
  fireEvent.click(await screen.findByRole("button", { name: "Add to plan" }));
  const panel = within(screen.getByRole("dialog", { name: "Add to plan" }));
  fireEvent.change(panel.getByRole("searchbox"), { target: { value: "home-42" } });
  fireEvent.click(panel.getByRole("button", { name: "Add Budget task to the plan" }));
  const editor = within(await screen.findByRole("dialog", { name: "Add slot" }));
  expect(editor.getByLabelText("Date", { exact: true })).toHaveValue(today);
  expect(editor.getByText("HOME-42 · Budget task", { exact: true })).toBeVisible();
});

it("moves slots directly on a workday and asks for confirmation when dropping past the task due date", async () => {
  const draft = plan("draft", null, { kind: "task", task_id: "draft" });
  const requests = backend({ plans: [draft] });
  const user = show({ view: "list" });
  const card = await screen.findByRole("button", { name: "Budget task" });
  const payload = new Map<string, string>();
  const transfer = {
    effectAllowed: "none",
    setData: (key: string, value: string) => payload.set(key, value),
    getData: (key: string) => payload.get(key) ?? "",
  };
  fireEvent.dragStart(card, { dataTransfer: transfer });
  expect(transfer.effectAllowed).toBe("move");
  expect([...payload]).toEqual([["application/x-orbit-plan", "draft"]]);
  fireEvent.drop(button("Wednesday, March 15"), { dataTransfer: transfer });
  expect(requests("time_apply_plan_action")).toEqual([]);

  fireEvent.drop(button("Thursday, March 16"), { dataTransfer: transfer });
  await user.click(button("Go to Thursday, March 16"));
  const list = within(await screen.findByRole("list", { name: "Day plan" }));
  expect(list.getByRole("button", { name: "Budget task" })).toBeVisible();
  expect(requests("time_apply_plan_action")).toEqual([
    {
      p_workspace_id: "w",
      p_plan_id: draft.id,
      p_expected_revision: 5,
      p_action: { type: "move", plan_date: "2028-03-16" },
    },
  ]);
  expect(screen.queryByText(messages.time.planner.removed)).not.toBeInTheDocument();

  fireEvent.dragStart(list.getByRole("button", { name: "Budget task" }), {
    dataTransfer: transfer,
  });
  fireEvent.drop(button("Saturday, March 18"), { dataTransfer: transfer });
  const dialog = within(await screen.findByRole("dialog", { name: "Move to a day" }));
  expect(
    await dialog.findByText("This slot is after the task’s due date.", { exact: true }),
  ).toBeVisible();
  expect(
    dialog.getByText("The selected day is outside the workweek.", { exact: true }),
  ).toBeVisible();
  expect(requests("time_apply_plan_action")).toHaveLength(1);
  await user.click(dialog.getByRole("button", { name: "Move to a day" }));
  await user.click(dialog.getByRole("button", { name: "Save anyway" }));
  await waitFor(() => expect(screen.queryByRole("dialog")).not.toBeInTheDocument());
  expect(new URLSearchParams(window.location.search).get("date")).toBe("2028-03-18");
  expect(requests("time_apply_plan_action").at(-1)).toEqual({
    p_workspace_id: "w",
    p_plan_id: draft.id,
    p_expected_revision: 6,
    p_action: { type: "move", plan_date: "2028-03-18" },
  });
});

it.each([
  ["today", "2028-03-16", today, "Wednesday, March 15"],
  ["the due date", today, "2028-03-17", "Friday, March 17"],
] as const)("moves a task directly onto %s", async (_label, from, date, label) => {
  const entry = plan("draft", null, { kind: "task", task_id: "draft", plan_date: from });
  const requests = backend({ plans: [entry] });
  show({ view: "list", date: from });
  await screen.findByRole("button", { name: "Budget task" });
  fireEvent.drop(button(label), { dataTransfer: planTransfer("removed") });
  expect(screen.queryByRole("dialog")).not.toBeInTheDocument();
  expect(requests("time_apply_plan_action")).toEqual([]);
  fireEvent.drop(button(label), { dataTransfer: planTransfer(entry.id) });
  await waitFor(() =>
    expect(requests("time_apply_plan_action")).toEqual([
      {
        p_workspace_id: "w",
        p_plan_id: entry.id,
        p_expected_revision: 5,
        p_action: { type: "move", plan_date: date },
      },
    ]),
  );
  const destination = within(button(label).closest("section")!);
  const list = within(
    await destination.findByRole("list", { name: messages.time.planner.daySlots }),
  );
  expect(list.getByRole("button", { name: "Budget task" })).toBeVisible();
  expect(button(label)).toHaveAttribute("aria-expanded", "true");
  expect(screen.queryByRole("dialog")).not.toBeInTheDocument();
});

it("reorders only editable slots in the day list and switches the accessible sort controls", async () => {
  const requests = backend({
    plans: [
      plan("first", "First meeting", { sort_order: 0, priority_override: 3 }),
      plan("calendar", "Read-only meeting", {
        sort_order: 1,
        source: "calendar",
        is_read_only: true,
        calendar: {
          link_id: "event",
          calendar_id: "calendar",
          state: "read_only",
          can_write: false,
          visible_in_view: true,
        },
      }),
      plan("second", "Second meeting", { sort_order: 2, priority_override: 1 }),
      plan("next-day", "Tomorrow's meeting", {
        plan_date: "2028-03-16",
        sort_order: 3,
      }),
    ],
  });
  show({ view: "list" });
  const firstMeeting = await screen.findByRole("button", { name: "First meeting" });
  const dayList = within(firstMeeting.closest("ul")!);
  const openActions = (title: string) =>
    fireEvent.keyDown(dayList.getByRole("button", { name: `Actions for ${title}` }), {
      key: "Enter",
    });
  const titles = () =>
    dayList
      .getAllByRole("button", { name: /^(First|Second) meeting$/ })
      .map((node) => node.textContent);
  expect(titles()).toEqual(["First meeting", "Second meeting"]);
  openActions("First meeting");
  fireEvent.click(screen.getByRole("menuitem", { name: "Move up" }));
  expect(requests("time_reorder_plans")).toEqual([]);
  expect(titles()).toEqual(["First meeting", "Second meeting"]);
  openActions("Second meeting");
  fireEvent.click(screen.getByRole("menuitem", { name: "Move up" }));
  await waitFor(() => expect(titles()).toEqual(["Second meeting", "First meeting"]));
  expect(requests("time_reorder_plans")).toEqual([
    {
      p_workspace_id: "w",
      p_member_id: me.id,
      p_plan_date: today,
      p_items: [
        { id: "second", revision: 5 },
        { id: "first", revision: 5 },
      ],
    },
  ]);
  chooseOption(openSelect("Day order"), messages.time.planner.sorts.priority);
  await waitFor(() =>
    expect(select("Day order")).toHaveTextContent(messages.time.planner.sorts.priority),
  );
  expect(screen.getByRole("button", { name: /^Planner filters/ })).toHaveTextContent(
    /^Planner filters\s*1$/,
  );
  expect(requests("time_save_planner_preferences")).toEqual([
    { p_workspace_id: "w", p_patch: { planner_sort: "priority" } },
  ]);
  openActions("First meeting");
  expect(screen.queryByRole("menuitem", { name: "Move up" })).not.toBeInTheDocument();
  expect(screen.getByRole("menuitem", { name: "Edit slot" })).toBeVisible();
});

it("keeps a removed meeting in period trash and restores it using its updated revision", async () => {
  const request = backend({
    plans: [
      plan("meeting", "Roadmap review"),
      plan("other-week", "Older meeting", { plan_date: "2028-03-08", deleted_at: today }),
    ],
  });
  const user = show({ view: "week" });
  await user.click(await screen.findByRole("button", { name: "Actions for Roadmap review" }));
  await user.click(screen.getByRole("menuitem", { name: "Move slot to trash" }));
  const notice = await screen.findByText("Slot moved to planner trash.", { exact: true });
  expect(notice).toHaveAttribute("role", "status");
  expect(screen.queryByRole("button", { name: "Roadmap review" })).not.toBeInTheDocument();
  await user.click(button("Planner trash"));
  const trash = within(screen.getByRole("dialog", { name: "Planner trash" }));
  expect(await trash.findByText("Roadmap review", { exact: true })).toBeVisible();
  expect(trash.getByText(today, { exact: true })).toBeVisible();
  expect(trash.queryByText("Older meeting", { exact: true })).not.toBeInTheDocument();
  await user.click(trash.getByRole("button", { name: "Restore" }));
  expect(await trash.findByText("No removed slots in this period.", { exact: true })).toBeVisible();
  await user.click(trash.getByRole("button", { name: "Close" }));
  expect(await screen.findByRole("button", { name: "Roadmap review" })).toBeVisible();
  expect(request("time_apply_plan_action")).toEqual([
    {
      p_workspace_id: "w",
      p_plan_id: "meeting",
      p_expected_revision: 5,
      p_action: { type: "trash" },
    },
    {
      p_workspace_id: "w",
      p_plan_id: "meeting",
      p_expected_revision: 6,
      p_action: { type: "restore" },
    },
  ]);
});

it("opens a linked slot once and uses keyboard shortcuts to switch periods after dismissal", async () => {
  backend({ plans: [plan("linked", "Linked review")] });
  const user = show({ view: "day", initialPlanId: "linked" });
  const dialog = within(await screen.findByRole("dialog", { name: "Edit slot" }));
  expect(await dialog.findByRole("textbox", { name: "Title" })).toHaveValue("Linked review");
  await user.keyboard("{Escape}");
  const navigation = within(screen.getByRole("group", { name: "Calendar navigation" }));
  const current = navigation.getByRole("button", { name: "Today" });
  current.focus();
  await user.keyboard("{ArrowRight}");
  expect(new URLSearchParams(window.location.search).get("date")).toBe("2028-03-16");
  expect(new URLSearchParams(window.location.search).has("plan")).toBe(false);
  await user.keyboard("t");
  expect(new URLSearchParams(window.location.search).get("date")).toBe(today);
  expect(screen.queryByRole("dialog", { name: "Edit slot" })).not.toBeInTheDocument();
  await user.keyboard("3");
  expect(await screen.findByRole("region", { name: "Month calendar" })).toBeVisible();
  expect(new URLSearchParams(window.location.search).get("view")).toBe("month");
  expect(localStorage.getItem("time:calendar:view:w:ana")).toBe("month");
});

it.each(["save", "discardDraft"] as const)(
  "keeps an edited slot in its original period until choosing %s",
  async (decision) => {
    const text = messages.time.planner;
    const requests = backend({ plans: [plan("review", "Architecture review")] });
    const user = show({ view: "day" });
    const grid = within(await screen.findByRole("region", { name: text.dayGrid }));
    await user.click(grid.getByRole("button", { name: "Architecture review" }));
    const editor = within(await screen.findByRole("dialog", { name: text.edit }));
    const title = await editor.findByRole("textbox", { name: text.slotTitle });
    await user.clear(title);
    await user.type(title, "Revised architecture review");
    const navigate = async () => {
      editor.getByRole("button", { name: messages.common.cancel }).focus();
      await user.keyboard("{ArrowRight}");
      expect(editor.getByRole("status")).toHaveTextContent(text.navigateDraft);
      expect(new URLSearchParams(location.search).get("date")).toBe(today);
    };
    await navigate();
    await user.click(editor.getByRole("button", { name: text.stayInEditor }));
    expect(editor.queryByText(text.navigateDraft)).not.toBeInTheDocument();
    expect(title).toHaveValue("Revised architecture review");
    expect(requests("time_apply_plan_action")).toEqual([]);
    await navigate();
    await user.click(editor.getByRole("button", { name: text[decision] }));
    await waitFor(() => {
      expect(new URLSearchParams(location.search).get("date")).toBe("2028-03-16");
      expect(screen.queryByRole("dialog", { name: text.edit })).not.toBeInTheDocument();
    });
    expect(requests("time_apply_plan_action")).toEqual(
      decision === "save"
        ? [
            expect.objectContaining({
              p_plan_id: "review",
              p_action: expect.objectContaining({
                type: "update",
                title: "Revised architecture review",
                plan_date: today,
              }),
            }),
          ]
        : [],
    );
  },
);

it("renders both parts of an overnight Orbit slot and assigns planned time to its start day", async () => {
  backend({
    plans: [
      plan("overnight", "Night shift", {
        time_mode: "timed",
        starts_at: `${today}T23:30:00Z`,
        duration_minutes: 60,
      }),
    ],
  });
  show({ view: "week" });
  const grid = within(await screen.findByRole("region", { name: messages.time.planner.weekGrid }));
  const parts = grid.getAllByRole("button", { name: "Night shift" });
  expect(parts).toHaveLength(2);
  for (const part of parts) {
    const segment = part.closest<HTMLElement>("[data-plan-id]")!;
    expect(segment).toHaveAttribute("data-plan-id", "overnight");
    expect(
      within(segment).getByRole("img", { name: messages.time.planner.continues }),
    ).toBeVisible();
  }
  const workloads = grid.getAllByRole("meter");
  expect(workloads[2]).toHaveAttribute("aria-valuenow", "60");
  expect(workloads[3]).toHaveAttribute("aria-valuenow", "0");
  const summary = within(screen.getByRole("status"));
  expect(summary.getByText("Week plan · 0/1 done", { exact: true })).toBeVisible();
  expect(summary.getByText("1 hr", { exact: true })).toBeVisible();
});

it("reports only the current period's work while rendering adjacent month cells", async () => {
  const request = backend({
    plans: [
      plan("previous", "February review", { plan_date: "2028-02-29", estimate_minutes: 80 }),
      plan("start", "March kickoff", {
        plan_date: "2028-03-01",
        estimate_minutes: 30,
        completed_at: today,
      }),
      plan("end", "March wrap-up", { plan_date: "2028-03-31" }),
      plan("next", "April review", { plan_date: "2028-04-01", estimate_minutes: 120 }),
    ],
  });
  const planner = messages.time.planner;
  show({ view: "month" });
  const month = within(await screen.findByRole("region", { name: planner.monthCalendar }));
  expect(month.getByText("February review")).toBeVisible();
  expect(month.getByText("April review")).toBeVisible();
  const monthProgress = screen.getByRole("button", { name: /Month plan · 1\/2 done/ });
  expect(within(monthProgress).getByText("30 min", { exact: true })).toBeVisible();
  fireEvent.click(monthProgress);
  expect(screen.getByText("1 without an estimate", { exact: true })).toBeVisible();
  expect(screen.getByText("March 2028", { exact: true })).toHaveAttribute("aria-live", "polite");
  expect(request("time_calendar_range")[0]).toMatchObject({
    p_member_id: me.id,
    p_from: "2028-02-28",
    p_to: "2028-04-09",
  });
  fireEvent.click(month.getByRole("button", { name: "Friday, March 31, 2028" }));
  const day = within(await screen.findByRole("region", { name: planner.dayGrid }));
  expect(day.getByRole("button", { name: "March wrap-up" })).toBeVisible();
  expect(day.queryByRole("button", { name: /February|kickoff|April/ })).not.toBeInTheDocument();
  const dayProgress = screen.getByRole("button", { name: /Day plan · 0\/1 done/ });
  expect(within(dayProgress).getByText("0 min", { exact: true })).toBeVisible();
  expect(screen.getByText("1 without an estimate", { exact: true })).toBeVisible();
  expect(Object.fromEntries(new URLSearchParams(location.search))).toEqual({
    section: "planner",
    date: "2028-03-31",
    view: "day",
  });
  expect(request("time_save_planner_preferences")).toEqual([]);
});

it.each([
  ["2028-06-13", undefined],
  ["2028-06-14", "2028-06-14"],
  ["2029-03-17", undefined],
] as const)("applies the recurrence backfill boundaries for %s", async (day, through) => {
  const requests = backend({
    respond: ({ endpoint }) =>
      endpoint === "time_backfill_series" ? failure("503", 503) : undefined,
  });
  show({ date: day, view: "day" });
  await screen.findByRole("region", { name: messages.time.planner.dayGrid });
  if (through) {
    expect(await screen.findByRole("alert")).toHaveTextContent(messages.time.repeat.backfillError);
    expect(requests("time_backfill_series")).toEqual([{ p_workspace_id: "w", p_through: through }]);
  } else {
    expect(requests("time_backfill_series")).toEqual([]);
    expect(screen.queryByRole("alert")).not.toBeInTheDocument();
  }
});

it("uses the selected member's current day across the international date line", async () => {
  const requests = backend({
    plans: [plan("peer", "Ben's slot", { member_id: peer.id, plan_date: "2028-03-16" })],
    respond: ({ endpoint }) =>
      endpoint === "time_planner_member_zone" ? Response.json("Pacific/Kiritimati") : undefined,
  });
  show({ view: "day" });
  const ownGrid = await screen.findByRole("region", { name: messages.time.planner.dayGrid });
  expect(ownGrid.querySelector(".border-teal-600")).toHaveStyle({ top: "50%" });
  fireEvent.click(button("Planner filters"));
  fireEvent.change(select("Whose plan"), { target: { value: peer.id } });
  await waitFor(() =>
    expect(requests("time_planner_member_zone")).toEqual([
      { p_workspace_id: "w", p_member_id: peer.id },
    ]),
  );
  fireEvent.keyDown(select("Whose plan"), { key: "Escape" });
  await waitFor(() => {
    fireEvent.click(button("Today"));
    expect(new URLSearchParams(location.search).get("date")).toBe("2028-03-16");
  });
  const peerGrid = await screen.findByRole("region", { name: messages.time.planner.dayGrid });
  const day = within(peerGrid);
  expect(await day.findByText("Ben's slot")).toBeVisible();
  expect(peerGrid.querySelector(".border-teal-600")).toHaveStyle({ top: `${(120 / 1440) * 100}%` });
  expect(day.getByRole("heading", { name: /16/ })).toHaveAttribute("aria-current", "date");
  expect(day.queryByRole("meter")).not.toBeInTheDocument();
});

it.each(["time_planner_preferences", "time_calendar_range", "time_tasks", "time_projects"])(
  "refreshes the planner data after a failed %s read",
  async (failedEndpoint) => {
    let available = false;
    const requests = backend({
      plans: [plan("meeting", "Roadmap review")],
      respond: ({ endpoint }) =>
        endpoint === failedEndpoint && !available ? failure("503", 503) : undefined,
    });
    show({ view: "day" });
    expect(await screen.findByRole("alert")).toHaveTextContent(messages.time.planner.loadError);
    expect(
      screen.queryByRole("region", { name: messages.time.planner.dayGrid }),
    ).not.toBeInTheDocument();
    available = true;
    fireEvent.click(button(messages.common.retry));
    const day = within(await screen.findByRole("region", { name: messages.time.planner.dayGrid }));
    expect(day.getByRole("button", { name: "Roadmap review" })).toBeVisible();
    expect(screen.queryByRole("alert")).not.toBeInTheDocument();
    for (const endpoint of [
      "time_calendar_range",
      "time_tasks",
      "time_projects",
      "time_planner_preferences",
    ])
      expect(requests(endpoint)).toHaveLength(2);
  },
);

it("loads slot resize controls with the grid and reports a stale resize without moving the slot", async () => {
  const loading = Promise.withResolvers<Response>();
  const write = Promise.withResolvers<Response>();
  const slot = plan("timed", "Timed slot", {
    time_mode: "timed",
    starts_at: `${today}T09:00:00Z`,
    duration_minutes: 60,
  });
  let awaitingInitialPlans = true;
  const requests = backend({
    plans: [slot],
    respond: ({ endpoint }) => {
      if (endpoint === "time_calendar_range" && awaitingInitialPlans) return loading.promise;
      if (endpoint === "time_apply_plan_action") return write.promise;
    },
  });
  show({ view: "day" });
  const startName = "Adjust start of Timed slot";
  expect(screen.getByText(messages.common.loading)).toBeVisible();
  expect(screen.queryByRole("button", { name: startName })).not.toBeInTheDocument();
  awaitingInitialPlans = false;
  loading.resolve(Response.json([slot]));
  const start = await screen.findByRole("button", { name: startName });
  fireEvent.keyDown(start, { key: "ArrowUp" });
  await waitFor(() =>
    expect(requests("time_apply_plan_action")).toEqual([
      {
        p_workspace_id: "w",
        p_plan_id: slot.id,
        p_expected_revision: slot.revision,
        p_action: {
          type: "update",
          plan_date: today,
          time_mode: "timed",
          start_time: "08:45",
          duration_minutes: 75,
        },
      },
    ]),
  );
  expect(screen.queryByRole("button", { name: startName })).not.toBeInTheDocument();
  write.resolve(failure("PT409", 409));
  expect(await screen.findByRole("alert")).toHaveTextContent(messages.time.planner.stale);
  const grid = within(screen.getByRole("region", { name: messages.time.planner.dayGrid }));
  expect(grid.getByRole("button", { name: slot.title! })).toHaveAccessibleDescription(
    "09:00–10:00",
  );
  expect(grid.getByRole("button", { name: startName })).toBeVisible();
});

it("extends a timed slot to midnight while keeping the original start time", async () => {
  const slot = plan("late", "Late slot", {
    time_mode: "timed",
    starts_at: `${today}T23:00:00Z`,
    duration_minutes: 45,
  });
  const requests = backend({ plans: [slot] });
  show({ view: "day" });
  fireEvent.keyDown(await screen.findByRole("button", { name: "Adjust end of Late slot" }), {
    key: "ArrowDown",
  });
  await waitFor(() =>
    expect(requests("time_apply_plan_action")).toEqual([
      {
        p_workspace_id: "w",
        p_plan_id: slot.id,
        p_expected_revision: 5,
        p_action: {
          type: "update",
          plan_date: today,
          time_mode: "timed",
          start_time: "23:00",
          duration_minutes: 60,
        },
      },
    ]),
  );
});

it.each([
  ["09:00", 15, "end", "09:00", 1],
  ["00:15", 1425, "start", "00:00", 1440],
] as const)(
  "persists the safe duration limit of a slot at %s",
  async (clock, duration, edge, start, minutes) => {
    const slot = plan("boundary", "Boundary slot", {
      time_mode: "timed",
      starts_at: `${today}T${clock}:00Z`,
      duration_minutes: duration,
    });
    const revision = slot.revision;
    const requests = backend({ plans: [slot] });
    show({ view: "day" });
    const handle = await screen.findByRole("button", { name: `Adjust ${edge} of Boundary slot` });
    fireEvent.keyDown(handle, { key: "ArrowUp" });
    await waitFor(() =>
      expect(requests("time_apply_plan_action")).toEqual([
        {
          p_workspace_id: "w",
          p_plan_id: slot.id,
          p_expected_revision: revision,
          p_action: {
            type: "update",
            plan_date: today,
            time_mode: "timed",
            start_time: start,
            duration_minutes: minutes,
          },
        },
      ]),
    );
    expect(screen.queryByRole("alert")).not.toBeInTheDocument();
  },
);

it.each([
  {
    day: "2028-03-12",
    zone: "America/New_York",
    start: "06:45",
    duration: 60,
    handle: "start",
    error: messages.time.planner.invalidTime,
  },
  {
    day: today,
    zone: "UTC",
    start: "23:45",
    duration: 1440,
    handle: "end",
    error: messages.time.planner.invalidDuration,
  },
])(
  "avoids a resize write for an invalid $handle",
  async ({ day, zone, start, duration, handle, error }) => {
    const requests = backend({
      plans: [
        plan("timed", "Timed slot", {
          plan_date: day,
          time_mode: "timed",
          time_zone: zone,
          starts_at: `${day}T${start}:00Z`,
          duration_minutes: duration,
        }),
      ],
    });
    show({ date: day, view: "week" });
    fireEvent.keyDown(
      await screen.findByRole("button", { name: `Adjust ${handle} of Timed slot` }),
      {
        key: "ArrowDown",
      },
    );
    expect(screen.getByRole("alert")).toHaveTextContent(error);
    expect(requests("time_apply_plan_action")).toEqual([]);
  },
);

it("protects the running slot from resizing or moving without locking a finished slot", async () => {
  const active = plan("active", "Running slot", {
    time_mode: "timed",
    starts_at: `${today}T09:00:00Z`,
    duration_minutes: 60,
  });
  const finished = plan("finished", "Finished slot", {
    time_mode: "timed",
    starts_at: `${today}T11:00:00Z`,
    duration_minutes: 60,
  });
  vi.spyOn(trackingTimer, "useTrackingTimer").mockReturnValue({
    query: {
      data: {
        state: { status: "running" },
        sessions: [
          { plan_id: active.id, finished_at: null },
          { plan_id: finished.id, finished_at: `${today}T12:00:00Z` },
        ],
      },
    },
  } as unknown as ReturnType<typeof trackingTimer.useTrackingTimer>);
  const requests = backend({ plans: [active, finished] });
  show({ view: "week" });
  const activeTitle = await screen.findByRole("button", { name: "Running slot" });
  const activeCard = activeTitle.closest<HTMLElement>("[data-plan-id]")!;
  expect(activeCard).toHaveAttribute("draggable", "false");
  expect(
    screen.queryByRole("button", { name: "Adjust start of Running slot" }),
  ).not.toBeInTheDocument();
  expect(screen.getByRole("button", { name: "Adjust start of Finished slot" })).toBeVisible();
  const following = screen.getByRole("heading", { name: /16 Thu/ });
  fireEvent.keyDown(within(activeCard).getByRole("button", { name: "Actions for Running slot" }), {
    key: "Enter",
  });
  expect(screen.getByRole("menuitem", { name: "Edit slot" })).toBeVisible();
  expect(screen.queryByRole("menuitem", { name: "Move to a day" })).not.toBeInTheDocument();
  const transfer = { setData: vi.fn(), ...planTransfer(active.id) };
  await act(async () => {
    fireEvent.dragStart(activeCard, { dataTransfer: transfer });
    fireEvent.drop(following, { dataTransfer: transfer });
  });
  expect(transfer.setData).not.toHaveBeenCalled();
  expect(requests("time_apply_plan_action")).toEqual([]);
});

it("keeps the day calendar in a loading state until the task catalog arrives", async () => {
  const tasks = Promise.withResolvers<Response>();
  const requests = backend({
    plans: [plan("draft", null, { kind: "task", task_id: "draft" })],
    respond: ({ endpoint }) => (endpoint === "time_tasks" ? tasks.promise : undefined),
  });
  show({ view: "day" });
  await waitFor(() => expect(requests("time_tasks")).toEqual([{}]));
  expect(screen.getByText(messages.common.loading)).toHaveAttribute("role", "status");
  expect(
    screen.queryByRole("region", { name: messages.time.planner.dayGrid }),
  ).not.toBeInTheDocument();
  tasks.resolve(Response.json([{ id: "draft", title: "Budget task", team_id: team.id }]));
  const calendar = within(
    await screen.findByRole("region", { name: messages.time.planner.dayGrid }),
  );
  expect(calendar.getByRole("button", { name: "Budget task" })).toBeVisible();
  expect(screen.queryByText(messages.common.loading)).not.toBeInTheDocument();
});

it("skips Google range work until the view includes calendar events outside the ordinary window", async () => {
  const request = backend({
    plans: [plan("google", "Google meeting", { source: "calendar", time_mode: "all_day" })],
    respond: ({ endpoint }) => {
      if (endpoint === "time_calendar_list_accounts")
        return Response.json([{ id: "account", status: "active", settings: { backfill_days: 0 } }]);
      if (endpoint === "time_calendar_list_calendars")
        return Response.json([
          {
            id: "calendar",
            account_id: "account",
            state: "active",
            read_enabled: true,
            visible_in_view: true,
          },
        ]);
      if (endpoint === "time_calendar_request_range")
        return Response.json({ status: "outside", clipped: false });
    },
  });
  vi.stubGlobal(
    "fetch",
    vi.fn(async () => Response.json({ enabled: true })),
  );
  show({ view: "day" });
  await screen.findByRole("region", { name: messages.time.planner.dayGrid });
  expect(request("time_calendar_list_accounts")).toEqual([]);
  const filters = button("Planner filters");
  fireEvent.click(sourceButton("Orbit"));
  expect(filters).toHaveTextContent("Planner filters1");
  fireEvent.click(button("Previous period"));
  await waitFor(() =>
    expect(request("time_calendar_range").at(-1)).toMatchObject({
      p_from: "2028-03-14",
      p_to: "2028-03-14",
    }),
  );
  expect(request("time_calendar_list_accounts")).toEqual([]);
  expect(request("time_calendar_request_range")).toEqual([]);
  expect(screen.getByText("No slots match these filters.")).toBeVisible();

  chooseOption(openSelect("Project"), "Budget");
  expect(filters).toHaveTextContent("Planner filters2");
  fireEvent.click(sourceButton("Calendar"));
  expect(request("time_calendar_list_accounts")).toEqual([]);
  chooseOption(openSelect("Project"), "All projects");
  expect(await screen.findByText(messages.time.googleCalendar.rangeOutside)).toBeVisible();
  expect(screen.queryByText("No slots match these filters.")).not.toBeInTheDocument();
  expect(request("time_calendar_request_range")).toEqual([
    { p_workspace_id: "w", p_from: "2028-03-14", p_to: "2028-03-14" },
  ]);
});

it("keeps slot writes scoped while a move is pending and reports a stale revision", async () => {
  const write = Promise.withResolvers<Response>();
  const request = backend({
    plans: [
      plan("meeting", "Roadmap review"),
      plan("locked", "Locked review", { is_read_only: true }),
    ],
    respond: ({ endpoint }) => (endpoint === "time_apply_plan_action" ? write.promise : undefined),
  });
  show({ view: "list" });
  const editable = await screen.findByRole("button", { name: "Roadmap review" });
  const setData = vi.fn();
  const transfer = {
    setData,
    getData: vi.fn(planTransfer("locked").getData),
    effectAllowed: "none",
  };
  fireEvent.dragStart(screen.getByText("Locked review"), { dataTransfer: transfer });
  fireEvent.drop(button("Thursday, March 16"), { dataTransfer: transfer });
  expect(request("time_apply_plan_action")).toEqual([]);
  expect(setData).not.toHaveBeenCalled();

  transfer.getData.mockImplementation(planTransfer("meeting").getData);
  fireEvent.dragStart(editable, { dataTransfer: transfer });
  fireEvent.drop(button("Thursday, March 16"), { dataTransfer: transfer });
  await waitFor(() =>
    expect(request("time_apply_plan_action")).toEqual([
      {
        p_workspace_id: "w",
        p_plan_id: "meeting",
        p_expected_revision: 5,
        p_action: { type: "move", plan_date: "2028-03-16" },
      },
    ]),
  );
  expect(button("Week")).toBeDisabled();
  fireEvent.keyDown(screen.getByRole("region", { name: messages.time.planner.weekHeading }), {
    key: "1",
  });
  expect(new URLSearchParams(location.search).get("view")).toBe("list");
  expect(button(messages.time.planner.byDays)).toHaveAttribute("aria-pressed", "true");
  expect(request("time_save_planner_preferences")).toEqual([]);
  setData.mockClear();
  fireEvent.dragStart(editable, { dataTransfer: transfer });
  fireEvent.drop(button("Friday, March 17"), { dataTransfer: transfer });
  expect(setData).not.toHaveBeenCalled();
  expect(request("time_apply_plan_action")).toHaveLength(1);
  write.resolve(failure("PT409", 409));
  expect(await screen.findByRole("alert")).toHaveTextContent(messages.time.planner.stale);
  expect(button("Week")).toBeEnabled();
  expect(editable).toBeVisible();
});

it("renders the default planner controls on the server without browser preferences", () => {
  const browser = window;
  browser.history.replaceState(null, "", "/time?section=planner&view=month&calendar=connected");
  localStorage.setItem("time:calendar:view:w:ana", "day");
  vi.stubGlobal("window", undefined);
  let html: string;
  try {
    html = renderToString(
      <QueryClientProvider client={new QueryClient()}>
        <NextIntlClientProvider locale="en" timeZone="UTC" messages={messages}>
          <WeekPlanner data={workspace} initialDate={today} />
        </NextIntlClientProvider>
      </QueryClientProvider>,
    );
  } finally {
    vi.stubGlobal("window", browser);
  }
  const container = document.createElement("div");
  container.innerHTML = html;
  const markup = within(container);
  expect(markup.getByRole("button", { name: messages.time.planner.week })).toHaveAttribute(
    "aria-pressed",
    "true",
  );
  expect(markup.getByRole("button", { name: messages.time.planner.dayView })).toHaveAttribute(
    "aria-pressed",
    "false",
  );
  expect(markup.queryByRole("dialog")).not.toBeInTheDocument();
});

it("keeps day navigation and its task list scoped to the selected date", async () => {
  const requests = backend({
    plans: [
      plan("current", "Roadmap review", { estimate_minutes: 25, notes: "Review the scope" }),
      plan("tomorrow", "Design review", { plan_date: "2028-03-16", estimate_minutes: 50 }),
    ],
  });
  show({ view: "day" });
  const navigation = within(
    screen.getByRole("group", { name: messages.time.planner.calendarNavigation }),
  );
  expect(navigation.getByRole("button", { name: messages.time.planner.today })).toBeVisible();
  expect(
    navigation.queryByRole("button", { name: messages.time.planner.nextWeek }),
  ).not.toBeInTheDocument();
  const day = async () =>
    within(await screen.findByRole("list", { name: messages.time.planner.daySlots }));
  const firstDay = await day();
  expect(firstDay.getByRole("button", { name: "Roadmap review" })).toBeVisible();
  expect(firstDay.getByText("Review the scope")).toBeVisible();
  expect(firstDay.queryByText("Design review")).not.toBeInTheDocument();
  const progress = () => within(screen.getByRole("button", { name: /Day plan · 0\/1 done/ }));
  expect(progress().getByText("25 min", { exact: true })).toBeVisible();
  expect(screen.getByText("March 15, 2028", { exact: true })).toHaveAttribute(
    "aria-live",
    "polite",
  );
  fireEvent.click(navigation.getByRole("button", { name: messages.time.planner.followingPeriod }));
  const nextDay = await day();
  expect(await nextDay.findByRole("button", { name: "Design review" })).toBeVisible();
  expect(nextDay.queryByText("Roadmap review")).not.toBeInTheDocument();
  expect(progress().getByText("50 min", { exact: true })).toBeVisible();
  fireEvent.click(navigation.getByRole("button", { name: messages.time.planner.previousPeriod }));
  expect(await (await day()).findByText("Review the scope")).toBeVisible();
  expect(requests("time_save_planner_preferences")).toEqual([]);
});

it("opens an add-slot form for the selected date and keeps the planner on the saved date", async () => {
  const entries: TimePlan[] = [];
  const requests = backend({
    plans: entries,
    respond: ({ endpoint, fields }) => {
      if (endpoint !== "time_create_plan") return;
      const { title, plan_date } = fields.p_fields as { title: string; plan_date: string };
      const entry = plan("meeting", title, { plan_date });
      entries.push(entry);
      return Response.json(entry);
    },
  });
  show({ view: "day", date: "2028-03-16" });
  await screen.findByRole("region", { name: messages.time.planner.dayGrid });
  fireEvent.click(button(messages.time.planner.add));
  const editor = within(await screen.findByRole("dialog", { name: messages.time.planner.add }));
  const date = editor.getByLabelText(messages.time.planner.date);
  expect(date).toHaveValue("2028-03-16");
  fireEvent.change(date, { target: { value: "2028-03-17" } });
  fireEvent.change(editor.getByRole("combobox", { name: messages.time.planner.slotType }), {
    target: { value: "meeting" },
  });
  fireEvent.change(editor.getByRole("textbox", { name: messages.time.planner.slotTitle }), {
    target: { value: "Planning review" },
  });
  fireEvent.click(editor.getByRole("button", { name: messages.time.planner.save }));
  await waitFor(() => expect(new URLSearchParams(location.search).get("date")).toBe("2028-03-17"));
  const day = within(await screen.findByRole("region", { name: messages.time.planner.dayGrid }));
  expect(await day.findByRole("button", { name: "Planning review" })).toBeVisible();
  expect(requests("time_create_plan")).toEqual([
    expect.objectContaining({
      p_workspace_id: workspace.workspace.id,
      p_fields: expect.objectContaining({
        title: "Planning review",
        kind: "meeting",
        plan_date: "2028-03-17",
        member_id: me.id,
      }),
    }),
  ]);
});

it("keeps Google range requests aligned with extended agenda days", async () => {
  vi.stubGlobal(
    "fetch",
    vi.fn(async () => Response.json({ enabled: true })),
  );
  const requests = backend({
    plans: [
      plan("earlier", "Earlier Google event", {
        plan_date: "2028-03-11",
        source: "calendar",
        time_mode: "all_day",
      }),
    ],
    respond: ({ endpoint }) => {
      if (endpoint === "time_calendar_list_accounts")
        return Response.json([{ id: "account", status: "active", settings: { backfill_days: 0 } }]);
      if (endpoint === "time_calendar_list_calendars")
        return Response.json([
          {
            id: "calendar",
            account_id: "account",
            state: "active",
            read_enabled: true,
            visible_in_view: true,
          },
        ]);
      if (endpoint === "time_calendar_request_range")
        return Response.json({ status: "outside", clipped: false });
    },
  });
  show({ view: "list", date: "2028-03-20" });
  fireEvent.click(
    await screen.findByRole("button", { name: messages.time.planner.loadEarlierDays }),
  );
  await screen.findByText(messages.time.googleCalendar.rangeOutside);
  expect(requests("time_calendar_request_range")).toEqual([
    { p_workspace_id: "w", p_from: "2028-03-13", p_to: "2028-03-26" },
  ]);
  fireEvent.click(button(messages.time.planner.loadEarlierDays));
  const earlierDay = await screen.findByText(/^Saturday, March 11/);
  await userEvent.click(earlierDay);
  expect(await screen.findByRole("button", { name: "Earlier Google event" })).toBeVisible();
  await waitFor(() =>
    expect(requests("time_calendar_request_range")).toEqual([
      { p_workspace_id: "w", p_from: "2028-03-13", p_to: "2028-03-26" },
      { p_workspace_id: "w", p_from: "2028-03-06", p_to: "2028-03-26" },
    ]),
  );
});

it("keeps planner trash loading until the linked task catalog succeeds or fails", async () => {
  const tasks = Promise.withResolvers<Response>();
  const requests = backend({
    plans: [plan("removed", null, { kind: "task", task_id: "draft", deleted_at: today })],
    respond: ({ endpoint }) => (endpoint === "time_tasks" ? tasks.promise : undefined),
  });
  show({ view: "list" });
  fireEvent.click(button(messages.time.planner.trash));
  const trash = within(screen.getByRole("dialog", { name: messages.time.planner.trash }));
  await waitFor(() => expect(requests("time_plans")).toHaveLength(1));
  expect(trash.getByRole("status")).toHaveTextContent(messages.common.loading);
  expect(trash.queryByText(messages.time.planner.emptyPeriodTrash)).not.toBeInTheDocument();
  tasks.resolve(failure("503", 503));
  expect(await trash.findByRole("alert")).toHaveTextContent(messages.time.planner.loadError);
  expect(trash.queryByRole("status")).not.toBeInTheDocument();
  fireEvent.keyDown(trash.getByRole("button", { name: messages.common.close }), { key: "Escape" });
  expect(screen.queryByRole("dialog")).not.toBeInTheDocument();
  expect(await screen.findByText(messages.time.planner.loadError)).toBeVisible();
  expect(
    screen.queryByRole("button", { name: messages.time.planner.loadEarlierDays }),
  ).not.toBeInTheDocument();
});

it("falls back to workspace dates and saved agenda preferences when browser storage is blocked", async () => {
  const request = backend({
    respond: ({ endpoint }) =>
      endpoint === "time_planner_preferences"
        ? Response.json([{ ...plannerDefaults, planner_agenda: "by_day" }])
        : undefined,
  });
  const blocked = vi.spyOn(Storage.prototype, "getItem").mockImplementation(() => {
    throw new DOMException("Storage blocked", "SecurityError");
  });
  try {
    show({
      useInitialDate: false,
      data: {
        ...workspace,
        settings: { ...workspace.settings, time_zone: null },
        workspace: { ...workspace.workspace, time_zone: "Pacific/Kiritimati" },
      },
    });
    const dates = within(await screen.findByRole("group", { name: messages.time.planner.days }));
    const current = dates.getByRole("button", { name: "Go to Thursday, March 16" });
    expect(current).toHaveAttribute("aria-current", "date");
    expect(current).toHaveAttribute("aria-pressed", "true");
    expect(button(messages.time.planner.byDays)).toHaveAttribute("aria-pressed", "true");
    expect(request("time_save_planner_preferences")).toEqual([]);
    fireEvent.click(button(messages.time.planner.week));
    const week = within(
      await screen.findByRole("region", { name: messages.time.planner.weekGrid }),
    );
    expect(week.getAllByRole("meter", { name: messages.time.planner.dayGoal })).toHaveLength(7);
  } finally {
    blocked.mockRestore();
  }
});

it.each([
  ["Tuesday, March 14", messages.time.planner.pastWarning],
  ["Saturday, March 18", messages.time.planner.dayOffWarning],
] as const)("opens move review when %s is the only schedule conflict", async (day, warning) => {
  const requests = backend({ plans: [plan("meeting", "Roadmap review")] });
  show({ view: "list" });
  await screen.findByRole("button", { name: "Roadmap review" });
  fireEvent.drop(button(day), { dataTransfer: planTransfer("meeting") });
  const review = within(await screen.findByRole("dialog", { name: "Move to a day" }));
  expect(await review.findByText(warning)).toBeVisible();
  expect(requests("time_apply_plan_action")).toEqual([]);
});

it("asks for review when a workday move would exceed the task's due date", async () => {
  const requests = backend({
    plans: [plan("draft", null, { kind: "task", task_id: "draft" })],
    respond: ({ endpoint }) =>
      endpoint === "time_tasks"
        ? Response.json([{ id: "draft", title: "Budget task", team_id: team.id, due_date: today }])
        : undefined,
  });
  show({ view: "list" });
  await screen.findByRole("button", { name: "Budget task" });
  fireEvent.drop(button("Thursday, March 16"), { dataTransfer: planTransfer("draft") });
  const review = within(await screen.findByRole("dialog", { name: messages.time.planner.move }));
  expect(await review.findByText(messages.time.planner.dueWarning)).toBeVisible();
  expect(review.queryByText(messages.time.planner.pastWarning)).not.toBeInTheDocument();
  expect(review.queryByText(messages.time.planner.dayOffWarning)).not.toBeInTheDocument();
  expect(requests("time_apply_plan_action")).toEqual([]);
});

it("opens and dismisses recurrence management and starts recurrence from the selected slot", async () => {
  const memberSlot = plan("meeting", "Roadmap review");
  const peerSlot = plan("peer", "Team review", { member_id: peer.id });
  const requests = backend({ plans: [memberSlot, peerSlot] });
  show({ view: "day" });
  const day = within(await screen.findByRole("list", { name: messages.time.planner.daySlots }));
  fireEvent.click(button(messages.time.repeat.heading));
  const manager = within(await screen.findByRole("dialog", { name: messages.time.repeat.heading }));
  expect(await manager.findByText(messages.time.repeat.empty)).toBeVisible();
  fireEvent.keyDown(document, { key: "Escape" });
  expect(screen.queryByRole("dialog")).not.toBeInTheDocument();
  fireEvent.keyDown(day.getByRole("button", { name: "Actions for Roadmap review" }), {
    key: "Enter",
  });
  fireEvent.click(screen.getByRole("menuitem", { name: messages.time.repeat.repeat }));
  const editor = within(await screen.findByRole("dialog", { name: messages.time.repeat.create }));
  expect(await editor.findByRole("textbox", { name: messages.time.planner.slotTitle })).toHaveValue(
    "Roadmap review",
  );
  expect(editor.getByLabelText(messages.time.repeat.startsOn)).toHaveValue(today);
  fireEvent.click(editor.getByRole("button", { name: messages.common.cancel }));
  expect(screen.queryByRole("dialog")).not.toBeInTheDocument();
  fireEvent.click(button(messages.time.planner.filters));
  fireEvent.change(select(messages.time.planner.person), { target: { value: peer.id } });
  fireEvent.keyDown(select(messages.time.planner.person), { key: "Escape" });
  const peerDay = within(await screen.findByRole("list", { name: messages.time.planner.daySlots }));
  fireEvent.keyDown(await peerDay.findByRole("button", { name: "Actions for Team review" }), {
    key: "Enter",
  });
  expect(screen.getByRole("menuitem", { name: messages.time.planner.edit })).toBeVisible();
  expect(
    screen.queryByRole("menuitem", { name: messages.time.repeat.repeat }),
  ).not.toBeInTheDocument();
  expect(requests("time_create_series")).toEqual([]);
});

it("cleans up the portrait listener on unmount", async () => {
  const addEventListener = vi.fn();
  const removeEventListener = vi.fn();
  const media = vi.fn(() => ({ matches: false, addEventListener, removeEventListener }));
  vi.stubGlobal("matchMedia", media);
  backend();
  const view = render(
    <QueryClientProvider client={new QueryClient()}>
      <NextIntlClientProvider locale="en" timeZone="UTC" messages={messages}>
        <WeekPlanner data={workspace} initialDate={today} />
      </NextIntlClientProvider>
    </QueryClientProvider>,
  );
  expect(await screen.findByRole("region", { name: "Week calendar" })).toBeVisible();
  expect(media).toHaveBeenCalledWith("(max-width: 639px) and (orientation: portrait)");
  expect(addEventListener).toHaveBeenCalledWith("change", expect.any(Function));
  const handler = addEventListener.mock.lastCall?.[1];
  view.unmount();
  expect(removeEventListener).toHaveBeenCalledExactlyOnceWith("change", handler);
});

it.each(["slot button", "deep link"] as const)(
  "updates a calendar slot opened by %s after refresh and keeps it dismissed after conflict review",
  async (entryPoint) => {
    const entry = plan("calendar-item", "Shared review", {
      source: "calendar",
      calendar: {
        link_id: "link",
        calendar_id: "calendar",
        state: "synced",
        can_write: true,
        visible_in_view: true,
      },
    });
    const cache = new QueryClient();
    backend({
      plans: [entry],
      respond: ({ endpoint }) => {
        if (
          [
            "time_calendar_list_accounts",
            "time_calendar_list_calendars",
            "time_calendar_attention",
          ].includes(endpoint)
        )
          return Response.json([]);
      },
    });
    vi.stubGlobal(
      "fetch",
      vi.fn(async () => Response.json({ enabled: true })),
    );
    show({ view: "week", cache, initialPlanId: entryPoint === "deep link" ? entry.id : undefined });
    if (entryPoint === "slot button")
      fireEvent.click(await screen.findByRole("button", { name: "Shared review" }));
    const editor = within(await screen.findByRole("dialog", { name: "Edit slot" }));
    expect(await editor.findByRole("textbox", { name: "Title" })).toHaveValue("Shared review");
    expect(editor.getByText("Google Calendar · Synced")).toBeVisible();

    entry.calendar = { ...entry.calendar!, state: "conflict", can_write: true };
    entry.is_read_only = true;
    await act(() => cache.invalidateQueries({ queryKey: ["time-plans"] }));
    const review = await editor.findByRole("button", {
      name: messages.time.googleCalendar.reviewConflict,
    });
    expect(editor.getByText("Google Calendar · Changes need review")).toBeVisible();
    expect(editor.getByRole("textbox", { name: "Title" })).toBeDisabled();
    fireEvent.click(review);
    const calendar = within(
      await screen.findByRole("dialog", { name: messages.time.googleCalendar.title }),
    );
    expect(
      calendar.getByRole("heading", { name: messages.time.googleCalendar.title }),
    ).toBeVisible();
    fireEvent.click(calendar.getByRole("button", { name: messages.common.close }));
    expect(screen.queryByRole("dialog", { name: "Edit slot" })).not.toBeInTheDocument();
    expect(screen.getByRole("button", { name: "Shared review" })).toBeVisible();
  },
);

it("uses the stored weekend preference in month view and discards a canceled edit", async () => {
  const key = "time:calendar:hide-weekends:w:ana";
  localStorage.setItem(key, "1");
  const request = backend();
  const user = show({ view: "month" });
  const month = within(await screen.findByRole("region", { name: "Month calendar" }));
  expect(month.getByRole("button", { name: "Friday, March 17, 2028" })).toBeVisible();
  expect(month.queryByRole("button", { name: "Saturday, March 18, 2028" })).not.toBeInTheDocument();
  fireEvent.keyDown(button("Planner actions"), { key: "Enter" });
  const menu = within(screen.getByRole("menu"));
  expect(menu.getAllByRole("menuitem").map((item) => item.textContent)).toEqual([
    "Recurrences",
    "Planner settings",
    "Google Calendar",
    "Planner trash",
  ]);
  fireEvent.click(menu.getByRole("menuitem", { name: "Planner settings" }));
  const settings = within(screen.getByRole("dialog", { name: "Planner settings" }));
  expect(settings.queryByRole("alert")).not.toBeInTheDocument();
  const weekends = settings.getByRole("checkbox", { name: messages.time.planner.hideWeekends });
  expect(weekends).toBeChecked();
  const goal = settings.getByRole("spinbutton", { name: messages.time.planner.dayGoalMinutes });
  expect(goal).toHaveAttribute("min", "60");
  expect(goal).toHaveAttribute("max", "960");
  fireEvent.change(goal, { target: { value: "500" } });
  fireEvent.click(weekends);
  fireEvent.click(settings.getByRole("button", { name: messages.common.cancel }));
  expect(screen.queryByRole("dialog")).not.toBeInTheDocument();
  expect(localStorage.getItem(key)).toBe("1");
  expect(request("time_save_planner_preferences")).toEqual([]);
  fireEvent.click(button(messages.time.planner.settings));
  const reopened = within(screen.getByRole("dialog", { name: messages.time.planner.settings }));
  expect(
    reopened.getByRole("checkbox", { name: messages.time.planner.hideWeekends }),
  ).toBeChecked();
  await user.keyboard("{Escape}");
  expect(screen.queryByRole("dialog")).not.toBeInTheDocument();
  expect(request("time_save_planner_preferences")).toEqual([]);
});

it("keeps a failed restore in planner trash and never offers restore on a read-only slot", async () => {
  let available = false;
  const request = backend({
    plans: [
      plan("removed", "Roadmap review", { deleted_at: today }),
      plan("locked", "Locked Google event", {
        deleted_at: today,
        is_read_only: true,
        source: "calendar",
      }),
    ],
    respond: ({ endpoint }) =>
      endpoint === "time_apply_plan_action" && !available ? failure("503", 503) : undefined,
  });
  show({ view: "day" });
  await screen.findByRole("region", { name: messages.time.planner.dayGrid });
  fireEvent.click(button("Planner trash"));
  const trash = within(screen.getByRole("dialog", { name: "Planner trash" }));
  const locked = await trash.findByText("Locked Google event");
  expect(
    within(locked.closest("li")!).queryByRole("button", { name: "Restore" }),
  ).not.toBeInTheDocument();
  fireEvent.click(trash.getByRole("button", { name: "Restore" }));
  expect(await trash.findByRole("alert")).toHaveTextContent(messages.time.planner.saveError);
  expect(trash.getByText("Roadmap review")).toBeVisible();
  available = true;
  fireEvent.click(trash.getByRole("button", { name: "Restore" }));
  await waitFor(() => expect(trash.queryByText("Roadmap review")).not.toBeInTheDocument());
  expect(trash.queryByRole("alert")).not.toBeInTheDocument();
  expect(trash.getByText("Locked Google event")).toBeVisible();
  expect(request("time_apply_plan_action")).toEqual(
    Array(2).fill({
      p_workspace_id: "w",
      p_plan_id: "removed",
      p_expected_revision: 5,
      p_action: { type: "restore" },
    }),
  );
});

it("shows a loading failure in planner trash and reopens with the selected calendar month", async () => {
  const loading = Promise.withResolvers<Response>();
  let canLoadTrash = false;
  backend({
    plans: [
      plan("early", "Early March", { plan_date: "2028-03-01", deleted_at: today }),
      plan("late", "Late March", { plan_date: "2028-03-31", deleted_at: today }),
      plan("adjacent", "Late February", { plan_date: "2028-02-29", deleted_at: today }),
      plan("peer", "Ben's March", { member_id: peer.id, deleted_at: today }),
    ],
    respond: ({ endpoint }) =>
      endpoint === "time_plans" && !canLoadTrash ? loading.promise : undefined,
  });
  show({ view: "month" });
  expect(
    await screen.findByRole("region", { name: messages.time.planner.monthCalendar }),
  ).toBeVisible();
  const showTrash = () => {
    fireEvent.click(button(messages.time.planner.trash));
    return within(screen.getByRole("dialog", { name: messages.time.planner.trash }));
  };
  const failed = showTrash();
  expect(failed.getByRole("status")).toHaveTextContent(messages.common.loading);
  expect(failed.queryByText(messages.time.planner.emptyPeriodTrash)).not.toBeInTheDocument();
  loading.resolve(failure("503", 503));
  expect(await failed.findByRole("alert")).toHaveTextContent(messages.time.planner.loadError);
  expect(failed.queryByRole("status")).not.toBeInTheDocument();
  fireEvent.click(failed.getByRole("button", { name: messages.common.close }));
  expect(screen.queryByRole("dialog")).not.toBeInTheDocument();
  canLoadTrash = true;
  const recovered = showTrash();
  expect(await recovered.findByText("Early March")).toBeVisible();
  expect(recovered.getByText("Late March")).toBeVisible();
  expect(recovered.queryByText("Late February")).not.toBeInTheDocument();
  expect(recovered.queryByText("Ben's March")).not.toBeInTheDocument();
  expect(recovered.queryByRole("alert")).not.toBeInTheDocument();
});

it("shows provider discovery in progress before reporting unavailable calendar settings", async () => {
  const availability = Promise.withResolvers<Response>();
  const network = vi.fn(() => availability.promise);
  vi.stubGlobal("fetch", network);
  const request = backend();
  show({ view: "day" });
  await screen.findByRole("region", { name: messages.time.planner.dayGrid });
  fireEvent.click(button(messages.time.googleCalendar.title));
  const settings = within(screen.getByRole("dialog", { name: messages.time.googleCalendar.title }));
  expect(settings.getByRole("status")).toHaveTextContent(messages.common.loading);
  expect(settings.queryByText(messages.time.googleCalendar.unavailable)).not.toBeInTheDocument();
  expect(network).toHaveBeenCalledExactlyOnceWith(
    "/api/time/calendar/status",
    expect.objectContaining({ cache: "no-store" }),
  );
  availability.resolve(failure("503", 503));
  expect(await settings.findByText(messages.time.googleCalendar.unavailable)).toBeVisible();
  expect(settings.queryByRole("status")).not.toBeInTheDocument();
  expect(request("time_calendar_list_accounts")).toEqual([]);
});

it.each([
  ["locked", false],
  ["linked-calendar", true],
] as const)("limits deep-linked editors to accessible slots (%s)", async (initialPlanId, opens) => {
  backend({
    plans: [
      plan("locked", "Locked review", { is_read_only: true }),
      plan("linked-calendar", "Read-only Google review", {
        source: "calendar",
        is_read_only: true,
        calendar: {
          link_id: "link",
          calendar_id: "calendar",
          can_write: false,
          state: "synced",
          visible_in_view: true,
        },
      }),
    ],
  });
  show({ view: "week", initialPlanId });
  if (opens) {
    const editor = within(await screen.findByRole("dialog", { name: "Edit slot" }));
    const title = await editor.findByRole("textbox", { name: "Title" });
    expect(title).toHaveValue("Read-only Google review");
    expect(title).toBeDisabled();
  } else {
    expect(await screen.findByText("Locked review")).toBeVisible();
    expect(screen.queryByRole("dialog", { name: "Edit slot" })).not.toBeInTheDocument();
  }
});

it("requests a Google week using only visible weekdays while querying Orbit for the whole week", async () => {
  localStorage.setItem("time:calendar:hide-weekends:w:ana", "1");
  vi.stubGlobal(
    "fetch",
    vi.fn(async () => Response.json({ enabled: true })),
  );
  const request = backend({
    respond: ({ endpoint }) => {
      if (endpoint === "time_calendar_list_accounts")
        return Response.json([{ id: "account", status: "active", settings: { backfill_days: 0 } }]);
      if (endpoint === "time_calendar_list_calendars")
        return Response.json([
          {
            id: "calendar",
            account_id: "account",
            state: "active",
            read_enabled: true,
            visible_in_view: true,
          },
        ]);
      if (endpoint === "time_calendar_request_range")
        return Response.json({ status: "pending", clipped: false });
    },
  });
  show({ date: "2028-03-08", view: "week" });
  expect(await screen.findByText(messages.time.googleCalendar.rangeLoading)).toBeVisible();
  const grid = within(await screen.findByRole("region", { name: messages.time.planner.weekGrid }));
  expect(grid.getAllByRole("heading", { level: 3 })).toHaveLength(5);
  expect(request("time_calendar_range")).toEqual([
    { p_workspace_id: "w", p_member_id: me.id, p_from: "2028-03-06", p_to: "2028-03-12" },
  ]);
  await waitFor(() =>
    expect(request("time_calendar_request_range")).toEqual([
      { p_workspace_id: "w", p_from: "2028-03-06", p_to: "2028-03-10" },
    ]),
  );
});

it("falls back to my plan when an active peer no longer shares a team", () => {
  const current = plannerMembers(workspace, peer.id);
  expect(current.memberId).toBe(peer.id);
  expect(current.teammates.map((member) => member.id)).toEqual([me.id, peer.id]);
  expect([...current.myTeamIds]).toEqual([team.id]);
  const changed = plannerMembers(
    { ...workspace, links: workspace.links.filter((link) => link.member_id !== me.id) },
    peer.id,
  );
  expect(changed.teammates).toEqual([me]);
  expect(changed.memberId).toBe(me.id);
  expect(changed.myTeams).toEqual([]);
});

describe("Planner action boundaries", () => {
  const planner = messages.time.planner;

  it("shows a continuing all-day slot and keeps an overnight event on its start day", async () => {
    const continuing = plan("workshop", "Design workshop", {
      plan_date: "2028-03-14",
      time_mode: "all_day",
      span_days: 2,
    });
    const overnight = plan("overnight", "Night shift", {
      plan_date: "2028-03-14",
      source: "calendar",
      time_mode: "timed",
      starts_at: "2028-03-14T23:00:00Z",
      duration_minutes: 120,
    });
    backend({
      // The range RPC returns overlapping events even when they started before the requested day.
      respond: ({ endpoint }) =>
        endpoint === "time_calendar_range" ? Response.json([continuing, overnight]) : undefined,
    });
    show({ view: "day" });
    const list = within(await screen.findByRole("list", { name: planner.daySlots }));
    expect(list.getByRole("button", { name: "Design workshop" })).toBeVisible();
    expect(list.queryByRole("button", { name: "Night shift" })).not.toBeInTheDocument();
  });

  it("reports a rejected move and clears the error after a successful retry", async () => {
    let failed = false;
    const entry = plan("meeting", "Roadmap review");
    const request = backend({
      plans: [entry],
      respond: ({ endpoint }) => {
        if (endpoint === "time_apply_plan_action" && !failed) {
          failed = true;
          return failure("42501", 403);
        }
      },
    });
    show({ view: "list" });
    const source = await screen.findByRole("button", { name: "Roadmap review" });
    const destination = button("Thursday, March 16");
    const dataTransfer = planTransfer(entry.id);
    fireEvent.drop(destination, { dataTransfer });
    expect(await screen.findByRole("alert")).toHaveTextContent(planner.saveError);
    expect(source).toBeVisible();

    fireEvent.drop(destination, { dataTransfer });
    await waitFor(() => expect(request("time_apply_plan_action")).toHaveLength(2));
    const day = within(destination.closest("section")!);
    const list = within(await day.findByRole("list", { name: planner.daySlots }));
    expect(await list.findByRole("button", { name: "Roadmap review" })).toBeVisible();
    expect(screen.queryByRole("alert")).not.toBeInTheDocument();
    const move = {
      p_workspace_id: "w",
      p_plan_id: entry.id,
      p_expected_revision: 5,
      p_action: { type: "move", plan_date: "2028-03-16" },
    };
    expect(request("time_apply_plan_action")).toEqual([move, move]);
  });

  it("keeps the first and last slots in place when there is no reorder neighbor", async () => {
    const request = backend({
      plans: [
        plan("first", "First review", { sort_order: 0 }),
        plan("last", "Last review", { sort_order: 1 }),
      ],
    });
    show({ view: "list" });
    const first = await screen.findByRole("button", { name: "First review" });
    const list = within(first.closest("ul")!);
    const changeOrder = async (slot: string, command: string) => {
      fireEvent.keyDown(list.getByRole("button", { name: `Actions for ${slot}` }), {
        key: "Enter",
      });
      await act(async () => fireEvent.click(screen.getByRole("menuitem", { name: command })));
    };

    await changeOrder("First review", planner.moveUp);
    await changeOrder("Last review", planner.moveDown);
    expect(
      list
        .getAllByRole("button", { name: /^(First|Last) review$/ })
        .map((slot) => slot.textContent),
    ).toEqual(["First review", "Last review"]);
    expect(screen.queryByRole("alert")).not.toBeInTheDocument();
    expect(request("time_reorder_plans")).toEqual([]);

    await changeOrder("First review", planner.moveDown);
    await waitFor(() => {
      expect(
        list
          .getAllByRole("button", { name: /^(First|Last) review$/ })
          .map((slot) => slot.textContent),
      ).toEqual(["Last review", "First review"]);
    });
    expect(request("time_reorder_plans")).toEqual([
      {
        p_workspace_id: "w",
        p_member_id: me.id,
        p_plan_date: today,
        p_items: [
          { id: "last", revision: 5 },
          { id: "first", revision: 5 },
        ],
      },
    ]);
  });

  it("ignores an unrelated key and announces the month layout after its shortcut", async () => {
    backend();
    show({ view: "week" });
    await screen.findByRole("region", { name: planner.weekGrid });
    const calendar = screen.getByRole("region", { name: planner.weekHeading });
    const current = within(calendar).getByRole("button", { name: planner.currentWeek });
    current.focus();
    expect(fireEvent.keyDown(current, { key: "x" })).toBe(true);
    expect(new URLSearchParams(location.search).get("date")).toBe(today);
    expect(fireEvent.keyDown(current, { key: "ArrowRight" })).toBe(false);
    expect(new URLSearchParams(location.search).get("date")).toBe("2028-03-22");

    fireEvent.keyDown(current, { key: "3" });
    const month = within(screen.getByRole("region", { name: planner.monthHeading }));
    expect(month.getByRole("heading", { name: planner.monthHeading, level: 2 })).toBeVisible();
    expect(await month.findByRole("region", { name: planner.monthCalendar })).toBeVisible();
  });

  it("keeps the last supported date selected when asked to go another day forward", async () => {
    const request = backend();
    show({ date: "9999-12-31", view: "day" });
    await screen.findByRole("region", { name: planner.dayGrid });
    fireEvent.click(button(planner.followingPeriod));
    expect(screen.getByText("December 31, 9999", { exact: true })).toBeVisible();
    expect(new URLSearchParams(location.search).get("date")).toBe("9999-12-31");
    expect(request("time_calendar_range")).toEqual([
      { p_workspace_id: "w", p_member_id: me.id, p_from: "9999-12-31", p_to: "9999-12-31" },
    ]);

    fireEvent.click(button(planner.previousPeriod));
    expect(screen.getByText("December 30, 9999", { exact: true })).toBeVisible();
    expect(new URLSearchParams(location.search).get("date")).toBe("9999-12-30");
  });
});

describe("Week planner controls", () => {
  const text = messages.time.planner;
  const viewButtons = [text.week, text.dayView, text.monthView, text.byDays];

  it.each([
    ["week", text.week, text.previousWeek, text.followingWeek, text.currentWeek, "2028-03-08"],
    ["list", text.byDays, text.previousWeek, text.followingWeek, text.currentWeek, "2028-03-08"],
    ["day", text.dayView, text.previousPeriod, text.followingPeriod, text.today, "2028-03-14"],
    ["month", text.monthView, text.previousPeriod, text.followingPeriod, text.today, "2028-02-15"],
  ] as const)(
    "presents the active %s layout and navigates its own period",
    (view, active, previous, following, current, previousDate) => {
      backend();
      show({ view });
      const navigation = within(screen.getByRole("group", { name: text.calendarNavigation }));
      const layouts = within(screen.getByRole("group", { name: text.agenda }));
      for (const name of viewButtons) {
        const control = layouts.getByRole("button", { name });
        expect(control).toHaveAttribute("aria-pressed", String(name === active));
        if (name === active) expect(control).toHaveClass("bg-secondary");
        else expect(control).not.toHaveClass("bg-secondary");
      }
      expect(navigation.getByRole("button", { name: current })).toBeVisible();
      if (view === "week" || view === "list")
        expect(navigation.getByRole("button", { name: text.nextWeek })).toBeVisible();
      else
        expect(navigation.queryByRole("button", { name: text.nextWeek })).not.toBeInTheDocument();
      fireEvent.click(navigation.getByRole("button", { name: previous }));
      expect(new URLSearchParams(location.search).get("date")).toBe(previousDate);
      fireEvent.click(navigation.getByRole("button", { name: following }));
      expect(new URLSearchParams(location.search).get("date")).toBe(today);
    },
  );

  it("uses the split day layout only when the day details are displayed", async () => {
    backend({ plans: [plan("review", "Architecture review", { notes: "Confirm the decisions" })] });
    show({ view: "week" });
    const splitColumns = "xl:grid-cols-[minmax(0,3fr)_minmax(0,2fr)]";
    const week = await screen.findByRole("region", { name: text.weekGrid });
    expect(week.parentElement).not.toHaveClass(splitColumns);
    expect(screen.queryByRole("list", { name: text.daySlots })).not.toBeInTheDocument();
    fireEvent.click(button(text.dayView));
    const day = await screen.findByRole("region", { name: text.dayGrid });
    const list = within(await screen.findByRole("list", { name: text.daySlots }));
    expect(day.parentElement).toHaveClass("grid", splitColumns);
    expect(list.getByText("Confirm the decisions", { exact: true })).toBeVisible();
  });

  it("keeps trash confirmation neutral and shows a stale save as an error", async () => {
    const requests = backend({
      plans: [plan("review", "Architecture review")],
      respond: ({ endpoint }) =>
        endpoint === "time_save_planner_preferences" ? failure("PT409", 409) : undefined,
    });
    const user = show({ view: "week" });
    await user.click(
      await screen.findByRole("button", { name: "Actions for Architecture review" }),
    );
    await user.click(screen.getByRole("menuitem", { name: "Move slot to trash" }));
    const removed = await screen.findByText(text.removed, { exact: true });
    expect(removed).toHaveAttribute("role", "status");
    expect(removed).not.toHaveClass("text-destructive");
    await user.click(button(text.settings));
    const settings = within(screen.getByRole("dialog", { name: text.settings }));
    expect(settings.queryByRole("alert")).not.toBeInTheDocument();
    fireEvent.change(settings.getByRole("spinbutton", { name: text.dayGoalMinutes }), {
      target: { value: "300" },
    });
    await user.click(settings.getByRole("button", { name: text.save }));
    expect(await settings.findByRole("alert")).toHaveTextContent(text.saveError);
    const stale = screen.getByText(text.stale, { exact: true });
    expect(stale).toHaveAttribute("role", "alert");
    expect(stale).toHaveClass("text-destructive");
    expect(requests("time_save_planner_preferences")).toEqual([
      { p_workspace_id: "w", p_patch: { goal_minutes: 300 } },
    ]);
  });

  it("clips overlapping all-day records to the agenda range until more days are requested", async () => {
    const rows = [
      plan("earlier", "Long design review", {
        plan_date: "2028-03-11",
        time_mode: "all_day",
        span_days: 4,
      }),
      plan("later", "Quarterly workshop", {
        plan_date: "2028-03-18",
        time_mode: "all_day",
        span_days: 4,
      }),
    ];
    const requests = backend({
      respond: ({ endpoint }) =>
        endpoint === "time_calendar_range" ? Response.json(rows) : undefined,
    });
    show({ view: "list" });
    const summary = (date: string) => screen.queryByRole("button", { name: date });
    expect(await screen.findByRole("button", { name: "Monday, March 13" })).toBeVisible();
    expect(summary("Sunday, March 19")).toBeVisible();
    expect(summary("Saturday, March 11")).not.toBeInTheDocument();
    expect(summary("Tuesday, March 21")).not.toBeInTheDocument();
    fireEvent.click(button(text.loadEarlierDays));
    expect(await screen.findByRole("button", { name: "Saturday, March 11" })).toBeVisible();
    expect(summary("Tuesday, March 21")).not.toBeInTheDocument();
    fireEvent.click(button(text.loadLaterDays));
    expect(await screen.findByRole("button", { name: "Tuesday, March 21" })).toBeVisible();
    expect(requests("time_calendar_range").at(-1)).toEqual({
      p_workspace_id: "w",
      p_member_id: me.id,
      p_from: "2028-03-06",
      p_to: "2028-03-26",
    });
  });

  it("opens a fresh draft when an open slot editor receives a different link for the same date", async () => {
    const requests = backend({
      plans: [plan("first", "Architecture review"), plan("second", "Budget review")],
    });
    const cache = new QueryClient();
    const frame = (initialPlanId: string) => (
      <QueryClientProvider client={cache}>
        <NextIntlClientProvider locale="en" timeZone="UTC" messages={messages}>
          <WeekPlanner data={workspace} initialDate={today} initialPlanId={initialPlanId} />
        </NextIntlClientProvider>
      </QueryClientProvider>
    );
    window.history.replaceState(null, "", `/time?section=planner&view=day&date=${today}`);
    const { rerender } = render(frame("first"));
    const first = within(await screen.findByRole("dialog", { name: text.edit }));
    const title = await first.findByRole("textbox", { name: text.slotTitle });
    expect(title).toHaveValue("Architecture review");
    fireEvent.change(title, { target: { value: "Unsaved notes" } });
    rerender(frame("second"));
    const second = within(await screen.findByRole("dialog", { name: text.edit }));
    expect(await second.findByRole("textbox", { name: text.slotTitle })).toHaveValue(
      "Budget review",
    );
    expect(requests("time_apply_plan_action")).toEqual([]);
  });
});

describe("Planner source boundaries", () => {
  const accounts = () =>
    Response.json([{ id: "account", status: "active", settings: { backfill_days: 0 } }]);
  const calendars = () =>
    Response.json([
      {
        id: "calendar",
        account_id: "account",
        state: "active",
        read_enabled: true,
        visible_in_view: true,
      },
    ]);
  const googleBackend = ({ respond, plans }: Options = {}) => {
    vi.stubGlobal(
      "fetch",
      vi.fn(async () => Response.json({ enabled: true })),
    );
    return backend({
      plans,
      respond: (request) => {
        const reply = respond?.(request);
        if (reply) return reply;
        if (request.endpoint === "time_calendar_list_accounts") return accounts();
        if (request.endpoint === "time_calendar_list_calendars") return calendars();
        if (request.endpoint === "time_calendar_request_range")
          return Response.json({ status: "outside", clipped: false });
      },
    });
  };

  it.each([
    { blocked: "view", visible: 5 },
    { blocked: "hide-weekends", visible: 7 },
  ] as const)(
    "keeps the working planner preference when storage blocks $blocked",
    async ({ blocked, visible }) => {
      backend();
      const read = vi.fn((key: string) => {
        if (key === `time:calendar:${blocked}:w:ana`)
          throw new DOMException("Storage blocked", "SecurityError");
        return key === "time:calendar:view:w:ana" ? "week" : "1";
      });
      vi.stubGlobal("localStorage", { getItem: read });
      show();
      const grid = within(
        await screen.findByRole("region", { name: messages.time.planner.weekGrid }),
      );
      expect(grid.getAllByRole("heading", { level: 3 })).toHaveLength(visible);
      expect(button(messages.time.planner.week)).toHaveAttribute("aria-pressed", "true");
      expect(read).toHaveBeenCalledWith("time:calendar:view:w:ana");
      expect(read).toHaveBeenCalledWith("time:calendar:hide-weekends:w:ana");
    },
  );

  it("leaves browser preferences alone on the server", () => {
    const browser = window;
    const read = vi.fn(() => "1");
    vi.stubGlobal("localStorage", { getItem: read });
    vi.stubGlobal("window", undefined);
    let markup: string;
    try {
      markup = renderToString(
        <QueryClientProvider client={new QueryClient()}>
          <NextIntlClientProvider locale="en" timeZone="UTC" messages={messages}>
            <WeekPlanner data={workspace} initialDate={today} />
          </NextIntlClientProvider>
        </QueryClientProvider>,
      );
    } finally {
      vi.stubGlobal("window", browser);
    }
    const container = document.createElement("div");
    container.innerHTML = markup;
    expect(
      within(container).getByRole("button", { name: messages.time.planner.week }),
    ).toHaveAttribute("aria-pressed", "true");
    expect(read).not.toHaveBeenCalled();
  });

  it("retains both agenda extensions without expanding day, week, or month queries", async () => {
    const requests = backend();
    const range = (p_from: string, p_to: string) => ({
      p_workspace_id: "w",
      p_member_id: me.id,
      p_from,
      p_to,
    });
    const loadRange = async (control: string, from: string, to: string) => {
      fireEvent.click(await screen.findByRole("button", { name: control }));
      await waitFor(() => expect(requests("time_calendar_range").at(-1)).toEqual(range(from, to)));
    };
    show({ view: "list" });
    await loadRange(messages.time.planner.loadEarlierDays, "2028-03-06", "2028-03-19");
    await loadRange(messages.time.planner.loadLaterDays, "2028-03-06", "2028-03-26");
    await loadRange(messages.time.planner.dayView, today, today);
    expect(
      await screen.findByRole("region", { name: messages.time.planner.dayGrid }),
    ).toBeVisible();
    await loadRange(messages.time.planner.week, "2028-03-13", "2028-03-19");
    expect(
      await screen.findByRole("region", { name: messages.time.planner.weekGrid }),
    ).toBeVisible();
    await loadRange(messages.time.planner.monthView, "2028-02-28", "2028-04-09");
    expect(
      await screen.findByRole("region", { name: messages.time.planner.monthCalendar }),
    ).toBeVisible();
    await loadRange(messages.time.planner.byDays, "2028-03-06", "2028-03-26");
    expect(await screen.findByRole("group", { name: messages.time.planner.days })).toBeVisible();
  });

  it("can open a weekend day even when week and month hide weekends", async () => {
    const date = "2028-03-11";
    localStorage.setItem("time:calendar:hide-weekends:w:ana", "1");
    const requests = googleBackend({
      plans: [plan("weekend", "Weekend planning", { plan_date: date })],
    });
    show({ date, view: "day" });
    const grid = within(await screen.findByRole("region", { name: messages.time.planner.dayGrid }));
    expect(grid.getByRole("button", { name: "Weekend planning" })).toBeVisible();
    expect(await screen.findByText(messages.time.googleCalendar.rangeOutside)).toBeVisible();
    expect(requests("time_calendar_request_range")).toEqual([
      { p_workspace_id: "w", p_from: date, p_to: date },
    ]);
  });

  it("limits Google month requests to the last visible weekday when weekends are hidden", async () => {
    localStorage.setItem("time:calendar:hide-weekends:w:ana", "1");
    const requests = googleBackend();
    show({ date: "2028-03-08", view: "month" });
    const month = within(
      await screen.findByRole("region", { name: messages.time.planner.monthCalendar }),
    );
    expect(month.getByRole("button", { name: "Friday, April 7, 2028" })).toBeVisible();
    expect(
      month.queryByRole("button", { name: "Saturday, April 8, 2028" }),
    ).not.toBeInTheDocument();
    expect(await screen.findByText(messages.time.googleCalendar.rangeOutside)).toBeVisible();
    expect(requests("time_calendar_range")).toEqual([
      { p_workspace_id: "w", p_member_id: me.id, p_from: "2028-02-28", p_to: "2028-04-09" },
    ]);
    expect(requests("time_calendar_request_range")).toEqual([
      { p_workspace_id: "w", p_from: "2028-02-28", p_to: "2028-04-07" },
    ]);
  });

  it("keeps Agenda usable during the first roster load and clears roster errors when leaving the import window", async () => {
    const first = Promise.withResolvers<Response>();
    const retry = Promise.withResolvers<Response>();
    const loadRoster = vi
      .fn()
      .mockReturnValueOnce(first.promise)
      .mockReturnValueOnce(retry.promise);
    const requests = googleBackend({
      respond: ({ endpoint }) =>
        endpoint === "time_calendar_list_accounts" ? loadRoster() : undefined,
    });
    show({ date: "2028-03-08", view: "day" });
    await waitFor(() => expect(loadRoster).toHaveBeenCalledOnce());
    expect(await screen.findByText(messages.time.planner.emptyDay)).toBeVisible();
    expect(screen.queryByText(messages.time.googleCalendar.rangeLoading)).not.toBeInTheDocument();
    first.resolve(failure("503", 503));
    expect(await screen.findByRole("alert")).toHaveTextContent(
      messages.time.googleCalendar.rangeRosterError,
    );
    fireEvent.click(button(messages.time.googleCalendar.rangeRetry));
    expect(await screen.findByText(messages.time.googleCalendar.rangeLoading)).toBeVisible();
    expect(screen.queryByRole("alert")).not.toBeInTheDocument();
    expect(screen.queryByText(messages.time.planner.emptyDay)).not.toBeInTheDocument();
    retry.resolve(failure("503", 503));
    expect(await screen.findByRole("alert")).toHaveTextContent(
      messages.time.googleCalendar.rangeRosterError,
    );
    fireEvent.click(button(messages.time.planner.today));
    expect(await screen.findByText(messages.time.planner.emptyDay)).toBeVisible();
    expect(screen.queryByRole("alert")).not.toBeInTheDocument();
    expect(
      screen.queryByRole("button", { name: messages.time.googleCalendar.rangeRetry }),
    ).not.toBeInTheDocument();
    expect(requests("time_calendar_request_range")).toEqual([]);
  });

  it("uses an available roster after a failed background refresh and renews range checks when the zone changes", async () => {
    let accountRequest = 0;
    let rangeRequest = 0;
    const rosterRetry = Promise.withResolvers<Response>();
    const date = "2028-03-08";
    const requests = googleBackend({
      respond: ({ endpoint }) => {
        if (endpoint === "time_calendar_list_accounts") {
          accountRequest++;
          if (accountRequest === 1) return accounts();
          if (accountRequest === 3) return rosterRetry.promise;
          return failure("503", 503);
        }
        if (endpoint === "time_calendar_request_range") {
          return Response.json(
            rangeRequest++ === 0
              ? { status: "outside", clipped: false }
              : { status: "ready", clipped: true },
          );
        }
      },
    });
    window.history.replaceState(null, "", "/time?section=planner&view=day");
    const cache = new QueryClient();
    const tree = (data: TimeWorkspace) => (
      <QueryClientProvider client={cache}>
        <NextIntlClientProvider locale="en" timeZone="UTC" messages={messages}>
          <WeekPlanner data={data} initialDate={date} />
        </NextIntlClientProvider>
      </QueryClientProvider>
    );
    const { rerender } = render(tree(workspace));
    expect(await screen.findByText(messages.time.googleCalendar.rangeOutside)).toBeVisible();
    const rosterKey = ["time-plans", "user", "w", "google-calendar", "roster"];
    await act(() => cache.invalidateQueries({ queryKey: rosterKey }));
    expect(cache.getQueryState(rosterKey)?.status).toBe("error");
    expect(screen.getByText(messages.time.googleCalendar.rangeOutside)).toBeVisible();
    expect(screen.queryByRole("alert")).not.toBeInTheDocument();
    let refetch = Promise.resolve();
    act(() => {
      refetch = cache.invalidateQueries({ queryKey: rosterKey });
    });
    await waitFor(() => expect(accountRequest).toBe(3));
    expect(screen.getByText(messages.time.googleCalendar.rangeOutside)).toBeVisible();
    expect(screen.queryByText(messages.time.googleCalendar.rangeLoading)).not.toBeInTheDocument();
    rosterRetry.resolve(failure("503", 503));
    await act(() => refetch);
    rerender(
      tree({ ...workspace, settings: { ...workspace.settings, time_zone: "America/New_York" } }),
    );
    expect(await screen.findByText(messages.time.googleCalendar.rangeClipped)).toBeVisible();
    expect(
      screen.queryByText(messages.time.googleCalendar.rangeRosterError),
    ).not.toBeInTheDocument();
    expect(requests("time_calendar_request_range")).toEqual([
      { p_workspace_id: "w", p_from: date, p_to: date },
      { p_workspace_id: "w", p_from: date, p_to: date },
    ]);
  });

  it("backfills a one-day view that begins on the final eligible recurrence date", async () => {
    const date = "2029-03-16";
    const requests = backend({
      respond: ({ endpoint }) =>
        endpoint === "time_backfill_series" ? Response.json(0) : undefined,
    });
    show({ date, view: "day" });
    expect(
      await screen.findByRole("region", { name: messages.time.planner.dayGrid }),
    ).toBeVisible();
    await waitFor(() =>
      expect(requests("time_backfill_series")).toEqual([{ p_workspace_id: "w", p_through: date }]),
    );
    expect(screen.queryByRole("alert")).not.toBeInTheDocument();
  });

  it("keeps recurrence backfill capped as the agenda extends beyond the generation deadline", async () => {
    const requests = backend({
      respond: ({ endpoint }) =>
        endpoint === "time_backfill_series" ? Response.json(0) : undefined,
    });
    show({ date: "2029-03-14", view: "list" });
    await waitFor(() =>
      expect(requests("time_backfill_series")).toEqual([
        { p_workspace_id: "w", p_through: "2029-03-16" },
      ]),
    );
    fireEvent.click(
      await screen.findByRole("button", { name: messages.time.planner.loadLaterDays }),
    );
    await waitFor(() =>
      expect(requests("time_calendar_range").at(-1)).toEqual({
        p_workspace_id: "w",
        p_member_id: me.id,
        p_from: "2029-03-12",
        p_to: "2029-03-25",
      }),
    );
    expect(requests("time_backfill_series")).toEqual([
      { p_workspace_id: "w", p_through: "2029-03-16" },
    ]);
    expect(await screen.findByRole("group", { name: messages.time.planner.days })).toBeVisible();
  });

  it("preserves an open slot draft while its plan query has no cached data", async () => {
    const entry = plan("meeting", "Roadmap review", { source: "calendar" });
    const request = Promise.withResolvers<Response>();
    let waiting = false;
    const requests = backend({
      plans: [entry],
      respond: ({ endpoint }) =>
        endpoint === "time_calendar_range" && waiting ? request.promise : undefined,
    });
    const cache = new QueryClient();
    show({ view: "week", cache });
    fireEvent.click(await screen.findByRole("button", { name: "Roadmap review" }));
    const editor = within(await screen.findByRole("dialog", { name: "Edit slot" }));
    const title = await editor.findByRole("textbox", { name: "Title" });
    fireEvent.change(title, { target: { value: "Unsaved review" } });
    waiting = true;
    let reload = Promise.resolve();
    act(() => {
      reload = cache.resetQueries({ queryKey: ["time-plans", "user", "w", "range"] });
    });
    await waitFor(() => expect(requests("time_calendar_range")).toHaveLength(2));
    expect(title).toHaveValue("Unsaved review");
    expect(title).toBeEnabled();
    request.resolve(
      Response.json([plan("standup", "Daily standup"), { ...entry, is_read_only: true }]),
    );
    await act(() => reload);
    await waitFor(() => expect(title).toBeDisabled());
    expect(title).toHaveValue("Unsaved review");
    expect(editor.getByText(messages.time.googleCalendar.lockedFields)).toBeVisible();
  });
});
