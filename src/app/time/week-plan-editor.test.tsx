import React, { useState } from "react";
import { QueryClient, QueryClientProvider } from "@tanstack/react-query";
import { act, fireEvent, render, screen, waitFor, within } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { NextIntlClientProvider } from "next-intl";
import { afterEach, beforeEach, expect, it, vi } from "vitest";
import type { TimePlan } from "@/hooks/use-time-plans";
import type { TimeWorkspace } from "@/hooks/use-time-workspace";
import messages from "@/messages/en.json";
import { WeekPlanEditor, type PlanEditorTarget } from "./week-plan-editor";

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

const day = "2028-03-15";
const me = {
  id: "me",
  display_name: "Ana",
  handle: "ana",
  kind: "human",
  role: "member",
  status: "active",
  email: null,
};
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
  members: [me],
  teams: [
    team,
    { ...team, id: "office", name: "Office", key: "WORK" },
    { ...team, id: "outside", name: "Other", key: "OTHER" },
    { ...team, id: "old", name: "Former team", key: "OLD", archived_at: day },
  ],
  links: [
    ...["home", "office", "old"].map((id) => ({
      member_id: me.id,
      team_id: id,
      team_role: "member",
    })),
    { member_id: "peer", team_id: "outside", team_role: "member" },
  ],
  candidates: [],
  settings: {
    member_id: me.id,
    time_zone: "America/New_York",
    default_team_id: "office",
    closed_on_top: false,
    show_time_tracking: false,
  },
};
const native = {
  id: "slot",
  workspace_id: "w",
  team_id: "home",
  member_id: "me",
  revision: 6,
  plan_date: day,
  time_zone: "America/New_York",
  source: "native",
  kind: "meeting",
  time_mode: "timed",
  title: "Budget discussion",
  starts_at: `${day}T13:30:00Z`,
  duration_minutes: 45,
} as TimePlan;
const task = {
  id: "budget",
  team_id: "home",
  title: "Finish budget",
  due_date: "2028-03-17",
  estimate: 75,
};

type Override = (body: Record<string, unknown>) => Response | Promise<Response>;
type Request = { endpoint: string; body: Record<string, unknown> };

function backend(overrides: Record<string, Override> = {}) {
  const writes: Request[] = [];
  const reads: Record<string, unknown> = {
    time_tasks: [
      task,
      { id: "long", team_id: "home", title: "Long review", estimate: 2000 },
      { id: "day-long", team_id: "home", title: "Day-long review", estimate: 1440 },
      { id: "points", team_id: "office", title: "Write summary", estimate: 8 },
      { id: "closed", team_id: "home", title: "Closed budget", completed_at: day },
      { id: "canceled", team_id: "home", title: "Canceled budget", canceled_at: day },
      { id: "archived", team_id: "home", title: "Archived budget", archived_at: day },
      { id: "outside", team_id: "outside", title: "Outside budget" },
      { id: "former", team_id: "old", title: "Budget from a former team" },
    ],
    time_task_identifiers: [
      { task_id: task.id, identifier: "HOME-42", is_current: true },
      { task_id: task.id, identifier: "LEGACY-42", is_current: false },
    ],
    time_workflow_states: [],
    time_teams: [
      { id: "home", estimate_unit: "minutes" },
      { id: "office", estimate_unit: "points" },
    ],
    time_projects: [
      { id: "active", name: "Quarterly budget", status: "active" },
      { id: "closed", name: "Closed project", status: "completed" },
      { id: "canceled", name: "Canceled project", status: "canceled" },
      { id: "deleted", name: "Deleted project", status: "active", deleted_at: day },
    ],
    time_directions: [],
    time_weekly_goals: [],
    time_project_teams: [],
    time_planner_preferences: null,
  };
  fetchDb.mockImplementation(async (input, init) => {
    const endpoint = new URL(String(input)).pathname.split("/").at(-1)!;
    const body = JSON.parse(String(init?.body ?? "{}")) as Record<string, unknown>;
    if (endpoint === "time_create_plan" || endpoint === "time_apply_plan_action") {
      writes.push({ endpoint, body });
      return overrides[endpoint]?.(body) ?? Response.json({ id: "saved" });
    }
    if (overrides[endpoint]) return overrides[endpoint](body);
    if (endpoint in reads) return Response.json(reads[endpoint]);
    throw new Error(`Unexpected Supabase request: ${endpoint}`);
  });
  return writes;
}

function show(
  target: PlanEditorTarget = { date: day },
  options: Partial<React.ComponentProps<typeof WeekPlanEditor>> = {},
  cache = new QueryClient(),
) {
  function Host() {
    const [open, setOpen] = useState(true);
    const [saved, setSaved] = useState<string>();
    return open ? (
      <WeekPlanEditor
        data={data}
        target={target}
        onClose={() => setOpen(false)}
        onSaved={setSaved}
        {...options}
      />
    ) : (
      <p role="status">{saved ? `Plan saved on ${saved}` : "Back to planner"}</p>
    );
  }
  const user = userEvent.setup();
  render(
    <QueryClientProvider client={cache}>
      <NextIntlClientProvider locale="en" timeZone="UTC" messages={messages}>
        <Host />
      </NextIntlClientProvider>
    </QueryClientProvider>,
  );
  return user;
}

const save = () => screen.getByRole("button", { name: "Save" });
const fail = (code: string, status = 400) => Response.json({ code, message: "Failed" }, { status });

beforeEach(() => {
  vi.useFakeTimers({ toFake: ["Date"] });
  vi.setSystemTime(new Date(`${day}T12:00:00Z`));
});
afterEach(() => vi.useRealTimers());

