import { createClient } from "@supabase/supabase-js";
import { createServerSupabaseClient } from "@/lib/supabase-server";
import {
  CALENDAR_PKCE,
  CALENDAR_STATE,
  CALENDAR_UUID,
  GoogleCalendarConsentError,
  calendarOAuthConfig,
  calendarStateHash,
  exchangeCalendarConsent,
  isCalendarAccessMode,
} from "@/lib/time-calendar-oauth";
import { encryptCalendarRefreshToken } from "../../../../../../supabase/calendar-credentials";

type CalendarCallbackState =
  | "connected"
  | "needs_reauth"
  | "insufficient_scope"
  | "error"
  | "denied";

function finish(origin: string, state: CalendarCallbackState): Response {
  const redirect = new URL("/time", origin);
  redirect.search = new URLSearchParams({ section: "planner", calendar: state }).toString();
  return new Response(null, {
    status: 303,
    headers: {
      Location: redirect.href,
      "Cache-Control": "no-store",
      "Referrer-Policy": "no-referrer",
    },
  });
}

export async function GET(request: Request): Promise<Response> {
  const config = calendarOAuthConfig();
  if (!config) return new Response(null, { status: 503, headers: { "Cache-Control": "no-store" } });
  const callback = new URL(request.url);
  if (callback.pathname !== new URL(config.redirectUri).pathname) {
    return finish(config.origin, "error");
  }
  const query = callback.searchParams;
  const state = query.get("state");
  const code = query.get("code");
  const providerError = query.get("error");
  if (
    !state ||
    !CALENDAR_STATE.test(state) ||
    query.getAll("state").length !== 1 ||
    query.getAll("code").length > 1 ||
    query.getAll("error").length > 1 ||
    (query.has("error")
      ? !providerError || query.has("code")
      : !code || !/^[\x21-\x7e]{1,4096}$/.test(code))
  ) {
    return finish(config.origin, "error");
  }

  try {
    const supabase = await createServerSupabaseClient();
    const {
      data: { user },
      error: authError,
    } = await supabase.auth.getUser();
    if (authError || !user) return finish(config.origin, "denied");
    const { data, error } = await supabase.rpc("time_calendar_connect_consume", {
      p_state_hash: calendarStateHash(state),
    });
    const consent = data as {
      consent_id?: unknown;
      pkce_verifier?: unknown;
      access_mode?: unknown;
    } | null;
    if (
      error ||
      typeof consent?.consent_id !== "string" ||
      !CALENDAR_UUID.test(consent.consent_id) ||
      typeof consent.pkce_verifier !== "string" ||
      !CALENDAR_PKCE.test(consent.pkce_verifier) ||
      !isCalendarAccessMode(consent.access_mode)
    ) {
      return finish(config.origin, "denied");
    }
    if (providerError)
      return finish(config.origin, providerError === "access_denied" ? "denied" : "error");
    if (!code) return finish(config.origin, "error");
    const google = await exchangeCalendarConsent(config, code, consent.pkce_verifier);
    const credential = google.refreshToken
      ? await encryptCalendarRefreshToken(google.refreshToken, config.keys, google.googleSubject)
      : null;

    // The RPC accepts null credentials on a reconnect where Google reuses its refresh token.
    const service = createClient(config.supabaseUrl, config.serviceKey, {
      auth: { persistSession: false, autoRefreshToken: false },
    });
    const completed = await service.rpc("time_calendar_connect_complete", {
      p_consent_id: consent.consent_id,
      p_provider_account_id: google.googleSubject,
      p_label: google.email,
      p_granted_scopes: google.grantedScopes,
      p_refresh_token_enc: credential?.refresh_token_enc ?? null,
      p_key_version: credential?.key_version ?? null,
      p_enc_nonce: credential?.enc_nonce ?? null,
    });
    if (completed.error) return finish(config.origin, "error");

    const status: unknown = completed.data?.status;
    if (status === "active") return finish(config.origin, "connected");
    if (status === "needs_reauth" || status === "insufficient_scope")
      return finish(config.origin, status);
    return finish(config.origin, "error");
  } catch (error) {
    return finish(
      config.origin,
      error instanceof GoogleCalendarConsentError ? error.status : "error",
    );
  }
}
