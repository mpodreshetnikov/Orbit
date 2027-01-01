import type { TimeCatalogData } from "@/hooks/use-time-catalog";
import type { PlannerSort, TimePlan } from "@/hooks/use-time-plans";
import type { TimeTask, TimeTasksData } from "@/hooks/use-time-tasks";
import type { TimeWorkspace } from "@/hooks/use-time-workspace";
import { localDay, taskIdentifier } from "./task-views";

// time_planner_member_zone allows other active humans only through a shared team.
export function plannerMembers(data: TimeWorkspace, pickedMember: string) {
  const myTeams = data.links.filter((link) => link.member_id === data.me.id);
  const myTeamIds = new Set(myTeams.map((link) => link.team_id));
  const teammateIds = new Set(
    data.links.filter((link) => myTeamIds.has(link.team_id)).map((link) => link.member_id),
  );
  const teammates = [
    data.me,
    ...data.members.filter(
      (member) =>
        member.id !== data.me.id &&
        member.kind === "human" &&
        member.status === "active" &&
        teammateIds.has(member.id),
    ),
  ];
  const memberId = teammates.some((member) => member.id === pickedMember)
    ? pickedMember
    : data.me.id;
  return { myTeams, myTeamIds, teammates, memberId };
}

export function shiftPlanDate(date: string, days: number) {
  const day = new Date(`${date}T00:00:00Z`);
  day.setUTCDate(day.getUTCDate() + days);
  return day.toISOString().slice(0, 10);
}

export function planWeekday(date: string) {
  return new Date(`${date}T00:00:00Z`).getUTCDay() || 7;
}

export function planAppearsOn(plan: TimePlan, date: string) {
  if (date < plan.plan_date) return false;
  if (date === plan.plan_date) return true;
  if (plan.time_mode !== "all_day") return false;
  const elapsedDays = (Date.parse(date) - Date.parse(plan.plan_date)) / 86_400_000;
  return elapsedDays < plan.span_days;
}

export function weekDates(date: string) {
  const monday = shiftPlanDate(date, 1 - planWeekday(date));
  return Array.from({ length: 7 }, (_, index) => shiftPlanDate(monday, index));
}

export function planClock(instant: string | number, timeZone: string) {
  return new Intl.DateTimeFormat("en-GB", {
    timeZone,
    hourCycle: "h23",
    hour: "2-digit",
    minute: "2-digit",
  }).format(new Date(instant));
}

export function planMinute(clock: string) {
  const [hours, minutes] = clock.split(":").map(Number);
  return hours * 60 + minutes;
}

export function effortMinutes(plan: TimePlan) {
  if (plan.time_mode === "timed") return plan.duration_minutes ?? 0;
  return plan.time_mode === "date_only" ? (plan.estimate_minutes ?? 0) : 0;
}

export function planTotals(plans: TimePlan[]) {
  const counted = new Set<string>();
  return plans.reduce(
    (total, plan) => {
      if (plan.canceled_at || plan.deleted_at || counted.has(plan.id)) return total;
      counted.add(plan.id);
      total.total++;
      total.done += Number(Boolean(plan.completed_at));
      total.minutes += effortMinutes(plan);
      if (plan.duration_minutes == null && plan.estimate_minutes == null) total.unestimated++;
      return total;
    },
    { minutes: 0, unestimated: 0, done: 0, total: 0 },
  );
}

type Positioned = {
  id: string;
  start: number;
  end: number;
  continues: boolean;
  continuation?: boolean;
  lane: number;
  lanes: number;
};

