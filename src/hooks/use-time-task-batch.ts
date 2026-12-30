"use client";

import { useMutation, useQueryClient } from "@tanstack/react-query";
import {
  catalogKey,
  goalsKey,
  plansKey,
  tasksKey,
  timeWorkspaceQueries,
  trashKey,
} from "@/hooks/time-query-keys";
import { TimeTaskError } from "@/hooks/use-time-tasks";
import { authorization, useTimeUserId } from "@/hooks/use-time-workspace";
import { createClient } from "@/lib/supabase";
import type { Json } from "@/types/database";

export const taskBatchLimit = 100;
export type TaskBatchItem = { task_id: string; revision: number };
export type TaskOrderScope = {
  team_id: string;
  project_id: string | null;
  direction_id: string | null;
  parent_task_id: string | null;
};

export type TaskBatchAction =
  | { type: "complete" | "cancel"; mode?: "parent" | "all" }
  | { type: "reopen" }
  | { type: "state"; state_id: string; mode?: "parent" | "all" }
  | { type: "priority"; priority: number }
  | { type: "estimate"; estimate: number | null }
  | { type: "label"; label_id: string; assigned: boolean }
  | { type: "assignee"; assignee_member_id: string | null }
  | { type: "move"; team_id?: string; project_id?: string | null; direction_id?: string | null }
  | { type: "unplanned"; is_unplanned: boolean }
  | { type: "archive" | "unarchive" | "restore" }
  | { type: "trash"; keep_children?: boolean }
  | ({ type: "reorder" } & TaskOrderScope);

type TaskBatchEntry = {
  index: number;
  status: "applied" | "skipped" | "failed";
  code?: string;
  warning?: "placement_reset";
};
export type TaskBatchResult = { group_id: string | null; results: TaskBatchEntry[] };
type TaskBatchRequest = { items: TaskBatchItem[]; action: TaskBatchAction } | { undo: string };

function object(value: Json | undefined) {
  return typeof value === "object" && value !== null && !Array.isArray(value) ? value : null;
}

function readResult(value: Json, itemCount: number): TaskBatchResult {
  const result = object(value);
  if (
    !result ||
    (result.group_id !== null && typeof result.group_id !== "string") ||
    !Array.isArray(result.results) ||
    result.results.length !== itemCount
  ) {
    throw new TimeTaskError();
  }
  const seen = new Set<number>();
  const entries = result.results.map((value): TaskBatchEntry => {
    const row = object(value);
    if (
      !row ||
      typeof row.index !== "number" ||
      !Number.isInteger(row.index) ||
      row.index < 0 ||
      row.index >= itemCount ||
      seen.has(row.index) ||
      (row.status !== "applied" && row.status !== "skipped" && row.status !== "failed")
    ) {
      throw new TimeTaskError();
    }
    seen.add(row.index);
    const entry: TaskBatchEntry = { index: row.index, status: row.status };
    if (typeof row.code === "string") entry.code = row.code;
    if (row.warning === "placement_reset") entry.warning = row.warning;
    return entry;
  });
  return { group_id: result.group_id, results: entries };
}

export function useTimeTaskBatch(workspaceId: string) {
  const userId = useTimeUserId();
  const cache = useQueryClient();
  return useMutation({
    mutationKey: [tasksKey, userId, workspaceId, "batch"],
    networkMode: "always",
    retry: false,
    gcTime: 0,
    mutationFn: async (request: TaskBatchRequest) => {
      const db = createClient();
      const auth = await authorization(db, userId);
      if ("undo" in request) {
        const { error } = await db
          .rpc("time_undo_task_batch", { p_workspace_id: workspaceId, p_group_id: request.undo })
          .setHeader("Authorization", auth);
        if (error) throw new TimeTaskError(error.code);
        return;
      }
      const { data, error } = await db
        .rpc("time_batch_tasks", {
          p_workspace_id: workspaceId,
          p_items: request.items,
          p_action: request.action,
        })
        .setHeader("Authorization", auth);
      if (error) throw new TimeTaskError(error.code);
      return readResult(data, request.items.length);
    },
    onSettled: async () => {
      await cache.invalidateQueries(
        timeWorkspaceQueries(
          userId,
          workspaceId,
          tasksKey,
          catalogKey,
          goalsKey,
          plansKey,
          trashKey,
        ),
      );
    },
  });
}
