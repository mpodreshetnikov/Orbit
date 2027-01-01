import React, { type ReactNode } from "react";
import { QueryClient, QueryClientProvider } from "@tanstack/react-query";
import { renderHook, waitFor } from "@testing-library/react";
import { beforeEach, describe, expect, it, vi } from "vitest";
import { TimeTaskError } from "./use-time-tasks";
import {
  useTimeTaskFeatureMutation,
  useTimeTaskFeatures,
  type TaskFeatureAction,
} from "./use-time-task-features";

const io = vi.hoisted(() => ({
  userId: "user-a" as string | null,
  sessionUserId: "user-a" as string | null,
  rows: {} as Record<string, unknown[] | null>,
  failures: {} as Record<string, { code: string }>,
  from: vi.fn(),
  rpc: vi.fn(),
  authorization: vi.fn(async (_db: unknown, userId: string | null) => {
    if (!userId || userId !== io.sessionUserId) throw new Error("Time request failed");
    return `Bearer session-${userId}`;
  }),
}));

vi.mock("@/lib/supabase", () => ({ createClient: () => ({ from: io.from, rpc: io.rpc }) }));
vi.mock("@/hooks/use-time-workspace", () => ({
  authorization: io.authorization,
  useTimeUserId: () => io.userId,
}));

function builder(key: string, type: "table" | "rpc") {
  let start = 0;
  let end = Number.POSITIVE_INFINITY;
  const record = {
    key,
    type,
    filters: [] as unknown[],
    ranges: [] as unknown[],
    headers: [] as unknown[],
  };
  const query = {
    select: vi.fn(() => query),
    eq: vi.fn((column: string, value: unknown) => {
      record.filters.push([column, value]);
      return query;
    }),
    order: vi.fn(() => query),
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
      const error = io.failures[key];
      if (error) return Promise.resolve({ data: null, error }).then(resolve, reject);
      if (type === "rpc")
        return Promise.resolve({ data: io.rows[key]?.[0] ?? "receipt-1", error: null }).then(
          resolve,
          reject,
        );
      const rows = io.rows[key];
      return Promise.resolve({
        data: rows === null ? null : (rows ?? []).slice(start, end + 1),
        error: null,
      }).then(resolve, reject);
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
    time_labels: [{ id: "label-a", name: "Urgent", team_id: null }],
    time_task_labels: [{ task_id: "task-a", label_id: "label-a" }],
    time_task_relations: [
      { id: "relation-a", task_id: "task-a", related_task_id: "task-b", type: "blocks" },
    ],
  };
  io.failures = {};
  io.from.mockReset().mockImplementation((table: string) => builder(table, "table").query);
  io.rpc.mockReset().mockImplementation((name: string) => builder(name, "rpc").query);
  io.authorization.mockClear();
});

describe("Time task feature reads", () => {
  it("loads labels, task assignments, and relations for the current authorized workspace", async () => {
    const { wrapper } = setup();
    const { result } = renderHook(() => useTimeTaskFeatures("workspace-a"), { wrapper });
    await waitFor(() => expect(result.current.isSuccess).toBe(true));
    expect(result.current.data).toEqual({
      labels: io.rows.time_labels,
      assignments: io.rows.time_task_labels,
      relations: io.rows.time_task_relations,
    });
    expect(io.from.mock.calls.map(([table]) => table).sort()).toEqual([
      "time_labels",
      "time_task_labels",
      "time_task_relations",
    ]);
    expect(io.authorization).toHaveBeenCalledWith(expect.anything(), "user-a");
  });

  it("does not query without a user and returns the database code on failure", async () => {
    const { wrapper } = setup();
    io.userId = null;
    const disabled = renderHook(() => useTimeTaskFeatures("workspace-a"), { wrapper });
    expect(disabled.result.current.fetchStatus).toBe("idle");
    expect(io.from).not.toHaveBeenCalled();
    io.userId = "user-a";
    io.sessionUserId = "user-a";
    io.failures.time_task_relations = { code: "42501" };
    const failed = renderHook(() => useTimeTaskFeatures("workspace-b"), { wrapper });
    await waitFor(() => expect(failed.result.current.isError).toBe(true));
    expect(failed.result.current.error).toBeInstanceOf(TimeTaskError);
    expect((failed.result.current.error as TimeTaskError).code).toBe("42501");
  });

  it("reads consecutive feature pages into the scoped features cache", async () => {
    const { cache, wrapper } = setup();
    io.rows.time_labels = Array.from({ length: 501 }, (_, index) => ({ id: `label-${index}` }));
    const { result } = renderHook(() => useTimeTaskFeatures("workspace-a"), { wrapper });

    await waitFor(() => expect(result.current.data?.labels).toEqual(io.rows.time_labels));
    const ranges = io.from.mock.results.flatMap(({ value }, index) =>
      io.from.mock.calls[index]?.[0] === "time_labels" ? value.range.mock.calls : [],
    );
    expect(ranges).toEqual([
      [0, 499],
      [500, 999],
    ]);
    expect(cache.getQueryData(["time-tasks", "user-a", "workspace-a", "features"])).toBe(
      result.current.data,
    );
  });

  it("does not treat a missing feature table response as an empty page", async () => {
    const { wrapper } = setup();
    io.rows.time_task_relations = null;
    const { result } = renderHook(() => useTimeTaskFeatures("workspace-a"), { wrapper });
    await waitFor(() => expect(result.current.error).toBeInstanceOf(TimeTaskError));
  });
});

