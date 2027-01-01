import React, { type ReactNode } from "react";
import { QueryClient, QueryClientProvider } from "@tanstack/react-query";
import { act, renderHook, waitFor } from "@testing-library/react";
import { beforeEach, expect, it, vi } from "vitest";
import { useCatalogTrashPreview, useTimeTrash, useTimeTrashMutation } from "./use-time-trash";

const io = vi.hoisted(() => ({
  userId: "user-a",
  rpc: vi.fn(),
  setHeader: vi.fn(),
  range: vi.fn(),
}));

vi.mock("@/lib/supabase", () => ({ createClient: () => ({ rpc: io.rpc }) }));
vi.mock("@/hooks/use-time-workspace", () => ({
  authorization: async (_db: unknown, userId: string) => `Bearer fixture-session-${userId}`,
  useTimeUserId: () => io.userId,
}));

function setup() {
  const cache = new QueryClient();
  return {
    cache,
    wrapper: ({ children }: { children: ReactNode }) => (
      <QueryClientProvider client={cache}>{children}</QueryClientProvider>
    ),
  };
}

beforeEach(() => {
  io.userId = "user-a";
  io.range.mockReset().mockReturnThis();
  io.setHeader.mockReset();
  io.rpc.mockReset().mockImplementation(() => ({
    order: vi.fn().mockReturnThis(),
    range: io.range,
    abortSignal: vi.fn().mockReturnThis(),
    setHeader: io.setHeader,
  }));
});

it("keeps paged trash results in the current account and workspace cache", async () => {
  const first = Array.from({ length: 500 }, (_, index) => ({ id: `removed-${index}` }));
  const last = [{ id: "removed-500" }];
  io.setHeader
    .mockResolvedValueOnce({ data: first, error: null })
    .mockResolvedValueOnce({ data: last, error: null })
    .mockResolvedValueOnce({ data: [], error: null });
  const { cache, wrapper } = setup();
  const { result, rerender } = renderHook(() => useTimeTrash("workspace"), { wrapper });

  await waitFor(() => expect(result.current.data).toHaveLength(501));
  expect(io.range.mock.calls).toEqual([
    [0, 499],
    [500, 999],
  ]);
  expect(io.rpc).toHaveBeenCalledWith("time_list_trash", { p_workspace_id: "workspace" });
  expect(cache.getQueryData(["time-trash", "user-a", "workspace"])).toEqual([...first, ...last]);

  io.userId = "user-b";
  rerender();
  await waitFor(() => expect(result.current.data).toEqual([]));
  expect(io.setHeader).toHaveBeenLastCalledWith("Authorization", "Bearer fixture-session-user-b");
  expect(cache.getQueryData(["time-trash", "user-b", "workspace"])).toEqual([]);
});

it("loads a trash preview only after selection and keys it by item and revision", async () => {
  const preview = { directions: 1, goals: 2, tasks: 3, openTasks: 2 };
  io.setHeader.mockResolvedValue({ data: preview, error: null });
  const { cache, wrapper } = setup();
  const { result, rerender } = renderHook(
    (item: Parameters<typeof useCatalogTrashPreview>[1]) =>
      useCatalogTrashPreview("workspace", item),
    { initialProps: undefined, wrapper },
  );

  expect(result.current.fetchStatus).toBe("idle");
  expect(io.rpc).not.toHaveBeenCalled();
  const project = { kind: "project", id: "project-1", revision: 4 } as const;
  rerender(project);
  await waitFor(() => expect(result.current.data).toEqual(preview));
  expect(io.rpc).toHaveBeenCalledWith("time_preview_catalog_trash", {
    p_workspace_id: "workspace",
    p_kind: "project",
    p_id: "project-1",
    p_expected_revision: 4,
  });
  expect(cache.getQueryData(["time-trash", "user-a", "workspace", "preview", project])).toEqual(
    preview,
  );
});

it("keys restore and purge to the account and forwards their distinct parameters", async () => {
  io.setHeader.mockResolvedValue({ error: null });
  const { cache, wrapper } = setup();
  const { result } = renderHook(() => useTimeTrashMutation("workspace"), { wrapper });
  const item = { kind: "task", id: "task-1", revision: 7 } as const;

  await act(async () => {
    await result.current.mutateAsync({ ...item, type: "restore", mode: "bindings" });
    await result.current.mutateAsync({ ...item, type: "purge", count: 2 });
  });

  const target = {
    p_workspace_id: "workspace",
    p_kind: "task",
    p_id: "task-1",
    p_expected_revision: 7,
  };
  expect(io.rpc.mock.calls).toEqual([
    ["time_restore_trash_item", { ...target, p_mode: "bindings" }],
    ["time_purge_trash_item", { ...target, p_confirm_count: 2 }],
  ]);
  expect(cache.getMutationCache().getAll().at(-1)?.options.mutationKey).toEqual([
    "time-trash",
    "user-a",
    "workspace",
  ]);
});
