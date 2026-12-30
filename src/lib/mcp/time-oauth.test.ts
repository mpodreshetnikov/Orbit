import type { SupabaseClient } from "@supabase/supabase-js";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { POST as submitConsent } from "@/app/api/oauth/authorize/decision/route";
import { createConsentToken, sha256Hex, type ConsentTokenPayload } from "./crypto";
import { issueTimeMcpGrant } from "./time-oauth";

const mocks = vi.hoisted(() => ({
  createAuthorizationCode: vi.fn(),
  getClient: vi.fn(),
  getUser: vi.fn(),
  listTeams: vi.fn(),
  createServerClient: vi.fn(),
}));
vi.mock("@/lib/mcp/oauth-store", () => ({
  createAuthorizationCode: mocks.createAuthorizationCode,
  getClient: mocks.getClient,
}));
vi.mock("@/lib/supabase-server", () => ({
  createServerSupabaseClient: mocks.createServerClient,
}));

const signingSecret = "unit-test-oauth-signing-secret";
const teamA = "11111111-1111-4111-8111-111111111111";
const teamB = "22222222-2222-4222-8222-222222222222";
const user = { id: "signed-in-user", email: "member@example.test" };
const consent: ConsentTokenPayload = {
  clientId: "time-test-client",
  redirectUri: "https://connector.example.test/oauth/callback",
  scope: "time:read time:draft",
  state: "consent-state",
  codeChallenge: "test-code-challenge",
  resource: "https://orbit.example.test/api/mcp",
  timeConsent: { userId: user.id, teams: teamA },
};

function consentForm(payload = consent, selected = teamA) {
  const form = new URLSearchParams({
    client_id: payload.clientId,
    redirect_uri: payload.redirectUri,
    scope: payload.scope,
    state: payload.state ?? "",
    code_challenge: payload.codeChallenge,
    resource: payload.resource ?? "",
    decision: "approve",
    consent_token: createConsentToken(payload, signingSecret),
  });
  if (payload.timeConsent) {
    form.set("time_team_options", payload.timeConsent.teams);
    form.set("time_team_id", selected);
  }
  return form;
}

function post(form: URLSearchParams) {
  return submitConsent(
    new Request("https://orbit.example.test/api/oauth/authorize/decision", {
      method: "POST",
      body: form,
    }),
  );
}

function availableTeams(...teams: string[]) {
  mocks.listTeams.mockResolvedValue({
    data: teams.map((teamId) => ({
      team_id: teamId,
      team_name: teamId === teamA ? "Family" : "Private team",
      workspace_name: "Orbit",
    })),
    error: null,
  });
}

