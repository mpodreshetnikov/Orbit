import React, { type ReactNode } from "react";
import { QueryClient, QueryClientProvider } from "@tanstack/react-query";
import { act, renderHook, waitFor } from "@testing-library/react";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { useTimeTimer, useTimeTimerCommand, type TrackingTimerSnapshot } from "./use-time-tracking";
import { useTimeWorkEntries, useTimeWorkMutation } from "./use-time-tracking-entries";

const io = vi.hoisted(() => ({
  fetch: vi.fn<typeof fetch>(),
  userId: "user-a" as string | null,
  authorization: vi.fn(async (_db: unknown, userId: string | null) => `Bearer ${userId}`),
}));
vi.mock("@/lib/supabase", async () => {
  const { createClient } = await import("@supabase/supabase-js");
  const db = createClient("https://orbit.test", "public", {
    accessToken: async () => "public",
    global: { fetch: io.fetch },
  });
  return { createClient: () => db };
});
vi.mock("./use-time-workspace", () => ({
  authorization: io.authorization,
  useTimeUserId: () => io.userId,
}));

const timestamp = "2026-03-08T12:00:00.000Z";
const stopped: TrackingTimerSnapshot = {
  state: null,
  sessions: [],
  intervals: [],
  server_time: timestamp,
};
const running: TrackingTimerSnapshot = {
  ...stopped,
  state: {
    member_id: "member",
    primary_session_id: "session",
    parallel_group_id: "group",
    status: "running",
    status_changed_at: timestamp,
    revision: 3,
  },
};
const timerKey = ["time-tracking", "user-a", "home", "timer"];

function setup() {
  const cache = new QueryClient();
  return {
    cache,
    wrapper: ({ children }: { children: ReactNode }) => (
      <QueryClientProvider client={cache}>{children}</QueryClientProvider>
    ),
  };
}

function calls() {
  return io.fetch.mock.calls.map(([url, init]) => ({
    method: new URL(String(url)).pathname.split("/").at(-1),
    authorization: new Headers(init?.headers).get("Authorization"),
    args: JSON.parse(String(init?.body)) as {
      p_workspace_id: string;
      p_expected_revision: number;
      p_request_id: string;
      p_action: { type: string; device_id?: string };
    },
  }));
}

beforeEach(() => {
  io.userId = "user-a";
  io.fetch.mockReset();
  io.authorization.mockClear();
  localStorage.clear();
});
afterEach(() => vi.restoreAllMocks());

describe("Timer snapshot reads", () => {
  it.each([
    { user: null, member: "member" },
    { user: "user-a", member: "" },
  ])("does not read the timer without authenticated membership", ({ user, member }) => {
    io.userId = user;
    const { result } = renderHook(() => useTimeTimer("home", member), setup());
    expect(result.current.fetchStatus).toBe("idle");
    expect(io.fetch).not.toHaveBeenCalled();
  });

  it("uses the authorized server snapshot and derives clock offset from the request midpoint", async () => {
    const clock = vi.spyOn(Date, "now").mockReturnValue(Date.parse(timestamp) - 6000);
    io.fetch.mockImplementationOnce(async () => {
      clock.mockReturnValue(Date.parse(timestamp) - 2000);
      return Response.json(running);
    });
    const { result } = renderHook(() => useTimeTimer("home", "member"), setup());
    await waitFor(() => expect(result.current.data).toEqual({ ...running, clockOffset: 4000 }));
    expect(calls()).toEqual([
      {
        method: "time_read_timer",
        authorization: "Bearer user-a",
        args: { p_workspace_id: "home" },
      },
    ]);
  });

  it("rejects a missing interval list instead of treating malformed data as stopped", async () => {
    io.fetch.mockResolvedValueOnce(Response.json({ ...stopped, intervals: null }));
    const { result } = renderHook(() => useTimeTimer("home", "member"), setup());
    await waitFor(() => expect(result.current.error).toMatchObject({ code: "invalid_response" }));
    expect(result.current.data).toBeUndefined();
  });
});

