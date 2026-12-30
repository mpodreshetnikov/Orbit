import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

const store = vi.hoisted(() => ({
  registerClient: vi.fn(),
}));

vi.mock("@/lib/mcp/oauth-store", () => store);

async function post(body: unknown) {
  const { POST } = await import("./route");
  const response = await POST(
    new Request("https://app.test/api/oauth/register", {
      method: "POST",
      headers: { "content-type": "application/json" },
      body: typeof body === "string" ? body : JSON.stringify(body),
    }),
  );
  return { response, body: await response.json().catch(() => null) };
}

describe("POST /api/oauth/register", () => {
  beforeEach(() => {
    vi.resetModules();
    vi.stubEnv("MCP_SERVER_ENABLED", "1");
    store.registerClient.mockReset();
    store.registerClient.mockImplementation(async (input) => ({
      client_id: "mcp_generated",
      client_name: input.clientName,
      redirect_uris: input.redirectUris,
      grant_types: input.grantTypes,
      response_types: input.responseTypes,
      token_endpoint_auth_method: "none",
      scope: input.scope,
      created_at: "2026-08-09T00:00:00.678Z",
    }));
  });

  afterEach(() => {
    vi.unstubAllEnvs();
  });

  it("registers a client and returns its identifier", async () => {
    const { response, body } = await post({
      client_name: "Claude",
      redirect_uris: ["https://claude.ai/api/mcp/auth_callback"],
    });

    expect(response.status).toBe(201);
    expect(body.client_id).toBe("mcp_generated");
    expect(body.token_endpoint_auth_method).toBe("none");
    expect(body.scope).toBe("health:read health:write money:read money:write");
    expect(body.client_id_issued_at).toBe(1_786_233_600);
    expect(body.grant_types).toEqual(["authorization_code", "refresh_token"]);
    expect(body.response_types).toEqual(["code"]);
  });

  it("accepts a loopback redirect so local clients can connect", async () => {
    const { response } = await post({
      client_name: "MCP Inspector",
      redirect_uris: ["http://localhost:6274/oauth/callback"],
    });

    expect(response.status).toBe(201);
  });

  it("registers an explicitly enabled dedicated Time client", async () => {
    vi.stubEnv("MCP_TIME_ENABLED", "1");
    const { response, body } = await post({
      redirect_uris: ["https://example.test/never-call"],
      scope: "time:read time:draft",
    });
    expect(response.status).toBe(201);
    expect(body.scope).toBe("time:read time:draft");
  });

  it.each(["time:read health:read", "time:read money:read", "time:write", "time:draft"])(
    "rejects the dedicated Time registration scope %s",
    async (scope) => {
      vi.stubEnv("MCP_TIME_ENABLED", "1");
      const { response, body } = await post({
        redirect_uris: ["https://example.test/never-call"],
        scope,
      });
      expect(response.status).toBe(400);
      expect(body.error).toBe("invalid_scope");
      expect(store.registerClient).not.toHaveBeenCalled();
    },
  );

  it.each([
    ["plaintext http on a public host", ["http://evil.example/cb"]],
    ["a fragment", ["https://claude.ai/cb#x"]],
    ["a non-http scheme", ["javascript:alert(1)"]],
  ])("rejects %s", async (_label, redirectUris) => {
    const { response, body } = await post({ redirect_uris: redirectUris });

    expect(response.status).toBe(400);
    expect(body.error).toBe("invalid_redirect_uri");
    expect(store.registerClient).not.toHaveBeenCalled();
  });

  it("reports all invalid registration fields", async () => {
    const { response, body } = await post({ redirect_uris: [], client_name: 100 });

    expect(response.status).toBe(400);
    expect(body.error).toBe("invalid_client_metadata");
    expect(body.error_description).toContain("redirect_uris:");
    expect(body.error_description).toContain("client_name:");
    expect(store.registerClient).not.toHaveBeenCalled();
  });

  it("accepts explicit public-client metadata and normalizes its scope", async () => {
    const { response, body } = await post({
      redirect_uris: ["https://client.example.test/callback"],
      token_endpoint_auth_method: "none",
      scope: "  health:read  ",
      grant_types: ["authorization_code"],
      response_types: ["code"],
    });

    expect(response.status).toBe(201);
    expect(body).toMatchObject({
      client_name: null,
      scope: "health:read",
      grant_types: ["authorization_code"],
      response_types: ["code"],
      token_endpoint_auth_method: "none",
    });
  });

  it("rejects more redirect URIs than the cap allows", async () => {
    const { response } = await post({
      redirect_uris: Array.from({ length: 6 }, (_, i) => `https://claude.ai/cb${i}`),
    });

    expect(response.status).toBe(400);
  });

  it("rejects confidential clients", async () => {
    const { response, body } = await post({
      redirect_uris: ["https://claude.ai/cb"],
      token_endpoint_auth_method: "client_secret_basic",
    });

    expect(response.status).toBe(400);
    expect(body.error).toBe("invalid_client_metadata");
  });

  it("rejects a non-JSON body", async () => {
    const { response, body } = await post("not json");

    expect(response.status).toBe(400);
    expect(body.error).toBe("invalid_client_metadata");
    expect(body.error_description).toBe("Request body must be JSON.");
    expect(store.registerClient).not.toHaveBeenCalled();
  });

  it("surfaces the registration cap as a client error", async () => {
    store.registerClient.mockRejectedValue(new Error("Refusing to register another OAuth client"));

    const { response, body } = await post({ redirect_uris: ["https://claude.ai/cb"] });

    expect(response.status).toBe(400);
    expect(body.error_description).toContain("Refusing to register");
  });

  it("is fetchable cross-origin", async () => {
    const { response } = await post({ redirect_uris: ["https://claude.ai/cb"] });
    expect(response.headers.get("access-control-allow-origin")).toBe("*");

    const { OPTIONS } = await import("./route");
    expect((await OPTIONS()).status).toBe(204);
  });

  it("404s when the MCP server is disabled", async () => {
    vi.stubEnv("MCP_SERVER_ENABLED", "");
    const { response } = await post({ redirect_uris: ["https://claude.ai/cb"] });
    expect(response.status).toBe(404);
  });
});
