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

type TaskFields = {
  title?: string;
  team_id?: string;
  description?: string | null;
  state_id?: string;
  project_id?: string | null;
  direction_id?: string | null;
  parent_task_id?: string | null;
  assignee_member_id?: string | null;
  delegate_member_id?: string | null;
  due_date?: string | null;
  priority?: number;
  estimate?: number | null;
};

export type TimeTaskAction =
  | {
      type: "create";
      teamId: string;
      title: string;
      requestId: string;
      fields?: Omit<TaskFields, "title">;
      requireLinkedProjectTeam?: boolean;
    }
  | {
      type: "update";
      id: string;
      revision: number;
      patch: TaskFields;
      requireLinkedProjectTeam?: never;
    };

export class TimeTaskError extends Error {
  constructor(public readonly code?: string) {
    super("Time task request failed");
  }
}

const pageSize = 500;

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
    if (error || !data) throw new TimeTaskError(error?.code);
    all.push(...data);
    if (data.length < pageSize) return all;
  }
}

async function fetchTasks(workspaceId: string, userId: string, signal: AbortSignal) {
  const db = createClient();
  const auth = await authorization(db, userId);
  const [tasks, identifiers, states, teams] = await Promise.all([
    readPages(
      (start, end) =>
        db
          .from("time_tasks")
          .select(
            "id,team_id,number,title,state_id,project_id,direction_id,parent_task_id,assignee_member_id,creator_member_id,delegate_member_id,priority,estimate,due_date,revision,sort_order,archived_at,completed_at,canceled_at,created_at,updated_at",
          )
          .eq("workspace_id", workspaceId)
          .is("deleted_at", null)
          .order("id")
          .range(start, end)
          .abortSignal(signal)
          .setHeader("Authorization", auth),
      signal,
    ),
    readPages(
      (start, end) =>
        db
          .from("time_task_identifiers")
          .select("task_id,identifier,is_current")
          .eq("workspace_id", workspaceId)
          .order("identifier")
          .order("task_id")
          .range(start, end)
          .abortSignal(signal)
          .setHeader("Authorization", auth),
      signal,
    ),
    readPages(
      (start, end) =>
        db
          .from("time_workflow_states")
          .select("id,team_id,name,type,color,position,is_type_default,is_duplicate_state")
          .eq("workspace_id", workspaceId)
          .order("team_id")
          .order("position")
          .order("id")
          .range(start, end)
          .abortSignal(signal)
          .setHeader("Authorization", auth),
      signal,
    ),
    readPages(
      (start, end) =>
        db
          .from("time_teams")
          .select("id,estimate_unit,subtask_max_depth,subtask_close_policy,triage_enabled")
          .eq("workspace_id", workspaceId)
          .order("id")
          .range(start, end)
          .abortSignal(signal)
          .setHeader("Authorization", auth),
      signal,
    ),
  ]);
  signal.throwIfAborted();
  return { tasks, identifiers, states, teams };
}

export type TimeTasksData = Awaited<ReturnType<typeof fetchTasks>>;
export type TimeTask = TimeTasksData["tasks"][number];
type WorkflowState = TimeTasksData["states"][number];
export type TimeTaskState = Omit<WorkflowState, "is_duplicate_state"> &
  Partial<Pick<WorkflowState, "is_duplicate_state">>;

export function useTimeTasks(workspaceId: string) {
  const userId = useTimeUserId();
  return useQuery({
    queryKey: [tasksKey, userId, workspaceId, "list"],
    enabled: Boolean(userId),
    queryFn: ({ signal }) => fetchTasks(workspaceId, userId!, signal),
    gcTime: 0,
    retry: false,
  });
}

// Descriptions can be 64 KiB. Fetch only the open card's text and live revision.
async function fetchDetail(
  workspaceId: string,
  userId: string,
  taskId: string,
  signal: AbortSignal,
) {
  const db = createClient();
  const auth = await authorization(db, userId);
  signal.throwIfAborted();
  const { data, error } = await db
    .from("time_tasks")
    .select(
      "id,title,description,revision,state_id,priority,estimate,due_date,assignee_member_id,team_id,project_id,direction_id,parent_task_id,delegate_member_id",
    )
    .eq("workspace_id", workspaceId)
    .eq("id", taskId)
    .is("deleted_at", null)
    .abortSignal(signal)
    .setHeader("Authorization", auth)
    .maybeSingle();
  if (error) throw new TimeTaskError(error.code);
  signal.throwIfAborted();
  return data;
}