describe("Time OAuth consent decision", () => {
  beforeEach(() => {
    vi.resetAllMocks();
    vi.stubEnv("MCP_SERVER_ENABLED", "1");
    vi.stubEnv("MCP_TIME_ENABLED", "1");
    vi.stubEnv("MCP_OAUTH_SIGNING_SECRET", signingSecret);
    mocks.getClient.mockResolvedValue({
      client_id: consent.clientId,
      redirect_uris: [consent.redirectUri],
    });
    mocks.createAuthorizationCode.mockResolvedValue("unit-test-authorization-code");
    mocks.getUser.mockResolvedValue({ data: { user } });
    mocks.createServerClient.mockResolvedValue({
      auth: { getUser: mocks.getUser },
      rpc: mocks.listTeams,
    });
    availableTeams(teamA);
  });

  afterEach(() => vi.unstubAllEnvs());

  it("binds the code to the team chosen from the signed options and the live membership", async () => {
    availableTeams(teamA, teamB);
    const form = consentForm(
      { ...consent, timeConsent: { userId: user.id, teams: `${teamA},${teamB}` } },
      teamB,
    );

    const result = await post(form);

    expect(result.status).toBe(303);
    expect(new URL(result.headers.get("location")!).searchParams.get("code")).toBe(
      "unit-test-authorization-code",
    );
    expect(mocks.listTeams).toHaveBeenCalledWith("time_mcp_consent_teams");
    expect(mocks.createAuthorizationCode).toHaveBeenCalledWith({
      clientId: consent.clientId,
      authUserId: user.id,
      userEmail: user.email,
      redirectUri: consent.redirectUri,
      scope: consent.scope,
      codeChallenge: consent.codeChallenge,
      resource: consent.resource,
      timeConsentTeamId: teamB,
    });
  });

  it("rejects a chosen team outside the signed options even if the user can access it", async () => {
    availableTeams(teamA, teamB);

    const result = await post(consentForm(consent, teamB));

    expect(result.status).toBe(400);
    expect(mocks.listTeams).not.toHaveBeenCalled();
    expect(mocks.createAuthorizationCode).not.toHaveBeenCalled();
  });

  it("rejects submitted team options that differ from the signed options", async () => {
    availableTeams(teamA, teamB);
    const form = consentForm(consent, teamB);
    form.set("time_team_options", `${teamA},${teamB}`);

    const result = await post(form);

    await expect(result.text()).resolves.toMatch(/expired or was modified/);
    expect(result.status).toBe(400);
    expect(mocks.listTeams).not.toHaveBeenCalled();
    expect(mocks.createAuthorizationCode).not.toHaveBeenCalled();
  });

  it("rejects a signed choice when team access has since been lost", async () => {
    availableTeams(teamB);

    const result = await post(consentForm());

    await expect(result.text()).resolves.toMatch(/team you can still access/);
    expect(result.status).toBe(400);
    expect(mocks.listTeams).toHaveBeenCalledWith("time_mcp_consent_teams");
    expect(mocks.createAuthorizationCode).not.toHaveBeenCalled();
  });

  it("rejects replaying the signed choice under a different browser identity", async () => {
    mocks.getUser.mockResolvedValue({ data: { user: { ...user, id: "other-user" } } });

    const result = await post(consentForm());

    expect(result.status).toBe(400);
    expect(mocks.createAuthorizationCode).not.toHaveBeenCalled();
  });

  it.each(["time:read health:read", "time:read time:draft money:write", "time:draft"])(
    "refuses signed scopes %s at the decision endpoint",
    async (scope) => {
      const result = await post(consentForm({ ...consent, scope }));

      await expect(result.text()).resolves.toMatch(/Time consent is unavailable/);
      expect(result.status).toBe(400);
      expect(mocks.createAuthorizationCode).not.toHaveBeenCalled();
    },
  );

  it("refuses a previously signed Time choice after the integration is disabled", async () => {
    vi.stubEnv("MCP_TIME_ENABLED", "");

    const result = await post(consentForm());

    expect(result.status).toBe(400);
    expect(mocks.createAuthorizationCode).not.toHaveBeenCalled();
  });

  it.each(["health:read health:write", "money:read money:write", "health:read money:read"])(
    "issues an ordinary code for %s without Time consent",
    async (scope) => {
      vi.stubEnv("MCP_TIME_ENABLED", "");

      const result = await post(consentForm({ ...consent, scope, timeConsent: undefined }));

      expect(result.status).toBe(303);
      expect(mocks.listTeams).not.toHaveBeenCalled();
      expect(mocks.createAuthorizationCode).toHaveBeenCalledWith({
        clientId: consent.clientId,
        authUserId: user.id,
        userEmail: user.email,
        redirectUri: consent.redirectUri,
        scope,
        codeChallenge: consent.codeChallenge,
        resource: consent.resource,
      });
    },
  );
});

describe("Time OAuth grant issuance", () => {
  const grant = { grant_id: "issued-grant", scope: "time:read time:draft" };
  const source = { codeId: "consumed-code" };

  function adminClient(data: unknown, error: { code: string } | null = null) {
    const rpc = vi.fn().mockResolvedValue({ data, error });
    return { rpc, client: { rpc } as unknown as SupabaseClient };
  }

  it.each([
    [source, { p_code_id: "consumed-code" }],
    [{ previousId: "previous-grant" }, { p_rotated_from: "previous-grant" }],
  ])(
    "returns an issued grant after the RPC persists the token hashes",
    async (input, rpcSource) => {
      const { client, rpc } = adminClient([grant]);

      const result = await issueTimeMcpGrant(input, client);

      expect(result).toMatchObject({
        kind: "issued",
        tokens: {
          grantId: "issued-grant",
          scope: "time:read time:draft",
          expiresInSeconds: 2_592_000,
        },
      });
      if (result.kind !== "issued") throw new Error("expected an issued Time grant");
      expect(rpc).toHaveBeenCalledExactlyOnceWith("time_mcp_issue_grant", {
        ...rpcSource,
        p_access_hash: sha256Hex(result.tokens.accessToken),
        p_refresh_hash: sha256Hex(result.tokens.refreshToken),
      });
    },
  );

  it.each([
    ["no row", []],
    ["a missing scope", [{ grant_id: grant.grant_id }]],
    ["a non-string scope", [{ ...grant, scope: 4 }]],
    ["a scope without Time read", [{ ...grant, scope: "time:draft" }]],
    ["a mixed scope", [{ ...grant, scope: "time:read health:read" }]],
    ["a non-string grant ID", [{ ...grant, grant_id: 4 }]],
  ])("returns unavailable when the RPC supplies %s", async (_label, data) => {
    const { client } = adminClient(data);

    await expect(issueTimeMcpGrant(source, client)).resolves.toEqual({ kind: "unavailable" });
  });

  it("does not issue tokens when the RPC returns an error alongside a row", async () => {
    const { client } = adminClient([grant], { code: "XX000" });

    await expect(issueTimeMcpGrant(source, client)).resolves.toEqual({ kind: "unavailable" });
  });

  it("reports reuse separately from an unavailable grant", async () => {
    const { client } = adminClient(null, { code: "PT409" });

    await expect(issueTimeMcpGrant(source, client)).resolves.toEqual({ kind: "replayed" });
  });
});
