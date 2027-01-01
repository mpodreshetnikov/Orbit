import React, { type ReactNode } from "react";
import { QueryClient, QueryClientProvider } from "@tanstack/react-query";
import { renderHook, waitFor } from "@testing-library/react";
import { beforeEach, describe, expect, it, vi } from "vitest";
import {
  TimeCatalogError,
  useTimeCatalog,
  useTimeCatalogMutation,
  type TimeCatalogAction,
} from "./use-time-catalog";

const io = vi.hoisted(() => ({
  userId: "user-a" as string | null,
  rows: {} as Record<string, unknown[] | null>,
  failures: {} as Record<string, { code: string }>,
  from: vi.fn(),
  rpc: vi.fn(),
  authorization: vi.fn(async (_db: unknown, userId: string | null) => `Bearer session-${userId}`),
}));

vi.mock("@/lib/supabase", () => ({ createClient: () => ({ from: io.from, rpc: io.rpc }) }));
vi.mock("@/hooks/use-time-workspace", () => ({
  authorization: io.authorization,
  useTimeUserId: () => io.userId,
}));

function builder(key: string, type: "table" | "rpc", rpcName?: string) {
  let start = 0;
  let end = Number.POSITIVE_INFINITY;
  const record = {
    kind: type,
    key,
    rpcName,
    args: undefined as unknown,
    filters: [] as unknown[],
    orders: [] as unknown[],
    ranges: [] as unknown[],
    headers: [] as unknown[],
  };
  const query = {
    select: vi.fn(() => query),
    eq: vi.fn((column: string, value: unknown) => {
      record.filters.push([column, value]);
      return query;
    }),
    order: vi.fn((column: string, options: unknown) => {
      record.orders.push([column, options]);
      return query;
    }),
    range: vi.fn((from: number, to: number) => {
      start = from;
      end = to;
      record.ranges.push([from, to]);
      return query;
    }),
    abortSignal: vi.fn(() => query),
    setHeader: vi.fn((name: string, value: string) => {
      record.headers.push([name, value]);
      return query;
    }),
    then: (resolve: (value: unknown) => unknown, reject: (error: unknown) => unknown) => {
      const failure = io.failures[key];
      if (failure) return Promise.resolve({ data: null, error: failure }).then(resolve, reject);
      if (type === "rpc") {
        const ids: Record<string, string> = {
          time_create_project: "project-new",
          time_create_direction: "direction-new",
          time_create_weekly_goal: "goal-new",
        };
        const data = ids[key] ?? null;
        return Promise.resolve({ data, error: null }).then(resolve, reject);
      }
      const rows = io.rows[key];
      const data = rows === null ? null : (rows ?? []).slice(start, end + 1);
      return Promise.resolve({ data, error: null }).then(resolve, reject);
    },
  };
  return { query, record };
}

function setup() {
  const cache = new QueryClient({
    defaultOptions: { queries: { retry: false }, mutations: { retry: false } },
  });
  const wrapper = ({ children }: { children: ReactNode }) => (
    <QueryClientProvider client={cache}>{children}</QueryClientProvider>
  );
  return { cache, wrapper };
}

beforeEach(() => {
  io.userId = "user-a";
  io.rows = {
    time_projects: [{ id: "p", name: "Project", number: 1, revision: 1 }],
    time_directions: [{ id: "d", project_id: "p", name: "Direction", revision: 1 }],
    time_weekly_goals: [{ id: "g", project_id: "p", title: "Goal", revision: 1 }],
    time_project_teams: [{ project_id: "p", team_id: "t" }],
  };
  io.failures = {};
  io.from.mockReset().mockImplementation((table: string) => builder(table, "table").query);
  io.rpc.mockReset().mockImplementation((name: string, args: unknown) => {
    const item = builder(name, "rpc", name);
    item.record.args = args;
    return item.query;
  });
  io.authorization.mockClear();
});

