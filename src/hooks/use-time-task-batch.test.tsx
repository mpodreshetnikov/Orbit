import React, { type ReactNode } from "react";
import { QueryClient, QueryClientProvider } from "@tanstack/react-query";
import { act, renderHook } from "@testing-library/react";
import { expect, it, vi } from "vitest";
import { useTimeTaskBatch } from "./use-time-task-batch";

const io = vi.hoisted(() => ({ rpc: vi.fn(), setHeader: vi.fn() }));
vi.mock("@/lib/supabase", () => ({ createClient: () => ({ rpc: io.rpc }) }));
vi.mock("@/hooks/use-time-workspace", () => ({
  authorization: async () => "Bearer session-user",
  useTimeUserId: () => "user",
}));

it("keeps per-row failures in the batch result and invalidates task, catalog and trash reads", async () => {
  const report = {
    group_id: "group-1",
    results: [
      { index: 0, status: "applied" },
      { index: 1, status: "failed", code: "stale_revision" },
    ],
  };
  io.rpc.mockReturnValue({ setHeader: io.setHeader });
  io.setHeader.mockResolvedValue({ data: report, error: null });

  const cache = new QueryClient();
  const keys = ["time-tasks", "time-catalog", "time-trash"].map((key) => [
    key,
    "user",
    "workspace",
  ]);
  for (const key of [...keys, ["time-tasks", "other-user", "workspace"]])
    cache.setQueryData(key, []);
  const wrapper = ({ children }: { children: ReactNode }) => (
    <QueryClientProvider client={cache}>{children}</QueryClientProvider>
  );
  const { result } = renderHook(() => useTimeTaskBatch("workspace"), { wrapper });
  await act(async () => {
    const response = await result.current.mutateAsync({
      items: [
        { task_id: "first", revision: 3 },
        { task_id: "second", revision: 9 },
      ],
      action: { type: "priority", priority: 2 },
    });
    expect(response).toEqual(report);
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
