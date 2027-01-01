"use client";

import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import type { QueryData } from "@supabase/supabase-js";
import { createClient } from "@/lib/supabase";
import type { Json } from "@/types/database";
import { catalogKey, goalsKey, plansKey, tasksKey, timeWorkspaceQueries } from "./time-query-keys";
import { TimeTrackingError, trackingKey } from "./use-time-tracking";
import { timeReportsKey } from "./use-time-reports";
import { authorization, useTimeUserId } from "./use-time-workspace";

const workFields =
  "id,session_id,member_id,start_at,end_at,tz,revision,is_edited,needs_review,is_time_approximate,parallel_group_id,hidden_by_session,deleted_at,source,team_id_snapshot,project_id_snapshot,project_name_snapshot,direction_id_snapshot,direction_name_snapshot,task_title_snapshot,task_identifier_snapshot,session:time_work_sessions!inner(id,member_id,task_id,plan_id,title,note,source,parallel_group_id,is_unplanned,started_at,finished_at,deleted_at,revision)";
type WorkScope = {
  from?: string;
  to?: string;
  memberId?: string;
  taskId?: string;
  planId?: string;
  trash?: boolean;
  intervalId?: string;
};

async function fetchWorkEntries(
  workspaceId: string,
  userId: string,
  scope: WorkScope,
  signal: AbortSignal,
) {
  const db = createClient();
  const auth = await authorization(db, userId);
  const selectEntries = () => db.from("time_work_intervals").select(workFields);
  const rows: QueryData<ReturnType<typeof selectEntries>> = [];
  const pageSize = 500;
  for (let offset = 0; ; offset += pageSize) {
    signal.throwIfAborted();
    let request = selectEntries().eq("workspace_id", workspaceId);
    if (scope.trash) request = request.or("deleted_at.not.is.null,hidden_by_session.is.true");
    else
      request = request
        .is("deleted_at", null)
        .eq("hidden_by_session", false)
        .is("session.deleted_at", null);
    if (scope.from) request = request.or(`end_at.is.null,end_at.gt.${scope.from}`);
    if (scope.to) request = request.lt("start_at", scope.to);
    if (scope.memberId) request = request.eq("member_id", scope.memberId);
    if (scope.taskId) request = request.eq("session.task_id", scope.taskId);
    if (scope.planId) request = request.eq("session.plan_id", scope.planId);
    if (scope.intervalId) request = request.eq("id", scope.intervalId);
    const { data, error } = await request
      .order("start_at", { ascending: false })
      .order("id")
      .range(offset, offset + pageSize - 1)
      .abortSignal(signal)
      .setHeader("Authorization", auth);
    if (error || !data) throw new TimeTrackingError(error?.code, error?.details, error?.message);
    rows.push(...data);
    if (data.length < pageSize) return rows;
  }
}

export type TrackingEntry = Awaited<ReturnType<typeof fetchWorkEntries>>[number];

export function useTimeWorkEntries(
  workspaceId: string | null | undefined,
  scope: WorkScope,
  refetchInterval?: number,
) {
  const userId = useTimeUserId();
  return useQuery({
    queryKey: [trackingKey, userId, workspaceId, "entries", scope],
    queryFn: ({ signal }) => fetchWorkEntries(workspaceId!, userId!, scope, signal),
    enabled: Boolean(userId && workspaceId),
    refetchInterval,
    gcTime: 0,
    retry: false,
  });
}

export type NewWorkEntry = {
  start_at: string;
  end_at: string;
  task_id?: string;
  plan_id?: string;
  title?: string;
  note?: string;
  parallel_with_interval_id?: string;
  new_task?: { team_id: string; title: string; fields?: Record<string, Json> };
};
export type WorkEdit =
  | { type: "edit_interval"; start_at: string; end_at: string }
  | { type: "update_session"; task_id?: string | null; title?: string | null; note?: string | null }
  | {
      type:
        | "acknowledge_interval"
        | "trash_interval"
        | "restore_interval"
        | "trash_session"
        | "restore_session"
        | "purge_session";
    };

export function useTimeWorkMutation(workspaceId: string) {
  const userId = useTimeUserId();
  const cache = useQueryClient();
  return useMutation({
    mutationKey: [trackingKey, userId, workspaceId, "entries"],
    networkMode: "always",
    retry: false,
    gcTime: 0,
    mutationFn: async (
      operation:
        | { requestId: string; fields: NewWorkEntry }
        | { id: string; revision: number; action: WorkEdit },
    ) => {
      const db = createClient();
      const auth = await authorization(db, userId);
      const result = await (
        "fields" in operation
          ? db.rpc("time_create_work_entry", {
              p_workspace_id: workspaceId,
              p_request_id: operation.requestId,
              p_fields: operation.fields,
            })
          : db.rpc("time_apply_work_action", {
              p_workspace_id: workspaceId,
              p_target_id: operation.id,
              p_expected_revision: operation.revision,
              p_action: operation.action,
            })
      ).setHeader("Authorization", auth);
      if (result.error) {
        throw new TimeTrackingError(result.error.code, result.error.details, result.error.message);
      }
      return result.data;
    },
    onSettled: async (_result, error) => {
      if (!error || (error instanceof TimeTrackingError && error.code === "PT409")) {
        await cache.invalidateQueries(
          timeWorkspaceQueries(
            userId,
            workspaceId,
            trackingKey,
            timeReportsKey,
            goalsKey,
            plansKey,
            tasksKey,
            catalogKey,
          ),
        );
      }
    },
  });
}
