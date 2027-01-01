import React from "react";
import { QueryClient, QueryClientProvider, QueryObserver } from "@tanstack/react-query";
import { act, renderHook } from "@testing-library/react";
import { afterEach, expect, it, vi } from "vitest";
import { useTimeLiveUpdates } from "./use-time-live-updates";

const io = vi.hoisted(() => ({
  user: "alice" as string | null,
  channel: vi.fn(),
  on: vi.fn(),
  subscribe: vi.fn(),
  removeChannel: vi.fn(),
}));
vi.mock("@/lib/supabase", () => ({ createClient: () => io }));
vi.mock("./use-time-workspace", () => ({ useTimeUserId: () => io.user }));

afterEach(() => {
  vi.useRealTimers();
  vi.restoreAllMocks();
  vi.clearAllMocks();
  io.user = "alice";
});

function renderLiveUpdates(
  initialProps: { workspaceId: string; memberId?: string } = {
    workspaceId: "family",
    memberId: "member",
  },
) {
  vi.useFakeTimers();
  io.channel.mockReturnValue(io);
  io.on.mockReturnValue(io);
  io.subscribe.mockReturnValue(io);
  const cache = new QueryClient();
  const wrapper = ({ children }: { children: React.ReactNode }) => (
    <QueryClientProvider client={cache}>{children}</QueryClientProvider>
  );
  return {
    cache,
    ...renderHook(({ workspaceId, memberId }) => useTimeLiveUpdates(workspaceId, memberId), {
      wrapper,
      initialProps,
    }),
  };
}

it("invalidates matching caches from an authorized signal and tears down its channel", () => {
  const { cache, unmount } = renderLiveUpdates();
  const keys = [
    ["time-notifications", "alice", "family", "list"],
    ["time-notifications", "alice", "family", "count"],
    ["time-notifications", "other", "family", "list"],
    ["time-notifications", "alice", "other", "count"],
    ["time-tracking", "alice", "family", "timer"],
    ["time-workspace", "alice"],
  ];
  keys.forEach((key) => cache.setQueryData(key, []));
  expect(io.on.mock.calls.map(([, filter]) => filter)).toEqual(
    ["INSERT", "UPDATE"].map((event) => ({
      schema: "public",
      table: "time_live_updates",
      filter: "workspace_id=eq.family",
      event,
    })),
  );
  const receive = io.on.mock.calls[1][2];
  act(() => {
    receive({ new: { feature: "inbox" } });
    vi.advanceTimersByTime(50);
  });
  expect(keys.map((key) => cache.getQueryState(key)?.isInvalidated)).toEqual([
    true,
    true,
    false,
    false,
    false,
    false,
  ]);
  unmount();
  expect(io.removeChannel).toHaveBeenCalledWith(io);
  act(() => {
    receive({ new: { feature: "timer" } });
    vi.advanceTimersByTime(30_050);
  });
  expect(cache.getQueryState(keys[4])?.isInvalidated).toBe(false);
});

it("refreshes the last timer, Inbox, draft and workspace state on reconnect, focus and by polling", () => {
  const { cache } = renderLiveUpdates();
  const keys = [
    ["time-tracking", "alice", "family", "timer"],
    ["time-notifications", "alice", "family", "count"],
    ["time-drafts", "alice", "family", "list"],
    ["time-workspace", "alice"],
  ];
  const otherAccount = ["time-workspace", "other"];
  cache.setQueryData(otherAccount, { settings: {} });
  function checkRefresh(refresh: () => void) {
    keys.forEach((key) => cache.setQueryData(key, []));
    act(() => {
      refresh();
      vi.advanceTimersByTime(50);
    });
    expect(keys.map((key) => cache.getQueryState(key)?.isInvalidated)).toEqual([
      true,
      true,
      true,
      true,
    ]);
    expect(cache.getQueryState(otherAccount)?.isInvalidated).toBe(false);
  }
  checkRefresh(() => io.subscribe.mock.calls[0][0]("SUBSCRIBED"));
  checkRefresh(() => window.dispatchEvent(new Event("focus")));
  checkRefresh(() => vi.advanceTimersByTime(30_000));
});

