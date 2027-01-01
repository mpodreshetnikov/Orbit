import type { SupabaseClient } from "@supabase/supabase-js";
import type { Database } from "@/types/database";

/** The selection must include medical_records!inner so parent filters exclude observations. */
export function observationQuery<Selection extends string>(
  supabase: SupabaseClient<Database>,
  personId: string,
  selection: Selection,
) {
  return supabase
    .from("record_observations")
    .select(selection)
    .eq("medical_records.person_id", personId)
    .eq("medical_records.status", "active")
    .eq("is_applied", true);
}
