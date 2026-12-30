"use client";

import { useInfiniteQuery, useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import { createClient } from "@/lib/supabase";
import type { Database, Json } from "@/types/database";
import { authorization, useTimeUserId } from "./use-time-workspace";
import { plansKey, timeWorkspaceQueries } from "./time-query-keys";

export const noticeKey = "time-notifications";
const fields =
  "id,type,entity_id,payload,count,priority,class,expires_at,resolved_at,read_at,snoozed_until,created_at,updated_at";
export type TimeNotice = Pick<
  Database["public"]["Tables"]["time_notifications"]["Row"],
  | "id"
  | "type"
  | "entity_id"
  | "payload"
  | "count"
  | "priority"
  | "class"
  | "expires_at"
  | "resolved_at"
  | "read_at"
  | "snoozed_until"
  | "created_at"
  | "updated_at"
>;

export type NoticeScope = { workspaceId: string; memberId: string };
export type NoticeBadge = "important" | "all" | "off";
export type NoticeSettings = {
  push_enabled: boolean;
  badge: NoticeBadge;
  show_content_on_lock_screen: boolean;
  categories: {
    planning: { web_push: boolean };
    tracking: { web_push: boolean };
    system: { web_push: boolean };
  };
  reminders_enabled: boolean;
  reminder_offsets_minutes: number[];
  morning_digest_enabled: boolean;
  morning_digest_time: string;
};

export function useTimeNotices(
  { workspaceId, memberId }: NoticeScope,
  options: { important: boolean; showSnoozed: boolean },
) {
  const userId = useTimeUserId();
  const limit = 30;
  return useInfiniteQuery({
    queryKey: [noticeKey, userId, workspaceId, "list", memberId, options],
    enabled: Boolean(userId && memberId),
    retry: false,
    gcTime: 0,
    initialPageParam: 0,
    queryFn: async ({ pageParam, signal }) => {
      const db = createClient();
      const auth = await authorization(db, userId);
      let query = db
        .from("time_notifications")
        .select(fields)
        .eq("workspace_id", workspaceId)
        .eq("recipient_member_id", memberId);
      if (options.important) query = query.eq("priority", "important");
      if (!options.showSnoozed) query = query.is("snoozed_until", null);
      const { data, error } = await query
        .order("updated_at", { ascending: false })
        .order("id")
        .range(pageParam, pageParam + limit - 1)
        .abortSignal(signal)
        .setHeader("Authorization", auth);
      if (error || !data) throw new Error("Could not read Time notifications");
      return data;
    },
    getNextPageParam: (last, pages) => (last.length === limit ? pages.length * limit : undefined),
  });
}

export function useTimeNoticeCount({ workspaceId, memberId }: NoticeScope, badge: NoticeBadge) {
  const userId = useTimeUserId();
  return useQuery({
    queryKey: [noticeKey, userId, workspaceId, "count", memberId, badge],
    enabled: Boolean(userId && memberId && badge !== "off"),
    retry: false,
    queryFn: async ({ signal }) => {
      const db = createClient();
      const auth = await authorization(db, userId);
      let query = db
        .from("time_notifications")
        .select("id", { count: "exact", head: true })
        .eq("workspace_id", workspaceId)
        .eq("recipient_member_id", memberId)
        .is("read_at", null)
        .is("snoozed_until", null)
        .is("resolved_at", null);
      if (badge === "important") query = query.eq("priority", "important");
      const { count, error } = await query.abortSignal(signal).setHeader("Authorization", auth);
      if (error) throw new Error("Could not count Time notifications");
      return count ?? 0;
    },
  });
}

export function useTimeNoticeSettings({ workspaceId, memberId }: NoticeScope) {
  const userId = useTimeUserId();
  return useQuery({
    queryKey: [noticeKey, userId, workspaceId, "settings", memberId],
    enabled: Boolean(userId && memberId),
    retry: false,
    queryFn: async ({ signal }): Promise<NoticeSettings> => {
      const db = createClient();
      const auth = await authorization(db, userId);
      const [settings, planner, categories] = await Promise.all([
        db
          .from("time_member_settings")
          .select("prefs")
          .eq("workspace_id", workspaceId)
          .eq("member_id", memberId)
          .abortSignal(signal)
          .setHeader("Authorization", auth)
          .maybeSingle(),
        db
          .from("time_planner_preferences")
          .select(
            "reminders_enabled,reminder_offsets_minutes,morning_digest_enabled,morning_digest_time",
          )
          .eq("workspace_id", workspaceId)
          .eq("member_id", memberId)
          .abortSignal(signal)
          .setHeader("Authorization", auth)
          .maybeSingle(),
        db
          .from("time_notification_prefs")
          .select("category,web_push")
          .eq("workspace_id", workspaceId)
          .eq("member_id", memberId)
          .abortSignal(signal)
          .setHeader("Authorization", auth),
      ]);
      if (settings.error || planner.error || categories.error)
        throw new Error("Could not read Time notification settings");
      const prefs = settings.data?.prefs as { notifications?: Partial<NoticeSettings> } | null;
      const notices = prefs?.notifications;
      return {
        push_enabled: notices?.push_enabled ?? true,
        badge: notices?.badge ?? "important",
        show_content_on_lock_screen: notices?.show_content_on_lock_screen ?? true,
        categories: {
          planning: {
            web_push:
              categories.data.find((item) => item.category === "planning")?.web_push ?? true,
          },
          tracking: {
            web_push:
              categories.data.find((item) => item.category === "tracking")?.web_push ?? true,
          },
          system: {
            web_push: categories.data.find((item) => item.category === "system")?.web_push ?? true,
          },
        },
        reminders_enabled: planner.data?.reminders_enabled ?? true,
        reminder_offsets_minutes: planner.data?.reminder_offsets_minutes ?? [30, 10],
        morning_digest_enabled: planner.data?.morning_digest_enabled ?? false,
        morning_digest_time: planner.data?.morning_digest_time.slice(0, 5) ?? "08:00",
      };
    },
  });
}

export type NoticeAction =
  | { type: "read" | "unread" | "delete"; ids: string[] }
  | { type: "snooze"; ids: string[]; until: string }
  | { type: "settings"; settings: NoticeSettings }
  | { type: "test" };

export function useTimeNoticeMutation(workspaceId: string) {
  const userId = useTimeUserId();
  const cache = useQueryClient();
  return useMutation({
    mutationKey: [noticeKey, userId, workspaceId],
    networkMode: "always",
    retry: false,
    gcTime: 0,
    mutationFn: async (action: NoticeAction) => {
      const db = createClient();
      const auth = await authorization(db, userId);
      const scope = { p_workspace_id: workspaceId };
      const request =
        action.type === "settings"
          ? db.rpc("time_save_notification_preferences", {
              ...scope,
              p_patch: action.settings as Json,
            })
          : action.type === "test"
            ? db.rpc("time_send_test_notification", scope)
            : db.rpc("time_apply_notification_action", {
                ...scope,
                p_notification_ids: action.ids,
                p_action: action.type,
                p_snoozed_until: action.type === "snooze" ? action.until : undefined,
              });
      const { data, error } = await request.setHeader("Authorization", auth);
      if (error) throw new Error("Could not update Time notifications");
      return action.type === "test" && typeof data === "string" ? data : undefined;
    },
    onSettled: async (_data, _error, action) => {
      await cache.invalidateQueries(
        timeWorkspaceQueries(
          userId,
          workspaceId,
          noticeKey,
          ...(action.type === "settings" ? [plansKey] : []),
        ),
      );
    },
  });
}

export function useTimePushDevices(workspaceId: string) {
  const userId = useTimeUserId();
  return useQuery({
    queryKey: [noticeKey, userId, workspaceId, "devices"],
    enabled: Boolean(userId),
    retry: false,
    queryFn: async ({ signal }) => {
      const db = createClient();
      const auth = await authorization(db, userId);
      const { data, error } = await db
        .from("push_subscriptions")
        .select("id,created_at")
        .eq("auth_user_id", userId!)
        .order("created_at", { ascending: false })
        .abortSignal(signal)
        .setHeader("Authorization", auth);
      if (error || !data) throw new Error("Could not read browser subscriptions");
      return data;
    },
  });
}
