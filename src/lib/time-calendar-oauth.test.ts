import { createHash } from "node:crypto";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import {
  calendarOAuthConfig,
  calendarStateHash,
  exchangeCalendarConsent,
  isCalendarAccessMode,
  startCalendarConsent,
  type CalendarOAuthConfig,
} from "./time-calendar-oauth";
import { calendarKeyring } from "../../supabase/calendar-credentials";

const tokenKeys = JSON.stringify({ 1: btoa("k".repeat(32)) });

function setValidEnvironment() {
  vi.stubEnv("TIME_CALENDAR_ENABLED", "true");
  vi.stubEnv("APP_PUBLIC_ORIGIN", "https://orbit.example.test/");
  vi.stubEnv("GOOGLE_CALENDAR_CLIENT_ID", "calendar-client");
  vi.stubEnv("GOOGLE_CALENDAR_CLIENT_SECRET", "calendar-secret");
  vi.stubEnv("TIME_CALENDAR_TOKEN_KEYS", tokenKeys);
  vi.stubEnv("NEXT_PUBLIC_SUPABASE_URL", "https://db.example.test");
  vi.stubEnv("SUPABASE_SERVICE_ROLE_KEY", "service-secret");
}

function config(): CalendarOAuthConfig {
  return {
    origin: "https://orbit.example.test",
    redirectUri: "https://orbit.example.test/api/time/calendar/callback",
    clientId: "calendar-client",
    clientSecret: "calendar-secret",
    keys: calendarKeyring(tokenKeys),
    supabaseUrl: "https://db.example.test",
    serviceKey: "service-secret",
  };
}

function mockFetch(...responses: Response[]) {
  const fetchMock = vi.fn<typeof fetch>();
  for (const response of responses) fetchMock.mockResolvedValueOnce(response);
  vi.stubGlobal("fetch", fetchMock);
  return fetchMock;
}

beforeEach(() => setValidEnvironment());
afterEach(() => {
  vi.unstubAllEnvs();
  vi.unstubAllGlobals();
});

