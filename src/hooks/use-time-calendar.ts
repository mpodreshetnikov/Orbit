"use client";

import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import { createClient } from "@/lib/supabase";
import type { Json } from "@/types/database";
import { plansKey } from "./time-query-keys";
import { authorization, useTimeUserId } from "./use-time-workspace";

export type CalendarAccess = "read_only" | "read_write";
export type CalendarAccountStatus =
  | "active"
  | "delayed"
  | "error"
  | "needs_reauth"
  | "insufficient_scope"
  | "blocked_by_admin"
  | "suspended"
  | "paused";
export type CalendarShare = "private" | "busy" | "details";
export type CalendarAccountSettings = {
  export_default: "none" | "meetings" | "all_timed";
  export_title_mode: "generic" | "full";
  agent_read: "off" | "busy" | "details";
  backfill_days: number;
  export_horizon_days: number;
  import_declined: boolean;
};
export type CalendarAccount = {
  id: string;
  label: string;
  access_mode: CalendarAccess;
  status: CalendarAccountStatus;
  settings: CalendarAccountSettings;
  last_success_at: string | null;
};
export type GoogleCalendar = {
  id: string;
  account_id: string;
  summary: string;
  color_index: number;
  access_role: "owner" | "writer" | "reader" | "free_busy_reader";
  is_primary: boolean;
  is_reference: boolean;
  read_enabled: boolean;
  is_destination: boolean;
  team_id: string;
  share_mode: CalendarShare;
  remind_for_imported: boolean;
  visible_in_view: boolean;
  state: "active" | "unavailable" | "removed";
};
export type CalendarGroup = "title" | "time" | "notes" | "location";
export type CalendarAttention = {
  id: string;
  plan_id: string | null;
  calendar_id: string;
  state: "conflict" | "remote_deleted" | "error" | "held";
  error_code: string | null;
  conflict: {
    groups: CalendarGroup[];
    local?: Record<string, Json | undefined>;
    remote?: Record<string, Json | undefined>;
  } | null;
  title: string | null;
  held_count: number | null;
};

export function useTimeCalendarAvailability(enabled: boolean) {
  const userId = useTimeUserId();
  return useQuery({
    queryKey: ["time-calendar-availability", userId],
    enabled: Boolean(enabled && userId),
    retry: false,
    staleTime: 60_000,
    queryFn: async ({ signal }) => {
      const response = await fetch("/api/time/calendar/status", { signal, cache: "no-store" });
      if (!response.ok) throw new Error("Could not check Google Calendar availability");
      return (await response.json()).enabled === true;
    },
  });
}

function settingsKey(userId: string | null | undefined, workspaceId: string) {
  return [plansKey, userId, workspaceId, "google-calendar"];
}

export function useTimeCalendarRoster(workspaceId: string, enabled: boolean, poll = false) {
  const userId = useTimeUserId();
  return useQuery({
    queryKey: [...settingsKey(userId, workspaceId), "roster"],
    enabled: Boolean(enabled && userId),
    retry: false,
    refetchInterval: poll ? 10_000 : false,
    queryFn: async ({ signal }) => {
      const db = createClient();
      const auth = await authorization(db, userId);
      const args = { p_workspace_id: workspaceId };
      const [accounts, calendars] = await Promise.all([
        db
          .rpc("time_calendar_list_accounts", args)
          .abortSignal(signal)
          .setHeader("Authorization", auth),
        db
          .rpc("time_calendar_list_calendars", args)
          .abortSignal(signal)
          .setHeader("Authorization", auth),
      ]);
      if (accounts.error) throw new Error("Could not read Google Calendar accounts");
      const ownedAccounts = accounts.data as CalendarAccount[];
      if (ownedAccounts.length === 0) return { accounts: ownedAccounts, calendars: [] };
      if (calendars.error) throw new Error("Could not read Google calendars");
      return { accounts: ownedAccounts, calendars: calendars.data as GoogleCalendar[] };
    },
  });
}

export function useTimeCalendarSettings(workspaceId: string, enabled: boolean) {
  const userId = useTimeUserId();
  const roster = useTimeCalendarRoster(workspaceId, enabled, true);
  const attention = useQuery({
    queryKey: [...settingsKey(userId, workspaceId), "attention"],
    enabled: Boolean(enabled && userId),
    retry: false,
    refetchInterval: 10_000,
    queryFn: async ({ signal }) => {
      const db = createClient();
      const auth = await authorization(db, userId);
      const { data, error } = await db
        .rpc("time_calendar_attention", { p_workspace_id: workspaceId })
        .abortSignal(signal)
        .setHeader("Authorization", auth);
      if (error) throw new Error("Could not read Google Calendar sync issues");
      return data as CalendarAttention[];
    },
  });
  return {
    data: roster.data && attention.data && { ...roster.data, attention: attention.data },
    isPending: roster.isPending || attention.isPending,
    isError: roster.isError || attention.isError,
    refetch: () => Promise.all([roster.refetch(), attention.refetch()]),
  };
}

export type CalendarRange = { from: string; to: string };

const rangeStatuses = ["idle", "ready", "pending", "error", "outside"] as const;
type CalendarRangeStatus = (typeof rangeStatuses)[number];

function parseCalendarRange(data: Json) {
  if (data && typeof data === "object" && !Array.isArray(data)) {
    const status = rangeStatuses.find((status) => status === data.status);
    if (status && typeof data.clipped === "boolean") return { status, clipped: data.clipped };
  }
  throw new Error("Could not read the Google Calendar range status");
}

