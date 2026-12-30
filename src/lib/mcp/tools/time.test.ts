import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import type { ToolContext } from "../tool-context";
import type { ToolResult } from "../tool-result";
import { registerTimeTools } from "./time";
import type { McpToolServer } from "./types";

const { rpc } = vi.hoisted(() => ({ rpc: vi.fn() }));

vi.mock("../time-authority", async (importOriginal) => ({
  ...(await importOriginal<typeof import("../time-authority")>()),
  createTimeMcpAgentClient: () => ({ rpc }),
}));

const date = "2030-07-12";
const workspaceId = "11111111-1111-4111-8111-111111111111";
const teamId = "22222222-2222-4222-8222-222222222222";
const otherTeamId = "33333333-3333-4333-8333-333333333333";
const busyId = "44444444-4444-4444-8444-444444444444";
const localId = "55555555-5555-4555-8555-555555555555";

const context: ToolContext = {
  http: {
    authInfo: {
      scopes: ["time:read"],
      extra: {
        grantId: "grant",
        authUserId: "user",
        userEmail: "fixture@example.test",
        timeAuthority: {
          workspaceId,
          teamId,
          actorId: "agent",
          sponsorId: "sponsor",
          scopes: ["time:read"],
        },
      },
    },
  },
};

const busy = {
  id: busyId,
  team_id: teamId,
  kind: "meeting",
  title: "Busy",
  plan_date: date,
  time_mode: "timed",
  starts_at: "2030-07-12T12:00:00Z",
  duration_minutes: 30,
  span_days: 1,
};

const local = { ...busy, id: localId, title: "Planning", revision: 7 };

function invoke(offset = 0, limit = 30) {
  type ListPlans = (
    args: { date: string; offset: number; limit: number },
    ctx: ToolContext,
  ) => Promise<ToolResult>;
  const handlers = new Map<string, ListPlans>();
  registerTimeTools(
    {
      registerTool: vi.fn((name: string, _config: unknown, handler: ListPlans) =>
        handlers.set(name, handler),
      ),
    } as unknown as McpToolServer,
    false,
  );
  return handlers.get("time_list_plans")!({ date, offset, limit }, context);
}

beforeEach(() => {
  vi.stubEnv("MCP_SERVER_ENABLED", "1");
  vi.stubEnv("MCP_TIME_ENABLED", "1");
  rpc.mockReset();
});

afterEach(() => vi.unstubAllEnvs());

describe("time_list_plans", () => {
  it("uses the database projection with the masked identity and no private metadata", async () => {
    rpc.mockResolvedValue({
      error: null,
      data: [
        {
          ...busy,
          calendar: { account_id: "hidden" },
          notes: "hidden notes",
          location: "hidden place",
        },
      ],
    });

    const result = await invoke();

    expect(rpc).toHaveBeenCalledWith("time_calendar_range", {
      p_workspace_id: workspaceId,
      p_from: date,
      p_to: date,
    });
    const { team_id: _, ...projected } = busy;
    expect(result.structuredContent).toMatchObject({
      items: [{ ...projected, identifier: busyId, uuid: busyId }],
      total: 1,
      offset: 0,
    });
    expect(result.structuredContent).toHaveProperty("items", [
      { ...projected, identifier: busyId, uuid: busyId },
    ]);
    expect(result.content[0]).toMatchObject({ text: expect.not.stringContaining("revision") });
  });

  it("filters by consented team before counting and paginating", async () => {
    rpc.mockResolvedValue({
      error: null,
      data: [{ ...local, team_id: otherTeamId, title: "Other team" }, busy, local],
    });

    const result = await invoke(1, 1);

    expect(result.structuredContent).toMatchObject({
      items: [{ id: localId, revision: 7 }],
      total: 2,
      next_offset: null,
    });
    expect(result.content[0]).toMatchObject({ text: expect.stringContaining("revision 7") });
  });

  it("fails closed when the database returns an invalid projection", async () => {
    rpc.mockResolvedValue({ error: null, data: [{ id: busyId, title: "private event" }] });

    const result = await invoke();

    expect(result).toMatchObject({
      isError: true,
      content: [{ text: "Could not read the requested Time data." }],
    });
  });
});
