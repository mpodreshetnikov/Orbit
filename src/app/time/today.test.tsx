import React from "react";
import { QueryClient, QueryClientProvider } from "@tanstack/react-query";
import { act, fireEvent, render, screen, waitFor, within } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { NextIntlClientProvider } from "next-intl";
import { afterEach, beforeEach, expect, it, vi } from "vitest";
import { tasksKey } from "@/hooks/time-query-keys";
import type { TimePlan } from "@/hooks/use-time-plans";
import type { TrackingEntry } from "@/hooks/use-time-tracking-entries";
import type { TimeTask } from "@/hooks/use-time-tasks";
import type { TimeWorkspace } from "@/hooks/use-time-workspace";
import messages from "@/messages/en.json";
import { TimeToday } from "./today";
import { TodayOverdue } from "./today-overdue";
import { TodayScale } from "./today-scale";

const fetchDb = vi.hoisted(() => vi.fn<typeof fetch>());
const readSession = vi.hoisted(() => vi.fn<() => Promise<void>>());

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
        getSession: async () => {
          await readSession();
          return { data: { session } };
        },
        onAuthStateChange: (listener: (event: string, value: typeof session) => void) => {
          listener("INITIAL_SESSION", session);
          return { data: { subscription: { unsubscribe: () => {} } } };
        },
      },
    }),
  };
});

const day = "2028-03-15";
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
const data: TimeWorkspace = {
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
    { ...peer, id: "bot", display_name: "Assistant", kind: "agent" },
    { ...peer, id: "inactive", display_name: "Inactive", status: "inactive" },
    { ...peer, id: "unrelated", display_name: "Outside" },
  ],
  teams: [team, { ...team, id: "old", key: "OLD", name: "Former team", archived_at: day }],
  links: [
    { member_id: me.id, team_id: team.id, team_role: "team_admin" },
    { member_id: peer.id, team_id: team.id, team_role: "member" },
    { member_id: "bot", team_id: team.id, team_role: "member" },
    { member_id: "inactive", team_id: team.id, team_role: "member" },
    { member_id: me.id, team_id: "old", team_role: "member" },
  ],
  candidates: [],
  settings: {
    member_id: me.id,
    time_zone: null,
    default_team_id: "home",
    closed_on_top: false,
    show_time_tracking: false,
  },
};
function task(id: string, title: string, patch: Partial<TimeTask> = {}) {
  return {
    id,
    title,
    number: 42,
    team_id: team.id,
    state_id: "started",
    revision: 3,
    creator_member_id: me.id,
    archived_at: null,
    completed_at: null,
    canceled_at: null,
    due_date: null,
    ...patch,
  } as TimeTask;
}
function plan(id: string, title: string | null, patch: Partial<TimePlan> = {}) {
  return {
    id,
    title,
    workspace_id: "w",
    team_id: team.id,
    member_id: me.id,
    revision: 5,
    plan_date: day,
    time_zone: "UTC",
    source: "native",
    kind: "meeting",
    time_mode: "date_only",
    sort_order: 0,
    ...patch,
  } as TimePlan;
}

type Fields = Record<string, unknown>;
type Request = { endpoint: string; fields: Fields };
type Options = {
  tasks?: TimeTask[];
  plans?: TimePlan[];
  respond?: (request: Request, query: URLSearchParams) => Response | Promise<Response> | undefined;
};
const weekGoals = [
  {
    id: "budget",
    title: "Budget approved",
    taskIds: ["approvals", "draft"],
    status: "in_progress",
  },
  { id: "office", title: "Office ready", taskIds: [], status: "achieved" },
];
function backend({ tasks = [], plans = [], respond }: Options = {}) {
  const requests: Request[] = [];
  const reads: Record<string, unknown> = {
    time_tasks: tasks,
    time_task_identifiers: [{ task_id: "draft", identifier: "HOME-42", is_current: true }],
    time_workflow_states: [
      { id: "done", type: "completed", is_type_default: true, team_id: team.id },
    ],
    time_teams: [{ id: team.id, estimate_unit: "minutes" }],
    time_projects: [],
    time_directions: [],
    time_project_teams: [],
    time_planner_preferences: null,
    time_work_intervals: [],
    time_weekly_goals: weekGoals.map(({ id, title }) => ({
      id,
      title,
      week_start: "2028-03-13",
      time_goal_tasks: [],
      time_goal_directions: [],
    })),
  };
  fetchDb.mockImplementation(async (input, init) => {
    const url = new URL(String(input));
    const endpoint = url.pathname.split("/").at(-1)!;
    const fields = JSON.parse(String(init?.body ?? "{}")) as Fields;
    const request = { endpoint, fields };
    requests.push(request);
    const response = respond?.(request, url.searchParams);
    if (response) return response;
    const owner = url.searchParams.get("member_id")?.replace("eq.", "");
    switch (endpoint) {
      case "time_calendar_range":
        return Response.json(
          plans.filter(
            (entry) => entry.member_id === fields.p_member_id && entry.plan_date === fields.p_from,
          ),
        );
      case "time_plans":
        return Response.json(
          plans.filter(
            (entry) =>
              entry.member_id === owner &&
              !entry.completed_at &&
              !entry.canceled_at &&
              !entry.deleted_at,
          ),
        );
      case "time_read_goal_periods":
        return Response.json(
          fields.p_week_start === "2028-03-13"
            ? weekGoals.map((goal) => ({
                goal_id: goal.id,
                status: goal.status,
                task_ids: goal.taskIds,
                completed_task_ids: [],
                work_seconds: 0,
              }))
            : [],
        );
      case "time_planner_member_zone":
        return Response.json("Pacific/Auckland");
      default:
        if (endpoint in reads) return Response.json(reads[endpoint]);
        throw new Error(`Unexpected Supabase request: ${endpoint}`);
    }
  });
  return (endpoint: string) =>
    requests.filter((request) => request.endpoint === endpoint).map(({ fields }) => fields);
}

function show(workspace = data) {
  const user = userEvent.setup();
  const cache = new QueryClient();
  const ui = render(
    <QueryClientProvider client={cache}>
      <NextIntlClientProvider locale="en" timeZone="UTC" messages={messages}>
        <TimeToday data={workspace} />
      </NextIntlClientProvider>
    </QueryClientProvider>,
  );
  return { user, ui, cache };
}

const failure = (code: string, status = 400) =>
  Response.json({ code, message: "Failed" }, { status });
const button = (name: string) => screen.getByRole("button", { name });
const selectDay = (date: string) =>
  fireEvent.change(screen.getByLabelText("Selected day"), { target: { value: date } });

beforeEach(() => {
  readSession.mockReset();
  vi.useFakeTimers({ toFake: ["Date"] });
  vi.setSystemTime(new Date(`${day}T12:15:00Z`));
});
afterEach(() => vi.useRealTimers());

function showScheduledDay() {
  backend({
    tasks: [task("draft", "Draft budget"), task("approvals", "Collect approvals")],
    plans: [
      plan("all-day", "Company holiday", { time_mode: "all_day" }),
      plan("draft-slot", null, { kind: "task", task_id: "draft", estimate_minutes: 30 }),
      plan("late", "Late meeting", {
        time_mode: "timed",
        starts_at: `${day}T16:00:00Z`,
        duration_minutes: 60,
        sort_order: 1,
      }),
      plan("early", "Early meeting", {
        time_mode: "timed",
        starts_at: `${day}T09:00:00Z`,
        duration_minutes: 45,
        sort_order: 2,
        completed_at: day,
      }),
    ],
  });
  return show();
}