it("finds eligible tasks by current ID and carries their minute estimates into a timed slot", async () => {
  const writes = backend();
  show({ date: day, memberId: "peer", startTime: "14:00" });
  const search = await screen.findByRole("searchbox", { name: "Find a task by title or ID" });
  const tasks = screen.getByRole("combobox", { name: "Choose a task" });
  const mode = screen.getByRole("combobox", { name: "Time" });
  expect(save()).toBeDisabled();
  fireEvent.change(search, { target: { value: "budget" } });
  expect(
    within(tasks)
      .getAllByRole("option")
      .map((option) => option.textContent),
  ).toEqual(["Choose a task", "HOME-42 · Finish budget"]);
  fireEvent.change(search, { target: { value: "LEGACY-42" } });
  expect(within(tasks).getByRole("option", { name: "No matching tasks" })).toBeVisible();
  expect(
    within(tasks).queryByRole("option", { name: "HOME-42 · Finish budget" }),
  ).not.toBeInTheDocument();
  fireEvent.change(search, { target: { value: " HOME-42 " } });
  fireEvent.change(tasks, { target: { value: "budget" } });
  expect(screen.getByLabelText("Start time")).toHaveValue("14:00");
  expect(screen.getByRole("spinbutton", { name: "Duration in minutes" })).toHaveValue(75);
  fireEvent.change(search, { target: { value: "long review" } });
  expect(tasks).toHaveValue("budget");
  fireEvent.change(tasks, { target: { value: "long" } });
  expect(screen.getByRole("spinbutton", { name: "Duration in minutes" })).toHaveValue(1440);
  fireEvent.change(search, { target: { value: "" } });
  fireEvent.change(tasks, { target: { value: "day-long" } });
  expect(screen.getByRole("spinbutton", { name: "Duration in minutes" })).toHaveValue(1440);
  fireEvent.change(tasks, { target: { value: "points" } });
  fireEvent.change(mode, { target: { value: "date_only" } });
  expect(screen.getByRole("spinbutton", { name: "Estimate in minutes" })).toHaveValue(null);
  fireEvent.change(tasks, { target: { value: "budget" } });
  expect(screen.getByRole("spinbutton", { name: "Estimate in minutes" })).toHaveValue(75);
  fireEvent.change(mode, { target: { value: "timed" } });
  fireEvent.click(save());
  expect(await screen.findByRole("status")).toHaveTextContent(`Plan saved on ${day}`);
  expect(writes).toEqual([
    {
      endpoint: "time_create_plan",
      body: {
        p_workspace_id: "w",
        p_request_id: expect.any(String),
        p_fields: {
          member_id: "peer",
          task_id: task.id,
          kind: "task",
          plan_date: day,
          time_mode: "timed",
          start_time: "14:00",
          duration_minutes: 75,
          estimate_minutes: null,
          priority_override: null,
          title: null,
          location: null,
          notes: null,
        },
      },
    },
  ]);
});

it("requires fresh confirmation when the chosen date changes after a warning", async () => {
  const writes = backend();
  const user = show({ date: "2028-03-12", taskId: task.id });
  expect(await screen.findByText("HOME-42 · Finish budget")).toBeVisible();
  expect(screen.queryByRole("searchbox")).not.toBeInTheDocument();
  expect(screen.getByText("The selected day has already passed.", { exact: true })).toBeVisible();
  expect(
    screen.getByText("The selected day is outside the workweek.", { exact: true }),
  ).toBeVisible();
  await user.click(save());
  expect(screen.getByRole("button", { name: "Save anyway" })).toBeVisible();
  expect(writes).toEqual([]);
  fireEvent.change(screen.getByLabelText("Date", { exact: true }), {
    target: { value: "2028-03-20" },
  });
  expect(screen.queryByText("The selected day has already passed.")).not.toBeInTheDocument();
  expect(
    screen.getByText("This slot is after the task’s due date.", { exact: true }),
  ).toBeVisible();
  await user.click(save());
  expect(writes).toEqual([]);
  await user.click(screen.getByRole("button", { name: "Save anyway" }));
  expect(await screen.findByRole("status")).toHaveTextContent("Plan saved on 2028-03-20");
  expect(writes.map(({ body }) => body.p_fields)).toEqual([
    expect.objectContaining({
      task_id: task.id,
      plan_date: "2028-03-20",
      time_mode: "date_only",
      estimate_minutes: 75,
    }),
  ]);
});

it.each([
  ["created slot", undefined, { id: "returned" }, "returned"],
  ["existing slot with an updated ID", native, { id: "returned" }, "returned"],
  ["existing slot without a response row", native, null, native.id],
  ["existing slot without a response ID", native, {}, native.id],
  ["existing slot with a non-string response ID", native, { id: 123 }, native.id],
] as const)(
  "reports the saved date and usable ID for a %s",
  async (_scenario, plan, response, id) => {
    const endpoint = plan ? "time_apply_plan_action" : "time_create_plan";
    const writes = backend({ [endpoint]: () => Response.json(response) });
    const onSaved = vi.fn();
    show({ date: day, plan, taskId: plan ? undefined : task.id }, { onSaved });
    fireEvent.click(await screen.findByRole("button", { name: "Save" }));

    expect(await screen.findByRole("status")).toHaveTextContent("Back to planner");
    expect(onSaved).toHaveBeenCalledExactlyOnceWith(day, id);
    expect(writes.map(({ endpoint }) => endpoint)).toEqual([endpoint]);
  },
);

it("marks date and task selection as draft changes while leaving task search transient", async () => {
  backend();
  const onDraftChange = vi.fn();
  show({ date: day }, { onDraftChange });
  const search = await screen.findByRole("searchbox", { name: "Find a task by title or ID" });
  fireEvent.change(search, { target: { value: "budget" } });
  const tasks = screen.getByRole("combobox", { name: "Choose a task" });
  expect(within(tasks).getByRole("option", { name: "HOME-42 · Finish budget" })).toBeVisible();
  expect(onDraftChange).not.toHaveBeenCalled();

  fireEvent.change(tasks, { target: { value: task.id } });
  expect(onDraftChange).toHaveBeenCalledOnce();
  const date = screen.getByLabelText("Date", { exact: true });
  fireEvent.change(date, { target: { value: "2028-03-16" } });
  expect(date).toHaveValue("2028-03-16");
  expect(onDraftChange).toHaveBeenCalledTimes(2);
});

it("marks a move shortcut dirty only when it selects a different destination", async () => {
  backend();
  const onDraftChange = vi.fn();
  show({ date: day, plan: native, intent: "move" }, { onDraftChange });
  const today = await screen.findByRole("button", { name: "Today" });
  const tomorrow = screen.getByRole("button", { name: "Tomorrow" });
  const date = screen.getByLabelText("Date", { exact: true });
  fireEvent.click(today);
  expect(date).toHaveValue(day);
  expect(onDraftChange).not.toHaveBeenCalled();
  fireEvent.click(tomorrow);
  expect(date).toHaveValue("2028-03-16");
  expect(onDraftChange).toHaveBeenCalledOnce();
  fireEvent.click(tomorrow);
  expect(onDraftChange).toHaveBeenCalledOnce();
});

it("keeps an existing task selected at its due-date boundary without carrying its deadline into a meeting", async () => {
  const writes = backend();
  show({ date: task.due_date });
  const picker = await screen.findByRole("combobox", { name: "Choose a task" });
  const dueWarning = messages.time.planner.dueWarning;
  fireEvent.change(picker, { target: { value: task.id } });
  expect(screen.getAllByText("HOME-42 · Finish budget")).toEqual([
    within(picker).getByRole("option", { name: "HOME-42 · Finish budget" }),
  ]);
  expect(screen.queryByText(dueWarning)).not.toBeInTheDocument();
  fireEvent.change(screen.getByLabelText("Date", { exact: true }), {
    target: { value: "2028-03-20" },
  });
  expect(screen.getByText(dueWarning)).toBeVisible();
  fireEvent.change(screen.getByRole("combobox", { name: "Add" }), { target: { value: "meeting" } });
  expect(screen.queryByText(dueWarning)).not.toBeInTheDocument();
  expect(screen.queryByText("HOME-42 · Finish budget")).not.toBeInTheDocument();
  expect(screen.getByRole("spinbutton", { name: "Estimate in minutes" })).toHaveValue(null);
  fireEvent.submit(save().closest("form")!);
  expect(writes).toEqual([]);
  expect(screen.queryByRole("button", { name: "Save anyway" })).not.toBeInTheDocument();
  fireEvent.change(screen.getByRole("textbox", { name: "Title" }), {
    target: { value: "  Team review  " },
  });
  fireEvent.click(save());
  expect(await screen.findByRole("status")).toHaveTextContent("Plan saved on 2028-03-20");
  expect(writes.map(({ body }) => body.p_fields)).toEqual([
    expect.objectContaining({
      kind: "meeting",
      title: "Team review",
      estimate_minutes: null,
      plan_date: "2028-03-20",
    }),
  ]);
  expect(writes[0].body.p_fields).not.toHaveProperty("task_id");
});

