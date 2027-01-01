import { createClient } from "@supabase/supabase-js";
import { expect, it, vi } from "vitest";
import type { Database } from "@/types/database";
import { checkupListQuery } from "./checkup-list-query";

it.each(["*", "id, next_due_at"])(
  "scopes checkups to one person and orders by due date with nulls last (%s)",
  async (selection) => {
    const fetch = vi
      .fn<typeof globalThis.fetch>()
      .mockImplementation(async () => Response.json([]));
    const client = createClient<Database>("https://synthetic.invalid", "synthetic-token", {
      global: { fetch },
      auth: { persistSession: false, autoRefreshToken: false },
    });

    await checkupListQuery(client, "synthetic-person", selection);

    const [[input, init]] = fetch.mock.calls;
    const url = new URL(String(input));
    expect(url.pathname).toBe("/rest/v1/checkup_items");
    expect([...url.searchParams]).toEqual([
      ["select", selection.replaceAll(" ", "")],
      ["person_id", "eq.synthetic-person"],
      ["order", "next_due_at.asc.nullslast"],
    ]);
    expect(new Headers(init?.headers).get("authorization")).toBe("Bearer synthetic-token");
  },
);
