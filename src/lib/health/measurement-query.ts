import type { SupabaseClient } from "@supabase/supabase-js";
import type { Database } from "@/types/database";

export function measurementQuery<Selection extends string>(
  supabase: SupabaseClient<Database>,
  personId: string,
  selection: Selection,
  catalogId?: string,
) {
  const query = supabase.from("measurements").select(selection).eq("person_id", personId);
  if (catalogId !== undefined) {
    query.eq("catalog_id", catalogId);
  }
  return query.order("measured_at", { ascending: false });
}

export function measurementCatalogByCodeQuery<Selection extends string>(
  supabase: SupabaseClient<Database>,
  code: string,
  selection: Selection,
) {
  return supabase.from("measurement_catalog").select(selection).eq("code", code);
}