it.each([
  ["a task on an archived team", "former", /Budget from a former team/],
  ["an archived task", "archived", /Archived budget/],
  ["a completed task", "closed", /Closed budget/],
  ["a canceled task", "canceled", /Canceled budget/],
  ["a deleted task omitted by the query", "deleted", /Deleted budget/],
] as const)(
  "does not submit %s even when it was opened directly",
  async (_label, taskId, taskLabel) => {
    const writes = backend();
    show({ date: day, taskId });
    expect(await screen.findByLabelText("Date", { exact: true })).toBeVisible();
    if (taskId !== "deleted") expect(screen.getByText(taskLabel)).toBeVisible();
    expect(screen.getByRole("alert")).toHaveTextContent(
      messages.time.planner.unavailableTargetTask,
    );
    expect(save()).toBeDisabled();
    expect(writes).toEqual([]);
    fireEvent.click(screen.getByRole("button", { name: "Cancel" }));
    expect(screen.getByRole("status")).toHaveTextContent("Back to planner");
  },
);

it.each(["existing", "meeting"] as const)(
  "requires a new active team when the selected %s task team is archived mid-edit",
  async (source) => {
    const writes = backend();
    const cache = new QueryClient();
    const onClose = vi.fn();
    const editor = (workspace: TimeWorkspace) => (
      <QueryClientProvider client={cache}>
        <NextIntlClientProvider locale="en" timeZone="UTC" messages={messages}>
          <WeekPlanEditor data={workspace} target={{ date: day }} onClose={onClose} />
        </NextIntlClientProvider>
      </QueryClientProvider>
    );
    const { rerender } = render(editor(data));
    const user = userEvent.setup();
    if (source === "existing") {
      await user.selectOptions(
        await screen.findByRole("combobox", { name: "Choose a task" }),
        "budget",
      );
    } else {
      await user.selectOptions(await screen.findByRole("combobox", { name: "Add" }), "meeting");
      await user.selectOptions(screen.getByRole("combobox", { name: "Team" }), team.id);
      fireEvent.change(screen.getByRole("textbox", { name: "Title" }), {
        target: { value: "Review" },
      });
    }
    expect(save()).toBeEnabled();
    rerender(
      editor({
        ...data,
        teams: data.teams.map((item) =>
          item.id === team.id ? { ...item, archived_at: day } : item,
        ),
      }),
    );
    expect(save()).toBeDisabled();
    expect(writes).toEqual([]);
    if (source === "existing") {
      expect(screen.queryByRole("option", { name: "HOME-42 · Finish budget" })).toBeNull();
      await user.selectOptions(screen.getByRole("combobox", { name: "Choose a task" }), "points");
    } else {
      await user.selectOptions(screen.getByRole("combobox", { name: "Team" }), "office");
    }
    expect(save()).toBeEnabled();
  },
);

it("creates an unscheduled new task in the selected active project and team", async () => {
  const writes = backend();
  const user = show();
  await user.selectOptions(await screen.findByRole("combobox", { name: "Add" }), "new");
  const teamSelect = screen.getByRole("combobox", { name: "Team" });
  expect(teamSelect).toHaveValue("office");
  expect(
    within(teamSelect)
      .getAllByRole("option")
      .map((option) => option.textContent),
  ).toEqual(["Choose a team", "Home", "Office"]);
  const project = screen.getByRole("combobox", { name: "Project" });
  expect(
    within(project)
      .getAllByRole("option")
      .map((option) => option.textContent),
  ).toEqual(["No project", "Quarterly budget"]);
  await user.selectOptions(project, "active");
  await user.selectOptions(teamSelect, "home");
  fireEvent.change(screen.getByRole("textbox", { name: "Title" }), { target: { value: "   " } });
  expect(save()).toBeDisabled();
  fireEvent.change(screen.getByRole("textbox", { name: "Title" }), {
    target: { value: "  Review invoices  " },
  });
  fireEvent.change(screen.getByRole("spinbutton", { name: "Estimate in minutes" }), {
    target: { value: "45" },
  });
  await user.click(save());
  expect(await screen.findByRole("status")).toHaveTextContent(`Plan saved on ${day}`);
  expect(writes.map(({ body }) => body.p_fields)).toEqual([
    {
      member_id: "me",
      team_id: "home",
      kind: "task",
      plan_date: day,
      time_mode: "date_only",
      duration_minutes: null,
      estimate_minutes: 45,
      priority_override: null,
      title: null,
      location: null,
      notes: null,
      new_task: { title: "Review invoices", fields: { project_id: "active" } },
    },
  ]);
});

it("keeps optional slot titles separate from meeting and new-task fields", async () => {
  const writes = backend();
  show({ date: day, taskId: task.id }, { onSaved: undefined });
  const title = await screen.findByRole("textbox", { name: "Custom title in the plan" });
  expect(screen.queryByRole("combobox", { name: "Add" })).not.toBeInTheDocument();
  expect(screen.queryByRole("combobox", { name: "Team" })).not.toBeInTheDocument();
  expect(screen.queryByRole("combobox", { name: "Project" })).not.toBeInTheDocument();
  expect(screen.queryByLabelText("Start time")).not.toBeInTheDocument();
  expect(title).not.toBeRequired();
  expect(save()).toBeEnabled();
  const details = screen.getByText(messages.time.planner.details);
  expect(details.closest("details")).not.toHaveAttribute("open");
  fireEvent.click(details);
  expect(screen.getByRole("textbox", { name: "Place or link" })).toBeVisible();
  fireEvent.change(title, { target: { value: "  Check receipts  " } });
  fireEvent.click(save());
  expect(await screen.findByRole("status")).toHaveTextContent("Back to planner");
  expect(writes.map(({ body }) => body.p_fields)).toEqual([
    {
      member_id: me.id,
      task_id: task.id,
      title: "Check receipts",
      kind: "task",
      plan_date: day,
      time_mode: "date_only",
      duration_minutes: null,
      estimate_minutes: 75,
      priority_override: null,
      location: null,
      notes: null,
    },
  ]);
});