describe("Time catalog query", () => {
  it("loads each workspace table with stable ordering and the active session token", async () => {
    const { wrapper } = setup();
    const { result } = renderHook(() => useTimeCatalog("workspace-a"), { wrapper });
    await waitFor(() => expect(result.current.isSuccess).toBe(true));
    expect(result.current.data).toEqual({
      projects: io.rows.time_projects,
      directions: io.rows.time_directions,
      goals: io.rows.time_weekly_goals,
      teams: io.rows.time_project_teams,
    });
    expect(io.from.mock.calls.map(([table]) => table).sort()).toEqual([
      "time_directions",
      "time_project_teams",
      "time_projects",
      "time_weekly_goals",
    ]);
    expect(io.authorization).toHaveBeenCalledWith(expect.anything(), "user-a");
  });

  it("does not read when signed out and keeps account caches separate", async () => {
    const { cache, wrapper } = setup();
    io.userId = null;
    const { result, rerender } = renderHook(() => useTimeCatalog("workspace-a"), { wrapper });
    expect(result.current.fetchStatus).toBe("idle");
    expect(io.from).not.toHaveBeenCalled();
    io.userId = "user-b";
    rerender();
    await waitFor(() => expect(result.current.isSuccess).toBe(true));
    expect(io.authorization).toHaveBeenCalledWith(expect.anything(), "user-b");
    expect(cache.getQueryData(["time-catalog", "user-b", "workspace-a"])).toBe(result.current.data);
    expect(cache.getQueryData(["time-catalog", null, "workspace-a"])).toBeUndefined();
  });

  it("reports a missing table response even when the database did not supply an error code", async () => {
    const { wrapper } = setup();
    io.rows.time_directions = null;

    const { result } = renderHook(() => useTimeCatalog("workspace-a"), { wrapper });

    await waitFor(() => expect(result.current.error).toBeInstanceOf(TimeCatalogError));
    expect(result.current.error).toMatchObject({ code: undefined });
  });

  it("continues pagination until a short page and surfaces database errors", async () => {
    const { wrapper } = setup();
    io.rows.time_projects = Array.from({ length: 501 }, (_, index) => ({ id: `p-${index}` }));
    const { result } = renderHook(() => useTimeCatalog("workspace-a"), { wrapper });
    await waitFor(() => expect(result.current.data?.projects).toHaveLength(501));
    io.failures.time_projects = { code: "42501" };
    const failed = renderHook(() => useTimeCatalog("workspace-b"), { wrapper });
    await waitFor(() => expect(failed.result.current.isError).toBe(true));
    expect(failed.result.current.error).toBeInstanceOf(TimeCatalogError);
    expect((failed.result.current.error as TimeCatalogError).code).toBe("42501");
  });
});

