import type { TimePlan, TimePlanAction } from "@/hooks/use-time-plans";
import type { TimeTask } from "@/hooks/use-time-tasks";
import { localDateTimeUtc } from "@/lib/mcp/local-day";
import { planClock } from "./week-plan-model";

type TaskPlacement = Pick<
  TimeTask,
  | "id"
  | "completed_at"
  | "canceled_at"
  | "archived_at"
  | "due_date"
  | "assignee_member_id"
  | "creator_member_id"
>;
type GoalTasks = { id: string; taskIds: string[] };
type PlanPlacement = Pick<
  TimePlan,
  "task_id" | "plan_date" | "kind" | "completed_at" | "canceled_at" | "deleted_at"
>;

export function isOpenTodayTask(task: TaskPlacement) {
  return !task.archived_at && !task.completed_at && !task.canceled_at;
}

export function buildTodaySections<T extends TaskPlacement, P extends PlanPlacement>({
  tasks,
  goals,
  plans,
  date,
  today,
  memberId,
}: {
  tasks: T[];
  goals: GoalTasks[];
  plans: P[];
  date: string;
  today: string;
  memberId: string;
}) {
  const available = tasks.filter(isOpenTodayTask);
  const openTaskIds = new Set(available.map((task) => task.id));
  const openPlans = plans.filter(
    (plan) =>
      plan.kind === "task" &&
      plan.task_id &&
      openTaskIds.has(plan.task_id) &&
      !plan.completed_at &&
      !plan.canceled_at &&
      !plan.deleted_at,
  );
  const taskIdsWithPlans = new Set(openPlans.map((plan) => plan.task_id));
  const taskIdsWithUpcomingPlans = new Set(
    openPlans.filter((plan) => plan.plan_date >= today).map((plan) => plan.task_id),
  );
  const goalTaskIds = new Set(goals.flatMap((goal) => goal.taskIds));
  return {
    overdue: openPlans.filter((plan) => plan.plan_date < today),
    goalTasks: available.filter(
      (task) => goalTaskIds.has(task.id) && !taskIdsWithUpcomingPlans.has(task.id),
    ),
    datedTasks: available.filter(
      (task) =>
        task.due_date &&
        task.due_date <= date &&
        (task.assignee_member_id ?? task.creator_member_id) === memberId &&
        !taskIdsWithPlans.has(task.id),
    ),
  };
}

export function overduePlanMove(
  plan: TimePlan,
  date: string,
  zone: string,
  now: Date,
): TimePlanAction {
  if (plan.starts_at) {
    const clock = planClock(plan.starts_at, plan.time_zone);
    const newStart = localDateTimeUtc(`${date}T${clock}`, zone);
    if (!newStart || Date.parse(newStart) <= now.getTime()) {
      return {
        type: "apply",
        plan,
        change: {
          type: "update",
          plan_date: date,
          time_mode: "date_only",
          estimate_minutes: plan.duration_minutes,
        },
      };
    }
  }
  return { type: "apply", plan, change: { type: "move", plan_date: date } };
}
