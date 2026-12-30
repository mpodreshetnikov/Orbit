"use client";

import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import { createClient } from "@/lib/supabase";
import { goalsKey, plansKey, tasksKey, timeWorkspaceQueries } from "@/hooks/time-query-keys";
import { authorization, useTimeUserId } from "@/hooks/use-time-workspace";
import type { Database } from "@/types/database";

const processKey = "time-process";
type Client = ReturnType<typeof createClient>;
export type TimeProcessScope = {
  workspaceId: string;
  teamId: string;
  memberId: string;
  workspaceRole: string;
  teamRole: string;
};
export type TimeTeamSettings = Pick<
  Database["public"]["Tables"]["time_teams"]["Row"],
  | "estimate_unit"
  | "subtask_max_depth"
  | "subtask_close_policy"
  | "auto_complete_parent"
  | "auto_start_on_timer"
  | "auto_archive_after_days"
  | "triage_enabled"
  | "revision"
>;

type RequestError = { code?: string; message?: string };

export class TimeProcessError extends Error {
  readonly code?: string;
  readonly constraint?: "estimates" | "depth";

  constructor(error?: RequestError | null) {
    super("Time process request failed");
    this.code = error?.code;
    if (error?.code === "23514") {
      switch (error.message) {
        case "Clear existing team estimates before changing the unit":
          this.constraint = "estimates";
          break;
        case "Reduce existing subtask nesting before lowering the team limit":
          this.constraint = "depth";
          break;
      }
    }
  }
}

async function read<T>(request: PromiseLike<{ data: T | null; error: RequestError | null }>) {
  const { data, error } = await request;
  if (error || data == null) throw new TimeProcessError(error);
  return data;
}

async function verifyMembership(
  db: Client,
  auth: string,
  { workspaceId, teamId, memberId }: TimeProcessScope,
  signal: AbortSignal,
) {
  signal.throwIfAborted();
  // The teams directory exposes public teams beyond the actor's memberships.
  const [actor, joined] = await Promise.all([
    read(
      db
        .rpc("time_current_member", { p_workspace_id: workspaceId })
        .abortSignal(signal)
        .setHeader("Authorization", auth),
    ),
    read(
      db
        .rpc("time_is_team_member", { p_team_id: teamId })
        .abortSignal(signal)
        .setHeader("Authorization", auth),
    ),
  ]);
  if (actor !== memberId || !joined) throw new TimeProcessError({ code: "42501" });
}

async function fetchStates(db: Client, auth: string, scope: TimeProcessScope, signal: AbortSignal) {
  const pageSize = 500;
  const states = [];
  for (let offset = 0; ; offset += pageSize) {
    signal.throwIfAborted();
    const rows = await read(
      db
        .from("time_workflow_states")
        .select("id,type,name,color,position,is_type_default,is_duplicate_state,revision")
        .eq("workspace_id", scope.workspaceId)
        .eq("team_id", scope.teamId)
        .order("position")
        .order("id")
        .range(offset, offset + pageSize - 1)
        .abortSignal(signal)
        .setHeader("Authorization", auth),
    );
    states.push(...rows);
    if (rows.length < pageSize) return states;
  }
}

async function fetchProcess(scope: TimeProcessScope, userId: string, signal: AbortSignal) {
  const db = createClient();
  const auth = await authorization(db, userId);
  await verifyMembership(db, auth, scope, signal);
  signal.throwIfAborted();
  const [settings, states] = await Promise.all([
    read<TimeTeamSettings>(
      db
        .from("time_teams")
        .select(
          "estimate_unit,subtask_max_depth,subtask_close_policy,auto_complete_parent,auto_start_on_timer,auto_archive_after_days,triage_enabled,revision",
        )
        .eq("workspace_id", scope.workspaceId)
        .eq("id", scope.teamId)
        .is("archived_at", null)
        .abortSignal(signal)
        .setHeader("Authorization", auth)
        .single(),
    ),
    fetchStates(db, auth, scope, signal),
  ]);
  signal.throwIfAborted();
  return { settings, states };
}

type TimeProcessData = Awaited<ReturnType<typeof fetchProcess>>;
export type TimeWorkflowState = TimeProcessData["states"][number];
type WorkflowDetails = Omit<TimeWorkflowState, "id" | "revision" | "is_duplicate_state">;
export type TimeProcessAction =
  | {
      type: "settings";
      revision: number;
      patch: Partial<Omit<TimeTeamSettings, "revision">>;
    }
  | {
      type: "workflow";
      state: WorkflowDetails;
      existing?: Pick<TimeWorkflowState, "id" | "revision">;
    };

export function useTimeProcess(scope: TimeProcessScope, editable: boolean) {
  const userId = useTimeUserId();
  const cache = useQueryClient();
  const { workspaceId, teamId, memberId, workspaceRole, teamRole } = scope;
  const key = [processKey, userId, workspaceId, teamId, memberId, workspaceRole, teamRole];
  const query = useQuery({
    queryKey: key,
    enabled: Boolean(userId),
    queryFn: ({ signal }) => fetchProcess(scope, userId!, signal),
    gcTime: 0,
    retry: false,
  });
  const mutation = useMutation({
    mutationKey: key,
    networkMode: "always",
    retry: false,
    gcTime: 0,
    mutationFn: async (action: TimeProcessAction) => {
      if (!editable) throw new TimeProcessError({ code: "42501" });
      const db = createClient();
      const auth = await authorization(db, userId);
      await verifyMembership(db, auth, scope, new AbortController().signal);
      const writeAuth = await authorization(db, userId);
      const args = { p_workspace_id: workspaceId, p_team_id: teamId };
      const request =
        action.type === "settings"
          ? db.rpc("time_update_team", {
              ...args,
              p_patch: { ...action.patch, expected_revision: action.revision },
            })
          : db.rpc("time_save_workflow_state", {
              ...args,
              p_state: { ...action.state, ...action.existing },
            });
      const { error } = await request.setHeader("Authorization", writeAuth);
      if (error) throw new TimeProcessError(error);
    },
    onSettled: async (_data, error) => {
      if (
        error &&
        !(error instanceof TimeProcessError && ["PT409", "42501"].includes(error.code ?? ""))
      ) {
        return;
      }
      await Promise.all([
        cache.invalidateQueries(
          timeWorkspaceQueries(userId, workspaceId, processKey, tasksKey, goalsKey, plansKey),
        ),
        cache.invalidateQueries({ queryKey: ["time-workspace", userId], exact: true }),
      ]);
    },
  });
  return { query, mutation };
}

export type TimeProcessMutation = ReturnType<typeof useTimeProcess>["mutation"];
