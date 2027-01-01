import type { SupabaseClient } from "@supabase/supabase-js";
import type { Database } from "@/types/database";

export function checkupListQuery<Selection extends string>(
  supabase: SupabaseClient<Database>,
  personId: string,
  selection: Selection,
) {
  return supabase
    .from("checkup_items")
    .select(selection)
    .eq("person_id", personId)
    .order("next_due_at", { ascending: true, nullsFirst: false });
}
