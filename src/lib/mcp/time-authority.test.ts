import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { createUserScopedSupabaseClient, invokeEdgeFunctionAsUser } from "./supabase-user-client";
import { createTimeMcpAgentClient } from "./time-authority";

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
});
