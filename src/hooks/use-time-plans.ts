"use client";

import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import { createClient } from "@/lib/supabase";
import type { Database, Json } from "@/types/database";
import { authorization, useTimeUserId } from "./use-time-workspace";
import { catalogKey, goalsKey, plansKey, tasksKey, timeWorkspaceQueries } from "./time-query-keys";

export { plansKey } from "./time-query-keys";
export type PlanMode = "timed" | "date_only" | "all_day";
export type PlannerSort = "manual" | "project" | "priority" | "time";
export type PlannerAgenda = "week_grid" | "by_day";
export type CalendarLink = {
  link_id: string;
  calendar_id: string;
  state: string;
  can_write: boolean;
  visible_in_view: boolean;
};
export type TimePlan = Database["public"]["Tables"]["time_plans"]["Row"] & {
  calendar?: CalendarLink;
  calendarMasked?: boolean;
};
export type PlannerPreferences = {
  goal_minutes: number;
  work_weekdays: number[];
  planner_sort: PlannerSort;
  planner_agenda: PlannerAgenda;
  default_slot_minutes: number;
  goals_grouping: "project" | "manual";
  today_goals_collapsed: boolean;
};

export const plannerDefaults: PlannerPreferences = {
  goal_minutes: 240,
  work_weekdays: [1, 2, 3, 4, 5],
  planner_sort: "manual",
  planner_agenda: "week_grid",
  default_slot_minutes: 30,
  goals_grouping: "project",
  today_goals_collapsed: false,
};

type PlanFields = {
  plan_date: string;
  time_mode: PlanMode;
  start_time?: string;
  duration_minutes?: number | null;
  estimate_minutes?: number | null;
  priority_override?: number | null;
  title?: string | null;
  location?: string | null;
  notes?: string | null;
};

type NewPlan = PlanFields & { member_id?: string } & (
    | { kind: "task"; task_id: string }
    | { kind: "task"; team_id: string; new_task: { title: string; fields?: Record<string, Json> } }
    | { kind: "meeting"; team_id: string; title: string }
  );

type PlanChange =
  | ({ type: "update" } & PlanFields)
  | { type: "update"; priority_override: number | null }
  | { type: "move"; plan_date: string; start_time?: string }
  | { type: "complete" | "cancel" | "reopen" | "trash" | "restore" };

export type TimePlanAction =
  | { type: "create"; requestId: string; fields: NewPlan }
  | { type: "apply"; plan: Pick<TimePlan, "id" | "revision">; change: PlanChange }
  | { type: "reorder"; memberId: string; date: string; plans: Pick<TimePlan, "id" | "revision">[] }
  | { type: "preferences"; patch: Partial<PlannerPreferences> };

export class TimePlanError extends Error {
  constructor(public readonly code?: string) {
    super("Time planner request failed");
  }
}

type PlanRange = {
  memberId?: string;
  taskId?: string;
  from?: string;
  to?: string;
  trash?: boolean;
  openOnly?: boolean;
};

export function normalizeCalendarPlans(payload: Json): TimePlan[] {
  if (!Array.isArray(payload)) throw new TimePlanError();
  return (payload as TimePlan[]).flatMap((plan) => {
    // Both shared Google projections omit source. A Busy projection also
    // omits the revision and has a viewer-specific, non-actionable ID.
    if (!plan.source) {
      return [{ ...plan, source: "calendar", is_read_only: true, calendarMasked: !plan.revision }];
    }
    if (plan.source === "calendar" && plan.calendar?.visible_in_view === false) return [];
    return [plan];
  });
}

function addDays(date: string, days: number) {
  const instant = new Date(`${date}T00:00:00Z`);
  instant.setUTCDate(instant.getUTCDate() + days);
  return instant.toISOString().slice(0, 10);
}

