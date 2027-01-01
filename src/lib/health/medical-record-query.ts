import type { SupabaseClient } from "@supabase/supabase-js";
import type { Database } from "@/types/database";

const selections = {
  full: "*, attachments:record_attachments(*)",
  mcp: `id, person_id, title, record_type, record_date, status, notes,
        llm_summary, llm_keywords, ocr_text, created_at, updated_at,
        attachments:record_attachments ( id, original_filename, mime_type, file_size, sort_order )`,
} as const;

export function medicalRecordQuery<View extends keyof typeof selections>(
  supabase: SupabaseClient<Database>,
  recordId: string,
  view: View,
) {
  return supabase.from("medical_records").select(selections[view]).eq("id", recordId);
}