it("groups slots by timing and retains the load when returning from the scale", async () => {
  const { user } = showScheduledDay();
  expect(await screen.findByRole("region", { name: "All day · 1" })).toHaveTextContent(
    "Company holiday",
  );
  expect(screen.getByRole("region", { name: "No time · 1" })).toHaveTextContent("Draft budget");
  const timed = within(screen.getByRole("region", { name: "Scheduled times" }));
  expect(timed.getByRole("heading")).toHaveTextContent("Scheduled times By time");
  expect(
    timed
      .getAllByRole("button", { name: /^(Early|Late) meeting$/ })
      .map((node) => node.textContent),
  ).toEqual(["Early meeting", "Late meeting"]);
  const meter = screen.getByRole("meter", { name: "Day goal" });
  expect(meter).toHaveAttribute("aria-valuetext", "Planned 135 of 240 min");
  expect(screen.getByText("March 15, 2028")).toHaveAttribute("aria-current", "date");
  expect(screen.queryByRole("button", { name: "Go to today" })).not.toBeInTheDocument();
  const list = button("List");
  const scale = button("Day scale");
  expect(list).toHaveAttribute("aria-pressed", "true");
  expect(scale).toHaveAttribute("aria-pressed", "false");
  await user.click(scale);
  expect(scale).toHaveAttribute("aria-pressed", "true");
  expect(list).toHaveAttribute("aria-pressed", "false");
  await user.click(list);
  expect(list).toHaveAttribute("aria-pressed", "true");
  expect(screen.getByText("Done 1", { exact: true })).toBeVisible();
  expect(screen.getByText("Left 3", { exact: true })).toBeVisible();
});

it("preserves total planned minutes while filtering slots by goal", async () => {
  const { user } = showScheduledDay();
  const meter = await screen.findByRole("meter", { name: "Day goal" });
  expect(screen.getByText("0/2", { exact: true })).toBeVisible();
  await user.click(button("Budget approved"));
  const filter = screen.getByRole("combobox", { name: "Filter by goal" });
  expect(filter).toHaveValue("budget");
  expect(screen.queryByRole("button", { name: "Company holiday" })).not.toBeInTheDocument();
  expect(screen.queryByRole("region", { name: "Scheduled times" })).not.toBeInTheDocument();
  expect(screen.getByRole("region", { name: "Weekly goal tasks" })).toHaveTextContent(
    "Collect approvals",
  );
  expect(meter).toHaveAttribute("aria-valuetext", "Planned 135 of 240 min");
  await user.click(button("Budget approved"));
  expect(filter).toHaveValue("");
  await user.selectOptions(filter, "office");
  expect(screen.queryByRole("region", { name: "Weekly goal tasks" })).not.toBeInTheDocument();
  expect(screen.getByText("No slots planned for this day.")).toBeVisible();
});

it("retains the selected goal within the week and resets it across week boundaries", async () => {
  backend();
  const { user } = show();
  const filter = await screen.findByRole("combobox", { name: "Filter by goal" });
  await user.selectOptions(filter, "office");
  await user.click(button("Previous day"));
  expect(screen.getByLabelText("Selected day")).toHaveValue("2028-03-14");
  expect(screen.getByText("March 14, 2028")).not.toHaveAttribute("aria-current");
  expect(await screen.findByRole("combobox", { name: "Filter by goal" })).toHaveValue("office");
  selectDay("2028-03-20");
  expect(await screen.findByText("No goals this week.")).toBeVisible();
  expect(screen.queryByRole("combobox", { name: "Filter by goal" })).not.toBeInTheDocument();
  await user.click(button("Go to today"));
  expect(await screen.findByRole("combobox", { name: "Filter by goal" })).toHaveValue("");
  expect(screen.getByLabelText("Selected day")).toHaveValue(day);
});

it("positions the current time, overnight and canceled slots on the day scale", async () => {
  backend({
    plans: [
      plan("late", "Overnight watch", {
        time_mode: "timed",
        starts_at: `${day}T23:40:00Z`,
        duration_minutes: 70,
      }),
      plan("canceled", null, {
        time_mode: "timed",
        starts_at: `${day}T11:00:00Z`,
        duration_minutes: 20,
        canceled_at: day,
      }),
    ],
  });
  const { user } = show();
  await user.click(await screen.findByRole("button", { name: "Day scale" }));
  expect(button("Day scale")).toHaveAttribute("aria-pressed", "true");
  const scale = screen.getByRole("region", { name: "Day scale" });
  expect(screen.getByLabelText("Now, 12:15")).toHaveStyle({ top: "833px" });
  expect(scale.firstElementChild).toHaveStyle({ height: "1632px" });
  expect(within(scale).getByText("23:00")).toHaveStyle({ height: "68px" });
  const schedule = within(scale).getByRole("button", { name: "Schedule at 14:00" });
  expect(schedule.parentElement).toHaveStyle({ height: "68px" });
  const cancelled = within(scale).getByRole("button", { name: "Task slot" });
  expect(cancelled).toBeVisible();
  expect(cancelled).toHaveClass("line-through");
  expect(cancelled.parentElement).toHaveClass("border-dashed", "opacity-70");
  expect(cancelled.parentElement).toHaveStyle({ top: "748px", height: "24px" });
  const late = within(scale).getByRole("button", { name: "Overnight watch ↦" });
  expect(late).toBeEnabled();
  expect(late).not.toHaveClass("line-through");
  expect(late.parentElement).not.toHaveClass("border-dashed");
  const scrollTo = vi.fn();
  scale.scrollTo = scrollTo;
  await user.click(button("Now"));
  expect(scrollTo).toHaveBeenLastCalledWith({ top: 782 });
});

it("opens a timed creation form from the day scale and keeps the view when navigating", async () => {
  backend();
  const { user } = show();
  fireEvent.click(await screen.findByRole("button", { name: "Day scale" }));
  const schedule = await screen.findByLabelText("Schedule at 14:00");
  await user.click(schedule);
  const editor = within(await screen.findByRole("dialog", { name: "Add slot" }));
  expect(await editor.findByLabelText("Start time")).toHaveValue("14:00");
  expect(editor.getByLabelText("Date", { exact: true })).toHaveValue(day);
  await user.click(editor.getByRole("button", { name: "Cancel" }));
  await user.click(button("Next day"));
  await screen.findByRole("region", { name: "Day scale" });
  expect(screen.queryByRole("button", { name: "Now" })).not.toBeInTheDocument();
  expect(screen.getByLabelText("Selected day")).toHaveValue("2028-03-16");
});

it("shows a teammate's local day after a time-zone failure and scopes slot creation to that member", async () => {
  let zoneAvailable = false;
  const requests = backend({
    respond: ({ endpoint }) =>
      endpoint === "time_planner_member_zone" && !zoneAvailable ? failure("503", 503) : undefined,
    plans: [plan("peer-slot", "Morning review", { member_id: peer.id, plan_date: "2028-03-16" })],
  });
  const { user } = show();
  await screen.findByRole("meter");
  const member = screen.getByRole("combobox", { name: "Planner owner" });
  expect(
    within(member)
      .getAllByRole("option")
      .map((option) => option.textContent),
  ).toEqual(["My plan", "Ben"]);
  await user.selectOptions(member, peer.id);
  expect(await screen.findByRole("alert")).toHaveTextContent("Could not load the day plan.");
  expect(screen.queryByLabelText("Selected day")).not.toBeInTheDocument();
  zoneAvailable = true;
  await user.click(button("Retry"));
  expect(await screen.findByRole("button", { name: "Morning review" })).toBeVisible();
  expect(screen.queryByRole("meter", { name: "Day goal" })).not.toBeInTheDocument();
  expect(screen.getByLabelText("Selected day")).toHaveValue("2028-03-16");
  expect(requests("time_calendar_range").slice(1)).toEqual([
    {
      p_workspace_id: "w",
      p_member_id: "ben",
      p_from: "2028-03-16",
      p_to: "2028-03-16",
    },
  ]);
  await user.click(button("Add to plan"));
  const dialog = within(await screen.findByRole("dialog", { name: "Add slot" }));
  expect(await dialog.findByLabelText("Date", { exact: true })).toHaveValue("2028-03-16");
});

