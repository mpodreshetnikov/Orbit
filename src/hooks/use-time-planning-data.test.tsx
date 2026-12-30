import { act, renderHook, waitFor } from "@testing-library/react";
import { beforeEach, describe, expect, it, vi } from "vitest";
import { useTimeGoalActions, useTimeGoalPeriods } from "./use-time-goals";
import {
  type NoticeAction,
  type NoticeSettings,
  useTimeNoticeCount,
  useTimeNoticeMutation,
  useTimeNoticeSettings,
  useTimeNotices,
  useTimePushDevices,
} from "./use-time-notices";
import type { TimePlan } from "./use-time-plans";
import {
  type RecurrenceAction,
  useTimeRecurrenceBackfill,
  useTimeRecurrenceMutation,
  useTimeRecurrenceNearest,
  useTimeRecurrencePreview,
  useTimeRecurrenceSeries,
  useTimeRecurringPlanTask,
} from "./use-time-recurrences";
import {
  failure,
  io,
  json,
  paged,
  prime,
  replies,
  requests,
  resetTimeServer,
  setup,
} from "../../test/utils/web/time-hooks";

vi.mock("@/lib/supabase", async () => {
  const { createTimeClientModule } = await import("../../test/utils/web/time-hooks");
  return createTimeClientModule();
});

const scope = { workspaceId: "workspace", memberId: "member" };
const weekStart = "2026-09-07";

beforeEach(() => resetTimeServer());

