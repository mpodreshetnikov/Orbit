import React from "react";
import { act, fireEvent, render, screen, within } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { NextIntlClientProvider } from "next-intl";
import { beforeEach, expect, it, vi } from "vitest";
import { TimeGoalError, type TimeGoalPeriod } from "@/hooks/use-time-goals";
import type { TimeTask } from "@/hooks/use-time-tasks";
import type { TimeWorkspace } from "@/hooks/use-time-workspace";
import messages from "@/messages/en.json";
import { TaskGoalDialog, TaskWeekPanel } from "./task-week";

const hooks = vi.hoisted(() => ({
  goals: vi.fn(),
  mutate: vi.fn(),
  plans: vi.fn(),
  pending: false,
}));
vi.mock("@/hooks/use-time-goals", async (load) => ({
  ...(await load<typeof import("@/hooks/use-time-goals")>()),
  useTimeGoalPeriods: hooks.goals,
  useTimeGoalActions: () => ({
    applyGoalAction: { mutateAsync: hooks.mutate, isPending: hooks.pending },
  }),
}));
vi.mock("@/hooks/use-time-plans", () => ({ useTimePlans: hooks.plans }));
const data = { workspace: { id: "family" } } as TimeWorkspace;
const task = { id: "task", project_id: "project" } as TimeTask;
const monday = "2028-02-28";

function goal(fields: Partial<TimeGoalPeriod>): TimeGoalPeriod {
  return {
    id: "week-one",
    title: "Plant a row of pears",
    project_id: "project",
    week_start: monday,
    revision: 3,
    status: "in_progress",
    taskIds: [task.id],
    completedTaskIds: [],
    taskBindings: [],
    ...fields,
  } as TimeGoalPeriod;
}

function renderInEnglish(node: React.ReactNode) {
  const tree = (child: React.ReactNode) => (
    <NextIntlClientProvider locale="en" timeZone="UTC" messages={messages}>
      {child}
    </NextIntlClientProvider>
  );
  const { rerender } = render(tree(node));
  return (child: React.ReactNode) => rerender(tree(child));
}

beforeEach(() => {
  hooks.goals.mockReset().mockReturnValue({ data: [] });
  hooks.mutate.mockReset().mockResolvedValue(undefined);
  hooks.plans.mockReset().mockReturnValue({ data: [] });
  hooks.pending = false;
});

it("binds every picked task to a current goal of their project", async () => {
  hooks.goals.mockReturnValue({
    data: [
      goal({}),
      goal({ id: "old", title: "Past goal", week_start: "2028-02-21" }),
      goal({ id: "other", title: "Other project", project_id: "other" }),
      goal({ id: "closed", title: "Closed period", period_closed_at: "2028-03-01T10:00:00Z" }),
    ],
  });
  const close = vi.fn();
  hooks.mutate.mockResolvedValue(undefined);
  renderInEnglish(
    <TaskGoalDialog
      data={data}
      tasks={[task, { ...task, id: "second" }]}
      monday={monday}
      onClose={close}
    />,
  );
  const select = screen.getByRole("combobox", { name: "Weekly goal" });
  expect(
    within(select)
      .getAllByRole("option")
      .map((option) => option.textContent),
  ).toEqual(["Choose a weekly goal", "Plant a row of pears"]);
  await userEvent.selectOptions(select, "week-one");
  await userEvent.click(screen.getByRole("button", { name: "Add to goal" }));
  expect(hooks.mutate).toHaveBeenLastCalledWith({
    goalId: "week-one",
    revision: 3,
    action: "include",
    taskIds: ["task", "second"],
  });
  expect(close).toHaveBeenCalledOnce();
});

it.each(["Escape", "Close", "Cancel"])("dismisses an idle attachment dialog with %s", (control) => {
  hooks.goals.mockReturnValue({ data: [goal({})] });
  const close = vi.fn();
  renderInEnglish(<TaskGoalDialog data={data} tasks={[task]} monday={monday} onClose={close} />);
  const dialog = screen.getByRole("dialog", { name: messages.time.taskWeek.attachGoal });
  expect(dialog).toHaveAccessibleDescription(messages.time.taskWeek.attachHint);
  if (control === "Escape") fireEvent.keyDown(dialog, { key: "Escape" });
  else fireEvent.click(within(dialog).getByRole("button", { name: control }));

  expect(close).toHaveBeenCalledOnce();
  expect(hooks.mutate).not.toHaveBeenCalled();
});

