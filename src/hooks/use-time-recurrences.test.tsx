import { act, renderHook, waitFor } from "@testing-library/react";
import { beforeEach, expect, it, vi } from "vitest";
import {
  json,
  paged,
  prime,
  replies,
  requests,
  resetTimeServer,
  setup,
} from "../../test/utils/web/time-hooks";
import type { TimePlan } from "./use-time-plans";
import {
  useTimeRecurrenceBackfill,
  useTimeRecurrenceMutation,
  useTimeRecurrenceNearest,
  useTimeRecurringPlanTask,
} from "./use-time-recurrences";

vi.mock("@/lib/supabase", async () => {
  const { createTimeClientModule } = await import("../../test/utils/web/time-hooks");
  return createTimeClientModule();
});

const workspace = "workspace";
const member = "member";
const today = "2028-03-01";

beforeEach(() => resetTimeServer());

it("scopes a recurrence mutation to the current account and workspace", async () => {
  replies["rpc/time_apply_series_action"] = json("new-revision");
  const { cache, wrapper } = setup();
  const invalidated = prime(cache, ["time-recurrences", "time-plans"]);
  const { result } = renderHook(() => useTimeRecurrenceMutation(workspace), { wrapper });
  await act(async () => {
    await expect(
      result.current.mutateAsync({
        type: "apply",
        series: { id: "series", revision: 3 },
        change: { type: "pause" },
      }),
    ).resolves.toBe("new-revision");
  });
  expect(
    cache
      .getMutationCache()
      .getAll()
      .map(({ options }) => options.mutationKey),
  ).toEqual([["time-recurrences", "actor", workspace]]);
  expect(requests[0]).toMatchObject({
    path: "rpc/time_apply_series_action",
    body: {
      p_workspace_id: workspace,
      p_series_id: "series",
      p_expected_revision: 3,
      p_action: { type: "pause" },
    },
  });
  expect(invalidated()).toEqual(["time-recurrences", "time-plans"]);
});

it("backfills recurrence placement through the requested day and refreshes only the planner", async () => {
  replies["rpc/time_backfill_series"] = json(2);
  const { cache, wrapper } = setup();
  const invalidated = prime(cache, ["time-plans", "time-recurrences"]);
  const { result } = renderHook(() => useTimeRecurrenceBackfill(workspace, today), { wrapper });
  await waitFor(() => expect(result.current.data).toBe(2));
  expect(cache.getQueryData(["time-recurrences", "actor", workspace, "backfill", today])).toBe(2);
  expect(requests[0]).toMatchObject({
    auth: "Bearer actor-token",
    body: { p_workspace_id: workspace, p_through: today },
  });
  expect(invalidated()).toEqual(["time-plans"]);
});

it("materializes an open task occurrence using its exact revision", async () => {
  const plan = {
    id: "slot",
    revision: 7,
    series_id: "series",
    kind: "task",
    task_id: null,
  } as TimePlan;
  const materialized = { ...plan, revision: 8, task_id: "generated-task" };
  replies["rpc/time_materialize_plan_task"] = json(materialized);
  const { cache, wrapper } = setup();
  const invalidated = prime(cache, [
    "time-plans",
    "time-tasks",
    "time-catalog",
    "time-goals",
    "time-recurrences",
  ]);
  const { result } = renderHook(() => useTimeRecurringPlanTask(workspace, plan), { wrapper });
  await waitFor(() => expect(result.current.data).toEqual(materialized));
  expect(cache.getQueryData(["time-recurrences", "actor", workspace, "task", "slot", 7])).toEqual(
    materialized,
  );
  expect(requests[0]).toMatchObject({
    auth: "Bearer actor-token",
    body: { p_workspace_id: workspace, p_plan_id: "slot", p_expected_revision: 7 },
  });
  expect(invalidated()).toEqual(["time-plans", "time-tasks", "time-catalog", "time-goals"]);
});

it("preserves the original date of each nearest occurrence across a full results page", async () => {
  const rows = [
    { series_id: "moved", plan_date: "2028-03-02", occurrence_date: "2028-02-29" },
    ...Array.from({ length: 499 }, () => ({
      series_id: "moved",
      plan_date: "2028-04-04",
      occurrence_date: "2028-04-04",
    })),
    { series_id: "future", plan_date: "2028-04-05", occurrence_date: "2028-04-05" },
  ];
  replies.time_plans = paged(rows);
  const { cache, wrapper } = setup();
  const { result } = renderHook(() => useTimeRecurrenceNearest(workspace, member, today), {
    wrapper,
  });
  const nearest = {
    moved: { date: "2028-03-02", occurrenceDate: "2028-02-29" },
    future: { date: "2028-04-05", occurrenceDate: "2028-04-05" },
  };
  await waitFor(() => expect(result.current.data).toEqual(nearest));
  expect(
    cache.getQueryData(["time-plans", "actor", workspace, "recurrence-nearest", member, today]),
  ).toEqual(nearest);
  expect(requests.map(({ params }) => params.get("offset"))).toEqual(["0", "500"]);
  const firstPageSize = Number(requests[0].params.get("limit"));
  expect(Number(requests[1].params.get("offset"))).toBe(firstPageSize);
  for (const { params } of requests) {
    expect(params.get("order")).toBe("plan_date.asc,id.asc");
    expect(params.get("plan_date")).toBe("gte.2028-03-01");
    expect(params.get("member_id")).toBe("eq.member");
  }
});