describe("Time notification hooks", () => {
  const notifications = "time_notifications";
  const memberSettings = "time_member_settings";
  const plannerSettings = "time_planner_preferences";
  const categories = "time_notification_prefs";
  const defaults: NoticeSettings = {
    push_enabled: true,
    badge: "important",
    show_content_on_lock_screen: true,
    categories: {
      planning: { web_push: true },
      tracking: { web_push: true },
      system: { web_push: true },
    },
    reminders_enabled: true,
    reminder_offsets_minutes: [30, 10],
    morning_digest_enabled: false,
    morning_digest_time: "08:00",
  };
  const saved: NoticeSettings = {
    push_enabled: false,
    badge: "off",
    show_content_on_lock_screen: false,
    categories: {
      planning: { web_push: false },
      tracking: { web_push: false },
      system: { web_push: false },
    },
    reminders_enabled: false,
    reminder_offsets_minutes: [],
    morning_digest_enabled: true,
    morning_digest_time: "06:45",
  };

  it.each([
    { important: true, showSnoozed: false },
    { important: false, showSnoozed: true },
  ])("returns both pages of the filtered inbox with options %j", async (options) => {
    const rows = Array.from({ length: 31 }, (_, id) => ({ id: String(id) }));
    replies[notifications] = paged(rows);
    const { result } = renderHook(() => useTimeNotices(scope, options), setup());
    await waitFor(() => expect(result.current.hasNextPage).toBe(true));
    await act(async () => {
      await result.current.fetchNextPage();
    });
    await waitFor(() => expect(result.current.data?.pages.flat()).toEqual(rows));
    expect(result.current.hasNextPage).toBe(false);
    expect(requests.map(({ params }) => [params.get("offset"), params.get("limit")])).toEqual([
      ["0", "30"],
      ["30", "30"],
    ]);
    for (const { params, auth } of requests) {
      expect(auth).toBe("Bearer actor-token");
      expect(params.get("workspace_id")).toBe("eq.workspace");
      expect(params.get("recipient_member_id")).toBe("eq.member");
      expect(params.get("order")).toBe("updated_at.desc,id.asc");
      expect(params.get("priority")).toBe(options.important ? "eq.important" : null);
      expect(params.get("snoozed_until")).toBe(options.showSnoozed ? null : "is.null");
    }
  });

  it.each([failure(), json(null)])("surfaces an unreadable inbox", async (reply) => {
    replies[notifications] = reply;
    const { result } = renderHook(
      () => useTimeNotices(scope, { important: true, showSnoozed: false }),
      setup(),
    );
    await waitFor(() =>
      expect(result.current.error?.message).toBe("Could not read Time notifications"),
    );
  });

  it.each([
    ["important", "0-0/12", 12, "eq.important"],
    ["all", null, 0, null],
  ] as const)(
    "counts the %s unread badge using the exact server count",
    async (badge, range, count, priority) => {
      replies[notifications] = (_params, init) => {
        if (init?.method !== "HEAD") return new Response(null, { status: 405 });
        return new Response(null, { headers: range ? { "content-range": range } : {} });
      };
      const { result } = renderHook(() => useTimeNoticeCount(scope, badge), setup());
      await waitFor(() => expect(result.current.data).toBe(count));
      const { params } = requests[0];
      expect(params.get("priority")).toBe(priority);
      expect(["read_at", "resolved_at", "snoozed_until"].map((key) => params.get(key))).toEqual([
        "is.null",
        "is.null",
        "is.null",
      ]);
    },
  );

  it("leaves disabled or memberless notification queries idle", () => {
    const { result } = renderHook(
      () => [
        useTimeNoticeCount(scope, "off"),
        useTimeNoticeCount({ ...scope, memberId: "" }, "all"),
        useTimeNoticeSettings({ ...scope, memberId: "" }),
        useTimeNotices({ ...scope, memberId: "" }, { important: true, showSnoozed: false }),
      ],
      setup(),
    );
    expect(result.current.map((query) => query.fetchStatus)).toEqual([
      "idle",
      "idle",
      "idle",
      "idle",
    ]);
    expect(requests).toEqual([]);
  });

  it("keeps a failed badge lookup distinct from an empty count", async () => {
    replies[notifications] = failure();
    const { result } = renderHook(() => useTimeNoticeCount(scope, "all"), setup());
    await waitFor(() =>
      expect(result.current.error?.message).toBe("Could not count Time notifications"),
    );
  });

  it.each([
    ["new member", [], [], [], defaults],
    [
      "partial preferences",
      [{ prefs: { notifications: { badge: "all" } } }],
      [],
      [{ category: "tracking", web_push: false }],
      {
        ...defaults,
        badge: "all",
        categories: { ...defaults.categories, tracking: { web_push: false } },
      },
    ],
    [
      "persisted opt-outs",
      [{ prefs: { notifications: saved } }],
      [
        {
          reminders_enabled: false,
          reminder_offsets_minutes: [],
          morning_digest_enabled: true,
          morning_digest_time: "06:45:00",
        },
      ],
      ["system", "planning", "tracking"].map((category) => ({ category, web_push: false })),
      saved,
    ],
  ] as const)(
    "merges notification settings for %s",
    async (_label, member, planner, categoryRows, expected) => {
      replies[memberSettings] = json(member);
      replies[plannerSettings] = json(planner);
      replies[categories] = json(categoryRows);
      const { result } = renderHook(() => useTimeNoticeSettings(scope), setup());
      await waitFor(() => expect(result.current.data).toEqual(expected));
      expect(requests.map(({ path }) => path).sort()).toEqual(
        [memberSettings, plannerSettings, categories].sort(),
      );
      for (const { params } of requests) {
        expect(params.get("member_id")).toBe("eq.member");
        expect(params.get("workspace_id")).toBe("eq.workspace");
      }
    },
  );

  it.each([memberSettings, plannerSettings, categories])(
    "does not replace a failed %s read with defaults",
    async (table) => {
      replies[memberSettings] = json([]);
      replies[plannerSettings] = json([]);
      replies[categories] = json([]);
      replies[table] = failure();
      const { result } = renderHook(() => useTimeNoticeSettings(scope), setup());
      await waitFor(() =>
        expect(result.current.error?.message).toBe("Could not read Time notification settings"),
      );
    },
  );

  it.each([
    [
      { type: "snooze", ids: ["n"], until: "2026-09-08T11:00:00Z" },
      "time_apply_notification_action",
      {
        p_action: "snooze",
        p_notification_ids: ["n"],
        p_snoozed_until: "2026-09-08T11:00:00Z",
      },
      null,
      undefined,
    ],
    [
      { type: "unread", ids: ["n"] },
      "time_apply_notification_action",
      {
        p_action: "unread",
        p_notification_ids: ["n"],
      },
      null,
      undefined,
    ],
    [
      { type: "settings", settings: saved },
      "time_save_notification_preferences",
      { p_patch: saved },
      null,
      undefined,
    ],
    [{ type: "test" }, "time_send_test_notification", {}, "test-notice-id", "test-notice-id"],
    [{ type: "test" }, "time_send_test_notification", {}, { id: "ignored" }, undefined],
  ] satisfies [NoticeAction, string, object, unknown, unknown][])(
    "dispatches %j and invalidates the appropriate workspace data",
    async (action, endpoint, payload, response, expected) => {
      const { wrapper, cache } = setup();
      const invalidated = prime(cache, ["time-notifications", "time-plans"]);
      replies["rpc/" + endpoint] = json(response);
      const { result } = renderHook(() => useTimeNoticeMutation(scope.workspaceId), { wrapper });
      await act(async () => expect(await result.current.mutateAsync(action)).toEqual(expected));
      expect(requests).toEqual([
        expect.objectContaining({
          path: "rpc/" + endpoint,
          body: { p_workspace_id: "workspace", ...payload },
          auth: "Bearer actor-token",
        }),
      ]);
      expect(invalidated()).toEqual(
        action.type === "settings" ? ["time-notifications", "time-plans"] : ["time-notifications"],
      );
    },
  );

  it("refreshes the inbox when a delete fails", async () => {
    const { wrapper, cache } = setup();
    const invalidated = prime(cache, ["time-notifications", "time-plans"]);
    replies["rpc/time_apply_notification_action"] = failure();
    const { result } = renderHook(() => useTimeNoticeMutation(scope.workspaceId), { wrapper });
    await act(async () => {
      await expect(result.current.mutateAsync({ type: "delete", ids: ["n"] })).rejects.toThrow(
        "Could not update Time notifications",
      );
    });
    expect(invalidated()).toEqual(["time-notifications"]);
  });

  it("returns browser subscriptions for the authenticated actor only", async () => {
    const devices = [{ id: "browser", created_at: "2026-09-08T11:00:00Z" }];
    replies.push_subscriptions = json(devices);
    const { result } = renderHook(() => useTimePushDevices(scope.workspaceId), setup());
    await waitFor(() => expect(result.current.data).toEqual(devices));
    expect(requests[0].params.get("auth_user_id")).toBe("eq.actor");
    expect(requests[0].params.get("order")).toBe("created_at.desc");
  });

  it.each([failure(), json(null)])(
    "reports when browser subscriptions are unavailable",
    async (reply) => {
      replies.push_subscriptions = reply;
      const { result } = renderHook(() => useTimePushDevices(scope.workspaceId), setup());
      await waitFor(() =>
        expect(result.current.error?.message).toBe("Could not read browser subscriptions"),
      );
    },
  );

  it("keeps browser subscriptions idle after sign-out", () => {
    io.user = null;
    const { result } = renderHook(() => useTimePushDevices(scope.workspaceId), setup());
    expect(result.current.fetchStatus).toBe("idle");
    expect(requests).toEqual([]);
  });
});

