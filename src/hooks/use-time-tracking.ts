"use client";

import { useEffect, useRef } from "react";
import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import { createClient } from "@/lib/supabase";
import type { Json } from "@/types/database";
import { catalogKey, goalsKey, plansKey, tasksKey, timeWorkspaceQueries } from "./time-query-keys";
import { authorization, useTimeUserId } from "./use-time-workspace";
import { timeReportsKey } from "./use-time-reports";

export const trackingKey = "time-tracking";

export type TrackingSession = {
  id: string;
  member_id: string;
  task_id: string | null;
  plan_id: string | null;
  title: string | null;
  note: string | null;
  source: "timer" | "manual" | "from_plan";
  parallel_group_id: string | null;
  is_unplanned: boolean;
  started_at: string;
  finished_at: string | null;
  deleted_at: string | null;
  revision: number;
};

export type TrackingInterval = {
  id: string;
  session_id: string;
  member_id: string;
  start_at: string;
  end_at: string | null;
  tz: string;
  team_id_snapshot: string | null;
  project_id_snapshot: string | null;
  project_name_snapshot: string | null;
  direction_id_snapshot: string | null;
  direction_name_snapshot: string | null;
  task_title_snapshot: string | null;
  task_identifier_snapshot: string | null;
  needs_review: boolean;
  is_edited: boolean;
  is_time_approximate: boolean;
  deleted_at: string | null;
  revision: number;
};

type TimerRow = {
  member_id: string;
  primary_session_id: string | null;
  parallel_group_id: string;
  status: "running" | "paused";
  status_changed_at: string;
  revision: number;
};
export type TrackingTimerSnapshot = {
  state: TimerRow | null;
  sessions: TrackingSession[];
  intervals: TrackingInterval[];
  server_time: string;
  discarded?: { id: string; revision: number }[];
};
type TimerData = TrackingTimerSnapshot & { clockOffset: number };
export type TrackingTarget = { taskId?: string; planId?: string; title?: string };
type WorkChoice = {
  task_id?: string | null;
  plan_id?: string;
  title?: string;
  started_ago?: number;
  allow_closed_task?: boolean;
};

export type TrackingTimerAction =
  | ({ type: "start" | "switch" | "add_parallel"; session_id?: string } & WorkChoice)
  | { type: "pause" | "stop"; at?: string }
  | { type: "resume" }
  | { type: "continue" }
  | { type: "finish_participant"; session_id: string }
  | { type: "edit_start"; session_id: string; at: string };

export class TimeTrackingError extends Error {
  constructor(
    public readonly code?: string,
    public readonly details?: string,
    public readonly reason?: string,
  ) {
    super("Time tracking request failed");
  }
}

function timerData(data: Json, requestedAt: number, receivedAt: number): TimerData {
  const payload = data as unknown as TrackingTimerSnapshot;
  if (!payload || !Array.isArray(payload.sessions) || !Array.isArray(payload.intervals)) {
    throw new TimeTrackingError("invalid_response");
  }
  const serverTime = Date.parse(payload.server_time);
  return {
    ...payload,
    clockOffset: Number.isFinite(serverTime) ? serverTime - (requestedAt + receivedAt) / 2 : 0,
  };
}

function timerKey(userId: string | null | undefined, workspaceId: string) {
  return [trackingKey, userId, workspaceId, "timer"];
}

export function useTimeTimer(workspaceId: string, memberId: string) {
  const userId = useTimeUserId();
  const cache = useQueryClient();
  useEffect(() => {
    if (!userId || !memberId) return;
    const db = createClient();
    const channel = db
      .channel(`time-timer-${memberId}`)
      .on(
        "postgres_changes",
        {
          event: "*",
          schema: "public",
          table: "time_timer_state",
          filter: `member_id=eq.${memberId}`,
        },
        () => void cache.invalidateQueries({ queryKey: timerKey(userId, workspaceId) }),
      )
      .subscribe();
    return () => {
      void db.removeChannel(channel);
    };
  }, [cache, memberId, userId, workspaceId]);
  return useQuery({
    queryKey: timerKey(userId, workspaceId),
    enabled: Boolean(userId && memberId),
    retry: false,
    refetchOnWindowFocus: "always",
    refetchInterval: 30_000,
    gcTime: 0,
    queryFn: async ({ signal }) => {
      const db = createClient();
      const auth = await authorization(db, userId);
      const requestedAt = Date.now();
      const { data, error } = await db
        .rpc("time_read_timer", { p_workspace_id: workspaceId })
        .abortSignal(signal)
        .setHeader("Authorization", auth);
      if (error || !data) throw new TimeTrackingError(error?.code, error?.details, error?.message);
      return timerData(data, requestedAt, Date.now());
    },
  });
}

function browserDevice() {
  const key = "orbit-time-device";
  try {
    const existing = window.localStorage.getItem(key);
    if (existing) return existing;
    const id = crypto.randomUUID();
    window.localStorage.setItem(key, id);
    return id;
  } catch {
    return undefined;
  }
}

export function useTimeTimerCommand(workspaceId: string) {
  const userId = useTimeUserId();
  const cache = useQueryClient();
  const pendingRequest = useRef<{ signature: string; id: string } | undefined>(undefined);
  const queryKey = timerKey(userId, workspaceId);
  return useMutation({
    mutationKey: queryKey,
    networkMode: "always",
    retry: false,
    gcTime: 0,
    mutationFn: async ({ revision, action }: { revision: number; action: TrackingTimerAction }) => {
      const db = createClient();
      const auth = await authorization(db, userId);
      const signature = JSON.stringify([userId, revision, action]);
      const requestId =
        pendingRequest.current?.signature === signature
          ? pendingRequest.current.id
          : crypto.randomUUID();
      pendingRequest.current = { signature, id: requestId };
      const requestedAt = Date.now();
      const { data, error } = await db
        .rpc("time_apply_timer_command", {
          p_workspace_id: workspaceId,
          p_request_id: requestId,
          p_expected_revision: revision,
          p_action: { ...action, device_id: browserDevice() },
        })
        .setHeader("Authorization", auth);
      if (error || !data) throw new TimeTrackingError(error?.code, error?.details, error?.message);
      pendingRequest.current = undefined;
      return timerData(data, requestedAt, Date.now());
    },
    onMutate: () => cache.cancelQueries({ queryKey }),
    onSuccess: (snapshot) => cache.setQueryData(queryKey, snapshot),
    onSettled: async () => {
      await cache.invalidateQueries(
        timeWorkspaceQueries(
          userId,
          workspaceId,
          trackingKey,
          timeReportsKey,
          tasksKey,
          plansKey,
          catalogKey,
          goalsKey,
        ),
      );
    },
  });
}