it("falls back to the first accessible team and creates a task without a project", async () => {
  const writes = backend();
  show(
    { date: day },
    { data: { ...data, settings: { ...data.settings, default_team_id: "old" } } },
  );
  fireEvent.change(await screen.findByRole("combobox", { name: "Add" }), {
    target: { value: "new" },
  });
  const teams = screen.getByRole("combobox", { name: "Team" });
  const title = screen.getByRole("textbox", { name: "Title" });
  expect(teams).toHaveValue(team.id);
  expect(title).toBeRequired();
  expect(screen.getByRole("combobox", { name: "Project" })).toHaveValue("");
  fireEvent.change(title, { target: { value: "  Record invoices  " } });
  fireEvent.click(save());
  expect(await screen.findByRole("status")).toHaveTextContent(`Plan saved on ${day}`);
  expect(writes.map(({ body }) => body.p_fields)).toEqual([
    {
      member_id: me.id,
      team_id: team.id,
      kind: "task",
      plan_date: day,
      time_mode: "date_only",
      duration_minutes: null,
      estimate_minutes: null,
      priority_override: null,
      title: null,
      location: null,
      notes: null,
      new_task: { title: "Record invoices", fields: { project_id: null } },
    },
  ]);
});

it("keeps creation unavailable when the member has no active team", async () => {
  const writes = backend();
  show({ date: day }, { data: { ...data, links: [] } });
  fireEvent.change(await screen.findByRole("combobox", { name: "Add" }), {
    target: { value: "meeting" },
  });
  fireEvent.change(screen.getByRole("textbox", { name: "Title" }), {
    target: { value: "Planning call" },
  });
  const teams = screen.getByRole("combobox", { name: "Team" });
  expect(teams).toHaveValue("");
  expect(
    within(teams)
      .getAllByRole("option")
      .map((node) => node.textContent),
  ).toEqual(["Choose a team"]);
  expect(screen.queryByRole("combobox", { name: "Project" })).not.toBeInTheDocument();
  expect(save()).toBeDisabled();
  expect(writes).toEqual([]);
});

it("keeps a failed meeting draft and reuses its request ID until the draft changes", async () => {
  let allowSave = false;
  const writes = backend({
    time_create_plan: () => (allowSave ? Response.json({ id: "saved" }) : fail("503", 503)),
  });
  const user = show();
  await user.selectOptions(await screen.findByRole("combobox", { name: "Add" }), "meeting");
  const title = screen.getByRole("textbox", { name: "Title" });
  expect(screen.getByLabelText("Notes")).toBeVisible();
  await user.type(title, "  Board meeting  ");
  await user.type(screen.getByRole("textbox", { name: "Place or link" }), "  Room 2  ");
  await user.type(screen.getByRole("textbox", { name: "Notes" }), "  Bring the draft  ");
  await user.selectOptions(screen.getByRole("combobox", { name: "Slot priority" }), "2");
  await user.selectOptions(screen.getByRole("combobox", { name: "Time" }), "all_day");
  expect(screen.queryByRole("spinbutton", { name: "Estimate in minutes" })).not.toBeInTheDocument();
  await user.click(save());
  expect(await screen.findByRole("alert")).toHaveTextContent("Could not save the planner change.");
  expect(title).toHaveValue("  Board meeting  ");
  await user.click(save());
  expect(await screen.findByRole("alert")).toHaveTextContent("Could not save the planner change.");
  expect(writes[1]).toEqual(writes[0]);
  await user.clear(title);
  await user.type(title, "Budget committee");
  expect(screen.queryByRole("alert")).not.toBeInTheDocument();
  allowSave = true;
  await user.click(save());
  expect(await screen.findByRole("status")).toHaveTextContent(`Plan saved on ${day}`);
  expect(writes[2].body.p_request_id).not.toEqual(writes[0].body.p_request_id);
  expect(writes[2].body.p_fields).toEqual({
    member_id: "me",
    team_id: "office",
    title: "Budget committee",
    kind: "meeting",
    plan_date: day,
    time_mode: "all_day",
    duration_minutes: null,
    estimate_minutes: null,
    priority_override: 2,
    location: "Room 2",
    notes: "Bring the draft",
  });
});

it("blocks a local time in the spring-forward gap before offering date confirmation", async () => {
  const writes = backend();
  const user = show({ date: "2028-03-12", taskId: task.id, startTime: "02:30" });
  await screen.findByText("HOME-42 · Finish budget");
  await user.click(save());
  expect(screen.getByRole("alert")).toHaveTextContent("Choose a valid local time for this date.");
  expect(writes).toEqual([]);
  fireEvent.change(screen.getByLabelText("Start time"), { target: { value: "03:30" } });
  expect(screen.queryByRole("alert")).not.toBeInTheDocument();
  await user.click(save());
  await user.click(screen.getByRole("button", { name: "Save anyway" }));
  expect(await screen.findByRole("status")).toHaveTextContent("Plan saved on 2028-03-12");
  expect(writes.map(({ body }) => body.p_fields)).toEqual([
    expect.objectContaining({ task_id: task.id, plan_date: "2028-03-12", start_time: "03:30" }),
  ]);
});

it("ignores a previously invalid start time when the slot is changed to date-only", async () => {
  const writes = backend();
  show({ date: "2028-03-12", taskId: task.id, startTime: "02:30" });
  expect(await screen.findByLabelText("Start time")).toHaveValue("02:30");
  fireEvent.click(save());
  expect(screen.getByRole("alert")).toHaveTextContent(messages.time.planner.invalidTime);
  fireEvent.change(screen.getByLabelText("Time", { exact: true }), {
    target: { value: "date_only" },
  });
  expect(screen.queryByLabelText("Start time")).not.toBeInTheDocument();
  fireEvent.click(save());
  expect(screen.queryByRole("alert")).not.toBeInTheDocument();
  expect(writes).toEqual([]);
  fireEvent.click(screen.getByRole("button", { name: "Save anyway" }));
  expect(await screen.findByRole("status")).toHaveTextContent("Plan saved on 2028-03-12");
  expect(writes.map(({ body }) => body.p_fields)).toEqual([
    expect.objectContaining({ task_id: task.id, time_mode: "date_only", duration_minutes: null }),
  ]);
  expect(writes[0].body.p_fields).not.toHaveProperty("start_time");
});

