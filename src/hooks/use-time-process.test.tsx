import React, { type ReactNode } from "react";
import { QueryClient, QueryClientProvider } from "@tanstack/react-query";
import { act, renderHook, waitFor } from "@testing-library/react";
import { beforeEach, expect, it, vi } from "vitest";
import { TimeProcessError, useTimeProcess, type TimeProcessAction } from "./use-time-process";

const io = vi.hoisted(() => ({
  from: vi.fn(),
  rpc: vi.fn(),
  authorize: vi.fn(async () => "Bearer current-session"),
  userId: "user-1" as string | null,
}));

vi.mock("@/lib/supabase", () => ({ createClient: () => ({ from: io.from, rpc: io.rpc }) }));
vi.mock("@/hooks/use-time-workspace", () => ({
  authorization: io.authorize,
  useTimeUserId: () => io.userId,
}));

const scope = {
  workspaceId: "workspace-1",
  teamId: "team-1",
  memberId: "member-1",
  workspaceRole: "admin",
  teamRole: "admin",
};
const settings = { revision: 6, estimate_unit: "minutes", subtask_max_depth: 4 };
const settingsAction: TimeProcessAction = {
  type: "settings",
  revision: 6,
  patch: { subtask_max_depth: 5 },
};
const states = Array.from({ length: 501 }, (_, position) => ({
  id: `state-${position}`,
  position,
}));

type Reply = { data: unknown; error: { code?: string; message?: string } | null };
type RequestRecord = {
  resource: string;
  args?: unknown;
  filters: [string, unknown][];
  order: string[];
  range?: [number, number];
  signal?: AbortSignal;
  authorization?: string;
};

const requests: RequestRecord[] = [];
const replies = new Map<string, Reply>();

function request(resource: string, args?: unknown) {
  const record: RequestRecord = { resource, args, filters: [], order: [] };
  requests.push(record);
  const result = () => {
    if (replies.has(resource)) return replies.get(resource)!;
    if (resource === "time_workflow_states") {
      const [from, to] = record.range ?? [0, states.length];
      return { data: states.slice(from, to + 1), error: null };
    }
    return { data: null, error: null };
  };
  const query = {
    select: () => query,
    eq: (key: string, value: unknown) => {
      record.filters.push([key, value]);
      return query;
    },
    is: (key: string, value: unknown) => query.eq(key, value),
    order: (key: string) => {
      record.order.push(key);
      return query;
    },
    range: (from: number, to: number) => {
      record.range = [from, to];
      return query;
    },
    abortSignal: (signal: AbortSignal) => {
      record.signal = signal;
      return query;
    },
    setHeader: (name: string, value: string) => {
      if (name === "Authorization") record.authorization = value;
      return query;
    },
    single: () => query,
    then: (resolve: (reply: Reply) => unknown) => Promise.resolve(result()).then(resolve),
  };
  return query;
}

function setup(editable = true) {
  const cache = new QueryClient();
  const wrapper = ({ children }: { children: ReactNode }) => (
    <QueryClientProvider client={cache}>{children}</QueryClientProvider>
  );
  return { ...renderHook(() => useTimeProcess(scope, editable), { wrapper }), cache };
}

beforeEach(() => {
  requests.length = 0;
  replies.clear();
  replies.set("time_current_member", { data: scope.memberId, error: null });
  replies.set("time_is_team_member", { data: true, error: null });
  replies.set("time_teams", { data: settings, error: null });
  io.userId = "user-1";
  io.authorize.mockReset().mockResolvedValue("Bearer current-session");
  io.from.mockReset().mockImplementation(request);
  io.rpc.mockReset().mockImplementation(request);
});

it("loads every page of workflow states through a checked team membership", async () => {
  const { result } = setup();
  await waitFor(() => expect(result.current.query.data).toEqual({ settings, states }));
  expect(io.rpc).toHaveBeenCalledWith("time_current_member", { p_workspace_id: scope.workspaceId });
  expect(io.rpc).toHaveBeenCalledWith("time_is_team_member", { p_team_id: scope.teamId });
  expect(requests.find(({ resource }) => resource === "time_teams")?.filters).toEqual([
    ["workspace_id", scope.workspaceId],
    ["id", scope.teamId],
    ["archived_at", null],
  ]);
  const pages = requests.filter(({ resource }) => resource === "time_workflow_states");
  expect(pages.map(({ range }) => range)).toEqual([
    [0, 499],
    [500, 999],
  ]);
  for (const page of pages) {
    expect(page.filters).toEqual([
      ["workspace_id", scope.workspaceId],
      ["team_id", scope.teamId],
    ]);
    expect(page.order).toEqual(["position", "id"]);
  }
  for (const issued of requests) {
    expect(issued.authorization).toBe("Bearer current-session");
    expect(issued.signal).toBeInstanceOf(AbortSignal);
  }
});

