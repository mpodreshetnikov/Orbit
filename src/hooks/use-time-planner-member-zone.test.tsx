import React, { type ReactNode } from "react";
import { QueryClient, QueryClientProvider } from "@tanstack/react-query";
import { renderHook, waitFor } from "@testing-library/react";
import { beforeEach, expect, it, vi } from "vitest";
import { useTimePlannerMemberZone } from "./use-time-planner-member-zone";

const io = vi.hoisted(() => ({ user: "user-1" as string | null, rpc: vi.fn() }));
vi.mock("@/lib/supabase", () => ({ createClient: () => ({ rpc: io.rpc }) }));
vi.mock("./use-time-workspace", () => ({
  authorization: async () => "Bearer current-session",
  useTimeUserId: () => io.user,
}));

function setup(member?: string) {
  const cache = new QueryClient();
  const wrapper = ({ children }: { children: ReactNode }) => (
    <QueryClientProvider client={cache}>{children}</QueryClientProvider>
  );
  return { ...renderHook(() => useTimePlannerMemberZone("work-1", member), { wrapper }), cache };
}

const reply = vi.fn();
const setHeader = vi.fn();
const abortSignal = vi.fn();
beforeEach(() => {
  io.user = "user-1";
  reply.mockReset().mockResolvedValue({ data: "America/Lima", error: null });
  setHeader.mockReset().mockImplementation(reply);
  abortSignal.mockReset().mockReturnValue({ setHeader });
  io.rpc.mockReset().mockReturnValue({ abortSignal });
});

it("reads the selected teammate's time zone in the current account and workspace", async () => {
  const { result, cache } = setup("teammate-1");
  await waitFor(() => expect(result.current.data).toBe("America/Lima"));
  expect(cache.getQueryData(["time-planner-member-zone", "user-1", "work-1", "teammate-1"])).toBe(
    "America/Lima",
  );
  expect(io.rpc).toHaveBeenCalledWith("time_planner_member_zone", {
    p_workspace_id: "work-1",
    p_member_id: "teammate-1",
  });
  expect(abortSignal).toHaveBeenCalledWith(expect.any(AbortSignal));
  expect(setHeader).toHaveBeenCalledWith("Authorization", "Bearer current-session");
});

it.each([
  [null, "teammate-1"],
  ["user-1", undefined],
] as const)(
  "does not request a private time zone without both a user and a target",
  (user, member) => {
    io.user = user;
    const { result } = setup(member);
    expect(result.current.fetchStatus).toBe("idle");
    expect(io.rpc).not.toHaveBeenCalled();
  },
);

it.each([
  { data: null, error: null },
  { data: "America/Lima", error: new Error("forbidden") },
])("reports an unavailable time zone without exposing the database error", async (response) => {
  reply.mockResolvedValueOnce(response);
  const { result } = setup("teammate-1");
  await waitFor(() =>
    expect(result.current.error?.message).toBe("Could not load planner time zone"),
  );
  expect(result.current.data).toBeUndefined();
});