it("still saves slot priority when a refreshed Google event locks a previously edited time", async () => {
  const writes = backend();
  const date = "2028-03-12";
  const plan: TimePlan = {
    ...native,
    source: "calendar",
    plan_date: date,
    starts_at: `${date}T13:30:00Z`,
    calendar: {
      link_id: "linked",
      calendar_id: "personal",
      state: "synced",
      visible_in_view: true,
      can_write: true,
    },
  };
  const cache = new QueryClient();
  const close = vi.fn();
  const editor = (current: TimePlan) => (
    <QueryClientProvider client={cache}>
      <NextIntlClientProvider locale="en" timeZone="UTC" messages={messages}>
        <WeekPlanEditor data={data} target={{ date, plan: current }} onClose={close} />
      </NextIntlClientProvider>
    </QueryClientProvider>
  );
  const { rerender } = render(editor(plan));
  const start = await screen.findByLabelText("Start time");
  fireEvent.change(start, { target: { value: "02:30" } });
  fireEvent.click(save());
  expect(screen.getByRole("alert")).toHaveTextContent(messages.time.planner.invalidTime);
  expect(writes).toEqual([]);
  rerender(
    editor({
      ...plan,
      is_read_only: true,
      revision: 7,
      calendar: { ...plan.calendar!, state: "read_only", can_write: false },
    }),
  );
  expect(start).toBeDisabled();
  fireEvent.change(screen.getByLabelText("Slot priority"), { target: { value: "3" } });
  fireEvent.click(save());
  await waitFor(() => expect(close).toHaveBeenCalledOnce());
  expect(writes.map(({ body }) => body)).toEqual([
    {
      p_workspace_id: "w",
      p_plan_id: native.id,
      p_expected_revision: 7,
      p_action: { type: "update", priority_override: 3 },
    },
  ]);
});

it("can move a timed slot using day shortcuts without changing its duration or title", async () => {
  const writes = backend();
  const user = show({ date: day, plan: native, intent: "move" });
  await user.click(await screen.findByRole("button", { name: "Tomorrow" }));
  expect(screen.getByLabelText("Date", { exact: true })).toHaveValue("2028-03-16");
  await user.click(screen.getByRole("button", { name: "Today" }));
  expect(screen.getByLabelText("Date", { exact: true })).toHaveValue(day);
  await user.click(screen.getByRole("button", { name: "Next week" }));
  expect(screen.getByLabelText("Date", { exact: true })).toHaveValue("2028-03-22");
  expect(screen.getByLabelText("Start time")).toHaveValue("09:30");
  expect(screen.queryByRole("textbox", { name: "Title" })).not.toBeInTheDocument();
  expect(screen.queryByRole("button", { name: "Repeat…" })).not.toBeInTheDocument();
  await user.click(screen.getByRole("button", { name: "Move to a day" }));
  expect(await screen.findByRole("status")).toHaveTextContent("Plan saved on 2028-03-22");
  expect(writes).toEqual([
    {
      endpoint: "time_apply_plan_action",
      body: {
        p_workspace_id: "w",
        p_plan_id: native.id,
        p_expected_revision: 6,
        p_action: { type: "move", plan_date: "2028-03-22", start_time: "09:30" },
      },
    },
  ]);
});

it.each([
  ["meeting's saved estimate", { kind: "meeting", estimate_minutes: 20 }, "Title", 20],
  [
    "task's cleared estimate",
    { kind: "task", task_id: task.id, estimate_minutes: null },
    "Custom title in the plan",
    null,
  ],
] as const)(
  "keeps a %s when saving an existing past slot without changing its date",
  async (_label, patch, field, estimate) => {
    const date = "2028-03-12";
    const writes = backend();
    show({
      date,
      plan: {
        ...native,
        plan_date: date,
        starts_at: null,
        time_mode: "date_only",
        ...patch,
        priority_override: 2,
      },
    });
    const title = await screen.findByRole("textbox", { name: field });
    expect(screen.queryByRole("combobox", { name: "Team" })).not.toBeInTheDocument();
    expect(screen.queryByLabelText("Start time")).not.toBeInTheDocument();
    expect(screen.getByRole("spinbutton", { name: "Estimate in minutes" })).toHaveValue(estimate);
    expect(screen.getByLabelText("Slot priority")).toHaveValue("2");
    expect(screen.queryByText(messages.time.planner.pastWarning)).not.toBeInTheDocument();
    expect(screen.queryByText(messages.time.planner.dayOffWarning)).not.toBeInTheDocument();
    fireEvent.change(title, { target: { value: "  Updated review  " } });
    fireEvent.click(save());
    expect(await screen.findByRole("status")).toHaveTextContent(`Plan saved on ${date}`);
    expect(writes.map(({ body }) => body)).toEqual([
      {
        p_workspace_id: "w",
        p_plan_id: native.id,
        p_expected_revision: native.revision,
        p_action: {
          type: "update",
          title: "Updated review",
          plan_date: date,
          time_mode: "date_only",
          duration_minutes: null,
          estimate_minutes: estimate,
          priority_override: 2,
          location: null,
          notes: null,
        },
      },
    ]);
  },
);

it.each([
  ["Orbit", "native", 1440],
  ["Google Calendar", "calendar", 527040],
] as const)("validates the timed duration against the %s limit", async (_label, source, max) => {
  const writes = backend();
  show({ date: day, plan: { ...native, source } });
  const duration = await screen.findByRole("spinbutton", { name: "Duration in minutes" });
  const google = screen.queryByRole("group", { name: messages.time.googleCalendar.title });
  if (source === "calendar") expect(google).toBeVisible();
  else expect(google).not.toBeInTheDocument();
  expect(duration).toHaveValue(45);
  fireEvent.change(duration, { target: { value: String(max + 1) } });
  expect(duration).toBeInvalid();
  fireEvent.change(duration, { target: { value: String(max) } });
  expect(duration).toBeValid();
  fireEvent.click(save());
  expect(await screen.findByRole("status")).toHaveTextContent(`Plan saved on ${day}`);
  expect(writes.map(({ body }) => body.p_action)).toEqual([
    expect.objectContaining({ type: "update", time_mode: "timed", duration_minutes: max }),
  ]);
});

it.each([
  ["read-only calendar link", false, false],
  ["read-only slot", true, true],
] as const)(
  "limits edits to priority and keeps a stale edit open (%s)",
  async (_label, is_read_only, can_write) => {
    const writes = backend({ time_apply_plan_action: () => fail("PT409", 409) });
    const plan: TimePlan = {
      ...native,
      source: "calendar",
      is_read_only,
      calendar: {
        link_id: "entry",
        calendar_id: "calendar",
        can_write,
        state: "read_only",
        visible_in_view: true,
      },
    };
    const user = show({ date: day, plan });
    expect(await screen.findByRole("textbox", { name: "Title" })).toBeDisabled();
    for (const name of ["Date", "Time", "Start time", "Place or link", "Notes"]) {
      expect(screen.getByLabelText(name, { exact: true })).toBeDisabled();
    }
    expect(screen.getByRole("spinbutton", { name: "Duration in minutes" })).toBeDisabled();
    expect(screen.getByText("Google Calendar · Read only")).toBeVisible();
    expect(screen.getByText(messages.time.googleCalendar.lockedFields)).toBeVisible();
    expect(screen.queryByRole("button", { name: "Repeat…" })).not.toBeInTheDocument();
    await user.selectOptions(screen.getByRole("combobox", { name: "Slot priority" }), "3");
    await user.click(save());
    expect(await screen.findByRole("alert")).toHaveTextContent(
      "This slot changed. Reopen it and try again.",
    );
    expect(screen.getByRole("dialog", { name: "Edit slot" })).toBeVisible();
    expect(screen.getByRole("combobox", { name: "Slot priority" })).toHaveValue("3");
    expect(writes.map(({ body }) => body)).toEqual([
      {
        p_workspace_id: "w",
        p_plan_id: native.id,
        p_expected_revision: 6,
        p_action: { type: "update", priority_override: 3 },
      },
    ]);
    await user.click(screen.getByRole("button", { name: "Cancel" }));
    expect(screen.getByRole("status")).toHaveTextContent("Back to planner");
  },
);

