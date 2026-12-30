import { createHash, randomBytes } from "node:crypto";
import { calendarKeyring, type CalendarKeyring } from "../../supabase/calendar-credentials";

const GOOGLE_AUTHORIZE = "https://accounts.google.com/o/oauth2/v2/auth";
const GOOGLE_TOKEN = "https://oauth2.googleapis.com/token";
const GOOGLE_USERINFO = "https://openidconnect.googleapis.com/v1/userinfo";
const GOOGLE_SCOPE = "https://www.googleapis.com/auth/";
const CALLBACK_PATH = "/api/time/calendar/callback";
const NETWORK_TIMEOUT_MS = 10_000;

export type CalendarAccessMode = "read_only" | "read_write";

export interface CalendarOAuthConfig {
  origin: string;
  redirectUri: string;
  clientId: string;
  clientSecret: string;
  keys: CalendarKeyring;
  supabaseUrl: string;
  serviceKey: string;
}

export const CALENDAR_UUID = /^[a-f0-9]{8}-(?:[a-f0-9]{4}-){3}[a-f0-9]{12}$/i;
export const CALENDAR_STATE = /^[A-Za-z0-9_-]{43}$/;
export const CALENDAR_PKCE = /^[A-Za-z0-9._~-]{43,128}$/;

export function isCalendarAccessMode(value: unknown): value is CalendarAccessMode {
  return value === "read_only" || value === "read_write";
}

export function calendarOAuthConfig(): CalendarOAuthConfig | null {
  if (!["true", "1"].includes(process.env.TIME_CALENDAR_ENABLED ?? "")) return null;
  const {
    APP_PUBLIC_ORIGIN,
    GOOGLE_CALENDAR_CLIENT_ID,
    GOOGLE_CALENDAR_CLIENT_SECRET,
    TIME_CALENDAR_TOKEN_KEYS,
    NEXT_PUBLIC_SUPABASE_URL,
    SUPABASE_SERVICE_ROLE_KEY,
  } = process.env;
  if (
    !APP_PUBLIC_ORIGIN ||
    !GOOGLE_CALENDAR_CLIENT_ID ||
    !GOOGLE_CALENDAR_CLIENT_SECRET ||
    !TIME_CALENDAR_TOKEN_KEYS ||
    !NEXT_PUBLIC_SUPABASE_URL ||
    !SUPABASE_SERVICE_ROLE_KEY
  ) {
    return null;
  }
  try {
    const publicUrl = new URL(APP_PUBLIC_ORIGIN);
    const loopback = ["localhost", "127.0.0.1", "[::1]"].includes(publicUrl.hostname);
    if (
      (publicUrl.protocol !== "https:" && !(loopback && publicUrl.protocol === "http:")) ||
      publicUrl.pathname !== "/" ||
      publicUrl.search ||
      publicUrl.hash ||
      publicUrl.username ||
      publicUrl.password
    )
      return null;
    return {
      origin: publicUrl.origin,
      redirectUri: new URL(CALLBACK_PATH, publicUrl).href,
      clientId: GOOGLE_CALENDAR_CLIENT_ID,
      clientSecret: GOOGLE_CALENDAR_CLIENT_SECRET,
      keys: calendarKeyring(TIME_CALENDAR_TOKEN_KEYS),
      supabaseUrl: NEXT_PUBLIC_SUPABASE_URL,
      serviceKey: SUPABASE_SERVICE_ROLE_KEY,
    };
  } catch {
    return null;
  }
}

export function calendarStateHash(state: string): string {
  return createHash("sha256").update(state).digest("hex");
}

export function startCalendarConsent(config: CalendarOAuthConfig, accessMode: CalendarAccessMode) {
  const state = randomBytes(32).toString("base64url");
  const verifier = randomBytes(32).toString("base64url");
  const writeScope = accessMode === "read_write" ? "calendar.events" : "calendar.events.readonly";
  const url = new URL(GOOGLE_AUTHORIZE);
  url.search = new URLSearchParams({
    client_id: config.clientId,
    redirect_uri: config.redirectUri,
    response_type: "code",
    scope: [
      "openid",
      "email",
      GOOGLE_SCOPE + writeScope,
      GOOGLE_SCOPE + "calendar.calendarlist.readonly",
    ].join(" "),
    access_type: "offline",
    prompt: "consent select_account",
    state,
    code_challenge: createHash("sha256").update(verifier).digest("base64url"),
    code_challenge_method: "S256",
  }).toString();
  return { url: url.href, stateHash: calendarStateHash(state), verifier };
}

export class GoogleCalendarConsentError extends Error {
  constructor(readonly status: "needs_reauth" | "error") {
    super(status);
  }
}

function headerSafeToken(value: unknown): value is string {
  return (
    typeof value === "string" &&
    value.length > 0 &&
    value.length <= 12000 &&
    /^[\x21-\x7e]+$/.test(value)
  );
}

export async function exchangeCalendarConsent(
  config: CalendarOAuthConfig,
  code: string,
  verifier: string,
) {
  const tokenResult = await fetch(GOOGLE_TOKEN, {
    method: "POST",
    body: new URLSearchParams({
      code,
      client_id: config.clientId,
      client_secret: config.clientSecret,
      redirect_uri: config.redirectUri,
      grant_type: "authorization_code",
      code_verifier: verifier,
    }),
    cache: "no-store",
    redirect: "error",
    signal: AbortSignal.timeout(NETWORK_TIMEOUT_MS),
  });
  const result = (await tokenResult.json().catch(() => null)) as {
    access_token?: unknown;
    refresh_token?: unknown;
    token_type?: unknown;
    scope?: unknown;
    error?: unknown;
  } | null;
  if (!tokenResult.ok) {
    throw new GoogleCalendarConsentError(
      result?.error === "invalid_grant" ? "needs_reauth" : "error",
    );
  }
  if (
    !headerSafeToken(result?.access_token) ||
    typeof result.token_type !== "string" ||
    result.token_type.toLowerCase() !== "bearer"
  ) {
    throw new GoogleCalendarConsentError("error");
  }

  const identityResult = await fetch(GOOGLE_USERINFO, {
    headers: { Authorization: `Bearer ${result.access_token}` },
    cache: "no-store",
    redirect: "error",
    signal: AbortSignal.timeout(NETWORK_TIMEOUT_MS),
  });
  if (!identityResult.ok) throw new GoogleCalendarConsentError("error");
  const identity = (await identityResult.json()) as {
    sub?: unknown;
    email?: unknown;
    email_verified?: unknown;
  } | null;
  if (
    !headerSafeToken(identity?.sub) ||
    identity.sub.length > 255 ||
    identity.email_verified !== true ||
    typeof identity.email !== "string" ||
    identity.email.length > 500 ||
    !/^[^\s@]+@[^\s@]+$/.test(identity.email)
  ) {
    throw new GoogleCalendarConsentError("error");
  }

  const scopes = typeof result.scope === "string" ? result.scope.split(/\s+/) : [];
  return {
    googleSubject: identity.sub,
    email: identity.email,
    refreshToken: headerSafeToken(result.refresh_token) ? result.refresh_token : null,
    grantedScopes: [...new Set(scopes.filter((scope) => scope.startsWith(GOOGLE_SCOPE)))],
  };
}
