import React from "react";
import { render, screen, within } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { NextIntlClientProvider } from "next-intl";
import { beforeEach, describe, expect, it, vi } from "vitest";
import messages from "@/messages/en.json";
import type { TimeGoalPeriod } from "@/hooks/use-time-goals";
import type { TimeWorkspace } from "@/hooks/use-time-workspace";
import { achievedInGoalWeek, goalReviewWeek, goalWeekRange } from "./week-goal-model";
import { WeekGoals } from "./week-goals";

const mock = vi.hoisted(() => ({
  usePeriods: vi.fn(),
  useCatalog: vi.fn(),
  useTasks: vi.fn(),
  usePreferences: vi.fn(),
  usePlanMutation: vi.fn(),
  useActions: vi.fn(),
  apply: vi.fn(),
  preview: vi.fn(),
  update: vi.fn(),
}));
vi.mock("@/hooks/use-time-goals", () => ({
  TimeGoalError: class extends Error {},
  useTimeGoalPeriods: mock.usePeriods,
  useTimeGoalActions: mock.useActions,
}));
vi.mock("@/hooks/use-time-catalog", () => ({ useTimeCatalog: mock.useCatalog }));
vi.mock("@/hooks/use-time-tasks", () => ({ useTimeTasks: mock.useTasks }));
vi.mock("@/hooks/use-time-plans", () => ({
  useTimePlannerPreferences: mock.usePreferences,
  useTimePlanMutation: mock.usePlanMutation,
}));

const week = "2026-12-28";
const data = {
  workspace: { id: "w", time_zone: "UTC" },
  me: { id: "m", role: "owner", kind: "human" },
  links: [{ member_id: "m", team_id: "a" }],
  teams: [{ id: "a", archived_at: null }],
} as TimeWorkspace;
function makeGoal(fields: Partial<TimeGoalPeriod>): TimeGoalPeriod {
  return {
    id: "g1",
    project_id: "p1",
    week_start: week,
    title: "Ship release",
    success_criterion: "Web test passes",
    outcome_note: null,
    period_closed_at: null,
    completed_at: null,
    continued_from_goal_id: null,
    revision: 3,
    sort_order: 0,
    status: "in_progress",
    taskIds: ["t1"],
    completedTaskIds: [],
    workSeconds: 0,
    taskBindings: [],
    directionBindings: [],
    ...fields,
  };
}
const goals = [
  makeGoal({}),
  makeGoal({ id: "g2", project_id: "p2", title: "Plan training" }),
  makeGoal({
    id: "done",
    title: "Published notes",
    period_closed_at: "2026-12-30T12:00Z",
    status: "achieved",
  }),
];

function show() {
  render(
    <NextIntlClientProvider locale="en" messages={messages} timeZone="UTC">
      <WeekGoals data={data} initialWeek={week} />
    </NextIntlClientProvider>,
  );
  return userEvent.setup();
}

beforeEach(() => {
  mock.usePeriods.mockImplementation((workspaceId, scope) => ({
    data: workspaceId && scope.weekStart === week ? goals : [],
  }));
  mock.useCatalog.mockReturnValue({
    data: {
      projects: [
        { id: "p1", name: "Orbit", status: "started" },
        { id: "p2", name: "Fitness", status: "started" },
      ],
      teams: [
        { team_id: "a", project_id: "p1" },
        { team_id: "a", project_id: "p2" },
      ],
      directions: [],
    },
  });
  mock.useTasks.mockReturnValue({
    data: { tasks: [{ id: "t1", title: "Complete tests", project_id: "p1" }] },
  });
  mock.usePreferences.mockReturnValue({ data: { goals_grouping: "project" } });
  mock.usePlanMutation.mockReturnValue({ mutate: vi.fn() });
  mock.apply.mockReset().mockResolvedValue({ revision: 4, continuation_goal_id: "continued" });
  mock.preview.mockReset().mockResolvedValue({
    revision: 3,
    kind: "link",
    continuation_goal_id: "continued",
    continuation_revision: 7,
    next_week_start: "2027-01-04",
  });
  mock.useActions.mockReturnValue({
    createGoal: { mutate: vi.fn() },
    applyGoalAction: { mutateAsync: mock.apply },
    previewCarry: { mutateAsync: mock.preview },
    updateGoal: { mutateAsync: mock.update },
  });
});

describe("Weekly goals", () => {
  it("uses the workspace week boundary for summaries and concise cross-year ranges", () => {
    expect(goalWeekRange(week, "en")).toMatch(/2026.*2027/);
    expect(goalWeekRange(week, "en", false)).not.toMatch(/202[67]/);
    expect(achievedInGoalWeek("2027-01-03T14:59:59Z", week, "Asia/Tokyo")).toBe(true);
    expect(achievedInGoalWeek("2027-01-03T15:00:00Z", week, "Asia/Tokyo")).toBe(false);
    expect(goalReviewWeek("Asia/Tokyo", new Date("2027-01-03T23:00:00Z"))).toBe(week);
    expect(goalReviewWeek("Asia/Tokyo", new Date("2027-01-04T04:00:00Z"))).toBeUndefined();
  });

  it("reviews writable open goals across projects, even while the list is filtered", async () => {
    const user = show();
    await user.selectOptions(screen.getByLabelText("Filter by project"), "p2");
    expect(screen.queryByText("Ship release")).not.toBeInTheDocument();
    await user.click(screen.getByRole("button", { name: "Week summary" }));
    const first = screen.getByRole("dialog", { name: "Ship release" });
    expect(within(first).getByText("Goal 1 of 2 · Orbit")).toBeVisible();
    await user.type(within(first).getByLabelText("Outcome note"), "Published");
    await user.click(within(first).getByRole("button", { name: "Achieve and close" }));
    expect(mock.apply).toHaveBeenLastCalledWith({
      goalId: "g1",
      revision: 3,
      action: "achieve_and_close",
      note: "Published",
    });
    const second = await screen.findByRole("dialog", { name: "Plan training" });
    await user.click(within(second).getByRole("button", { name: "Skip" }));
    expect(screen.getByText("Every available goal for this week has been reviewed.")).toBeVisible();
  });

  it("shows a carry preview and echoes its candidate revision on explicit confirmation", async () => {
    const user = show();
    await user.click(screen.getByRole("button", { name: /Ship release/ }));
    const details = screen.getByRole("dialog", { name: "Ship release" });
    await user.click(within(details).getByRole("button", { name: "Carry over" }));
    const preview = await within(details).findByRole("status");
    expect(preview).toHaveTextContent(/link it to “Ship release”/);
    expect(preview).toHaveTextContent("2027");
    expect(mock.preview).toHaveBeenCalledWith("g1");
    expect(mock.apply).not.toHaveBeenCalled();
    await user.click(await within(details).findByRole("button", { name: "Confirm carry over" }));
    expect(mock.apply).toHaveBeenLastCalledWith({
      goalId: "g1",
      revision: 3,
      action: "carry",
      note: undefined,
      continuationId: "continued",
      continuationRevision: 7,
    });
  });
});