it("retries materializing a recurrence task and edits the new revision alongside its existing calendar link", async () => {
  const occurrence = {
    ...native,
    kind: "task",
    series_id: "series",
    task_id: null,
    title: "",
    occurrence_date: day,
  } satisfies TimePlan;
  const attempts = vi
    .fn<Override>()
    .mockReturnValueOnce(fail("503", 503))
    .mockReturnValueOnce(Response.json({ ...occurrence, task_id: task.id, revision: 7 }));
  const writes = backend({ time_materialize_plan_task: attempts });
  const user = show({
    date: day,
    plan: {
      ...occurrence,
      calendar: {
        link_id: "linked",
        calendar_id: "calendar",
        can_write: true,
        state: "synced",
        visible_in_view: true,
      },
    },
  });
  expect(await screen.findByRole("alert")).toHaveTextContent("Could not load the planner.");
  expect(screen.queryByRole("button", { name: "Save" })).not.toBeInTheDocument();
  await user.click(screen.getByRole("button", { name: "Retry" }));
  expect(await screen.findByText("HOME-42 · Finish budget")).toBeVisible();
  expect(attempts.mock.calls).toEqual([
    [{ p_workspace_id: "w", p_plan_id: native.id, p_expected_revision: native.revision }],
    [{ p_workspace_id: "w", p_plan_id: native.id, p_expected_revision: native.revision }],
  ]);
  expect(screen.getByText("Google Calendar · Synced")).toBeVisible();
  expect(screen.getByRole("button", { name: "Edit this and future" })).toBeVisible();
  await user.type(
    screen.getByRole("textbox", { name: "Custom title in the plan" }),
    "Review budget",
  );
  await user.click(save());
  expect(await screen.findByRole("status")).toHaveTextContent(`Plan saved on ${day}`);
  expect(writes.map(({ body }) => body)).toEqual([
    {
      p_workspace_id: "w",
      p_plan_id: native.id,
      p_expected_revision: 7,
      p_action: {
        type: "update",
        plan_date: day,
        time_mode: "timed",
        start_time: "09:30",
        duration_minutes: 45,
        estimate_minutes: null,
        priority_override: null,
        location: null,
        notes: null,
        title: "Review budget",
      },
    },
  ]);
});

it("holds an open form while preferences load and prevents a duplicate save in flight", async () => {
  const prefs = Promise.withResolvers<Response>();
  const mutation = Promise.withResolvers<Response>();
  const writes = backend({
    time_planner_preferences: () => prefs.promise,
    time_create_plan: () => mutation.promise,
  });
  const user = show({ date: day, taskId: task.id, startTime: "15:00" });
  expect(screen.getByRole("status")).toHaveTextContent("Loading...");
  expect(screen.queryByLabelText("Start time")).not.toBeInTheDocument();
  prefs.resolve(Response.json([{ default_slot_minutes: 50, work_weekdays: [3] }]));
  expect(await screen.findByLabelText("Start time")).toHaveValue("15:00");
  await user.dblClick(save());
  await waitFor(() => expect(writes).toHaveLength(1));
  expect(save()).toBeDisabled();
  await act(async () => fireEvent.submit(save().closest("form")!));
  expect(writes).toHaveLength(1);
  expect(screen.getByRole("dialog", { name: "Add slot" })).toBeVisible();
  await act(async () => mutation.resolve(Response.json({ id: "saved" })));
  expect(await screen.findByRole("status")).toHaveTextContent(`Plan saved on ${day}`);
});

it.each([
  { query: "tasks", endpoint: "time_tasks", payload: [task] },
  { query: "catalog", endpoint: "time_projects", payload: [] },
  { query: "preferences", endpoint: "time_planner_preferences", payload: null },
  { query: "occurrence", endpoint: "time_materialize_plan_task", payload: null },
] as const)(
  "shows loading while $query is the last required editor query",
  async ({ query, endpoint, payload }) => {
    const plan = {
      ...native,
      kind: "task",
      task_id: null,
      series_id: "series",
      occurrence_date: day,
    } satisfies TimePlan;
    const pending = Promise.withResolvers<Response>();
    const hold = vi.fn<Override>(() => pending.promise);
    const writes = backend({ [endpoint]: hold });
    const cache = new QueryClient();
    show(query === "occurrence" ? { date: day, plan } : { date: day, taskId: task.id }, {}, cache);
    const queryKeys = {
      tasks: ["time-tasks", "user", "w", "list"],
      catalog: ["time-catalog", "user", "w"],
      preferences: ["time-plans", "user", "w", "preferences", me.id],
    };
    await waitFor(() => {
      expect(hold).toHaveBeenCalledOnce();
      for (const [kind, key] of Object.entries(queryKeys)) {
        if (kind !== query) expect(cache.getQueryState(key)?.status).toBe("success");
      }
    });
    expect(screen.getByRole("status")).toHaveTextContent(messages.common.loading);
    expect(
      screen.queryByRole("button", { name: messages.time.planner.save }),
    ).not.toBeInTheDocument();
    expect(writes).toEqual([]);
    pending.resolve(
      Response.json(query === "occurrence" ? { ...plan, task_id: task.id, revision: 7 } : payload),
    );
    expect(await screen.findByText("HOME-42 · Finish budget")).toBeVisible();
    expect(screen.queryByRole("status")).not.toBeInTheDocument();
    expect(save()).toBeEnabled();
  },
);

it("hides cached inputs on a failed refresh and retries ordinary editor queries without materializing a task", async () => {
  let shouldFail = false;
  const readTasks = vi.fn<Override>(() => Response.json([task]));
  const readProjects = vi.fn<Override>(() => Response.json([]));
  const readPreferences = vi.fn<Override>(() =>
    shouldFail ? fail("503", 503) : Response.json(null),
  );
  const materialize = vi.fn<Override>(() => fail("42501", 403));
  const writes = backend({
    time_tasks: readTasks,
    time_projects: readProjects,
    time_planner_preferences: readPreferences,
    time_materialize_plan_task: materialize,
  });
  const cache = new QueryClient();
  const prefsKey = ["time-plans", "user", "w", "preferences", me.id];
  show({ date: day, taskId: task.id }, {}, cache);
  expect(await screen.findByText("HOME-42 · Finish budget")).toBeVisible();
  shouldFail = true;
  await act(() => cache.invalidateQueries({ queryKey: prefsKey }));
  expect(cache.getQueryData(prefsKey)).toEqual(
    expect.objectContaining({ default_slot_minutes: 30 }),
  );
  expect(await screen.findByRole("alert")).toHaveTextContent(messages.time.planner.loadError);
  expect(screen.queryByLabelText("Date", { exact: true })).not.toBeInTheDocument();
  shouldFail = false;
  fireEvent.click(screen.getByRole("button", { name: messages.common.retry }));
  expect(await screen.findByText("HOME-42 · Finish budget")).toBeVisible();
  expect(save()).toBeEnabled();
  expect(readTasks).toHaveBeenCalledTimes(2);
  expect(readProjects).toHaveBeenCalledTimes(2);
  expect(readPreferences).toHaveBeenCalledTimes(3);
  expect(materialize).not.toHaveBeenCalled();
  expect(writes).toEqual([]);
});