describe("Timer command idempotency and refresh", () => {
  it("reuses the request ID for a failed command, then clears it after success", async () => {
    localStorage.setItem("orbit-time-device", "device");
    io.fetch
      .mockResolvedValueOnce(
        Response.json({ code: "PT409", details: "revision", message: "stale" }, { status: 409 }),
      )
      .mockResolvedValueOnce(Response.json(running))
      .mockResolvedValueOnce(Response.json(running));
    const { cache, wrapper } = setup();
    const cancel = vi.spyOn(cache, "cancelQueries");
    const { result } = renderHook(() => useTimeTimerCommand("home"), { wrapper });

    await act(async () => {
      const command = { revision: 2, action: { type: "pause" } } as const;
      await expect(result.current.mutateAsync(command)).rejects.toMatchObject({
        code: "PT409",
        details: "revision",
        reason: "stale",
      });
      await expect(result.current.mutateAsync(command)).resolves.toMatchObject(running);
      await expect(result.current.mutateAsync(command)).resolves.toMatchObject(running);
    });
    const [first, retry, fresh] = calls();
    expect(first).toEqual({
      method: "time_apply_timer_command",
      authorization: "Bearer user-a",
      args: {
        p_workspace_id: "home",
        p_expected_revision: 2,
        p_request_id: expect.any(String),
        p_action: { type: "pause", device_id: "device" },
      },
    });
    expect(retry).toEqual(first);
    expect(fresh.args.p_request_id).not.toBe(first.args.p_request_id);
    expect(cancel).toHaveBeenLastCalledWith({ queryKey: timerKey });
    expect(cancel).toHaveBeenCalledTimes(3);
    expect(cache.getQueryData(timerKey)).toMatchObject(running);
  });

  it("does not commit an empty timer reply and keeps the original retry key", async () => {
    io.fetch
      .mockResolvedValueOnce(Response.json(null))
      .mockResolvedValueOnce(Response.json(running));
    const { wrapper } = setup();
    const { result } = renderHook(() => useTimeTimerCommand("home"), { wrapper });
    const command = { revision: 2, action: { type: "pause" } } as const;
    await act(async () => {
      await expect(result.current.mutateAsync(command)).rejects.toThrow(
        "Time tracking request failed",
      );
      await result.current.mutateAsync(command);
    });
    const [first, second] = calls();
    expect(first.args.p_request_id).toEqual(expect.any(String));
    expect(second.args.p_request_id).toBe(first.args.p_request_id);
  });

  it("uses a separate request ID when the revision or action changes after a failure", async () => {
    io.fetch
      .mockResolvedValueOnce(Response.json({ code: "PT409", message: "stale" }, { status: 409 }))
      .mockResolvedValueOnce(Response.json(running));
    const { result } = renderHook(() => useTimeTimerCommand("home"), setup());
    await act(async () => {
      await expect(
        result.current.mutateAsync({ revision: 2, action: { type: "pause" } }),
      ).rejects.toMatchObject({ code: "PT409" });
      await result.current.mutateAsync({ revision: 3, action: { type: "stop" } });
    });
    const [first, second] = calls();
    expect(second.args.p_request_id).not.toBe(first.args.p_request_id);
    expect(second.args.p_action.device_id).toBe(first.args.p_action.device_id);
    expect(localStorage.getItem("orbit-time-device")).toBe(first.args.p_action.device_id);
    expect(first.args.p_action.device_id).toEqual(expect.any(String));
  });

  it("saves without a device ID when browser storage is blocked and refreshes only the relevant cache", async () => {
    vi.spyOn(Storage.prototype, "getItem").mockImplementation(() => {
      throw new DOMException("Storage blocked", "SecurityError");
    });
    io.fetch.mockResolvedValueOnce(Response.json(running));
    const { cache, wrapper } = setup();
    const reportKey = ["time-reports", "user-a", "home", "report"];
    const foreign = ["time-reports", "user-a", "another-home", "report"];
    const unrelated = ["time-reports", "another-user", "home", "report"];
    for (const key of [reportKey, foreign, unrelated]) cache.setQueryData(key, {});
    const { result } = renderHook(() => useTimeTimerCommand("home"), { wrapper });
    await act(async () => {
      await result.current.mutateAsync({ revision: 3, action: { type: "resume" } });
    });
    expect(calls()[0].args.p_action).toEqual({ type: "resume" });
    expect(cache.getQueryState(reportKey)?.isInvalidated).toBe(true);
    expect(cache.getQueryState(foreign)?.isInvalidated).toBe(false);
    expect(cache.getQueryState(unrelated)?.isInvalidated).toBe(false);
  });
});

