import { afterEach, describe, expect, it, vi } from "vitest";
import {
  getIssuer,
  getResourceIdentifier,
  getSupabaseUrl,
  hasTimeMcpScope,
  isTimeMcpScopeSet,
} from "./config";

afterEach(() => {
  vi.unstubAllEnvs();
});

describe("Time consent scopes", () => {
  it.each<[string | null | undefined, boolean, boolean]>([
    ["time:read", true, true],
    [" time:read\t\n time:draft ", true, true],
    ["health:read\t time:read", true, false],
    ["time:read time:future", true, false],
    ["time:draft", true, false],
    ["other-time:read health:read", false, false],
    [" \t\n ", false, false],
    [null, false, false],
    [undefined, false, false],
  ])("classifies and validates %j", (scopes, containsTime, validTimeGrant) => {
    expect(hasTimeMcpScope(scopes)).toBe(containsTime);
    expect(isTimeMcpScopeSet(scopes)).toBe(validTimeGrant);
  });
});

describe("MCP deployment configuration", () => {
  it("reports a missing Supabase URL during configuration", () => {
    vi.stubEnv("NEXT_PUBLIC_SUPABASE_URL", undefined);

    expect(() => getSupabaseUrl()).toThrow(
      "Missing required environment variable: NEXT_PUBLIC_SUPABASE_URL",
    );
  });

  it("returns the configured Supabase URL", () => {
    vi.stubEnv("NEXT_PUBLIC_SUPABASE_URL", "https://database.example.test");

    expect(getSupabaseUrl()).toBe("https://database.example.test");
  });

  it("uses one normalized override for the issuer and resource identifier", () => {
    vi.stubEnv("MCP_PUBLIC_ORIGIN", "  https://connector.example.test///  ");
    const request = new Request("https://proxy.example.test/api/mcp");

    expect(getIssuer(request)).toBe("https://connector.example.test");
    expect(getResourceIdentifier(request)).toBe("https://connector.example.test/api/mcp");
  });

  it.each([undefined, " \t "])(
    "falls back to the app origin for an MCP override of %j",
    (origin) => {
      vi.stubEnv("MCP_PUBLIC_ORIGIN", origin);
      vi.stubEnv("APP_PUBLIC_ORIGIN", "https://app.example.test");
      const request = new Request("https://proxy.example.test/api/mcp");

      expect(getResourceIdentifier(request)).toBe("https://app.example.test/api/mcp");
    },
  );
});

it("expires access after 30 days, refresh after 180 days and unused client registrations after one day", async () => {
  vi.resetModules();
  const { ACCESS_TOKEN_TTL_SECONDS, REFRESH_TOKEN_TTL_SECONDS, UNUSED_CLIENT_TTL_MS } =
    await import("./config");
  const issued = Date.parse("2026-01-01T00:00:00Z");
  expect(new Date(issued + ACCESS_TOKEN_TTL_SECONDS * 1000).toISOString()).toBe(
    "2026-01-31T00:00:00.000Z",
  );
  expect(new Date(issued + REFRESH_TOKEN_TTL_SECONDS * 1000).toISOString()).toBe(
    "2026-06-30T00:00:00.000Z",
  );
  expect(new Date(issued + UNUSED_CLIENT_TTL_MS).toISOString()).toBe("2026-01-02T00:00:00.000Z");
});
