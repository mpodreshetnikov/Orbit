import type { SupabaseClient } from "@supabase/supabase-js";
import type { Database } from "@/types/database";

export function checkupItemQuery<Selection extends string>(
  supabase: SupabaseClient<Database>,
  itemId: string,
  selection: Selection,
) {
  return supabase.from("checkup_items").select(selection).eq("id", itemId);
}

export function checkupCompletionsQuery<Selection extends string>(
  supabase: SupabaseClient<Database>,
  itemId: string,
  selection: Selection,
) {
  return supabase
    .from("checkup_completions")
    .select(selection)
    .eq("checkup_item_id", itemId)
    .order("done_at", { ascending: false });
}