it.each([
  ["the actor changed", "time_current_member", "another-member"],
  ["the actor is not on the team", "time_is_team_member", false],
])("never loads process data when %s", async (_label, rpc, data) => {
  replies.set(rpc, { data, error: null });
  const { result } = setup();
  await waitFor(() => expect(result.current.query.error).toMatchObject({ code: "42501" }));
  expect(result.current.query.data).toBeUndefined();
  expect(io.from).not.toHaveBeenCalled();
});

it("does not start a team query without an authenticated user", () => {
  io.userId = null;
  const { result } = setup();
  expect(result.current.query.fetchStatus).toBe("idle");
  expect(result.current.query.data).toBeUndefined();
  expect(io.rpc).not.toHaveBeenCalled();
});

it("treats a missing team response and a database failure as read errors", async () => {
  replies.set("time_teams", { data: null, error: null });
  const first = setup();
  await waitFor(() => expect(first.result.current.query.error).toBeInstanceOf(TimeProcessError));
  expect(first.result.current.query.error).toMatchObject({ code: undefined });
  first.unmount();
  replies.set("time_teams", { data: settings, error: { code: "57014" } });
  const { result } = setup();
  await waitFor(() => expect(result.current.query.error).toMatchObject({ code: "57014" }));
  expect(result.current.query.data).toBeUndefined();
});

it("skips writes for users who cannot edit process settings", async () => {
  const { result } = setup(false);
  await waitFor(() => expect(result.current.query.isSuccess).toBe(true));
  await act(async () => {
    await expect(result.current.mutation.mutateAsync(settingsAction)).rejects.toMatchObject({
      code: "42501",
    });
  });
  expect(io.rpc.mock.calls.map(([name]) => name)).not.toContain("time_update_team");
});

it("routes settings and workflow changes under freshly authorized credentials", async () => {
  const { result } = setup();
  await waitFor(() => expect(result.current.query.isSuccess).toBe(true));
  io.authorize
    .mockResolvedValueOnce("Bearer membership-check")
    .mockResolvedValueOnce("Bearer write-token");
  await act(async () => {
    await expect(result.current.mutation.mutateAsync(settingsAction)).resolves.toBeUndefined();
  });
  expect(io.rpc).toHaveBeenCalledWith("time_update_team", {
    p_workspace_id: scope.workspaceId,
    p_team_id: scope.teamId,
    p_patch: { subtask_max_depth: 5, expected_revision: 6 },
  });
  expect(requests.find(({ resource }) => resource === "time_update_team")?.authorization).toBe(
    "Bearer write-token",
  );

  const state = {
    name: "Review",
    type: "started",
    color: "slate",
    position: 3,
    is_type_default: false,
  };
  await act(async () => {
    await expect(
      result.current.mutation.mutateAsync({
        type: "workflow",
        state,
        existing: { id: "state-2", revision: 7 },
      }),
    ).resolves.toBeUndefined();
  });
  expect(io.rpc).toHaveBeenCalledWith("time_save_workflow_state", {
    p_workspace_id: scope.workspaceId,
    p_team_id: scope.teamId,
    p_state: { ...state, id: "state-2", revision: 7 },
  });
});

it.each([
  ["PT409", true],
  ["42501", true],
  ["57014", false],
] as const)(
  "refreshes only the relevant cache entries when a write returns %s",
  async (code, refreshes) => {
    const { result, cache } = setup();
    await waitFor(() => expect(result.current.query.isSuccess).toBe(true));
    const related = ["time-tasks", io.userId, scope.workspaceId];
    const membership = ["time-workspace", io.userId];
    const unrelated = ["time-tasks", "other-user", scope.workspaceId];
    const nested = [...membership, "nested"];
    for (const key of [related, membership, unrelated, nested]) cache.setQueryData(key, "old");
    replies.set("time_update_team", { data: null, error: { code } });
    await act(async () => {
      await expect(result.current.mutation.mutateAsync(settingsAction)).rejects.toMatchObject({
        code,
      });
    });
    for (const key of [related, membership])
      expect(cache.getQueryState(key)?.isInvalidated).toBe(refreshes);
    for (const key of [unrelated, nested])
      expect(cache.getQueryState(key)?.isInvalidated).toBe(false);
  },
);