it("keeps earlier goals in a collapsed history section and opens them by goal identity", async () => {
  const older = goal({ id: "past", title: "Prune fruit trees", week_start: "2028-02-21" });
  hooks.goals.mockImplementation((_workspace, scope) => ({
    data: scope.taskId ? [older] : [goal({})],
  }));
  const openGoal = vi.fn();
  renderInEnglish(
    <TaskWeekPanel data={data} task={task} monday={monday} today={monday} onOpenGoal={openGoal} />,
  );
  expect(screen.getByText("Plant a row of pears")).toBeVisible();
  expect(screen.queryByText("Prune fruit trees")).toBeNull();
  await userEvent.click(screen.getByText("Goal history"));
  await userEvent.click(screen.getByRole("button", { name: "Prune fruit trees" }));
  expect(openGoal).toHaveBeenLastCalledWith("past", "2028-02-21", "project");
});

it.each([
  ["no tasks", []],
  ["mixed projects", [task, { ...task, id: "different", project_id: "other" }]],
  ["unplaced tasks", [{ ...task, project_id: null }]],
  ["archived tasks", [{ ...task, archived_at: "2028-02-28T15:00:00Z" }]],
  ["completed tasks", [{ ...task, completed_at: "2028-02-28T15:00:00Z" }]],
  ["canceled tasks", [{ ...task, canceled_at: "2028-02-28T15:00:00Z" }]],
] satisfies [string, TimeTask[]][])("does not fetch or offer goals for %s", (_label, tasks) => {
  renderInEnglish(<TaskGoalDialog data={data} tasks={tasks} monday={monday} onClose={vi.fn()} />);

  expect(hooks.goals).toHaveBeenCalledWith(null, { weekStart: monday });
  expect(screen.getByRole("status")).toHaveTextContent(messages.time.taskWeek.sameProject);
  expect(screen.queryByRole("combobox")).not.toBeInTheDocument();
  expect(hooks.mutate).not.toHaveBeenCalled();
});

it("leaves a failed goal attachment open and clears the error after a new selection", async () => {
  const close = vi.fn();
  hooks.goals.mockReturnValue({ data: [goal({}), goal({ id: "two", title: "Second goal" })] });
  hooks.mutate.mockRejectedValueOnce(new TimeGoalError("PT409"));
  renderInEnglish(<TaskGoalDialog data={data} tasks={[task]} monday={monday} onClose={close} />);
  const select = screen.getByRole("combobox", { name: "Weekly goal" });
  const button = screen.getByRole("button", { name: "Add to goal" });

  expect(button).toBeDisabled();
  fireEvent.change(select, { target: { value: "week-one" } });
  fireEvent.click(button);
  expect(await screen.findByRole("alert")).toHaveTextContent(messages.time.taskWeek.stale);
  expect(close).not.toHaveBeenCalled();

  fireEvent.change(select, { target: { value: "two" } });
  expect(screen.queryByRole("alert")).not.toBeInTheDocument();
  fireEvent.click(button);
  await vi.waitFor(() => expect(close).toHaveBeenCalledOnce());
});

it("keeps plan queries task-scoped and separates goal controls by eligibility", async () => {
  const today = "2028-02-29";
  hooks.plans.mockReturnValue({ isError: true });
  hooks.goals.mockReturnValue({
    data: [
      goal({}),
      goal({ id: "other", title: "Other project", project_id: "other" }),
      goal({ id: "unrelated", title: "Unrelated goal", taskIds: [] }),
      goal({
        id: "excluded",
        title: "Excluded goal",
        taskIds: [],
        taskBindings: [{ task_id: task.id, mode: "exclude" }] as TimeGoalPeriod["taskBindings"],
      }),
      goal({
        id: "closed",
        title: "Closed excluded goal",
        taskIds: [],
        period_closed_at: "2028-03-01T10:00:00Z",
        taskBindings: [{ task_id: task.id, mode: "exclude" }] as TimeGoalPeriod["taskBindings"],
      }),
    ],
  });
  const schedule = vi.fn();
  const repeat = vi.fn();
  const attach = vi.fn();
  renderInEnglish(
    <TaskWeekPanel
      data={data}
      task={task}
      monday={monday}
      today={today}
      canEdit
      onSchedule={schedule}
      onRepeat={repeat}
      onAttach={attach}
    />,
  );
  expect(hooks.plans).toHaveBeenCalledWith("family", { taskId: task.id, from: today });
  expect(hooks.goals).toHaveBeenCalledWith("family", { weekStart: monday });
  expect(screen.getByRole("alert")).toHaveTextContent(messages.time.taskWeek.planLoadError);
  expect(screen.queryByText("Other project")).not.toBeInTheDocument();
  expect(screen.queryByText("Unrelated goal")).not.toBeInTheDocument();
  const active = screen.getByText("Excluded goal").closest("li")!;
  const closed = screen.getByText("Closed excluded goal").closest("li")!;
  expect(
    within(closed).queryByRole("button", { name: messages.time.taskWeek.clearExclusion }),
  ).toBeNull();

  fireEvent.click(
    within(active).getByRole("button", { name: messages.time.taskWeek.clearExclusion }),
  );
  expect(hooks.mutate).toHaveBeenCalledExactlyOnceWith({
    goalId: "excluded",
    revision: 3,
    action: "clear",
    taskIds: [task.id],
  });
  fireEvent.click(screen.getByRole("button", { name: messages.time.taskWeek.schedule }));
  fireEvent.click(screen.getByRole("button", { name: messages.time.repeat.repeat }));
  fireEvent.click(screen.getByRole("button", { name: messages.time.taskWeek.attachGoal }));
  expect(schedule).toHaveBeenCalledExactlyOnceWith({ date: today, taskId: task.id });
  expect(repeat).toHaveBeenCalledTimes(1);
  expect(attach).toHaveBeenCalledTimes(1);
});

