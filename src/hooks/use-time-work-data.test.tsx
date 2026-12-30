import { act, renderHook, waitFor } from "@testing-library/react";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import {
  type DraftAction,
  type DraftPreview,
  useTimeDraftMutation,
  useTimeDraftPreview,
  useTimeDrafts,
} from "./use-time-drafts";
import {
  type ReportInput,
  TimeExportLimit,
  useTimeAuditExport,
  useTimeExportSlices,
  useTimeWorkReport,
  useTimeWorkSlices,
} from "./use-time-reports";
import { type TrackingTimerSnapshot, useTimeTimer, useTimeTimerCommand } from "./use-time-tracking";
import { useTimeWorkEntries, useTimeWorkMutation } from "./use-time-tracking-entries";
import {
  type TrashAction,
  useCatalogTrashPreview,
  useTimeTrash,
  useTimeTrashMutation,
} from "./use-time-trash";
import {
  failure,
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

afterEach(() => {
  vi.restoreAllMocks();
  vi.useRealTimers();
  localStorage.clear();
});

beforeEach(() => resetTimeServer(105));

const start = "2026-09-07T10:00:00Z";
const end = "2026-09-07T11:00:00Z";

describe("Time draft hooks", () => {
  const keys = [
    "time-drafts",
    "time-tasks",
    "time-catalog",
    "time-goals",
    "time-plans",
    "time-trash",
    "time-tracking",
    "time-reports",
    "time-notifications",
  ];
  const preview: DraftPreview = {
    draft_id: "draft",
    revision: 3,
    op_keys: ["first", "dependent"],
    preview_hash: "hash",
    operations: [
      {
        op_key: "first",
        op_type: "create_task",
        base_snapshot: null,
        current: null,
        args: { title: "Plan session" },
        status: "ready",
        error_code: null,
        depends_on: [],
      },
    ],
  };
  const confirmation: DraftAction = { type: "confirm", preview, requestId: "request" };

  it("reads a draft list across the 200-row boundary scoped to the workspace", async () => {
    const rows = Array.from({ length: 201 }, (_, index) => ({ id: "draft-" + index }));
    replies.time_drafts = paged(rows);
    const { result } = renderHook(() => useTimeDrafts("workspace"), setup());
    await waitFor(() => expect(result.current.data).toEqual(rows));
    expect(
      requests.map(({ params, auth }) => [
        params.get("workspace_id"),
        params.get("order"),
        params.get("offset"),
        auth,
      ]),
    ).toEqual([
      ["eq.workspace", "created_at.desc,id.asc", "0", "Bearer actor-token"],
      ["eq.workspace", "created_at.desc,id.asc", "200", "Bearer actor-token"],
    ]);
  });

  it.each([
    [failure(), "42501"],
    [json(null), undefined],
  ] as const)("reports a failed draft-list read", async (reply, code) => {
    replies.time_drafts = reply;
    const { result } = renderHook(() => useTimeDrafts("workspace"), setup());
    await waitFor(() =>
      expect(result.current.error).toMatchObject({ message: "Time draft request failed", code }),
    );
  });

  it("scopes list and decision state to the signed-in actor and workspace", async () => {
    replies.time_drafts = json([]);
    replies["rpc/time_reject_draft"] = json(null);
    const { cache, wrapper } = setup();
    const { result } = renderHook(
      () => ({
        drafts: useTimeDrafts("workspace"),
        decision: useTimeDraftMutation("workspace"),
      }),
      { wrapper },
    );
    await waitFor(() => expect(result.current.drafts.data).toEqual([]));
    const key = cache
      .getQueryCache()
      .findAll()
      .find((item) => item.queryKey[0] === "time-drafts")?.queryKey;
    expect(key).toEqual(["time-drafts", "actor", "workspace", "list"]);
    await act(async () => {
      await result.current.decision.mutateAsync({
        type: "reject",
        draft: { id: "draft", revision: 3 },
      });
    });
    const currentMutation = cache.getMutationCache().getAll().at(-1);
    expect(currentMutation?.options.mutationKey).toEqual(["time-drafts", "actor", "workspace"]);
  });

  it("does not fetch an unnamed draft or a disabled preview", () => {
    const { result } = renderHook(
      () => [
        useTimeDraftPreview("workspace", "", 0),
        useTimeDraftPreview("workspace", "draft", 3, ["first"], false),
      ],
      setup(),
    );
    expect(result.current.map((query) => query.fetchStatus)).toEqual(["idle", "idle"]);
    expect(requests).toEqual([]);
  });

  it("fetches a fresh preview when selected operation keys change", async () => {
    const first = { ...preview, op_keys: ["first"], preview_hash: "hash-first" };
    replies["rpc/time_preview_draft"] = json(first);
    const { result, rerender } = renderHook(
      (selected) => useTimeDraftPreview("workspace", "draft", 3, selected),
      { ...setup(), initialProps: ["first"] },
    );
    await waitFor(() => expect(result.current.data).toEqual(first));
    replies["rpc/time_preview_draft"] = json(preview);
    rerender(["first", "dependent"]);
    await waitFor(() => expect(result.current.data).toEqual(preview));
    expect(requests.map(({ body }) => body)).toEqual([
      { p_workspace_id: "workspace", p_draft_id: "draft", p_op_keys: ["first"] },
      { p_workspace_id: "workspace", p_draft_id: "draft", p_op_keys: ["first", "dependent"] },
    ]);
  });

  it.each([
    ["SQL failure", failure("PT409"), "PT409"],
    ...[null, 8, [], {}].map((data) => [JSON.stringify(data), json(data), undefined] as const),
  ] as const)("rejects an unusable draft preview (%s)", async (_label, reply, code) => {
    replies["rpc/time_preview_draft"] = reply;
    const { result } = renderHook(() => useTimeDraftPreview("workspace", "draft", 3), setup());
    await waitFor(() =>
      expect(result.current.error).toMatchObject({ message: "Time draft request failed", code }),
    );
  });

  it("confirms exactly the previewed operations and refreshes the affected workspace views", async () => {
    const { wrapper, cache } = setup();
    const invalidated = prime(cache, keys);
    const receipt = { id: "draft", status: "applied", revision: 4, ops_applied: 2, ops_skipped: 0 };
    replies["rpc/time_confirm_draft"] = json(receipt);
    const { result } = renderHook(() => useTimeDraftMutation("workspace"), { wrapper });
    await act(async () => expect(await result.current.mutateAsync(confirmation)).toEqual(receipt));
    expect(requests).toEqual([
      expect.objectContaining({
        path: "rpc/time_confirm_draft",
        body: {
          p_workspace_id: "workspace",
          p_draft_id: "draft",
          p_expected_revision: 3,
          p_op_keys: ["first", "dependent"],
          p_preview_hash: "hash",
          p_request_id: "request",
        },
      }),
    ]);
    expect(invalidated()).toEqual(keys);
  });

  it.each([
    ["database conflict", failure("PT409"), "PT409", undefined],
    [
      "operation conflict",
      json({ error_code: "stale", op_key: "dependent" }),
      "stale",
      "dependent",
    ],
    ...[null, 8, []].map(
      (data) => [JSON.stringify(data), json(data), undefined, undefined] as const,
    ),
  ] as const)(
    "refreshes only drafts after confirmation fails (%s)",
    async (_label, reply, code, opKey) => {
      const { wrapper, cache } = setup();
      const invalidated = prime(cache, keys);
      replies["rpc/time_confirm_draft"] = reply;
      const { result } = renderHook(() => useTimeDraftMutation("workspace"), { wrapper });
      await act(async () => {
        await expect(result.current.mutateAsync(confirmation)).rejects.toMatchObject({
          message: "Time draft request failed",
          code,
          opKey,
        });
      });
      expect(invalidated()).toEqual(["time-drafts"]);
    },
  );

  it.each([true, false])(
    "preserves the reject reason and handles approval races without a fabricated receipt (%s)",
    async (denied) => {
      const { wrapper, cache } = setup();
      const invalidated = prime(cache, keys);
      replies["rpc/time_reject_draft"] = denied ? failure("PT409") : json(null);
      const { result } = renderHook(() => useTimeDraftMutation("workspace"), { wrapper });
      await act(async () => {
        const resultPromise = result.current.mutateAsync({
          type: "reject",
          draft: { id: "draft", revision: 3 },
          note: "Work already scheduled",
        });
        if (denied) await expect(resultPromise).rejects.toMatchObject({ code: "PT409" });
        else await expect(resultPromise).resolves.toBeNull();
      });
      expect(requests[0].body).toEqual({
        p_workspace_id: "workspace",
        p_draft_id: "draft",
        p_expected_revision: 3,
        p_note: "Work already scheduled",
      });
      expect(invalidated()).toEqual(denied ? ["time-drafts"] : keys);
    },
  );
});

describe("Time work entry hooks", () => {
  const table = "time_work_intervals";
  const keys = [
    "time-tracking",
    "time-reports",
    "time-goals",
    "time-plans",
    "time-tasks",
    "time-catalog",
  ];
  const interval = { id: "interval", revision: 4, start_at: start, end_at: end };
  const action = { type: "edit_interval", start_at: start, end_at: end } as const;

  it("uses overlapping date bounds and scopes joined sessions for an active interval", async () => {
    replies[table] = paged([interval]);
    const { result } = renderHook(
      () =>
        useTimeWorkEntries("workspace", {
          from: start,
          to: end,
          memberId: "member",
          taskId: "task",
          planId: "plan",
          intervalId: "interval",
        }),
      setup(),
    );
    await waitFor(() => expect(result.current.data).toEqual([interval]));
    expect(Object.fromEntries(requests[0].params)).toMatchObject({
      workspace_id: "eq.workspace",
      or: "(end_at.is.null,end_at.gt." + start + ")",
      start_at: "lt." + end,
      member_id: "eq.member",
      "session.task_id": "eq.task",
      "session.plan_id": "eq.plan",
      id: "eq.interval",
      deleted_at: "is.null",
      hidden_by_session: "eq.false",
      "session.deleted_at": "is.null",
      order: "start_at.desc,id.asc",
    });
  });

  it("reads both directly deleted and session-hidden work entries in the trash across pages", async () => {
    const entries = Array.from({ length: 501 }, (_, id) => ({
      id: "interval-" + id,
      hidden_by_session: id === 500,
    }));
    replies[table] = paged(entries);
    const { result } = renderHook(() => useTimeWorkEntries("workspace", { trash: true }), setup());
    await waitFor(() => expect(result.current.data).toEqual(entries));
    expect(
      requests.map(({ params }) => [
        params.get("or"),
        params.get("offset"),
        params.get("deleted_at"),
      ]),
    ).toEqual([
      ["(deleted_at.not.is.null,hidden_by_session.is.true)", "0", null],
      ["(deleted_at.not.is.null,hidden_by_session.is.true)", "500", null],
    ]);
  });

  it("waits for the workspace before reading entries", () => {
    const { result } = renderHook(() => useTimeWorkEntries(null, {}), setup());
    expect(result.current.fetchStatus).toBe("idle");
    expect(requests).toEqual([]);
  });

  it.each([
    [
      () =>
        Response.json({ code: "22023", details: "end", message: "invalid_time" }, { status: 400 }),
      { code: "22023", details: "end", reason: "invalid_time" },
    ],
    [json(null), { code: undefined, details: undefined, reason: undefined }],
  ] as const)("preserves details from an unreadable interval page", async (reply, expected) => {
    replies[table] = reply;
    const { result } = renderHook(() => useTimeWorkEntries("workspace", {}), setup());
    await waitFor(() =>
      expect(result.current.error).toMatchObject({
        message: "Time tracking request failed",
        ...expected,
      }),
    );
  });

  it("saves a backdated work entry using its idempotency key and refreshes related views", async () => {
    const { wrapper, cache } = setup();
    const invalidated = prime(cache, keys);
    replies["rpc/time_create_work_entry"] = json(interval);
    const { result } = renderHook(() => useTimeWorkMutation("workspace"), { wrapper });
    const fields = {
      start_at: start,
      end_at: end,
      new_task: { team_id: "team", title: "Practice" },
    };
    await act(async () =>
      expect(await result.current.mutateAsync({ requestId: "new-entry", fields })).toEqual(
        interval,
      ),
    );
    expect(requests).toEqual([
      expect.objectContaining({
        path: "rpc/time_create_work_entry",
        body: {
          p_workspace_id: "workspace",
          p_request_id: "new-entry",
          p_fields: fields,
        },
      }),
    ]);
    expect(invalidated()).toEqual(keys);
  });

  it.each([
    [null, keys],
    ["PT409", keys],
    ["22023", []],
  ] as const)("submits a revision-checked edit with database result %s", async (code, expected) => {
    const { wrapper, cache } = setup();
    const invalidated = prime(cache, keys);
    replies["rpc/time_apply_work_action"] = code ? failure(code) : json(interval);
    const { result } = renderHook(() => useTimeWorkMutation("workspace"), { wrapper });
    await act(async () => {
      const resultPromise = result.current.mutateAsync({ id: "interval", revision: 3, action });
      if (code) await expect(resultPromise).rejects.toMatchObject({ code });
      else await expect(resultPromise).resolves.toEqual(interval);
    });
    expect(requests[0].body).toEqual({
      p_workspace_id: "workspace",
      p_target_id: "interval",
      p_expected_revision: 3,
      p_action: action,
    });
    expect(invalidated()).toEqual(expected);
  });
});

describe("Time timer hooks", () => {
  const read = "rpc/time_read_timer";
  const write = "rpc/time_apply_timer_command";
  const keys = [
    "time-tracking",
    "time-reports",
    "time-tasks",
    "time-plans",
    "time-catalog",
    "time-goals",
  ];
  const timer = {
    state: null,
    sessions: [],
    intervals: [],
    server_time: "2026-09-07T10:00:01.500Z",
  } satisfies TrackingTimerSnapshot;
  const command = { revision: 4, action: { type: "start", task_id: "task" } } as const;

  it.each([
    [timer.server_time, 1500],
    ["invalid timestamp", 0],
  ] as const)(
    "calculates timer skew from server timestamp %s",
    async (server_time, clockOffset) => {
      vi.setSystemTime(new Date(start));
      const snapshot = { ...timer, server_time };
      replies[read] = json(snapshot);
      const { result } = renderHook(() => useTimeTimer("workspace", "member"), setup());
      await waitFor(() => expect(result.current.data).toEqual({ ...snapshot, clockOffset }));
      expect(requests[0].body).toEqual({ p_workspace_id: "workspace" });
    },
  );

  it.each([
    ["database denial", failure(), "42501"],
    ["missing response", json(null), undefined],
    ["missing sessions", json({ ...timer, sessions: null }), "invalid_response"],
    ["missing intervals", json({ ...timer, intervals: null }), "invalid_response"],
  ] as const)("rejects a timer read with %s", async (_label, reply, code) => {
    replies[read] = reply;
    const { result } = renderHook(() => useTimeTimer("workspace", "member"), setup());
    await waitFor(() =>
      expect(result.current.error).toMatchObject({
        message: "Time tracking request failed",
        code,
      }),
    );
  });

  it("keeps timer reads idle without a member", () => {
    const { result } = renderHook(() => useTimeTimer("workspace", ""), setup());
    expect(result.current.fetchStatus).toBe("idle");
    expect(requests).toEqual([]);
  });

  it("reuses a failed command request id, then commits the corrected timer snapshot", async () => {
    vi.setSystemTime(new Date(start));
    const { wrapper, cache } = setup();
    const invalidated = prime(cache, keys);
    const { result } = renderHook(() => useTimeTimerCommand("workspace"), { wrapper });
    replies[write] = failure("57014");
    await act(async () => {
      await expect(result.current.mutateAsync(command)).rejects.toMatchObject({ code: "57014" });
    });
    const [first] = requests;
    const device = localStorage.getItem("orbit-time-device");
    expect(device).toMatch(/^[a-f0-9-]{36}$/);
    expect(first.body).toEqual({
      p_workspace_id: "workspace",
      p_request_id: expect.stringMatching(/^[a-f0-9-]{36}$/),
      p_expected_revision: 4,
      p_action: { type: "start", task_id: "task", device_id: device },
    });
    replies[write] = json(timer);
    await act(async () =>
      expect(await result.current.mutateAsync(command)).toEqual({ ...timer, clockOffset: 1500 }),
    );
    expect(requests[1].body).toEqual(first.body);
    expect(cache.getQueryData(["time-tracking", "actor", "workspace", "timer"])).toEqual({
      ...timer,
      clockOffset: 1500,
    });
    expect(invalidated()).toEqual(keys);
    await act(async () => {
      await result.current.mutateAsync(command);
    });
    expect(requests[2].body).toEqual(
      expect.objectContaining({
        p_request_id: expect.stringMatching(/^[a-f0-9-]{36}$/),
        p_action: { type: "start", task_id: "task", device_id: device },
      }),
    );
    expect(requests[2].body).not.toEqual(first.body);
  });

  it("accepts a timer command when browser storage is unavailable", async () => {
    vi.setSystemTime(new Date(start));
    vi.spyOn(Storage.prototype, "getItem").mockImplementation(() => {
      throw new DOMException("Storage blocked", "SecurityError");
    });
    replies[write] = json(timer);
    const { result } = renderHook(() => useTimeTimerCommand("workspace"), setup());
    await act(async () =>
      expect(await result.current.mutateAsync(command)).toEqual({ ...timer, clockOffset: 1500 }),
    );
    expect(requests[0].body).toMatchObject({
      p_expected_revision: 4,
      p_action: { type: "start", task_id: "task" },
    });
    expect(requests[0].body).not.toMatchObject({ p_action: { device_id: expect.anything() } });
  });

  it("rejects a missing command response without populating the timer cache", async () => {
    replies[write] = json(null);
    const { wrapper, cache } = setup();
    const { result } = renderHook(() => useTimeTimerCommand("workspace"), { wrapper });
    await act(async () => {
      await expect(result.current.mutateAsync(command)).rejects.toMatchObject({
        message: "Time tracking request failed",
      });
    });
    expect(cache.getQueryData(["time-tracking", "actor", "workspace", "timer"])).toBeUndefined();
  });
});

describe("Time reporting hooks", () => {
  const input: ReportInput = {
    workspaceId: "workspace",
    members: ["member"],
    from: start,
    to: end,
    group: "task",
    filters: { project_id: "project", workspace_id: "untrusted" },
  };
  const params = {
    p_member_ids: ["member"],
    p_from: start,
    p_to: end,
    p_filter: { workspace_id: "workspace", project_id: "project" },
  };
  const totals = {
    total_seconds: 45,
    overlap_seconds: 5,
    sum_by_task_seconds: 50,
    active_days: 1,
    task_count: 2,
    has_running: true,
    source_seconds: { timer: 45, manual: 0, from_plan: 0 },
    rows: [],
    days: [{ day: "2026-09-07", seconds: 45 }],
  };
  const report = "rpc/time_report";
  const slices = "rpc/time_interval_slices";
  const audit = "rpc/time_audit_report_export";

  it.each([true, false])("returns report totals with running state %s", async (has_running) => {
    replies[report] = json({ ...totals, has_running });
    const { result } = renderHook(() => useTimeWorkReport(input), setup());
    await waitFor(() => expect(result.current.data).toEqual({ ...totals, has_running }));
    expect(requests[0].body).toEqual({ ...params, p_group_by: "task" });
  });

  it.each([
    ["SQL failure", failure()],
    ...[null, 8, [], {}].map((data) => [JSON.stringify(data), json(data)] as const),
  ] as const)("reports a broken totals response (%s)", async (_label, reply) => {
    replies[report] = reply;
    const { result } = renderHook(() => useTimeWorkReport(input), setup());
    await waitFor(() => expect(result.current.error?.message).toBe("Could not load time report"));
  });

  it("keeps report and slice queries idle while scope is unset", () => {
    const { result } = renderHook(
      () => [useTimeWorkReport(), useTimeWorkSlices(undefined, 2, 20)],
      setup(),
    );
    expect(result.current.map((query) => query.fetchStatus)).toEqual(["idle", "idle"]);
    expect(requests).toEqual([]);
  });

  it("reads the requested slice page using the report filters", async () => {
    const rows = Array.from({ length: 42 }, (_, id) => ({ id: "slice-" + id }));
    replies[slices] = paged(rows);
    const { result } = renderHook(() => useTimeWorkSlices(input, 2, 20), setup());
    await waitFor(() =>
      expect(result.current.data).toEqual([{ id: "slice-40" }, { id: "slice-41" }]),
    );
    expect(requests[0].body).toEqual(params);
    expect(requests[0].params.get("offset")).toBe("40");
    expect(requests[0].params.get("limit")).toBe("20");
  });

  it.each([failure(), json(null)])("surfaces an unavailable slice page", async (reply) => {
    replies[slices] = reply;
    const { result } = renderHook(() => useTimeWorkSlices(input, 2, 20), setup());
    await waitFor(() => expect(result.current.error?.message).toBe("Could not load time records"));
  });

  it("exports more than a single page of slices without an on-screen limit", async () => {
    const rows = Array.from({ length: 501 }, (_, id) => ({ id: "slice-" + id }));
    replies[slices] = paged(rows);
    const { result } = renderHook(() => useTimeExportSlices("workspace"), setup());
    await act(async () => expect(await result.current.mutateAsync(input)).toEqual(rows));
    expect(requests.map(({ params: query, body }) => [query.get("offset"), body])).toEqual([
      ["0", params],
      ["500", params],
    ]);
  });

  it("rejects an export when the 50,001st record arrives", async () => {
    const rows = Array.from({ length: 50_001 }, () => ({ id: "slice" }));
    replies[slices] = paged(rows);
    const { result } = renderHook(() => useTimeExportSlices("workspace"), setup());
    await act(async () => {
      await expect(result.current.mutateAsync(input)).rejects.toBeInstanceOf(TimeExportLimit);
    });
    expect(requests).toHaveLength(101);
    expect(requests.at(-1)?.params.get("offset")).toBe("50000");
  });

  it.each([false, true])(
    "audits the export filters, members, format and row count (%s failure)",
    async (rejected) => {
      const { result } = renderHook(() => useTimeAuditExport("workspace"), setup());
      replies[audit] = rejected ? failure() : json(null);
      await act(async () => {
        const resultPromise = result.current.mutateAsync({ input, format: "pdf", rowCount: 45 });
        if (rejected)
          await expect(resultPromise).rejects.toThrow("Could not record the report export");
        else await expect(resultPromise).resolves.toBeUndefined();
      });
      expect(requests[0].body).toEqual({
        p_workspace_id: "workspace",
        p_from: start,
        p_to: end,
        p_format: "pdf",
        p_row_count: 45,
        p_filter: { workspace_id: "workspace", project_id: "project", member_ids: ["member"] },
      });
    },
  );
});

describe("Time catalog trash hooks", () => {
  const list = "rpc/time_list_trash";
  const preview = "rpc/time_preview_catalog_trash";
  const item = { kind: "project", id: "project", revision: 17 } as const;
  const keys = ["time-trash", "time-catalog", "time-tasks", "time-goals", "time-plans"];

  it("reads the stable trash list beyond the first page", async () => {
    const rows = Array.from({ length: 501 }, (_, id) => ({ id: "trash-" + id, kind: "task" }));
    replies[list] = paged(rows);
    const { result } = renderHook(() => useTimeTrash("workspace"), setup());
    await waitFor(() => expect(result.current.data).toEqual(rows));
    expect(
      requests.map(({ params, body }) => [params.get("offset"), params.get("order"), body]),
    ).toEqual([
      ["0", "deleted_at.desc,kind.asc,id.asc", { p_workspace_id: "workspace" }],
      ["500", "deleted_at.desc,kind.asc,id.asc", { p_workspace_id: "workspace" }],
    ]);
  });

  it.each([
    [list, failure(), "42501"],
    [list, json(null), undefined],
    [preview, failure(), "42501"],
    [preview, json(null), undefined],
  ] as const)("propagates %s failures to the caller", async (path, reply, code) => {
    replies[path] = reply;
    const useRead: () => { error: Error | null } =
      path === list
        ? () => useTimeTrash("workspace")
        : () => useCatalogTrashPreview("workspace", item);
    const { result } = renderHook(useRead, setup());
    await waitFor(() =>
      expect(result.current.error).toMatchObject({
        message: "Time trash request failed",
        code,
      }),
    );
  });

  it("reads the impact for the selected revision and waits for selection beforehand", async () => {
    const impact = { directions: 1, goals: 2, tasks: 5, openTasks: 3 };
    replies[preview] = json(impact);
    const { result, rerender } = renderHook(
      (selected: typeof item | undefined) => useCatalogTrashPreview("workspace", selected),
      { ...setup(), initialProps: undefined as typeof item | undefined },
    );
    expect(result.current.fetchStatus).toBe("idle");
    expect(requests).toEqual([]);
    rerender(item);
    await waitFor(() => expect(result.current.data).toEqual(impact));
    expect(requests[0].body).toEqual({
      p_workspace_id: "workspace",
      p_kind: "project",
      p_id: "project",
      p_expected_revision: 17,
    });
  });

  it.each([
    [
      { ...item, type: "restore", mode: "kept_children" },
      "time_restore_trash_item",
      { p_mode: "kept_children" },
      null,
      keys,
    ],
    [
      { ...item, type: "purge", count: 8 },
      "time_purge_trash_item",
      { p_confirm_count: 8 },
      null,
      keys,
    ],
    [
      { ...item, type: "purge", count: 8 },
      "time_purge_trash_item",
      { p_confirm_count: 8 },
      "PT409",
      keys,
    ],
    [
      { ...item, type: "purge", count: 8 },
      "time_purge_trash_item",
      { p_confirm_count: 8 },
      "42501",
      [],
    ],
  ] satisfies [TrashAction, string, object, string | null, string[]][])(
    "dispatches %j with a revision and refreshes affected rows on success or conflict",
    async (action, endpoint, payload, code, expected) => {
      const { wrapper, cache } = setup();
      const invalidated = prime(cache, keys);
      replies["rpc/" + endpoint] = code ? failure(code) : json(null);
      const { result } = renderHook(() => useTimeTrashMutation("workspace"), { wrapper });
      await act(async () => {
        const resultPromise = result.current.mutateAsync(action);
        if (code) await expect(resultPromise).rejects.toMatchObject({ code });
        else await expect(resultPromise).resolves.toBeUndefined();
      });
      expect(requests).toEqual([
        expect.objectContaining({
          path: "rpc/" + endpoint,
          body: {
            p_workspace_id: "workspace",
            p_kind: "project",
            p_id: "project",
            p_expected_revision: 17,
            ...payload,
          },
        }),
      ]);
      expect(invalidated()).toEqual(expected);
    },
  );
});