it("blocks scheduling on another member's plan without team admin rights", async () => {
  backend({
    tasks: [task("peer-due", "Peer deadline", { assignee_member_id: peer.id, due_date: day })],
    plans: [
      plan("peer-slot", "Morning review", {
        member_id: peer.id,
        plan_date: "2028-03-16",
        time_mode: "timed",
        starts_at: "2028-03-16T08:00:00Z",
        duration_minutes: 30,
      }),
    ],
  });
  const { user } = show({
    ...data,
    links: data.links.map((link) => ({ ...link, team_role: "member" })),
  });
  await user.selectOptions(screen.getByRole("combobox", { name: "Planner owner" }), peer.id);
  const dated = within(await screen.findByRole("region", { name: "Task dates" }));
  expect(dated.getByText("Peer deadline", { exact: true })).toBeVisible();
  expect(dated.queryByRole("button", { name: "For this day" })).not.toBeInTheDocument();
  expect(dated.queryByRole("button", { name: "For today" })).not.toBeInTheDocument();
  expect(screen.queryByRole("button", { name: "Add to plan" })).not.toBeInTheDocument();
  await user.click(button("Day scale"));
  const scale = within(screen.getByRole("region", { name: "Day scale" }));
  expect(scale.getByRole("button", { name: "Morning review" })).toBeDisabled();
  expect(scale.queryByRole("button", { name: "Schedule at 08:00" })).not.toBeInTheDocument();
});

it("retries a failed day query without clearing the selected day", async () => {
  let available = false;
  const date = "2028-03-16";
  const requests = backend({
    plans: [plan("later", "Recovered review", { plan_date: date })],
    respond: ({ endpoint, fields }) =>
      endpoint === "time_calendar_range" && fields.p_from === date && !available
        ? failure("503", 503)
        : undefined,
  });
  const { user } = show();
  await screen.findByRole("meter");
  await user.click(button("Next day"));
  expect(await screen.findByRole("alert")).toHaveTextContent("Could not load the day plan.");
  available = true;
  await user.click(button("Retry"));
  expect(await screen.findByRole("button", { name: "Recovered review" })).toBeVisible();
  expect(screen.getByLabelText("Selected day")).toHaveValue(date);
  expect(screen.queryByRole("alert")).not.toBeInTheDocument();
  expect(requests("time_planner_member_zone")).toHaveLength(0);
});

it("keeps a teammate's resolved zone when retrying their day plan", async () => {
  let available = false;
  const requests = backend({
    plans: [plan("peer-slot", "Morning review", { member_id: peer.id, plan_date: "2028-03-16" })],
    respond: ({ endpoint, fields }) =>
      endpoint === "time_calendar_range" && fields.p_member_id === peer.id && !available
        ? failure("503", 503)
        : undefined,
  });
  const { user } = show();
  await screen.findByRole("meter");
  await user.selectOptions(screen.getByRole("combobox", { name: "Planner owner" }), peer.id);
  expect(await screen.findByRole("alert")).toHaveTextContent("Could not load the day plan.");
  available = true;
  await user.click(button("Retry"));
  expect(await screen.findByRole("button", { name: "Morning review" })).toBeVisible();
  expect(requests("time_planner_member_zone")).toEqual([
    { p_workspace_id: "w", p_member_id: peer.id },
  ]);
});

it("reuses a failed quick-schedule request and sends past dates through confirmation", async () => {
  const due = task("draft", "Draft budget", { due_date: "2028-03-14" });
  const unscheduled = task("approvals", "Collect approvals");
  const plans: TimePlan[] = [];
  let available = false;
  const requests = backend({
    tasks: [due, unscheduled],
    plans,
    respond: ({ endpoint }) => {
      if (endpoint === "time_apply_plan_action") {
        plans.length = 0;
        return Response.json("task-slot");
      }
      if (endpoint !== "time_create_plan") return undefined;
      if (!available) return failure("PT409", 409);
      plans.push(plan("task-slot", null, { kind: "task", task_id: due.id }));
      return Response.json("task-slot");
    },
  });
  const { user } = show();
  const dated = within(await screen.findByRole("region", { name: "Task dates" }));
  await user.click(dated.getByRole("button", { name: "For today" }));
  expect(await screen.findByRole("alert")).toHaveTextContent(
    "The item changed. Review the latest values and try again.",
  );
  available = true;
  await user.click(dated.getByRole("button", { name: "For today" }));
  expect(await screen.findByRole("button", { name: "Draft budget" })).toBeVisible();
  expect(screen.queryByRole("region", { name: "Task dates" })).not.toBeInTheDocument();
  const writes = requests("time_create_plan");
  expect(writes).toEqual([
    {
      p_workspace_id: "w",
      p_request_id: expect.any(String),
      p_fields: {
        kind: "task",
        member_id: me.id,
        task_id: due.id,
        plan_date: day,
        time_mode: "date_only",
      },
    },
    writes[0],
  ]);
  await user.click(button("Actions for Draft budget"));
  await user.click(screen.getByRole("menuitem", { name: "Cancel slot" }));
  const availableAgain = within(await screen.findByRole("region", { name: "Task dates" }));
  await user.click(availableAgain.getByRole("button", { name: "For today" }));
  expect(await screen.findByRole("button", { name: "Draft budget" })).toBeVisible();
  expect(requests("time_create_plan")[2]).toEqual({
    ...writes[0],
    p_request_id: expect.any(String),
  });
  expect(requests("time_create_plan")[2].p_request_id).not.toBe(writes[0].p_request_id);
  await user.click(button("Previous day"));
  const goalTasks = within(await screen.findByRole("region", { name: "Weekly goal tasks" }));
  expect(goalTasks.getByText("Collect approvals", { exact: true })).toBeVisible();
  await user.click(goalTasks.getByRole("button", { name: "For this day" }));
  const editor = within(await screen.findByRole("dialog", { name: "Add slot" }));
  expect(
    await editor.findByText("The selected day has already passed.", { exact: true }),
  ).toBeVisible();
  expect(editor.getByLabelText("Date", { exact: true })).toHaveValue("2028-03-14");
  expect(requests("time_create_plan")).toHaveLength(3);
});

it("retains a failed due-date edit, then clears the old task date on success", async () => {
  const due = task("draft", "Draft budget", { due_date: day });
  let available = false;
  const requests = backend({
    tasks: [due],
    respond: ({ endpoint, fields }) => {
      if (endpoint !== "time_update_task") return undefined;
      if (!available) return failure("503", 503);
      due.due_date = (fields.p_patch as { due_date: string | null }).due_date;
      return Response.json(null);
    },
  });
  const { user } = show();
  await user.click(await screen.findByRole("button", { name: "Move date" }));
  const editor = within(screen.getByRole("dialog", { name: "Move date" }));
  expect(editor.getByRole("button", { name: "Save" })).toBeDisabled();
  expect(editor.getByLabelText("Task date")).toHaveValue(day);
  fireEvent.change(editor.getByLabelText("Task date"), { target: { value: "" } });
  await user.click(editor.getByRole("button", { name: "Save" }));
  expect(await editor.findByRole("alert")).toHaveTextContent("Changes were not saved.");
  expect(editor.getByLabelText("Task date")).toHaveValue("");
  await user.click(editor.getByRole("button", { name: "Cancel" }));
  await user.click(button("Move date"));
  const reopened = within(screen.getByRole("dialog", { name: "Move date" }));
  expect(reopened.queryByRole("alert")).not.toBeInTheDocument();
  expect(reopened.getByLabelText("Task date")).toHaveValue(day);
  fireEvent.change(reopened.getByLabelText("Task date"), { target: { value: "" } });
  available = true;
  await user.click(reopened.getByRole("button", { name: "Save" }));
  await waitFor(() =>
    expect(screen.queryByRole("region", { name: "Task dates" })).not.toBeInTheDocument(),
  );
  expect(screen.queryByRole("dialog", { name: "Move date" })).not.toBeInTheDocument();
  expect(requests("time_update_task")).toEqual(
    Array(2).fill({
      p_workspace_id: "w",
      p_task_id: due.id,
      p_expected_revision: 3,
      p_patch: { due_date: null },
    }),
  );
});

