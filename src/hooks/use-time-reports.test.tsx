import React, { type ReactNode } from "react";
import { QueryClient, QueryClientProvider } from "@tanstack/react-query";
import { act, renderHook, waitFor } from "@testing-library/react";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import {
  TimeExportLimit,
  useTimeAuditExport,
  useTimeExportSlices,
  useTimeWorkReport,
  useTimeWorkSlices,
  type ReportInput,
  type WorkReport,
} from "./use-time-reports";

type RpcResult = { data: unknown; error: { code: string } | null };
type RpcCall = {
  name: string;
  args: unknown;
  range?: [number, number];
  header?: [string, string];
  signal?: AbortSignal;
};

const io = vi.hoisted(() => ({
  userId: "user-a" as string | null,
  rpc: vi.fn(),
  received: vi.fn<(call: RpcCall) => RpcResult>(),
  authorization: vi.fn(async (_client: unknown, userId: string | null) => `Bearer ${userId}`),
}));
vi.mock("@/lib/supabase", () => ({ createClient: () => ({ rpc: io.rpc }) }));
vi.mock("./use-time-workspace", () => ({
  authorization: io.authorization,
  useTimeUserId: () => io.userId,
}));

const input: ReportInput = {
  workspaceId: "home",
  members: ["person"],
  from: "2026-01-02T00:00:00Z",
  to: "2026-01-03T00:00:00Z",
  filters: { sources: ["timer"], workspace_id: "stale" },
  group: "task",
};
const args = {
  p_member_ids: ["person"],
  p_from: input.from,
  p_to: input.to,
  p_filter: { sources: ["timer"], workspace_id: "home" },
};
const report: WorkReport = {
  total_seconds: 900,
  overlap_seconds: 0,
  sum_by_task_seconds: 900,
  active_days: 1,
  task_count: 1,
  has_running: false,
  source_seconds: { timer: 900, manual: 0, from_plan: 0 },
  rows: [],
  days: [],
};

const setup = () => {
  const client = new QueryClient();
  return {
    cache: client,
    wrapper: ({ children }: { children: ReactNode }) => (
      <QueryClientProvider client={client}>{children}</QueryClientProvider>
    ),
  };
};

beforeEach(() => {
  io.userId = "user-a";
  io.authorization.mockClear();
  io.received.mockReset().mockReturnValue({ data: report, error: null });
  io.rpc.mockReset().mockImplementation((name: string, args: unknown) => {
    const call: RpcCall = { name, args };
    const builder = {
      range(from: number, to: number) {
        call.range = [from, to];
        return builder;
      },
      abortSignal(signal: AbortSignal) {
        call.signal = signal;
        return builder;
      },
      setHeader(name: string, value: string) {
        call.header = [name, value];
        return builder;
      },
      then(resolve: (result: RpcResult) => void, reject: (error: unknown) => void) {
        return Promise.resolve(io.received(call)).then(resolve, reject);
      },
    };
    return builder;
  });
});

afterEach(() => vi.useRealTimers());

describe("Time report reads", () => {
  it.each(["input", "user"] as const)(
    "waits for the %s before starting either report read",
    (missing) => {
      if (missing === "user") io.userId = null;
      const validInput = missing === "input" ? undefined : input;
      const { result } = renderHook(
        () => ({
          aggregate: useTimeWorkReport(validInput),
          slices: useTimeWorkSlices(validInput, 0, 25),
        }),
        setup(),
      );
      expect(result.current.aggregate.fetchStatus).toBe("idle");
      expect(result.current.slices.fetchStatus).toBe("idle");
      expect(io.rpc).not.toHaveBeenCalled();
    },
  );

  it("requests the selected aggregation and sends the current workspace and authorization", async () => {
    const { result } = renderHook(() => useTimeWorkReport(input), setup());
    await waitFor(() => expect(result.current.data).toEqual(report));
    expect(io.received).toHaveBeenCalledExactlyOnceWith({
      name: "time_report",
      args: { ...args, p_group_by: "task" },
      header: ["Authorization", "Bearer user-a"],
      signal: expect.any(AbortSignal),
    });
  });

  it.each([null, "unexpected", [], { active_days: 2 }])(
    "does not accept an invalid report payload (%j)",
    async (data) => {
      io.received.mockReturnValue({ data, error: null });
      const { result } = renderHook(() => useTimeWorkReport(input), setup());
      await waitFor(() => expect(result.current.error?.message).toBe("Could not load time report"));
      expect(result.current.data).toBeUndefined();
      expect(io.rpc).toHaveBeenCalledOnce();
    },
  );

  it("polls a running report at fifteen seconds and stops after the server reports it stopped", async () => {
    vi.useFakeTimers();
    io.received.mockReturnValueOnce({ data: { ...report, has_running: true }, error: null });
    const setupReport = setup();
    const key = ["time-reports", "user-a", "home", "report", input];
    renderHook(() => useTimeWorkReport(input), setupReport);
    await act(() => vi.advanceTimersByTimeAsync(0));
    expect(setupReport.cache.getQueryData(key)).toEqual({ ...report, has_running: true });
    expect(io.rpc).toHaveBeenCalledTimes(1);
    await act(() => vi.advanceTimersByTimeAsync(14_999));
    expect(io.rpc).toHaveBeenCalledTimes(1);
    await act(() => vi.advanceTimersByTimeAsync(1));
    expect(setupReport.cache.getQueryData(key)).toEqual(report);
    expect(io.rpc).toHaveBeenCalledTimes(2);
    await act(() => vi.advanceTimersByTimeAsync(30_000));
    expect(io.rpc).toHaveBeenCalledTimes(2);
  });

  it("reads exact inclusive pages and forwards cancellation and errors", async () => {
    const rows = [{ interval_id: "entry" }];
    io.received.mockReturnValueOnce({ data: rows, error: null });
    const renderPage = renderHook(({ page }) => useTimeWorkSlices(input, page, 25), {
      ...setup(),
      initialProps: { page: 2 },
    });
    await waitFor(() => expect(renderPage.result.current.data).toEqual(rows));
    expect(io.received).toHaveBeenNthCalledWith(1, {
      name: "time_interval_slices",
      args,
      range: [50, 74],
      header: ["Authorization", "Bearer user-a"],
      signal: expect.any(AbortSignal),
    });
    io.received.mockReturnValueOnce({ data: null, error: { code: "unavailable" } });
    renderPage.rerender({ page: 3 });
    await waitFor(() =>
      expect(renderPage.result.current.error?.message).toBe("Could not load time records"),
    );
    expect(io.received).toHaveBeenNthCalledWith(2, expect.objectContaining({ range: [75, 99] }));
  });
});

