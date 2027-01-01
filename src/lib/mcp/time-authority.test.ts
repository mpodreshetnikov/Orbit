import type { SupabaseClient } from "@supabase/supabase-js";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { createUserScopedSupabaseClient, invokeEdgeFunctionAsUser } from "./supabase-user-client";
import {
  asTimeMcpAuthority,
  createTimeMcpAgentClient,
  resolveTimeMcpAuthority,
} from "./time-authority";

const { createClient } = vi.hoisted(() => ({ createClient: vi.fn() }));
vi.mock("@supabase/supabase-js", () => ({ createClient }));

const auth = {
  authUserId: "11111111-1111-4111-8111-111111111111",
  userEmail: "fixture@example.test",
  grantId: "22222222-2222-4222-8222-222222222222",
};
const timeAuthority = {
  workspaceId: "33333333-3333-4333-8333-333333333333",
  teamId: "44444444-4444-4444-8444-444444444444",
  actorId: "55555555-5555-4555-8555-555555555555",
  sponsorId: "66666666-6666-4666-8666-666666666666",
  scopes: ["time:read"],
};

describe("Time MCP database authority", () => {
  beforeEach(() => {
    createClient.mockReset();
    vi.stubEnv("MCP_SERVER_ENABLED", "1");
    vi.stubEnv("MCP_TIME_ENABLED", "1");
    vi.stubEnv("SUPABASE_JWT_SECRET", "synthetic-time-test-signing-key");
    vi.stubEnv("NEXT_PUBLIC_SUPABASE_URL", "https://example.test");
    vi.stubEnv("NEXT_PUBLIC_SUPABASE_ANON_KEY", "synthetic-anon-key");
  });

  afterEach(() => vi.unstubAllEnvs());

  it("uses the anon client with explicit actor, grant, and limited scope claims", () => {
    createTimeMcpAgentClient({ ...auth, timeAuthority });
    const [url, key, options] = createClient.mock.calls[0];
    expect(url).toBe("https://example.test");
    expect(key).toBe("synthetic-anon-key");
    expect(options.auth).toEqual({ persistSession: false, autoRefreshToken: false });
    const encodedClaims = options.global.headers.Authorization.split(".")[1];
    const claims = JSON.parse(Buffer.from(encodedClaims, "base64url").toString("utf8"));
    expect(claims).toMatchObject({
      role: "authenticated",
      sub: auth.authUserId,
      time_actor: timeAuthority.actorId,
      time_grant: auth.grantId,
      time_scopes: ["time:read"],
    });
  });

  it("refuses an unavailable Time scope without falling back to the human client", () => {
    expect(() => createTimeMcpAgentClient(auth)).toThrow("Time access is unavailable.");
    expect(() =>
      createTimeMcpAgentClient({
        ...auth,
        timeAuthority: { ...timeAuthority, scopes: ["time:read", "health:write"] },
      }),
    ).toThrow("Time access is unavailable.");
    vi.stubEnv("MCP_TIME_ENABLED", "");
    expect(() => createTimeMcpAgentClient({ ...auth, timeAuthority })).toThrow(
      "Time access is unavailable.",
    );
    expect(createClient).not.toHaveBeenCalled();
  });

  it("refuses to create a human database or Edge session from Time agent authority", async () => {
    const timeAuth = { ...auth, timeAuthority };
    expect(() => createUserScopedSupabaseClient(timeAuth)).toThrow(
      "cannot issue a human database session",
    );
    await expect(invokeEdgeFunctionAsUser(timeAuth, "ignored", {})).rejects.toThrow(
      "cannot issue a human database session",
    );
    expect(createClient).not.toHaveBeenCalled();
  });

  it.each([
    null,
    "not-an-authority",
    { ...timeAuthority, workspaceId: null },
    { ...timeAuthority, actorId: 5 },
    { ...timeAuthority, teamId: null },
    { ...timeAuthority, sponsorId: 5 },
    { ...timeAuthority, scopes: "time:read" },
    { ...timeAuthority, scopes: ["time:draft"] },
    { ...timeAuthority, scopes: ["time:read", "health:write"] },
  ])("rejects malformed or out-of-scope authority %j", (value) => {
    expect(asTimeMcpAuthority(value)).toBe(undefined);
  });

  it("resolves only the intersection of OAuth and live Time scopes", async () => {
    const rpc = vi.fn().mockResolvedValue({
      data: [
        {
          workspace_id: timeAuthority.workspaceId,
          team_id: timeAuthority.teamId,
          agent_member_id: timeAuthority.actorId,
          sponsor_member_id: timeAuthority.sponsorId,
          scopes: ["time:read"],
        },
      ],
      error: null,
    });
    const client = { rpc } as unknown as SupabaseClient;

    await expect(
      resolveTimeMcpAuthority(
        {
          token: "fixture-token",
          clientId: "registered-client",
          scopes: ["time:read", "time:draft"],
          extra: auth,
        },
        client,
      ),
    ).resolves.toEqual(timeAuthority);
    expect(rpc).toHaveBeenCalledExactlyOnceWith("time_mcp_resolve_grant", {
      p_grant_id: auth.grantId,
      p_auth_user_id: auth.authUserId,
      p_client_id: "registered-client",
    });
  });

  it("does not resolve a Time grant when the scope or integration is unavailable", async () => {
    const rpc = vi.fn();
    const client = { rpc } as unknown as SupabaseClient;
    const verified = { token: "fixture-token", clientId: "registered-client", extra: auth };

    await expect(
      resolveTimeMcpAuthority({ ...verified, scopes: ["time:draft"] }, client),
    ).resolves.toBeNull();
    vi.stubEnv("MCP_TIME_ENABLED", "");
    await expect(
      resolveTimeMcpAuthority({ ...verified, scopes: ["time:read"] }, client),
    ).resolves.toBeNull();
    expect(rpc).not.toHaveBeenCalled();
  });

  it("reports a live grant lookup failure rather than treating it as an absent grant", async () => {
    const rpc = vi.fn().mockResolvedValue({ error: { code: "XX000" }, data: null });
    const client = { rpc } as unknown as SupabaseClient;
    const verified = {
      token: "fixture-token",
      clientId: "registered-client",
      scopes: ["time:read"],
      extra: auth,
    };

    await expect(resolveTimeMcpAuthority(verified, client)).rejects.toThrow(
      "Time access verification is unavailable.",
    );
  });
});

it("rejects a callable even if it carries the expected grant properties", () => {
  expect(asTimeMcpAuthority(Object.assign(() => undefined, timeAuthority))).toBeUndefined();
});
