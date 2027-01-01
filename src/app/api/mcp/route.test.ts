import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

const store = vi.hoisted(() => ({
  findGrantByAccessToken: vi.fn(),
  isGrantUserAllowed: vi.fn(),
  touchGrant: vi.fn(),
  getOAuthAdminClient: vi.fn(),
  resolveTimeGrant: vi.fn(),
}));

vi.mock("@/lib/mcp/oauth-store", () => store);

const VALID_GRANT = {
  id: "grant-1",
  client_id: "mcp_abc",
  auth_user_id: "11111111-1111-1111-1111-111111111111",
  user_email: "u@example.com",
  scope: "health:read health:write",
  access_token_expires_at: new Date(Date.now() + 86_400_000).toISOString(),
  revoked_at: null,
};

async function callMcp(
  body: unknown,
  { token, headers = {} }: { token?: string; headers?: Record<string, string> } = {},
) {
  const { POST } = await import("./route");
  const response = await POST(
    new Request("https://app.test/api/mcp", {
      method: "POST",
      headers: {
        "content-type": "application/json",
        accept: "application/json, text/event-stream",
        ...(token ? { authorization: `Bearer ${token}` } : {}),
        ...headers,
      },
      body: JSON.stringify(body),
    }),
  );
  return response;
}

/** The handler may answer as JSON or as a single SSE frame; normalize both. */
async function readJsonRpc(response: Response): Promise<Record<string, unknown>> {
  const text = await response.text();
  if (text.startsWith("event:") || text.includes("\ndata:") || text.startsWith("data:")) {
    const line = text.split("\n").find((l) => l.startsWith("data:"));
    return JSON.parse(line!.slice("data:".length).trim());
  }
  return JSON.parse(text);
}

const INITIALIZE = {
  jsonrpc: "2.0",
  id: 1,
  method: "initialize",
  params: {
    protocolVersion: "2025-06-18",
    capabilities: {},
    clientInfo: { name: "test-client", version: "1.0.0" },
  },
};

