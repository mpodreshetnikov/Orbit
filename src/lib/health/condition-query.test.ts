import { createClient } from "@supabase/supabase-js";
import { expect, it, vi } from "vitest";
import type { Database } from "@/types/database";
import { conditionDetailQuery, conditionMentionsQuery } from "./condition-query";

it.each([
  [
    "conditions",
    conditionDetailQuery,
    "id, name",
    [
      ["id", "eq.demo"],
      ["deleted_at", "is.null"],
    ],
  ],
  [
    "condition_records",
    conditionMentionsQuery,
    "id, medical_records!inner(title)",
    [["condition_id", "eq.demo"]],
  ],
] as const)(
  "builds the requested %s read without extra filters",
  async (table, query, selection, filters) => {
    const fetch = vi
      .fn<typeof globalThis.fetch>()
      .mockImplementation(async () => Response.json([]));
    const client = createClient<Database>("https://synthetic.invalid", "synthetic-token", {
      global: { fetch },
      auth: { persistSession: false, autoRefreshToken: false },
    });
    await query(client, "demo", selection);
    const [[input, init]] = fetch.mock.calls;
    const url = new URL(String(input));
    expect(url.pathname).toBe("/rest/v1/" + table);
    expect([...url.searchParams]).toEqual([["select", selection.replaceAll(" ", "")], ...filters]);
    expect(new Headers(init?.headers).get("authorization")).toBe("Bearer synthetic-token");
  },
);
