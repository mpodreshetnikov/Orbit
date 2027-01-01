import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import {
  calendarKeyring,
  decryptCalendarRefreshToken,
} from "../../../../../../supabase/calendar-credentials";
import { calendarStateHash } from "@/lib/time-calendar-oauth";
import { GET } from "./route";

const { getUser, userRpc, serviceRpc, serviceClient } = vi.hoisted(() => ({
  getUser: vi.fn(),
  userRpc: vi.fn(),
  serviceRpc: vi.fn(),
  serviceClient: vi.fn(),
}));
vi.mock("@/lib/supabase-server", () => ({
  createServerSupabaseClient: () => ({ auth: { getUser }, rpc: userRpc }),
}));
vi.mock("@supabase/supabase-js", () => ({ createClient: serviceClient }));

const origin = "https://orbit.test";
const redirectUri = `${origin}/api/time/calendar/callback`;
const code = "provider-authorization-code-fixture";
const state = "X".repeat(43);
const verifier = "A".repeat(43);
const consent = "2afa8a5c-c434-4d4e-ba95-044cfb5ac9f5";
const subject = "google-subject-fixture";
const tokenConfig = JSON.stringify({ 1: btoa("x".repeat(32)), 3: btoa("y".repeat(32)) });
const eventScope = "https://www.googleapis.com/auth/calendar.events";
const listScope = "https://www.googleapis.com/auth/calendar.calendarlist.readonly";
const tokenResponse = {
  access_token: "google-access-fixture",
  refresh_token: "google-refresh-fixture",
  scope: `openid ${eventScope} ${listScope}`,
  token_type: "Bearer",
};
const verifiedIdentity = {
  sub: subject,
  email: "calendar-owner@example.test",
  email_verified: true,
};
const provider = vi.fn();

function callback(values = { state, code }): Request {
  return new Request(`${redirectUri}?${new URLSearchParams(values)}`);
}

function callbackLocation(value: string) {
  return `${origin}/time?section=planner&calendar=${value}`;
}