it("keeps a date editor open during a pending save and permits Escape after it fails", async () => {
  const result = Promise.withResolvers<Response>();
  const requests = backend({
    tasks: [task("draft", "Draft budget", { due_date: day })],
    respond: ({ endpoint }) => (endpoint === "time_update_task" ? result.promise : undefined),
  });
  const { user } = show();
  await user.click(await screen.findByRole("button", { name: "Move date" }));
  const dialog = screen.getByRole("dialog", { name: "Move date" });
  const editor = within(dialog);
  fireEvent.change(editor.getByLabelText("Task date"), { target: { value: "2028-03-16" } });
  await user.click(editor.getByRole("button", { name: "Save" }));
  await waitFor(() =>
    expect(requests("time_update_task")).toEqual([
      {
        p_workspace_id: "w",
        p_task_id: "draft",
        p_expected_revision: 3,
        p_patch: { due_date: "2028-03-16" },
      },
    ]),
  );
  expect(editor.getByRole("button", { name: "Cancel" })).toBeDisabled();
  expect(screen.getByRole("button", { name: "Add to plan", hidden: true })).toBeDisabled();
  await user.keyboard("{Escape}");
  expect(dialog).toBeVisible();
  await act(async () => result.resolve(failure("503", 503)));
  expect(await editor.findByRole("alert")).toHaveTextContent("Changes were not saved.");
  await user.keyboard("{Escape}");
  await waitFor(() => expect(dialog).not.toBeInTheDocument());
  expect(button("Add to plan")).toBeEnabled();
});

it("offers parent-only completion after the server requires a subtask decision", async () => {
  const parent = task("draft", "Draft budget");
  const child = task("approvals", "Collect approvals", { parent_task_id: parent.id });
  const closed = task("already-done", "Find receipts", {
    parent_task_id: parent.id,
    completed_at: day,
  });
  const requests = backend({
    tasks: [parent, child, closed],
    respond: ({ endpoint, fields }) => {
      if (endpoint !== "time_complete_task") return undefined;
      if (!fields.p_mode) return failure("PT422", 422);
      parent.completed_at = day;
      return Response.json("completed");
    },
  });
  const { user } = show();
  await user.click(await screen.findByRole("button", { name: "Complete Draft budget" }));
  const confirm = within(await screen.findByRole("dialog", { name: "Complete parent task" }));
  expect(confirm.getByText("This task has 1 open subtask.", { exact: true })).toBeVisible();
  expect(confirm.queryByText(messages.time.task.blockedWarning)).not.toBeInTheDocument();
  await user.click(confirm.getByRole("button", { name: "Only the parent" }));
  await waitFor(() => expect(screen.queryByRole("dialog")).not.toBeInTheDocument());
  expect(screen.getByRole("region", { name: "Weekly goal tasks" })).toHaveTextContent(
    "Collect approvals",
  );
  expect(screen.queryByRole("button", { name: "Complete Draft budget" })).not.toBeInTheDocument();
  const common = {
    p_workspace_id: "w",
    p_task_id: parent.id,
    p_expected_revision: 3,
    p_state_id: "done",
  };
  expect(requests("time_complete_task")).toEqual([common, { ...common, p_mode: "parent" }]);
});

it("handles an ordinary task conflict without opening the family completion dialog", async () => {
  const requests = backend({
    tasks: [task("draft", "Draft budget", { due_date: day })],
    plans: [plan("planned-draft", null, { kind: "task", task_id: "draft" })],
    respond: ({ endpoint }) =>
      endpoint === "time_complete_task" ? failure("PT409", 409) : undefined,
  });
  const { user } = show();
  await user.click(await screen.findByRole("button", { name: "Actions for Draft budget" }));
  await user.click(screen.getByRole("menuitem", { name: messages.time.planner.completeTask }));
  expect(await screen.findByRole("alert")).toHaveTextContent(
    "The item changed. Review the latest values and try again.",
  );
  expect(screen.queryByRole("dialog")).not.toBeInTheDocument();
  expect(requests("time_complete_task")).toEqual([
    { p_workspace_id: "w", p_task_id: "draft", p_expected_revision: 3, p_state_id: "done" },
  ]);
});

it("reports a session failure during quick scheduling without treating it as a slot conflict", async () => {
  const requests = backend({ tasks: [task("draft", "Draft budget", { due_date: day })] });
  const { user } = show();
  const dated = within(await screen.findByRole("region", { name: "Task dates" }));
  readSession.mockRejectedValueOnce(
    Object.assign(new Error("Unexpected session error"), { code: "PT409" }),
  );
  await user.click(dated.getByRole("button", { name: "For today" }));
  expect(await screen.findByRole("alert")).toHaveTextContent("Changes were not saved.");
  expect(dated.getByText("Draft budget")).toBeVisible();
  expect(requests("time_create_plan")).toHaveLength(0);
});

it.each([
  { role: "guest", taskTeam: "home" },
  { role: "member", taskTeam: "old" },
])(
  "does not complete tasks from editable slots when $role cannot write in $taskTeam",
  async ({ role, taskTeam }) => {
    const requests = backend({
      tasks: [task("draft", "Draft budget", { team_id: taskTeam })],
      plans: [plan("draft-slot", null, { kind: "task", task_id: "draft" })],
      respond: ({ endpoint }) =>
        endpoint === "time_workflow_states"
          ? Response.json([
              { id: "done", type: "completed", is_type_default: true, team_id: taskTeam },
            ])
          : undefined,
    });
    const { user } = show({ ...data, me: { ...me, role } });
    await user.click(await screen.findByRole("button", { name: "Actions for Draft budget" }));
    await user.click(screen.getByRole("menuitem", { name: messages.time.planner.completeTask }));
    expect(screen.getByRole("button", { name: "Draft budget" })).toBeVisible();
    expect(screen.queryByRole("alert")).not.toBeInTheDocument();
    expect(requests("time_complete_task")).toHaveLength(0);
  },
);

it("does not attempt completion until a default completed state is available", async () => {
  const requests = backend({
    tasks: [task("draft", "Draft budget")],
    respond: ({ endpoint }) =>
      endpoint === "time_workflow_states"
        ? Response.json([
            { id: "alternate", team_id: "home", type: "completed", is_type_default: false },
          ])
        : undefined,
  });
  const { user } = show();
  await user.click(await screen.findByRole("button", { name: "Complete Draft budget" }));
  expect(screen.getByRole("button", { name: "Complete Draft budget" })).toBeEnabled();
  expect(screen.queryByRole("alert")).not.toBeInTheDocument();
  expect(requests("time_complete_task")).toHaveLength(0);
});

