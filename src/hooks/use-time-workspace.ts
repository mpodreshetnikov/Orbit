"use client";

import { useEffect, useState } from "react";
import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import { createClient } from "@/lib/supabase";

const timeKey = ["time-workspace"];
type Client = ReturnType<typeof createClient>;

export type TimeAction =
  | { type: "createTeam"; key: string; name: string }
  | { type: "addMember"; email: string }
  | { type: "updateProfile"; member_id: string; display_name: string; handle: string }
  | {
      type: "updatePreferences";
      time_zone: string | null;
      closed_on_top: boolean;
      show_time_tracking: boolean;
      default_team_id: string | null;
    };

async function read<T>(
  request: PromiseLike<{ data: T | null; error: unknown }>,
): Promise<NonNullable<T>> {
  const { data, error } = await request;
  if (error || data == null) throw new Error("Time request failed");
  return data;
}

// The shared browser client normally resolves the latest token at each fetch.
// Pin one session to an operation, including every page, without caching its token.
export async function authorization(db: Client, userId: string | null | undefined) {
  const {
    data: { session },
  } = await db.auth.getSession();
  if (!session || session.user.id !== userId) throw new Error("Time request failed");
  return `Bearer ${session.access_token}`;
}

// Membership pairs can exceed the server's 1000-row response limit.
async function linksFor(db: Client, workspaceId: string, signal: AbortSignal, auth: string) {
  const links = [];
  const pageSize = 500;
  for (let offset = 0; ; offset += pageSize) {
    signal.throwIfAborted();
    const rows = await read(
      db
        .from("time_team_members")
        .select("team_id,member_id,team_role")
        .eq("workspace_id", workspaceId)
        .order("team_id")
        .order("member_id")
        .range(offset, offset + pageSize - 1)
        .abortSignal(signal)
        .setHeader("Authorization", auth),
    );
    links.push(...rows);
    if (rows.length < pageSize) return links;
  }
}

async function fetchWorkspace(userId: string, signal: AbortSignal) {
  const db = createClient();
  const auth = await authorization(db, userId);
  signal.throwIfAborted();
  const [workspace] = await read(
    db
      .from("time_workspaces")
      .select("id,name,mode,time_zone,team_creation_policy")
      .eq("mode", "family")
      .abortSignal(signal)
      .setHeader("Authorization", auth),
  );
  signal.throwIfAborted();
  if (!workspace) return null;

  const args = { p_workspace_id: workspace.id };
  // RLS exposes only this actor's settings. The directory RPC redacts peer emails.
  const mySettings = db
    .from("time_member_settings")
    .select("member_id,time_zone,closed_on_top,show_time_tracking,default_team_id")
    .eq("workspace_id", workspace.id)
    .abortSignal(signal)
    .setHeader("Authorization", auth)
    .single();
  const [settings, teams, directory, links] = await Promise.all([
    read(mySettings),
    read(
      db
        .from("time_teams")
        .select("id,key,name,color_index,archived_at")
        .eq("workspace_id", workspace.id)
        .order("sort_order")
        .order("key")
        .abortSignal(signal)
        .setHeader("Authorization", auth),
    ),
    read(
      db
        .rpc("time_list_members", args)
        .select("id,display_name,handle,status,kind,role,email")
        .abortSignal(signal)
        .setHeader("Authorization", auth),
    ),
    linksFor(db, workspace.id, signal, auth),
  ]);
  signal.throwIfAborted();
  // Generated RPC result types omit the nullable email used for redaction.
  type Member = Omit<(typeof directory)[number], "email"> & { email: string | null };
  const members: Member[] = directory;
  const me = members.find((member) => member.id === settings.member_id);
  if (!me) throw new Error("Time request failed");
  const candidates =
    me.role === "owner" || me.role === "admin"
      ? await read(
          db
            .rpc("time_list_addable_people", args)
            .select("email")
            .abortSignal(signal)
            .setHeader("Authorization", auth),
        )
      : [];
  return { workspace, me, settings, teams, members, links, candidates };
}

export type TimeWorkspace = NonNullable<Awaited<ReturnType<typeof fetchWorkspace>>>;

export function useTimeUserId() {
  const [userId, setUserId] = useState<string | null>();
  useEffect(
    () => {
      // INITIAL_SESSION and later account changes must never share directory data.
      const {
        data: { subscription },
      } = createClient().auth.onAuthStateChange((_event, session) => {
        setUserId(session?.user.id ?? null);
      });
      return () => subscription.unsubscribe();
    },
    // Stryker disable next-line ArrayDeclaration: [] and one constant string both subscribe only on mount.
    [],
  );
  return userId;
}

export function useTimeNavigationAccess() {
  const userId = useTimeUserId();
  const access = useQuery({
    queryKey: ["time-navigation-access", userId],
    enabled: Boolean(userId),
    gcTime: 0,
    retry: false,
    queryFn: async ({ signal }) => {
      const db = createClient();
      const auth = await authorization(db, userId);
      signal.throwIfAborted();
      // The same workspace policy gates the Time page. Read only whether a row is visible.
      const rows = await read(
        db
          .from("time_workspaces")
          .select("id")
          .eq("mode", "family")
          .limit(1)
          .abortSignal(signal)
          .setHeader("Authorization", auth),
      );
      return rows.length > 0;
    },
  });
  return access.isSuccess && access.data;
}

export function useTimeWorkspace() {
  const userId = useTimeUserId();
  return useQuery({
    queryKey: [...timeKey, userId],
    enabled: userId !== undefined,
    queryFn: ({ signal }) => (userId ? fetchWorkspace(userId, signal) : null),
    gcTime: 0,
    staleTime: 0,
    retry: false,
  });
}

function write(db: Client, workspaceId: string, action: TimeAction) {
  const args = { p_workspace_id: workspaceId };
  switch (action.type) {
    case "createTeam":
      return db.rpc("time_create_team", { ...args, p_key: action.key, p_name: action.name });
    case "addMember":
      return db.rpc("time_add_member", { ...args, p_email: action.email });
    case "updateProfile":
      return db.rpc("time_update_profile", {
        ...args,
        p_member_id: action.member_id,
        p_patch: { display_name: action.display_name, handle: action.handle },
      });
    case "updatePreferences":
      return db.rpc("time_update_preferences", {
        ...args,
        p_patch: {
          time_zone: action.time_zone,
          closed_on_top: action.closed_on_top,
          show_time_tracking: action.show_time_tracking,
          default_team_id: action.default_team_id,
        },
      });
  }
}

export function useTimeMutation(workspaceId: string | undefined) {
  const cache = useQueryClient();
  const userId = useTimeUserId();
  return useMutation({
    mutationKey: [...timeKey, userId],
    // Fail immediately when offline. A queued write could resume in another session.
    networkMode: "always",
    retry: false,
    gcTime: 0,
    mutationFn: async (action: TimeAction) => {
      if (!workspaceId) throw new Error("No workspace");
      const db = createClient();
      const auth = await authorization(db, userId);
      const { error } = await write(db, workspaceId, action).setHeader("Authorization", auth);
      if (error) throw new Error("Time request failed");
    },
    onSuccess: () => cache.invalidateQueries({ queryKey: timeKey }),
  });
}
