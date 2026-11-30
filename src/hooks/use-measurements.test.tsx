import React from "react";
import { act, renderHook, waitFor } from "@testing-library/react";
import { beforeEach, describe, expect, it, vi } from "vitest";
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

const measurementsKey = ["person-measurements", "p1", "weight"];
const historyKey = ["single-measurement-history", "p1", "weight"];
const otherPersonKey = ["person-measurements", "p2", "weight"];

function measurementRow(overrides: Record<string, unknown> = {}) {
  return {
    id: "m-1",
    person_id: "p1",
    catalog_id: "cat-1",
    value: 80,
    measured_at: "2026-01-02T00:00:00.000Z",
    notes: null,
    created_by_user_id: "user-1",
    created_at: "2026-01-02T00:00:00.000Z",
    measurement_catalog: {
      code: "weight",
      name_ru: "Вес",
      name_en: "Weight",
      unit_ru: "кг",
      unit_en: "kg",
      category: "unknown-category",
      sort_order: 1,
    },
    ...overrides,
  };
}

describe("use-measurements", () => {
  beforeEach(() => {
    createClientMock.mockReset();
  });

  it("aggregates person measurements and applies search", async () => {
    const builder = createQueryBuilder({
      data: [
        measurementRow({
          id: "m-1",
          value: 80,
          measured_at: "2026-01-02T00:00:00.000Z",
        }),
        measurementRow({
          id: "m-2",
          value: 79,
          measured_at: "2026-01-01T00:00:00.000Z",
        }),
        measurementRow({
          id: "m-3",
          catalog_id: "cat-2",
          measurement_catalog: {
            code: "pulse",
            name_ru: "Пульс",
            name_en: "Pulse",
            unit_ru: "уд/мин",
            unit_en: "bpm",
            category: "vital",
            sort_order: 2,
          },
        }),
      ],
      error: null,
    });
    createClientMock.mockReturnValue({
      from: vi.fn(() => builder),
    });

    const { usePersonMeasurements } = await import("./use-measurements");
    const search = "  WEIGHT  ";
    const { result, queryClient } = renderHookWithQueryClient(() =>
      usePersonMeasurements("p1", search),
    );

    await waitFor(() => expect(result.current.isSuccess).toBe(true));
    expect(result.current.data).toHaveLength(1);
    expect(result.current.data?.[0]).toEqual(
      expect.objectContaining({
        code: "weight",
        measurement_count: 2,
        category: "basic",
      }),
    );
    expect(result.current.data?.[0].history.map((h) => h.id)).toEqual(["m-2", "m-1"]);
    expect(queryClient.getQueryData(["person-measurements", "p1", search])).toEqual(
      result.current.data,
    );
  });

  it("orders left/right pairs together using the catalog sort_order", async () => {
    const limb = (code: string, name_en: string, sort_order: number) => ({
      code,
      name_ru: name_en,
      name_en,
      unit_ru: "см",
      unit_en: "cm",
      category: "limbs",
      sort_order,
    });

    // Fed in scrambled; sorting by name alone would put every "Left ..." first.
    const builder = createQueryBuilder({
      data: [
        measurementRow({
          id: "m-1",
          catalog_id: "cat-calf-l",
          measurement_catalog: limb("calf_left", "Left calf", 7),
        }),
        measurementRow({
          id: "m-2",
          catalog_id: "cat-bicep-r",
          measurement_catalog: limb("bicep_right", "Right bicep", 2),
        }),
        measurementRow({
          id: "m-3",
          catalog_id: "cat-bicep-l",
          measurement_catalog: limb("bicep_left", "Left bicep", 1),
        }),
        measurementRow({
          id: "m-4",
          catalog_id: "cat-calf-r",
          measurement_catalog: limb("calf_right", "Right calf", 8),
        }),
      ],
      error: null,
    });
    createClientMock.mockReturnValue({
      from: vi.fn(() => builder),
    });

    const { usePersonMeasurements } = await import("./use-measurements");
    const { result } = renderHookWithQueryClient(() => usePersonMeasurements("p1"));

    await waitFor(() => expect(result.current.isSuccess).toBe(true));
    expect(result.current.data?.map((m) => m.code)).toEqual([
      "bicep_left",
      "bicep_right",
      "calf_left",
      "calf_right",
    ]);
    expect(result.current.data?.[0].sort_order).toBe(1);
  });

  it("returns empty list when no measurement data is returned", async () => {
    const builder = createQueryBuilder({
      data: null,
      error: null,
    });
    createClientMock.mockReturnValue({
      from: vi.fn(() => builder),
    });

    const { usePersonMeasurements } = await import("./use-measurements");
    const { result } = renderHookWithQueryClient(() => usePersonMeasurements("p1"));

    await waitFor(() => expect(result.current.isSuccess).toBe(true));
    expect(result.current.data).toEqual([]);
  });

  it("surfaces a list query error", async () => {
    createClientMock.mockReturnValue({
      from: vi.fn(() => createQueryBuilder({ data: null, error: { message: "List unavailable" } })),
    });

    const { usePersonMeasurements } = await import("./use-measurements");
    const { result } = renderHookWithQueryClient(() => usePersonMeasurements("p1"));

    await waitFor(() => expect(result.current.error?.message).toBe("List unavailable"));
  });

  it.each([
    [null, "weight"],
    ["p1", null],
  ])("keeps the history query idle without both inputs (%s, %s)", async (personId, code) => {
    const { useSingleMeasurementHistory } = await import("./use-measurements");
    const { result } = renderHookWithQueryClient(() => useSingleMeasurementHistory(personId, code));

    expect(result.current.fetchStatus).toBe("idle");
    expect(createClientMock).not.toHaveBeenCalled();
  });

  it("returns null for missing measurement catalog code", async () => {
    const catalogBuilder = createQueryBuilder({
      data: null,
      error: { code: "PGRST116", message: "not found" },
    });
    createClientMock.mockReturnValue({
      from: vi.fn(() => catalogBuilder),
    });

    const { useSingleMeasurementHistory } = await import("./use-measurements");
    const { result } = renderHookWithQueryClient(() =>
      useSingleMeasurementHistory("p1", "unknown-code"),
    );

    await waitFor(() => expect(result.current.isSuccess).toBe(true));
    expect(result.current.data).toBeNull();
  });

  it.each([{ data: null }, { data: [] }])(
    "returns an empty history shell for $data",
    async ({ data }) => {
      const catalogBuilder = createQueryBuilder({
        data: {
          id: "cat-1",
          code: "weight",
          name_ru: "Вес",
          name_en: "Weight",
          unit_ru: "кг",
          unit_en: "kg",
          category: "body",
          sort_order: 4,
        },
        error: null,
      });
      const rowsBuilder = createQueryBuilder({
        data,
        error: null,
      });
      createClientMock.mockReturnValue({
        from: vi.fn((table: string) =>
          table === "measurement_catalog" ? catalogBuilder : rowsBuilder,
        ),
      });

      const { useSingleMeasurementHistory } = await import("./use-measurements");
      const { result } = renderHookWithQueryClient(() =>
        useSingleMeasurementHistory("p1", "weight"),
      );

      await waitFor(() => expect(result.current.isSuccess).toBe(true));
      expect(result.current.data).toEqual({
        code: "weight",
        catalog_id: "cat-1",
        name_ru: "Вес",
        name_en: "Weight",
        unit_ru: "кг",
        unit_en: "kg",
        category: "body",
        sort_order: 4,
        latest_value: 0,
        latest_date: "",
        measurement_count: 0,
        history: [],
      });
    },
  );

  it.each([
    ["measurement_catalog", "Catalog unavailable"],
    ["measurements", "History unavailable"],
  ])("surfaces errors from %s", async (failedTable, message) => {
    const from = vi.fn((table: string) =>
      table === failedTable
        ? createQueryBuilder({ data: null, error: { code: "XX000", message } })
        : createQueryBuilder({ data: { id: "cat-1" }, error: null }),
    );
    createClientMock.mockReturnValue({ from });

    const { useSingleMeasurementHistory } = await import("./use-measurements");
    const { result } = renderHookWithQueryClient(() => useSingleMeasurementHistory("p1", "weight"));

    await waitFor(() => expect(result.current.error?.message).toBe(message));
    expect(from.mock.calls).toEqual(
      failedTable === "measurement_catalog"
        ? [["measurement_catalog"]]
        : [["measurement_catalog"], ["measurements"]],
    );
  });

  it("returns the newest value and full history in chronological order", async () => {
    const newest = measurementRow({ notes: "After exercise" });
    const oldest = measurementRow({
      id: "m-2",
      value: 79,
      measured_at: "2026-01-01T00:00:00.000Z",
      created_at: "2026-01-01T12:00:00.000Z",
    });
    const catalog = createQueryBuilder({
      data: { id: "cat-1", ...newest.measurement_catalog },
      error: null,
    });
    const rows = createQueryBuilder({ data: [newest, oldest], error: null });
    createClientMock.mockReturnValue({
      from: vi.fn((table: string) => (table === "measurement_catalog" ? catalog : rows)),
    });

    const { useSingleMeasurementHistory } = await import("./use-measurements");
    const { result, queryClient } = renderHookWithQueryClient(() =>
      useSingleMeasurementHistory("p1", "weight"),
    );

    await waitFor(() => expect(result.current.isSuccess).toBe(true));
    expect(result.current.data).toEqual({
      code: "weight",
      catalog_id: "cat-1",
      name_ru: "Вес",
      name_en: "Weight",
      unit_ru: "кг",
      unit_en: "kg",
      category: "basic",
      sort_order: 1,
      latest_value: 80,
      latest_date: "2026-01-02T00:00:00.000Z",
      measurement_count: 2,
      history: [
        {
          id: "m-2",
          value: 79,
          measured_at: "2026-01-01T00:00:00.000Z",
          created_at: "2026-01-01T12:00:00.000Z",
          notes: null,
        },
        {
          id: "m-1",
          value: 80,
          measured_at: "2026-01-02T00:00:00.000Z",
          created_at: "2026-01-02T00:00:00.000Z",
          notes: "After exercise",
        },
      ],
    });
    expect(catalog.eq).toHaveBeenCalledExactlyOnceWith("code", "weight");
    expect(rows.eq.mock.calls).toEqual([
      ["person_id", "p1"],
      ["catalog_id", "cat-1"],
    ]);
    expect(queryClient.getQueryData(historyKey)).toEqual(result.current.data);
  });

  it("creates measurement and invalidates person queries", async () => {
    const created = {
      id: "m-1",
      person_id: "p1",
      catalog_id: "cat-1",
      value: 80,
    };
    const builder = createQueryBuilder({
      data: created,
      error: null,
    });
    createClientMock.mockReturnValue({
      auth: {
        getUser: vi.fn().mockResolvedValue({
          data: { user: { id: "user-1" } },
        }),
      },
      from: vi.fn(() => builder),
    });

    const { useCreateMeasurement } = await import("./use-measurements");
    const { result, queryClient } = renderHookWithQueryClient(() => useCreateMeasurement());
    queryClient.setQueryData(measurementsKey, []);
    queryClient.setQueryData(historyKey, { history: [] });
    queryClient.setQueryData(otherPersonKey, []);
    const measuredAt = "2026-11-24T08:00:00.000Z";

    await act(async () => {
      expect(
        await result.current.mutateAsync({
          person_id: "p1",
          catalog_id: "cat-1",
          value: 80,
          measured_at: measuredAt,
        }),
      ).toEqual(created);
    });

    expect(builder.insert).toHaveBeenCalledWith({
      person_id: "p1",
      catalog_id: "cat-1",
      value: 80,
      measured_at: measuredAt,
      notes: null,
      created_by_user_id: "user-1",
    });
    expect(queryClient.getQueryState(measurementsKey)?.isInvalidated).toBe(true);
    expect(queryClient.getQueryState(historyKey)?.isInvalidated).toBe(true);
    expect(queryClient.getQueryState(otherPersonKey)?.isInvalidated).toBe(false);
  });

  it("rejects creation without an authenticated user before contacting the table", async () => {
    const from = vi.fn();
    createClientMock.mockReturnValue({
      auth: { getUser: vi.fn().mockResolvedValue({ data: { user: null } }) },
      from,
    });
    const { useCreateMeasurement } = await import("./use-measurements");
    const { result } = renderHookWithQueryClient(useCreateMeasurement);

    await act(async () => {
      await expect(
        result.current.mutateAsync({ person_id: "p1", catalog_id: "cat-1", value: 80 }),
      ).rejects.toThrow("User not authenticated");
    });
    expect(from).not.toHaveBeenCalled();
  });

  it("rejects creation with the insert error", async () => {
    const builder = createQueryBuilder({ data: null, error: { message: "Insert denied" } });
    createClientMock.mockReturnValue({
      auth: { getUser: vi.fn().mockResolvedValue({ data: { user: { id: "user-1" } } }) },
      from: vi.fn(() => builder),
    });
    const { useCreateMeasurement } = await import("./use-measurements");
    const { result } = renderHookWithQueryClient(useCreateMeasurement);

    await act(async () => {
      await expect(
        result.current.mutateAsync({ person_id: "p1", catalog_id: "cat-1", value: 80 }),
      ).rejects.toThrow("Insert denied");
    });
  });

  it("updates measurement and invalidates queries", async () => {
    const updated = {
      id: "m-1",
      person_id: "p1",
      catalog_id: "cat-1",
      value: 79,
    };
    const builder = createQueryBuilder({ data: updated, error: null });
    createClientMock.mockReturnValue({
      from: vi.fn(() => builder),
    });

    const { useUpdateMeasurement } = await import("./use-measurements");
    const { result, queryClient } = renderHookWithQueryClient(() => useUpdateMeasurement());
    const previous = { ...updated, value: 80 };
    queryClient.setQueryData(measurementsKey, []);
    queryClient.setQueryData(historyKey, { history: [previous] });
    queryClient.setQueryData(otherPersonKey, []);

    await act(async () => {
      expect(
        await result.current.mutateAsync({
          id: "m-1",
          personId: "p1",
          updates: { value: 79 },
        }),
      ).toEqual(updated);
    });

    expect(builder.update).toHaveBeenCalledWith({ value: 79 });
    expect(builder.eq).toHaveBeenCalledWith("id", "m-1");
    expect(queryClient.getQueryState(measurementsKey)?.isInvalidated).toBe(true);
    expect(queryClient.getQueryState(historyKey)?.isInvalidated).toBe(true);
    expect(queryClient.getQueryState(otherPersonKey)?.isInvalidated).toBe(false);
  });

  it("rejects an update with the update error", async () => {
    const builder = createQueryBuilder({ data: null, error: { message: "Update denied" } });
    createClientMock.mockReturnValue({ from: vi.fn(() => builder) });
    const { useUpdateMeasurement } = await import("./use-measurements");
    const { result } = renderHookWithQueryClient(useUpdateMeasurement);

    await act(async () => {
      await expect(
        result.current.mutateAsync({ id: "m-1", personId: "p1", updates: { value: 79 } }),
      ).rejects.toThrow("Update denied");
    });
  });

  it("deletes measurement and invalidates queries", async () => {
    const builder = createQueryBuilder({ data: null, error: null });
    createClientMock.mockReturnValue({
      from: vi.fn(() => builder),
    });

    const { useDeleteMeasurement } = await import("./use-measurements");
    const { result, queryClient } = renderHookWithQueryClient(() => useDeleteMeasurement());
    queryClient.setQueryData(measurementsKey, []);
    queryClient.setQueryData(historyKey, { history: [{ id: "m-1", value: 80 }] });
    queryClient.setQueryData(otherPersonKey, []);

    await act(async () => {
      await result.current.mutateAsync({
        id: "m-1",
        personId: "p1",
      });
    });

    expect(builder.delete).toHaveBeenCalled();
    expect(builder.eq).toHaveBeenCalledWith("id", "m-1");
    expect(queryClient.getQueryState(measurementsKey)?.isInvalidated).toBe(true);
    expect(queryClient.getQueryState(historyKey)?.isInvalidated).toBe(true);
    expect(queryClient.getQueryState(otherPersonKey)?.isInvalidated).toBe(false);
  });

  it("rejects deletion and keeps the cached measurements valid on a delete error", async () => {
    const builder = createQueryBuilder({ data: null, error: { message: "Delete denied" } });
    createClientMock.mockReturnValue({ from: vi.fn(() => builder) });
    const { useDeleteMeasurement } = await import("./use-measurements");
    const { result, queryClient } = renderHookWithQueryClient(useDeleteMeasurement);
    queryClient.setQueryData(measurementsKey, []);
    queryClient.setQueryData(historyKey, { history: [] });

    await act(async () => {
      await expect(result.current.mutateAsync({ id: "m-1", personId: "p1" })).rejects.toThrow(
        "Delete denied",
      );
    });
    expect(queryClient.getQueryState(measurementsKey)?.isInvalidated).toBe(false);
    expect(queryClient.getQueryState(historyKey)?.isInvalidated).toBe(false);
  });
});
