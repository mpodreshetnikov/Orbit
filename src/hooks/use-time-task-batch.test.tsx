import React, { type ReactNode } from "react";
import { QueryClient, QueryClientProvider } from "@tanstack/react-query";
import { act, renderHook } from "@testing-library/react";
import { beforeEach, describe, expect, it, vi } from "vitest";
import { useTimeTaskBatch } from "./use-time-task-batch";
import { TimeTaskError } from "./use-time-tasks";

const io = vi.hoisted(() => ({ rpc: vi.fn(), setHeader: vi.fn() }));
vi.mock("@/lib/supabase", () => ({ createClient: () => ({ rpc: io.rpc }) }));
vi.mock("@/hooks/use-time-workspace", () => ({
  authorization: async () => "Bearer session-user",
  useTimeUserId: () => "user",
}));

const request = {
  items: [
    { task_id: "first", revision: 3 },
    { task_id: "second", revision: 9 },
  ],
  action: { type: "priority", priority: 2 },
} satisfies Parameters<ReturnType<typeof useTimeTaskBatch>["mutateAsync"]>[0];

function batch() {
  const cache = new QueryClient();
  const wrapper = ({ children }: { children: ReactNode }) => (
    <QueryClientProvider client={cache}>{children}</QueryClientProvider>
  );
  return { ...renderHook(() => useTimeTaskBatch("workspace"), { wrapper }), cache };
}

beforeEach(() => {
  io.rpc.mockReset().mockReturnValue({ setHeader: io.setHeader });
  io.setHeader.mockReset();
});

it("keeps per-row failures in the batch result and invalidates task, catalog and trash reads", async () => {
  const report = {
    group_id: "group-1",
    results: [
      { index: 0, status: "applied" },
      { index: 1, status: "failed", code: "stale_revision" },
    ],
  };
  io.setHeader.mockResolvedValue({ data: report, error: null });

  const { result, cache } = batch();
  const keys = ["time-tasks", "time-catalog", "time-trash"].map((key) => [
    key,
    "user",
    "workspace",
  ]);
  for (const key of [...keys, ["time-tasks", "other-user", "workspace"]])
    cache.setQueryData(key, []);
  await act(async () => {
    await expect(result.current.mutateAsync(request)).resolves.toEqual(report);
  });

  expect(io.rpc).toHaveBeenLastCalledWith("time_batch_tasks", {
    p_workspace_id: "workspace",
    p_items: [
      { task_id: "first", revision: 3 },
      { task_id: "second", revision: 9 },
    ],
    p_action: { type: "priority", priority: 2 },
  });
  expect(io.setHeader).toHaveBeenCalledWith("Authorization", "Bearer session-user");
  expect(keys.map((key) => cache.getQueryState(key)?.isInvalidated)).toEqual([true, true, true]);
  expect(cache.getQueryState(["time-tasks", "other-user", "workspace"])?.isInvalidated).toBe(false);

  io.setHeader.mockResolvedValue({ data: null, error: null });
  await act(async () => {
    await result.current.mutateAsync({ undo: "group-1" });
  });
  expect(io.rpc).toHaveBeenLastCalledWith("time_undo_task_batch", {
    p_workspace_id: "workspace",
    p_group_id: "group-1",
  });
});

describe("task batch result decoding", () => {
  const first = { index: 0, status: "applied" };
  const second = { index: 1, status: "skipped" };
  const report = { group_id: "group-1", results: [first, second] };

  it.each([
    ["no result", null],
    ["an array instead of a report", []],
    ["a scalar instead of a report", "group-1"],
    ["a missing group ID", { results: report.results }],
    ["an invalid group ID", { ...report, group_id: 7 }],
    ["missing results", { group_id: "group-1" }],
    ["a short result list", { ...report, results: [first] }],
    ["a missing result row", { ...report, results: [first, null] }],
    ["an array instead of a result row", { ...report, results: [first, [1, "skipped"]] }],
    ["a scalar instead of a result row", { ...report, results: [first, "skipped"] }],
    ["a non-numeric index", { ...report, results: [first, { ...second, index: "1" }] }],
    ["a fractional index", { ...report, results: [first, { ...second, index: 0.5 }] }],
    ["a negative index", { ...report, results: [first, { ...second, index: -1 }] }],
    ["an index just outside the batch", { ...report, results: [first, { ...second, index: 2 }] }],
    ["a duplicate index", { ...report, results: [first, { ...second, index: 0 }] }],
    ["an unsupported status", { ...report, results: [first, { ...second, status: "pending" }] }],
  ] as const)("rejects %s as a task batch error", async (_label, data) => {
    io.setHeader.mockResolvedValue({ data, error: null });
    const { result } = batch();

    await act(async () => {
      await expect(result.current.mutateAsync(request)).rejects.toBeInstanceOf(TimeTaskError);
    });
  });

  it("keeps row indices and recognized metadata even when results arrive out of order", async () => {
    io.setHeader.mockResolvedValue({
      error: null,
      data: {
        group_id: null,
        results: [
          { index: 1, status: "skipped", code: "already_applied", warning: "unrecognized" },
          { index: 0, status: "applied", code: 4, warning: "placement_reset" },
        ],
      },
    });
    const { result } = batch();

    await act(async () => {
      await expect(result.current.mutateAsync(request)).resolves.toEqual({
        group_id: null,
        results: [
          { index: 1, status: "skipped", code: "already_applied" },
          { index: 0, status: "applied", warning: "placement_reset" },
        ],
      });
    });
  });

  it.each([request, { undo: "group-1" }])(
    "preserves the RPC error and never retries %j",
    async (input) => {
      io.setHeader.mockResolvedValue({ data: report, error: { code: "PT409" } });
      const { cache, result } = batch();

      await act(async () => {
        await expect(result.current.mutateAsync(input)).rejects.toMatchObject({ code: "PT409" });
      });
      expect(io.rpc).toHaveBeenCalledTimes(1);
      expect(cache.getMutationCache().getAll()).toEqual([
        expect.objectContaining({
          options: expect.objectContaining({
            mutationKey: ["time-tasks", "user", "workspace", "batch"],
            retry: false,
          }),
        }),
      ]);
    },
  );
});