it("keeps goal attachment unavailable while loading, on failure, and while saving", async () => {
  const close = vi.fn();
  const dialog = () => (
    <TaskGoalDialog data={data} tasks={[task]} monday={monday} onClose={close} />
  );
  hooks.goals.mockReturnValue({ isPending: true });
  const refresh = renderInEnglish(dialog());
  expect(screen.getByRole("status")).toHaveTextContent(messages.common.loading);
  expect(screen.queryByRole("combobox")).not.toBeInTheDocument();

  hooks.goals.mockReturnValue({ isError: true });
  refresh(dialog());
  expect(screen.getByRole("alert")).toHaveTextContent(messages.time.taskWeek.loadError);

  hooks.goals.mockReturnValue({});
  refresh(dialog());
  expect(screen.getByText(messages.time.taskWeek.noOpenGoals)).toBeVisible();
  expect(screen.queryByRole("alert")).not.toBeInTheDocument();

  hooks.goals.mockReturnValue({ data: [goal({})] });
  refresh(dialog());
  const select = screen.getByRole<HTMLSelectElement>("combobox", { name: "Weekly goal" });
  fireEvent.change(select, { target: { value: "week-one" } });
  hooks.pending = true;
  refresh(dialog());
  const confirm = screen.getByRole("button", { name: "Add to goal" });
  expect(confirm).toBeDisabled();
  expect(screen.getByRole("button", { name: "Cancel" })).toBeDisabled();
  fireEvent.submit(select.form!);
  fireEvent.keyDown(screen.getByRole("dialog"), { key: "Escape" });
  fireEvent.click(screen.getByRole("button", { name: "Close" }));
  expect(hooks.mutate).not.toHaveBeenCalled();
  expect(close).not.toHaveBeenCalled();

  hooks.pending = false;
  hooks.mutate.mockRejectedValueOnce(new TimeGoalError("42501"));
  refresh(dialog());
  await act(async () => fireEvent.click(confirm));
  expect(screen.getByRole("alert")).toHaveTextContent(messages.time.taskWeek.saveError);
  expect(confirm).toBeEnabled();
  await act(async () => fireEvent.click(confirm));
  expect(screen.queryByRole("alert")).not.toBeInTheDocument();
  expect(close).toHaveBeenCalledOnce();
});

