"use client";

import { useEffect } from "react";
import { useQueryClient } from "@tanstack/react-query";
import { createClient } from "@/lib/supabase";
import {
  catalogKey,
  goalsKey,
  plansKey,
  tasksKey,
  timeWorkspaceQueries,
  trashKey,
} from "./time-query-keys";
import { draftsKey } from "./use-time-drafts";
import { noticeKey } from "./use-time-notices";
import { recurrenceKey } from "./use-time-recurrences";
import { timeReportsKey } from "./use-time-reports";
import { trackingKey } from "./use-time-tracking";
import { useTimeUserId } from "./use-time-workspace";

const workspaceKey = "time-workspace";
const featureKeys = {
  timer: [trackingKey, timeReportsKey, plansKey, goalsKey, tasksKey],
  inbox: [noticeKey],
  drafts: [draftsKey],
  plans: [plansKey, recurrenceKey, goalsKey, trashKey],
  tasks: [tasksKey, catalogKey, plansKey, goalsKey, draftsKey, noticeKey, trashKey],
  goals: [goalsKey, catalogKey, plansKey, trashKey],
  preferences: [noticeKey, plansKey, workspaceKey],
};
const readKeys = [...new Set(Object.values(featureKeys).flat())];
let nextChannelId = 0;

export function useTimeLiveUpdates(workspaceId: string, memberId?: string) {
  const userId = useTimeUserId();
  const cache = useQueryClient();

  useEffect(() => {
    if (!userId || !memberId) return;

    const pending = new Set<string>();
    let active = true;
    let timeout: ReturnType<typeof setTimeout> | undefined;
    function schedule(keys: string[]) {
      if (!active) return;
      keys.forEach((key) => pending.add(key));
      if (timeout !== undefined) return;
      timeout = setTimeout(() => {
        timeout = undefined;
        // useTimeWorkspace is keyed by account rather than workspace ID.
        if (pending.delete(workspaceKey)) {
          void cache.invalidateQueries({ queryKey: [workspaceKey, userId], exact: true });
        }
        void cache.invalidateQueries(timeWorkspaceQueries(userId, workspaceId, ...pending));
        pending.clear();
      }, 50);
    }

    function refreshVisible() {
      if (!document.hidden) schedule(readKeys);
    }

    const poll = setInterval(refreshVisible, 30_000);
    window.addEventListener("focus", refreshVisible);
    document.addEventListener("visibilitychange", refreshVisible);

    const db = createClient();
    const change = {
      schema: "public",
      table: "time_live_updates",
      filter: `workspace_id=eq.${workspaceId}`,
    };
    function refreshFeature(payload: { new: { feature?: unknown } }) {
      const { feature } = payload.new;
      if (typeof feature === "string" && Object.hasOwn(featureKeys, feature)) {
        schedule(featureKeys[feature as keyof typeof featureKeys]);
      }
    }

    // Supabase reuses topics until the previous leave completes. Strict Mode
    // can mount a new subscription before the previous channel has left.
    // Stryker disable next-line UpdateOperator: counting up or down produces equally distinct channel names.
    const channelId = ++nextChannelId;
    const channel = db
      .channel(`time-live-${channelId}`)
      .on("postgres_changes", { ...change, event: "INSERT" }, refreshFeature)
      .on("postgres_changes", { ...change, event: "UPDATE" }, refreshFeature)
      .subscribe((status) => {
        // Realtime does not replay missed changes when a client reconnects.
        if (status === "SUBSCRIBED") refreshVisible();
      });

    return () => {
      active = false;
      clearInterval(poll);
      clearTimeout(timeout);
      window.removeEventListener("focus", refreshVisible);
      document.removeEventListener("visibilitychange", refreshVisible);
      void db.removeChannel(channel);
    };
  }, [cache, memberId, userId, workspaceId]);
}
