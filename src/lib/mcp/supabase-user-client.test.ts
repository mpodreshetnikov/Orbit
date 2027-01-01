import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { createUserScopedSupabaseClient } from "./supabase-user-client";
import type { McpAuthExtra } from "./verify-token";

const mocks = vi.hoisted(() => ({ createClient: vi.fn(), mint: vi.fn() }));

vi.mock("@supabase/supabase-js", () => ({ createClient: mocks.createClient }));
vi.mock("./crypto", () => ({ mintSupabaseUserJwt: mocks.mint }));

const auth: McpAuthExtra = {
  grantId: "grant",
  authUserId: "human-member",
  userEmail: "member@example.test",
};

beforeEach(() => {
  vi.clearAllMocks();
  vi.stubEnv("NEXT_PUBLIC_SUPABASE_URL", "https://database.example.test");
  vi.stubEnv("NEXT_PUBLIC_SUPABASE_ANON_KEY", "fixture-anon-key");
  vi.stubEnv("SUPABASE_JWT_SECRET", "fixture-not-a-secret");
});

afterEach(() => vi.unstubAllEnvs());

describe("user-scoped Supabase clients", () => {
  it("uses the granting human's session for an ordinary request", () => {
    const client = { from: vi.fn() };
    mocks.mint.mockReturnValue("fixture-user-token");
    mocks.createClient.mockReturnValue(client);

    expect(createUserScopedSupabaseClient(auth)).toBe(client);
    expect(mocks.mint).toHaveBeenCalledExactlyOnceWith({
      userId: "human-member",
      email: "member@example.test",
      supabaseUrl: "https://database.example.test",
      secret: "fixture-not-a-secret",
    });
    expect(mocks.createClient).toHaveBeenCalledExactlyOnceWith(
      "https://database.example.test",
      "fixture-anon-key",
      expect.objectContaining({
        global: { headers: { Authorization: "Bearer fixture-user-token" } },
        auth: { persistSession: false, autoRefreshToken: false },
      }),
    );
  });

  it("rejects Time agent authority before issuing a human session", () => {
    expect(() =>
      createUserScopedSupabaseClient({
        ...auth,
        timeAuthority: {
          workspaceId: "workspace",
          teamId: "team",
          actorId: "agent",
          sponsorId: "human-member",
          scopes: ["time:read"],
        },
      }),
    ).toThrow("Time agent authority cannot issue a human database session.");
    expect(mocks.mint).not.toHaveBeenCalled();
    expect(mocks.createClient).not.toHaveBeenCalled();
  });
});
