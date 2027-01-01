import { act, renderHook, waitFor } from "@testing-library/react";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import {
  failure,
  json,
  io,
  paged,
  prime,
  replies,
  requests,
  resetTimeServer,
  setup,
} from "../../test/utils/web/time-hooks";
import {
  type CalendarAction,
  useTimeCalendarAvailability,
  useTimeCalendarConnect,
  useTimeCalendarMutation,
  useTimeCalendarRange,
  useTimeCalendarRoster,
  useTimeCalendarSettings,
} from "./use-time-calendar";
import {
  type TimePlanAction,
  normalizeCalendarPlans,
  useTimePlanMutation,
  useTimePlannerPreferences,
  useTimePlans,
} from "./use-time-plans";

vi.mock("@/lib/supabase", async () => {
  const { createTimeClientModule } = await import("../../test/utils/web/time-hooks");
  return createTimeClientModule();
});

beforeEach(() => resetTimeServer());
afterEach(() => vi.unstubAllGlobals());

const workspace = "workspace";
const member = "member";
const day = "2026-09-07";

describe("Time planner operations", () => {
  const range = "rpc/time_calendar_range";
  const table = "time_plans";
  const preferences = "time_planner_preferences";

  it("only hides a calendar projection that explicitly opts out of the planner", () => {
    const native = { id: "native", source: "manual", calendar: { visible_in_view: false } };
    const visible = { id: "visible", source: "calendar", calendar: { visible_in_view: true } };
    expect(
      normalizeCalendarPlans([
        native,
        visible,
        { id: "hidden", source: "calendar", calendar: { visible_in_view: false } },
      ]),
    ).toEqual([native, visible]);
  });

  it("reads consecutive Google projection windows and merges overlapping records by ID", async () => {
    const { cache, wrapper } = setup();
    const local = { id: "local", source: "manual", revision: 1 };
    const first = [
      local,
      { id: "busy" },
      { id: "details", revision: 7 },
      { id: "completed", completed_at: day },
      { id: "hidden", source: "calendar", calendar: { visible_in_view: false } },
    ];
    const second = [
      { ...local, revision: 2 },
      { id: "available", source: "calendar" },
      { id: "canceled", canceled_at: day },
    ];
    let window = 0;
    replies[range] = () => Response.json([first, second][window++]);
    const { result } = renderHook(
      () =>
        useTimePlans(workspace, {
          memberId: member,
          from: "2026-01-01",
          to: "2027-03-01",
          openOnly: true,
        }),
      { wrapper },
    );
    await waitFor(() =>
      expect(result.current.data).toEqual([
        { ...local, revision: 2 },
        { id: "busy", source: "calendar", is_read_only: true, calendarMasked: true },
        {
          id: "details",
          revision: 7,
          source: "calendar",
          is_read_only: true,
          calendarMasked: false,
        },
        { id: "available", source: "calendar" },
      ]),
    );
    expect(requests.map(({ body }) => body)).toEqual([
      { p_workspace_id: workspace, p_member_id: member, p_from: "2026-01-01", p_to: "2027-01-02" },
      { p_workspace_id: workspace, p_member_id: member, p_from: "2027-01-03", p_to: "2027-03-01" },
    ]);
    expect(cache.isFetching()).toBe(0);
  });

  it.each([
    [false, { deleted_at: "is.null", hidden_by_series: null }],
    [true, { deleted_at: "not.is.null", hidden_by_series: "eq.false" }],
  ] as const)("reads record pages for a task with trash %s", async (trash, filters) => {
    const rows = Array.from({ length: 501 }, (_, id) => ({ id: "plan-" + id }));
    replies[table] = paged(rows);
    const { result } = renderHook(
      () =>
        useTimePlans(workspace, {
          taskId: "task",
          memberId: member,
          from: day,
          to: "2026-09-09",
          openOnly: true,
          trash,
        }),
      setup(),
    );
    await waitFor(() => expect(result.current.data).toEqual(rows));
    expect(requests.map(({ params }) => params.get("offset"))).toEqual(["0", "500"]);
    for (const { params } of requests) {
      expect(params.getAll("plan_date")).toEqual(["gte." + day, "lte.2026-09-09"]);
      expect(Object.fromEntries(params)).toMatchObject({
        task_id: "eq.task",
        member_id: "eq.member",
        completed_at: "is.null",
        canceled_at: "is.null",
        order: "plan_date.asc,sort_order.asc,id.asc",
      });
      expect(params.get("deleted_at")).toBe(filters.deleted_at);
      expect(params.get("hidden_by_series")).toBe(filters.hidden_by_series);
    }
  });

  it("keeps plan queries idle without a member or task", () => {
    const { result } = renderHook(() => useTimePlans(workspace, {}), setup());
    expect(result.current.fetchStatus).toBe("idle");
    expect(requests).toEqual([]);
  });

  it("requests one inclusive window at the provider's 366-day boundary", async () => {
    const rows = [{ id: "done", source: "native", completed_at: day }];
    replies[range] = json(rows);
    const { result } = renderHook(
      () => useTimePlans(workspace, { memberId: member, from: "2028-01-01", to: "2029-01-01" }),
      setup(),
    );
    await waitFor(() => expect(result.current.data).toEqual(rows));
    expect(requests.map(({ body }) => body)).toEqual([
      { p_workspace_id: workspace, p_member_id: member, p_from: "2028-01-01", p_to: "2029-01-01" },
    ]);
  });

  it.each([
    ["unbounded task", { taskId: "task" }, { task_id: "eq.task", deleted_at: "is.null" }],
    [
      "member plans starting on a day",
      { memberId: member, from: day },
      { member_id: "eq.member", task_id: null, deleted_at: "is.null" },
    ],
    [
      "member plans ending on a day",
      { memberId: member, to: day },
      { member_id: "eq.member", task_id: null, deleted_at: "is.null" },
    ],
    [
      "member trash",
      { memberId: member, trash: true, from: day, to: day },
      {
        member_id: "eq.member",
        hidden_by_series: "eq.false",
        deleted_at: "not.is.null",
        plan_date: "gte." + day,
      },
    ],
  ] as const)("reads %s from persisted plans", async (_label, target, filters) => {
    const rows = [{ id: "plan" }];
    replies[table] = json(rows);
    const { result } = renderHook(() => useTimePlans(workspace, target), setup());
    await waitFor(() => expect(result.current.data).toEqual(rows));
    expect(requests.map(({ path }) => path)).toEqual([table]);
    for (const [filter, value] of Object.entries(filters)) {
      expect(requests[0].params.get(filter)).toBe(value);
    }
    expect(requests[0].params.get("completed_at")).toBeNull();
    expect(requests[0].params.get("canceled_at")).toBeNull();
    expect(requests[0].params.getAll("plan_date")).toEqual([
      ...("from" in target ? [`gte.${target.from}`] : []),
      ...("to" in target ? [`lte.${target.to}`] : []),
    ]);
    if ("taskId" in target) {
      expect(requests[0].params.get("member_id")).toBeNull();
    }
  });

  it.each([
    [table, failure(), "42501"],
    [table, json(null), undefined],
    [range, failure(), "42501"],
    [range, json(null), undefined],
    [range, json({}), undefined],
  ] as const)("surfaces an unreadable %s response", async (path, reply, code) => {
    replies[path] = reply;
    const target = path === table ? { taskId: "task" } : { memberId: member, from: day, to: day };
    const { result } = renderHook(() => useTimePlans(workspace, target), setup());
    await waitFor(() =>
      expect(result.current.error).toMatchObject({
        message: "Time planner request failed",
        code,
      }),
    );
  });

  it.each([
    { rows: [] },
    {
      rows: [
        {
          goal_minutes: 90,
          work_weekdays: [1, 3],
          planner_sort: "time",
          planner_agenda: "by_day",
          default_slot_minutes: 45,
          goals_grouping: "manual",
          today_goals_collapsed: true,
        },
      ],
    },
  ])("loads member-specific or default preferences for $rows", async ({ rows }) => {
    replies[preferences] = json(rows);
    const expected = rows[0] ?? {
      goal_minutes: 240,
      work_weekdays: [1, 2, 3, 4, 5],
      planner_sort: "manual",
      planner_agenda: "week_grid",
      default_slot_minutes: 30,
      goals_grouping: "project",
      today_goals_collapsed: false,
    };
    const { result } = renderHook(() => useTimePlannerPreferences(workspace, member), setup());
    await waitFor(() => expect(result.current.data).toEqual(expected));
    expect(requests[0].params.get("member_id")).toBe("eq.member");
  });

  it("keeps a failed planner preference lookup distinct from an absent settings row", async () => {
    replies[preferences] = failure("42501");
    const { result } = renderHook(() => useTimePlannerPreferences(workspace, member), setup());
    await waitFor(() => expect(result.current.error).toMatchObject({ code: "42501" }));
  });

  it.each([
    [null, member],
    ["actor", ""],
  ] as const)("keeps preference lookups idle without a session or member", async (user, target) => {
    io.user = user;
    const { result } = renderHook(() => useTimePlannerPreferences(workspace, target), setup());
    await act(async () => {});
    expect(result.current.fetchStatus).toBe("idle");
    expect(requests).toEqual([]);
  });

  const keys = ["time-plans", "time-tasks", "time-catalog", "time-goals"];
  const fields = {
    kind: "task",
    team_id: "team",
    new_task: { title: "Practice" },
    plan_date: day,
    time_mode: "date_only",
  } as const;
  const meeting = {
    kind: "meeting",
    team_id: "team",
    title: "Discuss practice",
    plan_date: day,
    time_mode: "timed",
  } as const;
  const changes = [
    [
      { type: "create", requestId: "request", fields },
      "time_create_plan",
      { p_request_id: "request", p_fields: fields },
      keys,
    ],
    [
      { type: "create", requestId: "request", fields: meeting },
      "time_create_plan",
      { p_request_id: "request", p_fields: meeting },
      ["time-plans"],
    ],
    [
      { type: "apply", plan: { id: "plan", revision: 2 }, change: { type: "reopen" } },
      "time_apply_plan_action",
      { p_plan_id: "plan", p_expected_revision: 2, p_action: { type: "reopen" } },
      ["time-plans"],
    ],
    [
      {
        type: "reorder",
        memberId: member,
        date: day,
        plans: [
          { id: "B", revision: 2 },
          { id: "A", revision: 4 },
        ],
      },
      "time_reorder_plans",
      {
        p_member_id: member,
        p_plan_date: day,
        p_items: [
          { id: "B", revision: 2 },
          { id: "A", revision: 4 },
        ],
      },
      ["time-plans"],
    ],
    [
      { type: "preferences", patch: { default_slot_minutes: 45 } },
      "time_save_planner_preferences",
      { p_patch: { default_slot_minutes: 45 } },
      ["time-plans"],
    ],
  ] satisfies [TimePlanAction, string, object, string[]][];

  it.each(changes)(
    "applies %j and refreshes the affected features",
    async (action, endpoint, payload, expected) => {
      const { wrapper, cache } = setup();
      const invalidated = prime(cache, keys);
      replies["rpc/" + endpoint] = json("plan");
      const { result } = renderHook(() => useTimePlanMutation(workspace), { wrapper });
      await act(async () => expect(await result.current.mutateAsync(action)).toBe("plan"));
      expect(requests).toEqual([
        expect.objectContaining({
          path: "rpc/" + endpoint,
          body: { p_workspace_id: workspace, ...payload },
        }),
      ]);
      expect(invalidated()).toEqual(expected);
      expect(
        cache
          .getMutationCache()
          .getAll()
          .map(({ options }) => options.mutationKey),
      ).toEqual([["time-plans", "actor", workspace]]);
    },
  );

  it.each([
    ["PT409", ["time-plans"]],
    ["42501", ["time-plans"]],
    ["22023", []],
  ] as const)(
    "reports a failed plan write (%s) with case-specific cache refresh",
    async (code, expected) => {
      const { wrapper, cache } = setup();
      const invalidated = prime(cache, keys);
      replies["rpc/time_create_plan"] = failure(code);
      const { result } = renderHook(() => useTimePlanMutation(workspace), { wrapper });
      await act(async () => {
        await expect(
          result.current.mutateAsync({ type: "create", requestId: "request", fields }),
        ).rejects.toMatchObject({ code });
      });
      expect(invalidated()).toEqual(expected);
    },
  );
});