export function packTimedSlots(plans: TimePlan[], timeZone?: string, date?: string) {
  const positioned = plans.flatMap<Positioned>((plan) => {
    const day = date ?? plan.plan_date;
    if (!plan.starts_at || !plan.duration_minutes || day < plan.plan_date) return [];
    const zone = timeZone ?? plan.time_zone;
    const continuation = day > plan.plan_date;
    const start = continuation ? 0 : planMinute(planClock(plan.starts_at, zone));
    const endInstant = Date.parse(plan.starts_at) + plan.duration_minutes * 60_000;
    const endClock = planMinute(planClock(endInstant, zone));
    const endDay = localDay(new Date(endInstant), zone);
    if (day > endDay || (continuation && day === endDay && endClock === 0)) return [];
    const nextDay = endDay > day;
    const end = nextDay
      ? 1440
      : endClock > start
        ? endClock
        : Math.min(1440, start + plan.duration_minutes);
    return [
      {
        id: plan.id,
        start,
        end,
        continues: nextDay && (endClock > 0 || shiftPlanDate(day, 1) < endDay),
        ...(continuation && { continuation }),
        lane: 0,
        lanes: 1,
      },
    ];
  });
  positioned.sort((a, b) => a.start - b.start || b.end - a.end);
  const laneEnds: number[] = [];
  let groupStart = 0;
  let groupEnd = 0;
  for (const [index, slot] of positioned.entries()) {
    const available = laneEnds.findIndex((end) => end <= slot.start);
    slot.lane = available < 0 ? laneEnds.length : available;
    const occupiedUntil = Math.max(slot.end, slot.start + 20);
    laneEnds[slot.lane] = occupiedUntil;
    groupEnd = Math.max(groupEnd, occupiedUntil);

    const next = positioned[index + 1];
    if (!next || next.start >= groupEnd) {
      // Assign the final column count once the overlap group is complete.
      for (const member of positioned.slice(groupStart, index + 1)) member.lanes = laneEnds.length;
      laneEnds.length = 0;
      groupStart = index + 1;
    }
  }
  return positioned;
}

export type PlanSlot = {
  plan: TimePlan;
  task?: TimeTask;
  title?: string;
  teamName?: string;
  projectName?: string;
  directionName?: string;
  identifier?: string;
  color?: number;
  editable: boolean;
};

export function makePlanSlots(
  plans: TimePlan[],
  data: TimeWorkspace,
  tasks?: TimeTasksData,
  catalog?: TimeCatalogData,
  busyTitle = "Busy",
): PlanSlot[] {
  const tasksById = new Map(tasks?.tasks.map((task) => [task.id, task]));
  const projects = new Map(catalog?.projects.map((project) => [project.id, project]));
  const directions = new Map(
    catalog?.directions.map((direction) => [direction.id, direction.name]),
  );
  const teams = new Map(data.teams.map((team) => [team.id, team]));
  const adminTeams = new Set(
    data.links
      .filter((link) => link.member_id === data.me.id && link.team_role === "team_admin")
      .map((link) => link.team_id),
  );
  return plans.map((plan) => {
    const task = tasksById.get(plan.task_id ?? "");
    const project = projects.get(task?.project_id ?? "");
    const team = teams.get(plan.team_id);
    return {
      plan,
      task,
      title: plan.calendarMasked ? busyTitle : plan.title || task?.title,
      teamName: team?.name,
      projectName: project?.name,
      directionName: directions.get(task?.direction_id ?? ""),
      identifier: task && taskIdentifier(task, team?.key),
      color: project?.color_index ?? team?.color_index,
      editable:
        !!team &&
        !team.archived_at &&
        !plan.is_read_only &&
        !plan.calendarMasked &&
        !(plan.source === "calendar" && plan.calendar?.can_write === false) &&
        (plan.member_id === data.me.id ||
          (plan.source !== "calendar" && adminTeams.has(plan.team_id))),
    };
  });
}

export function sortPlanSlots(slots: PlanSlot[], sort: PlannerSort, locale: string) {
  const rank = ({ plan, task }: PlanSlot) => (plan.priority_override ?? task?.priority) || 5;
  return [...slots].sort((a, b) => {
    if (sort === "project" && a.projectName !== b.projectName) {
      if (!a.projectName) return 1;
      if (!b.projectName) return -1;
      const comparison = a.projectName.localeCompare(b.projectName, locale);
      if (comparison) return comparison;
    }
    if (sort === "priority" && rank(a) !== rank(b)) return rank(a) - rank(b);
    if (sort === "time" && a.plan.starts_at !== b.plan.starts_at) {
      return (a.plan.starts_at ?? "").localeCompare(b.plan.starts_at ?? "");
    }
    return a.plan.sort_order - b.plan.sort_order || a.plan.id.localeCompare(b.plan.id);
  });
}
