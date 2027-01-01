import React, { type ReactNode } from "react";
import { QueryClient, QueryClientProvider } from "@tanstack/react-query";
import { renderHook, waitFor } from "@testing-library/react";
import { beforeEach, describe, expect, it, vi } from "vitest";
import {
  TimeTaskError,
  useTimeTaskDetail,
  useTimeTaskMutation,
  useTimeTaskReference,
  useTimeTasks,
  type TimeTaskAction,
} from "./use-time-tasks";

const io = vi.hoisted(() => ({
  userId: "user-a" as string | null,
  sessionUserId: "user-a" as string | null,
  rows: {} as Record<string, unknown[] | null>,
  failures: {} as Record<string, { code: string }>,
  from: vi.fn(),
  rpc: vi.fn(),
  authorization: vi.fn(async (_db: unknown, userId: string | null) => {
    if (!io.sessionUserId || io.sessionUserId !== userId) throw new Error("Time request failed");
    return `Bearer session-${io.sessionUserId}`;
  }),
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
    selects: [] as string[],
    filters: [] as unknown[],
    orders: [] as unknown[],
    ranges: [] as unknown[],
    headers: [] as unknown[],
  };
  const query = {
    select: vi.fn((columns: string) => {
      record.selects.push(columns);
      return query;
    }),
    eq: vi.fn((column: string, value: unknown) => {
      record.filters.push([column, value]);
      return query;
    }),
    is: vi.fn((column: string, value: unknown) => {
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
    maybeSingle: vi.fn(async () => ({
      data: io.rows[key]?.[0] ?? null,
      error: io.failures[key] ?? null,
    })),
    then: (resolve: (value: unknown) => unknown, reject: (error: unknown) => unknown) => {
      const failure = io.failures[key];
      if (failure) return Promise.resolve({ data: null, error: failure }).then(resolve, reject);
      if (type === "rpc")
        return Promise.resolve({ data: io.rows[key]?.[0] ?? "created-id", error: null }).then(
          resolve,
          reject,
        );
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
  io.sessionUserId = "user-a";
  io.rows = {
    time_tasks: [{ id: "task-a", team_id: "team-a", title: "Task", revision: 2 }],
    time_task_identifiers: [{ task_id: "task-a", identifier: "TTA-1", is_current: true }],
    time_workflow_states: [{ id: "todo", team_id: "team-a", type: "unstarted" }],
    time_teams: [{ id: "team-a", estimate_unit: "hours" }],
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

describe("Time task reads", () => {
  it("loads list, identifiers, states, and teams under the current session", async () => {
    const { wrapper } = setup();
    const { result } = renderHook(() => useTimeTasks("workspace-a"), { wrapper });
    await waitFor(() => expect(result.current.isSuccess).toBe(true));
    expect(result.current.data).toEqual({
      tasks: io.rows.time_tasks,
      identifiers: io.rows.time_task_identifiers,
      states: io.rows.time_workflow_states,
      teams: io.rows.time_teams,
    });
    expect(io.from.mock.calls.map(([table]) => table).sort()).toEqual([
      "time_task_identifiers",
      "time_tasks",
      "time_teams",
      "time_workflow_states",
    ]);
    expect(io.authorization).toHaveBeenCalledWith(expect.anything(), "user-a");
    expect(io.from.mock.calls).toHaveLength(4);
  });

  it("does not read while signed out and uses the next account after sign-in", async () => {
    const { wrapper } = setup();
    io.userId = null;
    io.sessionUserId = null;
    const { result, rerender } = renderHook(() => useTimeTasks("workspace-a"), { wrapper });
    expect(result.current.fetchStatus).toBe("idle");
    expect(io.from).not.toHaveBeenCalled();
    io.userId = "user-b";
    io.sessionUserId = "user-b";
    rerender();
    await waitFor(() => expect(result.current.isSuccess).toBe(true));
    expect(io.authorization).toHaveBeenCalledWith(expect.anything(), "user-b");
  });

  it("loads full detail separately and resolves only an exact task reference", async () => {
    const { wrapper } = setup();
    const detail = renderHook(() => useTimeTaskDetail("workspace-a", "task-a"), { wrapper });
    await waitFor(() => expect(detail.result.current.isSuccess).toBe(true));
    expect(io.from).toHaveBeenCalledWith("time_tasks");
    const reference = renderHook(() => useTimeTaskReference("workspace-a", " tta-1 "), { wrapper });
    await waitFor(() => expect(reference.result.current.isSuccess).toBe(true));
    expect(io.rpc).toHaveBeenCalledWith("time_find_task", {
      p_workspace_id: "workspace-a",
      p_reference: "TTA-1",
    });
    const invalid = renderHook(() => useTimeTaskReference("workspace-a", "Task"), { wrapper });
    expect(invalid.result.current.fetchStatus).toBe("idle");
    expect(io.rpc).toHaveBeenCalledTimes(1);
  });

  it("loads every row across the exact page boundary and rejects absent data", async () => {
    const { cache, wrapper } = setup();
    io.rows.time_tasks = Array.from({ length: 501 }, (_, index) => ({ id: `task-${index}` }));
    const first = renderHook(() => useTimeTasks("workspace-a"), { wrapper });

    await waitFor(() => expect(first.result.current.data?.tasks).toEqual(io.rows.time_tasks));
    expect(cache.getQueryData(["time-tasks", "user-a", "workspace-a", "list"])).toBe(
      first.result.current.data,
    );
    const ranges = io.from.mock.results.flatMap(({ value }, index) =>
      io.from.mock.calls[index]?.[0] === "time_tasks" ? value.range.mock.calls : [],
    );
    expect(ranges).toEqual([
      [0, 499],
      [500, 999],
    ]);

    io.rows.time_tasks = null;
    const absent = renderHook(() => useTimeTasks("workspace-b"), { wrapper });
    await waitFor(() => expect(absent.result.current.error).toBeInstanceOf(TimeTaskError));
  });

  it("keys task detail by the authenticated account, workspace and task, and reports read errors", async () => {
    const { wrapper, cache } = setup();
    io.userId = null;
    const { result, rerender } = renderHook(
      (taskId: string | undefined) => useTimeTaskDetail("workspace-a", taskId),
      { initialProps: "task-a" as string | undefined, wrapper },
    );
    expect(result.current.fetchStatus).toBe("idle");
    io.userId = "user-a";
    rerender(undefined);
    expect(result.current.fetchStatus).toBe("idle");
    expect(io.from).not.toHaveBeenCalled();

    io.failures.time_tasks = { code: "42501" };
    rerender("task-a");
    await waitFor(() => expect(result.current.error).toMatchObject({ code: "42501" }));
    expect(io.from).toHaveBeenCalledTimes(1);
    expect(
      cache.getQueryState(["time-tasks", "user-a", "workspace-a", "detail", "task-a"])?.status,
    ).toBe("error");
  });

  it.each([
    [" ak-1 ", "AK-1"],
    ["OPSZX-123", "OPSZX-123"],
    ["12345678-9abc-4def-8123-456789abcdef", "12345678-9ABC-4DEF-8123-456789ABCDEF"],
  ])(
    "normalizes exact references %s without mixing their cache entries",
    async (input, reference) => {
      const { wrapper, cache } = setup();
      const finder = renderHook(() => useTimeTaskReference("workspace-a", input), { wrapper });
      await waitFor(() => expect(finder.result.current.isSuccess).toBe(true));
      expect(io.rpc).toHaveBeenCalledExactlyOnceWith("time_find_task", {
        p_workspace_id: "workspace-a",
        p_reference: reference,
      });
      expect(
        cache.getQueryData(["time-tasks", "user-a", "workspace-a", "reference", reference]),
      ).toBe(finder.result.current.data);
    },
  );

  it.each([
    "prefix TOO-1",
    "TOO-1 suffix",
    "X-1",
    "TOOLONG-1",
    "TOO-0",
    "TOO-",
    "1234567-9abc-4def-8123-456789abcdef",
    "12345678-9abx-4def-8123-456789abcdef",
    "12345678-9abc-4def-8123-456789abcde",
  ])("does not fetch an inexact reference %s", (input) => {
    const { wrapper } = setup();
    const { result } = renderHook(() => useTimeTaskReference("workspace-a", input), { wrapper });

    expect(result.current.fetchStatus).toBe("idle");
    expect(io.rpc).not.toHaveBeenCalled();
  });

  it("reports reference lookup errors without retrying", async () => {
    const { wrapper } = setup();
    io.failures.time_find_task = { code: "42501" };
    const { result } = renderHook(() => useTimeTaskReference("workspace-a", "OPS-8"), { wrapper });

    await waitFor(() => expect(result.current.error).toMatchObject({ code: "42501" }));
    expect(io.rpc).toHaveBeenCalledTimes(1);
  });

  it("surfaces database read errors with their SQLSTATE", async () => {
    const { wrapper } = setup();
    io.failures.time_tasks = { code: "42501" };
    const { result } = renderHook(() => useTimeTasks("workspace-a"), { wrapper });
    await waitFor(() => expect(result.current.isError).toBe(true));
    expect(result.current.error).toBeInstanceOf(TimeTaskError);
    expect((result.current.error as TimeTaskError).code).toBe("42501");
  });
});

describe("Time task mutations", () => {
  const cases: readonly (readonly [TimeTaskAction, string, Record<string, unknown>])[] = [
    [
      {
        type: "create",
        teamId: "team-a",
        title: "New task",
        requestId: "request-1",
        fields: { priority: 2 },
      },
      "time_create_task",
      {
        p_workspace_id: "workspace-a",
        p_team_id: "team-a",
        p_title: "New task",
        p_request_id: "request-1",
        p_fields: { priority: 2 },
      },
    ],
    [
      { type: "update", id: "task-a", revision: 3, patch: { title: "Updated", state_id: "done" } },
      "time_update_task",
      {
        p_workspace_id: "workspace-a",
        p_task_id: "task-a",
        p_expected_revision: 3,
        p_patch: { title: "Updated", state_id: "done" },
      },
    ],
  ];

  it.each(cases)("routes %j to its task RPC", async (action, name, args) => {
    const { wrapper } = setup();
    const { result } = renderHook(() => useTimeTaskMutation("workspace-a"), { wrapper });
    await result.current.mutateAsync(action);
    expect(io.rpc).toHaveBeenCalledWith(name, args);
    expect(io.authorization).toHaveBeenCalledWith(expect.anything(), "user-a");
    await waitFor(() => expect(result.current.isSuccess).toBe(true));
  });

  it("rejects a denied task creation and invalidates only the affected workspace data", async () => {
    const { wrapper, cache } = setup();
    const local = ["time-tasks", "user-a", "workspace-a", "list"];
    const remote = ["time-tasks", "user-a", "workspace-b", "list"];
    const catalog = ["time-catalog", "user-a", "workspace-a", "projects"];
    for (const key of [local, remote, catalog]) cache.setQueryData(key, []);
    io.failures.time_create_task = { code: "42501" };
    const { result } = renderHook(() => useTimeTaskMutation("workspace-a"), { wrapper });

    await expect(result.current.mutateAsync(cases[0][0])).rejects.toMatchObject({
      code: "42501",
    });
    expect(cache.getQueryState(local)?.isInvalidated).toBe(true);
    expect(cache.getQueryState(remote)?.isInvalidated).toBe(false);
    expect(cache.getQueryState(catalog)?.isInvalidated).toBe(false);
    expect(io.rpc).toHaveBeenCalledTimes(1);
  });

  const linkedCreate = {
    type: "create",
    teamId: "team-a",
    title: "Project task",
    requestId: "project-request",
    fields: { project_id: "project-a", direction_id: "direction-a" },
    requireLinkedProjectTeam: true,
  } satisfies TimeTaskAction;

  it("requires a linked team for project quick creation and refreshes the catalog on conflict", async () => {
    const { wrapper, cache } = setup();
    const tasks = ["time-tasks", "user-a", "workspace-a", "list"];
    const local = ["time-catalog", "user-a", "workspace-a", "projects"];
    const remote = ["time-catalog", "user-a", "workspace-b", "projects"];
    for (const key of [tasks, local, remote]) cache.setQueryData(key, []);
    io.failures.time_create_task = { code: "PT409" };
    const { result } = renderHook(() => useTimeTaskMutation("workspace-a"), { wrapper });

    await expect(result.current.mutateAsync(linkedCreate)).rejects.toMatchObject({ code: "PT409" });

    expect(io.rpc).toHaveBeenCalledWith("time_create_task", {
      p_workspace_id: "workspace-a",
      p_team_id: "team-a",
      p_title: "Project task",
      p_request_id: "project-request",
      p_fields: {
        project_id: "project-a",
        direction_id: "direction-a",
        require_linked_project_team: true,
      },
    });
    expect(cache.getQueryState(tasks)?.isInvalidated).toBe(true);
    expect(cache.getQueryState(local)?.isInvalidated).toBe(true);
    expect(cache.getQueryState(remote)?.isInvalidated).toBe(false);
  });

  it.each([
    ["an ordinary create conflict", "PT409", cases[0][0]],
    ["a task edit conflict", "PT409", cases[1][0]],
    ["a linked create denial", "42501", linkedCreate],
  ] as const)(
    "refreshes tasks without invalidating the catalog for %s",
    async (_reason, code, action) => {
      const { wrapper, cache } = setup();
      const tasks = ["time-tasks", "user-a", "workspace-a", "list"];
      const catalog = ["time-catalog", "user-a", "workspace-a", "projects"];
      for (const key of [tasks, catalog]) cache.setQueryData(key, []);
      io.failures[action.type === "create" ? "time_create_task" : "time_update_task"] = { code };
      const { result } = renderHook(() => useTimeTaskMutation("workspace-a"), { wrapper });

      await expect(result.current.mutateAsync(action)).rejects.toMatchObject({ code });
      expect(cache.getQueryState(tasks)?.isInvalidated).toBe(true);
      expect(cache.getQueryState(catalog)?.isInvalidated).toBe(false);
    },
  );

  it("does not send a request when signed out and refetches only on a conflict or denial", async () => {
    const { wrapper, cache } = setup();
    const invalidate = vi.spyOn(cache, "invalidateQueries");
    io.userId = null;
    const disabled = renderHook(() => useTimeTaskMutation("workspace-a"), { wrapper });
    await expect(
      disabled.result.current.mutateAsync({
        type: "create",
        teamId: "team-a",
        title: "No session",
        requestId: "request-2",
      }),
    ).rejects.toThrow("Time request failed");
    expect(io.rpc).not.toHaveBeenCalled();
    io.userId = "user-a";
    io.sessionUserId = "user-a";
    const { result } = renderHook(() => useTimeTaskMutation("workspace-a"), { wrapper });
    io.failures.time_update_task = { code: "PT409" };
    await expect(
      result.current.mutateAsync({
        type: "update",
        id: "task-a",
        revision: 1,
        patch: { title: "Stale" },
      }),
    ).rejects.toMatchObject({ code: "PT409" });
    expect(invalidate).toHaveBeenCalled();
    io.failures.time_update_task = { code: "22023" };
    invalidate.mockClear();
    await expect(
      result.current.mutateAsync({
        type: "update",
        id: "task-a",
        revision: 1,
        patch: { title: "Invalid" },
      }),
    ).rejects.toMatchObject({ code: "22023" });
    expect(invalidate).not.toHaveBeenCalled();
  });

  it("invalidates matching workspace task and catalog data without touching other caches", async () => {
    const { wrapper, cache } = setup();
    const currentTask = ["time-tasks", "user-a", "workspace-a", "list"];
    const currentCatalog = ["time-catalog", "user-a", "workspace-a", "projects"];
    const otherWorkspace = ["time-tasks", "user-a", "workspace-b", "list"];
    const otherAccount = ["time-tasks", "user-b", "workspace-a", "list"];
    for (const key of [currentTask, currentCatalog, otherWorkspace, otherAccount]) {
      cache.setQueryData(key, { marker: key });
    }
    const { result } = renderHook(() => useTimeTaskMutation("workspace-a"), { wrapper });
    await result.current.mutateAsync({
      type: "create",
      teamId: "team-a",
      title: "Scoped task",
      requestId: "request-scoped",
    });
    expect(cache.getQueryState(currentTask)?.isInvalidated).toBe(true);
    expect(cache.getQueryState(currentCatalog)?.isInvalidated).toBe(true);
    expect(cache.getQueryState(otherWorkspace)?.isInvalidated).toBe(false);
    expect(cache.getQueryState(otherAccount)?.isInvalidated).toBe(false);
    expect(cache.getMutationCache().getAll()[0].options.mutationKey).toEqual([
      "time-tasks",
      "user-a",
      "workspace-a",
    ]);
  });
});
