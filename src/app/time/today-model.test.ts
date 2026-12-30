import { describe, expect, it } from "vitest";
import type { TimePlan } from "@/hooks/use-time-plans";
import { buildTodaySections, overduePlanMove } from "./today-model";

function task(
  id: string,
  patch: {
    due_date?: string;
    canceled_at?: string;
    archived_at?: string;
    assignee_member_id?: string;
  } = {},
) {
  return {
    id,
    due_date: null,
    archived_at: null,
    completed_at: null,
    canceled_at: null,
    assignee_member_id: "m",
    creator_member_id: "m",
    ...patch,
  };
}

function plan(taskId: string, day: string, patch: { kind?: string; canceled_at?: string } = {}) {
  return {
    task_id: taskId,
    plan_date: day,
    kind: "task",
    deleted_at: null,
    completed_at: null,
    canceled_at: null,
    ...patch,
  };
}

const date = "2028-03-12";
const oldDay = "2028-03-11";

describe("Today groups", () => {
  it("keeps overdue slots, upcoming goal tasks, and task dates distinct", () => {
    const past = plan("late-goal", oldDay);
    const groups = buildTodaySections({
      tasks: [
        task("late-goal", { due_date: oldDay }),
        task("planned-goal"),
        task("undated-goal"),
        task("late-date", { due_date: oldDay }),
        task("due-today", { due_date: date }),
        task("due-later", { due_date: "2028-03-13" }),
        task("peer-date", { due_date: oldDay, assignee_member_id: "other" }),
        task("archived", { archived_at: oldDay }),
        task("canceled", { canceled_at: oldDay }),
      ],
      goals: [
        {
          id: "goal",
          taskIds: ["late-goal", "planned-goal", "undated-goal", "archived", "canceled"],
        },
      ],
      plans: [
        past,
        plan("planned-goal", date),
        plan("archived", oldDay),
        plan("canceled", oldDay),
        plan("undated-goal", oldDay, { kind: "meeting" }),
        plan("late-date", date, { canceled_at: oldDay }),
      ],
      date,
      today: date,
      memberId: "m",
    });
    expect(groups.overdue).toEqual([past]);
    expect(groups.goalTasks.map(({ id }) => id)).toEqual(["late-goal", "undated-goal"]);
    expect(groups.datedTasks.map(({ id }) => id)).toEqual(["late-date", "due-today"]);
  });

  it("preserves a future local start and carries past time as an estimate", () => {
    const timed = {
      id: "timed",
      plan_date: oldDay,
      time_zone: "America/New_York",
      starts_at: "2028-03-11T14:00:00Z",
      duration_minutes: 45,
    } as TimePlan;
    expect(
      overduePlanMove(timed, date, timed.time_zone, new Date("2028-03-12T12:45:00Z")),
    ).toMatchObject({
      change: { type: "move", plan_date: date },
    });
    expect(
      overduePlanMove(timed, date, timed.time_zone, new Date("2028-03-12T13:00:01Z")),
    ).toMatchObject({
      change: { type: "update", plan_date: date, time_mode: "date_only", estimate_minutes: 45 },
    });
    expect(
      overduePlanMove(timed, date, timed.time_zone, new Date("2028-03-12T13:00:00Z")),
    ).toMatchObject({
      change: { type: "update", plan_date: date, time_mode: "date_only", estimate_minutes: 45 },
    });
    expect(
      overduePlanMove(
        { ...timed, starts_at: null },
        date,
        timed.time_zone,
        new Date("2028-03-12T13:00:00Z"),
      ),
    ).toMatchObject({ change: { type: "move", plan_date: date } });
    expect(
      overduePlanMove(
        { ...timed, starts_at: "2028-03-11T07:30:00Z" },
        date,
        timed.time_zone,
        new Date("2028-03-12T05:30:00Z"),
      ),
    ).toMatchObject({
      change: { type: "update", plan_date: date, time_mode: "date_only", estimate_minutes: 45 },
    });
  });
});
