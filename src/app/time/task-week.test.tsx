import React from "react";
import { fireEvent, render, screen, within } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { NextIntlClientProvider } from "next-intl";
import { beforeEach, expect, it, vi } from "vitest";
import { TimeGoalError, type TimeGoalPeriod } from "@/hooks/use-time-goals";
import type { TimeTask } from "@/hooks/use-time-tasks";
import type { TimeWorkspace } from "@/hooks/use-time-workspace";
import messages from "@/messages/en.json";
import { TaskGoalDialog, TaskWeekPanel } from "./task-week";

const hooks = vi.hoisted(() => ({ goals: vi.fn(), mutate: vi.fn(), plans: vi.fn() }));
vi.mock("@/hooks/use-time-goals", async (load) => ({
  ...(await load<typeof import("@/hooks/use-time-goals")>()),
  useTimeGoalPeriods: hooks.goals,
  useTimeGoalActions: () => ({ applyGoalAction: { mutateAsync: hooks.mutate } }),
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
    taskIds: [task.id],
    completedTaskIds: [],
    taskBindings: [],
    ...fields,
  } as TimeGoalPeriod;
}

function renderInEnglish(node: React.ReactNode) {
  render(
    <NextIntlClientProvider locale="en" timeZone="UTC" messages={messages}>
      {node}
    </NextIntlClientProvider>,
  );
}

beforeEach(() => {
  hooks.goals.mockReset().mockReturnValue({ data: [] });
  hooks.mutate.mockReset().mockResolvedValue(undefined);
  hooks.plans.mockReset().mockReturnValue({ data: [] });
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
