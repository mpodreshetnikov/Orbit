import { NextResponse } from "next/server";
import { createServerSupabaseClient } from "@/lib/supabase-server";

export async function POST(request: Request) {
  const supabase = await createServerSupabaseClient();
  const {
    data: { user },
    error: authError,
  } = await supabase.auth.getUser();

  if (authError || !user) {
    return NextResponse.json({ error: "Unauthorized" }, { status: 401 });
  }

  let body: { id?: unknown; ids?: unknown } | null;
  try {
    body = await request.json();
  } catch {
    return NextResponse.json({ error: "Invalid JSON" }, { status: 400 });
  }

  const { id, ids } = body ?? {};
  const idsToMark =
    Array.isArray(ids) && ids.length > 0
      ? ids.filter((value): value is string => typeof value === "string" && value.length > 0)
      : typeof id === "string" && id
        ? [id]
        : [];

  if (idsToMark.length === 0) {
    return NextResponse.json({ error: "Missing id or ids" }, { status: 400 });
  }

  const { error } = await supabase
    .from("notification_digests")
    .update({ sent_at: new Date().toISOString() })
    .in("id", idsToMark)
    .eq("auth_user_id", user.id)
    .neq("type", "time");

  if (error) {
    return NextResponse.json({ error: error.message }, { status: 500 });
  }

  return new NextResponse(null, { status: 204 });
}
