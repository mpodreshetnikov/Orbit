import { createClient } from "@supabase/supabase-js";
import { expect, it, vi } from "vitest";
import type { Database } from "@/types/database";
import { measurementQuery } from "./measurement-query";

it.each([
  ["id, measured_at", undefined],
  ["*", "synthetic-catalog"],
])("sends the requested projection and person-scoped filters (%s)", async (select, catalogId) => {
  const fetch = vi.fn<typeof globalThis.fetch>().mockImplementation(async () => Response.json([]));
  const client = createClient<Database>("https://synthetic.invalid", "synthetic-token", {
    global: { fetch },
    auth: { persistSession: false, autoRefreshToken: false },
  });

  await measurementQuery(client, "synthetic-person", select, catalogId);

  const [[input, init]] = fetch.mock.calls;
  const url = new URL(String(input));
  expect(url.pathname).toBe("/rest/v1/measurements");
  expect([...url.searchParams]).toEqual([
    ["select", select.replaceAll(" ", "")],
    ["person_id", "eq.synthetic-person"],
    ...(catalogId ? [["catalog_id", `eq.${catalogId}`]] : []),
    ["order", "measured_at.desc"],
  ]);
  expect(new Headers(init?.headers).get("authorization")).toBe("Bearer synthetic-token");
});
