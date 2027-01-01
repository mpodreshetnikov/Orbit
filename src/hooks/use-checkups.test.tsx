import React from "react";
import { act, renderHook, waitFor } from "@testing-library/react";
import { beforeEach, describe, expect, it, vi } from "vitest";
import type { CheckupItemsFilters, UpdateCheckupCompletionInput } from "@/types";
import { createTestQueryClient, createTestQueryWrapper } from "../../test/utils/web/render";
import { createQueryBuilder } from "../../test/utils/web/supabase-query";

const { createClientMock } = vi.hoisted(() => ({
  createClientMock: vi.fn(),
}));

vi.mock("@/lib/supabase", () => ({
  createClient: createClientMock,
}));

function renderHookWithQueryClient<T>(hook: () => T) {
  const queryClient = createTestQueryClient();
  const wrapper = createTestQueryWrapper(queryClient);
  return {
    queryClient,
    ...renderHook(hook, { wrapper }),
  };
}

function checkupItemRow(overrides: Record<string, unknown> = {}) {
  return {
    id: "checkup-1",
    person_id: "person-1",
    title: "Blood test",
    category: "lab",
    schedule: { cadence: "yearly" },
    next_due_at: "2026-06-01",
    status: "active",
    reminder_days_before: [7, "bad", 1],
    planned_on: null,
    why_text: null,
    why_links: [{ type: "condition", id: "cond-1", label: "Condition 1" }],
    notes: null,
    created_at: "2026-01-01T00:00:00.000Z",
    updated_at: "2026-01-01T00:00:00.000Z",
    ...overrides,
  };
}

