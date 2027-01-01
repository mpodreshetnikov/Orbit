import { createClient } from "@supabase/supabase-js";
import { expect, it, vi } from "vitest";
import type { Database } from "@/types/database";
import { medicalRecordQuery } from "./medical-record-query";

it.each([
  ["full", "Sky", "*,attachments:record_attachments(*)"],
  [
    "mcp",
    "Fern",
    "id,person_id,title,record_type,record_date,status,notes,llm_summary,llm_keywords,ocr_text,created_at,updated_at,attachments:record_attachments(id,original_filename,mime_type,file_size,sort_order)",
  ],
] as const)("uses the caller's client and the %s projection", async (view, user, select) => {
  const fetch = vi.fn<typeof globalThis.fetch>().mockImplementation(async () => Response.json([]));
  const client = createClient<Database>("https://synthetic.invalid", "synthetic-key", {
    global: { fetch, headers: { Authorization: `Bearer fake-${user}` } },
    auth: { persistSession: false, autoRefreshToken: false },
  });
  await medicalRecordQuery(client, `record-${user}`, view);
  const [[input, init]] = fetch.mock.calls;
  const url = new URL(String(input));
  expect(url.pathname).toBe("/rest/v1/medical_records");
  expect([...url.searchParams]).toEqual([
    ["select", select],
    ["id", `eq.record-${user}`],
  ]);
  expect(new Headers(init?.headers).get("authorization")).toBe(`Bearer fake-${user}`);
});