it("refreshes settings for the signed-in workspace when another session changes preferences", async () => {
  const { cache } = renderLiveUpdates();
  const currentWorkspace = ["time-workspace", "alice"];
  const otherAccount = ["time-workspace", "other"];
  const workspaceSnapshot = ["time-workspace", "alice", "snapshot"];
  const currentPlans = ["time-plans", "alice", "family", "preferences"];
  const currentInbox = ["time-notifications", "alice", "family", "count"];
  const otherWorkspacePlans = ["time-plans", "alice", "another", "preferences"];
  const before = {
    settings: { show_time_tracking: false, time_zone: "UTC", default_team_id: "home" },
  };
  const changed = {
    settings: { show_time_tracking: true, time_zone: "America/Toronto", default_team_id: "office" },
  };
  for (const key of [currentWorkspace, otherAccount, workspaceSnapshot]) {
    cache.setQueryData(key, before);
  }
  for (const key of [currentPlans, currentInbox, otherWorkspacePlans]) {
    cache.setQueryData(key, {});
  }
  const loadWorkspace = vi.fn().mockResolvedValue(changed);
  const observer = new QueryObserver(cache, {
    queryKey: currentWorkspace,
    queryFn: loadWorkspace,
    staleTime: Infinity,
  });
  const unsubscribe = observer.subscribe(() => {});
  try {
    const receive = io.on.mock.calls[1][2];
    act(() => {
      receive({ new: { feature: "preferences" } });
      receive({ new: { feature: "preferences" } });
      vi.advanceTimersByTime(49);
    });
    expect(observer.getCurrentResult().data).toEqual(before);
    await act(async () => vi.advanceTimersByTimeAsync(1));
    expect(observer.getCurrentResult().data).toEqual(changed);
    expect(loadWorkspace).toHaveBeenCalledOnce();
    expect(cache.getQueryState(currentPlans)?.isInvalidated).toBe(true);
    expect(cache.getQueryState(currentInbox)?.isInvalidated).toBe(true);
    for (const key of [otherAccount, workspaceSnapshot, otherWorkspacePlans]) {
      expect(cache.getQueryState(key)?.isInvalidated).toBe(false);
    }
  } finally {
    unsubscribe();
  }
});

it.each([
  [null, "member"],
  ["alice", undefined],
] as const)(
  "does not subscribe or poll without both a signed-in user and member",
  (user, memberId) => {
    io.user = user;
    const { cache } = renderLiveUpdates({ workspaceId: "family", memberId });
    const key = ["time-plans", "alice", "family", "range"];
    cache.setQueryData(key, []);
    act(() => vi.advanceTimersByTime(60_000));
    expect(cache.getQueryState(key)?.isInvalidated).toBe(false);
    expect(io.channel).not.toHaveBeenCalled();
  },
);

it("keeps background polling and reconnects idle until the tab becomes visible", () => {
  const hidden = vi.spyOn(document, "hidden", "get").mockReturnValue(true);
  const { cache } = renderLiveUpdates();
  const key = ["time-plans", "alice", "family", "range"];
  cache.setQueryData(key, []);
  act(() => {
    io.subscribe.mock.calls[0][0]("SUBSCRIBED");
    window.dispatchEvent(new Event("focus"));
    vi.advanceTimersByTime(30_050);
  });
  expect(cache.getQueryState(key)?.isInvalidated).toBe(false);
  hidden.mockReturnValue(false);
  act(() => {
    io.subscribe.mock.calls[0][0]("CHANNEL_ERROR");
    vi.advanceTimersByTime(50);
  });
  expect(cache.getQueryState(key)?.isInvalidated).toBe(false);
  act(() => {
    document.dispatchEvent(new Event("visibilitychange"));
    vi.advanceTimersByTime(50);
  });
  expect(cache.getQueryState(key)?.isInvalidated).toBe(true);
});

it("coalesces valid updates, ignores unknown features, and moves to a fresh workspace channel", () => {
  const { cache, rerender } = renderLiveUpdates();
  const inbox = ["time-notifications", "alice", "family", "list"];
  const drafts = ["time-drafts", "alice", "family", "list"];
  const other = ["time-notifications", "alice", "another", "list"];
  for (const key of [inbox, drafts, other]) cache.setQueryData(key, []);
  const receive = io.on.mock.calls[0][2];
  act(() => {
    receive({ new: { feature: 12 } });
    receive({ new: { feature: ["inbox"] } });
    receive({ new: { feature: "toString" } });
    vi.advanceTimersByTime(50);
  });
  expect(cache.getQueryState(inbox)?.isInvalidated).toBe(false);
  act(() => {
    receive({ new: { feature: "inbox" } });
    vi.advanceTimersByTime(49);
    receive({ new: { feature: "drafts" } });
  });
  expect(cache.getQueryState(inbox)?.isInvalidated).toBe(false);
  act(() => vi.advanceTimersByTime(1));
  expect(cache.getQueryState(inbox)?.isInvalidated).toBe(true);
  expect(cache.getQueryState(drafts)?.isInvalidated).toBe(true);
  expect(cache.getQueryState(other)?.isInvalidated).toBe(false);

  cache.setQueryData(inbox, []);
  act(() => receive({ new: { feature: "inbox" } }));
  const removedBeforeSwitch = io.removeChannel.mock.calls.length;
  const previousChannel = io.channel.mock.calls.at(-1)?.[0];
  rerender({ workspaceId: "another", memberId: "member2" });
  expect(io.removeChannel).toHaveBeenCalledTimes(removedBeforeSwitch + 1);
  expect(io.channel.mock.calls.at(-1)?.[0]).not.toBe(previousChannel);
  expect(io.on.mock.calls.at(-1)?.[1]).toMatchObject({ filter: "workspace_id=eq.another" });
  act(() => {
    io.on.mock.calls.at(-1)?.[2]({ new: { feature: "inbox" } });
    vi.advanceTimersByTime(50);
  });
  expect(cache.getQueryState(inbox)?.isInvalidated).toBe(false);
  expect(cache.getQueryState(other)?.isInvalidated).toBe(true);
});