describe("Time task feature mutations", () => {
  const cases: readonly (readonly [TaskFeatureAction, string, Record<string, unknown>])[] = [
    [
      {
        type: "createLabel",
        name: "Urgent",
        color: "#AA1100",
        teamId: "team-a",
        parentId: "group-a",
        group: false,
      },
      "time_create_label",
      {
        p_workspace_id: "workspace-a",
        p_name: "Urgent",
        p_color: "#AA1100",
        p_team_id: "team-a",
        p_parent_label_id: "group-a",
        p_is_group: false,
      },
    ],
    [
      { type: "archiveLabel", labelId: "label-a", revision: 3, archived: true },
      "time_update_label",
      {
        p_workspace_id: "workspace-a",
        p_label_id: "label-a",
        p_expected_revision: 3,
        p_patch: { archived: true },
      },
    ],
    [
      { type: "setLabel", taskId: "task-a", revision: 4, labelId: "label-a", assigned: true },
      "time_set_task_label",
      {
        p_workspace_id: "workspace-a",
        p_task_id: "task-a",
        p_expected_revision: 4,
        p_label_id: "label-a",
        p_assigned: true,
      },
    ],
    [
      {
        type: "addRelation",
        taskId: "task-a",
        revision: 5,
        relatedId: "task-b",
        relation: "blocks",
      },
      "time_add_task_relation",
      {
        p_workspace_id: "workspace-a",
        p_task_id: "task-a",
        p_expected_revision: 5,
        p_related_task_id: "task-b",
        p_type: "blocks",
      },
    ],
    [
      { type: "removeRelation", taskId: "task-b", revision: 2, relationId: "relation-a" },
      "time_remove_task_relation",
      {
        p_workspace_id: "workspace-a",
        p_task_id: "task-b",
        p_expected_revision: 2,
        p_relation_id: "relation-a",
      },
    ],
    [
      { type: "complete", taskId: "task-a", revision: 6, stateId: "done", mode: "parent" },
      "time_complete_task",
      {
        p_workspace_id: "workspace-a",
        p_task_id: "task-a",
        p_expected_revision: 6,
        p_state_id: "done",
        p_mode: "parent",
      },
    ],
    [
      { type: "undoCompletion", completionId: "receipt-a" },
      "time_undo_task_completion",
      { p_workspace_id: "workspace-a", p_completion_id: "receipt-a" },
    ],
  ];

  it.each(cases)(
    "routes %j to its feature RPC with scoped arguments",
    async (action, name, args) => {
      const { wrapper } = setup();
      const { result } = renderHook(() => useTimeTaskFeatureMutation("workspace-a"), { wrapper });
      await result.current.mutateAsync(action);
      expect(io.rpc).toHaveBeenCalledWith(name, args);
      expect(io.authorization).toHaveBeenCalledWith(expect.anything(), "user-a");
      await waitFor(() => expect(result.current.isSuccess).toBe(true));
    },
  );

  it("returns completion receipts and refreshes only matching account/workspace queries", async () => {
    const { wrapper, cache } = setup();
    const liveTasks = ["time-tasks", "user-a", "workspace-a", "list"];
    const liveCatalog = ["time-catalog", "user-a", "workspace-a", "projects"];
    const otherWorkspace = ["time-tasks", "user-a", "workspace-b", "list"];
    const otherUser = ["time-tasks", "user-b", "workspace-a", "list"];
    for (const key of [liveTasks, liveCatalog, otherWorkspace, otherUser])
      cache.setQueryData(key, { key });
    const { result } = renderHook(() => useTimeTaskFeatureMutation("workspace-a"), { wrapper });
    const receipt = await result.current.mutateAsync({
      type: "complete",
      taskId: "task-a",
      revision: 1,
      stateId: "done",
      mode: "all",
    });
    expect(receipt).toBe("receipt-1");
    expect(cache.getQueryState(liveTasks)?.isInvalidated).toBe(true);
    expect(cache.getQueryState(liveCatalog)?.isInvalidated).toBe(true);
    expect(cache.getQueryState(otherWorkspace)?.isInvalidated).toBe(false);
    expect(cache.getQueryState(otherUser)?.isInvalidated).toBe(false);
  });

  it("ignores a non-string RPC receipt and records the scoped feature mutation key", async () => {
    const { cache, wrapper } = setup();
    io.rows.time_complete_task = [{ unexpected: "receipt" }];
    const { result } = renderHook(() => useTimeTaskFeatureMutation("workspace-a"), { wrapper });

    await expect(
      result.current.mutateAsync({
        type: "complete",
        taskId: "task-a",
        revision: 1,
        stateId: "done",
        mode: "all",
      }),
    ).resolves.toBeNull();
    expect(cache.getMutationCache().getAll()[0].options.mutationKey).toEqual([
      "time-tasks",
      "user-a",
      "workspace-a",
      "features",
    ]);
  });

  it("refetches task data on permission, stale, and family-choice errors, but not input errors", async () => {
    const { wrapper, cache } = setup();
    const key = ["time-tasks", "user-a", "workspace-a", "list"];
    cache.setQueryData(key, { marker: "task cache" });
    const { result } = renderHook(() => useTimeTaskFeatureMutation("workspace-a"), { wrapper });
    for (const code of ["PT409", "42501", "PT422"]) {
      io.failures.time_complete_task = { code };
      await expect(
        result.current.mutateAsync({
          type: "complete",
          taskId: "task-a",
          revision: 1,
          stateId: "done",
        }),
      ).rejects.toMatchObject({ code });
      expect(cache.getQueryState(key)?.isInvalidated).toBe(true);
      await cache.resetQueries({ queryKey: key });
    }
    io.failures.time_complete_task = { code: "22023" };
    await expect(
      result.current.mutateAsync({
        type: "complete",
        taskId: "task-a",
        revision: 1,
        stateId: "done",
      }),
    ).rejects.toMatchObject({ code: "22023" });
    expect(cache.getQueryState(key)?.isInvalidated).toBe(false);
  });
});
