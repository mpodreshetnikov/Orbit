import React from "react";
import { fireEvent, render, screen, within } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { NextIntlClientProvider } from "next-intl";
import { beforeEach, expect, it, vi } from "vitest";
import type { TimePlan } from "@/hooks/use-time-plans";
import type { TimeTask, TimeTasksData } from "@/hooks/use-time-tasks";
import type { TimeWorkspace } from "@/hooks/use-time-workspace";
import messages from "@/messages/en.json";
import { PlannerAddTasks } from "./planner-add-tasks";

const goalPeriods = vi.hoisted(() => vi.fn());
vi.mock("@/hooks/use-time-goals", () => ({ useTimeGoalPeriods: goalPeriods }));

const selected = "2028-03-15";
const me = {
  id: "me",
  display_name: "Ana",
  handle: "ana",
  email: null,
  kind: "human",
  role: "member",
  status: "active",
};
const team = { id: "home", name: "Home", key: "HOME", color_index: 0, archived_at: null };
const workspace: TimeWorkspace = {
  workspace: {
    id: "family",
    name: "Family",
    mode: "family",
    time_zone: "UTC",
    team_creation_policy: "admins",
  },
  me,
  members: [me],
  teams: [
    team,
    { ...team, id: "foreign", key: "OTHER" },
    { ...team, id: "old", archived_at: selected },
  ],
  links: [
    { team_id: team.id, member_id: me.id, team_role: "member" },
    { team_id: "old", member_id: me.id, team_role: "member" },
    { team_id: "foreign", member_id: "peer", team_role: "member" },
  ],
  candidates: [],
  settings: {
    member_id: me.id,
    default_team_id: team.id,
    time_zone: "UTC",
    closed_on_top: false,
    show_time_tracking: false,
  },
};

function task(number: number, title: string, patch: Partial<TimeTask> = {}): TimeTask {
  return {
    id: `task-${number}`,
    team_id: team.id,
    number,
    title,
    state_id: "unstarted",
    project_id: "project-a",
    direction_id: null,
    parent_task_id: null,
    assignee_member_id: null,
    creator_member_id: me.id,
    delegate_member_id: null,
    priority: 2,
    estimate: null,
    due_date: null,
    archived_at: null,
    completed_at: null,
    canceled_at: null,
    revision: 1,
    sort_order: number,
    created_at: `${selected}T08:00:00Z`,
    updated_at: `${selected}T08:00:00Z`,
    ...patch,
  };
}

const budget = task(12, "Review household budget", { due_date: selected });
const paint = task(13, "Choose paint colors", { state_id: "backlog", due_date: "2028-03-14" });
const inventory = task(14, "Inventory tools", { state_id: "started", due_date: "2028-03-16" });

function snapshot(items: TimeTask[]): TimeTasksData {
  return {
    tasks: items,
    states: ["backlog", "unstarted", "started", "completed", "triage"].map((type, position) => ({
      id: type,
      team_id: team.id,
      name: type,
      type,
      color: "slate",
      position,
      is_type_default: true,
      is_duplicate_state: false,
    })),
    identifiers: [{ task_id: paint.id, identifier: "LEGACY-54", is_current: false }],
    teams: [],
  };
}

function slot(task: TimeTask, patch: Partial<TimePlan> = {}) {
  return { id: `slot-${task.id}`, task_id: task.id, plan_date: selected, ...patch } as TimePlan;
}

type PickerOverrides = Partial<React.ComponentProps<typeof PlannerAddTasks>>;

function show(overrides: PickerOverrides = {}) {
  const onAdd = vi.fn();
  const close = vi.fn();
  const user = userEvent.setup();
  const view = (props = overrides) => (
    <NextIntlClientProvider locale="en" messages={messages} timeZone="UTC">
      <button type="button">Outside action</button>
      <PlannerAddTasks
        data={workspace}
        tasks={snapshot([budget, paint, inventory])}
        plans={[]}
        selected={selected}
        projectId="project-a"
        narrow={false}
        onAdd={onAdd}
        close={close}
        {...props}
      />
    </NextIntlClientProvider>
  );
  const { rerender } = render(view());
  return {
    onAdd,
    close,
    user,
    refresh: (props: PickerOverrides = {}) => rerender(view({ ...overrides, ...props })),
  };
}

const panel = () => within(screen.getByRole("dialog", { name: "Add to plan" }));
const scope = (name: string) => panel().getByRole("button", { name });
const add = (title: string) => panel().getByRole("button", { name: `Add ${title} to the plan` });

function expectCandidates(...tasks: TimeTask[]) {
  const labels = panel().queryAllByRole("button", { name: /^Add .+ to the plan$/ });
  expect(labels.map((label) => label.getAttribute("aria-label"))).toEqual(
    tasks.map(({ title }) => `Add ${title} to the plan`),
  );
}