it("opens the overdue review and moves an elapsed timed task to today's unscheduled list", async () => {
  const late = task("draft", "Draft budget");
  const overdue = plan("older", null, {
    kind: "task",
    task_id: late.id,
    plan_date: "2028-03-14",
    starts_at: "2028-03-14T09:00:00Z",
    time_mode: "timed",
    duration_minutes: 35,
  });
  const requests = backend({
    tasks: [late],
    plans: [overdue],
    respond: ({ endpoint }) => {
      if (endpoint !== "time_apply_plan_action") return undefined;
      Object.assign(overdue, {
        plan_date: day,
        time_mode: "date_only",
        starts_at: null,
        duration_minutes: null,
        estimate_minutes: 35,
      });
      return Response.json("older");
    },
  });
  const { user } = show();
  await user.click(await screen.findByRole("button", { name: "1 overdue slot" }));
  const review = within(screen.getByRole("dialog", { name: "Review overdue slots" }));
  expect(review.getByText("Draft budget", { exact: true })).toBeVisible();
  await user.click(review.getByRole("button", { name: "Review Draft budget" }));
  await user.click(screen.getByRole("menuitem", { name: "Move to today" }));
  expect(await review.findByText("0 overdue slots", { exact: true })).toBeVisible();
  expect(review.queryByRole("list")).not.toBeInTheDocument();
  expect(review.queryByLabelText("Choose a day")).not.toBeInTheDocument();
  await user.click(review.getByRole("button", { name: "Close" }));
  const untimed = screen.getByRole("region", { name: "No time · 1" });
  expect(untimed).toHaveTextContent("Draft budget");
  expect(untimed).toHaveTextContent("35 min");
  expect(requests("time_apply_plan_action")).toEqual([
    {
      p_workspace_id: "w",
      p_plan_id: "older",
      p_expected_revision: 5,
      p_action: { type: "update", plan_date: day, time_mode: "date_only", estimate_minutes: 35 },
    },
  ]);
});

it("filters recorded items on the day scale while the daily time goal still reflects all work", async () => {
  function interval(
    id: string,
    title: string,
    taskId: string | null,
    start: string,
    end: string,
    approximate = false,
  ) {
    return {
      id,
      member_id: me.id,
      start_at: `${day}T${start}:00Z`,
      end_at: `${day}T${end}:00Z`,
      tz: "UTC",
      source: "manual",
      revision: 1,
      session_id: id,
      is_time_approximate: approximate,
      session: { id, title, task_id: taskId, is_unplanned: false },
    };
  }
  backend({
    respond: ({ endpoint }) =>
      endpoint === "time_work_intervals"
        ? Response.json([
            interval("other-record", "Unrelated task", "other", "07:30", "08:00"),
            interval("draft-record", "Draft editing", "draft", "08:00", "09:00"),
            interval("email-record", "Email cleanup", null, "09:30", "10:00"),
            interval("approx-record", "Lookup notes", "draft", "10:00", "10:30", true),
          ])
        : undefined,
  });
  const { user } = show({ ...data, settings: { ...data.settings, show_time_tracking: true } });
  expect(button("Add time")).toBeVisible();
  expect(await screen.findByRole("meter", { name: "Daily time goal" })).toHaveAttribute(
    "aria-valuenow",
    "9000",
  );
  expect(screen.getByRole("heading", { name: "Recorded time" })).toBeVisible();
  expect(
    screen.queryByRole("heading", { name: "Recorded without an exact time" }),
  ).not.toBeInTheDocument();
  expect(screen.getByText("Draft editing", { exact: true })).toBeVisible();
  expect(screen.getByText("Email cleanup", { exact: true })).toBeVisible();
  await user.click(button("Day scale"));
  const scale = within(screen.getByRole("region", { name: "Day scale" }));
  expect(scale.getByRole("button", { name: "Draft editing" })).toBeEnabled();
  expect(scale.getByRole("button", { name: "Email cleanup" })).toBeEnabled();
  expect(screen.queryByRole("heading", { name: "Recorded time" })).not.toBeInTheDocument();
  expect(screen.getByRole("heading", { name: "Recorded without an exact time" })).toBeVisible();
  expect(screen.getByText("Lookup notes", { exact: true })).toBeVisible();
  expect(screen.getAllByText("Draft editing", { exact: true })).toHaveLength(1);
  await user.selectOptions(screen.getByRole("combobox", { name: "Filter by goal" }), "budget");
  expect(scale.getByRole("button", { name: "Draft editing" })).toBeEnabled();
  expect(scale.queryByRole("button", { name: "Email cleanup" })).not.toBeInTheDocument();
  expect(scale.queryByRole("button", { name: "Unrelated task" })).not.toBeInTheDocument();
  expect(screen.getByRole("meter", { name: "Daily time goal" })).toHaveAttribute(
    "aria-valuenow",
    "9000",
  );
});

it("persists weekly goal disclosure on the owner's plan and respects their chosen sort", async () => {
  let collapsed = true;
  const requests = backend({
    plans: [
      plan("budget", "Budget meeting", {
        time_mode: "timed",
        starts_at: `${day}T14:00:00Z`,
        duration_minutes: 30,
        priority_override: 1,
      }),
      plan("team", "Team meeting", {
        time_mode: "timed",
        starts_at: `${day}T09:00:00Z`,
        duration_minutes: 30,
        priority_override: 2,
      }),
    ],
    respond: ({ endpoint, fields }) => {
      if (endpoint === "time_planner_preferences") {
        return Response.json([
          { goal_minutes: 60, planner_sort: "priority", today_goals_collapsed: collapsed },
        ]);
      }
      if (endpoint === "time_save_planner_preferences") {
        collapsed = (fields.p_patch as { today_goals_collapsed: boolean }).today_goals_collapsed;
        return Response.json(null);
      }
    },
  });
  const { user } = show();
  const summary = await screen.findByText("2 weekly goals", { exact: true });
  expect(screen.getByRole("meter")).toHaveAttribute("aria-valuetext", "Planned 60 of 60 min");
  expect(summary.closest("details")).not.toHaveAttribute("open");
  fireEvent(summary.parentElement!, new Event("toggle", { bubbles: true }));
  await user.click(summary);
  expect(await screen.findByRole("button", { name: "Budget approved" })).toBeVisible();
  const timed = within(screen.getByRole("region", { name: "Scheduled times" }));
  expect(timed.getByRole("heading")).toHaveTextContent("Scheduled times By priority");
  expect(
    timed
      .getAllByRole("button", { name: /^(Budget|Team) meeting$/ })
      .map((node) => node.textContent),
  ).toEqual(["Budget meeting", "Team meeting"]);
  await waitFor(() =>
    expect(requests("time_save_planner_preferences")).toEqual([
      {
        p_workspace_id: "w",
        p_patch: { today_goals_collapsed: false },
      },
    ]),
  );
});

it("keeps weekly disclosure changes local when preferences have not loaded or belong to a teammate", async () => {
  const preferences = Promise.withResolvers<Response>();
  const requests = backend({
    respond: ({ endpoint }) =>
      endpoint === "time_planner_preferences" ? preferences.promise : undefined,
  });
  const { user } = show();
  const selfSummary = await screen.findByText("2 weekly goals", { exact: true });
  await user.click(selfSummary);
  expect(selfSummary.closest("details")).not.toHaveAttribute("open");
  expect(requests("time_save_planner_preferences")).toHaveLength(0);
  await act(async () => preferences.resolve(Response.json(null)));
  await user.selectOptions(screen.getByRole("combobox", { name: "Planner owner" }), peer.id);
  const peerSummary = await screen.findByText("2 weekly goals", { exact: true });
  await user.click(peerSummary);
  expect(peerSummary.closest("details")).not.toHaveAttribute("open");
  expect(requests("time_save_planner_preferences")).toHaveLength(0);
});

it("shows when a weekly disclosure preference fails to save", async () => {
  const requests = backend({
    respond: ({ endpoint }) => {
      if (endpoint === "time_planner_preferences")
        return Response.json([
          { goal_minutes: 75, planner_sort: "manual", today_goals_collapsed: true },
        ]);
      if (endpoint === "time_save_planner_preferences") return failure("503", 503);
    },
  });
  const { user } = show();
  const summary = await screen.findByText("2 weekly goals", { exact: true });
  await waitFor(() => expect(summary.closest("details")).not.toHaveAttribute("open"));
  await user.click(summary);
  expect(await screen.findByRole("alert")).toHaveTextContent("Changes were not saved.");
  expect(requests("time_save_planner_preferences")).toEqual([
    { p_workspace_id: "w", p_patch: { today_goals_collapsed: false } },
  ]);
});