describe("GET /api/time/calendar/callback", () => {
  beforeEach(() => {
    vi.stubEnv("TIME_CALENDAR_ENABLED", "true");
    vi.stubEnv("APP_PUBLIC_ORIGIN", origin);
    vi.stubEnv("GOOGLE_CALENDAR_CLIENT_ID", "dedicated-calendar-client");
    vi.stubEnv("GOOGLE_CALENDAR_CLIENT_SECRET", "dedicated-calendar-secret-fixture");
    vi.stubEnv("TIME_CALENDAR_TOKEN_KEYS", tokenConfig);
    vi.stubEnv("NEXT_PUBLIC_SUPABASE_URL", "https://supabase.test");
    vi.stubEnv("SUPABASE_SERVICE_ROLE_KEY", "calendar-role-fixture");
    getUser.mockReset().mockResolvedValue({ data: { user: { id: "orbit-user" } }, error: null });
    userRpc.mockReset().mockResolvedValue({
      data: { consent_id: consent, pkce_verifier: verifier, access_mode: "read_write" },
      error: null,
    });
    serviceRpc
      .mockReset()
      .mockResolvedValue({ data: { id: "connected-account", status: "active" }, error: null });
    serviceClient.mockReset().mockReturnValue({ rpc: serviceRpc });
    provider
      .mockReset()
      .mockResolvedValueOnce(Response.json(tokenResponse))
      .mockResolvedValueOnce(Response.json(verifiedIdentity));
    vi.stubGlobal("fetch", provider);
  });

  afterEach(() => {
    vi.unstubAllGlobals();
    vi.unstubAllEnvs();
  });

  it("consumes consent, verifies Google identity, and encrypts the refresh token before completing", async () => {
    const response = await GET(callback());
    expect(response.status).toBe(303);
    expect(response.headers.get("location")).toBe(callbackLocation("connected"));
    expect(response.headers.get("referrer-policy")).toBe("no-referrer");
    expect(userRpc).toHaveBeenCalledWith("time_calendar_connect_consume", {
      p_state_hash: calendarStateHash(state),
    });
    expect(provider).toHaveBeenNthCalledWith(
      1,
      "https://oauth2.googleapis.com/token",
      expect.objectContaining({
        method: "POST",
        cache: "no-store",
        redirect: "error",
        body: new URLSearchParams({
          code,
          client_id: "dedicated-calendar-client",
          client_secret: "dedicated-calendar-secret-fixture",
          redirect_uri: redirectUri,
          grant_type: "authorization_code",
          code_verifier: verifier,
        }),
      }),
    );
    expect(provider).toHaveBeenNthCalledWith(
      2,
      "https://openidconnect.googleapis.com/v1/userinfo",
      expect.objectContaining({
        headers: { Authorization: "Bearer google-access-fixture" },
        cache: "no-store",
      }),
    );
    expect(serviceRpc).toHaveBeenCalledWith("time_calendar_connect_complete", {
      p_consent_id: consent,
      p_provider_account_id: subject,
      p_label: "calendar-owner@example.test",
      p_granted_scopes: [eventScope, listScope],
      p_refresh_token_enc: expect.any(String),
      p_key_version: 3,
      p_enc_nonce: expect.any(String),
    });
    expect(serviceClient).toHaveBeenCalledWith("https://supabase.test", "calendar-role-fixture", {
      auth: { persistSession: false, autoRefreshToken: false },
    });
    const sealed = serviceRpc.mock.calls[0][1];
    await expect(
      decryptCalendarRefreshToken(
        {
          refresh_token_enc: sealed.p_refresh_token_enc,
          key_version: sealed.p_key_version,
          enc_nonce: sealed.p_enc_nonce,
        },
        calendarKeyring(tokenConfig),
        subject,
      ),
    ).resolves.toBe(tokenResponse.refresh_token);
    await expect(response.text()).resolves.toBe("");
  });

  it("rejects a missing Orbit session without asking for Google tokens", async () => {
    getUser.mockResolvedValueOnce({ data: { user: null }, error: null });
    const response = await GET(callback());
    expect(response.headers.get("location")).toBe(callbackLocation("denied"));
    expect(userRpc).not.toHaveBeenCalled();
    expect(provider).not.toHaveBeenCalled();
  });

  it("rejects consent from a different session or a replay", async () => {
    userRpc.mockResolvedValueOnce({ data: null, error: { code: "42501" } });
    const response = await GET(callback());
    expect(response.headers.get("location")).toBe(callbackLocation("denied"));
    expect(provider).not.toHaveBeenCalled();
    expect(serviceClient).not.toHaveBeenCalled();
  });

  it("rejects a database error even when it also returns consent-shaped data", async () => {
    userRpc.mockResolvedValueOnce({
      data: { consent_id: consent, pkce_verifier: verifier, access_mode: "read_write" },
      error: { code: "42501" },
    });
    const response = await GET(callback());
    expect(response.headers.get("location")).toBe(callbackLocation("denied"));
    expect(provider).not.toHaveBeenCalled();
  });

  it("denies an empty consent response without a database error", async () => {
    userRpc.mockResolvedValueOnce({ data: null, error: null });
    const response = await GET(callback());
    expect(response.headers.get("location")).toBe(callbackLocation("denied"));
    expect(provider).not.toHaveBeenCalled();
  });

  it.each([
    ["consent ID", { consent_id: [consent], pkce_verifier: verifier, access_mode: "read_write" }],
    [
      "PKCE verifier",
      { consent_id: consent, pkce_verifier: [verifier], access_mode: "read_write" },
    ],
  ])(
    "rejects an array-valued %s even when its string coercion looks valid",
    async (_label, data) => {
      userRpc.mockResolvedValueOnce({ data, error: null });
      const response = await GET(callback());
      expect(response.headers.get("location")).toBe(callbackLocation("denied"));
      expect(provider).not.toHaveBeenCalled();
    },
  );

  it("consumes state when the person denies permission", async () => {
    const response = await GET(new Request(`${redirectUri}?state=${state}&error=access_denied`));
    expect(response.headers.get("location")).toBe(callbackLocation("denied"));
    expect(userRpc).toHaveBeenCalledOnce();
    expect(provider).not.toHaveBeenCalled();
  });

  it("maps provider errors other than access denial to the generic error status", async () => {
    const response = await GET(new Request(`${redirectUri}?state=${state}&error=server_error`));
    expect(response.headers.get("location")).toBe(callbackLocation("error"));
    expect(provider).not.toHaveBeenCalled();
  });

  it("saves partial consent with only the permissions Google returned", async () => {
    provider
      .mockReset()
      .mockResolvedValueOnce(Response.json({ ...tokenResponse, scope: listScope }))
      .mockResolvedValueOnce(Response.json(verifiedIdentity));
    serviceRpc.mockResolvedValueOnce({ data: { status: "insufficient_scope" }, error: null });
    const response = await GET(callback());
    expect(response.headers.get("location")).toBe(callbackLocation("insufficient_scope"));
    expect(serviceRpc).toHaveBeenCalledWith(
      "time_calendar_connect_complete",
      expect.objectContaining({
        p_granted_scopes: [listScope],
      }),
    );
  });

  it("allows reconnect without a new token and never substitutes an access token", async () => {
    provider
      .mockReset()
      .mockResolvedValueOnce(Response.json({ ...tokenResponse, refresh_token: undefined }))
      .mockResolvedValueOnce(Response.json(verifiedIdentity));
    const response = await GET(callback());
    expect(response.headers.get("location")).toBe(callbackLocation("connected"));
    expect(serviceRpc).toHaveBeenCalledWith(
      "time_calendar_connect_complete",
      expect.objectContaining({
        p_refresh_token_enc: null,
        p_key_version: null,
        p_enc_nonce: null,
      }),
    );
  });

  it("rejects an unverified Google email before calling the service RPC", async () => {
    provider
      .mockReset()
      .mockResolvedValueOnce(Response.json(tokenResponse))
      .mockResolvedValueOnce(Response.json({ ...verifiedIdentity, email_verified: false }));
    const response = await GET(callback());
    expect(response.headers.get("location")).toBe(callbackLocation("error"));
    expect(serviceClient).not.toHaveBeenCalled();
  });

  it("redirects invalid Google authorization to the reconnect status", async () => {
    provider.mockReset().mockResolvedValueOnce(
      Response.json(
        {
          error: "invalid_grant",
          error_description: "private provider message",
        },
        { status: 400 },
      ),
    );
    const response = await GET(callback());
    expect(response.headers.get("location")).toBe(callbackLocation("needs_reauth"));
    expect(serviceClient).not.toHaveBeenCalled();
  });

  it("fails closed when calendar OAuth is not configured", async () => {
    vi.stubEnv("TIME_CALENDAR_ENABLED", "false");
    const response = await GET(callback());
    expect(response.status).toBe(503);
    expect(response.headers.get("cache-control")).toBe("no-store");
    expect(userRpc).not.toHaveBeenCalled();
    expect(provider).not.toHaveBeenCalled();
  });

  it("rejects callbacks sent to a different path before consuming consent", async () => {
    const response = await GET(
      new Request(`https://orbit.test/api/time/calendar/not-callback?state=${state}&code=${code}`),
    );
    expect(response.headers.get("location")).toBe(callbackLocation("error"));
    expect(userRpc).not.toHaveBeenCalled();
    expect(provider).not.toHaveBeenCalled();
  });

  it.each([
    ["missing state", `code=${code}`],
    ["malformed state", `state=bad-state&code=${code}`],
    ["duplicate state", `state=${state}&state=${state}&code=${code}`],
    ["duplicate code", `state=${state}&code=${code}&code=${code}`],
    ["missing code", `state=${state}`],
    ["empty code", `state=${state}&code=`],
    ["non-ASCII code", `state=${state}&code=%C3%A9`],
    ["leading code whitespace", `state=${state}&code=%20${code}`],
    ["trailing code whitespace", `state=${state}&code=${code}%20`],
    ["provider error and code", `state=${state}&error=access_denied&code=${code}`],
    ["duplicate provider errors", `state=${state}&error=access_denied&error=server_error`],
  ])("rejects malformed callback query: %s", async (_label, query) => {
    const response = await GET(new Request(`${redirectUri}?${query}`));
    expect(response.headers.get("location")).toBe(callbackLocation("error"));
    expect(userRpc).not.toHaveBeenCalled();
    expect(provider).not.toHaveBeenCalled();
  });

  it("returns the reconnect status from a completed account that needs reauthentication", async () => {
    serviceRpc.mockResolvedValueOnce({ data: { status: "needs_reauth" }, error: null });
    const response = await GET(callback());
    expect(response.headers.get("location")).toBe(callbackLocation("needs_reauth"));
  });

  it.each([
    ["unknown status", { status: "paused" }],
    ["missing account", null],
  ])("returns an error when completion returns %s", async (_label, data) => {
    serviceRpc.mockResolvedValueOnce({ data, error: null });
    const response = await GET(callback());
    expect(response.headers.get("location")).toBe(callbackLocation("error"));
  });

  it("redirects a completion RPC error to the generic error state", async () => {
    serviceRpc.mockResolvedValueOnce({ data: { status: "active" }, error: { code: "57014" } });
    const response = await GET(callback());
    expect(response.headers.get("location")).toBe(callbackLocation("error"));
  });
});