beforeEach(() => {
  goalPeriods.mockReset().mockReturnValue({ data: [] });
});

it("keeps only available tasks in joined teams and permits replanning after a terminal slot", () => {
  const otherProject = task(20, "Different project", { project_id: "project-b" });
  const alreadyPlanned = task(21, "Scheduled task");
  const tasks = snapshot([
    budget,
    paint,
    inventory,
    otherProject,
    alreadyPlanned,
    task(22, "Former team task", { team_id: "old" }),
    task(23, "Another member's team task", { team_id: "foreign" }),
    task(24, "Archived task", { archived_at: selected }),
    task(25, "Closed task", { state_id: "completed" }),
    task(26, "Triage task", { state_id: "triage" }),
  ]);
  const { refresh, onAdd } = show({
    tasks,
    plans: [
      slot(budget, { completed_at: selected }),
      slot(paint, { canceled_at: selected }),
      slot(inventory, { deleted_at: selected }),
      slot(alreadyPlanned),
    ],
  });
  expect(scope("All tasks")).toHaveAttribute("aria-pressed", "true");
  expect(scope("All tasks")).toHaveClass("bg-secondary");
  expectCandidates(budget, paint, inventory);
  fireEvent.click(add(budget.title));
  expect(onAdd).toHaveBeenCalledExactlyOnceWith(budget.id);
  refresh({ projectId: "" });
  expectCandidates(budget, paint, inventory, otherProject);
});

it("loads the selected week and keeps goal, due-date, and all-task scopes separate", () => {
  const undated = task(15, "Untimed work");
  const retry = vi.fn();
  const { refresh } = show({ tasks: snapshot([budget, paint, inventory, undated]) });
  expect(goalPeriods).toHaveBeenLastCalledWith("family", { weekStart: "2028-03-13" });
  goalPeriods.mockReturnValue({ isPending: true });
  refresh();
  expectCandidates(budget, paint, inventory, undated);
  fireEvent.click(scope("Weekly goals"));
  expect(scope("Weekly goals")).toHaveAttribute("aria-pressed", "true");
  expect(scope("Weekly goals")).toHaveClass("bg-secondary");
  expect(scope("All tasks")).not.toHaveClass("bg-secondary");
  expect(panel().getByRole("status")).toHaveTextContent(messages.common.loading);
  expectCandidates();

  goalPeriods.mockReturnValue({ isError: true, refetch: retry });
  refresh();
  fireEvent.click(panel().getByRole("button", { name: "Retry" }));
  expect(retry).toHaveBeenCalledOnce();
  fireEvent.click(scope("Due date"));
  expect(panel().queryByRole("button", { name: "Retry" })).not.toBeInTheDocument();
  expectCandidates(budget, paint);

  goalPeriods.mockReturnValue({ data: [{ taskIds: [inventory.id] }, { taskIds: [undated.id] }] });
  fireEvent.click(scope("Weekly goals"));
  expectCandidates(inventory, undated);
  fireEvent.click(scope("All tasks"));
  expectCandidates(budget, paint, inventory, undated);
});

it("searches by partial title, current ID, and retired ID regardless of case", () => {
  show();
  const search = panel().getByRole("searchbox", { name: "Find a task by title or ID" });
  for (const [value, match] of [
    ["  HOUSEHOLD ", budget],
    [" oME-14 ", inventory],
    ["  GaCy-5 ", paint],
  ] as const) {
    fireEvent.change(search, { target: { value } });
    expectCandidates(match);
  }
  expect(panel().getByText("HOME-13")).toBeVisible();
  fireEvent.change(search, { target: { value: "no such task" } });
  expectCandidates();
  expect(panel().getByText("No matching tasks")).toBeVisible();
});

it("keeps the desktop task picker open outside and supports copying a task by dragging", async () => {
  const { close, user } = show();
  await user.click(screen.getByRole("button", { name: "Outside action" }));
  expect(close).not.toHaveBeenCalled();
  const row = add(budget.title).closest("li")!;
  expect(row).toHaveAttribute("draggable", "true");
  const dataTransfer = { effectAllowed: "none", setData: vi.fn() };
  fireEvent.dragStart(row, { dataTransfer });
  expect(dataTransfer.effectAllowed).toBe("copy");
  expect(dataTransfer.setData).toHaveBeenCalledExactlyOnceWith(
    "application/x-orbit-task",
    budget.id,
  );
});

it("allows dismissing the phone picker through the backdrop and disables dragging", async () => {
  const { close, user } = show({ narrow: true });
  const dialog = screen.getByRole("dialog", { name: "Add to plan" });
  expect(dialog).toHaveClass("inset-x-0", "bottom-0");
  expect(add(budget.title).closest("li")).toHaveAttribute("draggable", "false");
  await user.click(dialog.previousElementSibling!);
  expect(close).toHaveBeenCalledOnce();
});
