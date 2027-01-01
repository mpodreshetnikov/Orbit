"use client";

import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import { createClient } from "@/lib/supabase";
import type { Database, Json } from "@/types/database";
import { authorization, useTimeUserId } from "./use-time-workspace";
import { catalogKey, goalsKey, plansKey, tasksKey, timeWorkspaceQueries } from "./time-query-keys";
import type { TimePlan } from "./use-time-plans";

export const recurrenceKey = "time-recurrences";
export type TimeRecurrenceSeries = Database["public"]["Tables"]["time_recurrence_series"]["Row"];
export type RecurrenceFields = Record<string, Json | undefined>;

export type RecurrenceAction =
  | { type: "create"; requestId: string; fields: RecurrenceFields }
  | {
      type: "apply";
      series: Pick<TimeRecurrenceSeries, "id" | "revision">;
      change:
        | {
            type: "end" | "split";
            occurrence_date: string;
            reset_exceptions?: boolean;
            fields?: RecurrenceFields;
          }
        | { type: "pause" | "resume" | "trash" | "restore" };
    };

export class TimeRecurrenceError extends Error {
  constructor(public readonly code?: string) {
    super("Time recurrence request failed");
  }
}

export function useTimeRecurrenceSeries(workspaceId: string, memberId: string, seriesId?: string) {
  const userId = useTimeUserId();
  return useQuery({
    queryKey: [recurrenceKey, userId, workspaceId, "series", memberId, seriesId],
    enabled: Boolean(userId && memberId),
    retry: false,
    gcTime: 0,
    queryFn: async ({ signal }) => {
      const db = createClient();
      const auth = await authorization(db, userId);
      const all: TimeRecurrenceSeries[] = [];
      const size = 500;
      for (let offset = 0; ; offset += size) {
        signal.throwIfAborted();
        let query = db
          .from("time_recurrence_series")
          .select("*")
          .eq("workspace_id", workspaceId)
          .eq("member_id", memberId);
        if (seriesId) query = query.eq("id", seriesId);
        const { data, error } = await query
          .order("title")
          .order("id")
          .range(offset, offset + size - 1)
          .abortSignal(signal)
          .setHeader("Authorization", auth);
        if (error || !data) throw new TimeRecurrenceError(error?.code);
        all.push(...data);
        if (data.length < size) return all;
      }
    },
  });
}

export function useTimeRecurrenceMutation(workspaceId: string) {
  const userId = useTimeUserId();
  const cache = useQueryClient();
  return useMutation({
    mutationKey: [recurrenceKey, userId, workspaceId],
    networkMode: "always",
    retry: false,
    gcTime: 0,
    mutationFn: async (action: RecurrenceAction) => {
      const db = createClient();
      const auth = await authorization(db, userId);
      const scope = { p_workspace_id: workspaceId };
      const request =
        action.type === "create"
          ? db.rpc("time_create_series", {
              ...scope,
              p_request_id: action.requestId,
              p_fields: action.fields,
            })
          : db.rpc("time_apply_series_action", {
              ...scope,
              p_series_id: action.series.id,
              p_expected_revision: action.series.revision,
              p_action: action.change,
            });
      const { data, error } = await request.setHeader("Authorization", auth);
      if (error || !data) throw new TimeRecurrenceError(error?.code);
      return data;
    },
    onSettled: async (_data, error) => {
      if (
        !error ||
        (error instanceof TimeRecurrenceError && ["PT409", "42501"].includes(error.code ?? ""))
      ) {
        await cache.invalidateQueries(
          timeWorkspaceQueries(
            userId,
            workspaceId,
            recurrenceKey,
            plansKey,
            tasksKey,
            catalogKey,
            goalsKey,
          ),
        );
      }
    },
  });
}

export type RecurrenceImpact = {
  revision: number;
  affected_count: number;
  preserved_exceptions: number;
};

