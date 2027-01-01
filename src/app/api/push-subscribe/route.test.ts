import { beforeEach, describe, expect, it, vi } from "vitest";

const { createServerSupabaseClientMock } = vi.hoisted(() => ({
  createServerSupabaseClientMock: vi.fn(),
}));

const endpoint = "https://push.example/current-browser";
const keys = { p256dh: "p256", auth: "auth" };

function request(method: "POST" | "DELETE", body: string) {
  return new Request("http://localhost/api/push-subscribe", {
    method,
    body,
    headers: { "Content-Type": "application/json" },
  });
}

vi.mock("@/lib/supabase-server", () => ({
  createServerSupabaseClient: createServerSupabaseClientMock,
}));

it("removes only the signed-in user’s current browser endpoint", async () => {
  const deleteEndpoint = vi.fn().mockResolvedValue({ error: null });
  const forUser = vi.fn().mockReturnValue({ eq: deleteEndpoint });
  const from = vi.fn().mockReturnValue({ delete: () => ({ eq: forUser }) });
  createServerSupabaseClientMock.mockResolvedValue({
    auth: { getUser: async () => ({ data: { user: { id: "user-1" } }, error: null }) },
    from,
  });
  const { DELETE } = await import("./route");
  const endpoint = "https://push.example/current-browser";
  const response = await DELETE(
    new Request("http://localhost/api/push-subscribe", {
      method: "DELETE",
      body: JSON.stringify({ endpoint }),
    }),
  );
  expect(response.status).toBe(204);
  expect(from).toHaveBeenCalledWith("push_subscriptions");
  expect(forUser).toHaveBeenCalledWith("auth_user_id", "user-1");
  expect(deleteEndpoint).toHaveBeenCalledWith("endpoint", endpoint);
});

it.each([
  [null, null],
  [{ id: "uncertain-user" }, new Error("session verification failed")],
])(
  "requires a verified account before processing either subscription request",
  async (user, error) => {
    const from = vi.fn();
    createServerSupabaseClientMock.mockResolvedValue({
      auth: { getUser: async () => ({ data: { user }, error }) },
      from,
    });
    const { POST, DELETE } = await import("./route");
    for (const [method, handler] of [
      ["POST", POST],
      ["DELETE", DELETE],
    ] as const) {
      const response = await handler(request(method, "{malformed"));
      expect(response.status).toBe(401);
      await expect(response.json()).resolves.toEqual({ error: "Unauthorized" });
    }
    expect(from).not.toHaveBeenCalled();
  },
);

it.each(["{malformed", "null", "true", "[]", "{}", '{"endpoint":12}', '{"endpoint":""}'])(
  "never deletes subscriptions for a malformed payload",
  async (body) => {
    const from = vi.fn();
    createServerSupabaseClientMock.mockResolvedValue({
      auth: { getUser: async () => ({ data: { user: { id: "user-1" } }, error: null }) },
      from,
    });
    const { DELETE } = await import("./route");
    const response = await DELETE(request("DELETE", body));
    expect(response.status).toBe(400);
    await expect(response.json()).resolves.toEqual({ error: "Missing endpoint" });
    expect(from).not.toHaveBeenCalled();
  },
);

it("returns a generic failure when the signed-in user's endpoint cannot be removed", async () => {
  const eqEndpoint = vi.fn().mockResolvedValue({ error: { message: "private database details" } });
  createServerSupabaseClientMock.mockResolvedValue({
    auth: { getUser: async () => ({ data: { user: { id: "user-1" } }, error: null }) },
    from: () => ({ delete: () => ({ eq: () => ({ eq: eqEndpoint }) }) }),
  });
  const { DELETE } = await import("./route");
  const response = await DELETE(request("DELETE", JSON.stringify({ endpoint })));
  expect(response.status).toBe(500);
  await expect(response.json()).resolves.toEqual({ error: "Could not remove push subscription" });
});