it("lets a guest review goals and task dates without edit or schedule controls", async () => {
  backend({
    tasks: [
      task("draft", "Draft budget", { due_date: day }),
      task("approvals", "Collect approvals", { due_date: day, team_id: "old" }),
    ],
  });
  show({ ...data, me: { ...me, role: "guest" }, members: [me] });
  const goalTasks = within(await screen.findByRole("region", { name: "Weekly goal tasks" }));
  const dates = within(screen.getByRole("region", { name: "Task dates" }));
  expect(screen.getByText("My plan", { exact: true })).toBeVisible();
  expect(goalTasks.getByText("Draft budget", { exact: true })).toBeVisible();
  expect(goalTasks.getByRole("heading").querySelector("svg.lucide-target")).toHaveAttribute(
    "aria-hidden",
    "true",
  );
  expect(dates.getByText("Collect approvals", { exact: true })).toBeVisible();
  expect(dates.getByRole("heading").querySelector("svg.lucide-calendar-days")).toHaveAttribute(
    "aria-hidden",
    "true",
  );
  expect(dates.getAllByText("Mar 15, 2028")).toHaveLength(2);
  expect(goalTasks.queryByText("Mar 15, 2028")).not.toBeInTheDocument();
  expect(goalTasks.queryAllByRole("button")).toEqual([]);
  expect(dates.queryAllByRole("button")).toEqual([]);
  expect(screen.queryByRole("button", { name: "Add to plan" })).not.toBeInTheDocument();
});

it("keeps a meeting visible on failure and exposes reopen after successfully canceling it", async () => {
  const meeting = plan("retro", "Team retro");
  let available = false;
  const requests = backend({
    plans: [meeting],
    respond: ({ endpoint }) => {
      if (endpoint !== "time_apply_plan_action") return undefined;
      if (!available) return failure("503", 503);
      meeting.canceled_at = day;
      return Response.json("retro");
    },
  });
  const { user } = show();
  async function actions() {
    await user.click(await screen.findByRole("button", { name: "Actions for Team retro" }));
    return within(screen.getByRole("menu"));
  }
  await user.click((await actions()).getByRole("menuitem", { name: "Cancel slot" }));
  expect(await screen.findByRole("alert")).toHaveTextContent("Changes were not saved.");
  expect((await actions()).getByRole("menuitem", { name: "Took place" })).toBeVisible();
  available = true;
  await user.click(screen.getByRole("menuitem", { name: "Cancel slot" }));
  expect(await screen.findByText("Home · Canceled", { exact: true })).toBeVisible();
  expect(screen.queryByRole("alert")).not.toBeInTheDocument();
  expect((await actions()).getByRole("menuitem", { name: "Reopen slot" })).toBeVisible();
  expect(requests("time_apply_plan_action")).toEqual(
    Array(2).fill({
      p_workspace_id: "w",
      p_plan_id: "retro",
      p_expected_revision: 5,
      p_action: { type: "cancel" },
    }),
  );
});

it("keeps the selected date on an empty edit and follows the local day when midnight passes", async () => {
  vi.useRealTimers();
  vi.useFakeTimers({ toFake: ["Date", "setInterval", "clearInterval"] });
  vi.setSystemTime(new Date(`${day}T23:59:45Z`));
  const requests = backend({
    plans: [plan("next", "Morning reset", { plan_date: "2028-03-16" })],
  });
  const workspace = {
    ...data,
    members: [me],
    links: data.links.filter((link) => link.member_id === me.id),
  };
  const addInterval = vi.spyOn(window, "setInterval");
  const clearInterval = vi.spyOn(window, "clearInterval");
  const { ui } = show(workspace);
  await screen.findByRole("meter");
  expect(screen.queryByRole("combobox", { name: "Planner owner" })).not.toBeInTheDocument();
  expect(screen.getByText("My plan")).toBeVisible();
  expect(screen.getByLabelText("Selected day")).toHaveValue(day);
  selectDay("");
  expect(screen.getByLabelText("Selected day")).toHaveValue(day);
  selectDay("2028-03-16");
  selectDay(day);
  act(() => vi.advanceTimersByTime(30_000));
  expect(await screen.findByRole("button", { name: "Morning reset" })).toBeVisible();
  expect(screen.getByLabelText("Selected day")).toHaveValue("2028-03-16");
  ui.unmount();
  const timers = addInterval.mock.calls.flatMap(([, ms], i) =>
    ms === 30_000 ? [addInterval.mock.results[i].value] : [],
  );
  expect(timers).toHaveLength(1);
  expect(clearInterval).toHaveBeenCalledWith(timers[0]);
  addInterval.mockRestore();
  clearInterval.mockRestore();
  expect(requests("time_calendar_range").at(-1)).toMatchObject({
    p_from: "2028-03-16",
    p_to: "2028-03-16",
  });
});

it("starts the read-only scale at the earliest recorded work and restores slot controls when enabled", () => {
  const planned = plan("plan", "Morning review", {
    time_mode: "timed",
    starts_at: `${day}T10:00:00Z`,
    duration_minutes: 15,
  });
  const record = {
    id: "record",
    member_id: "ben",
    start_at: `${day}T07:00:00Z`,
    end_at: `${day}T07:30:00Z`,
    tz: "UTC",
    source: "manual",
    revision: 1,
    is_time_approximate: false,
    session: { id: "record", title: "Early work" },
  } as TrackingEntry;
  const onOpen = vi.fn();
  const component = ({
    pending,
    canAdd,
    actual,
  }: {
    pending: boolean;
    canAdd: boolean;
    actual: boolean;
  }) => (
    <NextIntlClientProvider locale="en" timeZone="UTC" messages={messages}>
      <TodayScale
        slots={[{ plan: planned, title: "Morning review", editable: true }]}
        date={day}
        now={new Date(`${day}T12:15:00Z`)}
        zone="UTC"
        isToday={false}
        pending={pending}
        canAdd={canAdd}
        onOpen={onOpen}
        onAction={vi.fn()}
        onCompleteTask={vi.fn()}
        actual={
          actual
            ? {
                data,
                now: Date.parse(`${day}T12:15:00Z`),
                slices: [
                  {
                    record,
                    from: Date.parse(record.start_at),
                    to: Date.parse(record.end_at!),
                    startClipped: false,
                    endClipped: false,
                  },
                ],
              }
            : undefined
        }
      />
    </NextIntlClientProvider>
  );
  const cache = new QueryClient();
  const view = render(component({ pending: true, canAdd: false, actual: true }), {
    wrapper: ({ children }) => <QueryClientProvider client={cache}>{children}</QueryClientProvider>,
  });
  const scale = screen.getByRole("region", { name: "Day scale" });
  expect(scale.scrollTop).toBe(442);
  expect(screen.getByText(messages.time.tracking.actual)).toBeVisible();
  expect(within(scale).getByRole("button", { name: "Morning review" })).toBeDisabled();
  expect(within(scale).getByRole("button", { name: "Early work" })).toBeDisabled();
  expect(screen.queryByRole("button", { name: "Now" })).not.toBeInTheDocument();
  expect(screen.queryByLabelText(/Now,/)).not.toBeInTheDocument();
  expect(
    within(scale).queryByRole("button", { name: "Schedule at 10:00" }),
  ).not.toBeInTheDocument();
  view.rerender(component({ pending: false, canAdd: true, actual: false }));
  expect(scale.scrollTop).toBe(646);
  expect(screen.queryByText(messages.time.tracking.actual)).toBeNull();
  fireEvent.click(within(scale).getByRole("button", { name: "Morning review" }));
  fireEvent.click(within(scale).getByRole("button", { name: "Schedule at 10:00" }));
  expect(onOpen.mock.calls).toEqual([
    [{ plan: planned, date: day }],
    [{ date: day, startTime: "10:00" }],
  ]);
});