describe("use-checkups", () => {
  beforeEach(() => {
    createClientMock.mockReset();
  });

  it("filters checkup items by overdue window and condition id", async () => {
    const yesterday = new Date(Date.now() - 24 * 60 * 60 * 1000).toISOString().slice(0, 10);
    const tomorrow = new Date(Date.now() + 24 * 60 * 60 * 1000).toISOString().slice(0, 10);
    const builder = createQueryBuilder({
      data: [
        checkupItemRow({
          id: "overdue",
          next_due_at: yesterday,
          why_links: [{ type: "condition", id: "cond-1", label: "Condition 1" }],
        }),
        checkupItemRow({
          id: "upcoming",
          next_due_at: tomorrow,
          why_links: [{ type: "condition", id: "cond-2", label: "Condition 2" }],
        }),
      ],
      error: null,
    });
    createClientMock.mockReturnValue({
      from: vi.fn(() => builder),
    });

    const { useCheckupItems } = await import("./use-checkups");
    const { result } = renderHookWithQueryClient(() =>
      useCheckupItems("person-1", {
        dueWindow: "overdue",
        conditionId: "cond-1",
      } as CheckupItemsFilters),
    );

    await waitFor(() => expect(result.current.isSuccess).toBe(true));
    expect(result.current.data?.map((i) => i.id)).toEqual(["overdue"]);
    expect(result.current.data?.[0].reminder_days_before).toEqual([7, 1]);
  });

  it("returns null when single checkup item is missing", async () => {
    const builder = createQueryBuilder({
      data: null,
      error: { code: "PGRST116", message: "not found" },
    });
    createClientMock.mockReturnValue({
      from: vi.fn(() => builder),
    });

    const { useCheckupItem } = await import("./use-checkups");
    const { result } = renderHookWithQueryClient(() => useCheckupItem("missing"));

    await waitFor(() => expect(result.current.isSuccess).toBe(true));
    expect(result.current.data).toBeNull();
  });

  it("loads completions and checkups for a condition", async () => {
    const fromBuilder = createQueryBuilder({
      data: [
        {
          id: "completion-1",
          checkup_item_id: "checkup-1",
          done_at: "2026-01-01",
          note: "ok",
          evidence_record_id: null,
          created_at: "2026-01-01T00:00:00.000Z",
        },
      ],
      error: null,
    });
    const rpc = vi.fn().mockResolvedValue({
      data: [checkupItemRow()],
      error: null,
    });
    createClientMock.mockReturnValue({
      from: vi.fn(() => fromBuilder),
      rpc,
    });

    const { useCheckupCompletions, useCheckupsForCondition } = await import("./use-checkups");

    const completions = renderHookWithQueryClient(() => useCheckupCompletions("checkup-1"));
    const forCondition = renderHookWithQueryClient(() => useCheckupsForCondition("cond-1"));

    await waitFor(() => expect(completions.result.current.isSuccess).toBe(true));
    await waitFor(() => expect(forCondition.result.current.isSuccess).toBe(true));

    expect(completions.queryClient.getQueryData(["checkup-completions", "checkup-1"])).toEqual(
      completions.result.current.data,
    );
    expect(
      forCondition.queryClient.getQueryData(["checkups-for-condition", "cond-1"]),
    ).toMatchObject([{ id: "checkup-1" }]);
    expect(completions.result.current.data?.[0]).toEqual(
      expect.objectContaining({
        id: "completion-1",
        checkup_item_id: "checkup-1",
      }),
    );
    expect(rpc).toHaveBeenCalledWith("get_checkups_for_condition", {
      p_condition_id: "cond-1",
    });
  });

  it("creates and updates checkup item", async () => {
    const builder = createQueryBuilder({
      data: checkupItemRow(),
      error: null,
    });
    builder.single.mockResolvedValueOnce({ data: checkupItemRow(), error: null });
    builder.single.mockResolvedValueOnce({
      data: checkupItemRow({ title: "Updated", notes: "n" }),
      error: null,
    });
    createClientMock.mockReturnValue({
      from: vi.fn(() => builder),
    });

    const { useCreateCheckupItem, useUpdateCheckupItem } = await import("./use-checkups");
    const createHook = renderHookWithQueryClient(() => useCreateCheckupItem());
    const updateHook = renderHookWithQueryClient(() => useUpdateCheckupItem());
    const listKey = ["checkup-items", "person-1", { category: "lab" }];
    const otherListKey = ["checkup-items", "person-2", { category: "lab" }];
    const detailKey = ["checkup-item", "checkup-1"];
    createHook.queryClient.setQueryData(listKey, []);
    createHook.queryClient.setQueryData(otherListKey, []);
    updateHook.queryClient.setQueryData(detailKey, checkupItemRow());

    const invalidate = vi.spyOn(updateHook.queryClient, "invalidateQueries");
    await act(async () => {
      const created = await createHook.result.current.mutateAsync({
        person_id: "person-1",
        title: "Blood test",
        category: "lab",
        why_text: "monitor",
        notes: "review",
        schedule: { cadence: "yearly" },
      } as unknown as import("@/types").CreateCheckupItemInput);
      expect(created.reminder_days_before).toEqual([7, 1]);

      const updated = await updateHook.result.current.mutateAsync({
        id: "checkup-1",
        updates: { title: "Updated", notes: "n" },
      });
      expect(updated).toMatchObject({ id: "checkup-1", title: "Updated", notes: "n" });
    });
    expect(invalidate.mock.calls.map(([filter]) => filter?.queryKey)).toEqual(
      expect.arrayContaining([
        ["checkup-item", "checkup-1"],
        ["checkup-items", "person-1"],
        ["checkups-for-condition"],
      ]),
    );

    expect(builder.insert).toHaveBeenCalledWith(
      expect.objectContaining({
        person_id: "person-1",
        why_text: "monitor",
        notes: "review",
        reminder_days_before: [7],
      }),
    );
    expect(builder.update.mock.calls[0][0]).toStrictEqual({ title: "Updated", notes: "n" });
    expect(createHook.queryClient.getQueryState(listKey)?.isInvalidated).toBe(true);
    expect(createHook.queryClient.getQueryState(otherListKey)?.isInvalidated).toBe(false);
    expect(updateHook.queryClient.getQueryState(detailKey)?.isInvalidated).toBe(true);
  });

  it("completes and updates checkup completion with normalized dates", async () => {
    const builder = createQueryBuilder({
      data: {
        id: "completion-1",
        checkup_item_id: "checkup-1",
        done_at: "2026-01-01",
        note: null,
        evidence_record_id: null,
        created_at: "2026-01-01T00:00:00.000Z",
      },
      error: null,
    });
    createClientMock.mockReturnValue({
      from: vi.fn(() => builder),
    });

    const { useCompleteCheckupItem, useUpdateCheckupCompletion } = await import("./use-checkups");
    const completeHook = renderHookWithQueryClient(() => useCompleteCheckupItem());
    const updateHook = renderHookWithQueryClient(() => useUpdateCheckupCompletion());
    const completionsKey = ["checkup-completions", "checkup-1"];
    const otherCompletionsKey = ["checkup-completions", "checkup-2"];
    const checkupKey = ["checkup-item", "checkup-1"];
    completeHook.queryClient.setQueryData(completionsKey, []);
    completeHook.queryClient.setQueryData(otherCompletionsKey, []);
    updateHook.queryClient.setQueryData(checkupKey, checkupItemRow());

    const invalidate = vi.spyOn(updateHook.queryClient, "invalidateQueries");
    await act(async () => {
      await completeHook.result.current.mutateAsync({
        checkup_item_id: "checkup-1",
        done_at: " 2026-01-01T10:11:12.000Z ",
        note: "done",
        evidence_record_id: "r",
      } as unknown as import("@/types").CreateCheckupCompletionInput);
      await updateHook.result.current.mutateAsync({
        id: "completion-1",
        updates: { done_at: "2026-02-01T12:00:00.000Z", note: "updated" },
      } as { id: string; updates: UpdateCheckupCompletionInput });
    });
    expect(invalidate.mock.calls.map(([filter]) => filter?.queryKey)).toEqual(
      expect.arrayContaining([
        ["checkup-completions", "checkup-1"],
        ["checkup-item", "checkup-1"],
        ["checkup-items"],
        ["checkups-for-condition"],
      ]),
    );

    expect(builder.insert).toHaveBeenCalledWith(
      expect.objectContaining({
        done_at: "2026-01-01",
        note: "done",
        evidence_record_id: "r",
      }),
    );
    expect(builder.update).toHaveBeenCalledWith({
      done_at: "2026-02-01",
      note: "updated",
    });
    expect(completeHook.queryClient.getQueryState(completionsKey)?.isInvalidated).toBe(true);
    expect(completeHook.queryClient.getQueryState(otherCompletionsKey)?.isInvalidated).toBe(false);
    expect(updateHook.queryClient.getQueryState(checkupKey)?.isInvalidated).toBe(true);
  });

  it("deletes completion and checkup item", async () => {
    const completions = createQueryBuilder({ data: null, error: null });
    const items = createQueryBuilder({ data: null, error: null });
    createClientMock.mockReturnValue({
      from: vi.fn((table: string) => (table === "checkup_completions" ? completions : items)),
    });

    const { useDeleteCheckupCompletion, useDeleteCheckupItem } = await import("./use-checkups");
    const deleteCompletion = renderHookWithQueryClient(() => useDeleteCheckupCompletion());
    const deleteItem = renderHookWithQueryClient(() => useDeleteCheckupItem());
    const completionsKey = ["checkup-completions", "checkup-1"];
    const listKey = ["checkup-items", "person-1"];
    deleteCompletion.queryClient.setQueryData(completionsKey, [{ id: "completion-1" }]);
    deleteItem.queryClient.setQueryData(listKey, [checkupItemRow()]);

    const invalidateCompletion = vi.spyOn(deleteCompletion.queryClient, "invalidateQueries");
    const invalidateItem = vi.spyOn(deleteItem.queryClient, "invalidateQueries");
    await act(async () => {
      await deleteCompletion.result.current.mutateAsync({
        id: "completion-1",
        checkupItemId: "checkup-1",
      });
      await deleteItem.result.current.mutateAsync({
        id: "checkup-1",
        personId: "person-1",
      });
    });
    expect(invalidateItem.mock.calls.map(([filter]) => filter?.queryKey)).toEqual(
      expect.arrayContaining([
        ["checkup-item", "checkup-1"],
        ["checkup-items", "person-1"],
        ["checkups-for-condition"],
      ]),
    );
    expect(invalidateCompletion.mock.calls.map(([filter]) => filter?.queryKey)).toEqual(
      expect.arrayContaining([
        ["checkup-completions", "checkup-1"],
        ["checkup-item", "checkup-1"],
        ["checkup-items"],
        ["checkups-for-condition"],
      ]),
    );

    expect(completions.delete).toHaveBeenCalledTimes(1);
    expect(completions.eq).toHaveBeenCalledWith("id", "completion-1");
    expect(items.delete).toHaveBeenCalledTimes(1);
    expect(items.eq).toHaveBeenCalledWith("id", "checkup-1");
    expect(deleteCompletion.queryClient.getQueryState(completionsKey)?.isInvalidated).toBe(true);
    expect(deleteItem.queryClient.getQueryState(listKey)?.isInvalidated).toBe(true);
  });

  it("supports upcoming window with category/status filters and malformed why_links", async () => {
    const tomorrow = new Date(Date.now() + 24 * 60 * 60 * 1000).toISOString().slice(0, 10);
    const builder = createQueryBuilder({
      data: [
        checkupItemRow({
          id: "upcoming-good",
          category: "lab",
          status: "active",
          next_due_at: tomorrow,
          why_links: [{ type: "condition", id: "cond-1" }], // no label -> fallback to id
          reminder_days_before: "bad",
        }),
        checkupItemRow({
          id: "wrong-status",
          category: "lab",
          status: "paused",
          next_due_at: tomorrow,
        }),
      ],
      error: null,
    });
    createClientMock.mockReturnValue({ from: vi.fn(() => builder) });

    const { useCheckupItems } = await import("./use-checkups");
    const { result } = renderHookWithQueryClient(() =>
      useCheckupItems("person-1", {
        dueWindow: "upcoming",
        category: "lab",
        status: "active",
      } as CheckupItemsFilters),
    );

    await waitFor(() => expect(result.current.isSuccess).toBe(true));
    expect(result.current.data?.map((i) => i.id)).toEqual(["upcoming-good"]);
    expect(result.current.data?.[0].why_links).toEqual([
      { type: "condition", id: "cond-1", label: "cond-1" },
    ]);
    expect(result.current.data?.[0].reminder_days_before).toEqual([7]);
    expect(builder.eq).toHaveBeenCalledWith("category", "lab");
    expect(builder.eq).toHaveBeenCalledWith("status", "active");
  });

  it("returns fetch errors for single item and RPC condition lookup", async () => {
    const builder = createQueryBuilder({
      data: null,
      error: { code: "boom", message: "checkup fetch failed" },
    });
    const rpc = vi.fn().mockResolvedValue({
      data: null,
      error: { message: "rpc failed" },
    });
    createClientMock.mockReturnValue({
      from: vi.fn(() => builder),
      rpc,
    });

    const { useCheckupItem, useCheckupsForCondition } = await import("./use-checkups");
    const itemHook = renderHookWithQueryClient(() => useCheckupItem("checkup-1"));
    const rpcHook = renderHookWithQueryClient(() => useCheckupsForCondition("cond-1"));

    await waitFor(() => expect(itemHook.result.current.isError).toBe(true));
    await waitFor(() => expect(rpcHook.result.current.isError).toBe(true));
    expect((itemHook.result.current.error as Error).message).toBe("checkup fetch failed");
    expect((rpcHook.result.current.error as Error).message).toBe("rpc failed");
  });

  it("normalizes completion dates for empty updates and missing done_at", async () => {
    const builder = createQueryBuilder({
      data: {
        id: "completion-2",
        checkup_item_id: "checkup-1",
        done_at: "2026-01-05",
        note: null,
        evidence_record_id: null,
        created_at: "2026-01-01T00:00:00.000Z",
      },
      error: null,
    });
    createClientMock.mockReturnValue({
      from: vi.fn(() => builder),
    });

    const { useCompleteCheckupItem, useUpdateCheckupCompletion } = await import("./use-checkups");
    const completeHook = renderHookWithQueryClient(() => useCompleteCheckupItem());
    const updateHook = renderHookWithQueryClient(() => useUpdateCheckupCompletion());

    await act(async () => {
      await completeHook.result.current.mutateAsync({
        checkup_item_id: "checkup-1",
        done_at: undefined,
      } as unknown as import("@/types").CreateCheckupCompletionInput);
      await updateHook.result.current.mutateAsync({
        id: "completion-2",
        updates: { done_at: "   ", note: "kept" },
      } as { id: string; updates: UpdateCheckupCompletionInput });
    });

    const insertPayload = builder.insert.mock.calls[0]?.[0] as { done_at: string };
    expect(insertPayload.done_at).toMatch(/^\d{4}-\d{2}-\d{2}$/);
    expect(builder.update).toHaveBeenCalledWith({ note: "kept" });
  });

  it("returns query errors and keeps disabled hooks idle", async () => {
    const errorBuilder = createQueryBuilder({
      data: null,
      error: { message: "query failed" },
    });
    const rpc = vi.fn().mockResolvedValue({
      data: null,
      error: { message: "rpc failed" },
    });
    createClientMock.mockReturnValue({
      from: vi.fn(() => errorBuilder),
      rpc,
    });

    const { useCheckupItems, useCheckupCompletions, useCheckupsForCondition } =
      await import("./use-checkups");
    const itemsError = renderHookWithQueryClient(() => useCheckupItems("person-1"));
    const completionsError = renderHookWithQueryClient(() => useCheckupCompletions("checkup-1"));
    const conditionError = renderHookWithQueryClient(() => useCheckupsForCondition("cond-1"));
    const itemsDisabled = renderHookWithQueryClient(() => useCheckupItems(null));
    const completionsDisabled = renderHookWithQueryClient(() => useCheckupCompletions(null));

    await waitFor(() => expect(itemsError.result.current.isError).toBe(true));
    await waitFor(() => expect(completionsError.result.current.isError).toBe(true));
    await waitFor(() => expect(conditionError.result.current.isError).toBe(true));
    expect((itemsError.result.current.error as Error).message).toBe("query failed");
    expect((completionsError.result.current.error as Error).message).toBe("query failed");
    expect((conditionError.result.current.error as Error).message).toBe("rpc failed");
    expect(itemsDisabled.result.current.fetchStatus).toBe("idle");
    expect(completionsDisabled.result.current.fetchStatus).toBe("idle");
  });

  it("propagates create/update/delete mutation errors", async () => {
    const createErrorBuilder = createQueryBuilder({
      data: null,
      error: { message: "create failed" },
    });
    const updateErrorBuilder = createQueryBuilder({
      data: null,
      error: { message: "update failed" },
    });
    const deleteCompletionBuilder = createQueryBuilder({
      data: null,
      error: { message: "delete completion failed" },
    });
    const deleteItemBuilder = createQueryBuilder({
      data: null,
      error: { message: "delete item failed" },
    });

    let callCount = 0;
    createClientMock.mockImplementation(() => {
      callCount += 1;
      if (callCount === 1) return { from: vi.fn(() => createErrorBuilder) };
      if (callCount === 2) return { from: vi.fn(() => updateErrorBuilder) };
      if (callCount === 3) return { from: vi.fn(() => deleteCompletionBuilder) };
      return { from: vi.fn(() => deleteItemBuilder) };
    });

    const {
      useCreateCheckupItem,
      useUpdateCheckupItem,
      useDeleteCheckupCompletion,
      useDeleteCheckupItem,
    } = await import("./use-checkups");
    const createHook = renderHookWithQueryClient(() => useCreateCheckupItem());
    const updateHook = renderHookWithQueryClient(() => useUpdateCheckupItem());
    const deleteCompletionHook = renderHookWithQueryClient(() => useDeleteCheckupCompletion());
    const deleteItemHook = renderHookWithQueryClient(() => useDeleteCheckupItem());

    await expect(
      createHook.result.current.mutateAsync({
        person_id: "person-1",
        title: "x",
        category: "lab",
        schedule: { cadence: "yearly" },
      } as unknown as import("@/types").CreateCheckupItemInput),
    ).rejects.toThrow("create failed");
    await expect(
      updateHook.result.current.mutateAsync({
        id: "checkup-1",
        updates: { title: "changed" },
      }),
    ).rejects.toThrow("update failed");
    await expect(
      deleteCompletionHook.result.current.mutateAsync({
        id: "completion-1",
        checkupItemId: "checkup-1",
      }),
    ).rejects.toThrow("delete completion failed");
    await expect(
      deleteItemHook.result.current.mutateAsync({
        id: "checkup-1",
        personId: "person-1",
      }),
    ).rejects.toThrow("delete item failed");
  });
});