it.each([
  ["tasks", "time_tasks", []],
  ["catalog", "time_projects", []],
  ["planner preferences", "time_planner_preferences", null],
] as const)(
  "withholds the form until a failed %s query is retried",
  async (_label, endpoint, payload) => {
    let recover = false;
    const requests = vi.fn<Override>(() => (recover ? Response.json(payload) : fail("503", 503)));
    const writes = backend({ [endpoint]: requests });
    show({ date: day });
    expect(await screen.findByRole("alert")).toHaveTextContent(messages.time.planner.loadError);
    expect(
      screen.queryByRole("button", { name: messages.time.planner.save }),
    ).not.toBeInTheDocument();
    recover = true;
    fireEvent.click(screen.getByRole("button", { name: messages.common.retry }));
    const formType = await screen.findByRole("combobox", { name: messages.time.planner.slotType });
    expect(formType).toHaveValue("existing");
    expect(save()).toBeDisabled();
    expect(screen.queryByRole("alert")).not.toBeInTheDocument();
    expect(requests).toHaveBeenCalledTimes(2);
    expect(writes).toEqual([]);
  },
);

it("starts a weekly recurrence from an existing meeting", async () => {
  backend();
  const user = show({ date: day, plan: native });
  await user.click(await screen.findByRole("button", { name: "Repeat…" }));
  const dialog = within(await screen.findByRole("dialog", { name: "Create recurrence" }));
  expect(await dialog.findByRole("textbox", { name: "Title" })).toHaveValue("Budget discussion");
  expect(dialog.getByLabelText("First occurrence")).toHaveValue(day);
  await user.keyboard("{Escape}");
  expect(screen.getByRole("status")).toHaveTextContent("Back to planner");
});

it.each([
  ["another member's meeting", { member_id: "peer" }],
  ["a completed one-off meeting", { completed_at: day }],
  ["a canceled recurring meeting", { canceled_at: day, series_id: "series" }],
] as const)("does not offer recurrence edits for %s", async (_label, patch) => {
  backend();
  show({ date: day, plan: { ...native, ...patch } });
  expect(await screen.findByRole("textbox", { name: "Title" })).toHaveValue(native.title);
  expect(screen.queryByRole("button", { name: "Repeat…" })).not.toBeInTheDocument();
  expect(screen.queryByRole("button", { name: "Edit this and future" })).not.toBeInTheDocument();
});

it.each([null, day])(
  "offers future edits for active and completed recurring meetings (%s)",
  async (completed_at) => {
    backend();
    show({ date: day, plan: { ...native, completed_at, series_id: "series" } });
    expect(await screen.findByRole("button", { name: "Edit this and future" })).toBeVisible();
  },
);

it("does not materialize a calendar-linked task occurrence marked read-only", async () => {
  const materialize = vi.fn<Override>(() => fail("42501", 403));
  backend({ time_materialize_plan_task: materialize });
  show({
    date: day,
    plan: {
      ...native,
      kind: "task",
      source: "calendar",
      series_id: "series",
      task_id: null,
      is_read_only: true,
    },
  });
  expect(await screen.findByRole("textbox", { name: "Custom title in the plan" })).toBeDisabled();
  expect(screen.queryByRole("button", { name: "Repeat…" })).not.toBeInTheDocument();
  expect(materialize).not.toHaveBeenCalled();
});

function googleCalendars() {
  const personal = {
    id: "personal",
    account_id: "owner",
    summary: "Personal",
    state: "active",
    read_enabled: true,
    access_role: "owner",
    is_destination: true,
  };
  return {
    time_calendar_list_accounts: () =>
      Response.json([
        { id: "owner", status: "active", access_mode: "read_write" },
        { id: "readonly", status: "active", access_mode: "read_only" },
        { id: "expired", status: "needs_reauth", access_mode: "read_write" },
      ]),
    time_calendar_list_calendars: () =>
      Response.json([
        personal,
        {
          ...personal,
          id: "shared",
          summary: "Shared",
          access_role: "writer",
          is_destination: false,
        },
        { ...personal, id: "read-only", summary: "Read-only", access_role: "reader" },
        { ...personal, id: "read-account", summary: "Read-only account", account_id: "readonly" },
        { ...personal, id: "needs-reauth", summary: "Expired account", account_id: "expired" },
        { ...personal, id: "inactive", summary: "Inactive", state: "unavailable" },
        { ...personal, id: "excluded", summary: "Import off", read_enabled: false },
      ]),
    time_calendar_attention: () => Response.json([]),
  };
}

it("keeps a linked calendar on a peer slot out of the editor controls", async () => {
  const roster = googleCalendars();
  const accounts = vi.fn<Override>(roster.time_calendar_list_accounts);
  backend({ ...roster, time_calendar_list_accounts: accounts });
  const plan: TimePlan = {
    ...native,
    member_id: "peer",
    calendar: {
      link_id: "shared",
      calendar_id: "shared",
      state: "synced",
      visible_in_view: true,
      can_write: true,
    },
  };
  show({ date: day, plan }, { calendarEnabled: true });
  expect(await screen.findByRole("textbox", { name: "Title" })).toHaveValue(native.title);
  expect(
    screen.queryByRole("group", { name: messages.time.googleCalendar.title }),
  ).not.toBeInTheDocument();
  expect(
    screen.queryByRole("button", { name: messages.time.repeat.repeat }),
  ).not.toBeInTheDocument();
  expect(accounts).not.toHaveBeenCalled();
});

it("keeps an unlinked Orbit slot editable without requesting disabled Calendar data", async () => {
  const roster = googleCalendars();
  const accounts = vi.fn<Override>(roster.time_calendar_list_accounts);
  const calendars = vi.fn<Override>(roster.time_calendar_list_calendars);
  const attention = vi.fn<Override>(roster.time_calendar_attention);
  const writes = backend({
    time_calendar_list_accounts: accounts,
    time_calendar_list_calendars: calendars,
    time_calendar_attention: attention,
  });
  show({ date: day, plan: native }, { calendarEnabled: false });
  const title = await screen.findByRole("textbox", { name: "Title" });
  expect(
    screen.queryByRole("group", { name: messages.time.googleCalendar.title }),
  ).not.toBeInTheDocument();
  fireEvent.change(title, { target: { value: "Updated Orbit review" } });
  fireEvent.click(save());
  expect(await screen.findByRole("status")).toHaveTextContent(`Plan saved on ${day}`);
  expect(writes.map(({ body }) => body.p_action)).toEqual([
    expect.objectContaining({ type: "update", title: "Updated Orbit review" }),
  ]);
  expect(accounts).not.toHaveBeenCalled();
  expect(calendars).not.toHaveBeenCalled();
  expect(attention).not.toHaveBeenCalled();
});

