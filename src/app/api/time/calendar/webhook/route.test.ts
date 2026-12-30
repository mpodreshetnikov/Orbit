import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { calendarWatchToken } from "../../../../../../supabase/calendar-credentials";
import { POST } from "./route";

const { rpc, createClient } = vi.hoisted(() => ({ rpc: vi.fn(), createClient: vi.fn() }));
vi.mock("@supabase/supabase-js", () => ({ createClient }));

const channelId = "d489429a-8fc7-4581-adba-5b57ac0de46b";
const secret = "calendar-watch-secret-fixture";

async function notification(overrides: Record<string, string> = {}) {
  return new Request("https://orbit.test/api/time/calendar/webhook", {
    method: "POST",
    headers: {
      "X-Goog-Resource-State": "exists",
      "X-Goog-Channel-ID": channelId,
      "X-Goog-Channel-Token": await calendarWatchToken(channelId, secret),
      "X-Goog-Resource-ID": "resource-123",
      "X-Goog-Message-Number": "18446744073709551615",
      ...overrides,
    },
  });
}

describe("POST /api/time/calendar/webhook", () => {
  beforeEach(() => {
    vi.stubEnv("TIME_CALENDAR_ENABLED", "true");
    vi.stubEnv("TIME_CALENDAR_WATCH_SECRET", secret);
    vi.stubEnv("NEXT_PUBLIC_SUPABASE_URL", "https://supabase.test");
    vi.stubEnv("SUPABASE_SERVICE_ROLE_KEY", "calendar-role-fixture");
    rpc.mockReset().mockResolvedValue({ data: true, error: null });
    createClient.mockReset().mockReturnValue({ rpc });
  });

  afterEach(() => vi.unstubAllEnvs());

  it("schedules a signed notification and preserves its full message number", async () => {
    const response = await POST(await notification());
    expect(response.status).toBe(204);
    expect(rpc).toHaveBeenCalledWith("time_calendar_accept_webhook", {
      p_channel_id: channelId,
      p_resource_id: "resource-123",
      p_message_number: "18446744073709551615",
    });
    expect(createClient).toHaveBeenCalledWith("https://supabase.test", "calendar-role-fixture", {
      auth: { persistSession: false, autoRefreshToken: false },
    });
  });

  it.each([
    ["X-Goog-Channel-Token", "a".repeat(64)],
    ["X-Goog-Resource-State", "sync"],
    ["X-Goog-Message-Number", "-1"],
    ["Content-Length", "1048576"],
  ])("ignores invalid and initial deliveries with %s", async (name, value) => {
    const response = await POST(await notification({ [name]: value }));
    expect(response.status).toBe(204);
    expect(rpc).not.toHaveBeenCalled();
  });

  it("lets Google retry a transient storage error", async () => {
    rpc.mockResolvedValueOnce({ data: null, error: { code: "57014" } });
    expect((await POST(await notification())).status).toBe(503);
  });

  it("lets Google retry a rejected RPC without exposing the exception", async () => {
    rpc.mockRejectedValueOnce(new Error("internal RPC failure"));
    const response = await POST(await notification());
    expect(response.status).toBe(503);
    await expect(response.text()).resolves.toBe("");
  });

  it.each([
    ["disabled integration", "TIME_CALENDAR_ENABLED", "false"],
    ["missing watch secret", "TIME_CALENDAR_WATCH_SECRET", undefined],
    ["missing Supabase URL", "NEXT_PUBLIC_SUPABASE_URL", undefined],
    ["missing service key", "SUPABASE_SERVICE_ROLE_KEY", undefined],
  ])("fails closed for %s", async (_label, name, value) => {
    if (value === undefined) vi.stubEnv(name, "");
    else vi.stubEnv(name, value);
    expect((await POST(await notification())).status).toBe(204);
    expect(rpc).not.toHaveBeenCalled();
  });

  it("accepts a signed not_exists notification", async () => {
    const response = await POST(await notification({ "X-Goog-Resource-State": "not_exists" }));
    expect(response.status).toBe(204);
    expect(rpc).toHaveBeenCalledWith(
      "time_calendar_accept_webhook",
      expect.objectContaining({
        p_channel_id: channelId,
        p_message_number: "18446744073709551615",
      }),
    );
  });

  it("rejects an invalid channel ID even with a matching signed token", async () => {
    const invalidChannel = "not-a-uuid";
    const response = await POST(
      await notification({
        "X-Goog-Channel-ID": invalidChannel,
        "X-Goog-Channel-Token": await calendarWatchToken(invalidChannel, secret),
      }),
    );
    expect(response.status).toBe(204);
    expect(rpc).not.toHaveBeenCalled();
  });

  it.each([
    ["bad channel ID", "X-Goog-Channel-ID", "not-a-uuid"],
    ["channel ID with a prefix", "X-Goog-Channel-ID", `x${channelId}`],
    ["missing token", "X-Goog-Channel-Token", ""],
    ["short token", "X-Goog-Channel-Token", "a".repeat(63)],
    ["token with a prefix", "X-Goog-Channel-Token", `x${"a".repeat(64)}`],
    ["token with a suffix", "X-Goog-Channel-Token", `${"a".repeat(64)}x`],
    ["missing resource ID", "X-Goog-Resource-ID", ""],
    ["too-long resource ID", "X-Goog-Resource-ID", "r".repeat(1025)],
    ["missing message number", "X-Goog-Message-Number", ""],
    ["message number too long", "X-Goog-Message-Number", "1".repeat(21)],
    ["message number with a suffix", "X-Goog-Message-Number", "12x"],
    ["malformed content length", "Content-Length", "10bytes"],
    ["content length with a prefix", "Content-Length", "x10"],
    ["content length with a suffix", "Content-Length", "10x"],
  ])("ignores %s without scheduling work", async (_label, name, value) => {
    const response = await POST(await notification({ [name]: value }));
    expect(response.status).toBe(204);
    expect(rpc).not.toHaveBeenCalled();
  });

  it("accepts the documented resource ID and content length boundaries", async () => {
    const response = await POST(
      await notification({
        "X-Goog-Resource-ID": "r".repeat(1024),
        "Content-Length": "1024",
      }),
    );
    expect(response.status).toBe(204);
    expect(rpc).toHaveBeenCalledOnce();
  });
});
