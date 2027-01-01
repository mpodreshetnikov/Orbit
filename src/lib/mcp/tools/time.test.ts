import type { ZodType } from "zod";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import type { ToolContext } from "../tool-context";
import type { ToolResult } from "../tool-result";
import type { McpToolServer } from "./types";

let registerTimeTools: typeof import("./time").registerTimeTools;

const { from, rpc } = vi.hoisted(() => ({ from: vi.fn(), rpc: vi.fn() }));

vi.mock("../time-authority", async (importOriginal) => ({
  ...(await importOriginal<typeof import("../time-authority")>()),
  createTimeMcpAgentClient: () => ({ from, rpc }),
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

type ToolConfig = { inputSchema: ZodType; annotations: unknown };
type ToolHandler = (args: unknown, ctx: ToolContext) => Promise<ToolResult>;

function registeredTools(allowDraft = false) {
  const tools = new Map<string, { config: ToolConfig; handler: ToolHandler }>();
  registerTimeTools(
    {
      registerTool: vi.fn((name: string, config: ToolConfig, handler: ToolHandler) =>
        tools.set(name, { config, handler }),
      ),
    } as unknown as McpToolServer,
    allowDraft,
  );
  return tools;
}

function invoke(offset = 0, limit = 30) {
  const tool = registeredTools().get("time_list_plans")!;
  return tool.handler(tool.config.inputSchema.parse({ date, offset, limit }), context);
}

function table(result: { data?: unknown; error?: { message: string }; count?: number }) {
  const query = {
    select: vi.fn().mockReturnThis(),
    eq: vi.fn().mockReturnThis(),
    is: vi.fn().mockReturnThis(),
    lt: vi.fn().mockReturnThis(),
    gt: vi.fn().mockReturnThis(),
    order: vi.fn().mockReturnThis(),
    range: vi.fn().mockResolvedValue(result),
    maybeSingle: vi.fn().mockResolvedValue(result),
  };
  return query;
}

beforeEach(async () => {
  vi.resetModules();
  vi.stubEnv("MCP_SERVER_ENABLED", "1");
  vi.stubEnv("MCP_TIME_ENABLED", "1");
  from.mockReset();
  rpc.mockReset();
  ({ registerTimeTools } = await import("./time"));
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

  it("fails closed when the database reports an error alongside a projection", async () => {
    rpc.mockResolvedValue({ error: { message: "Database unavailable" }, data: [busy] });

    await expect(invoke()).resolves.toMatchObject({
      isError: true,
      content: [{ text: "Could not read the requested Time data." }],
    });
  });

  it.each([{ kind: "note" }, { time_mode: "floating" }])(
    "rejects a slot with an unsupported projection field %j",
    async (fields) => {
      rpc.mockResolvedValue({ error: null, data: [{ ...busy, ...fields }] });

      await expect(invoke()).resolves.toMatchObject({
        isError: true,
        content: [{ text: "Could not read the requested Time data." }],
      });
    },
  );

  it("fails closed when the database returns an invalid projection", async () => {
    rpc.mockResolvedValue({ error: null, data: [{ id: busyId, title: "private event" }] });

    const result = await invoke();

    expect(result).toMatchObject({
      isError: true,
      content: [{ text: "Could not read the requested Time data." }],
    });
  });
});

describe("Time tool contracts", () => {
  it("advertises read tools and reviewable drafts with their respective effect hints", () => {
    const tools = registeredTools(true);

    expect(tools.get("time_list_tasks")?.config.annotations).toEqual({
      readOnlyHint: true,
      destructiveHint: false,
      openWorldHint: false,
    });
    expect(tools.get("time_propose")?.config.annotations).toEqual({
      readOnlyHint: false,
      destructiveHint: false,
      openWorldHint: false,
    });
  });

  it("applies pagination defaults and enforces the supported boundaries", () => {
    const { inputSchema } = registeredTools().get("time_list_tasks")!.config;

    expect(inputSchema.parse({})).toEqual({ limit: 30, offset: 0 });
    expect(inputSchema.parse({ limit: 1, offset: 0 })).toEqual({ limit: 1, offset: 0 });
    expect(inputSchema.parse({ limit: 200, offset: 20_000 })).toEqual({
      limit: 200,
      offset: 20_000,
    });
    for (const input of [{ limit: 0 }, { limit: 201 }, { offset: -1 }, { offset: 20_001 }]) {
      expect(inputSchema.safeParse(input).success).toBe(false);
    }
  });

  it("requires the Time read scope before a read handler accesses the database", async () => {
    const { config, handler } = registeredTools().get("time_list_tasks")!;
    const draftOnly: ToolContext = {
      http: { authInfo: { ...context.http!.authInfo!, scopes: ["time:draft"] } },
    };

    await expect(handler(config.inputSchema.parse({}), draftOnly)).resolves.toMatchObject({
      isError: true,
      content: [{ text: expect.stringContaining('does not include "time:read"') }],
    });
    expect(from).not.toHaveBeenCalled();
  });

  it.each(["tasks", "team"])(
    "reports a %s lookup failure even when rows were returned",
    async (failed) => {
      const { config, handler } = registeredTools().get("time_list_tasks")!;
      const error = { message: "Database unavailable" };
      const tasks = table({
        data: [{ id: localId, number: 7 }],
        count: 1,
        error: failed === "tasks" ? error : undefined,
      });
      const team = table({
        data: { key: "OPS" },
        error: failed === "team" ? error : undefined,
      });
      from.mockImplementation((name: string) => (name === "time_tasks" ? tasks : team));

      await expect(handler(config.inputSchema.parse({}), context)).resolves.toMatchObject({
        isError: true,
        content: [{ text: "Could not read the requested Time data." }],
      });
    },
  );

  it("reads a valid task page and scopes the query to the authorized workspace and team", async () => {
    const { config, handler } = registeredTools().get("time_list_tasks")!;
    const tasks = table({ data: [{ id: localId, number: 7 }], count: 1 });
    const team = table({ data: { key: "OPS" } });
    from.mockImplementation((name: string) => (name === "time_tasks" ? tasks : team));

    await expect(handler(config.inputSchema.parse({}), context)).resolves.toMatchObject({
      structuredContent: { items: [{ id: localId, identifier: "OPS-7" }], total: 1 },
    });
    expect(tasks.eq.mock.calls).toEqual([
      ["workspace_id", workspaceId],
      ["team_id", teamId],
    ]);
    expect(team.eq).toHaveBeenCalledWith("id", teamId);
  });

  it("reports unavailable when the consented team no longer resolves", async () => {
    const { config, handler } = registeredTools().get("time_get_me")!;
    from.mockReturnValue(table({ data: null }));

    await expect(handler(config.inputSchema.parse({}), context)).resolves.toMatchObject({
      isError: true,
      content: [{ text: "The requested Time item is unavailable." }],
    });
  });

  it("accepts offsets on interval bounds and rejects equal bounds before querying", async () => {
    const { config, handler } = registeredTools().get("time_list_intervals")!;
    const bounds = {
      from: "2030-07-12T12:00:00+07:00",
      to: "2030-07-12T08:00:00+03:00",
    };

    await expect(handler(config.inputSchema.parse(bounds), context)).resolves.toMatchObject({
      isError: true,
      content: [{ text: "The start must precede the end." }],
    });
    expect(from).not.toHaveBeenCalled();
  });

  it("queries interval overlaps using offset timestamps without widening the team scope", async () => {
    const { config, handler } = registeredTools().get("time_list_intervals")!;
    const bounds = {
      from: "2030-07-12T12:00:00+07:00",
      to: "2030-07-12T13:00:00+07:00",
    };
    const intervals = table({ data: [{ id: localId }], count: 1 });
    from.mockReturnValue(intervals);

    await expect(handler(config.inputSchema.parse(bounds), context)).resolves.toMatchObject({
      structuredContent: { items: [{ id: localId, identifier: localId }], total: 1 },
    });
    expect(intervals.eq.mock.calls).toEqual([
      ["workspace_id", workspaceId],
      ["team_id_snapshot", teamId],
    ]);
    expect(intervals.lt).toHaveBeenCalledWith("start_at", bounds.to);
    expect(intervals.gt).toHaveBeenCalledWith("end_at", bounds.from);
  });
});

describe("Time proposal input", () => {
  const operation = { op_key: "First_task-2", type: "task.update" };
  const proposal = (ops: unknown[]) => ({ title: "Plan next week", ops });

  it("requires a nonempty bounded operation list", () => {
    const { inputSchema } = registeredTools(true).get("time_propose")!.config;
    const operations = Array.from({ length: 100 }, (_, index) => ({
      ...operation,
      op_key: `task_${index}`,
    }));

    expect(inputSchema.safeParse(proposal([])).success).toBe(false);
    expect(inputSchema.safeParse(proposal(operations)).success).toBe(true);
    expect(inputSchema.safeParse(proposal([...operations, operation])).success).toBe(false);
  });

  it("requires a letter first and bounds the characters and length of operation keys", () => {
    const { inputSchema } = registeredTools(true).get("time_propose")!.config;
    const acceptedKeys = ["A", operation.op_key, `A${"a".repeat(31)}`];
    const rejectedKeys = ["1A", "A!", "A B", "", `A${"a".repeat(32)}`];

    for (const op_key of acceptedKeys) {
      expect(inputSchema.safeParse(proposal([{ ...operation, op_key }])).success).toBe(true);
    }
    for (const op_key of rejectedKeys) {
      expect(inputSchema.safeParse(proposal([{ ...operation, op_key }])).success).toBe(false);
    }
  });

  it("trims a supplied target and rejects blank or oversized targets", () => {
    const { inputSchema } = registeredTools(true).get("time_propose")!.config;

    expect(inputSchema.parse(proposal([{ ...operation, target: "  OPS-7  " }]))).toMatchObject({
      ops: [{ target: "OPS-7" }],
    });
    expect(inputSchema.safeParse(proposal([{ ...operation, target: "   " }])).success).toBe(false);
    expect(
      inputSchema.safeParse(proposal([{ ...operation, target: "a".repeat(110) }])).success,
    ).toBe(true);
    expect(
      inputSchema.safeParse(proposal([{ ...operation, target: "a".repeat(111) }])).success,
    ).toBe(false);
  });

  it("accepts exactly 32 KB of UTF-8 argument JSON and rejects a larger object", () => {
    const { inputSchema } = registeredTools(true).get("time_propose")!.config;
    const suffixBytes = Buffer.byteLength(JSON.stringify({ title: "" }), "utf8");
    const text = "é".repeat((32_768 - suffixBytes) / 2);
    const input = (title: string) => proposal([{ ...operation, args: { title } }]);

    expect(Buffer.byteLength(JSON.stringify({ title: text }), "utf8")).toBe(32_768);
    expect(inputSchema.safeParse(input(text)).success).toBe(true);
    expect(inputSchema.safeParse(input(`${text}a`)).success).toBe(false);
  });
});
