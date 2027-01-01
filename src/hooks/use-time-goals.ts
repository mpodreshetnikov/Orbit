"use client";

import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import { createClient } from "@/lib/supabase";
import type { Database } from "@/types/database";
import { catalogKey, goalsKey, timeWorkspaceQueries } from "./time-query-keys";
import { trashKey } from "./use-time-trash";
import { authorization, useTimeUserId } from "./use-time-workspace";

type GoalRow = Database["public"]["Tables"]["time_weekly_goals"]["Row"];
type GoalFields = Pick<
  GoalRow,
  | "id"
  | "project_id"
  | "title"
  | "week_start"
  | "success_criterion"
  | "outcome_note"
  | "period_closed_at"
  | "completed_at"
  | "continued_from_goal_id"
  | "revision"
  | "sort_order"
>;
export type GoalStatus = "in_progress" | "missed" | "achieved" | "achieved_late";
type BindingMode = "include" | "exclude";
export type TimeGoalPeriod = GoalFields & {
  status: GoalStatus;
  taskIds: string[];
  completedTaskIds: string[];
  workSeconds: number;
  taskBindings: { task_id: string; mode: BindingMode }[];
  directionBindings: { direction_id: string; mode: BindingMode }[];
};
type GoalScope = { weekStart?: string; goalId?: string; taskId?: string };
type GoalEdit = {
  goalId: string;
  revision: number;
  patch: {
    title?: string;
    success_criterion?: string | null;
    outcome_note?: string | null;
  };
};
export type GoalAction = {
  goalId: string;
  revision: number;
  action: "include" | "exclude" | "clear" | "achieve" | "achieve_and_close" | "close" | "carry";
  taskIds?: string[];
  directionIds?: string[];
  note?: string;
  continuationId?: string | null;
  continuationRevision?: number | null;
};
export type GoalCarryPreview = {
  revision: number;
  next_week_start: string;
  continuation_goal_id: string | null;
  continuation_revision: number | null;
  kind: "create" | "link" | "existing";
};
export class TimeGoalError extends Error {
  constructor(public readonly code?: string) {
    super("Time goal request failed");
  }
}

async function readPages<T>(
  read: (
    start: number,
    end: number,
  ) => PromiseLike<{ data: T[] | null; error: { code?: string } | null }>,
  signal: AbortSignal,
) {
  const pageSize = 500;
  const rows: T[] = [];
  for (let start = 0; ; start += pageSize) {
    signal.throwIfAborted();
    const { data, error } = await read(start, start + pageSize - 1);
    if (error || !data) throw new TimeGoalError(error?.code);
    rows.push(...data);
    if (data.length < pageSize) return rows;
  }
}

async function fetchGoalPeriods(
  workspaceId: string,
  userId: string,
  scope: GoalScope,
  signal: AbortSignal,
): Promise<TimeGoalPeriod[]> {
  const db = createClient();
  const auth = await authorization(db, userId);
  const progress = await readPages(
    (start, end) =>
      db
        .rpc("time_read_goal_periods", {
          p_workspace_id: workspaceId,
          p_week_start: scope.weekStart,
          p_goal_id: scope.goalId,
          p_task_id: scope.taskId,
        })
        .range(start, end)
        .abortSignal(signal)
        .setHeader("Authorization", auth),
    signal,
  );
  if (!progress.length) return [];

  function readGoals(ids?: string[]) {
    return readPages((start, end) => {
      let query = db
        .from("time_weekly_goals")
        .select(
          "id,project_id,title,week_start,success_criterion,outcome_note,period_closed_at,completed_at,continued_from_goal_id,revision,sort_order,time_goal_tasks(task_id,mode),time_goal_directions(direction_id,mode)",
        )
        .eq("workspace_id", workspaceId)
        .is("deleted_at", null);
      if (scope.weekStart) query = query.eq("week_start", scope.weekStart);
      if (scope.goalId) query = query.eq("id", scope.goalId);
      if (ids) query = query.in("id", ids);
      return query
        .order("id")
        .range(start, end)
        .abortSignal(signal)
        .setHeader("Authorization", auth);
    }, signal);
  }

  const details = new Map<string, Awaited<ReturnType<typeof readGoals>>[number]>();
  async function collectGoals(ids?: string[]) {
    for (const goal of await readGoals(ids)) details.set(goal.id, goal);
  }
  if (scope.taskId) {
    for (let offset = 0; offset < progress.length; offset += 100) {
      await collectGoals(progress.slice(offset, offset + 100).map((goal) => goal.goal_id));
    }
  } else {
    await collectGoals();
  }
  signal.throwIfAborted();
  return progress.flatMap((row) => {
    const goal = details.get(row.goal_id);
    if (!goal) return [];
    const { time_goal_tasks, time_goal_directions, ...fields } = goal;
    return [
      {
        ...fields,
        status: row.status as GoalStatus,
        taskIds: row.task_ids,
        completedTaskIds: row.completed_task_ids,
        workSeconds: row.work_seconds,
        taskBindings: time_goal_tasks.map(({ task_id, mode }) => ({
          task_id,
          mode: mode as BindingMode,
        })),
        directionBindings: time_goal_directions.map(({ direction_id, mode }) => ({
          direction_id,
          mode: mode as BindingMode,
        })),
      },
    ];
  });
}

