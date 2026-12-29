import React, { type ReactNode } from "react";
import { onlineManager, QueryClient, QueryClientProvider } from "@tanstack/react-query";
import { act, renderHook, waitFor } from "@testing-library/react";
import { beforeEach, describe, expect, it, vi } from "vitest";
import { useTimeMutation, useTimeWorkspace, type TimeAction } from "./use-time-workspace";

const io = vi.hoisted(() => ({
  fetch: vi.fn<typeof fetch>(),
  change: (_user: string | null) => {},
  userId: "user1" as string | null,
  unsubscribe: vi.fn(),
}));

vi.mock("@/lib/supabase", async () => {
  const { createClient } = await import("@supabase/supabase-js");
  const db = createClient("https://orbit.test", "public", {
    accessToken: async () => "latest-" + io.userId,
    global: { fetch: io.fetch },
  });
  return {
    createClient: () => ({
      from: db.from.bind(db),
      rpc: db.rpc.bind(db),
      auth: {
        getSession: async () => ({
          data: {
            session: io.userId
              ? { user: { id: io.userId }, access_token: "session-" + io.userId }
              : null,
          },
        }),
        onAuthStateChange: (listener: (event: string, session: object | null) => void) => {
          io.change = (id) => {
            io.userId = id;
            listener("SIGNED_IN", id ? { user: { id } } : null);
          };
          io.change("user1");
          return { data: { subscription: { unsubscribe: io.unsubscribe } } };
        },
      },
    }),
  };
});

const user = {
  id: "m1",
  role: "member",
  display_name: "A",
  handle: "aa",
  email: null,
  kind: "human",
  status: "active",
};
const owner = { ...user, role: "owner" };
const fixture = {
  time_workspaces: [
    { id: "w", name: "Family", mode: "family", time_zone: "UTC", team_creation_policy: "admins" },
  ],
  time_teams: [{ id: "t", name: "Team", key: "TEAM", color_index: 1, archived_at: null }],
  time_team_members: [{ team_id: "t", member_id: "m1", team_role: "member" }],
  time_member_settings: {
    member_id: "m1",
    time_zone: null,
    closed_on_top: false,
    show_time_tracking: true,
    default_team_id: null,
  },
  "rpc/time_list_members": [user],
  "rpc/time_list_addable_people": [{ email: "new@example.test" }],
};

const seen: { path: string; params: URLSearchParams; body: unknown }[] = [];
function respond(overrides: Record<string, unknown> = {}) {
  const rows: Record<string, unknown> = { ...fixture, ...overrides };
  io.fetch.mockImplementation(async (input, init) => {
    const url = new URL(String(input));
    const path = url.pathname.slice("/rest/v1/".length);
    seen.push({
      path,
      params: url.searchParams,
      body: init?.body ? JSON.parse(String(init.body)) : null,
    });
    const result = rows[path];
    if (result instanceof Response) return result.clone();
    if (path === "time_team_members" && Array.isArray(result)) {
      const start = Number(url.searchParams.get("offset"));
      return Response.json(result.slice(start, start + Number(url.searchParams.get("limit"))));
    }
    return result ? Response.json(result) : new Response(null, { status: 204 });
  });
}

function setup() {
  const cache = new QueryClient({ defaultOptions: { queries: { retry: false } } });
  const wrapper = ({ children }: { children: ReactNode }) => (
    <QueryClientProvider client={cache}>{children}</QueryClientProvider>
  );
  return { wrapper, cache };
}

beforeEach(() => {
  seen.length = 0;
  io.fetch.mockClear();
  io.unsubscribe.mockReset();
  respond();
});

