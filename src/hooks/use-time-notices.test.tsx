import React, { type ReactNode } from "react";
import { QueryClient, QueryClientProvider } from "@tanstack/react-query";
import { act, renderHook, waitFor } from "@testing-library/react";
import { beforeEach, expect, it, vi } from "vitest";
import {
  useTimeNoticeCount,
  useTimeNoticeMutation,
  useTimeNoticeSettings,
  useTimeNotices,
  useTimePushDevices,
  type NoticeAction,
} from "./use-time-notices";

const io = vi.hoisted(() => ({ fetch: vi.fn<typeof fetch>(), user: "user-1" as string | null }));
vi.mock("@/lib/supabase", async () => {
  const { createClient } = await import("@supabase/supabase-js");
  const db = createClient("https://supabase.test", "public", {
    accessToken: async () => "session-token",
    global: { fetch: io.fetch },
  });
  return { createClient: () => db };
});
vi.mock("./use-time-workspace", () => ({
  authorization: async () => "Bearer session-token",
  useTimeUserId: () => io.user,
}));

const scope = { workspaceId: "work-1", memberId: "member-1" };
const notices = Array.from({ length: 31 }, (_, index) => ({ id: `notice-${index}` }));
const prefs = {
  push_enabled: false,
  badge: "all",
  show_content_on_lock_screen: false,
  categories: {
    planning: { web_push: false },
    tracking: { web_push: true },
    system: { web_push: false },
  },
  reminders_enabled: false,
  reminder_offsets_minutes: [15],
  morning_digest_enabled: true,
  morning_digest_time: "07:15",
} as const;
const requests: {
  endpoint: string;
  url: URL;
  method: string | undefined;
  body: unknown;
  auth: string | null;
}[] = [];

function setup<Result>(hook: () => Result) {
  const cache = new QueryClient();
  const wrapper = ({ children }: { children: ReactNode }) => (
    <QueryClientProvider client={cache}>{children}</QueryClientProvider>
  );
  return { ...renderHook(hook, { wrapper }), cache };
}

beforeEach(() => {
  io.user = "user-1";
  requests.length = 0;
  io.fetch.mockReset().mockImplementation(async (input, init) => {
    const url = new URL(String(input));
    const endpoint = url.pathname.split("/").at(-1)!;
    requests.push({
      endpoint,
      url,
      method: init?.method,
      body: JSON.parse(String(init?.body ?? "null")),
      auth: new Headers(init?.headers).get("Authorization"),
    });
    switch (endpoint) {
      case "time_notifications": {
        if (init?.method === "HEAD") {
          return new Response(null, { headers: { "Content-Range": "0-0/8" } });
        }
        const offset = Number(url.searchParams.get("offset") ?? 0);
        return Response.json(notices.slice(offset, offset + 30));
      }
      case "time_member_settings":
        return Response.json([{ prefs: { notifications: prefs } }]);
      case "time_planner_preferences":
        return Response.json([{ ...prefs, morning_digest_time: "07:15:00" }]);
      case "time_notification_prefs":
        return Response.json([
          { category: "planning", web_push: false },
          { category: "system", web_push: false },
        ]);
      case "push_subscriptions":
        return Response.json([{ id: "browser-1" }]);
      case "time_send_test_notification":
      case "time_apply_notification_action":
      case "time_save_notification_preferences":
        return Response.json("notice-1");
      default:
        throw new Error(`Unexpected request for ${endpoint}`);
    }
  });
});

it("scopes the notice list and reads a second page only after a full first page", async () => {
  const options = { important: true, showSnoozed: false };
  const { result, cache } = setup(() => useTimeNotices(scope, options));
  await waitFor(() => expect(result.current.data?.pages[0]).toHaveLength(30));
  expect(result.current.hasNextPage).toBe(true);
  await act(async () => {
    await result.current.fetchNextPage();
  });
  await waitFor(() => expect(result.current.data?.pages.flat()).toEqual(notices));
  expect(result.current.hasNextPage).toBe(false);
  expect(
    cache.getQueryData([
      "time-notifications",
      "user-1",
      scope.workspaceId,
      "list",
      scope.memberId,
      options,
    ]),
  ).toEqual(result.current.data);
  for (const { url, auth } of requests) {
    expect(auth).toBe("Bearer session-token");
    expect(url.searchParams.get("workspace_id")).toBe("eq.work-1");
    expect(url.searchParams.get("recipient_member_id")).toBe("eq.member-1");
    expect(url.searchParams.get("priority")).toBe("eq.important");
    expect(url.searchParams.get("snoozed_until")).toBe("is.null");
    expect(url.searchParams.get("order")).toBe("updated_at.desc,id.asc");
  }
});