describe("Work interval boundaries", () => {
  it("applies every requested live filter and pages without skipping a row", async () => {
    const first = Array.from({ length: 500 }, (_, i) => ({ id: `row-${i}` }));
    const last = [{ id: "last" }];
    io.fetch.mockResolvedValueOnce(Response.json(first)).mockResolvedValueOnce(Response.json(last));
    const scope = {
      memberId: "member",
      taskId: "task",
      planId: "slot",
      intervalId: "interval",
      from: "2026-03-08T00:00:00Z",
      to: "2026-03-09T00:00:00Z",
    };
    const { result } = renderHook(() => useTimeWorkEntries("home", scope), setup());
    await waitFor(() => expect(result.current.data).toHaveLength(501));
    expect(result.current.data?.at(-1)).toEqual({ id: "last" });
    const read = io.fetch.mock.calls.map(([url, init]) => ({
      query: new URL(String(url)).searchParams,
      auth: new Headers(init?.headers).get("Authorization"),
      signal: init?.signal,
    }));
    expect(read.map(({ query }) => [query.get("offset"), query.get("limit")])).toEqual([
      ["0", "500"],
      ["500", "500"],
    ]);
    for (const { query, auth, signal } of read) {
      expect(Object.fromEntries(query)).toMatchObject({
        workspace_id: "eq.home",
        deleted_at: "is.null",
        hidden_by_session: "eq.false",
        "session.deleted_at": "is.null",
        or: "(end_at.is.null,end_at.gt.2026-03-08T00:00:00Z)",
        start_at: "lt.2026-03-09T00:00:00Z",
        member_id: "eq.member",
        "session.task_id": "eq.task",
        "session.plan_id": "eq.slot",
        id: "eq.interval",
        order: "start_at.desc,id.asc",
      });
      expect(auth).toBe("Bearer user-a");
      expect(signal).toBeInstanceOf(AbortSignal);
    }
  });

  it("loads each task's complete history when switching tasks", async () => {
    io.fetch
      .mockResolvedValueOnce(Response.json([{ id: "first-entry" }]))
      .mockResolvedValueOnce(Response.json([{ id: "second-entry" }]));
    const { result, rerender } = renderHook(
      (taskId: string) => useTimeWorkEntries("home", { taskId }),
      { ...setup(), initialProps: "first" },
    );
    await waitFor(() => expect(result.current.data).toEqual([{ id: "first-entry" }]));
    rerender("second");
    await waitFor(() => expect(result.current.data).toEqual([{ id: "second-entry" }]));

    const queries = io.fetch.mock.calls.map(([url]) => new URL(String(url)).searchParams);
    expect(queries.map((query) => query.get("session.task_id"))).toEqual(["eq.first", "eq.second"]);
    for (const query of queries) {
      for (const filter of ["or", "start_at", "member_id", "session.plan_id", "id"]) {
        expect(query.has(filter), filter).toBe(false);
      }
    }
  });

  it("queries only deleted or hidden intervals in the trash view", async () => {
    io.fetch.mockResolvedValueOnce(Response.json([]));
    const { result } = renderHook(
      () => useTimeWorkEntries("home", { memberId: "member", trash: true }),
      setup(),
    );
    await waitFor(() => expect(result.current.data).toEqual([]));
    const query = new URL(String(io.fetch.mock.calls[0][0])).searchParams;
    expect(query.get("or")).toBe("(deleted_at.not.is.null,hidden_by_session.is.true)");
    expect(query.get("member_id")).toBe("eq.member");
    expect(query.has("session.task_id")).toBe(false);
    expect(query.has("deleted_at")).toBe(false);
    expect(query.has("hidden_by_session")).toBe(false);
    expect(query.has("session.deleted_at")).toBe(false);
  });

  it("sends the manual idempotency key and refreshes the same cache on a stale edit", async () => {
    io.fetch
      .mockResolvedValueOnce(Response.json({ id: "saved" }))
      .mockResolvedValueOnce(
        Response.json({ code: "PT409", details: "revision", message: "stale" }, { status: 409 }),
      );
    const { cache, wrapper } = setup();
    const entryKey = ["time-tracking", "user-a", "home", "entries", {}];
    cache.setQueryData(entryKey, []);
    const { result } = renderHook(() => useTimeWorkMutation("home"), { wrapper });
    const fields = {
      start_at: "2026-03-08T09:00:00Z",
      end_at: "2026-03-08T10:00:00Z",
      title: "Work",
    };
    await act(async () => {
      await expect(
        result.current.mutateAsync({ requestId: "manual-request", fields }),
      ).resolves.toEqual({ id: "saved" });
    });
    expect(cache.getQueryState(entryKey)?.isInvalidated).toBe(true);
    cache.setQueryData(entryKey, []);
    await act(async () => {
      await expect(
        result.current.mutateAsync({
          id: "saved",
          revision: 3,
          action: { type: "trash_interval" },
        }),
      ).rejects.toMatchObject({ code: "PT409", details: "revision", reason: "stale" });
    });
    const mutations = cache.getMutationCache();
    expect(
      mutations
        .findAll({ mutationKey: entryKey.slice(0, 4), exact: true })
        .map((mutation) => mutation.state.status),
    ).toContain("error");
    expect(
      mutations.findAll({ mutationKey: ["time-tracking", "user-b", "home", "entries"] }),
    ).toHaveLength(0);
    const [create, change] = calls();
    expect(create).toEqual({
      method: "time_create_work_entry",
      authorization: "Bearer user-a",
      args: { p_workspace_id: "home", p_request_id: "manual-request", p_fields: fields },
    });
    expect(change).toEqual({
      method: "time_apply_work_action",
      authorization: "Bearer user-a",
      args: {
        p_workspace_id: "home",
        p_target_id: "saved",
        p_expected_revision: 3,
        p_action: { type: "trash_interval" },
      },
    });
    expect(cache.getQueryState(entryKey)?.isInvalidated).toBe(true);
  });
});