describe("Time report export requests", () => {
  it("reads successive pages in order and includes the shorter final page", async () => {
    const first = Array.from({ length: 500 }, (_, index) => ({ interval_id: `row-${index}` }));
    const last = [{ interval_id: "last" }];
    io.received
      .mockReturnValueOnce({ data: first, error: null })
      .mockReturnValueOnce({ data: last, error: null });
    const exportQuery = setup();
    const { result } = renderHook(() => useTimeExportSlices("home"), exportQuery);
    const exportFilter = { mutationKey: ["time-reports", "user-a", "home", "export"], exact: true };
    await act(async () => {
      const reading = result.current.mutateAsync(input);
      expect(exportQuery.cache.isMutating(exportFilter)).toBe(1);
      await expect(reading).resolves.toEqual([...first, ...last]);
    });
    expect(exportQuery.cache.isMutating(exportFilter)).toBe(0);
    expect(io.received.mock.calls.flat()).toEqual([
      {
        name: "time_interval_slices",
        args,
        range: [0, 499],
        header: ["Authorization", "Bearer user-a"],
      },
      {
        name: "time_interval_slices",
        args,
        range: [500, 999],
        header: ["Authorization", "Bearer user-a"],
      },
    ]);
  });

  it.each([50_000, 50_001])(
    "enforces the 50,000-row cap when the report has %d rows",
    async (length) => {
      const rows = Array.from({ length: 500 }, () => ({ interval_id: "row" }));
      io.received.mockImplementation(({ range }) => ({
        data: rows.slice(0, Math.max(0, length - (range?.[0] ?? 0))),
        error: null,
      }));
      const { result } = renderHook(() => useTimeExportSlices("home"), setup());
      await act(async () => {
        const reading = result.current.mutateAsync(input);
        if (length === 50_000) await expect(reading).resolves.toHaveLength(50_000);
        else await expect(reading).rejects.toBeInstanceOf(TimeExportLimit);
      });
      expect(io.received).toHaveBeenCalledTimes(101);
      expect(io.received).toHaveBeenLastCalledWith(
        expect.objectContaining({ range: [50_000, 50_499] }),
      );
    },
  );

  it("audits the exact export filters and member scope and reports an audit rejection", async () => {
    io.received.mockReturnValueOnce({ data: null, error: { code: "denied" } });
    const { result } = renderHook(() => useTimeAuditExport("home"), setup());
    await act(async () => {
      await expect(
        result.current.mutateAsync({ input, format: "pdf", rowCount: 23 }),
      ).rejects.toThrow("Could not record the report export");
    });
    expect(io.received).toHaveBeenCalledExactlyOnceWith({
      name: "time_audit_report_export",
      args: {
        p_workspace_id: "home",
        p_from: input.from,
        p_to: input.to,
        p_filter: { sources: ["timer"], workspace_id: "home", member_ids: ["person"] },
        p_format: "pdf",
        p_row_count: 23,
      },
      header: ["Authorization", "Bearer user-a"],
    });
  });
});
