import React from "react";
import { QueryClient, QueryClientProvider } from "@tanstack/react-query";
import { act, renderHook } from "@testing-library/react";
import { afterEach, expect, it, vi } from "vitest";
import { useTimeLiveUpdates } from "./use-time-live-updates";

const io = vi.hoisted(() => ({
  on: vi.fn(),
  subscribe: vi.fn(),
  removeChannel: vi.fn(),
}));
vi.mock("@/lib/supabase", () => ({ createClient: () => ({ channel: () => io, ...io }) }));
vi.mock("./use-time-workspace", () => ({ useTimeUserId: () => "alice" }));

afterEach(() => {
  vi.useRealTimers();
  vi.clearAllMocks();
});

function renderLiveUpdates() {
  vi.useFakeTimers();
  io.on.mockReturnValue(io);
  io.subscribe.mockReturnValue(io);
  const cache = new QueryClient();
  const wrapper = ({ children }: { children: React.ReactNode }) => (
    <QueryClientProvider client={cache}>{children}</QueryClientProvider>
  );
  return { cache, ...renderHook(() => useTimeLiveUpdates("family", "member"), { wrapper }) };
}

it("invalidates matching caches from an authorized signal and tears down its channel", () => {
  const { cache, unmount } = renderLiveUpdates();
  const keys = [
    ["time-notifications", "alice", "family", "list"],
    ["time-notifications", "alice", "family", "count"],
    ["time-notifications", "other", "family", "list"],
    ["time-notifications", "alice", "other", "count"],
    ["time-tracking", "alice", "family", "timer"],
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
  ]);
  unmount();
  expect(io.removeChannel).toHaveBeenCalledWith(io);
  act(() => {
    receive({ new: { feature: "timer" } });
    vi.advanceTimersByTime(30_050);
  });
  expect(cache.getQueryState(keys[4])?.isInvalidated).toBe(false);
});

it("refreshes the last timer, Inbox and draft state on reconnect, focus and by polling", () => {
  const { cache } = renderLiveUpdates();
  const keys = [
    ["time-tracking", "alice", "family", "timer"],
    ["time-notifications", "alice", "family", "count"],
    ["time-drafts", "alice", "family", "list"],
  ];
  function checkRefresh(refresh: () => void) {
    keys.forEach((key) => cache.setQueryData(key, []));
    act(() => {
      refresh();
      vi.advanceTimersByTime(50);
    });
    expect(keys.map((key) => cache.getQueryState(key)?.isInvalidated)).toEqual([true, true, true]);
  }
  checkRefresh(() => io.subscribe.mock.calls[0][0]("SUBSCRIBED"));
  checkRefresh(() => window.dispatchEvent(new Event("focus")));
  checkRefresh(() => vi.advanceTimersByTime(30_000));
});
