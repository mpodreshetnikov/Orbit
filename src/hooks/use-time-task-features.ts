"use client";

import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import { createClient } from "@/lib/supabase";
import { authorization, useTimeUserId } from "@/hooks/use-time-workspace";
import {
  catalogKey,
  goalsKey,
  plansKey,
  tasksKey,
  timeWorkspaceQueries,
  trackingKey,
} from "@/hooks/time-query-keys";
import { TimeTaskError } from "@/hooks/use-time-tasks";

export type TaskRelationType = "blocks" | "related" | "duplicate";
type TaskVersion = { taskId: string; revision: number };
export type TaskFeatureAction =
  | {
      type: "createLabel";
      name: string;
      color: string;
      teamId?: string;
      parentId?: string;
      group: boolean;
    }
  | { type: "archiveLabel"; labelId: string; revision: number; archived: boolean }
  | ({ type: "setLabel"; labelId: string; assigned: boolean } & TaskVersion)
  | ({ type: "addRelation"; relatedId: string; relation: TaskRelationType } & TaskVersion)
  | ({ type: "removeRelation"; relationId: string } & TaskVersion)
  | ({ type: "complete"; stateId: string; mode?: "parent" | "all" } & TaskVersion)
  | { type: "undoCompletion"; completionId: string };

const pageSize = 500;
async function readPages<T>(
  page: (
    start: number,
    end: number,
  ) => PromiseLike<{ data: T[] | null; error: { code?: string } | null }>,
  signal: AbortSignal,
) {
  const rows: T[] = [];
  for (let offset = 0; ; offset += pageSize) {
    signal.throwIfAborted();
    const { data, error } = await page(offset, offset + pageSize - 1);
    if (error || !data) throw new TimeTaskError(error?.code);
    rows.push(...data);
    if (data.length < pageSize) return rows;
  }
}

async function fetchFeatures(workspaceId: string, userId: string, signal: AbortSignal) {
  const db = createClient();
  const auth = await authorization(db, userId);
  const [labels, assignments, relations] = await Promise.all([
    readPages(
      (start, end) =>
        db
          .from("time_labels")
          .select("id,team_id,parent_label_id,name,color,is_group,archived_at,revision")
          .eq("workspace_id", workspaceId)
          .order("id")
          .range(start, end)
          .abortSignal(signal)
          .setHeader("Authorization", auth),
      signal,
    ),
    readPages(
      (start, end) =>
        db
          .from("time_task_labels")
          .select("task_id,label_id")
          .eq("workspace_id", workspaceId)
          .order("task_id")
          .order("label_id")
          .range(start, end)
          .abortSignal(signal)
          .setHeader("Authorization", auth),
      signal,
    ),
    readPages(
      (start, end) =>
        db
          .from("time_task_relations")
          .select("id,task_id,related_task_id,type")
          .eq("workspace_id", workspaceId)
          .order("id")
          .range(start, end)
          .abortSignal(signal)
          .setHeader("Authorization", auth),
      signal,
    ),
  ]);
  signal.throwIfAborted();
  return { labels, assignments, relations };
}

export type TaskFeatureData = Awaited<ReturnType<typeof fetchFeatures>>;
export type TaskLabel = TaskFeatureData["labels"][number];
export type TaskRelation = TaskFeatureData["relations"][number];

export function useTimeTaskFeatures(workspaceId: string) {
  const userId = useTimeUserId();
  return useQuery({
    queryKey: [tasksKey, userId, workspaceId, "features"],
    enabled: Boolean(userId),
    queryFn: ({ signal }) => fetchFeatures(workspaceId, userId!, signal),
    gcTime: 0,
    retry: false,
  });
}

function write(
  db: ReturnType<typeof createClient>,
  workspaceId: string,
  action: TaskFeatureAction,
) {
  const args = { p_workspace_id: workspaceId };
  switch (action.type) {
    case "createLabel":
      return db.rpc("time_create_label", {
        ...args,
        p_name: action.name,
        p_color: action.color,
        p_team_id: action.teamId,
        p_parent_label_id: action.parentId,
        p_is_group: action.group,
      });
    case "archiveLabel":
      return db.rpc("time_update_label", {
        ...args,
        p_label_id: action.labelId,
        p_expected_revision: action.revision,
        p_patch: { archived: action.archived },
      });
    case "undoCompletion":
      return db.rpc("time_undo_task_completion", { ...args, p_completion_id: action.completionId });
    default: {
      const task = { ...args, p_task_id: action.taskId, p_expected_revision: action.revision };
      switch (action.type) {
        case "setLabel":
          return db.rpc("time_set_task_label", {
            ...task,
            p_label_id: action.labelId,
            p_assigned: action.assigned,
          });
        case "addRelation":
          return db.rpc("time_add_task_relation", {
            ...task,
            p_related_task_id: action.relatedId,
            p_type: action.relation,
          });
        case "removeRelation":
          return db.rpc("time_remove_task_relation", { ...task, p_relation_id: action.relationId });
        case "complete":
          return db.rpc("time_complete_task", {
            ...task,
            p_mode: action.mode,
            p_state_id: action.stateId,
          });
      }
    }
  }
}

export function useTimeTaskFeatureMutation(workspaceId: string) {
  const userId = useTimeUserId();
  const cache = useQueryClient();
  return useMutation({
    mutationKey: [tasksKey, userId, workspaceId, "features"],
    networkMode: "always",
    retry: false,
    gcTime: 0,
    mutationFn: async (action: TaskFeatureAction) => {
      const db = createClient();
      const auth = await authorization(db, userId);
      const { data, error } = await write(db, workspaceId, action).setHeader("Authorization", auth);
      if (error) throw new TimeTaskError(error.code);
      return typeof data === "string" ? data : null;
    },
    onSettled: async (_data, error, action) => {
      if (!error) {
        const keys = [tasksKey, catalogKey, goalsKey, plansKey];
        if (action.type === "complete" || action.type === "undoCompletion") keys.push(trackingKey);
        await cache.invalidateQueries(timeWorkspaceQueries(userId, workspaceId, ...keys));
      } else if (
        error instanceof TimeTaskError &&
        ["PT409", "42501", "PT422"].includes(error.code ?? "")
      ) {
        await cache.invalidateQueries(timeWorkspaceQueries(userId, workspaceId, tasksKey));
      }
    },
  });
}

export type TaskFeatures = {
  query: ReturnType<typeof useTimeTaskFeatures>;
  mutation: ReturnType<typeof useTimeTaskFeatureMutation>;
};