it("separates overdue, due today, paused, undated and unrelated items in the cache", async () => {
  const today = new Date().toISOString().slice(0, 10);
  const data = [
    checkupItemRow({ id: "past", next_due_at: "2001-01-01" }),
    checkupItemRow({ id: "today", next_due_at: today, why_links: [] }),
    checkupItemRow({
      id: "later",
      next_due_at: "2090-01-01",
      why_links: [{ type: "condition", id: "other" }],
    }),
    checkupItemRow({ id: "paused", next_due_at: "2001-01-01", status: "paused" }),
    checkupItemRow({ id: "none", next_due_at: null }),
  ];
  const b = createQueryBuilder({ data, error: null });
  createClientMock.mockReturnValue({ from: () => b });
  const { useCheckupItems } = await import("./use-checkups");
  const { queryClient, result } = renderHookWithQueryClient(() => [
    useCheckupItems("p", { dueWindow: "overdue" }),
    useCheckupItems("p", { dueWindow: "upcoming" }),
    useCheckupItems("p", { conditionId: "cond-1" }),
    useCheckupItems("p"),
  ]);
  await waitFor(() =>
    expect(result.current.map((q) => q.data?.map((x) => x.id))).toEqual([
      ["past"],
      ["today", "later"],
      ["past", "paused", "none"],
      data.map((x) => x.id),
    ]),
  );
  expect(queryClient.getQueryData(["checkup-items", "p", { dueWindow: "overdue" }])).toMatchObject([
    { id: "past" },
  ]);
  expect(b.order).toHaveBeenCalledWith("created_at", { ascending: false });
  expect(b.eq.mock.calls).toEqual(Array(4).fill(["person_id", "p"]));
});

