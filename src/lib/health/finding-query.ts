import type { SupabaseClient } from "@supabase/supabase-js";
import type { Database } from "@/types/database";

/** Web timelines join active records. MCP scopes by the finding's own person_id. */
export function findingQuery<Selection extends string>(
  supabase: SupabaseClient<Database>,
  personId: string,
  selection: Selection,
  scope: "active-records" | "direct",
) {
  const query = supabase.from("record_findings").select(selection);
  return scope === "active-records"
    ? query.eq("medical_records.person_id", personId).eq("medical_records.status", "active")
    : query.eq("person_id", personId);
}