it("shows five upcoming slots and sorts goal history without repeating this week", async () => {
  const slots = [
    "2028-02-28",
    "2028-02-29",
    "2028-03-01",
    "2028-03-02",
    "2028-03-03",
    "2028-03-04",
    "2028-03-05",
  ];
  hooks.plans.mockReturnValue({
    data: slots.map((date, index) => ({
      id: date,
      plan_date: date,
      time_mode: index === 1 ? "all_day" : "date_only",
      starts_at: index === 0 ? "2028-02-28T15:00:00Z" : null,
      duration_minutes: index === 0 ? 45 : null,
      time_zone: "America/New_York",
    })),
  });
  const older = goal({ id: "older", title: "Older goal", week_start: "2028-02-14" });
  const recent = goal({
    id: "recent",
    title: "Recent goal",
    week_start: "2028-02-21",
    status: "achieved",
    completedTaskIds: [task.id],
    success_criterion: "Plant three trees",
    outcome_note: "Planted four",
  });
  hooks.goals.mockImplementation((_workspace, scope) => ({
    data: scope.taskId ? [older, goal({}), recent] : [goal({})],
  }));
  renderInEnglish(<TaskWeekPanel data={data} task={task} monday={monday} today={monday} />);

  const upcoming = within(screen.getByRole("list", { name: messages.time.taskWeek.plannedSlots }));
  expect(upcoming.getAllByRole("listitem").map((row) => row.textContent)).toEqual([
    "Feb 28, 2028 · 10:00–10:45",
    "Feb 29, 2028 · All day",
    "Mar 1, 2028 · No time",
    "Mar 2, 2028 · No time",
    "Mar 3, 2028 · No time",
    "More slots: 2",
  ]);
  const summary = screen.getByText(messages.time.taskWeek.history);
  const details = summary.closest("details")!;
  const history = within(details);
  expect(history.queryByRole("list")).not.toBeInTheDocument();
  await userEvent.click(summary);
  expect(
    (await history.findAllByRole("listitem")).map(
      (row) => row.querySelector("summary")?.textContent,
    ),
  ).toEqual(["Recent goal", "Older goal"]);
  const recentGoal = history.getByText("Recent goal").closest("details")!;
  recentGoal.open = true;
  expect(within(recentGoal).getByText("Achieved · 1/1 tasks done")).toBeVisible();
  expect(
    within(recentGoal)
      .getAllByRole("paragraph")
      .map((paragraph) => paragraph.textContent),
  ).toEqual(["Achieved · 1/1 tasks done", "Plant three trees", "Planted four"]);
  const olderGoal = history.getByText("Older goal").closest("details")!;
  olderGoal.open = true;
  expect(
    within(olderGoal)
      .getAllByRole("paragraph")
      .map((paragraph) => paragraph.textContent),
  ).toEqual(["In progress · 0/1 tasks done"]);
});

it("does not show an overflow row when exactly five slots are scheduled", () => {
  hooks.goals.mockReturnValue({});
  const panel = <TaskWeekPanel data={data} task={task} monday={monday} today={monday} />;
  const refresh = renderInEnglish(panel);
  expect(screen.getByText(messages.time.taskWeek.noCurrentGoals)).toBeVisible();
  expect(
    screen.queryByRole("list", { name: messages.time.taskWeek.plannedSlots }),
  ).not.toBeInTheDocument();
  hooks.plans.mockReturnValue({
    data: ["2028-02-28", "2028-02-29", "2028-03-01", "2028-03-02", "2028-03-03"].map((date) => ({
      id: date,
      plan_date: date,
      time_mode: "date_only",
    })),
  });
  refresh(<TaskWeekPanel data={data} task={task} monday={monday} today={monday} />);
  const upcoming = within(screen.getByRole("list", { name: messages.time.taskWeek.plannedSlots }));
  expect(upcoming.getAllByRole("listitem").map((row) => row.textContent)).toEqual([
    "Feb 28, 2028 · No time",
    "Feb 29, 2028 · No time",
    "Mar 1, 2028 · No time",
    "Mar 2, 2028 · No time",
    "Mar 3, 2028 · No time",
  ]);
});

it("shows the exclusion badge and clear action only for the current task's exclusion", async () => {
  const excluded = goal({
    id: "excluded",
    title: "Explicitly excluded",
    taskIds: [],
    revision: 7,
    taskBindings: [{ task_id: task.id, mode: "exclude" }],
  });
  const included = goal({
    id: "included",
    title: "Currently included",
    revision: 8,
    taskBindings: [
      { task_id: "someone-else", mode: "exclude" },
      { task_id: task.id, mode: "include" },
    ],
  });
  const excludedElsewhere = goal({
    id: "another",
    title: "Someone else's exclusion",
    taskIds: [],
    taskBindings: [{ task_id: "someone-else", mode: "exclude" }],
  });
  const inactiveBinding = goal({
    id: "inactive",
    title: "Inactive inclusion",
    taskIds: [],
    taskBindings: [{ task_id: task.id, mode: "include" }],
  });
  hooks.goals.mockReturnValue({ data: [included, excluded, excludedElsewhere, inactiveBinding] });
  renderInEnglish(<TaskWeekPanel data={data} task={task} monday={monday} today={monday} canEdit />);

  expect(screen.queryByText(excludedElsewhere.title)).not.toBeInTheDocument();
  expect(screen.queryByText(inactiveBinding.title)).not.toBeInTheDocument();
  const includedRow = within(screen.getByText(included.title).closest("li")!);
  const excludedRow = within(screen.getByText(excluded.title).closest("li")!);
  const text = messages.time.taskWeek;
  expect(includedRow.queryByText(text.excluded, { exact: true })).not.toBeInTheDocument();
  expect(excludedRow.getByText(text.excluded, { exact: true })).toBeVisible();
  await act(async () => fireEvent.click(includedRow.getByRole("button", { name: text.unbind })));
  await act(async () =>
    fireEvent.click(excludedRow.getByRole("button", { name: text.clearExclusion })),
  );
  expect(hooks.mutate.mock.calls).toEqual([
    [{ goalId: included.id, revision: 8, action: "exclude", taskIds: [task.id] }],
    [{ goalId: excluded.id, revision: 7, action: "clear", taskIds: [task.id] }],
  ]);
});

