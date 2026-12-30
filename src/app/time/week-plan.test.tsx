import React from "react";
import { QueryClient, QueryClientProvider } from "@tanstack/react-query";
import { fireEvent, render, screen, waitFor, within } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { NextIntlClientProvider } from "next-intl";
import { afterEach, beforeEach, expect, it, vi } from "vitest";
import { plannerDefaults, type TimePlan } from "@/hooks/use-time-plans";
import type { TimeWorkspace } from "@/hooks/use-time-workspace";
import messages from "@/messages/en.json";
import { WeekPlanner } from "./week-plan";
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
  members: [me, peer, { ...peer, id: "bot", display_name: "Bot", kind: "agent" }],
  teams: [team, { ...team, id: "office", name: "Office", key: "WORK" }],
  links: [{ member_id: me.id, team_id: team.id, team_role: "team_admin" }],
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

type Fields = Record<string, unknown>;
type Request = { endpoint: string; fields: Fields };
type Options = {
  plans?: TimePlan[];
  respond?: (request: Request) => Response | undefined;
};
function backend({ plans = [], respond }: Options = {}) {
  let prefs = { ...plannerDefaults };
  const writes: Request[] = [];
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
      },
    ],
    time_task_identifiers: [{ task_id: "draft", identifier: "HOME-42", is_current: true }],
    time_workflow_states: [],
    time_teams: [{ id: "home", estimate_unit: "minutes" }],
    time_projects: [
      { id: "budget", name: "Budget", status: "active" },
      { id: "removed", name: "Deleted project", deleted_at: today },
    ],
    time_directions: [],
    time_project_teams: [],
    time_weekly_goals: [],
    time_recurrence_series: [],
  };
  fetchDb.mockImplementation(async (input, init) => {
    const url = new URL(String(input));
    const endpoint = url.pathname.split("/").at(-1)!;
    const fields = JSON.parse(String(init?.body ?? "{}")) as Fields;
    const request = { endpoint, fields };
    if (
      [
        "time_save_planner_preferences",
        "time_apply_plan_action",
        "time_reorder_plans",
        "time_backfill_series",
      ].includes(endpoint)
    )
      writes.push(request);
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
    writes.filter((request) => request.endpoint === endpoint).map(({ fields }) => fields);
}

function show({
  view,
  date = today,
  initialPlanId,
}: { view?: CalendarView; date?: string; initialPlanId?: string } = {}) {
  const params = new URLSearchParams({ section: "planner", date });
  if (view) params.set("view", view);
  if (initialPlanId) params.set("plan", initialPlanId);
  window.history.replaceState(null, "", `/time?${params}`);
  const user = userEvent.setup();
  render(
    <QueryClientProvider client={new QueryClient()}>
      <NextIntlClientProvider locale="en" timeZone="UTC" messages={messages}>
        <WeekPlanner data={workspace} initialDate={date} initialPlanId={initialPlanId} />
      </NextIntlClientProvider>
    </QueryClientProvider>,
  );
  return user;
}

const button = (name: string) => screen.getByRole("button", { name });
const select = (name: string) => screen.getByRole("combobox", { name });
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

it("retains settings after a failed save and persists the day goal and hidden weekends on retry", async () => {
  let available = false;
  const requests = backend({
    respond: ({ endpoint }) =>
      endpoint === "time_save_planner_preferences" && !available ? failure("503", 503) : undefined,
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
  available = true;
  await user.click(settings.getByRole("button", { name: "Save" }));
  await waitFor(() => expect(screen.queryByRole("dialog")).not.toBeInTheDocument());
  const meters = grid.getAllByRole("meter", { name: "Day goal" });
  expect(meters).toHaveLength(5);
  expect(meters[0]).toHaveAttribute("aria-valuemax", "315");
  expect(grid.queryByRole("button", { name: "Add slot · 2028-03-18" })).not.toBeInTheDocument();
  expect(localStorage.getItem("time:calendar:hide-weekends:w:ana")).toBe("1");
  expect(requests("time_save_planner_preferences")).toEqual(
    Array(2).fill({ p_workspace_id: "w", p_patch: { goal_minutes: 315 } }),
  );
});

it("filters slots by source, team, project and planner owner", async () => {
  backend({
    plans: [
      plan("draft", null, { kind: "task", task_id: "draft", estimate_minutes: 40 }),
      plan("orbit", "Orbit meeting", { team_id: "office", estimate_minutes: 25 }),
      plan("google", "Google meeting", {
        team_id: "office",
        source: "calendar",
        time_mode: "all_day",
      }),
      plan("peer", "Ben's slot", { member_id: peer.id }),
    ],
  });
  const user = show({ view: "week" });
  await screen.findByRole("button", { name: "Budget task" });
  await user.click(button("Planner filters"));
  expect(
    within(select("Project"))
      .getAllByRole("option")
      .map((option) => option.textContent),
  ).toEqual(["All projects", "Budget"]);
  await user.selectOptions(select("Slot source"), "calendar");
  expect(screen.getByRole("button", { name: "Google meeting" })).toBeVisible();
  expect(screen.queryByRole("button", { name: "Budget task" })).not.toBeInTheDocument();
  await user.selectOptions(select("Slot source"), "all");
  await user.selectOptions(select("Team"), "home");
  expect(screen.queryByRole("button", { name: "Google meeting" })).not.toBeInTheDocument();
  expect(screen.queryByRole("button", { name: "Orbit meeting" })).not.toBeInTheDocument();
  await user.selectOptions(select("Project"), "budget");
  expect(screen.getByRole("status")).toHaveTextContent("Week plan · 0/1 done40 min");
  await user.selectOptions(select("Project"), "");
  await user.selectOptions(select("Team"), "");
  expect(
    within(select("Whose plan"))
      .getAllByRole("option")
      .map((option) => option.textContent),
  ).toEqual(["My plan", "Ben"]);
  await user.selectOptions(select("Whose plan"), "ben");
  expect(await screen.findByText("Ben's slot", { exact: true })).toBeVisible();
  expect(screen.queryByRole("button", { name: "Add slot" })).not.toBeInTheDocument();
  expect(screen.queryByRole("meter", { name: "Day goal" })).not.toBeInTheDocument();
});

it("moves slots directly on a workday and asks for confirmation when dropping past the task due date", async () => {
  const draft = plan("draft", null, { kind: "task", task_id: "draft" });
  const requests = backend({ plans: [draft] });
  const user = show({ view: "list" });
  const card = await screen.findByRole("button", { name: "Budget task" });
  const payload = new Map<string, string>();
  const transfer = {
    setData: (key: string, value: string) => payload.set(key, value),
    getData: (key: string) => payload.get(key) ?? "",
  };
  fireEvent.dragStart(card, { dataTransfer: transfer });
  fireEvent.drop(button("Wednesday, March 15"), { dataTransfer: transfer });
  expect(requests("time_apply_plan_action")).toEqual([]);

  fireEvent.drop(button("Thursday, March 16"), { dataTransfer: transfer });
  await user.click(button("Thursday, March 16"));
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
    ],
  });
  const user = show({ view: "day" });
  const dayList = within(await screen.findByRole("list", { name: "Day plan" }));
  const titles = () =>
    dayList
      .getAllByRole("button", { name: /^(First|Second) meeting$/ })
      .map((node) => node.textContent);
  expect(titles()).toEqual(["First meeting", "Second meeting"]);
  await user.click(dayList.getByRole("button", { name: "Actions for Second meeting" }));
  await user.click(screen.getByRole("menuitem", { name: "Move up" }));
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
  await user.click(button("Planner filters"));
  await user.selectOptions(select("Day order"), "priority");
  await waitFor(() => expect(select("Day order")).toHaveValue("priority"));
  await user.keyboard("{Escape}");
  await user.click(dayList.getByRole("button", { name: "Actions for First meeting" }));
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
  expect(await screen.findByText("Slot moved to planner trash.", { exact: true })).toBeVisible();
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