it("uses separate detail and condition caches even with no linked items", async () => {
  const b = createQueryBuilder({ data: checkupItemRow(), error: null });
  createClientMock.mockReturnValue({
    from: () => b,
    rpc: async () => ({ data: null, error: null }),
  });
  const { useCheckupItem, useCheckupsForCondition } = await import("./use-checkups");
  const { queryClient } = renderHookWithQueryClient(() => [
    useCheckupItem("checkup-1"),
    useCheckupsForCondition("c"),
  ]);
  await waitFor(() =>
    expect(queryClient.getQueryData(["checkup-item", "checkup-1"])).toMatchObject({
      id: "checkup-1",
    }),
  );
  expect(queryClient.getQueryData(["checkups-for-condition", "c"])).toEqual([]);
});

it("updates only supplied fields, including explicit clears", async () => {
  const b = createQueryBuilder({ data: checkupItemRow(), error: null });
  createClientMock.mockReturnValue({ from: () => b });
  const { useUpdateCheckupItem } = await import("./use-checkups");
  const { result } = renderHookWithQueryClient(() => useUpdateCheckupItem());
  const updates: import("@/types").UpdateCheckupItemInput = {
    category: "lab",
    schedule: { type: "one_off", due_at: "2027-01-01" },
    status: "paused",
    planned_on: null,
    reminder_days_before: [],
    why_text: null,
    why_links: [],
  };
  await act(async () => {
    await result.current.mutateAsync({ id: "checkup-1", updates });
  });
  expect(b.update.mock.calls).toStrictEqual([[updates]]);
});

