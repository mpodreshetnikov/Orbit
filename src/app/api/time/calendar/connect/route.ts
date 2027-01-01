import { createServerSupabaseClient } from "@/lib/supabase-server";
import {
  CALENDAR_UUID,
  calendarOAuthConfig,
  isCalendarAccessMode,
  startCalendarConsent,
} from "@/lib/time-calendar-oauth";

function result(value: { url: string } | { error: string }, status: number): Response {
  return Response.json(value, { status, headers: { "Cache-Control": "no-store" } });
}

export async function POST(request: Request): Promise<Response> {
  const config = calendarOAuthConfig();
  if (!config) return result({ error: "calendar_unavailable" }, 503);
  if (request.headers.get("Origin") !== config.origin) {
    return result({ error: "calendar_connect_denied" }, 403);
  }
  if (
    request.headers.get("Content-Type")?.split(";")[0].trim().toLowerCase() !== "application/json"
  ) {
    return result({ error: "invalid_calendar_request" }, 400);
  }
  let input: Record<string, unknown>;
  try {
    const body: unknown = await request.json();
    if (Object.prototype.toString.call(body) !== "[object Object]") {
      return result({ error: "invalid_calendar_request" }, 400);
    }
    input = body as Record<string, unknown>;
  } catch {
    return result({ error: "invalid_calendar_request" }, 400);
  }
  if (Object.keys(input).some((key) => !["workspaceId", "accessMode", "accountId"].includes(key))) {
    return result({ error: "invalid_calendar_request" }, 400);
  }
  const { workspaceId, accessMode, accountId } = input;
  if (
    typeof workspaceId !== "string" ||
    !CALENDAR_UUID.test(workspaceId) ||
    !isCalendarAccessMode(accessMode) ||
    (accountId !== undefined && (typeof accountId !== "string" || !CALENDAR_UUID.test(accountId)))
  ) {
    return result({ error: "invalid_calendar_request" }, 400);
  }

  try {
    const supabase = await createServerSupabaseClient();
    const {
      data: { user },
      error: authError,
    } = await supabase.auth.getUser();
    if (authError || !user) return result({ error: "calendar_sign_in_required" }, 401);
    const consent = startCalendarConsent(config, accessMode);
    const { error, data } = await supabase.rpc("time_calendar_connect_start", {
      p_workspace_id: workspaceId,
      p_access_mode: accessMode,
      p_state_hash: consent.stateHash,
      p_pkce_verifier: consent.verifier,
      ...(typeof accountId === "string" ? { p_account_id: accountId } : {}),
    });
    if (error || !data) return result({ error: "calendar_connect_denied" }, 403);
    return result({ url: consent.url }, 200);
  } catch {
    return result({ error: "calendar_unavailable" }, 503);
  }
}