it("applies overdue actions only to editable slots and leaves review open on partial failure", async () => {
  const previous = "2028-03-14";
  const first = plan("first", "First review", {
    plan_date: previous,
    starts_at: `${previous}T08:30:00Z`,
    time_mode: "timed",
    duration_minutes: 45,
  });
  const second = plan("second", "Second review", { plan_date: previous });
  const locked = plan("locked", "Locked review", { plan_date: previous, is_read_only: true });
  const update = Promise.withResolvers<Response>();
  const onClose = vi.fn();
  const requests = backend({
    respond: ({ endpoint, fields }) => {
      if (endpoint !== "time_apply_plan_action") return undefined;
      if (fields.p_plan_id === "first") return update.promise;
      return Response.json("second");
    },
  });
  render(
    <QueryClientProvider client={new QueryClient()}>
      <NextIntlClientProvider locale="en" timeZone="UTC" messages={messages}>
        <TodayOverdue
          workspaceId="w"
          slots={[
            { plan: first, title: "First review", editable: true },
            { plan: second, title: "Second review", editable: true },
            { plan: locked, title: "Locked review", editable: false },
          ]}
          today={day}
          zone="UTC"
          onClose={onClose}
        />
      </NextIntlClientProvider>
    </QueryClientProvider>,
  );
  const review = within(screen.getByRole("dialog", { name: "Review overdue slots" }));
  expect(review.getByText("Locked review")).toBeVisible();
  expect(review.getByLabelText("Choose a day")).toBeEnabled();
  expect(review.getAllByRole("listitem")[0]).toHaveTextContent("Mar 14, 2028");
  expect(review.queryByRole("button", { name: "Review Locked review" })).not.toBeInTheDocument();
  fireEvent.change(review.getByLabelText("Choose a day"), { target: { value: previous } });
  const all = review.getByRole("button", { name: "Actions for all (2)" });
  fireEvent.keyDown(all, { key: "Enter" });
  expect(screen.getByRole("menuitem", { name: "Move to chosen day" })).toHaveAttribute(
    "aria-disabled",
    "true",
  );
  fireEvent.click(screen.getByRole("menuitem", { name: "Move to tomorrow" }));
  expect(review.getByRole("status")).toHaveTextContent("Loading");
  await waitFor(() => expect(requests("time_apply_plan_action")).toHaveLength(2));
  expect(all).toBeDisabled();
  fireEvent.keyDown(document, { key: "Escape" });
  expect(onClose).not.toHaveBeenCalled();
  await act(async () => update.resolve(failure("PT409", 409)));
  expect(await review.findByRole("alert")).toHaveTextContent("1 slot could not be updated.");
  expect(all).toBeEnabled();
  expect(requests("time_apply_plan_action")).toEqual([
    {
      p_workspace_id: "w",
      p_plan_id: "first",
      p_expected_revision: 5,
      p_action: { type: "move", plan_date: "2028-03-16" },
    },
    {
      p_workspace_id: "w",
      p_plan_id: "second",
      p_expected_revision: 5,
      p_action: { type: "move", plan_date: "2028-03-16" },
    },
  ]);
  fireEvent.keyDown(review.getByRole("button", { name: "Review Second review" }), { key: "Enter" });
  fireEvent.click(screen.getByRole("menuitem", { name: "Return to the task list" }));
  await waitFor(() =>
    expect(requests("time_apply_plan_action").at(-1)).toEqual({
      p_workspace_id: "w",
      p_plan_id: "second",
      p_expected_revision: 5,
      p_action: { type: "trash" },
    }),
  );
  expect(review.queryByRole("alert")).not.toBeInTheDocument();
});

it("moves to the chosen date, including today, and cancels individual overdue slots", async () => {
  const prior = plan("past", "Missed meeting", { plan_date: "2028-03-13" });
  const requests = backend({
    respond: ({ endpoint }) =>
      endpoint === "time_apply_plan_action" ? Response.json("past") : undefined,
  });
  render(
    <QueryClientProvider client={new QueryClient()}>
      <NextIntlClientProvider locale="en" timeZone="UTC" messages={messages}>
        <TodayOverdue
          workspaceId="w"
          slots={[{ plan: prior, title: "Missed meeting", editable: true }]}
          today={day}
          zone="UTC"
          onClose={vi.fn()}
        />
      </NextIntlClientProvider>
    </QueryClientProvider>,
  );
  const review = within(screen.getByRole("dialog", { name: "Review overdue slots" }));
  const actions = review.getByRole("button", { name: "Review Missed meeting" });
  fireEvent.keyDown(actions, { key: "Enter" });
  expect(screen.getByRole("menuitem", { name: "Move to chosen day" })).not.toHaveAttribute(
    "aria-disabled",
    "true",
  );
  fireEvent.click(screen.getByRole("menuitem", { name: "Cancel slot" }));
  await waitFor(() =>
    expect(requests("time_apply_plan_action")[0]).toMatchObject({
      p_plan_id: "past",
      p_action: { type: "cancel" },
    }),
  );
  await waitFor(() => expect(actions).toBeEnabled());
  fireEvent.change(review.getByLabelText("Choose a day"), { target: { value: "2028-03-19" } });
  fireEvent.keyDown(actions, { key: "Enter" });
  fireEvent.click(screen.getByRole("menuitem", { name: "Move to chosen day" }));
  await waitFor(() =>
    expect(requests("time_apply_plan_action")[1]).toMatchObject({
      p_plan_id: "past",
      p_action: { type: "move", plan_date: "2028-03-19" },
    }),
  );
});

it("limits scheduling to shared active teams and offers the full slot editor for a goal task", async () => {
  const foreign = { ...team, id: "separate", key: "SEP", name: "Separate" };
  const requests = backend({
    tasks: [
      task("draft", "Prepare proposal", { due_date: day }),
      task("external", "Other work", { team_id: foreign.id, due_date: day }),
      task("former", "Archived work", { team_id: "old", due_date: day }),
    ],
  });
  const { user } = show({
    ...data,
    teams: [...data.teams, foreign],
    links: [...data.links, { member_id: "unrelated", team_id: foreign.id, team_role: "member" }],
  });
  const dates = within(await screen.findByRole("region", { name: "Task dates" }));
  expect(dates.getAllByRole("button", { name: "For today" })).toHaveLength(1);
  expect(dates.queryByRole("button", { name: "Schedule…" })).not.toBeInTheDocument();
  expect(screen.queryByRole("option", { name: "Outside" })).not.toBeInTheDocument();
  const goals = within(screen.getByRole("region", { name: "Weekly goal tasks" }));
  await user.click(goals.getByRole("button", { name: "Schedule…" }));
  const editor = within(await screen.findByRole("dialog", { name: "Add slot" }));
  expect(editor.getByLabelText("Date", { exact: true })).toHaveValue(day);
  expect(await editor.findByText(/Prepare proposal/)).toBeVisible();
  expect(requests("time_create_plan")).toHaveLength(0);
});

it("uses the team's default completed state and allows dismissing a family decision", async () => {
  const requests = backend({
    tasks: [task("draft", "Complete budget")],
    respond: ({ endpoint }) => {
      if (endpoint === "time_workflow_states")
        return Response.json([
          { id: "wrong-team", team_id: "other", type: "completed", is_type_default: true },
          { id: "wrong-status", team_id: "home", type: "unstarted", is_type_default: true },
          { id: "alternate", team_id: "home", type: "completed", is_type_default: false },
          { id: "right", team_id: "home", type: "completed", is_type_default: true },
        ]);
      if (endpoint === "time_complete_task") return failure("PT422", 422);
    },
  });
  const { user } = show();
  await user.click(await screen.findByRole("button", { name: "Complete Complete budget" }));
  const dialog = await screen.findByRole("dialog", { name: "Complete parent task" });
  expect(requests("time_complete_task")).toEqual([
    expect.objectContaining({ p_state_id: "right" }),
  ]);
  await user.keyboard("{Escape}");
  await waitFor(() => expect(dialog).not.toBeInTheDocument());
  expect(requests("time_complete_task")).toHaveLength(1);
});

