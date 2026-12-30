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
import type { Database } from "@/types/database";

export { trashKey } from "./time-query-keys";
const pageSize = 500;

type ListedRow = Database["public"]["Functions"]["time_list_trash"]["Returns"][number];
export type TrashKind = "project" | "direction" | "task" | "goal";
export type TrashRow = Pick<
  ListedRow,
  | "id"
  | "revision"
  | "team_id"
  | "title"
  | "identifier"
  | "deleted_at"
  | "bundle_id"
  | "can_restore"
  | "can_purge"
  | "purge_count"
  | "kept_count"
> & {
  kind: TrashKind;
  bundle_kind: TrashKind;
  project_title: string | null;
  direction_title: string | null;
  parent_title: string | null;
  actor_id: string | null;
  actor_name: string | null;
  actor_kind: string | null;
  confirmed_by_name: string | null;
  blocker_kind: string | null;
  blocker_title: string | null;
};
type Item = { kind: TrashKind; id: string; revision: number };
export type RestoreMode = "bundle" | "single" | "bindings" | "undo" | "kept_children";
export type TrashAction =
  | (Item & { type: "restore"; mode: RestoreMode })
  | (Item & { type: "purge"; count: number });
export type CatalogTrashPreview = {
  directions: number;
  goals: number;
  tasks: number;
  openTasks: number;
};

export class TimeTrashError extends Error {
  constructor(public readonly code?: string) {
    super("Time trash request failed");
  }
}

export function useTimeTrash(workspaceId: string) {
  const userId = useTimeUserId();
  return useQuery({
    queryKey: [trashKey, userId, workspaceId],
    queryFn: async ({ signal }) => {
      const db = createClient();
      const auth = await authorization(db, userId);
      const rows: TrashRow[] = [];
      for (let offset = 0; ; offset += pageSize) {
        signal.throwIfAborted();
        const { data, error } = await db
          .rpc("time_list_trash", { p_workspace_id: workspaceId })
          .order("deleted_at", { ascending: false })
          .order("kind")
          .order("id")
          .range(offset, offset + pageSize - 1)
          .abortSignal(signal)
          .setHeader("Authorization", auth);
        if (error || !data) throw new TimeTrashError(error?.code);
        rows.push(...(data as TrashRow[]));
        if (data.length < pageSize) return rows;
      }
    },
    enabled: Boolean(userId),
    gcTime: 0,
    retry: false,
  });
}

export function useCatalogTrashPreview(
  workspaceId: string,
  item?: Omit<Item, "kind"> & { kind: Exclude<TrashKind, "task"> },
) {
  const userId = useTimeUserId();
  return useQuery({
    queryKey: [trashKey, userId, workspaceId, "preview", item],
    enabled: Boolean(userId && item),
    gcTime: 0,
    retry: false,
    queryFn: async ({ signal }) => {
      const db = createClient();
      const auth = await authorization(db, userId);
      const { data, error } = await db
        .rpc("time_preview_catalog_trash", {
          p_workspace_id: workspaceId,
          p_kind: item!.kind,
          p_id: item!.id,
          p_expected_revision: item!.revision,
        })
        .abortSignal(signal)
        .setHeader("Authorization", auth);
      if (error || !data) throw new TimeTrashError(error?.code);
      return data as CatalogTrashPreview;
    },
  });
}

export function useTimeTrashMutation(workspaceId: string) {
  const userId = useTimeUserId();
  const cache = useQueryClient();
  return useMutation({
    mutationKey: [trashKey, userId, workspaceId],
    retry: false,
    networkMode: "always",
    gcTime: 0,
    mutationFn: async (action: TrashAction) => {
      const db = createClient();
      const auth = await authorization(db, userId);
      const target = {
        p_workspace_id: workspaceId,
        p_kind: action.kind,
        p_id: action.id,
        p_expected_revision: action.revision,
      };
      const request =
        action.type === "restore"
          ? db.rpc("time_restore_trash_item", { ...target, p_mode: action.mode })
          : db.rpc("time_purge_trash_item", { ...target, p_confirm_count: action.count });
      const { error } = await request.setHeader("Authorization", auth);
      if (error) throw new TimeTrashError(error.code);
    },
    onSettled: async (_result, error) => {
      if (!error || (error instanceof TimeTrashError && error.code === "PT409")) {
        await cache.invalidateQueries(
          timeWorkspaceQueries(
            userId,
            workspaceId,
            trashKey,
            catalogKey,
            tasksKey,
            goalsKey,
            plansKey,
          ),
        );
      }
    },
  });
}
