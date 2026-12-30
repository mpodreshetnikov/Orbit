import { createHash } from "node:crypto";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { GET as status } from "../status/route";
import { POST } from "./route";

const { getUser, rpc } = vi.hoisted(() => ({ getUser: vi.fn(), rpc: vi.fn() }));
vi.mock("@/lib/supabase-server", () => ({
  createServerSupabaseClient: () => ({ auth: { getUser }, rpc }),
}));

const origin = "https://orbit.test";
const workspaceId = "8b1f2116-aed3-4ba8-a92c-306185225b24";
const accountId = "4c6cf68e-4ac4-417e-b287-c3b6eaaf83a2";

function start(input: unknown, from = origin, contentType = "application/json"): Request {
  return new Request("http://0.0.0.0:3000/api/time/calendar/connect", {
    method: "POST",
    headers: {
      Origin: from,
      "Content-Type": contentType,
      "X-Forwarded-Host": "malicious.test",
    },
    body: JSON.stringify(input),
  });
}

describe("calendar OAuth availability and consent start", () => {
  beforeEach(() => {
    vi.stubEnv("TIME_CALENDAR_ENABLED", "1");
    vi.stubEnv("APP_PUBLIC_ORIGIN", origin);
    vi.stubEnv("GOOGLE_CALENDAR_CLIENT_ID", "dedicated-calendar-client");
    vi.stubEnv("GOOGLE_CALENDAR_CLIENT_SECRET", "dedicated-calendar-secret-fixture");
    vi.stubEnv("TIME_CALENDAR_TOKEN_KEYS", JSON.stringify({ 1: btoa("x".repeat(32)) }));
    vi.stubEnv("NEXT_PUBLIC_SUPABASE_URL", "https://supabase.test");
    vi.stubEnv("SUPABASE_SERVICE_ROLE_KEY", "calendar-role-fixture");
    getUser
      .mockReset()
      .mockResolvedValue({ data: { user: { id: "current-member" } }, error: null });
    rpc.mockReset().mockResolvedValue({ data: "pending-consent", error: null });
  });

  afterEach(() => vi.unstubAllEnvs());

  it("reports configuration availability without disclosing configuration values", async () => {
    const ready = status();
    expect(ready.headers.get("Cache-Control")).toBe("no-store");
    await expect(ready.json()).resolves.toEqual({ enabled: true });
    vi.stubEnv("APP_PUBLIC_ORIGIN", "https://orbit.test/another-path");
    await expect(status().json()).resolves.toEqual({ enabled: false });
  });

  it("rejects a foreign Origin before reading the session", async () => {
    const response = await POST(
      start({ workspaceId, accessMode: "read_only" }, "https://evil.test"),
    );
    expect(response.status).toBe(403);
    expect(response.headers.get("Cache-Control")).toBe("no-store");
    await expect(response.json()).resolves.toEqual({ error: "calendar_connect_denied" });
    expect(getUser).not.toHaveBeenCalled();
  });

  it("requires a signed-in Orbit user", async () => {
    getUser.mockResolvedValueOnce({ data: { user: null }, error: null });
    const response = await POST(start({ workspaceId, accessMode: "read_only" }));
    expect(response.status).toBe(401);
    expect(response.headers.get("Cache-Control")).toBe("no-store");
    await expect(response.json()).resolves.toEqual({ error: "calendar_sign_in_required" });
    expect(rpc).not.toHaveBeenCalled();
  });

  it.each(["read_only", "read_write"] as const)(
    "requests minimal %s OAuth consent",
    async (accessMode) => {
      const response = await POST(start({ workspaceId, accountId, accessMode }));
      expect(response.status).toBe(200);
      expect(response.headers.get("Cache-Control")).toBe("no-store");
      const { url } = (await response.json()) as { url: string };
      const consent = new URL(url);
      expect(consent.origin + consent.pathname).toBe(
        "https://accounts.google.com/o/oauth2/v2/auth",
      );
      expect(consent.searchParams.get("redirect_uri")).toBe(`${origin}/api/time/calendar/callback`);
      expect(consent.searchParams.get("access_type")).toBe("offline");
      expect(consent.searchParams.get("scope")?.split(" ")).toEqual([
        "openid",
        "email",
        `https://www.googleapis.com/auth/calendar.events${accessMode === "read_only" ? ".readonly" : ""}`,
        "https://www.googleapis.com/auth/calendar.calendarlist.readonly",
      ]);
      const visibleState = consent.searchParams.get("state")!;
      expect(rpc).toHaveBeenCalledWith("time_calendar_connect_start", {
        p_workspace_id: workspaceId,
        p_account_id: accountId,
        p_access_mode: accessMode,
        p_state_hash: createHash("sha256").update(visibleState).digest("hex"),
        p_pkce_verifier: expect.stringMatching(/^[\w-]{43}$/),
      });
      const verifier: string = rpc.mock.calls[0][1].p_pkce_verifier;
      expect(consent.searchParams.get("code_challenge")).toBe(
        createHash("sha256").update(verifier).digest("base64url"),
      );
      expect(consent.searchParams.get("code_challenge_method")).toBe("S256");
      expect(url).not.toContain(verifier);
      expect(url).not.toContain("dedicated-calendar-secret-fixture");
    },
  );

  it("does not grant Google consent when the database denies a mode downgrade", async () => {
    rpc.mockResolvedValueOnce({
      error: { code: "22023", message: "private account details" },
      data: null,
    });
    const response = await POST(start({ workspaceId, accountId, accessMode: "read_only" }));
    expect(response.status).toBe(403);
    await expect(response.json()).resolves.toEqual({ error: "calendar_connect_denied" });
  });

  it("fails closed when calendar OAuth is not configured", async () => {
    vi.stubEnv("TIME_CALENDAR_ENABLED", "false");
    const response = await POST(start({ workspaceId, accessMode: "read_only" }));
    expect(response.status).toBe(503);
    await expect(response.json()).resolves.toEqual({ error: "calendar_unavailable" });
    expect(getUser).not.toHaveBeenCalled();
    expect(rpc).not.toHaveBeenCalled();
  });

  it("rejects an incorrect media type and malformed JSON before reading the session", async () => {
    const wrongType = await POST(
      new Request("https://orbit.test/api/time/calendar/connect", {
        method: "POST",
        headers: { Origin: origin, "Content-Type": "text/plain" },
        body: JSON.stringify({ workspaceId, accessMode: "read_only" }),
      }),
    );
    expect(wrongType.status).toBe(400);
    expect(wrongType.headers.get("Cache-Control")).toBe("no-store");
    await expect(wrongType.json()).resolves.toEqual({ error: "invalid_calendar_request" });
    const malformed = await POST(
      new Request("https://orbit.test/api/time/calendar/connect", {
        method: "POST",
        headers: { Origin: origin, "Content-Type": "application/json" },
        body: "{",
      }),
    );
    expect(malformed.status).toBe(400);
    await expect(malformed.json()).resolves.toEqual({ error: "invalid_calendar_request" });
    expect(getUser).not.toHaveBeenCalled();
    expect(rpc).not.toHaveBeenCalled();
  });

  it("accepts JSON media types with parameters", async () => {
    const response = await POST(
      start({ workspaceId, accessMode: "read_only" }, origin, "Application/JSON; charset=utf-8"),
    );
    expect(response.status).toBe(200);
    expect(rpc).toHaveBeenCalledOnce();
  });

  it("trims whitespace before a JSON media-type parameter", async () => {
    const response = await POST(
      start({ workspaceId, accessMode: "read_only" }, origin, "application/json ; charset=utf-8"),
    );
    expect(response.status).toBe(200);
    expect(rpc).toHaveBeenCalledOnce();
  });

  it.each([
    ["null body", null],
    ["primitive body", true],
    ["array body", []],
    ["unknown field", { workspaceId, accessMode: "read_only", callbackUrl: origin }],
    ["invalid workspace", { workspaceId: "workspace", accessMode: "read_only" }],
    ["array workspace ID", { workspaceId: [workspaceId], accessMode: "read_only" }],
    ["invalid mode", { workspaceId, accessMode: "write" }],
    ["invalid account", { workspaceId, accessMode: "read_write", accountId: "account" }],
    ["array account ID", { workspaceId, accessMode: "read_write", accountId: [accountId] }],
  ])("rejects %s without creating consent", async (_label, input) => {
    const response = await POST(start(input));
    expect(response.status).toBe(400);
    await expect(response.json()).resolves.toEqual({ error: "invalid_calendar_request" });
    expect(rpc).not.toHaveBeenCalled();
  });

  it("rejects a request without a Content-Type header", async () => {
    const request = new Request("https://orbit.test/api/time/calendar/connect", {
      method: "POST",
      headers: { Origin: origin, "Content-Type": "application/json" },
      body: JSON.stringify({ workspaceId, accessMode: "read_only" }),
    });
    request.headers.delete("Content-Type");
    const response = await POST(request);
    expect(response.status).toBe(400);
    await expect(response.json()).resolves.toEqual({ error: "invalid_calendar_request" });
    expect(getUser).not.toHaveBeenCalled();
  });

  it("omits an absent account ID from a new consent request", async () => {
    const response = await POST(start({ workspaceId, accessMode: "read_only" }));
    expect(response.status).toBe(200);
    expect(rpc).toHaveBeenCalledWith(
      "time_calendar_connect_start",
      expect.objectContaining({
        p_workspace_id: workspaceId,
        p_access_mode: "read_only",
      }),
    );
    expect(rpc.mock.calls[0]?.[1]).not.toHaveProperty("p_account_id");
  });

  it("denies an empty consent ID returned without a database error", async () => {
    rpc.mockResolvedValueOnce({ data: null, error: null });
    const response = await POST(start({ workspaceId, accessMode: "read_only" }));
    expect(response.status).toBe(403);
    await expect(response.json()).resolves.toEqual({ error: "calendar_connect_denied" });
  });

  it("reports calendar unavailability when the consent RPC rejects", async () => {
    rpc.mockRejectedValueOnce(new Error("internal RPC failure"));
    const response = await POST(start({ workspaceId, accessMode: "read_only" }));
    expect(response.status).toBe(503);
    expect(response.headers.get("Cache-Control")).toBe("no-store");
    await expect(response.json()).resolves.toEqual({ error: "calendar_unavailable" });
  });
});
