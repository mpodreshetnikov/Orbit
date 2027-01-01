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
  trashKey,
} from "@/hooks/time-query-keys";

const pageSize = 500;
type Client = ReturnType<typeof createClient>;
type Scope = { id: string; revision: number };
type Kind = "project" | "direction" | "goal";
type Patch = Record<string, string | number | boolean | null>;

export type TimeCatalogAction =
  | { type: "createProject"; name: string; teamId?: string }
  | { type: "createDirection"; projectId: string; name: string; parentId?: string }
  | { type: "createGoal"; projectId: string; title: string; weekStart: string }
  | ({ type: "edit"; kind: Kind; patch: Patch } & Scope)
  | ({ type: "moveDirection"; projectId: string; parentId?: string; beforeId?: string } & Scope)
  | ({ type: "reorder"; kind: "project" | "goal"; beforeId?: string } & Scope)
  | ({ type: "trash"; kind: Kind; keepTasks?: boolean } & Scope)
  | ({ type: "restore" | "purge" | "undoTrash"; kind: Kind } & Scope);

export class TimeCatalogError extends Error {
  constructor(public readonly code?: string) {
    super("Time catalog request failed");
  }
}

async function readPages<T>(
  page: (
    start: number,
    end: number,
  ) => PromiseLike<{ data: T[] | null; error: { code?: string } | null }>,
  signal: AbortSignal,
) {
  const all: T[] = [];
  for (let offset = 0; ; offset += pageSize) {
    signal.throwIfAborted();
    const { data, error } = await page(offset, offset + pageSize - 1);
    if (error || !data) throw new TimeCatalogError(error?.code);
    all.push(...data);
    if (data.length < pageSize) return all;
  }
}

async function fetchCatalog(workspaceId: string, userId: string, signal: AbortSignal) {
  const db = createClient();
  const auth = await authorization(db, userId);
  const [projects, directions, goals, teams] = await Promise.all([
    readPages(
      (start, end) =>
        db
          .from("time_projects")
          .select("id,name,number,status,color_index,icon,sort_order,deleted_at,revision")
          .eq("workspace_id", workspaceId)
          .order("sort_order")
          .order("id")
          .range(start, end)
          .abortSignal(signal)
          .setHeader("Authorization", auth),
      signal,
    ),
    readPages(
      (start, end) =>
        db
          .from("time_directions")
          .select(
            "id,project_id,parent_id,name,closed_at,color_index,sort_order,deleted_at,revision",
          )
          .eq("workspace_id", workspaceId)
          .order("sort_order")
          .order("id")
          .range(start, end)
          .abortSignal(signal)
          .setHeader("Authorization", auth),
      signal,
    ),
    readPages(
      (start, end) =>
        db
          .from("time_weekly_goals")
          .select(
            "id,project_id,title,week_start,completed_at,period_closed_at,sort_order,deleted_at,revision",
          )
          .eq("workspace_id", workspaceId)
          .order("sort_order")
          .order("id")
          .range(start, end)
          .abortSignal(signal)
          .setHeader("Authorization", auth),
      signal,
    ),
    readPages(
      (start, end) =>
        db
          .from("time_project_teams")
          .select("project_id,team_id")
          .eq("workspace_id", workspaceId)
          .order("project_id")
          .order("team_id")
          .range(start, end)
          .abortSignal(signal)
          .setHeader("Authorization", auth),
      signal,
    ),
  ]);
  signal.throwIfAborted();
  return { projects, directions, goals, teams };
}

export type TimeCatalogData = Awaited<ReturnType<typeof fetchCatalog>>;
export type CatalogProject = TimeCatalogData["projects"][number];
export type CatalogDirection = TimeCatalogData["directions"][number];
export type CatalogGoal = TimeCatalogData["goals"][number];

export function useTimeCatalog(workspaceId: string) {
  const userId = useTimeUserId();
  return useQuery({
    queryKey: [catalogKey, userId, workspaceId],
    queryFn: ({ signal }) => fetchCatalog(workspaceId, userId!, signal),
    enabled: Boolean(userId),
    gcTime: 0,
    retry: false,
  });
}

function write(db: Client, workspaceId: string, action: TimeCatalogAction) {
  const args = { p_workspace_id: workspaceId };
  switch (action.type) {
    case "createProject":
      return db.rpc("time_create_project", {
        ...args,
        p_name: action.name,
        p_team_id: action.teamId,
      });
    case "createDirection":
      return db.rpc("time_create_direction", {
        ...args,
        p_project_id: action.projectId,
        p_name: action.name,
        p_parent_id: action.parentId,
      });
    case "createGoal":
      return db.rpc("time_create_weekly_goal", {
        ...args,
        p_project_id: action.projectId,
        p_title: action.title,
        p_week_start: action.weekStart,
      });
    case "edit": {
      const patch = { ...args, p_expected_revision: action.revision, p_patch: action.patch };
      if (action.kind === "project")
        return db.rpc("time_update_project", { ...patch, p_project_id: action.id });
      if (action.kind === "direction")
        return db.rpc("time_update_direction", { ...patch, p_direction_id: action.id });
      return db.rpc("time_update_weekly_goal", { ...patch, p_goal_id: action.id });
    }
    case "moveDirection":
      return db.rpc("time_move_direction", {
        ...args,
        p_direction_id: action.id,
        p_expected_revision: action.revision,
        p_project_id: action.projectId,
        p_parent_id: action.parentId,
        p_before_id: action.beforeId,
      });
    case "reorder": {
      const move = { ...args, p_expected_revision: action.revision, p_before_id: action.beforeId };
      if (action.kind === "project")
        return db.rpc("time_reorder_project", { ...move, p_project_id: action.id });
      return db.rpc("time_reorder_weekly_goal", { ...move, p_goal_id: action.id });
    }
    case "trash":
    case "restore":
    case "purge":
    case "undoTrash": {
      const target = {
        ...args,
        p_id: action.id,
        p_kind: action.kind,
        p_expected_revision: action.revision,
      };
      if (action.type === "trash")
        return action.keepTasks === undefined
          ? db.rpc("time_trash_catalog_item", target)
          : db.rpc("time_trash_catalog_with_options", {
              ...target,
              p_keep_tasks: action.keepTasks,
            });
      if (action.type === "undoTrash")
        return db.rpc("time_restore_trash_item", { ...target, p_mode: "undo" });
      if (action.type === "restore") return db.rpc("time_restore_catalog_item", target);
      return db.rpc("time_purge_catalog_item", target);
    }
  }
}

export function useTimeCatalogMutation(workspaceId: string) {
  const userId = useTimeUserId();
  const cache = useQueryClient();
  const key = [catalogKey, userId, workspaceId];
  return useMutation({
    mutationKey: key,
    networkMode: "always",
    retry: false,
    gcTime: 0,
    mutationFn: async (action: TimeCatalogAction) => {
      const db = createClient();
      const auth = await authorization(db, userId);
      const { data, error } = await write(db, workspaceId, action).setHeader("Authorization", auth);
      if (error) throw new TimeCatalogError(error.code);
      return action.type === "createProject" && typeof data === "string" ? data : undefined;
    },
    onSettled: async (_data, error) => {
      if (!error) {
        await cache.invalidateQueries(
          timeWorkspaceQueries(
            userId,
            workspaceId,
            catalogKey,
            tasksKey,
            trashKey,
            goalsKey,
            plansKey,
          ),
        );
      } else if (error instanceof TimeCatalogError && error.code === "PT409") {
        await cache.invalidateQueries(timeWorkspaceQueries(userId, workspaceId, catalogKey));
      }
    },
  });
}
