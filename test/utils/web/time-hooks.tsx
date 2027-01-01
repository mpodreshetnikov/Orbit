import React, { type ReactNode } from "react";
import { createClient } from "@supabase/supabase-js";
import { QueryClient, QueryClientProvider } from "@tanstack/react-query";
import { vi } from "vitest";

export const io = { fetch: vi.fn<typeof fetch>(), user: "actor" as string | null };

export function createTimeClientModule() {
  const db = createClient("https://orbit.test", "public", {
    accessToken: async () => null,
    global: { fetch: io.fetch },
  });
  const session = () => (io.user ? { user: { id: io.user }, access_token: "actor-token" } : null);
  return {
    createClient: () => ({
      from: db.from.bind(db),
      rpc: db.rpc.bind(db),
      auth: {
        getSession: async () => ({ data: { session: session() } }),
        onAuthStateChange: (listener: (event: string, value: unknown) => void) => {
          listener("INITIAL_SESSION", session());
          return { data: { subscription: { unsubscribe: () => {} } } };
        },
      },
    }),
  };
}
type RequestInfo = { path: string; params: URLSearchParams; body: unknown; auth: string | null };
export const requests: RequestInfo[] = [];
type Reply = (params: URLSearchParams, init?: RequestInit) => Response;
export let replies: Record<string, Reply> = {};

export const json =
  (data: unknown): Reply =>
  () =>
    Response.json(data);
export const failure =
  (code = "42501"): Reply =>
  () =>
    Response.json({ code }, { status: 400 });
export function paged(rows: unknown[]): Reply {
  return (params) => {
    const offset = Number(params.get("offset"));
    return Response.json(rows.slice(offset, offset + Number(params.get("limit"))));
  };
}

export function setup() {
  const cache = new QueryClient({ defaultOptions: { queries: { retry: false } } });
  const wrapper = ({ children }: { children: ReactNode }) => (
    <QueryClientProvider client={cache}>{children}</QueryClientProvider>
  );
  return { wrapper, cache };
}

export function prime(cache: QueryClient, features: string[]) {
  const own = features.map((feature) => [feature, "actor", "workspace", "list"]);
  const other = [
    [features[0], "actor", "another-workspace", "list"],
    [features[0], "another-actor", "workspace", "list"],
    ["time-unrelated", "actor", "workspace", "list"],
  ];
  for (const key of [...own, ...other]) cache.setQueryData(key, []);
  return () =>
    [...own, ...other].filter((key) => cache.getQueryState(key)?.isInvalidated).map(([key]) => key);
}

export function resetTimeServer(maxRequests = 10) {
  io.user = "actor";
  requests.length = 0;
  replies = {};
  io.fetch.mockReset().mockImplementation(async (input, init) => {
    const url = new URL(String(input));
    const path = url.pathname.replace("/rest/v1/", "");
    requests.push({
      path,
      params: url.searchParams,
      body: init?.body ? JSON.parse(String(init.body)) : null,
      auth: new Headers(init?.headers).get("Authorization"),
    });
    if (requests.length > maxRequests) return new Response(null, { status: 429 });
    return replies[path]?.(url.searchParams, init) ?? new Response(null, { status: 404 });
  });
}