it("offers only removal from a closed goal and reports a stale removal without changing the displayed goal", async () => {
  const closed = goal({ id: "closed", period_closed_at: "2028-03-06T09:00:00Z" });
  const otherBinding = goal({
    id: "other",
    title: "Someone else's goal",
    taskIds: [],
    taskBindings: [
      { task_id: "different-task", mode: "exclude" },
    ] as TimeGoalPeriod["taskBindings"],
  });
  hooks.goals.mockReturnValue({ data: [closed, otherBinding] });
  hooks.mutate.mockRejectedValueOnce(new TimeGoalError("PT409"));
  const panel = (canEdit: boolean) => (
    <TaskWeekPanel data={data} task={task} monday={monday} today={monday} canEdit={canEdit} />
  );
  const refresh = renderInEnglish(panel(false));
  expect(screen.queryByText(otherBinding.title)).not.toBeInTheDocument();
  expect(
    screen.queryByRole("button", { name: messages.time.taskWeek.unbind }),
  ).not.toBeInTheDocument();
  refresh(panel(true));
  expect(screen.queryByText(messages.time.taskWeek.excluded)).not.toBeInTheDocument();
  const remove = screen.getByRole("button", { name: messages.time.taskWeek.unbind });
  await act(async () => fireEvent.click(remove));
  expect(hooks.mutate).toHaveBeenCalledExactlyOnceWith({
    goalId: closed.id,
    revision: 3,
    action: "exclude",
    taskIds: [task.id],
  });
  expect(screen.getByRole("alert")).toHaveTextContent(messages.time.taskWeek.stale);
  expect(screen.getByText(closed.title)).toBeVisible();
  expect(remove).toBeEnabled();
});

it.each([
  new TimeGoalError("42501"),
  Object.assign(new Error("Unexpected transport failure"), { code: "PT409" }),
])(
  "shows the generic failure when the current goal change is rejected for another reason",
  async (failure) => {
    const current = goal({});
    hooks.goals.mockReturnValue({ data: [current] });
    hooks.mutate.mockRejectedValueOnce(failure).mockResolvedValueOnce(undefined);
    renderInEnglish(
      <TaskWeekPanel data={data} task={task} monday={monday} today={monday} canEdit />,
    );
    const remove = screen.getByRole("button", { name: messages.time.taskWeek.unbind });

    await act(async () => fireEvent.click(remove));
    expect(screen.getByRole("alert").textContent).toBe(messages.time.taskWeek.saveError);
    expect(screen.getByText(current.title)).toBeVisible();
    expect(remove).toBeEnabled();
    await act(async () => fireEvent.click(remove));
    expect(hooks.mutate).toHaveBeenCalledTimes(2);
    expect(screen.queryByRole("alert")).not.toBeInTheDocument();
  },
);

it("loads the goal history only on expansion and distinguishes loading, error, and empty results", async () => {
  const unplaced = { ...task, project_id: null };
  const panel = () => <TaskWeekPanel data={data} task={unplaced} monday={monday} today={monday} />;
  hooks.goals.mockImplementation((_workspace, scope) => (scope.taskId ? { isPending: true } : {}));
  const refresh = renderInEnglish(panel());
  expect(hooks.goals).toHaveBeenLastCalledWith(null, { weekStart: monday });
  expect(
    screen.queryByRole("heading", { name: messages.time.taskWeek.currentGoals }),
  ).not.toBeInTheDocument();
  expect(screen.queryByRole("status")).not.toBeInTheDocument();

  await userEvent.click(screen.getByText(messages.time.taskWeek.history));
  expect(await screen.findByRole("status")).toHaveTextContent(messages.common.loading);
  expect(hooks.goals).toHaveBeenLastCalledWith("family", { taskId: task.id });

  hooks.goals.mockImplementation((_workspace, scope) => (scope.taskId ? { isError: true } : {}));
  refresh(panel());
  expect(screen.getByRole("alert")).toHaveTextContent(messages.time.taskWeek.loadError);

  hooks.goals.mockReturnValue({});
  refresh(panel());
  expect(screen.queryByRole("alert")).not.toBeInTheDocument();
  expect(screen.getByText(messages.time.taskWeek.noHistory)).toBeVisible();
});
