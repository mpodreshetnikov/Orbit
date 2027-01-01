import React from "react";
import { act, renderHook, waitFor } from "@testing-library/react";
import { beforeEach, describe, expect, it, vi } from "vitest";
import type {
  CreateMedicalRecordInput,
  MedicalRecordFilters,
  UpdateMedicalRecordInput,
} from "@/types";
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

function recordRow(overrides: Record<string, unknown> = {}) {
  return {
    id: "record-1",
    person_id: "person-1",
    title: "Blood Test",
    record_type: "lab",
    status: "draft",
    notes: null,
    attachments: [
      {
        id: "a2",
        sort_order: 2,
      },
      {
        id: "a1",
        sort_order: 1,
      },
    ],
    ...overrides,
  };
}

const recordKey = ["medical-record", "record-1"];
const recordsKey = ["medical-records", { person_id: "person-1", record_type: "lab" }];
const otherPersonRecordsKey = ["medical-records", { person_id: "person-2" }];

describe("use-medical-records", () => {
  beforeEach(() => {
    createClientMock.mockReset();
    vi.unstubAllGlobals();
    vi.stubEnv("NEXT_PUBLIC_SUPABASE_URL", "https://supabase.test");
  });

  it("keeps all status tabs in separate caches with their database filters", async () => {
    const rpc = vi.fn().mockResolvedValue({ data: [recordRow()], error: null });
    createClientMock.mockReturnValue({ rpc });
    const { useMedicalRecords } = await import("./use-medical-records");
    const filters = (status: string) =>
      ({ person_id: "person-1", record_type: "lab", status }) as MedicalRecordFilters;
    const { queryClient } = renderHookWithQueryClient(() => [
      useMedicalRecords(filters("active")),
      useMedicalRecords(filters("draft")),
      useMedicalRecords(filters("processing")),
      useMedicalRecords(filters("removed")),
    ]);
    const groups = {
      active: ["active"],
      draft: ["draft", "ocr_review", "structure_review"],
      processing: ["ocr_processing", "structuring", "processing", "ocr_failed"],
      removed: ["removed"],
    };
    for (const [status, statuses] of Object.entries(groups)) {
      await waitFor(() =>
        expect(queryClient.getQueryData(["medical-records", filters(status)])).toEqual([
          recordRow(),
        ]),
      );
      expect(rpc).toHaveBeenCalledWith(
        "search_medical_records",
        expect.objectContaining({ p_record_type: "lab", p_statuses: statuses }),
      );
    }
  });

  it("loads medical records via search rpc", async () => {
    const rpc = vi.fn().mockResolvedValue({
      data: [{ id: "record-1", person_id: "person-1", title: "Blood Test" }],
      error: null,
    });
    createClientMock.mockReturnValue({ rpc });

    const { useMedicalRecords } = await import("./use-medical-records");
    const { result } = renderHookWithQueryClient(() =>
      useMedicalRecords({
        person_id: "person-1",
        search: "blood",
        status: "draft",
      } as MedicalRecordFilters),
    );

    await waitFor(() => expect(result.current.isSuccess).toBe(true));
    expect(rpc).toHaveBeenCalledWith(
      "search_medical_records",
      expect.objectContaining({
        search_query: "blood",
        p_person_id: "person-1",
      }),
    );
  });

  it("maps unknown status and empty search to rpc params", async () => {
    const rpc = vi.fn().mockResolvedValue({
      data: null,
      error: null,
    });
    createClientMock.mockReturnValue({ rpc });

    const { useMedicalRecords } = await import("./use-medical-records");
    const { result } = renderHookWithQueryClient(() =>
      useMedicalRecords({
        person_id: "person-1",
        search: "   ",
        status: "custom_status",
      } as unknown as MedicalRecordFilters),
    );

    await waitFor(() => expect(result.current.isSuccess).toBe(true));
    expect(result.current.data).toEqual([]);
    expect(rpc).toHaveBeenCalledWith(
      "search_medical_records",
      expect.objectContaining({
        search_query: undefined,
        p_person_id: "person-1",
        p_statuses: ["custom_status"],
      }),
    );
  });

  it("returns records list error from rpc", async () => {
    const rpc = vi.fn().mockResolvedValue({
      data: null,
      error: { message: "records rpc failed" },
    });
    createClientMock.mockReturnValue({ rpc });

    const { useMedicalRecords } = await import("./use-medical-records");
    const { result } = renderHookWithQueryClient(() =>
      useMedicalRecords({ person_id: "person-1" }),
    );

    await waitFor(() => expect(result.current.isError).toBe(true));
    expect((result.current.error as Error).message).toBe("records rpc failed");
  });

  it("does not fetch records without selected person", async () => {
    const { useMedicalRecords } = await import("./use-medical-records");
    const { result } = renderHookWithQueryClient(() =>
      useMedicalRecords({} as MedicalRecordFilters),
    );

    await waitFor(() => expect(result.current.fetchStatus).toBe("idle"));
    expect(createClientMock).not.toHaveBeenCalled();
  });

  it("loads single record and sorts attachments", async () => {
    const builder = createQueryBuilder({
      data: recordRow(),
      error: null,
    });
    createClientMock.mockReturnValue({
      from: vi.fn(() => builder),
    });

    const { useMedicalRecord } = await import("./use-medical-records");
    const { result, queryClient } = renderHookWithQueryClient(() => useMedicalRecord("record-1"));
    await waitFor(() =>
      expect(queryClient.getQueryData(recordKey)).toMatchObject({ id: "record-1" }),
    );

    await waitFor(() => expect(result.current.isSuccess).toBe(true));
    expect(result.current.data?.attachments.map((a) => a.id)).toEqual(["a1", "a2"]);
  });

  it("returns null for missing record and [] for missing attachments", async () => {
    const notFoundBuilder = createQueryBuilder({
      data: null,
      error: { code: "PGRST116", message: "not found" },
    });
    createClientMock.mockReturnValue({
      from: vi.fn(() => notFoundBuilder),
    });

    const { useMedicalRecord } = await import("./use-medical-records");
    const missing = renderHookWithQueryClient(() => useMedicalRecord("record-missing"));
    await waitFor(() => expect(missing.result.current.isSuccess).toBe(true));
    expect(missing.result.current.data).toBeNull();

    const noAttachmentsBuilder = createQueryBuilder({
      data: recordRow({ attachments: null }),
      error: null,
    });
    createClientMock.mockReturnValue({
      from: vi.fn(() => noAttachmentsBuilder),
    });
    const noAttachments = renderHookWithQueryClient(() => useMedicalRecord("record-1"));
    await waitFor(() => expect(noAttachments.result.current.isSuccess).toBe(true));
    expect(noAttachments.result.current.data?.attachments).toEqual([]);
  });

  it("returns single-record query error", async () => {
    const builder = createQueryBuilder({
      data: null,
      error: { code: "boom", message: "record lookup failed" },
    });
    createClientMock.mockReturnValue({ from: vi.fn(() => builder) });

    const { useMedicalRecord } = await import("./use-medical-records");
    const { result } = renderHookWithQueryClient(() => useMedicalRecord("record-1"));

    await waitFor(() => expect(result.current.isError).toBe(true));
    expect((result.current.error as Error).message).toBe("record lookup failed");
  });

  it("creates a draft and refreshes only its person's record lists", async () => {
    const created = recordRow({ created_by_user_id: "user-1" });
    const builder = createQueryBuilder({ data: created, error: null });
    createClientMock.mockReturnValue({
      auth: {
        getUser: vi.fn().mockResolvedValue({
          data: { user: { id: "user-1" } },
        }),
      },
      from: vi.fn(() => builder),
    });

    const { useCreateMedicalRecord } = await import("./use-medical-records");
    const { result, queryClient } = renderHookWithQueryClient(() => useCreateMedicalRecord());
    queryClient.setQueryData(recordsKey, []);
    queryClient.setQueryData(otherPersonRecordsKey, []);

    await act(async () => {
      expect(
        await result.current.mutateAsync({
          person_id: "person-1",
          title: "Blood Test",
          record_type: "lab",
        }),
      ).toEqual(created);
    });

    expect(builder.insert).toHaveBeenCalledWith({
      person_id: "person-1",
      title: "Blood Test",
      record_type: "lab",
      created_by_user_id: "user-1",
      status: "draft",
    });
    expect(queryClient.getQueryState(recordsKey)?.isInvalidated).toBe(true);
    expect(queryClient.getQueryState(otherPersonRecordsKey)?.isInvalidated).toBe(false);
  });

  it("returns the edited record and refreshes views that show its title", async () => {
    const previous = recordRow();
    const updated = recordRow({ title: "Updated" });
    const builder = createQueryBuilder({ data: updated, error: null });
    createClientMock.mockReturnValue({ from: vi.fn(() => builder) });

    const { useUpdateMedicalRecord } = await import("./use-medical-records");
    const { result, queryClient } = renderHookWithQueryClient(() => useUpdateMedicalRecord());
    const conditionLinksKey = ["condition-records", "record", "record-1"];
    queryClient.setQueryData(recordKey, previous);
    queryClient.setQueryData(recordsKey, [previous]);
    queryClient.setQueryData(otherPersonRecordsKey, []);
    queryClient.setQueryData(conditionLinksKey, []);
    queryClient.setQueryData(["medical-records"], []);
    const invalidate = vi.spyOn(queryClient, "invalidateQueries");

    await act(async () => {
      expect(
        await result.current.mutateAsync({ id: "record-1", updates: { title: "Updated" } }),
      ).toEqual(updated);
    });

    expect(builder.update).toHaveBeenCalledWith(expect.objectContaining({ title: "Updated" }));
    expect(builder.eq).toHaveBeenCalledWith("id", "record-1");
    expect(queryClient.getQueryState(recordKey)?.isInvalidated).toBe(true);
    expect(queryClient.getQueryState(recordsKey)?.isInvalidated).toBe(true);
    expect(queryClient.getQueryState(otherPersonRecordsKey)?.isInvalidated).toBe(false);
    expect(queryClient.getQueryState(conditionLinksKey)?.isInvalidated).toBe(true);
    expect(queryClient.getQueryState(["medical-records"])?.isInvalidated).toBe(false);
    expect(invalidate).toHaveBeenCalledWith({
      queryKey: ["medical-records"],
      predicate: expect.any(Function),
    });
    expect(builder.update.mock.calls[0][0]).toStrictEqual({
      title: "Updated",
      llm_suggested_checkup_completions: undefined,
    });
  });

  it("returns create/update errors and maps llm suggested completions", async () => {
    const createBuilder = createQueryBuilder({
      data: null,
      error: { message: "create failed" },
    });
    createClientMock.mockReturnValue({
      auth: {
        getUser: vi.fn().mockResolvedValue({
          data: { user: { id: "user-1" } },
        }),
      },
      from: vi.fn(() => createBuilder),
    });

    const { useCreateMedicalRecord, useUpdateMedicalRecord } =
      await import("./use-medical-records");
    const createHook = renderHookWithQueryClient(() => useCreateMedicalRecord());

    await expect(
      createHook.result.current.mutateAsync({
        person_id: "person-1",
        title: "x",
      } as CreateMedicalRecordInput),
    ).rejects.toThrow("create failed");

    const updateBuilder = createQueryBuilder({
      data: null,
      error: { message: "update failed" },
    });
    createClientMock.mockReturnValue({
      from: vi.fn(() => updateBuilder),
    });
    const updateHook = renderHookWithQueryClient(() => useUpdateMedicalRecord());

    await expect(
      updateHook.result.current.mutateAsync({
        id: "record-1",
        updates: {
          title: "Updated",
          llm_suggested_checkup_completions: [
            {
              checkup_item_id: "chk-1",
              reason: "test",
              suggested_done_at: "2026-01-01",
              checkup_title: "Checkup",
            },
          ],
        },
      } as { id: string; updates: UpdateMedicalRecordInput }),
    ).rejects.toThrow("update failed");
    expect(updateBuilder.update).toHaveBeenCalledWith(
      expect.objectContaining({
        llm_suggested_checkup_completions: [
          {
            checkup_item_id: "chk-1",
            reason: "test",
            suggested_done_at: "2026-01-01",
            checkup_title: "Checkup",
          },
        ],
      }),
    );
  });

  it("returns create error when auth user is missing", async () => {
    createClientMock.mockReturnValue({
      auth: {
        getUser: vi.fn().mockResolvedValue({
          data: { user: null },
        }),
      },
      from: vi.fn(() => createQueryBuilder({ data: null, error: null })),
    });

    const { useCreateMedicalRecord } = await import("./use-medical-records");
    const { result } = renderHookWithQueryClient(() => useCreateMedicalRecord());

    await expect(
      result.current.mutateAsync({
        person_id: "person-1",
        title: "x",
      } as CreateMedicalRecordInput),
    ).rejects.toThrow("Not authenticated");
  });

  it("marks a record removed, then clears the removal date on restore", async () => {
    const active = recordRow({ status: "active", removed_at: null });
    const removed = { ...active, status: "removed", removed_at: "2026-11-24T00:00:00.000Z" };
    const softDeleteBuilder = createQueryBuilder({ data: removed, error: null });
    const restoreBuilder = createQueryBuilder({ data: active, error: null });
    const from = vi.fn().mockReturnValueOnce(softDeleteBuilder).mockReturnValueOnce(restoreBuilder);
    createClientMock.mockReturnValue({ from });

    const { useSoftDeleteRecord, useRestoreRecord } = await import("./use-medical-records");
    const softDelete = renderHookWithQueryClient(() => useSoftDeleteRecord());
    const restore = renderHookWithQueryClient(() => useRestoreRecord());
    softDelete.queryClient.setQueryData(recordKey, active);
    restore.queryClient.setQueryData(recordKey, removed);
    for (const { queryClient } of [softDelete, restore]) {
      queryClient.setQueryData(recordsKey, []);
      queryClient.setQueryData(["medical-record", "unrelated"], active);
    }

    await act(async () => {
      expect(await softDelete.result.current.mutateAsync("record-1")).toEqual(removed);
      expect(await restore.result.current.mutateAsync("record-1")).toEqual(active);
    });

    for (const { queryClient } of [softDelete, restore]) {
      expect(queryClient.getQueryState(recordsKey)?.isInvalidated).toBe(true);
      expect(queryClient.getQueryState(["medical-record", "unrelated"])?.isInvalidated).toBe(false);
    }
    expect(softDeleteBuilder.update).toHaveBeenCalledWith({
      status: "removed",
      removed_at: expect.stringMatching(/^\d{4}-\d{2}-\d{2}T/),
    });
    expect(restoreBuilder.update).toHaveBeenCalledWith({ status: "active", removed_at: null });
    expect(softDeleteBuilder.eq).toHaveBeenCalledWith("id", "record-1");
    expect(restoreBuilder.eq).toHaveBeenCalledWith("id", "record-1");
    expect(softDelete.queryClient.getQueryState(recordKey)?.isInvalidated).toBe(true);
    expect(restore.queryClient.getQueryState(recordKey)?.isInvalidated).toBe(true);
  });

  it("returns soft-delete and restore errors", async () => {
    const softDeleteBuilder = createQueryBuilder({
      data: null,
      error: { message: "soft delete failed" },
    });
    createClientMock.mockReturnValue({ from: vi.fn(() => softDeleteBuilder) });

    const { useSoftDeleteRecord, useRestoreRecord } = await import("./use-medical-records");
    const softDelete = renderHookWithQueryClient(() => useSoftDeleteRecord());
    await expect(softDelete.result.current.mutateAsync("record-1")).rejects.toThrow(
      "soft delete failed",
    );

    const restoreBuilder = createQueryBuilder({
      data: null,
      error: { message: "restore failed" },
    });
    createClientMock.mockReturnValue({ from: vi.fn(() => restoreBuilder) });
    const restore = renderHookWithQueryClient(() => useRestoreRecord());
    await expect(restore.result.current.mutateAsync("record-1")).rejects.toThrow("restore failed");
  });

  it("hard deletes record and removes storage files", async () => {
    const recordBuilder = createQueryBuilder({
      data: { person_id: "person-1" },
      error: null,
    });
    const deleteBuilder = createQueryBuilder({
      data: null,
      error: null,
    });
    const list = vi.fn().mockResolvedValue({
      data: [{ name: "a.png" }, { name: "b.pdf" }],
    });
    const remove = vi.fn().mockResolvedValue({ error: null });
    const storageFrom = vi.fn(() => ({ list, remove }));

    const from = vi.fn().mockReturnValueOnce(recordBuilder).mockReturnValueOnce(deleteBuilder);
    createClientMock.mockReturnValue({
      from,
      storage: {
        from: storageFrom,
      },
    });

    const { useHardDeleteRecord } = await import("./use-medical-records");
    const { result, queryClient } = renderHookWithQueryClient(() => useHardDeleteRecord());
    queryClient.setQueryData(["unrelated"], []);
    queryClient.setQueryData(recordsKey, [recordRow()]);

    await act(async () => {
      await result.current.mutateAsync("record-1");
    });

    expect(storageFrom).toHaveBeenCalledWith("medical-attachments");
    expect(list).toHaveBeenCalledWith("person-1/record-1");
    expect(remove).toHaveBeenCalledWith(["person-1/record-1/a.png", "person-1/record-1/b.pdf"]);
    expect(deleteBuilder.delete).toHaveBeenCalled();
    expect(deleteBuilder.eq).toHaveBeenCalledWith("id", "record-1");
    expect(queryClient.getQueryState(["unrelated"])?.isInvalidated).toBe(false);
    expect(queryClient.getQueryState(recordsKey)?.isInvalidated).toBe(true);
  });

  it("hard deletes when record is missing and when folder has no files", async () => {
    const recordMissingBuilder = createQueryBuilder({
      data: null,
      error: null,
    });
    const deleteBuilder = createQueryBuilder({
      data: null,
      error: null,
    });
    const list = vi.fn().mockResolvedValue({ data: [] });
    const remove = vi.fn().mockResolvedValue({ error: null });
    const storageFrom = vi.fn(() => ({ list, remove }));
    const from = vi
      .fn()
      .mockReturnValueOnce(recordMissingBuilder)
      .mockReturnValueOnce(deleteBuilder);
    createClientMock.mockReturnValue({
      from,
      storage: { from: storageFrom },
    });

    const { useHardDeleteRecord } = await import("./use-medical-records");
    const missingRecord = renderHookWithQueryClient(() => useHardDeleteRecord());
    missingRecord.queryClient.setQueryData(recordsKey, [recordRow()]);
    await act(async () => {
      await missingRecord.result.current.mutateAsync("record-1");
    });
    expect(missingRecord.queryClient.getQueryState(recordsKey)?.isInvalidated).toBe(true);
    expect(list).not.toHaveBeenCalled();
    expect(remove).not.toHaveBeenCalled();

    const recordWithFolderBuilder = createQueryBuilder({
      data: { person_id: "person-1" },
      error: null,
    });
    from.mockReturnValueOnce(recordWithFolderBuilder).mockReturnValueOnce(deleteBuilder);
    const noFiles = renderHookWithQueryClient(() => useHardDeleteRecord());
    noFiles.queryClient.setQueryData(recordsKey, [recordRow({ id: "record-2" })]);
    await act(async () => {
      await noFiles.result.current.mutateAsync("record-2");
    });
    expect(deleteBuilder.eq.mock.calls).toEqual([
      ["id", "record-1"],
      ["id", "record-2"],
    ]);
    expect(list).toHaveBeenCalledWith("person-1/record-2");
    expect(remove).not.toHaveBeenCalled();
    expect(noFiles.queryClient.getQueryState(recordsKey)?.isInvalidated).toBe(true);
  });

  it("returns hard-delete error when record delete fails", async () => {
    const recordBuilder = createQueryBuilder({
      data: null,
      error: null,
    });
    const deleteBuilder = createQueryBuilder({
      data: null,
      error: { message: "delete failed" },
    });
    const from = vi
      .fn()
      .mockImplementationOnce(() => recordBuilder)
      .mockImplementationOnce(() => deleteBuilder);
    createClientMock.mockReturnValue({
      from,
      storage: {
        from: vi.fn(() => ({ list: vi.fn(), remove: vi.fn() })),
      },
    });

    const { useHardDeleteRecord } = await import("./use-medical-records");
    const { result } = renderHookWithQueryClient(() => useHardDeleteRecord());

    await expect(result.current.mutateAsync("record-1")).rejects.toThrow("delete failed");
  });

  it("ingests record successfully and invalidates record query", async () => {
    const getSession = vi.fn().mockResolvedValue({
      data: { session: { access_token: "token-1" } },
    });
    createClientMock.mockReturnValue({
      auth: { getSession },
      from: vi.fn(() => createQueryBuilder({ data: null, error: null })),
    });
    const response = {
      success: true,
      extraction: {
        ocr_text: "Blood Test",
        record_type: "lab",
        title: "Blood Test",
        record_date: "2026-11-24",
        summary: "Routine blood test",
        keywords: ["blood"],
      },
    };
    const fetchMock = vi.fn(async () => Response.json(response));
    vi.stubGlobal("fetch", fetchMock);

    const { useIngestRecord } = await import("./use-medical-records");
    const { result, queryClient } = renderHookWithQueryClient(() => useIngestRecord());
    const otherRecordKey = ["medical-record", "record-2"];
    queryClient.setQueryData(recordKey, recordRow());
    queryClient.setQueryData(otherRecordKey, recordRow({ id: "record-2" }));

    await act(async () => {
      expect(await result.current.mutateAsync({ recordId: "record-1" })).toEqual(response);
    });

    expect(fetchMock).toHaveBeenCalledWith("https://supabase.test/functions/v1/ingest-record", {
      method: "POST",
      headers: { "Content-Type": "application/json", Authorization: "Bearer token-1" },
      body: JSON.stringify({ record_id: "record-1" }),
    });
    expect(queryClient.getQueryState(recordKey)?.isInvalidated).toBe(true);
    expect(queryClient.getQueryState(otherRecordKey)?.isInvalidated).toBe(false);
  });

  it("returns ingest error when session is missing", async () => {
    createClientMock.mockReturnValue({
      auth: {
        getSession: vi.fn().mockResolvedValue({
          data: { session: null },
        }),
      },
      from: vi.fn(() => createQueryBuilder({ data: null, error: null })),
    });

    const { useIngestRecord } = await import("./use-medical-records");
    const { result } = renderHookWithQueryClient(() => useIngestRecord());

    await act(async () => {
      await expect(result.current.mutateAsync({ recordId: "record-1" })).rejects.toThrow(
        "Not authenticated",
      );
    });
  });

  it("returns ingest error when supabase url is missing", async () => {
    vi.stubEnv("NEXT_PUBLIC_SUPABASE_URL", "");
    createClientMock.mockReturnValue({
      auth: {
        getSession: vi.fn().mockResolvedValue({
          data: { session: { access_token: "token-1" } },
        }),
      },
      from: vi.fn(() => createQueryBuilder({ data: null, error: null })),
    });

    const { useIngestRecord } = await import("./use-medical-records");
    const { result } = renderHookWithQueryClient(() => useIngestRecord());
    await expect(result.current.mutateAsync({ recordId: "record-1" })).rejects.toThrow(
      "Supabase URL not configured",
    );
  });

  it("returns ingest network error when fetch throws", async () => {
    createClientMock.mockReturnValue({
      auth: {
        getSession: vi.fn().mockResolvedValue({
          data: { session: { access_token: "token-1" } },
        }),
      },
      from: vi.fn(() => createQueryBuilder({ data: null, error: null })),
    });
    vi.stubGlobal(
      "fetch",
      vi.fn(async () => {
        throw new Error("network down");
      }) as unknown as typeof fetch,
    );

    const { useIngestRecord } = await import("./use-medical-records");
    const { result } = renderHookWithQueryClient(() => useIngestRecord());
    await expect(result.current.mutateAsync({ recordId: "record-1" })).rejects.toThrow(
      "Cannot connect to Edge Functions",
    );
  });

  it("returns ingest http/json/business errors", async () => {
    createClientMock.mockReturnValue({
      auth: {
        getSession: vi.fn().mockResolvedValue({
          data: { session: { access_token: "token-1" } },
        }),
      },
      from: vi.fn(() => createQueryBuilder({ data: null, error: null })),
    });

    vi.stubGlobal(
      "fetch",
      vi.fn(async () => ({
        ok: false,
        status: 500,
        statusText: "Server Error",
        text: async () => "upstream failed",
      })) as unknown as typeof fetch,
    );
    let hook = renderHookWithQueryClient((await import("./use-medical-records")).useIngestRecord);
    await expect(hook.result.current.mutateAsync({ recordId: "record-1" })).rejects.toThrow(
      "Edge Function error (500): upstream failed",
    );

    vi.stubGlobal(
      "fetch",
      vi.fn(async () => ({
        ok: true,
        json: async () => {
          throw new Error("bad json");
        },
      })) as unknown as typeof fetch,
    );
    hook = renderHookWithQueryClient((await import("./use-medical-records")).useIngestRecord);
    await expect(hook.result.current.mutateAsync({ recordId: "record-1" })).rejects.toThrow(
      "Invalid response from Edge Function",
    );

    vi.stubGlobal(
      "fetch",
      vi.fn(async () => ({
        ok: true,
        json: async () => ({
          success: false,
          error: "ingestion failed",
        }),
      })) as unknown as typeof fetch,
    );
    hook = renderHookWithQueryClient((await import("./use-medical-records")).useIngestRecord);
    await expect(hook.result.current.mutateAsync({ recordId: "record-1" })).rejects.toThrow(
      "ingestion failed",
    );
  });
});