export function useTimeCalendarRange(
  workspaceId: string,
  range: CalendarRange,
  localDate: { today: string; zone: string },
  calendars: string[],
) {
  const userId = useTimeUserId();
  const cache = useQueryClient();
  const enabled = Boolean(userId && calendars.length);
  const query = useQuery<ReturnType<typeof parseCalendarRange>>({
    queryKey: ["time-google-calendar-range", userId, workspaceId, range, localDate, calendars],
    enabled,
    networkMode: "always",
    retry: false,
    staleTime: Infinity,
    gcTime: 0,
    refetchOnWindowFocus: ({ state }) => (state.data?.status === "pending" ? "always" : false),
    refetchInterval: ({ state }) =>
      state.status === "success" && state.data?.status === "pending" ? 3_000 : false,
    queryFn: async ({ signal }) => {
      const db = createClient();
      const auth = await authorization(db, userId);
      signal.throwIfAborted();
      const { data, error } = await db
        .rpc("time_calendar_request_range", {
          p_workspace_id: workspaceId,
          p_from: range.from,
          p_to: range.to,
        })
        .abortSignal(signal)
        .setHeader("Authorization", auth);
      if (error) throw new Error("Could not request the Google Calendar range");
      signal.throwIfAborted();
      const result = parseCalendarRange(data);
      if (result.status === "ready") {
        const plans = { queryKey: [plansKey, userId, workspaceId, "range"] };
        // The initial planner read may have started before the import finished.
        await cache.cancelQueries(plans);
        await cache.invalidateQueries(plans);
      }
      return result;
    },
  });
  let status: CalendarRangeStatus = "idle";
  if (enabled) {
    if (query.isFetching && (query.isError || query.data?.status === "error")) status = "pending";
    else if (query.isError) status = "error";
    else status = query.data?.status ?? "pending";
  }
  return {
    status,
    clipped: enabled && query.data?.status !== "idle" && query.data?.clipped === true,
    connectionError: enabled && query.data?.status === "error",
    retry: query.refetch,
  };
}

export type CalendarAction =
  | { type: "account"; id: string; patch: Partial<CalendarAccountSettings> }
  | {
      type: "calendar";
      id: string;
      patch: Partial<
        Pick<
          GoogleCalendar,
          | "read_enabled"
          | "is_destination"
          | "team_id"
          | "share_mode"
          | "remind_for_imported"
          | "visible_in_view"
          | "color_index"
        >
      > & { keep_imported?: boolean };
    }
  | { type: "sync" | "pause" | "resume"; id: string }
  | { type: "disconnect"; id: string; keep: boolean }
  | { type: "export"; id: string; calendarId: string }
  | { type: "detach" | "recreate" | "delete"; id: string }
  | { type: "deletions"; id: string; apply: boolean }
  | { type: "conflict"; id: string; group: CalendarGroup; choice: "orbit" | "google" };

function write(db: ReturnType<typeof createClient>, workspaceId: string, action: CalendarAction) {
  const scope = { p_workspace_id: workspaceId };
  switch (action.type) {
    case "account":
      return db.rpc("time_calendar_update_account", {
        ...scope,
        p_account_id: action.id,
        p_patch: action.patch,
      });
    case "calendar":
      return db.rpc("time_calendar_update_calendar", {
        ...scope,
        p_calendar_id: action.id,
        p_patch: action.patch,
      });
    case "sync":
    case "pause":
    case "resume": {
      const rpc = {
        sync: "time_calendar_sync_now",
        pause: "time_calendar_pause",
        resume: "time_calendar_resume",
      } as const;
      return db.rpc(rpc[action.type], { ...scope, p_account_id: action.id });
    }
    case "disconnect":
      return db.rpc("time_calendar_disconnect", {
        ...scope,
        p_account_id: action.id,
        p_keep_imported: action.keep,
      });
    case "export":
      return db.rpc("time_calendar_set_export", {
        ...scope,
        p_plan_id: action.id,
        p_enabled: true,
        p_calendar_id: action.calendarId,
      });
    case "detach":
    case "recreate":
    case "delete": {
      const rpc = {
        detach: "time_calendar_detach",
        recreate: "time_calendar_recreate_event",
        delete: "time_calendar_delete_event",
      } as const;
      return db.rpc(rpc[action.type], { ...scope, p_link_id: action.id });
    }
    case "deletions":
      return db.rpc("time_calendar_resolve_deletions", {
        ...scope,
        p_calendar_id: action.id,
        p_apply: action.apply,
      });
    case "conflict":
      return db.rpc("time_calendar_resolve_conflict", {
        ...scope,
        p_link_id: action.id,
        p_group: action.group,
        p_choice: action.choice,
      });
  }
}

export function useTimeCalendarMutation(workspaceId: string) {
  const userId = useTimeUserId();
  const cache = useQueryClient();
  return useMutation({
    networkMode: "always",
    retry: false,
    gcTime: 0,
    mutationFn: async (action: CalendarAction) => {
      const db = createClient();
      const auth = await authorization(db, userId);
      const { error } = await write(db, workspaceId, action).setHeader("Authorization", auth);
      if (error) throw new Error("Google Calendar could not apply the change");
    },
    onSuccess: () => cache.invalidateQueries({ queryKey: [plansKey, userId, workspaceId] }),
  });
}

export function useTimeCalendarConnect(workspaceId: string) {
  return useMutation({
    networkMode: "always",
    retry: false,
    gcTime: 0,
    mutationFn: async ({
      accessMode,
      accountId,
    }: {
      accessMode: CalendarAccess;
      accountId?: string;
    }) => {
      const response = await fetch("/api/time/calendar/connect", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ workspaceId, accessMode, accountId }),
      });
      if (!response.ok) throw new Error("Could not open Google Calendar authorization");
      const target = new URL((await response.json()).url);
      if (target.origin !== "https://accounts.google.com")
        throw new Error("Unexpected Google consent location");
      window.location.assign(target.href);
    },
  });
}
