"use client";

import { useQuery } from "@tanstack/react-query";
import { createClient } from "@/lib/supabase";
import { authorization, useTimeUserId } from "./use-time-workspace";

export function useTimePlannerMemberZone(workspaceId: string, memberId?: string) {
  const userId = useTimeUserId();
  return useQuery({
    queryKey: ["time-planner-member-zone", userId, workspaceId, memberId],
    enabled: Boolean(userId && memberId),
    retry: false,
    gcTime: 0,
    queryFn: async ({ signal }) => {
      const db = createClient();
      const auth = await authorization(db, userId);
      const { data, error } = await db
        .rpc("time_planner_member_zone", { p_workspace_id: workspaceId, p_member_id: memberId! })
        .abortSignal(signal)
        .setHeader("Authorization", auth);
      if (error || !data) throw new Error("Could not load planner time zone");
      return data;
    },
  });
}