type TaskDetailRow = NonNullable<Awaited<ReturnType<typeof fetchDetail>>>;
type DetailPlacement =
  | "team_id"
  | "project_id"
  | "direction_id"
  | "parent_task_id"
  | "delegate_member_id";
export type TimeTaskDetail = Omit<TaskDetailRow, DetailPlacement> &
  Partial<Pick<TaskDetailRow, DetailPlacement>>;

export function useTimeTaskDetail(workspaceId: string, taskId: string | undefined) {
  const userId = useTimeUserId();
  return useQuery({
    queryKey: [tasksKey, userId, workspaceId, "detail", taskId],
    enabled: Boolean(userId && taskId),
    queryFn: ({ signal }) => fetchDetail(workspaceId, userId!, taskId!, signal),
    gcTime: 0,
    retry: false,
  });
}

export function useTimeTaskReference(workspaceId: string, input: string) {
  const userId = useTimeUserId();
  const reference = input.trim().toUpperCase();
  const exact = /^(?:[A-Z]{2,5}-[1-9]\d*|[0-9A-F]{8}(?:-[0-9A-F]{4}){3}-[0-9A-F]{12})$/.test(
    reference,
  );
  return useQuery({
    queryKey: [tasksKey, userId, workspaceId, "reference", reference],
    enabled: Boolean(userId && exact),
    queryFn: async ({ signal }) => {
      const db = createClient();
      const auth = await authorization(db, userId);
      signal.throwIfAborted();
      const { data, error } = await db
        .rpc("time_find_task", { p_workspace_id: workspaceId, p_reference: reference })
        .abortSignal(signal)
        .setHeader("Authorization", auth);
      if (error) throw new TimeTaskError(error.code);
      signal.throwIfAborted();
      return data;
    },
    gcTime: 0,
    retry: false,
  });
}

export function useTimeTaskMutation(workspaceId: string) {
  const userId = useTimeUserId();
  const cache = useQueryClient();
  const key = [tasksKey, userId, workspaceId];
  return useMutation({
    mutationKey: key,
    networkMode: "always",
    retry: false,
    gcTime: 0,
    mutationFn: async (action: TimeTaskAction) => {
      const db = createClient();
      const auth = await authorization(db, userId);
      const args = { p_workspace_id: workspaceId };
      if (action.type === "create") {
        const { data, error } = await db
          .rpc("time_create_task", {
            ...args,
            p_team_id: action.teamId,
            p_title: action.title,
            p_request_id: action.requestId,
            p_fields: action.requireLinkedProjectTeam
              ? { ...action.fields, require_linked_project_team: true }
              : (action.fields ?? {}),
          })
          .setHeader("Authorization", auth);
        if (error) throw new TimeTaskError(error.code);
        return data;
      }
      const { error } = await db
        .rpc("time_update_task", {
          ...args,
          p_task_id: action.id,
          p_expected_revision: action.revision,
          p_patch: action.patch,
        })
        .setHeader("Authorization", auth);
      if (error) throw new TimeTaskError(error.code);
      return action.id;
    },
    onSettled: async (_data, error, action) => {
      if (!error) {
        const keys = [tasksKey, catalogKey, goalsKey, plansKey];
        if (action.type === "update" && action.patch.state_id) keys.push(trackingKey);
        await cache.invalidateQueries(timeWorkspaceQueries(userId, workspaceId, ...keys));
      } else if (error instanceof TimeTaskError && ["PT409", "42501"].includes(error.code ?? "")) {
        const features = [tasksKey];
        if (error.code === "PT409" && action.requireLinkedProjectTeam) {
          features.push(catalogKey);
        }
        await cache.invalidateQueries(timeWorkspaceQueries(userId, workspaceId, ...features));
      }
    },
  });
}