describe("Time goal hooks", () => {
  const progressRpc = "rpc/time_read_goal_periods";
  const table = "time_weekly_goals";
  const goal = {
    id: "goal-a",
    title: "Complete practice",
    week_start: weekStart,
    project_id: "project",
    success_criterion: "Ten sketches",
    outcome_note: null,
    period_closed_at: null,
    completed_at: null,
    continued_from_goal_id: null,
    revision: 3,
    sort_order: 2,
  };

  it.each([
    [{ weekStart }, { p_week_start: weekStart }, ["eq." + weekStart, null]],
    [{ goalId: "goal-a" }, { p_goal_id: "goal-a" }, [null, "eq.goal-a"]],
  ] as const)(
    "merges computed progress with available bindings for %j",
    async (filter, rpcFilter, tableFilters) => {
      replies[progressRpc] = paged([
        { goal_id: "deleted-between-requests" },
        {
          goal_id: "goal-a",
          status: "achieved_late",
          task_ids: ["t1", "t2"],
          completed_task_ids: ["t1"],
          work_seconds: 114,
        },
      ]);
      replies[table] = paged([
        {
          ...goal,
          time_goal_tasks: [{ task_id: "t2", mode: "exclude" }],
          time_goal_directions: [{ direction_id: "d", mode: "include" }],
        },
      ]);
      const { result } = renderHook(() => useTimeGoalPeriods("workspace", filter), setup());
      await waitFor(() =>
        expect(result.current.data).toEqual([
          {
            ...goal,
            status: "achieved_late",
            taskIds: ["t1", "t2"],
            completedTaskIds: ["t1"],
            workSeconds: 114,
            taskBindings: [{ task_id: "t2", mode: "exclude" }],
            directionBindings: [{ direction_id: "d", mode: "include" }],
          },
        ]),
      );
      expect(requests[0].body).toEqual({ p_workspace_id: "workspace", ...rpcFilter });
      expect(["week_start", "id"].map((key) => requests[1].params.get(key))).toEqual(tableFilters);
      expect(requests[1].params.get("deleted_at")).toBe("is.null");
    },
  );

  it("fetches task-bound goal details in batches regardless of the progress page boundary", async () => {
    const progress = Array.from({ length: 501 }, (_, id) => ({
      goal_id: "goal-" + id,
      status: "in_progress",
      task_ids: ["task"],
      completed_task_ids: [],
      work_seconds: id,
    }));
    replies[progressRpc] = paged(progress);
    replies[table] = (params) => {
      const ids = params.get("id")?.match(/goal-\d+/g) ?? [];
      return Response.json(
        ids.map((id) => ({
          ...goal,
          id,
          time_goal_tasks: [],
          time_goal_directions: [],
        })),
      );
    };
    const { result } = renderHook(
      () => useTimeGoalPeriods("workspace", { taskId: "task" }),
      setup(),
    );
    await waitFor(() =>
      expect(result.current.data?.map(({ id, workSeconds }) => [id, workSeconds])).toEqual(
        progress.map((row) => [row.goal_id, row.work_seconds]),
      ),
    );
    const reads = requests.filter(({ path }) => path === progressRpc);
    expect(reads.map(({ params, body }) => [params.get("offset"), body])).toEqual([
      ["0", { p_workspace_id: "workspace", p_task_id: "task" }],
      ["500", { p_workspace_id: "workspace", p_task_id: "task" }],
    ]);
    expect(
      requests
        .filter(({ path }) => path === table)
        .map(({ params }) => params.get("id")?.match(/goal-\d+/g)?.length),
    ).toEqual([100, 100, 100, 100, 100, 1]);
  });

  it("returns an empty result without reading details when no goal periods are visible", async () => {
    replies[progressRpc] = json([]);
    const { result } = renderHook(() => useTimeGoalPeriods("workspace"), setup());
    await waitFor(() => expect(result.current.data).toEqual([]));
    expect(requests.map(({ path }) => path)).toEqual([progressRpc]);
  });

  it.each([undefined, null])("waits for workspace selection (%s)", (workspace) => {
    const { result } = renderHook(() => useTimeGoalPeriods(workspace), setup());
    expect(result.current.fetchStatus).toBe("idle");
    expect(requests).toEqual([]);
  });

  it.each([
    [failure(), "42501"],
    [json(null), undefined],
  ] as const)(
    "reports a failed goal-period read and preserves its SQLSTATE",
    async (reply, code) => {
      replies[progressRpc] = reply;
      const { result } = renderHook(() => useTimeGoalPeriods("workspace"), setup());
      await waitFor(() =>
        expect(result.current.error).toMatchObject({ message: "Time goal request failed", code }),
      );
    },
  );

  const keys = ["time-goals", "time-catalog", "time-trash"];
  const carry = {
    revision: 6,
    next_week_start: "2026-09-14",
    continuation_goal_id: "goal-next",
    continuation_revision: 3,
    kind: "link",
  };

  it("creates a goal, applies a binding and reads a carry preview for its persisted revision", async () => {
    const { wrapper, cache } = setup();
    const invalidated = prime(cache, keys);
    replies["rpc/time_create_weekly_goal"] = json("goal-a");
    replies["rpc/time_update_weekly_goal"] = json(null);
    replies["rpc/time_apply_goal_action"] = json({
      revision: 6,
      continuation_goal_id: null,
      extra_result_column: "discarded",
    });
    replies["rpc/time_preview_goal_carry"] = json(carry);
    const { result } = renderHook(() => useTimeGoalActions("workspace"), { wrapper });
    await act(async () => {
      expect(
        await result.current.createGoal.mutateAsync({
          title: "Complete practice",
          weekStart,
          projectId: "project",
        }),
      ).toBe("goal-a");
      expect(
        await result.current.updateGoal.mutateAsync({
          goalId: "goal-a",
          revision: 4,
          patch: { outcome_note: null },
        }),
      ).toBeUndefined();
      expect(
        await result.current.applyGoalAction.mutateAsync({
          goalId: "goal-a",
          revision: 5,
          action: "include",
          taskIds: ["task"],
          directionIds: ["d"],
          continuationId: null,
          continuationRevision: null,
        }),
      ).toEqual({ revision: 6, continuation_goal_id: null });
      expect(await result.current.previewCarry.mutateAsync("goal-a")).toEqual(carry);
    });
    expect(requests.map(({ path, body }) => [path, body])).toEqual([
      [
        "rpc/time_create_weekly_goal",
        {
          p_workspace_id: "workspace",
          p_project_id: "project",
          p_title: "Complete practice",
          p_week_start: weekStart,
        },
      ],
      [
        "rpc/time_update_weekly_goal",
        {
          p_workspace_id: "workspace",
          p_goal_id: "goal-a",
          p_expected_revision: 4,
          p_patch: { outcome_note: null },
        },
      ],
      [
        "rpc/time_apply_goal_action",
        {
          p_workspace_id: "workspace",
          p_goal_id: "goal-a",
          p_expected_revision: 5,
          p_action: "include",
          p_task_ids: ["task"],
          p_direction_ids: ["d"],
        },
      ],
      ["rpc/time_preview_goal_carry", { p_workspace_id: "workspace", p_goal_id: "goal-a" }],
    ]);
    expect(invalidated()).toEqual(keys);
  });

  it.each([
    ["PT409", keys],
    ["22023", []],
  ] as const)(
    "preserves a %s carry failure and invalidates only on stale revision",
    async (code, expected) => {
      replies["rpc/time_apply_goal_action"] = failure(code);
      const { wrapper, cache } = setup();
      const invalidated = prime(cache, keys);
      const { result } = renderHook(() => useTimeGoalActions("workspace"), { wrapper });
      await act(async () => {
        await expect(
          result.current.applyGoalAction.mutateAsync({
            goalId: "goal-a",
            revision: 6,
            action: "carry",
            note: "Continue next week",
            continuationId: "goal-next",
            continuationRevision: 3,
          }),
        ).rejects.toMatchObject({ code });
      });
      expect(requests[0].body).toEqual({
        p_workspace_id: "workspace",
        p_goal_id: "goal-a",
        p_expected_revision: 6,
        p_action: "carry",
        p_note: "Continue next week",
        p_expected_continuation_id: "goal-next",
        p_expected_continuation_revision: 3,
      });
      expect(invalidated()).toEqual(expected);
    },
  );

  it.each([
    ["time_create_weekly_goal", json(null), undefined],
    ["time_update_weekly_goal", failure("42501"), "42501"],
    ["time_apply_goal_action", json(null), undefined],
    ["time_preview_goal_carry", json(null), undefined],
    ["time_preview_goal_carry", failure("42501"), "42501"],
  ] as const)("rejects an unsuccessful %s", async (endpoint, reply, code) => {
    replies["rpc/" + endpoint] = reply;
    const { result } = renderHook(() => useTimeGoalActions("workspace"), setup());
    await act(async () => {
      const run = {
        time_create_weekly_goal: () =>
          result.current.createGoal.mutateAsync({ projectId: "p", title: "Goal", weekStart }),
        time_update_weekly_goal: () =>
          result.current.updateGoal.mutateAsync({
            goalId: "goal-a",
            revision: 1,
            patch: { title: "Goal" },
          }),
        time_apply_goal_action: () =>
          result.current.applyGoalAction.mutateAsync({
            goalId: "goal-a",
            revision: 1,
            action: "close",
          }),
        time_preview_goal_carry: () => result.current.previewCarry.mutateAsync("goal-a"),
      };
      await expect(run[endpoint]()).rejects.toMatchObject({
        message: "Time goal request failed",
        code,
      });
    });
  });
});