describe("Time Google Calendar controls", () => {
  const accounts = "rpc/time_calendar_list_accounts";
  const calendars = "rpc/time_calendar_list_calendars";
  const attention = "rpc/time_calendar_attention";
  const range = "rpc/time_calendar_request_range";
  const base = [{ id: "account", label: "Personal" }];
  const imported = [{ id: "calendar", summary: "Appointments" }];

  it.each([
    [false, "actor"],
    [true, null],
  ] as const)(
    "keeps availability and account settings idle without enabled access and an actor",
    async (enabled, actor) => {
      io.user = actor;
      const fetch = vi.fn();
      vi.stubGlobal("fetch", fetch);
      renderHook(() => useTimeCalendarAvailability(enabled), setup());
      renderHook(() => useTimeCalendarSettings(workspace, enabled), setup());
      await act(async () => {});
      expect(fetch).not.toHaveBeenCalled();
      expect(requests).toEqual([]);
    },
  );

  it("uses a stable workspace cache and polls only an open settings view", async () => {
    replies[accounts] = json(base);
    replies[calendars] = json(imported);
    replies[attention] = json([]);
    const roster = setup();
    const settings = setup();
    const standalone = renderHook(() => useTimeCalendarRoster(workspace, true), roster);
    const dialog = renderHook(() => useTimeCalendarSettings(workspace, true), settings);
    await waitFor(() => {
      expect(standalone.result.current.data).toEqual({ accounts: base, calendars: imported });
      expect(dialog.result.current.data).toEqual({
        accounts: base,
        calendars: imported,
        attention: [],
      });
    });
    const root = ["time-plans", "actor", workspace, "google-calendar"];
    expect(roster.cache.getQueryCache().find({ queryKey: [...root, "roster"] })).toMatchObject({
      options: { refetchInterval: false },
    });
    expect(settings.cache.getQueryCache().find({ queryKey: [...root, "roster"] })).toMatchObject({
      options: { refetchInterval: 10000 },
    });
    expect(settings.cache.getQueryData([...root, "attention"])).toEqual([]);
    expect(requests.find(({ path }) => path === attention)?.body).toEqual({
      p_workspace_id: workspace,
    });
  });

  it("does not request calendar coverage for an empty roster", async () => {
    const { result } = renderHook(
      () =>
        useTimeCalendarRange(workspace, { from: day, to: day }, { today: day, zone: "UTC" }, []),
      setup(),
    );
    await act(async () => {});
    expect(result.current).toMatchObject({
      status: "idle",
      clipped: false,
      connectionError: false,
    });
    expect(requests).toEqual([]);
  });

  it("refreshes only the current workspace planner ranges after Google coverage becomes ready", async () => {
    replies[range] = json({ status: "ready", clipped: false });
    const bounds = { from: day, to: day };
    const local = { today: day, zone: "UTC" };
    const { cache, wrapper } = setup();
    const own = ["time-plans", "actor", workspace, "range", bounds];
    const other = ["time-plans", "actor", "other-workspace", "range", bounds];
    const preferences = ["time-plans", "actor", workspace, "preferences"];
    for (const key of [own, other, preferences]) cache.setQueryData(key, []);
    const { result } = renderHook(
      () => useTimeCalendarRange(workspace, bounds, local, ["google"]),
      { wrapper },
    );
    await waitFor(() =>
      expect(result.current).toMatchObject({
        status: "ready",
        clipped: false,
        connectionError: false,
      }),
    );
    expect(
      cache.getQueryData([
        "time-google-calendar-range",
        "actor",
        workspace,
        bounds,
        local,
        ["google"],
      ]),
    ).toEqual({
      status: "ready",
      clipped: false,
    });
    expect(cache.getQueryState(own)?.isInvalidated).toBe(true);
    expect(cache.getQueryState(other)?.isInvalidated).toBe(false);
    expect(cache.getQueryState(preferences)?.isInvalidated).toBe(false);
  });

  it.each([
    [true, true],
    ["true", false],
    [false, false],
  ] as const)("treats a calendar feature flag of %j as %s", async (enabled, expected) => {
    const fetch = vi.fn(async () => Response.json({ enabled }));
    vi.stubGlobal("fetch", fetch);
    const { result } = renderHook(() => useTimeCalendarAvailability(true), setup());
    await waitFor(() => expect(result.current.data).toBe(expected));
    expect(fetch).toHaveBeenCalledWith(
      "/api/time/calendar/status",
      expect.objectContaining({ cache: "no-store" }),
    );
  });

  it("reports when the calendar status service is unavailable", async () => {
    vi.stubGlobal("fetch", async () => new Response(null, { status: 503 }));
    const { result } = renderHook(() => useTimeCalendarAvailability(true), setup());
    await waitFor(() =>
      expect(result.current.error?.message).toBe("Could not check Google Calendar availability"),
    );
  });

  it.each([
    [json([]), failure(), { accounts: [], calendars: [] }],
    [json(base), json(imported), { accounts: base, calendars: imported }],
  ] as const)(
    "returns only calendars for an owned account",
    async (accountReply, calendarReply, expected) => {
      replies[accounts] = accountReply;
      replies[calendars] = calendarReply;
      const { result } = renderHook(() => useTimeCalendarRoster(workspace, true), setup());
      await waitFor(() => expect(result.current.data).toEqual(expected));
      expect(requests.map(({ body }) => body)).toEqual([
        { p_workspace_id: workspace },
        { p_workspace_id: workspace },
      ]);
    },
  );

  it.each([
    [accounts, "Could not read Google Calendar accounts"],
    [calendars, "Could not read Google calendars"],
  ] as const)("distinguishes a failed roster lookup at %s", async (failed, message) => {
    replies[accounts] = json(base);
    replies[calendars] = json(imported);
    replies[failed] = failure();
    const { result } = renderHook(() => useTimeCalendarRoster(workspace, true), setup());
    await waitFor(() => expect(result.current.error?.message).toBe(message));
  });

  it("retries settings and joins sync issues to the refreshed roster", async () => {
    const issues = [{ id: "problem", state: "conflict", title: "Appointment" }];
    replies[accounts] = json(base);
    replies[calendars] = json(imported);
    replies[attention] = failure();
    const { result } = renderHook(() => useTimeCalendarSettings(workspace, true), setup());
    await waitFor(() =>
      expect(result.current).toMatchObject({ isError: true, isPending: false, data: undefined }),
    );
    replies[attention] = json(issues);
    await act(async () => {
      await result.current.refetch();
    });
    await waitFor(() =>
      expect(result.current).toMatchObject({
        isError: false,
        isPending: false,
        data: { accounts: base, calendars: imported, attention: issues },
      }),
    );
  });

  it.each([
    [
      json({ status: "idle", clipped: true }),
      { status: "idle", clipped: false, connectionError: false },
    ],
    [
      json({ status: "outside", clipped: true }),
      { status: "outside", clipped: true, connectionError: false },
    ],
    [
      json({ status: "error", clipped: false }),
      { status: "error", clipped: false, connectionError: true },
    ],
    ...[null, 8, [], { status: "unknown", clipped: true }, { status: "ready", clipped: "yes" }].map(
      (data) => [json(data), { status: "error", clipped: false, connectionError: false }] as const,
    ),
    [failure(), { status: "error", clipped: false, connectionError: false }],
  ] as const)(
    "normalizes server range status into a safe public state",
    async (reply, expected) => {
      replies[range] = reply;
      const { result } = renderHook(
        () =>
          useTimeCalendarRange(workspace, { from: day, to: day }, { today: day, zone: "UTC" }, [
            "calendar",
          ]),
        setup(),
      );
      await waitFor(() => expect(result.current).toMatchObject(expected));
      expect(requests[0].body).toEqual({ p_workspace_id: workspace, p_from: day, p_to: day });
    },
  );

  const actions = [
    [
      { type: "account", id: "account", patch: { import_declined: true } },
      "update_account",
      { p_account_id: "account", p_patch: { import_declined: true } },
    ],
    [
      { type: "calendar", id: "calendar", patch: { keep_imported: false } },
      "update_calendar",
      { p_calendar_id: "calendar", p_patch: { keep_imported: false } },
    ],
    [{ type: "sync", id: "account" }, "sync_now", { p_account_id: "account" }],
    [{ type: "pause", id: "account" }, "pause", { p_account_id: "account" }],
    [{ type: "resume", id: "account" }, "resume", { p_account_id: "account" }],
    [
      { type: "disconnect", id: "account", keep: false },
      "disconnect",
      { p_account_id: "account", p_keep_imported: false },
    ],
    [
      { type: "export", id: "plan", calendarId: "calendar" },
      "set_export",
      { p_plan_id: "plan", p_enabled: true, p_calendar_id: "calendar" },
    ],
    [{ type: "detach", id: "link" }, "detach", { p_link_id: "link" }],
    [{ type: "recreate", id: "link" }, "recreate_event", { p_link_id: "link" }],
    [{ type: "delete", id: "link" }, "delete_event", { p_link_id: "link" }],
    [
      { type: "deletions", id: "calendar", apply: false },
      "resolve_deletions",
      { p_calendar_id: "calendar", p_apply: false },
    ],
    [
      { type: "conflict", id: "link", group: "time", choice: "google" },
      "resolve_conflict",
      { p_link_id: "link", p_group: "time", p_choice: "google" },
    ],
  ] satisfies [CalendarAction, string, object][];

  it.each(actions)(
    "writes %j through its calendar RPC and refreshes the planner",
    async (action, endpoint, payload) => {
      const { wrapper, cache } = setup();
      const invalidated = prime(cache, ["time-plans", "time-tasks"]);
      replies["rpc/time_calendar_" + endpoint] = json(null);
      const { result } = renderHook(() => useTimeCalendarMutation(workspace), { wrapper });
      await act(async () => expect(await result.current.mutateAsync(action)).toBeUndefined());
      expect(requests).toEqual([
        expect.objectContaining({
          path: "rpc/time_calendar_" + endpoint,
          body: { p_workspace_id: workspace, ...payload },
        }),
      ]);
      expect(invalidated()).toEqual(["time-plans"]);
    },
  );

  it("reports failed calendar writes and leaves the previous planner data fresh", async () => {
    const { wrapper, cache } = setup();
    const invalidated = prime(cache, ["time-plans"]);
    replies["rpc/time_calendar_pause"] = failure();
    const { result } = renderHook(() => useTimeCalendarMutation(workspace), { wrapper });
    await act(async () => {
      await expect(result.current.mutateAsync({ type: "pause", id: "account" })).rejects.toThrow(
        "Google Calendar could not apply the change",
      );
    });
    expect(invalidated()).toEqual([]);
  });

  it.each([
    [() => new Response(null, { status: 503 }), "Could not open Google Calendar authorization"],
    [
      () => Response.json({ url: "https://accounts.google.com.example.test/consent" }),
      "Unexpected Google consent location",
    ],
  ] as const)("refuses to open an unusable consent destination", async (reply, message) => {
    const fetch = vi.fn(reply);
    vi.stubGlobal("fetch", fetch);
    const { result } = renderHook(() => useTimeCalendarConnect(workspace), setup());
    await act(async () => {
      await expect(
        result.current.mutateAsync({ accessMode: "read_write", accountId: "account" }),
      ).rejects.toThrow(message);
    });
    expect(fetch).toHaveBeenCalledWith(
      "/api/time/calendar/connect",
      expect.objectContaining({
        method: "POST",
        body: JSON.stringify({
          workspaceId: workspace,
          accessMode: "read_write",
          accountId: "account",
        }),
      }),
    );
  });
});