it("keeps a family decision open when workflow states temporarily drop out of the cache", async () => {
  const refreshed = Promise.withResolvers<Response>();
  let reloading = false;
  const requests = backend({
    tasks: [task("draft", "Draft budget")],
    respond: ({ endpoint, fields }) => {
      if (endpoint === "time_workflow_states" && reloading) return refreshed.promise;
      if (endpoint === "time_complete_task")
        return fields.p_mode ? Response.json("completed") : failure("PT422", 422);
    },
  });
  const { user, cache } = show();
  await user.click(await screen.findByRole("button", { name: "Complete Draft budget" }));
  const dialog = within(await screen.findByRole("dialog", { name: "Complete parent task" }));
  reloading = true;
  await act(async () => {
    void cache.resetQueries({ queryKey: [tasksKey, "user", "w", "list"] });
  });
  expect(await screen.findByText(messages.common.loading)).toBeInTheDocument();
  await user.click(dialog.getByRole("button", { name: "Only the parent" }));
  expect(dialog.getByText("Draft budget")).toBeVisible();
  expect(requests("time_complete_task")).toHaveLength(1);
  await act(async () =>
    refreshed.resolve(
      Response.json([
        { id: "confirmed", team_id: "home", type: "completed", is_type_default: true },
      ]),
    ),
  );
  await waitFor(() => expect(screen.queryByText(messages.common.loading)).not.toBeInTheDocument());
  await user.click(dialog.getByRole("button", { name: "Only the parent" }));
  await waitFor(() => expect(screen.queryByRole("dialog")).not.toBeInTheDocument());
  expect(requests("time_complete_task").at(-1)).toEqual({
    p_workspace_id: "w",
    p_task_id: "draft",
    p_expected_revision: 3,
    p_state_id: "confirmed",
    p_mode: "parent",
  });
});

it("holds an incomplete plan until open slots load and keeps completed goals out of the backlog", async () => {
  const open = Promise.withResolvers<Response>();
  let openFilters: URLSearchParams | undefined;
  const calls = backend({
    tasks: [task("closed-goal-task", "File receipts")],
    respond: ({ endpoint }, query) => {
      if (endpoint === "time_plans") {
        openFilters = query;
        return open.promise;
      }
      if (endpoint === "time_read_goal_periods")
        return Response.json([
          {
            goal_id: "office",
            status: "achieved",
            task_ids: ["closed-goal-task"],
            completed_task_ids: [],
            work_seconds: 0,
          },
        ]);
    },
  });
  const { user } = show();
  await waitFor(() => expect(calls("time_plans")).toHaveLength(1));
  expect(openFilters?.get("completed_at")).toBe("is.null");
  expect(openFilters?.get("canceled_at")).toBe("is.null");
  expect(screen.getByRole("status")).toHaveTextContent(messages.common.loading);
  expect(screen.queryByRole("meter")).not.toBeInTheDocument();
  await user.click(button("Add to plan"));
  const editor = within(await screen.findByRole("dialog", { name: "Add slot" }));
  expect(await editor.findByLabelText("Date", { exact: true })).toHaveValue(day);
  await user.keyboard("{Escape}");
  await waitFor(() => expect(screen.queryByRole("dialog")).not.toBeInTheDocument());
  expect(screen.queryByRole("button", { name: /overdue slot/ })).not.toBeInTheDocument();
  await act(async () => open.resolve(Response.json([])));
  expect(await screen.findByRole("button", { name: "Office ready" })).toBeVisible();
  expect(screen.queryByText("File receipts")).not.toBeInTheDocument();
  expect(screen.queryByRole("button", { name: /overdue slot/ })).not.toBeInTheDocument();
  expect(screen.getAllByText("My plan", { exact: true })).toEqual([
    within(screen.getByRole("combobox", { name: "Planner owner" })).getByRole("option", {
      name: "My plan",
    }),
  ]);
  expect(screen.queryByText(messages.common.loading)).toBeNull();
  expect(screen.queryByText("Scheduled times")).not.toBeInTheDocument();
});

it("restricts adding time to the current plan and only schedules in an owner's shared teams", async () => {
  backend({
    respond: ({ endpoint }) => (endpoint === "time_work_intervals" ? Response.json([]) : undefined),
  });
  const office = { ...team, id: "office", name: "Office" };
  const { user } = show({
    ...data,
    settings: { ...data.settings, show_time_tracking: true },
    teams: [...data.teams, office],
    links: [
      { ...data.links[0], team_role: "member" },
      data.links[1],
      { team_id: office.id, member_id: me.id, team_role: "team_admin" },
    ],
  });
  expect(await screen.findByRole("button", { name: "Add time" })).toBeEnabled();
  expect(button("Add to plan")).toBeEnabled();
  await user.selectOptions(screen.getByRole("combobox", { name: "Planner owner" }), peer.id);
  await screen.findByText("No slots planned for this day.");
  expect(screen.queryByRole("button", { name: "Add time" })).not.toBeInTheDocument();
  expect(screen.queryByRole("button", { name: "Add to plan" })).not.toBeInTheDocument();
});

it("lets an admin schedule for a teammate when only one of their teams is shared", async () => {
  backend();
  const office = { ...team, id: "office", name: "Office" };
  const { user } = show({
    ...data,
    teams: [...data.teams, office],
    links: [...data.links, { team_id: office.id, member_id: me.id, team_role: "team_admin" }],
  });
  await screen.findByRole("meter");
  await user.selectOptions(screen.getByRole("combobox", { name: "Planner owner" }), peer.id);
  await user.click(await screen.findByRole("button", { name: "Add to plan" }));
  const dialog = within(await screen.findByRole("dialog", { name: "Add slot" }));
  expect(await dialog.findByLabelText("Date", { exact: true })).toHaveValue("2028-03-16");
});

it("does not grant a non-human member day editing controls", async () => {
  backend();
  show({ ...data, me: { ...me, kind: "agent" } });
  await screen.findByRole("meter");
  expect(screen.queryByRole("button", { name: "Add to plan" })).not.toBeInTheDocument();
  expect(screen.getByLabelText("Selected day")).toHaveValue(day);
});

it("centers an empty scale at the workday and separates overlapping plan columns", () => {
  function slot(id: string, hour: string) {
    return {
      title: id,
      editable: true,
      plan: plan(id, id, {
        time_mode: "timed",
        starts_at: day + "T" + hour + ":00Z",
        duration_minutes: 60,
      }),
    };
  }
  function scale(slots: ReturnType<typeof slot>[]) {
    return (
      <NextIntlClientProvider locale="en" timeZone="UTC" messages={messages}>
        <TodayScale
          slots={slots}
          date={day}
          now={new Date(day + "T12:15:00Z")}
          zone="UTC"
          isToday={false}
          pending={false}
          canAdd={false}
          onOpen={vi.fn()}
          onAction={vi.fn()}
          onCompleteTask={vi.fn()}
          actual={{ data, now: Date.parse(day + "T12:15:00Z"), slices: [] }}
        />
      </NextIntlClientProvider>
    );
  }
  const client = new QueryClient();
  const view = render(scale([]), {
    wrapper: ({ children }) => (
      <QueryClientProvider client={client}>{children}</QueryClientProvider>
    ),
  });
  const region = screen.getByRole("region", { name: "Day scale" });
  expect(region.scrollTop).toBe(578);
  view.rerender(scale([slot("Planning", "10:00"), slot("Review", "10:30")]));
  expect(region.scrollTop).toBe(646);
  const left = button("Planning").parentElement!;
  const right = button("Review").parentElement!;
  expect(left.style.insetInlineStart).toBe("calc(0% + 0.125rem)");
  expect(right.style.insetInlineStart).toBe("calc(50% + 0.125rem)");
  expect(right.style.width).toBe("calc(50% - 0.25rem)");
  expect(left.style.width).toBe(right.style.width);
});
