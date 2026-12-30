import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { calendarWatchToken } from "../../../../../../supabase/calendar-credentials";
import { POST } from "./route";

const { rpc } = vi.hoisted(() => ({ rpc: vi.fn() }));
vi.mock("@supabase/supabase-js", () => ({ createClient: () => ({ rpc }) }));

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
});
