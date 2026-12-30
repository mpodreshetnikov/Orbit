import { afterEach, describe, expect, it, vi } from "vitest";
import {
  buildErrorRedirectUrl,
  buildSuccessRedirectUrl,
  isAcceptableRedirectUri,
  validateAuthorizeRequest,
} from "./authorize-request";
import type { OAuthClientRow } from "./oauth-store";

const REDIRECT_URI = "https://claude.ai/api/mcp/auth_callback";

const client: OAuthClientRow = {
  client_id: "mcp_abc",
  client_name: "Claude",
  redirect_uris: [REDIRECT_URI],
  grant_types: ["authorization_code", "refresh_token"],
  response_types: ["code"],
  token_endpoint_auth_method: "none",
  scope: "health:read health:write",
  disabled_at: null,
  created_at: "2026-01-01T00:00:00Z",
};

function params(overrides: Record<string, string | null> = {}) {
  const base: Record<string, string | null> = {
    client_id: "mcp_abc",
    redirect_uri: REDIRECT_URI,
    response_type: "code",
    code_challenge: "challenge-value",
    code_challenge_method: "S256",
    scope: "health:read health:write",
    state: "state-1",
  };
  const merged = { ...base, ...overrides };
  const search = new URLSearchParams();
  for (const [key, value] of Object.entries(merged)) {
    if (value !== null) search.set(key, value);
  }
  return search;
}

describe("validateAuthorizeRequest", () => {
  afterEach(() => vi.unstubAllEnvs());

  it("requires explicit Time authorization even for a registered Time client", () => {
    vi.stubEnv("MCP_SERVER_ENABLED", "1");
    vi.stubEnv("MCP_TIME_ENABLED", "1");
    const timeClient = { ...client, scope: "time:read time:draft" };
    expect(validateAuthorizeRequest(params({ scope: null }), timeClient)).toMatchObject({
      kind: "redirect",
      error: "invalid_scope",
    });
    expect(validateAuthorizeRequest(params({ scope: timeClient.scope }), timeClient)).toMatchObject(
      {
        kind: "ok",
        request: { scope: "time:read time:draft" },
      },
    );
    vi.stubEnv("MCP_TIME_ENABLED", "");
    expect(validateAuthorizeRequest(params({ scope: timeClient.scope }), timeClient)).toMatchObject(
      {
        kind: "redirect",
        error: "invalid_scope",
      },
    );
  });

  it.each(["time:read health:read", "time:read money:read", "time:draft", "time:write"])(
    "rejects the Time scope set %s before narrowing to the client scope",
    (scope) => {
      vi.stubEnv("MCP_SERVER_ENABLED", "1");
      vi.stubEnv("MCP_TIME_ENABLED", "1");
      expect(validateAuthorizeRequest(params({ scope }), { ...client, scope })).toMatchObject({
        kind: "redirect",
        error: "invalid_scope",
      });
    },
  );
  it.each([
    ["a mixed request after narrowing to Time read", "time:read health:read", "time:read"],
    ["a dedicated request narrowed to draft only", "time:read time:draft", "time:draft"],
  ])("rejects %s", (_label, scope, registeredScope) => {
    vi.stubEnv("MCP_SERVER_ENABLED", "1");
    vi.stubEnv("MCP_TIME_ENABLED", "1");

    expect(
      validateAuthorizeRequest(params({ scope }), { ...client, scope: registeredScope }),
    ).toMatchObject({ kind: "redirect", error: "invalid_scope", state: "state-1" });
  });

  it("accepts a well-formed request", () => {
    const result = validateAuthorizeRequest(params(), client);

    expect(result.kind).toBe("ok");
    if (result.kind !== "ok") return;
    expect(result.request.clientId).toBe("mcp_abc");
    expect(result.request.redirectUri).toBe(REDIRECT_URI);
    expect(result.request.scope).toBe("health:read health:write");
    expect(result.request.state).toBe("state-1");
  });

  // An unknown client or unregistered redirect target must never produce a
  // redirect, or the endpoint becomes an open redirector.
  it("is fatal, not a redirect, for an unknown client", () => {
    const result = validateAuthorizeRequest(params(), null);
    expect(result.kind).toBe("fatal");
  });

  it("is fatal, not a redirect, for an unregistered redirect_uri", () => {
    const result = validateAuthorizeRequest(
      params({ redirect_uri: "https://evil.example/steal" }),
      client,
    );
    expect(result.kind).toBe("fatal");
  });

  it("matches redirect_uri exactly rather than by prefix", () => {
    const sneaky = validateAuthorizeRequest(
      params({ redirect_uri: `${REDIRECT_URI}/../../evil` }),
      client,
    );
    expect(sneaky.kind).toBe("fatal");

    const trailingSlash = validateAuthorizeRequest(
      params({ redirect_uri: `${REDIRECT_URI}/` }),
      client,
    );
    expect(trailingSlash.kind).toBe("fatal");
  });

  it.each([
    ["client_id", "Missing client_id."],
    ["redirect_uri", "Missing redirect_uri."],
  ])("returns an in-page error for a missing %s", (key, description) => {
    expect(validateAuthorizeRequest(params({ [key]: null }), client)).toEqual({
      kind: "fatal",
      error: "invalid_request",
      description,
    });
  });

  it.each([
    ["response_type is not code", { response_type: "token" }, "unsupported_response_type"],
    ["code_challenge is missing", { code_challenge: null }, "invalid_request"],
    ["code_challenge_method is plain", { code_challenge_method: "plain" }, "invalid_request"],
    ["code_challenge_method is absent", { code_challenge_method: null }, "invalid_request"],
  ])("redirects with %s", (_label, overrides, expectedError) => {
    const result = validateAuthorizeRequest(params(overrides), client);

    expect(result.kind).toBe("redirect");
    if (result.kind !== "redirect") return;
    expect(result.error).toBe(expectedError);
    // state must survive so the client can correlate the failure.
    expect(result.state).toBe("state-1");
  });

  it("narrows the granted scope to what the client registered", () => {
    const narrow = { ...client, scope: "health:read" };
    const result = validateAuthorizeRequest(params({ scope: "health:read health:write" }), narrow);

    expect(result.kind).toBe("ok");
    if (result.kind !== "ok") return;
    expect(result.request.scope).toBe("health:read");
  });

  it("ignores scopes this server does not implement", () => {
    const result = validateAuthorizeRequest(
      params({ scope: "health:read admin:everything" }),
      client,
    );

    expect(result.kind).toBe("ok");
    if (result.kind !== "ok") return;
    expect(result.request.scope).toBe("health:read");
  });

  it("rejects a request whose scopes are all unavailable", () => {
    const result = validateAuthorizeRequest(params({ scope: "admin:everything" }), client);

    expect(result.kind).toBe("redirect");
    if (result.kind !== "redirect") return;
    expect(result.error).toBe("invalid_scope");
  });

  it("falls back to the client's full scope when none is requested", () => {
    const result = validateAuthorizeRequest(params({ scope: null }), client);

    expect(result.kind).toBe("ok");
    if (result.kind !== "ok") return;
    expect(result.request.scope).toBe("health:read health:write");
  });

  it("uses only the non-Time defaults when no scope tokens are requested", () => {
    const registered = { ...client, scope: "  health:read\t\n time:read  health:write " };
    expect(validateAuthorizeRequest(params({ scope: "  \t " }), registered)).toMatchObject({
      kind: "ok",
      request: { scope: "health:read health:write" },
    });
  });

  it("rejects omitted scopes when the registered scope contains only whitespace", () => {
    const registered = { ...client, scope: " \t " };
    expect(validateAuthorizeRequest(params({ scope: null }), registered)).toMatchObject({
      kind: "redirect",
      error: "invalid_scope",
      state: "state-1",
    });
  });

  it("intersects whitespace-separated scopes while preserving the requested order", () => {
    const registered = { ...client, scope: " health:read\t\n health:write " };
    const scope = " health:write  \t health:read ";
    expect(validateAuthorizeRequest(params({ scope }), registered)).toMatchObject({
      kind: "ok",
      request: { scope: "health:write health:read" },
    });
  });
});