describe("Time catalog mutations", () => {
  const cases: readonly (readonly [TimeCatalogAction, string, Record<string, unknown>])[] = [
    [
      { type: "createProject", name: "New", teamId: "team" },
      "time_create_project",
      { p_workspace_id: "workspace-a", p_name: "New", p_team_id: "team" },
    ],
    [
      { type: "createDirection", projectId: "p", name: "Child", parentId: "d" },
      "time_create_direction",
      { p_workspace_id: "workspace-a", p_project_id: "p", p_name: "Child", p_parent_id: "d" },
    ],
    [
      { type: "createGoal", projectId: "p", title: "Ship", weekStart: "2026-12-28" },
      "time_create_weekly_goal",
      {
        p_workspace_id: "workspace-a",
        p_project_id: "p",
        p_title: "Ship",
        p_week_start: "2026-12-28",
      },
    ],
    [
      { type: "edit", kind: "project", id: "p", revision: 4, patch: { name: "Renamed" } },
      "time_update_project",
      {
        p_workspace_id: "workspace-a",
        p_project_id: "p",
        p_expected_revision: 4,
        p_patch: { name: "Renamed" },
      },
    ],
    [
      { type: "edit", kind: "direction", id: "d", revision: 2, patch: { name: "Moved" } },
      "time_update_direction",
      {
        p_workspace_id: "workspace-a",
        p_direction_id: "d",
        p_expected_revision: 2,
        p_patch: { name: "Moved" },
      },
    ],
    [
      { type: "edit", kind: "goal", id: "g", revision: 3, patch: { completed: true } },
      "time_update_weekly_goal",
      {
        p_workspace_id: "workspace-a",
        p_goal_id: "g",
        p_expected_revision: 3,
        p_patch: { completed: true },
      },
    ],
    [
      {
        type: "moveDirection",
        id: "d",
        revision: 5,
        projectId: "p2",
        parentId: "d2",
        beforeId: "d3",
      },
      "time_move_direction",
      {
        p_workspace_id: "workspace-a",
        p_direction_id: "d",
        p_expected_revision: 5,
        p_project_id: "p2",
        p_parent_id: "d2",
        p_before_id: "d3",
      },
    ],
    [
      { type: "reorder", kind: "project", id: "p", revision: 6, beforeId: "p2" },
      "time_reorder_project",
      {
        p_workspace_id: "workspace-a",
        p_project_id: "p",
        p_expected_revision: 6,
        p_before_id: "p2",
      },
    ],
    [
      { type: "reorder", kind: "goal", id: "g", revision: 7 },
      "time_reorder_weekly_goal",
      {
        p_workspace_id: "workspace-a",
        p_goal_id: "g",
        p_expected_revision: 7,
        p_before_id: undefined,
      },
    ],
    [
      { type: "trash", kind: "project", id: "p", revision: 8, keepTasks: false },
      "time_trash_catalog_with_options",
      {
        p_workspace_id: "workspace-a",
        p_id: "p",
        p_kind: "project",
        p_expected_revision: 8,
        p_keep_tasks: false,
      },
    ],
    [
      { type: "undoTrash", kind: "direction", id: "d", revision: 9 },
      "time_restore_trash_item",
      {
        p_workspace_id: "workspace-a",
        p_id: "d",
        p_kind: "direction",
        p_expected_revision: 9,
        p_mode: "undo",
      },
    ],
    ...(["trash", "restore", "purge"] as const).map(
      (type) =>
        [
          { type, kind: "goal", id: "g", revision: 8 },
          `time_${type}_catalog_item`,
          { p_workspace_id: "workspace-a", p_id: "g", p_kind: "goal", p_expected_revision: 8 },
        ] as const,
    ),
  ];
  it.each(cases)("routes %j to its scoped RPC", async (action, name, args) => {
    const { wrapper } = setup();
    const { result } = renderHook(() => useTimeCatalogMutation("workspace-a"), { wrapper });
    expect(await result.current.mutateAsync(action)).toBe(
      action.type === "createProject" ? "project-new" : undefined,
    );
    expect(io.rpc).toHaveBeenCalledWith(name, args);
    expect(io.authorization).toHaveBeenCalledWith(expect.anything(), "user-a");
    await waitFor(() => expect(result.current.isSuccess).toBe(true));
  });

  it("invalidates after success and conflict, but preserves the cache for other errors", async () => {
    const { wrapper, cache } = setup();
    const invalidate = vi.spyOn(cache, "invalidateQueries");
    const { result } = renderHook(() => useTimeCatalogMutation("workspace-a"), { wrapper });
    const action = {
      type: "edit",
      kind: "project",
      id: "p",
      revision: 1,
      patch: { name: "Name" },
    } as const;
    await result.current.mutateAsync(action);
    expect(invalidate).toHaveBeenCalledOnce();
    expect(cache.getMutationCache().getAll()[0].options.mutationKey).toEqual([
      "time-catalog",
      "user-a",
      "workspace-a",
    ]);
    io.failures.time_update_project = { code: "PT409" };
    await expect(result.current.mutateAsync(action)).rejects.toMatchObject({ code: "PT409" });
    expect(invalidate).toHaveBeenCalledTimes(2);
    io.failures.time_update_project = { code: "42501" };
    await expect(result.current.mutateAsync(action)).rejects.toMatchObject({ code: "42501" });
    expect(invalidate).toHaveBeenCalledTimes(2);
  });
});