describe("calendar OAuth helpers", () => {
  it("accepts only the two calendar access modes", () => {
    expect(isCalendarAccessMode("read_only")).toBe(true);
    expect(isCalendarAccessMode("read_write")).toBe(true);
    expect(isCalendarAccessMode("admin")).toBe(false);
    expect(isCalendarAccessMode(null)).toBe(false);
  });

  it("requires explicit enablement and every configured secret", () => {
    vi.stubEnv("TIME_CALENDAR_ENABLED", "false");
    expect(calendarOAuthConfig()).toBeNull();

    setValidEnvironment();
    for (const name of [
      "APP_PUBLIC_ORIGIN",
      "GOOGLE_CALENDAR_CLIENT_ID",
      "GOOGLE_CALENDAR_CLIENT_SECRET",
      "TIME_CALENDAR_TOKEN_KEYS",
      "NEXT_PUBLIC_SUPABASE_URL",
      "SUPABASE_SERVICE_ROLE_KEY",
    ]) {
      vi.stubEnv(name, "");
      expect(calendarOAuthConfig(), `${name} is required`).toBeNull();
      setValidEnvironment();
    }
  });

  it("returns unavailable for malformed token key configuration", () => {
    vi.stubEnv("TIME_CALENDAR_TOKEN_KEYS", "not-json");
    expect(calendarOAuthConfig()).toBeNull();
  });

  it("normalizes a valid HTTPS origin and builds the exact callback URI", () => {
    const result = calendarOAuthConfig();
    expect(result).not.toBeNull();
    expect(result).toMatchObject({
      origin: "https://orbit.example.test",
      redirectUri: "https://orbit.example.test/api/time/calendar/callback",
      clientId: "calendar-client",
      clientSecret: "calendar-secret",
      supabaseUrl: "https://db.example.test",
      serviceKey: "service-secret",
    });
    expect(result?.keys).toBeDefined();
  });

  it("allows HTTP only for loopback and rejects origins with paths or credentials", () => {
    for (const origin of [
      "http://public.example.test",
      "ftp://localhost",
      "https://orbit.example.test/app",
      "https://orbit.example.test/?next=/app",
      "https://orbit.example.test/#fragment",
      "https://user:pass@orbit.example.test",
    ]) {
      vi.stubEnv("APP_PUBLIC_ORIGIN", origin);
      expect(calendarOAuthConfig(), origin).toBeNull();
    }

    vi.stubEnv("APP_PUBLIC_ORIGIN", "http://localhost:3000/");
    expect(calendarOAuthConfig()?.origin).toBe("http://localhost:3000");
    expect(calendarOAuthConfig()?.redirectUri).toBe(
      "http://localhost:3000/api/time/calendar/callback",
    );
  });

  it("hashes state deterministically", () => {
    expect(calendarStateHash("known-state")).toBe(
      "79c397a7cad00d419985e83cb8e3bb2ff444a0f328704b4e9f2ec5750f7af337",
    );
  });

  it.each([
    ["read_only", "https://www.googleapis.com/auth/calendar.events.readonly"],
    ["read_write", "https://www.googleapis.com/auth/calendar.events"],
  ] as const)("builds PKCE consent for %s with only its event scope", (mode, expectedScope) => {
    const consent = startCalendarConsent(config(), mode);
    const url = new URL(consent.url);
    expect(url.origin + url.pathname).toBe("https://accounts.google.com/o/oauth2/v2/auth");
    expect(url.searchParams.get("client_id")).toBe("calendar-client");
    expect(url.searchParams.get("redirect_uri")).toBe(config().redirectUri);
    expect(url.searchParams.get("response_type")).toBe("code");
    expect(url.searchParams.get("access_type")).toBe("offline");
    expect(url.searchParams.get("prompt")).toBe("consent select_account");
    expect(url.searchParams.get("scope")?.split(" ")).toEqual([
      "openid",
      "email",
      expectedScope,
      "https://www.googleapis.com/auth/calendar.calendarlist.readonly",
    ]);
    expect(url.searchParams.get("code_challenge_method")).toBe("S256");
    expect(url.searchParams.get("state")).toMatch(/^[A-Za-z0-9_-]{43}$/);
    expect(calendarStateHash(url.searchParams.get("state") ?? "")).toBe(consent.stateHash);
    expect(consent.verifier).toMatch(/^[A-Za-z0-9_-]{43}$/);
    expect(url.searchParams.get("code_challenge")).toBe(
      createHash("sha256").update(consent.verifier).digest("base64url"),
    );
  });

  it("exchanges consent, verifies identity, and filters granted scopes", async () => {
    const fetchMock = mockFetch(
      Response.json({
        access_token: "access-token",
        refresh_token: "refresh-token",
        token_type: "Bearer",
        scope:
          "https://www.googleapis.com/auth/calendar.events openid https://www.googleapis.com/auth/calendar.events",
      }),
      Response.json({ sub: "google-subject", email: "person@example.test", email_verified: true }),
    );

    await expect(exchangeCalendarConsent(config(), "auth-code", "pkce-verifier")).resolves.toEqual({
      googleSubject: "google-subject",
      email: "person@example.test",
      refreshToken: "refresh-token",
      grantedScopes: ["https://www.googleapis.com/auth/calendar.events"],
    });
    expect(fetchMock).toHaveBeenCalledTimes(2);
    const [tokenUrl, tokenInit] = fetchMock.mock.calls[0];
    expect(tokenUrl).toBe("https://oauth2.googleapis.com/token");
    expect(tokenInit?.redirect).toBe("error");
    expect(tokenInit?.cache).toBe("no-store");
    expect(new URLSearchParams(String(tokenInit?.body)).get("code_verifier")).toBe("pkce-verifier");
    expect(fetchMock.mock.calls[1][0]).toBe("https://openidconnect.googleapis.com/v1/userinfo");
    expect(new Headers(fetchMock.mock.calls[1][1]?.headers).get("Authorization")).toBe(
      "Bearer access-token",
    );
  });

  it("maps invalid grants to reauthentication and rejects unsafe tokens", async () => {
    mockFetch(Response.json({ error: "invalid_grant" }, { status: 400 }));
    await expect(exchangeCalendarConsent(config(), "code", "verifier")).rejects.toMatchObject({
      status: "needs_reauth",
    });

    const unsafe = mockFetch(
      Response.json({ access_token: "token\r\nInjected: yes", token_type: "Bearer" }),
    );
    await expect(exchangeCalendarConsent(config(), "code", "verifier")).rejects.toMatchObject({
      status: "error",
    });
    expect(unsafe).toHaveBeenCalledTimes(1);
  });

  it("maps other token errors to a generic error and validates bearer tokens", async () => {
    mockFetch(Response.json({ error: "temporarily_unavailable" }, { status: 400 }));
    await expect(exchangeCalendarConsent(config(), "code", "verifier")).rejects.toMatchObject({
      status: "error",
    });

    for (const token of ["", "x".repeat(12_001)]) {
      const fetchMock = mockFetch(Response.json({ access_token: token, token_type: "Bearer" }));
      await expect(exchangeCalendarConsent(config(), "code", "verifier")).rejects.toMatchObject({
        status: "error",
      });
      expect(fetchMock).toHaveBeenCalledTimes(1);
    }

    for (const tokenType of ["Basic", 3]) {
      mockFetch(Response.json({ access_token: "access-token", token_type: tokenType }));
      await expect(exchangeCalendarConsent(config(), "code", "verifier")).rejects.toMatchObject({
        status: "error",
      });
    }
  });

  it("accepts the documented token, subject, and email maximum lengths", async () => {
    const maxToken = "x".repeat(12_000);
    const maxSubject = "s".repeat(255);
    const maxEmail = `${"a".repeat(490)}@test.test`;
    mockFetch(
      Response.json({ access_token: maxToken, token_type: "Bearer" }),
      Response.json({ sub: maxSubject, email: maxEmail, email_verified: true }),
    );
    await expect(exchangeCalendarConsent(config(), "code", "verifier")).resolves.toMatchObject({
      googleSubject: maxSubject,
      email: maxEmail,
    });
  });

  it("rejects a failed or empty userinfo response", async () => {
    mockFetch(
      Response.json({ access_token: "access-token", token_type: "Bearer" }),
      Response.json({ error: "unauthorized" }, { status: 401 }),
    );
    await expect(exchangeCalendarConsent(config(), "code", "verifier")).rejects.toMatchObject({
      status: "error",
    });

    mockFetch(
      Response.json({ access_token: "access-token", token_type: "Bearer" }),
      Response.json(
        { sub: "sub", email: "person@example.test", email_verified: true },
        { status: 401 },
      ),
    );
    await expect(exchangeCalendarConsent(config(), "code", "verifier")).rejects.toMatchObject({
      status: "error",
    });

    mockFetch(
      Response.json({ access_token: "access-token", token_type: "Bearer" }),
      Response.json(null),
    );
    await expect(exchangeCalendarConsent(config(), "code", "verifier")).rejects.toMatchObject({
      status: "error",
    });
  });

  it("rejects null token JSON for both error and successful HTTP responses", async () => {
    mockFetch(Response.json(null, { status: 400 }));
    await expect(exchangeCalendarConsent(config(), "code", "verifier")).rejects.toMatchObject({
      status: "error",
    });

    mockFetch(Response.json(null));
    await expect(exchangeCalendarConsent(config(), "code", "verifier")).rejects.toMatchObject({
      status: "error",
    });
  });

  it.each([
    ["unverified email", { sub: "sub", email: "person@example.test", email_verified: false }],
    ["invalid email", { sub: "sub", email: "not-an-email", email_verified: true }],
    ["non-string email", { sub: "sub", email: 7, email_verified: true }],
    ["array email", { sub: "sub", email: ["person@example.test"], email_verified: true }],
    [
      "prefix text in email",
      { sub: "sub", email: "prefix person@example.test", email_verified: true },
    ],
    [
      "suffix text in email",
      { sub: "sub", email: "person@example.test suffix", email_verified: true },
    ],
    ["missing subject", { email: "person@example.test", email_verified: true }],
    [
      "oversized subject",
      { sub: "s".repeat(256), email: "person@example.test", email_verified: true },
    ],
    [
      "oversized email",
      { sub: "sub", email: `${"a".repeat(491)}@test.test`, email_verified: true },
    ],
  ])("rejects %s from Google userinfo", async (_label, identity) => {
    mockFetch(
      Response.json({ access_token: "access-token", token_type: "Bearer" }),
      Response.json(identity),
    );
    await expect(exchangeCalendarConsent(config(), "code", "verifier")).rejects.toMatchObject({
      status: "error",
    });
  });

  it("treats a missing refresh token or non-string scope as partial consent", async () => {
    mockFetch(
      Response.json({ access_token: "access-token", token_type: "Bearer", scope: 7 }),
      Response.json({ sub: "sub", email: "person@example.test", email_verified: true }),
    );
    await expect(exchangeCalendarConsent(config(), "code", "verifier")).resolves.toMatchObject({
      refreshToken: null,
      grantedScopes: [],
    });
  });

  it("splits repeated and mixed whitespace between returned scopes", async () => {
    mockFetch(
      Response.json({
        access_token: "access-token",
        token_type: "Bearer",
        scope:
          "https://www.googleapis.com/auth/calendar.events  https://www.googleapis.com/auth/calendar.calendarlist.readonly\topenid",
      }),
      Response.json({ sub: "sub", email: "person@example.test", email_verified: true }),
    );
    await expect(exchangeCalendarConsent(config(), "code", "verifier")).resolves.toMatchObject({
      grantedScopes: [
        "https://www.googleapis.com/auth/calendar.events",
        "https://www.googleapis.com/auth/calendar.calendarlist.readonly",
      ],
    });
  });
});