describe("redirect builders", () => {
  it("carries the code and state back to the client", () => {
    const url = new URL(buildSuccessRedirectUrl(REDIRECT_URI, "code-1", "state-1"));
    expect(url.searchParams.get("code")).toBe("code-1");
    expect(url.searchParams.get("state")).toBe("state-1");
  });

  it("omits state when the client did not send one", () => {
    const url = new URL(buildSuccessRedirectUrl(REDIRECT_URI, "code-1", null));
    expect(url.searchParams.has("state")).toBe(false);
  });

  it("preserves query parameters already present on the redirect URI", () => {
    const url = new URL(buildSuccessRedirectUrl(`${REDIRECT_URI}?tenant=acme`, "code-1", null));
    expect(url.searchParams.get("tenant")).toBe("acme");
    expect(url.searchParams.get("code")).toBe("code-1");
  });

  it("encodes error responses", () => {
    const url = new URL(
      buildErrorRedirectUrl(REDIRECT_URI, "invalid_request", "PKCE is required.", "state-1"),
    );
    expect(url.searchParams.get("error")).toBe("invalid_request");
    expect(url.searchParams.get("error_description")).toBe("PKCE is required.");
    expect(url.searchParams.get("state")).toBe("state-1");
  });

  it("omits state on an error redirect when the client did not send one", () => {
    const url = new URL(buildErrorRedirectUrl(REDIRECT_URI, "invalid_scope", "Unavailable.", null));
    expect(url.searchParams.get("error")).toBe("invalid_scope");
    expect(url.searchParams.has("state")).toBe(false);
  });
});

describe("isAcceptableRedirectUri", () => {
  it.each([
    "https://claude.ai/api/mcp/auth_callback",
    "http://localhost:6274/oauth/callback",
    "http://127.0.0.1:8080/cb",
    "http://[::1]:8080/cb",
  ])("accepts %s", (value) => {
    expect(isAcceptableRedirectUri(value)).toBe(true);
  });

  it.each([
    ["plaintext http on a public host", "http://evil.example/cb"],
    ["a fragment", "https://claude.ai/cb#frag"],
    ["a non-http scheme", "javascript:alert(1)"],
    ["FTP on loopback", "ftp://localhost/cb"],
    ["a data URL", "data:text/html,hi"],
    ["nonsense", "not-a-url"],
  ])("rejects %s", (_label, value) => {
    expect(isAcceptableRedirectUri(value)).toBe(false);
  });
});