describe("Time workspace access", () => {
  it("cancels the first account's in-flight lookup when switching away and back", async () => {
    let release!: (response: Response) => void;
    io.fetch.mockImplementationOnce(
      () =>
        new Promise((resolve) => {
          release = resolve;
        }),
    );
    const { result } = renderHook(useTimeWorkspace, setup());
    await waitFor(() => expect(io.fetch).toHaveBeenCalledOnce());
    respond({ "rpc/time_list_members": [owner] });
    act(() => io.change("user2"));
    await waitFor(() => expect(result.current.data?.me.role).toBe("owner"));
    respond();
    act(() => io.change("user1"));
    release(Response.json(fixture.time_workspaces));
    await waitFor(() => expect(result.current.data?.me.role).toBe("member"));
    expect(io.fetch.mock.calls[0][1]?.signal?.aborted).toBe(true);
    expect(seen.filter((r) => r.path === "time_workspaces")).toHaveLength(2);
    expect(result.current.data?.candidates).toEqual([]);
  });

  it("stops at the RLS boundary when the caller has no membership", async () => {
    respond({ time_workspaces: [] });
    const { result } = renderHook(useTimeWorkspace, setup());
    await waitFor(() => expect(result.current.data).toBeNull());
    expect(seen.map((r) => r.path)).toEqual(["time_workspaces"]);
  });
  it("uses only the redacted directory and never asks for candidates as a member", async () => {
    const { result } = renderHook(useTimeWorkspace, setup());
    await waitFor(() => expect(result.current.isSuccess).toBe(true));
    expect(result.current.data).toMatchObject({
      workspace: fixture.time_workspaces[0],
      me: user,
      members: [user],
      teams: fixture.time_teams,
      links: fixture.time_team_members,
      settings: fixture.time_member_settings,
      candidates: [],
    });
    expect(seen.map((r) => r.path).sort()).toEqual([
      "rpc/time_list_members",
      "time_member_settings",
      "time_team_members",
      "time_teams",
      "time_workspaces",
    ]);
    for (const r of seen.filter((r) =>
      ["time_teams", "time_team_members", "time_member_settings"].includes(r.path),
    )) {
      expect(r.params.get("workspace_id")).toBe("eq.w");
    }
  });
  it("reads every page of membership links in stable order", async () => {
    const links = Array.from({ length: 1001 }, (_, i) => ({
      team_id: "team",
      member_id: String(i),
      team_role: "member",
    }));
    respond({ time_team_members: links });
    const { result } = renderHook(useTimeWorkspace, setup());
    await waitFor(() => expect(result.current.isSuccess).toBe(true));
    expect(result.current.data?.links).toEqual(links);
    for (const [, init] of io.fetch.mock.calls) {
      expect(init?.signal?.aborted).toBe(false);
      expect(new Headers(init?.headers).get("Authorization")).toBe("Bearer session-user1");
    }
    expect(
      seen
        .filter((r) => r.path === "time_team_members")
        .map((r) => [r.params.get("offset"), r.params.get("order")]),
    ).toEqual(["0", "500", "1000"].map((offset) => [offset, "team_id.asc,member_id.asc"]));
  });
  it.each(["owner", "admin"])(
    "discards the prior %s's candidates when the session changes",
    async (role) => {
      respond({ "rpc/time_list_members": [{ ...owner, role }] });
      const { result, unmount } = renderHook(useTimeWorkspace, setup());
      await waitFor(() =>
        expect(result.current.data?.candidates).toEqual(fixture["rpc/time_list_addable_people"]),
      );
      expect(
        seen.find((r) => r.path === "rpc/time_list_addable_people")?.params.get("select"),
      ).toBe("email");
      respond();
      act(() => io.change("user2"));
      expect(result.current.data).toBeUndefined();
      await waitFor(() => expect(result.current.data?.candidates).toEqual([]));
      act(() => io.change(null));
      await waitFor(() => expect(result.current.data).toBeNull());
      unmount();
      expect(io.unsubscribe).toHaveBeenCalledOnce();
    },
  );
  it.each([
    { time_teams: Response.json({ message: "private details" }, { status: 403 }) },
    { time_workspaces: Response.json({ message: "expired" }, { status: 401 }) },
    { "rpc/time_list_members": [{ ...owner, id: "other" }] },
    { time_member_settings: null },
  ])("rejects incomplete or unauthorized reads (%#)", async (overrides) => {
    respond(overrides);
    const { result } = renderHook(useTimeWorkspace, setup());
    await waitFor(() => expect(result.current.isError).toBe(true));
    expect(result.current.error?.message).toBe("Time request failed");
    expect(seen.some((r) => r.path === "rpc/time_list_addable_people")).toBe(false);
  });
});