export function useTimeGoalPeriods(workspaceId: string | null | undefined, scope: GoalScope = {}) {
  const userId = useTimeUserId();
  return useQuery({
    queryKey: [goalsKey, userId, workspaceId, scope],
    queryFn: ({ signal }) => fetchGoalPeriods(workspaceId!, userId!, scope, signal),
    enabled: Boolean(userId && workspaceId),
    gcTime: 0,
    retry: false,
  });
}

export function useTimeGoalActions(workspaceId: string) {
  const userId = useTimeUserId();
  const cache = useQueryClient();
  const mutationOptions = {
    mutationKey: [goalsKey, userId, workspaceId],
    networkMode: "always" as const,
    retry: false,
    gcTime: 0,
    onSettled: async (_data: unknown, error: Error | null) => {
      if (!error || (error instanceof TimeGoalError && error.code === "PT409")) {
        await cache.invalidateQueries(
          timeWorkspaceQueries(userId, workspaceId, goalsKey, catalogKey, trashKey),
        );
      }
    },
  };
  const createGoal = useMutation({
    ...mutationOptions,
    mutationFn: async ({
      projectId,
      title,
      weekStart,
    }: {
      projectId: string;
      title: string;
      weekStart: string;
    }) => {
      const db = createClient();
      const auth = await authorization(db, userId);
      const { data, error } = await db
        .rpc("time_create_weekly_goal", {
          p_workspace_id: workspaceId,
          p_project_id: projectId,
          p_title: title,
          p_week_start: weekStart,
        })
        .setHeader("Authorization", auth);
      if (error || !data) throw new TimeGoalError(error?.code);
      return data;
    },
  });
  const updateGoal = useMutation({
    ...mutationOptions,
    mutationFn: async ({ goalId, revision, patch }: GoalEdit) => {
      const db = createClient();
      const auth = await authorization(db, userId);
      const { error } = await db
        .rpc("time_update_weekly_goal", {
          p_workspace_id: workspaceId,
          p_goal_id: goalId,
          p_expected_revision: revision,
          p_patch: patch,
        })
        .setHeader("Authorization", auth);
      if (error) throw new TimeGoalError(error.code);
    },
  });
  const applyGoalAction = useMutation({
    ...mutationOptions,
    mutationFn: async (action: GoalAction) => {
      const db = createClient();
      const auth = await authorization(db, userId);
      const { data, error } = await db
        .rpc("time_apply_goal_action", {
          p_workspace_id: workspaceId,
          p_goal_id: action.goalId,
          p_expected_revision: action.revision,
          p_action: action.action,
          p_task_ids: action.taskIds,
          p_direction_ids: action.directionIds,
          p_note: action.note,
          p_expected_continuation_id: action.continuationId ?? undefined,
          p_expected_continuation_revision: action.continuationRevision ?? undefined,
        })
        .setHeader("Authorization", auth)
        .single();
      if (error || !data) throw new TimeGoalError(error?.code);
      return {
        revision: data.revision,
        continuation_goal_id: data.continuation_goal_id as string | null,
      };
    },
  });
  const previewCarry = useMutation({
    mutationFn: async (goalId: string): Promise<GoalCarryPreview> => {
      const db = createClient();
      const auth = await authorization(db, userId);
      const { data, error } = await db
        .rpc("time_preview_goal_carry", {
          p_workspace_id: workspaceId,
          p_goal_id: goalId,
        })
        .setHeader("Authorization", auth)
        .single();
      if (error || !data) throw new TimeGoalError(error?.code);
      return { ...data, kind: data.kind as GoalCarryPreview["kind"] };
    },
    retry: false,
    gcTime: 0,
  });
  return { createGoal, updateGoal, applyGoalAction, previewCarry };
}