it("counts only unread, unsnoozed, unresolved notices and disables the badge when off", async () => {
  const inactive = setup(() => useTimeNoticeCount(scope, "off"));
  expect(inactive.result.current.fetchStatus).toBe("idle");
  expect(requests).toEqual([]);
  const { result, cache } = setup(() => useTimeNoticeCount(scope, "important"));
  await waitFor(() => expect(result.current.data).toBe(8));
  expect(
    cache.getQueryData([
      "time-notifications",
      "user-1",
      scope.workspaceId,
      "count",
      scope.memberId,
      "important",
    ]),
  ).toBe(8);
  expect(requests[0].method).toBe("HEAD");
  for (const key of ["read_at", "resolved_at", "snoozed_until"]) {
    expect(requests[0].url.searchParams.get(key)).toBe("is.null");
  }
});

it("combines private preferences, planner options, and category settings", async () => {
  const { result, cache } = setup(() => useTimeNoticeSettings(scope));
  await waitFor(() => expect(result.current.data).toEqual(prefs));
  expect(
    cache.getQueryData([
      "time-notifications",
      "user-1",
      scope.workspaceId,
      "settings",
      scope.memberId,
    ]),
  ).toEqual(prefs);
  expect(requests.map(({ endpoint }) => endpoint)).toEqual([
    "time_member_settings",
    "time_planner_preferences",
    "time_notification_prefs",
  ]);
  for (const { url } of requests) {
    expect(url.searchParams.get("workspace_id")).toBe("eq.work-1");
    expect(url.searchParams.get("member_id")).toBe("eq.member-1");
  }
});

it("shows only the signed-in user's browser subscriptions", async () => {
  const { result, cache } = setup(() => useTimePushDevices(scope.workspaceId));
  await waitFor(() => expect(result.current.data).toEqual([{ id: "browser-1" }]));
  expect(
    cache.getQueryData(["time-notifications", "user-1", scope.workspaceId, "devices"]),
  ).toEqual([{ id: "browser-1" }]);
  expect(requests[0].url.searchParams.get("auth_user_id")).toBe("eq.user-1");
  expect(requests[0].url.searchParams.get("order")).toBe("created_at.desc");
});

it("routes reminder changes, snoozes, and test notifications to separate actions", async () => {
  const { result, cache } = setup(() => useTimeNoticeMutation(scope.workspaceId));
  for (const action of [
    { type: "unread", ids: ["notice-1"] },
    { type: "snooze", ids: ["notice-1"], until: "2028-03-01T10:00:00Z" },
    { type: "test" },
  ] satisfies NoticeAction[]) {
    await act(async () => {
      await expect(result.current.mutateAsync(action)).resolves.toBe(
        action.type === "test" ? "notice-1" : undefined,
      );
    });
  }
  expect(requests.map(({ endpoint, body }) => [endpoint, body])).toEqual([
    [
      "time_apply_notification_action",
      { p_workspace_id: scope.workspaceId, p_notification_ids: ["notice-1"], p_action: "unread" },
    ],
    [
      "time_apply_notification_action",
      {
        p_workspace_id: scope.workspaceId,
        p_notification_ids: ["notice-1"],
        p_action: "snooze",
        p_snoozed_until: "2028-03-01T10:00:00Z",
      },
    ],
    ["time_send_test_notification", { p_workspace_id: scope.workspaceId }],
  ]);
  expect(
    cache.getMutationCache().find({
      mutationKey: ["time-notifications", "user-1", scope.workspaceId],
      exact: true,
      predicate: (mutation) => mutation.state.data === "notice-1",
    })?.state.status,
  ).toBe("success");
});

it("invalidates the planner when notification preferences change but not for a read action", async () => {
  const { result, cache } = setup(() => useTimeNoticeMutation(scope.workspaceId));
  const plans = ["time-plans", "user-1", scope.workspaceId];
  const noticesKey = ["time-notifications", "user-1", scope.workspaceId];
  const other = ["time-plans", "other-user", scope.workspaceId];
  for (const key of [plans, noticesKey, other]) cache.setQueryData(key, "old");
  await act(async () => {
    await result.current.mutateAsync({ type: "read", ids: ["notice-1"] });
  });
  expect(cache.getQueryState(plans)?.isInvalidated).toBe(false);
  expect(cache.getQueryState(noticesKey)?.isInvalidated).toBe(true);
  await act(async () => {
    await expect(
      result.current.mutateAsync({
        type: "settings",
        settings: { ...prefs, reminder_offsets_minutes: [...prefs.reminder_offsets_minutes] },
      }),
    ).resolves.toBeUndefined();
  });
  expect(requests.at(-1)).toMatchObject({
    endpoint: "time_save_notification_preferences",
    body: { p_workspace_id: scope.workspaceId, p_patch: prefs },
  });
  expect(cache.getQueryState(plans)?.isInvalidated).toBe(true);
  expect(cache.getQueryState(other)?.isInvalidated).toBe(false);
});