export function useTimePlans(workspaceId: string, range: PlanRange) {
  const userId = useTimeUserId();
  return useQuery({
    queryKey: [plansKey, userId, workspaceId, "range", range],
    enabled: Boolean(userId && (range.memberId || range.taskId)),
    retry: false,
    gcTime: 0,
    queryFn: async ({ signal }) => {
      const db = createClient();
      const auth = await authorization(db, userId);
      if (range.from && range.to && !range.trash && !range.taskId) {
        const plans = new Map<string, TimePlan>();
        for (let from = range.from; from <= range.to; ) {
          signal.throwIfAborted();
          const to: string =
            Date.parse(range.to) - Date.parse(from) > 366 * 86_400_000
              ? addDays(from, 366)
              : range.to;
          const { data, error } = await db
            .rpc("time_calendar_range", {
              p_workspace_id: workspaceId,
              p_from: from,
              p_to: to,
              p_member_id: range.memberId,
            })
            .abortSignal(signal)
            .setHeader("Authorization", auth);
          if (error || !data) throw new TimePlanError(error?.code);
          for (const plan of normalizeCalendarPlans(data)) {
            if (!range.openOnly || (!plan.completed_at && !plan.canceled_at))
              plans.set(plan.id, plan);
          }
          if (to === range.to) break;
          from = addDays(to, 1);
        }
        return [...plans.values()];
      }
      const all: TimePlan[] = [];
      const pageSize = 500;
      for (let offset = 0; ; offset += pageSize) {
        signal.throwIfAborted();
        let query = db.from("time_plans").select("*").eq("workspace_id", workspaceId);
        query = range.trash
          ? query.not("deleted_at", "is", null).eq("hidden_by_series", false)
          : query.is("deleted_at", null);
        if (range.memberId) query = query.eq("member_id", range.memberId);
        if (range.taskId) query = query.eq("task_id", range.taskId);
        if (range.from) query = query.gte("plan_date", range.from);
        if (range.to) query = query.lte("plan_date", range.to);
        if (range.openOnly) query = query.is("completed_at", null).is("canceled_at", null);
        const { data, error } = await query
          .order("plan_date")
          .order("sort_order")
          .order("id")
          .range(offset, offset + pageSize - 1)
          .abortSignal(signal)
          .setHeader("Authorization", auth);
        if (error || !data) throw new TimePlanError(error?.code);
        all.push(...data);
        if (data.length < pageSize) return all;
      }
    },
  });
}

export function useTimePlannerPreferences(workspaceId: string, memberId: string) {
  const userId = useTimeUserId();
  return useQuery({
    queryKey: [plansKey, userId, workspaceId, "preferences", memberId],
    enabled: Boolean(userId && memberId),
    retry: false,
    gcTime: 0,
    queryFn: async ({ signal }) => {
      const db = createClient();
      const auth = await authorization(db, userId);
      const { data, error } = await db
        .from("time_planner_preferences")
        .select(
          "goal_minutes,work_weekdays,planner_sort,planner_agenda,default_slot_minutes,goals_grouping,today_goals_collapsed",
        )
        .eq("workspace_id", workspaceId)
        .eq("member_id", memberId)
        .abortSignal(signal)
        .setHeader("Authorization", auth)
        .maybeSingle();
      if (error) throw new TimePlanError(error.code);
      return (data ?? plannerDefaults) as PlannerPreferences;
    },
  });
}

function write(db: ReturnType<typeof createClient>, workspaceId: string, action: TimePlanAction) {
  const scope = { p_workspace_id: workspaceId };
  switch (action.type) {
    case "create":
      return db.rpc("time_create_plan", {
        ...scope,
        p_request_id: action.requestId,
        p_fields: action.fields,
      });
    case "apply":
      return db.rpc("time_apply_plan_action", {
        ...scope,
        p_plan_id: action.plan.id,
        p_expected_revision: action.plan.revision,
        p_action: action.change,
      });
    case "reorder":
      return db.rpc("time_reorder_plans", {
        ...scope,
        p_member_id: action.memberId,
        p_plan_date: action.date,
        p_items: action.plans.map(({ id, revision }) => ({ id, revision })),
      });
    case "preferences":
      return db.rpc("time_save_planner_preferences", { ...scope, p_patch: action.patch });
  }
}

export function useTimePlanMutation(workspaceId: string) {
  const userId = useTimeUserId();
  const cache = useQueryClient();
  return useMutation({
    mutationKey: [plansKey, userId, workspaceId],
    networkMode: "always",
    retry: false,
    gcTime: 0,
    mutationFn: async (action: TimePlanAction) => {
      const db = createClient();
      const auth = await authorization(db, userId);
      const { data, error } = await write(db, workspaceId, action).setHeader("Authorization", auth);
      if (error) throw new TimePlanError(error.code);
      return data;
    },
    onSettled: async (_data, error, action) => {
      const features = [plansKey];
      if (!error && action.type === "create" && "new_task" in action.fields) {
        features.push(tasksKey, catalogKey, goalsKey);
      }
      if (
        !error ||
        (error instanceof TimePlanError && ["PT409", "42501"].includes(error.code ?? ""))
      ) {
        await cache.invalidateQueries(timeWorkspaceQueries(userId, workspaceId, ...features));
      }
    },
  });
}