describe("POST /api/push-subscribe", () => {
  beforeEach(() => {
    createServerSupabaseClientMock.mockReset();
  });

  function mockAuthenticatedSupabase(options?: { upsertError?: string }) {
    const upsert = vi.fn().mockResolvedValue({
      error: options?.upsertError ? { message: options.upsertError } : null,
    });
    const from = vi.fn().mockReturnValue({ upsert });

    createServerSupabaseClientMock.mockResolvedValue({
      auth: {
        getUser: vi.fn().mockResolvedValue({
          data: { user: { id: "user-1" } },
          error: null,
        }),
      },
      from,
    });

    return { upsert, from };
  }

  it("returns 401 when user is unauthenticated", async () => {
    createServerSupabaseClientMock.mockResolvedValue({
      auth: {
        getUser: vi.fn().mockResolvedValue({
          data: { user: null },
          error: new Error("unauthorized"),
        }),
      },
    });

    const { POST } = await import("./route");
    const response = await POST(
      new Request("http://localhost/api/push-subscribe", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          endpoint: "https://push.example/sub",
          keys: { p256dh: "p256", auth: "auth" },
        }),
      }),
    );

    expect(response.status).toBe(401);
    await expect(response.json()).resolves.toEqual({ error: "Unauthorized" });
  });

  it("returns 400 when JSON is invalid", async () => {
    mockAuthenticatedSupabase();

    const { POST } = await import("./route");
    const response = await POST(
      new Request("http://localhost/api/push-subscribe", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: "{invalid-json",
      }),
    );

    expect(response.status).toBe(400);
    await expect(response.json()).resolves.toEqual({ error: "Invalid JSON" });
  });

  it.each([
    ["null payload", null],
    ["missing endpoint", { keys }],
    ["empty endpoint", { endpoint: "", keys }],
    ["non-string endpoint", { endpoint: 1, keys }],
    ["missing keys", { endpoint }],
    ["null keys", { endpoint, keys: null }],
    ["empty public key", { endpoint, keys: { ...keys, p256dh: "" } }],
    ["non-string public key", { endpoint, keys: { ...keys, p256dh: ["p256"] } }],
    ["empty auth", { endpoint, keys: { ...keys, auth: "" } }],
    ["non-string auth", { endpoint, keys: { ...keys, auth: true } }],
  ])("returns 400 for %s without writing a subscription", async (_label, payload) => {
    const { upsert } = mockAuthenticatedSupabase();
    const { POST } = await import("./route");
    const response = await POST(request("POST", JSON.stringify(payload)));
    expect(response.status).toBe(400);
    await expect(response.json()).resolves.toEqual({ error: "Missing endpoint or keys" });
    expect(upsert).not.toHaveBeenCalled();
  });

  it("returns 500 when subscription upsert fails", async () => {
    mockAuthenticatedSupabase({ upsertError: "db failed" });

    const { POST } = await import("./route");
    const response = await POST(
      new Request("http://localhost/api/push-subscribe", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          endpoint: "https://push.example/sub",
          keys: { p256dh: "p256", auth: "auth" },
        }),
      }),
    );

    expect(response.status).toBe(500);
    await expect(response.json()).resolves.toEqual({ error: "db failed" });
  });

  it("upserts subscription and returns 204", async () => {
    const { upsert, from } = mockAuthenticatedSupabase();

    const { POST } = await import("./route");
    const response = await POST(
      new Request("http://localhost/api/push-subscribe", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          endpoint: "https://push.example/sub",
          keys: { p256dh: "p256", auth: "auth" },
        }),
      }),
    );

    expect(response.status).toBe(204);
    expect(from).toHaveBeenCalledWith("push_subscriptions");
    expect(upsert).toHaveBeenCalledWith(
      {
        auth_user_id: "user-1",
        endpoint: "https://push.example/sub",
        p256dh: "p256",
        auth: "auth",
      },
      { onConflict: "endpoint" },
    );
  });
});