describe("POST /api/mcp", () => {
  beforeEach(() => {
    vi.resetModules();
    vi.stubEnv("MCP_SERVER_ENABLED", "1");
    vi.stubEnv("NEXT_PUBLIC_SUPABASE_URL", "https://project.supabase.co");
    vi.stubEnv("NEXT_PUBLIC_SUPABASE_ANON_KEY", "anon-key");
    vi.stubEnv("SUPABASE_JWT_SECRET", "jwt-secret");
    vi.stubEnv("SUPABASE_SERVICE_ROLE_KEY", "service-role-key");

    store.findGrantByAccessToken.mockReset();
    store.isGrantUserAllowed.mockReset();
    store.touchGrant.mockReset();
    store.resolveTimeGrant.mockReset();
    store.getOAuthAdminClient.mockReset();
    store.findGrantByAccessToken.mockResolvedValue(VALID_GRANT);
    store.isGrantUserAllowed.mockResolvedValue(true);
    store.touchGrant.mockResolvedValue(undefined);
    store.getOAuthAdminClient.mockReturnValue({ rpc: store.resolveTimeGrant });
  });

  afterEach(() => {
    vi.unstubAllEnvs();
    vi.unstubAllGlobals();
  });

  describe("Time capability isolation", () => {
    const protocol = { token: "fixture-access", headers: { "mcp-protocol-version": "2025-06-18" } };
    const list = { jsonrpc: "2.0", id: 2, method: "tools/list", params: {} };

    beforeEach(() => {
      vi.stubEnv("MCP_TIME_ENABLED", "1");
    });

    function timeGrant(scope: string, liveScopes: string[] = scope.split(" ")) {
      store.findGrantByAccessToken.mockResolvedValue({ ...VALID_GRANT, scope });
      store.resolveTimeGrant.mockResolvedValue({
        data: [
          {
            workspace_id: "fixture-workspace",
            team_id: "fixture-team",
            agent_member_id: "fixture-agent",
            sponsor_member_id: "fixture-sponsor",
            scopes: liveScopes,
          },
        ],
        error: null,
      });
    }

    async function toolNames() {
      const response = await callMcp(list, protocol);
      expect(response.status).toBe(200);
      const body = (await readJsonRpc(response)) as { result: { tools: { name: string }[] } };
      return body.result.tools.map((tool) => tool.name);
    }

    it("keeps the existing tool registry for the Health connection", async () => {
      const names = await toolNames();
      expect(names).toContain("list_persons");
      expect(names.some((name) => name.startsWith("time_"))).toBe(false);
      expect(store.resolveTimeGrant).not.toHaveBeenCalled();
    }, 15_000);

    it("identifies the dedicated Time server and its review policy during initialization", async () => {
      timeGrant("time:read");
      const response = await callMcp(INITIALIZE, protocol);

      expect(response.status).toBe(200);
      expect(await readJsonRpc(response)).toMatchObject({
        result: {
          serverInfo: { name: "orbit-time", version: "1.0.0" },
          instructions: expect.stringContaining("after human review and confirmation"),
        },
      });
    });

    it.each(["time:read", "time:read time:draft"])(
      "exposes only Time tools within %s",
      async (scope) => {
        timeGrant(scope);
        const names = await toolNames();
        expect(names).toContain("time_list_tasks");
        expect(names.every((name) => name.startsWith("time_"))).toBe(true);
        const writes = names.filter((name) =>
          /propose|withdraw|confirm|create|update|delete/.test(name),
        );
        expect(writes).toEqual(
          scope.includes("time:draft") ? ["time_propose", "time_withdraw_draft"] : [],
        );
        expect(store.resolveTimeGrant).toHaveBeenCalledWith("time_mcp_resolve_grant", {
          p_grant_id: VALID_GRANT.id,
          p_auth_user_id: VALID_GRANT.auth_user_id,
          p_client_id: VALID_GRANT.client_id,
        });
      },
    );

    it("limits the tool registry to the live Time grant scopes", async () => {
      timeGrant("time:read time:draft", ["time:read"]);
      const names = await toolNames();
      expect(names).toContain("time_list_tasks");
      expect(names.filter((name) => /propose|withdraw|confirm/.test(name))).toEqual([]);
    });

    it.each(["time:write", "time:draft", "time:read health:read", "time:read money:read"])(
      "rejects %s before establishing a database session",
      async (scope) => {
        const authority = await import("@/lib/mcp/time-authority");
        const resolveAuthority = vi.spyOn(authority, "resolveTimeMcpAuthority");
        timeGrant(scope);
        try {
          expect((await callMcp(list, protocol)).status).toBe(403);
          expect(resolveAuthority).not.toHaveBeenCalled();
        } finally {
          resolveAuthority.mockRestore();
        }
      },
    );

    it("requires the Time switch and a live scoped grant", async () => {
      const authority = await import("@/lib/mcp/time-authority");
      const resolveAuthority = vi.spyOn(authority, "resolveTimeMcpAuthority");
      timeGrant("time:read");
      vi.stubEnv("MCP_TIME_ENABLED", "");
      try {
        expect((await callMcp(list, protocol)).status).toBe(403);
        expect(resolveAuthority).not.toHaveBeenCalled();
      } finally {
        resolveAuthority.mockRestore();
      }
      vi.stubEnv("MCP_TIME_ENABLED", "1");
      store.resolveTimeGrant.mockResolvedValue({ data: [], error: null });
      expect((await callMcp(list, protocol)).status).toBe(403);
    });

    it("reports a temporary failure when the live Time grant cannot be verified", async () => {
      timeGrant("time:read");
      store.resolveTimeGrant.mockRejectedValue(new Error("Database unavailable"));

      const response = await callMcp(list, protocol);

      expect(response.status).toBe(503);
      await expect(response.text()).resolves.toBe("Time access verification is unavailable.");
    });

    it("rejects extra arguments on draft proposals", async () => {
      timeGrant("time:read time:draft");
      const response = await callMcp(
        {
          jsonrpc: "2.0",
          id: 3,
          method: "tools/call",
          params: {
            name: "time_propose",
            arguments: {
              title: "Test",
              ops: [{ op_key: "test", type: "task.create" }],
              confirm: true,
            },
          },
        },
        protocol,
      );
      const message = await readJsonRpc(response);
      expect(message.result).toMatchObject({ isError: true });
    });

    it("returns a browser review link after the scoped draft RPC", async () => {
      timeGrant("time:read time:draft");
      const draftId = "11111111-2222-4333-8444-555555555555";
      const request = vi.fn(async (_url: string, _init: RequestInit) =>
        Response.json({
          id: draftId,
          revision: 1,
          status: "pending",
          expires_at: "2027-01-01T00:00:00Z",
        }),
      );
      vi.stubGlobal("fetch", request);
      const response = await callMcp(
        {
          jsonrpc: "2.0",
          id: 4,
          method: "tools/call",
          params: {
            name: "time_propose",
            arguments: {
              title: "Test",
              ops: [{ op_key: "test", type: "task.create", args: { title: "Example" } }],
            },
          },
        },
        protocol,
      );
      const message = await readJsonRpc(response);
      expect(message.result).toMatchObject({
        structuredContent: {
          draft_id: draftId,
          revision: 1,
          status: "pending",
          review_url: `https://app.test/time?section=drafts&draft=${draftId}`,
        },
      });
      const dbRequests = request.mock.calls.filter(([url]) =>
        url.startsWith("https://project.supabase.co/"),
      );
      expect(dbRequests).toEqual([
        [
          "https://project.supabase.co/rest/v1/rpc/time_agent_create_draft",
          expect.objectContaining({ method: "POST" }),
        ],
      ]);
    });
  });

  describe("authentication challenge", () => {
    it("requires verified auth at the dispatcher boundary", async () => {
      vi.doMock("mcp-handler", async (importOriginal) => ({
        ...(await importOriginal<typeof import("mcp-handler")>()),
        withMcpAuth: (handler: (request: Request) => Promise<Response>) => handler,
      }));

      try {
        const response = await callMcp(INITIALIZE);

        expect(response.status).toBe(401);
        await expect(response.text()).resolves.toBe("Unauthorized");
      } finally {
        vi.doUnmock("mcp-handler");
      }
    });

    it("answers an unauthenticated call with 401 and points at the resource metadata", async () => {
      const response = await callMcp(INITIALIZE);

      expect(response.status).toBe(401);
      const challenge = response.headers.get("www-authenticate");
      // This header is the client's only clue about where to authenticate. If
      // it is missing, or if this ever became a 307 to /login, the connector
      // could never complete setup.
      expect(challenge).toBeTruthy();
      expect(challenge).toContain("Bearer");
      expect(challenge).toContain("/.well-known/oauth-protected-resource/api/mcp");
      const timing = response.headers.get("Server-Timing");
      expect(timing).toMatch(/auth;dur=\d/);
      expect(timing).toMatch(/mcp;dur=\d/);
      expect(timing).toMatch(/total;dur=\d/);
    });

    it.each([
      ["an unknown token", () => store.findGrantByAccessToken.mockResolvedValue(null)],
      [
        "a revoked grant",
        () =>
          store.findGrantByAccessToken.mockResolvedValue({
            ...VALID_GRANT,
            revoked_at: new Date().toISOString(),
          }),
      ],
      [
        "an expired grant",
        () =>
          store.findGrantByAccessToken.mockResolvedValue({
            ...VALID_GRANT,
            access_token_expires_at: new Date(Date.now() - 1000).toISOString(),
          }),
      ],
      [
        "a user removed from the allowlist",
        () => store.isGrantUserAllowed.mockResolvedValue(false),
      ],
    ])("rejects %s with 401", async (_label, arrange) => {
      arrange();
      const response = await callMcp(INITIALIZE, { token: "some-token" });
      expect(response.status).toBe(401);
    });
  });

  describe("with a valid token", () => {
    it("completes the MCP handshake", async () => {
      const response = await callMcp(INITIALIZE, { token: "access-1" });
      expect(response.status).toBe(200);

      const message = await readJsonRpc(response);
      expect(message).toMatchObject({
        jsonrpc: "2.0",
        id: 1,
        result: { serverInfo: { name: "orbit-health" } },
      });
      const timing = response.headers.get("Server-Timing") ?? "";
      expect(timing).toMatch(/auth;dur=\d/);
      expect(timing).toMatch(/total;dur=\d/);
    });

    it("answers probe_ping with Server-Timing under 300ms in-process", async () => {
      const response = await callMcp(
        {
          jsonrpc: "2.0",
          id: 9,
          method: "tools/call",
          params: { name: "probe_ping", arguments: {} },
        },
        { token: "access-1", headers: { "mcp-protocol-version": "2025-06-18" } },
      );
      expect(response.status).toBe(200);
      const timing = response.headers.get("Server-Timing") ?? "";
      const auth = Number(/auth;dur=([\d.]+)/.exec(timing)?.[1] ?? NaN);
      const mcp = Number(/mcp;dur=([\d.]+)/.exec(timing)?.[1] ?? NaN);
      const total = Number(/total;dur=([\d.]+)/.exec(timing)?.[1] ?? NaN);
      expect(auth).toBeGreaterThanOrEqual(0);
      expect(mcp).toBeGreaterThan(0);
      expect(total).toBeGreaterThan(auth);
      expect(total).toBeLessThan(300);
      // mcp bucket is total−auth; must not collapse to 0 or exceed total.
      expect(mcp).toBeLessThanOrEqual(total + 0.1);
      expect(Math.abs(mcp - (total - auth))).toBeLessThan(0.15);
      const message = await readJsonRpc(response);
      expect(message).toMatchObject({
        result: { structuredContent: { pong: true } },
      });
    });

    it("lists the Health tools", async () => {
      const response = await callMcp(
        { jsonrpc: "2.0", id: 2, method: "tools/list", params: {} },
        { token: "access-1", headers: { "mcp-protocol-version": "2025-06-18" } },
      );

      expect(response.status).toBe(200);
      const message = (await readJsonRpc(response)) as {
        result?: { tools?: Array<{ name: string; description?: string; annotations?: unknown }> };
      };

      const tools = message.result?.tools ?? [];
      expect(tools.length).toBeGreaterThan(0);

      const names = tools.map((tool) => tool.name);
      expect(names).toContain("list_persons");
      // Duplicate names would silently shadow each other.
      expect(new Set(names).size).toBe(names.length);
      // A tool without a description is close to unusable for the model.
      for (const tool of tools) {
        expect(tool.description, `${tool.name} needs a description`).toBeTruthy();
      }
    });

    it("stamps activity without blocking the request", async () => {
      const response = await callMcp(INITIALIZE, { token: "access-1" });
      expect(response.status).toBe(200);
      expect(store.touchGrant).toHaveBeenCalledWith("grant-1");
    });
  });

  it("404s entirely when the MCP server is disabled", async () => {
    vi.stubEnv("MCP_SERVER_ENABLED", "");
    const response = await callMcp(INITIALIZE, { token: "access-1" });
    expect(response.status).toBe(404);
  });
});