describe("Time recurrence hooks", () => {
  const seriesTable = "time_recurrence_series";
  const plans = "time_plans";
  const keys = ["time-recurrences", "time-plans", "time-tasks", "time-catalog", "time-goals"];
  const plan = {
    id: "plan-a",
    revision: 4,
    kind: "task",
    series_id: "series-a",
    task_id: null,
    deleted_at: null,
    completed_at: null,
    canceled_at: null,
  } as TimePlan;
  const impact = { revision: 4, affected_count: 7, preserved_exceptions: 2 };
  const previewArgs = { seriesId: "series-a", occurrenceDate: weekStart, reset: true };

  it.each([undefined, "series-a"])(
    "reads all recurring series pages with id filter %s",
    async (id) => {
      const rows = Array.from({ length: 501 }, (_, index) => ({ id: "series-" + index }));
      const expected = id ? [{ id }] : rows;
      replies[seriesTable] = paged(expected);
      const { result } = renderHook(
        () => useTimeRecurrenceSeries("workspace", "member", id),
        setup(),
      );
      await waitFor(() => expect(result.current.data).toEqual(expected));
      expect(
        requests.map(({ params }) => [
          params.get("workspace_id"),
          params.get("member_id"),
          params.get("id"),
          params.get("offset"),
        ]),
      ).toEqual(
        id
          ? [["eq.workspace", "eq.member", "eq.series-a", "0"]]
          : [
              ["eq.workspace", "eq.member", null, "0"],
              ["eq.workspace", "eq.member", null, "500"],
            ],
      );
    },
  );

  it.each([
    ["series", failure(), "42501"],
    ["series", json(null), undefined],
    ["nearest", failure(), "42501"],
    ["nearest", json(null), undefined],
  ] as const)("returns a typed error for a failed %s read", async (target, reply, code) => {
    const useRead = target === "series" ? useTimeRecurrenceSeries : useTimeRecurrenceNearest;
    replies[target === "series" ? seriesTable : plans] = reply;
    const { result } = renderHook(() => useRead("workspace", "member", weekStart), setup());
    await waitFor(() =>
      expect(result.current.error).toMatchObject({
        message: "Time recurrence request failed",
        code,
      }),
    );
  });

  it("returns the earliest eligible occurrence per series across pages", async () => {
    const first = { series_id: "series-a", plan_date: "2026-09-08", occurrence_date: weekStart };
    replies[plans] = paged([
      { series_id: null, plan_date: weekStart, occurrence_date: weekStart },
      { series_id: "series-b", plan_date: weekStart, occurrence_date: null },
      first,
      ...Array.from({ length: 497 }, () => ({
        series_id: "series-a",
        plan_date: "2026-09-10",
        occurrence_date: "2026-09-10",
      })),
      { series_id: "series-b", plan_date: "2026-09-11", occurrence_date: "2026-09-11" },
    ]);
    const { result } = renderHook(
      () => useTimeRecurrenceNearest("workspace", "member", weekStart),
      setup(),
    );
    await waitFor(() =>
      expect(result.current.data).toEqual({
        "series-a": { date: "2026-09-08", occurrenceDate: weekStart },
        "series-b": { date: "2026-09-11", occurrenceDate: "2026-09-11" },
      }),
    );
    expect(requests.map(({ params }) => params.get("offset"))).toEqual(["0", "500"]);
    for (const { params } of requests) {
      expect(params.get("plan_date")).toBe("gte." + weekStart);
      expect(params.get("order")).toBe("plan_date.asc,id.asc");
      expect(["deleted_at", "completed_at", "canceled_at"].map((key) => params.get(key))).toEqual([
        "is.null",
        "is.null",
        "is.null",
      ]);
    }
  });

  it("leaves recurrence queries idle without a member or backfill date", () => {
    const { result } = renderHook(
      () => [
        useTimeRecurrenceSeries("workspace", ""),
        useTimeRecurrenceNearest("workspace", "", weekStart),
        useTimeRecurrenceBackfill("workspace"),
      ],
      setup(),
    );
    expect(result.current.map((query) => query.fetchStatus)).toEqual(["idle", "idle", "idle"]);
    expect(requests).toEqual([]);
  });

  it.each([
    [
      { type: "create", requestId: "request-a", fields: { title: "Weekly" } },
      "time_create_series",
      {
        p_request_id: "request-a",
        p_fields: { title: "Weekly" },
      },
    ],
    [
      {
        type: "apply",
        series: { id: "series-a", revision: 4 },
        change: {
          type: "split",
          occurrence_date: weekStart,
          reset_exceptions: true,
        },
      },
      "time_apply_series_action",
      {
        p_series_id: "series-a",
        p_expected_revision: 4,
        p_action: {
          type: "split",
          occurrence_date: weekStart,
          reset_exceptions: true,
        },
      },
    ],
  ] satisfies [RecurrenceAction, string, object][])(
    "submits %j with workspace scope",
    async (action, endpoint, payload) => {
      const { wrapper, cache } = setup();
      const invalidated = prime(cache, keys);
      replies["rpc/" + endpoint] = json("series-a");
      const { result } = renderHook(() => useTimeRecurrenceMutation("workspace"), { wrapper });
      await act(async () => expect(await result.current.mutateAsync(action)).toBe("series-a"));
      expect(requests).toEqual([
        expect.objectContaining({
          path: "rpc/" + endpoint,
          body: { p_workspace_id: "workspace", ...payload },
        }),
      ]);
      expect(invalidated()).toEqual(keys);
    },
  );

  it.each([
    [failure("PT409"), "PT409", keys],
    [failure("42501"), "42501", keys],
    [failure("22023"), "22023", []],
    [json(null), undefined, []],
  ] as const)(
    "refreshes series after a conflict or denial, with SQLSTATE %s",
    async (reply, code, expected) => {
      const { wrapper, cache } = setup();
      const invalidated = prime(cache, keys);
      replies["rpc/time_apply_series_action"] = reply;
      const { result } = renderHook(() => useTimeRecurrenceMutation("workspace"), { wrapper });
      await act(async () => {
        await expect(
          result.current.mutateAsync({
            type: "apply",
            series: { id: "series-a", revision: 4 },
            change: { type: "pause" },
          }),
        ).rejects.toMatchObject({ message: "Time recurrence request failed", code });
      });
      expect(invalidated()).toEqual(expected);
    },
  );

  it("returns the impact of resetting exceptions on a specific occurrence", async () => {
    replies["rpc/time_preview_series_action"] = json(impact);
    const { result } = renderHook(() => useTimeRecurrencePreview("workspace"), setup());
    await act(async () => expect(await result.current.mutateAsync(previewArgs)).toEqual(impact));
    expect(requests[0].body).toEqual({
      p_workspace_id: "workspace",
      p_series_id: "series-a",
      p_occurrence_date: weekStart,
      p_reset_exceptions: true,
    });
  });

  it.each([
    ["SQL failure", failure("PT409"), "PT409"],
    ...[null, 8, [], {}].map((data) => [JSON.stringify(data), json(data), undefined] as const),
  ] as const)("rejects a malformed preview (%s)", async (_label, reply, code) => {
    replies["rpc/time_preview_series_action"] = reply;
    const { result } = renderHook(() => useTimeRecurrencePreview("workspace"), setup());
    await act(async () => {
      await expect(result.current.mutateAsync(previewArgs)).rejects.toMatchObject({
        message: "Time recurrence request failed",
        code,
      });
    });
  });

  it("runs a dated backfill and invalidates the workspace plan list", async () => {
    const { wrapper, cache } = setup();
    const invalidated = prime(cache, keys);
    replies["rpc/time_backfill_series"] = json(3);
    const { result } = renderHook(() => useTimeRecurrenceBackfill("workspace", weekStart), {
      wrapper,
    });
    await waitFor(() => expect(result.current.data).toBe(3));
    expect(requests[0].body).toEqual({ p_workspace_id: "workspace", p_through: weekStart });
    expect(invalidated()).toEqual(["time-plans"]);
  });

  it("preserves a backfill failure and keeps the existing plan list cached", async () => {
    const { wrapper, cache } = setup();
    const invalidated = prime(cache, keys);
    replies["rpc/time_backfill_series"] = failure("42501");
    const { result } = renderHook(() => useTimeRecurrenceBackfill("workspace", weekStart), {
      wrapper,
    });
    await waitFor(() => expect(result.current.error).toMatchObject({ code: "42501" }));
    expect(invalidated()).toEqual([]);
  });

  it.each([
    ["missing plan", undefined],
    ["ordinary plan", { ...plan, series_id: null }],
    ["meeting", { ...plan, kind: "meeting" }],
    ["linked task", { ...plan, task_id: "task-a" }],
    ["deleted", { ...plan, deleted_at: weekStart }],
    ["completed", { ...plan, completed_at: weekStart }],
    ["canceled", { ...plan, canceled_at: weekStart }],
  ] as const)("does not materialize %s", (_label, candidate) => {
    const { result } = renderHook(() => useTimeRecurringPlanTask("workspace", candidate), setup());
    expect(result.current.fetchStatus).toBe("idle");
    expect(requests).toEqual([]);
  });

  it("materializes an open task occurrence with its current revision", async () => {
    const { wrapper, cache } = setup();
    const invalidated = prime(cache, keys);
    replies["rpc/time_materialize_plan_task"] = json("task-a");
    const { result } = renderHook(() => useTimeRecurringPlanTask("workspace", plan), { wrapper });
    await waitFor(() => expect(result.current.data).toBe("task-a"));
    expect(requests[0].body).toEqual({
      p_workspace_id: "workspace",
      p_plan_id: "plan-a",
      p_expected_revision: 4,
    });
    expect(invalidated()).toEqual(keys.slice(1));
  });

  it.each([
    [failure("PT409"), "PT409"],
    [json(null), undefined],
  ] as const)("does not invalidate task data when materialization fails", async (reply, code) => {
    const { wrapper, cache } = setup();
    const invalidated = prime(cache, keys);
    replies["rpc/time_materialize_plan_task"] = reply;
    const { result } = renderHook(() => useTimeRecurringPlanTask("workspace", plan), { wrapper });
    await waitFor(() =>
      expect(result.current.error).toMatchObject({
        message: "Time recurrence request failed",
        code,
      }),
    );
    expect(invalidated()).toEqual([]);
  });
});
