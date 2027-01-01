import type { SupabaseClient } from "@supabase/supabase-js";
import type { Database } from "@/types/database";

export function conditionDetailQuery<Selection extends string>(
  supabase: SupabaseClient<Database>,
  conditionId: string,
  selection: Selection,
) {
  return supabase.from("conditions").select(selection).eq("id", conditionId).is("deleted_at", null);
}

export function conditionMentionsQuery<Selection extends string>(
  supabase: SupabaseClient<Database>,
  conditionId: string,
  selection: Selection,
) {
  return supabase.from("condition_records").select(selection).eq("condition_id", conditionId);
}