it.each([false, undefined])(
  "keeps the existing Google link visible while provider actions are disabled (%s)",
  async (calendarEnabled) => {
    const roster = googleCalendars();
    const accounts = vi.fn<Override>(roster.time_calendar_list_accounts);
    backend({ ...roster, time_calendar_list_accounts: accounts });
    show(
      {
        date: day,
        plan: {
          ...native,
          calendar: {
            link_id: "linked",
            calendar_id: "personal",
            state: "conflict",
            visible_in_view: true,
            can_write: true,
          },
        },
      },
      { calendarEnabled, onCalendarReview: vi.fn() },
    );
    const calendar = within(
      await screen.findByRole("group", { name: messages.time.googleCalendar.title }),
    );
    expect(calendar.getByText("Google Calendar · Changes need review")).toBeVisible();
    expect(calendar.queryByRole("button")).not.toBeInTheDocument();
    expect(accounts).not.toHaveBeenCalled();
  },
);

it("exports timed Orbit slots only to calendars with a writable connection", async () => {
  const exported = vi
    .fn<Override>()
    .mockReturnValueOnce(fail("503", 503))
    .mockReturnValueOnce(Response.json(null));
  backend({ ...googleCalendars(), time_calendar_set_export: exported });
  const user = show({ date: day, plan: native }, { calendarEnabled: true });
  const calendar = await screen.findByRole("combobox", { name: "Export to calendar" });
  expect(calendar).toHaveValue("personal");
  expect(
    within(calendar)
      .getAllByRole("option")
      .map((option) => option.textContent),
  ).toEqual(["Personal", "Shared"]);
  await user.selectOptions(calendar, "shared");
  const button = screen.getByRole("button", { name: "Export this slot" });
  await user.click(button);
  expect(await screen.findByRole("alert")).toHaveTextContent(
    "Could not apply the calendar change.",
  );
  expect(calendar).toHaveValue("shared");
  await user.click(button);
  await waitFor(() => expect(screen.queryByRole("alert")).not.toBeInTheDocument());
  expect(exported).toHaveBeenLastCalledWith({
    p_workspace_id: "w",
    p_plan_id: native.id,
    p_enabled: true,
    p_calendar_id: "shared",
  });
});

it.each([
  { name: "an untimed slot", patch: { time_mode: "date_only" } },
  { name: "a canceled meeting", patch: { canceled_at: day } },
  { name: "a removed meeting", patch: { deleted_at: day } },
])("does not export $name", async ({ patch }) => {
  const roster = googleCalendars();
  backend(roster);
  const user = show({ date: day, plan: { ...native, ...patch } }, { calendarEnabled: true });
  await screen.findByRole("textbox", { name: "Title" });
  expect(screen.queryByRole("button", { name: "Export this slot" })).not.toBeInTheDocument();
  if (patch.canceled_at)
    expect(screen.queryByRole("button", { name: "Repeat…" })).not.toBeInTheDocument();
  await user.click(screen.getByRole("button", { name: "Cancel" }));
  expect(screen.getByRole("status")).toHaveTextContent("Back to planner");
});

it("offers conflict review and asks for confirmation before detaching or deleting a linked event", async () => {
  const deleted = vi.fn<Override>().mockReturnValue(Response.json(null));
  const detached = vi.fn<Override>().mockReturnValue(Response.json(null));
  const onCalendarReview = vi.fn();
  backend({
    ...googleCalendars(),
    time_calendar_delete_event: deleted,
    time_calendar_detach: detached,
  });
  const plan: TimePlan = {
    ...native,
    calendar: {
      link_id: "linked",
      calendar_id: "shared",
      can_write: true,
      state: "conflict",
      visible_in_view: true,
    },
  };
  const user = show({ date: day, plan }, { calendarEnabled: true, onCalendarReview });
  const calendar = within(await screen.findByRole("group", { name: "Google Calendar" }));
  expect(await calendar.findByText("Shared")).toBeVisible();
  expect(calendar.getByText("Google Calendar · Changes need review")).toBeVisible();
  await user.click(calendar.getByRole("button", { name: "Review sync changes" }));
  expect(onCalendarReview).toHaveBeenCalledOnce();
  await user.click(calendar.getByRole("button", { name: "Delete Google event" }));
  const warning = calendar.getByRole("status");
  expect(warning).toHaveTextContent("Delete the Google event? This slot stays in Orbit.");
  expect(deleted).not.toHaveBeenCalled();
  await user.click(calendar.getByRole("button", { name: "Cancel" }));
  expect(warning).not.toBeInTheDocument();

  await user.click(calendar.getByRole("button", { name: "Keep only in Orbit" }));
  expect(calendar.getByRole("status")).toHaveTextContent(
    "Stop syncing this slot. The existing Google event stays in Google.",
  );
  await user.click(calendar.getAllByRole("button", { name: "Keep only in Orbit" })[1]);
  await waitFor(() => expect(calendar.queryByRole("status")).not.toBeInTheDocument());
  expect(detached).toHaveBeenCalledExactlyOnceWith({ p_workspace_id: "w", p_link_id: "linked" });

  await user.click(calendar.getByRole("button", { name: "Delete Google event" }));
  await user.click(calendar.getAllByRole("button", { name: "Delete Google event" })[1]);
  await waitFor(() => expect(calendar.queryByRole("status")).not.toBeInTheDocument());
  expect(deleted).toHaveBeenCalledExactlyOnceWith({ p_workspace_id: "w", p_link_id: "linked" });
});

it("can recreate a missing external event from its surviving Orbit slot", async () => {
  const recreate = Promise.withResolvers<Response>();
  const restored = vi.fn<Override>(() => recreate.promise);
  backend({ ...googleCalendars(), time_calendar_recreate_event: restored });
  const plan: TimePlan = {
    ...native,
    calendar: {
      link_id: "missing-event",
      calendar_id: "shared",
      can_write: true,
      state: "remote_deleted",
      visible_in_view: true,
    },
  };
  const user = show({ date: day, plan }, { calendarEnabled: true });
  expect(await screen.findByText("Google Calendar · Deleted in Google")).toBeVisible();
  const button = screen.getByRole("button", { name: "Recreate Google event" });
  expect(screen.queryByRole("button", { name: "Delete Google event" })).not.toBeInTheDocument();
  await user.click(button);
  await waitFor(() => expect(button).toBeDisabled());
  await act(async () => recreate.resolve(Response.json(null)));
  await waitFor(() => expect(button).toBeEnabled());
  expect(restored).toHaveBeenCalledExactlyOnceWith({
    p_workspace_id: "w",
    p_link_id: "missing-event",
  });
});