it("uses today for a blank completion, keeps a note-only edit and reports write errors", async () => {
  const b = createQueryBuilder({ data: { id: "d", checkup_item_id: "c" }, error: null });
  createClientMock.mockReturnValue({ from: () => b });
  const { useCompleteCheckupItem, useUpdateCheckupCompletion } = await import("./use-checkups");
  const { result } = renderHookWithQueryClient(() => ({
    create: useCompleteCheckupItem(),
    edit: useUpdateCheckupCompletion(),
  }));
  const create = () => result.current.create.mutateAsync({ checkup_item_id: "c", done_at: "  " });
  const edit = () => result.current.edit.mutateAsync({ id: "d", updates: { note: "ok" } });
  await act(async () => {
    await create();
    await edit();
  });
  expect(b.insert).toHaveBeenCalledWith(
    expect.objectContaining({ done_at: new Date().toISOString().slice(0, 10) }),
  );
  expect(b.update.mock.calls).toStrictEqual([[{ note: "ok" }]]);
  b.single.mockResolvedValue({ data: null, error: { message: "denied" } });
  await expect(create()).rejects.toThrow("denied");
  await expect(edit()).rejects.toThrow("denied");
});

it("handles malformed creation dates and distinguishes null and omitted dates on edits", async () => {
  const b = createQueryBuilder({ data: { id: "d", checkup_item_id: "c" }, error: null });
  createClientMock.mockReturnValue({ from: () => b });
  const { useCompleteCheckupItem, useUpdateCheckupCompletion } = await import("./use-checkups");
  const { result } = renderHookWithQueryClient(() => ({
    create: useCompleteCheckupItem(),
    edit: useUpdateCheckupCompletion(),
  }));
  vi.useFakeTimers({ toFake: ["Date"] });
  try {
    vi.setSystemTime(new Date("2026-04-04T12:00:00Z"));
    await act(async () => {
      await result.current.create.mutateAsync(JSON.parse('{"checkup_item_id":"c","done_at":123}'));
      await result.current.edit.mutateAsync({
        id: "d",
        updates: JSON.parse('{"note":"keep","done_at":null}'),
      });
      await result.current.edit.mutateAsync({
        id: "d",
        updates: { note: "next", done_at: undefined },
      });
    });
    expect(b.insert).toHaveBeenCalledWith(expect.objectContaining({ done_at: "2026-04-04" }));
    expect(b.update.mock.calls).toStrictEqual([
      [{ note: "keep" }],
      [{ note: "next", done_at: undefined }],
    ]);
  } finally {
    vi.useRealTimers();
  }
});