describe("Time workspace writes", () => {
  const actions: [TimeAction, string, object][] = [
    [
      { type: "createTeam", key: "NEW", name: "New" },
      "time_create_team",
      { p_name: "New", p_key: "NEW" },
    ],
    [
      { type: "addMember", email: "a@example.test" },
      "time_add_member",
      { p_email: "a@example.test" },
    ],
    [
      { type: "updateProfile", member_id: "m1", display_name: "A", handle: "aa" },
      "time_update_profile",
      { p_member_id: "m1", p_patch: { display_name: "A", handle: "aa" } },
    ],
    [
      {
        type: "updatePreferences",
        time_zone: null,
        default_team_id: "t",
        closed_on_top: true,
        show_time_tracking: false,
      },
      "time_update_preferences",
      {
        p_patch: {
          time_zone: null,
          default_team_id: "t",
          closed_on_top: true,
          show_time_tracking: false,
        },
      },
    ],
  ];
  it.each(actions)("routes %j to its authenticated RPC", async (action, rpc, args) => {
    const { wrapper, cache } = setup();
    const invalidate = vi.spyOn(cache, "invalidateQueries");
    const { result } = renderHook(() => useTimeMutation("w"), { wrapper });
    await result.current.mutateAsync(action);
    expect(seen.map(({ path, body }) => ({ path, body }))).toEqual([
      { path: "rpc/" + rpc, body: { p_workspace_id: "w", ...args } },
    ]);
    expect(invalidate).toHaveBeenCalledWith({ queryKey: ["time-workspace"] });
  });
  it("refuses a mutation before workspace discovery", async () => {
    const { result } = renderHook(() => useTimeMutation(undefined), setup());
    await expect(result.current.mutateAsync(actions[0][0])).rejects.toThrow("No workspace");
    expect(seen).toEqual([]);
  });
  it("never applies a stale account's preferences under a replacement session", async () => {
    const { result } = renderHook(() => useTimeMutation("w"), setup());
    io.userId = "user2";
    await expect(result.current.mutateAsync(actions[3][0])).rejects.toThrow("Time request failed");
    expect(seen).toEqual([]);
  });
  it("does not queue a write for another account to replay on reconnect", async () => {
    const offline = vi.spyOn(onlineManager, "isOnline").mockReturnValue(false);
    const { wrapper, cache } = setup();
    const { result, unmount } = renderHook(() => useTimeMutation("w"), { wrapper });
    const saving = result.current.mutateAsync(actions[3][0]);
    await waitFor(() => expect(result.current.isPaused || result.current.isSuccess).toBe(true));
    unmount();
    io.userId = "user2";
    offline.mockRestore();
    await cache.resumePausedMutations();
    await saving;
    expect(
      io.fetch.mock.calls.map(([, init]) => new Headers(init?.headers).get("Authorization")),
    ).toEqual(["Bearer session-user1"]);
  });
  it("does not expose raw database errors or invalidate on rejected writes", async () => {
    respond({
      "rpc/time_add_member": Response.json({ message: "private email" }, { status: 403 }),
    });
    const { wrapper, cache } = setup();
    const invalidate = vi.spyOn(cache, "invalidateQueries");
    const { result } = renderHook(() => useTimeMutation("w"), { wrapper });
    await expect(result.current.mutateAsync(actions[1][0])).rejects.toThrow("Time request failed");
    expect(invalidate).not.toHaveBeenCalled();
  });
});