export function useTimeRecurrencePreview(workspaceId: string) {
  const userId = useTimeUserId();
  return useMutation({
    networkMode: "always",
    retry: false,
    mutationFn: async ({
      seriesId,
      occurrenceDate,
      reset,
    }: {
      seriesId: string;
      occurrenceDate: string;
      reset: boolean;
    }): Promise<RecurrenceImpact> => {
      const db = createClient();
      const auth = await authorization(db, userId);
      const { data, error } = await db
        .rpc("time_preview_series_action", {
          p_workspace_id: workspaceId,
          p_series_id: seriesId,
          p_occurrence_date: occurrenceDate,
          p_reset_exceptions: reset,
        })
        .setHeader("Authorization", auth);
      if (
        error ||
        !data ||
        typeof data !== "object" ||
        Array.isArray(data) ||
        !("affected_count" in data)
      )
        throw new TimeRecurrenceError(error?.code);
      return data as RecurrenceImpact;
    },
  });
}

export function useTimeRecurrenceBackfill(workspaceId: string, through?: string) {
  const userId = useTimeUserId();
  const cache = useQueryClient();
  return useQuery({
    queryKey: [recurrenceKey, userId, workspaceId, "backfill", through],
    enabled: Boolean(userId && through),
    staleTime: Infinity,
    retry: false,
    queryFn: async ({ signal }) => {
      const db = createClient();
      const auth = await authorization(db, userId);
      const { data, error } = await db
        .rpc("time_backfill_series", { p_workspace_id: workspaceId, p_through: through! })
        .abortSignal(signal)
        .setHeader("Authorization", auth);
      if (error) throw new TimeRecurrenceError(error.code);
      await cache.invalidateQueries(timeWorkspaceQueries(userId, workspaceId, plansKey));
      return data;
    },
  });
}

export function useTimeRecurringPlanTask(workspaceId: string, plan?: TimePlan) {
  const userId = useTimeUserId();
  const cache = useQueryClient();
  const materialize = Boolean(
    plan?.series_id &&
    plan.kind === "task" &&
    !plan.task_id &&
    !plan.deleted_at &&
    !plan.completed_at &&
    !plan.canceled_at,
  );
  return useQuery({
    queryKey: [recurrenceKey, userId, workspaceId, "task", plan?.id, plan?.revision],
    enabled: Boolean(userId && materialize),
    retry: false,
    gcTime: 0,
    queryFn: async ({ signal }) => {
      const db = createClient();
      const auth = await authorization(db, userId);
      const { data, error } = await db
        .rpc("time_materialize_plan_task", {
          p_workspace_id: workspaceId,
          p_plan_id: plan!.id,
          p_expected_revision: plan!.revision,
        })
        .abortSignal(signal)
        .setHeader("Authorization", auth);
      if (error || !data) throw new TimeRecurrenceError(error?.code);
      await cache.invalidateQueries(
        timeWorkspaceQueries(userId, workspaceId, plansKey, tasksKey, catalogKey, goalsKey),
      );
      return data;
    },
  });
}

export function useTimeRecurrenceNearest(workspaceId: string, memberId: string, today: string) {
  const userId = useTimeUserId();
  return useQuery({
    queryKey: [plansKey, userId, workspaceId, "recurrence-nearest", memberId, today],
    enabled: Boolean(userId && memberId),
    gcTime: 0,
    retry: false,
    queryFn: async ({ signal }) => {
      const db = createClient();
      const auth = await authorization(db, userId);
      const nearest: Record<string, { date: string; occurrenceDate: string }> = {};
      const size = 500;
      for (let offset = 0; ; offset += size) {
        signal.throwIfAborted();
        const { data, error } = await db
          .from("time_plans")
          .select("series_id,plan_date,occurrence_date")
          .eq("workspace_id", workspaceId)
          .eq("member_id", memberId)
          .is("deleted_at", null)
          .is("completed_at", null)
          .is("canceled_at", null)
          .not("series_id", "is", null)
          .gte("plan_date", today)
          .order("plan_date")
          .order("id")
          .range(offset, offset + size - 1)
          .abortSignal(signal)
          .setHeader("Authorization", auth);
        if (error || !data) throw new TimeRecurrenceError(error?.code);
        for (const plan of data) {
          if (plan.series_id && plan.occurrence_date)
            nearest[plan.series_id] ??= {
              date: plan.plan_date,
              occurrenceDate: plan.occurrence_date,
            };
        }
        if (data.length < size) return nearest;
      }
    },
  });
}
