import React from "react";
import { render, screen, within } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { NextIntlClientProvider } from "next-intl";
import { expect, it, vi } from "vitest";
import type { TimeGoalPeriod } from "@/hooks/use-time-goals";
import type { TimeTask } from "@/hooks/use-time-tasks";
import type { TimeWorkspace } from "@/hooks/use-time-workspace";
import messages from "@/messages/en.json";
import { TaskGoalDialog, TaskWeekPanel } from "./task-week";

const hooks = vi.hoisted(() => ({ goals: vi.fn(), mutate: vi.fn() }));
vi.mock("@/hooks/use-time-goals", () => ({
  useTimeGoalPeriods: hooks.goals,
  useTimeGoalActions: () => ({ applyGoalAction: { mutateAsync: hooks.mutate } }),
}));
vi.mock("@/hooks/use-time-plans", () => ({ useTimePlans: () => ({ data: [] }) }));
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
