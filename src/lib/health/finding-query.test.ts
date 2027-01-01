import { createClient } from "@supabase/supabase-js";
import { expect, it, vi } from "vitest";
import type { Database } from "@/types/database";
import { findingQuery } from "./finding-query";

it.each([
  [
    "active-records",
    "id,medical_records!inner(person_id,status)",
    [
      ["medical_records.person_id", "eq.person-1"],
      ["medical_records.status", "eq.active"],
    ],
  ],
  ["direct", "id,finding_date", [["person_id", "eq.person-1"]]],
] as const)("scopes the caller's findings query via %s", async (scope, select, filters) => {
  const fetch = vi.fn<typeof globalThis.fetch>().mockImplementation(async () => Response.json([]));
  const client = createClient<Database>("https://synthetic.invalid", "synthetic-token", {
    global: { fetch },
    auth: { persistSession: false, autoRefreshToken: false },
  });

  await findingQuery(client, "person-1", select, scope);

  const [[input, init]] = fetch.mock.calls;
  const url = new URL(String(input));
  expect(url.pathname).toBe("/rest/v1/record_findings");
  expect([...url.searchParams]).toEqual([["select", select], ...filters]);
  expect(new Headers(init?.headers).get("authorization")).toBe("Bearer synthetic-token");
});
