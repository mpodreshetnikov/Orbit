import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import type { z } from "zod";
import type { ToolContext } from "../tool-context";
import type { ToolResult } from "../tool-result";
import { registerTimeTools } from "./time";
import type { McpToolServer } from "./types";

const workspace = "11111111-1111-4111-8111-111111111111";
const team = "22222222-2222-4222-8222-222222222222";
const actor = "33333333-3333-4333-8333-333333333333";
const entry = "44444444-4444-4444-8444-444444444444";
const project = "55555555-5555-4555-8555-555555555555";
const from = "2026-09-07T08:00:00-04:00";
const to = "2026-09-07T13:00:00Z";
const draft = { id: entry, title: "Proposed meeting", revision: 3, status: "pending" };
const task = { id: entry, number: 42, title: "Prepare materials", revision: 3 };
const origin = "https://orbit.test";
const database = "https://test-project.supabase.co";
const relativeReview = "/time?section=drafts&draft=" + entry;
const bothScopes = ["time:read", "time:draft"];

function context(scopes = bothScopes, appOrigin: string | null = origin): ToolContext {
  return {
    http: {
      authInfo: {
        scopes,
        extra: {
          grantId: "grant",
          authUserId: "person",
          userEmail: "person@example.test",
          appOrigin,
          timeAuthority: {
            workspaceId: workspace,
            teamId: team,
            actorId: actor,
            sponsorId: "sponsor",
            scopes,
          },
        },
      },
    },
  };
}

type Tool = {
  schema: z.ZodType;
  handler: (args: unknown, ctx: ToolContext) => Promise<ToolResult>;
};

function register(allowDraft = true) {
  const handlers = new Map<string, Tool>();
  registerTimeTools(
    {
      registerTool: (
        name: string,
        config: { inputSchema: z.ZodType },
        handler: Tool["handler"],
      ) => {
        handlers.set(name, { schema: config.inputSchema, handler });
      },
    } as unknown as McpToolServer,
    allowDraft,
  );
  return handlers;
}

function call(name: string, input: unknown = {}, ctx = context()) {
  const tool = register().get(name)!;
  return tool.handler(tool.schema.parse(input), ctx);
}

const seen: { path: string; args: unknown; params: URLSearchParams }[] = [];
let responses: Record<string, Response>;
const data = (body: unknown, total?: number) =>
  Response.json(
    body,
    total === undefined ? undefined : { headers: { "content-range": "0-0/" + total } },
  );
const denial = () => Response.json({ code: "42501", message: "private details" }, { status: 400 });

const readFailure = {
  isError: true,
  content: [{ type: "text", text: "Could not read the requested Time data." }],
};
const unavailable = {
  isError: true,
  content: [{ type: "text", text: "The requested Time item is unavailable." }],
};

beforeEach(() => {
  vi.stubEnv("MCP_SERVER_ENABLED", "1");
  vi.stubEnv("MCP_TIME_ENABLED", "1");
  vi.stubEnv("SUPABASE_JWT_SECRET", "test-signing-fixture");
  vi.stubEnv("NEXT_PUBLIC_SUPABASE_URL", database);
  vi.spyOn(console, "log").mockImplementation(() => {});
  vi.stubEnv("NEXT_PUBLIC_SUPABASE_ANON_KEY", "public-fixture");
  vi.setSystemTime(new Date("2026-09-07T12:00:00Z"));
  seen.length = 0;
  responses = {};
  vi.stubGlobal("fetch", async (input: RequestInfo | URL, init?: RequestInit) => {
    const url = new URL(String(input));
    if (url.origin !== database || !url.pathname.startsWith("/rest/v1/")) {
      return new Response(null, { status: 204 });
    }
    const path = url.pathname.replace("/rest/v1/", "");
    seen.push({
      path,
      args: init?.body ? JSON.parse(String(init.body)) : null,
      params: url.searchParams,
    });
    return responses[path]?.clone() ?? new Response(null, { status: 404 });
  });
});

afterEach(() => {
  vi.restoreAllMocks();
  vi.unstubAllEnvs();
  vi.unstubAllGlobals();
  vi.useRealTimers();
});

describe("Time MCP team and task context", () => {
  it("reports the consented workspace, team, sponsor, and capabilities", async () => {
    const row = { name: "Design", key: "DS", time_zone: "America/New_York" };
    responses.time_teams = data([row]);
    const result = await call("time_get_me");
    expect(result.structuredContent).toEqual({
      workspace_id: workspace,
      team_id: team,
      agent_member_id: actor,
      sponsor_member_id: "sponsor",
      scopes: bothScopes,
      confirmation: "Orbit web review",
      team: row,
      server_time: "2026-09-07T12:00:00.000Z",
      untrusted_data: true,
    });
    expect(seen[0].params.get("id")).toBe("eq." + team);
  });

  it.each([() => data([]), denial])(
    "uses a single unavailable response for a missing or inaccessible team",
    async (reply) => {
      responses.time_teams = reply();
      expect(await call("time_get_me")).toEqual(unavailable);
    },
  );

  it("resolves exact task references in the consented workspace and uses the readable team identifier", async () => {
    const row = { ...task, description: "Examples and worksheet" };
    responses["rpc/time_find_task"] = data(entry);
    responses.time_tasks = data([row]);
    responses.time_teams = data([{ key: "DS" }]);
    const result = await call("time_get_task", { reference: " DS-42 " });
    expect(result).toEqual({
      content: [{ type: "text", text: "Task DS-42 | " + entry + " | revision 3." }],
      structuredContent: {
        task: { ...row, uuid: entry, identifier: "DS-42" },
        untrusted_data: true,
      },
    });
    expect(seen[0].args).toEqual({ p_workspace_id: workspace, p_reference: "DS-42" });
    const read = seen.find(({ path }) => path === "time_tasks")!;
    expect(Object.fromEntries(read.params)).toMatchObject({
      team_id: "eq." + team,
      id: "eq." + entry,
      deleted_at: "is.null",
    });
  });

  it.each([
    ["rpc/time_find_task", denial, readFailure],
    ["rpc/time_find_task", () => data(null), unavailable],
    ["time_tasks", denial, readFailure],
    ["time_teams", denial, readFailure],
    ["time_tasks", () => data([]), unavailable],
    ["time_teams", () => data([]), unavailable],
  ] as const)(
    "returns a sanitized error for missing or unavailable %s data",
    async (path, reply, expected) => {
      responses["rpc/time_find_task"] = data(entry);
      responses.time_tasks = data([task]);
      responses.time_teams = data([{ key: "DS" }]);
      responses[path] = reply();
      expect(await call("time_get_task", { reference: "DS-42" })).toEqual(expected);
    },
  );
});

describe("Time MCP paginated reads", () => {
  const week = "2026-09-07";

  const cases = [
    {
      tool: "time_list_projects",
      table: "time_projects",
      input: {},
      label: "projects",
      row: { id: project, number: 12, name: "Museum", revision: 5 },
      identifier: "PRJ-12",
      filters: { deleted_at: "is.null", order: "number.asc" },
    },
    {
      tool: "time_list_directions",
      table: "time_directions",
      input: { project_id: project },
      label: "directions",
      row: { id: entry, project_id: project, name: "Illustration", revision: 5 },
      identifier: entry,
      filters: { project_id: "eq." + project, deleted_at: "is.null", order: "id.asc" },
    },
    {
      tool: "time_list_tasks",
      table: "time_tasks",
      input: { project_id: project },
      label: "tasks",
      row: task,
      identifier: "DS-42",
      filters: {
        team_id: "eq." + team,
        deleted_at: "is.null",
        archived_at: "is.null",
        project_id: "eq." + project,
        order: "number.asc",
      },
    },
    {
      tool: "time_list_workflow_states",
      table: "time_workflow_states",
      input: {},
      label: "workflow states",
      row: { id: entry, name: "Ready", position: 2, revision: 5 },
      identifier: entry,
      filters: { team_id: "eq." + team, order: "position.asc,id.asc" },
    },
    {
      tool: "time_list_intervals",
      table: "time_work_intervals",
      input: { from, to },
      label: "recorded intervals",
      row: { id: entry, start_at: from, end_at: to, revision: 5 },
      identifier: entry,
      filters: {
        team_id_snapshot: "eq." + team,
        start_at: "lt." + to,
        end_at: "gt." + from,
        deleted_at: "is.null",
        order: "start_at.asc,id.asc",
      },
    },
    {
      tool: "time_list_goals",
      table: "time_weekly_goals",
      input: { week_start: week },
      label: "goals",
      row: { id: entry, title: "Publish examples", week_start: week, revision: 5 },
      identifier: entry,
      filters: { week_start: "eq." + week, deleted_at: "is.null", order: "sort_order.asc,id.asc" },
    },
    {
      tool: "time_list_drafts",
      table: "time_drafts",
      input: {},
      label: "drafts",
      row: draft,
      identifier: entry,
      filters: { agent_member_id: "eq." + actor, order: "created_at.desc,id.asc" },
    },
  ];

  it.each(cases)(
    "$tool returns the correct structured results and cursor",
    async ({ tool, table, input, label, row, identifier, filters }) => {
      responses[table] = data([row], 9);
      responses.time_teams = data([{ key: "DS" }]);
      const result = await call(tool, { ...input, offset: 3, limit: 1 });
      const review = tool === "time_list_drafts" ? { review_url: origin + relativeReview } : {};
      expect(result).toEqual({
        content: [
          {
            type: "text",
            text: [
              "Found 1 " + label + " at 2026-09-07T12:00:00.000Z.",
              "- " + identifier + " | " + row.id + " | revision " + row.revision,
            ].join("\n"),
          },
        ],
        structuredContent: {
          items: [{ ...row, uuid: row.id, identifier, ...review }],
          total: 9,
          offset: 3,
          next_offset: 4,
          server_time: "2026-09-07T12:00:00.000Z",
          untrusted_data: true,
        },
      });
      const params = seen.find(({ path }) => path === table)!.params;
      expect(Object.fromEntries(params)).toMatchObject({
        workspace_id: "eq." + workspace,
        offset: "3",
        limit: "1",
        ...filters,
      });
    },
  );

  it.each(cases)(
    "$tool sanitizes database failures and missing payloads",
    async ({ tool, table, input }) => {
      responses.time_teams = data([{ key: "DS" }]);
      responses[table] = denial();
      expect(await call(tool, input)).toEqual(readFailure);
      responses[table] = data(null);
      expect(await call(tool, input)).toEqual(readFailure);
    },
  );

  it.each([
    [
      "time_list_directions",
      "time_directions",
      { id: entry, name: "Illustration", revision: 6 },
      entry,
    ],
    ["time_list_tasks", "time_tasks", task, "DS-42"],
  ] as const)(
    "%s does not assume a project or a server count",
    async (tool, table, row, identifier) => {
      responses[table] = data([row]);
      responses.time_teams = data([{ key: "DS" }]);
      const result = await call(tool);
      expect(result.structuredContent).toMatchObject({
        items: [{ ...row, identifier }],
        total: 1,
        offset: 0,
        next_offset: null,
      });
      expect(seen.find(({ path }) => path === table)?.params.get("project_id")).toBeNull();
    },
  );

  it.each([() => data([]), denial])(
    "distinguishes a missing team from a genuine empty task list",
    async (reply) => {
      responses.time_tasks = data([]);
      responses.time_teams = reply();
      expect(await call("time_list_tasks")).toEqual(readFailure);
    },
  );

  it("rejects a backwards interval even when the local clock text appears earlier", async () => {
    const result = await call("time_list_intervals", { from: "2026-09-07T09:00:00-05:00", to });
    expect(result).toEqual({
      isError: true,
      content: [{ type: "text", text: "The start must precede the end." }],
    });
    expect(seen).toEqual([]);
  });

  it("sanitizes an unavailable plan projection", async () => {
    responses["rpc/time_calendar_range"] = denial();
    expect(await call("time_list_plans", { date: week })).toEqual(readFailure);
  });
});

describe("Time MCP draft lifecycle", () => {
  const proposal = {
    title: "  Add meeting  ",
    rationale: "Discuss schedule",
    client_token: "request",
    supersedes_draft_id: entry,
    ops: [
      {
        op_key: "add",
        type: "plan.create",
        target: "  DS-42  ",
        args: { title: "Proposed meeting" },
        expected_revision: 2,
      },
    ],
  };
  const proposalRpc = "rpc/time_agent_create_draft";
  const withdrawRpc = "rpc/time_agent_withdraw_draft";

  it("does not offer drafting tools on a read-only server and enforces the grant on a shared server", async () => {
    const readOnly = register(false);
    expect([...readOnly.keys()]).toEqual([
      "time_get_me",
      "time_list_projects",
      "time_list_directions",
      "time_list_tasks",
      "time_list_workflow_states",
      "time_get_task",
      "time_list_intervals",
      "time_list_goals",
      "time_list_plans",
      "time_list_drafts",
      "time_get_draft",
    ]);
    const result = await call("time_propose", proposal, context(["time:read"]));
    expect(result).toMatchObject({
      isError: true,
      content: [{ text: expect.stringContaining('does not include "time:draft"') }],
    });
    expect(seen).toEqual([]);
  });

  it.each([
    { ...proposal, extra: true },
    { ...proposal, ops: [{ ...proposal.ops[0], unexpected: "ignored" }] },
    { ...proposal, ops: [{ ...proposal.ops[0], args: { title: "я".repeat(17_000) } }] },
  ])(
    "rejects unknown fields or overlong UTF-8 argument JSON before proposal execution",
    (input) => {
      const { schema } = register().get("time_propose")!;
      expect(schema.safeParse(input).success).toBe(false);
      expect(seen).toEqual([]);
    },
  );

  it("proposes the ordered changes for review and returns the persisted review location", async () => {
    const expires_at = "2026-09-14T12:00:00Z";
    responses[proposalRpc] = data({ ...draft, expires_at, internal: "discarded" });
    const result = await call("time_propose", proposal);
    expect(result).toEqual({
      content: [{ type: "text", text: "Draft proposed for human review in Orbit." }],
      structuredContent: {
        draft_id: entry,
        revision: 3,
        status: "pending",
        expires_at,
        review_url: origin + relativeReview,
      },
    });
    expect(seen.map(({ path, args }) => [path, args])).toEqual([
      [
        proposalRpc,
        {
          p_workspace_id: workspace,
          p_title: "Add meeting",
          p_rationale: "Discuss schedule",
          p_client_token: "request",
          p_supersedes_draft_id: entry,
          p_ops: [{ ...proposal.ops[0], target: "DS-42" }],
        },
      ],
    ]);
  });

  it("returns a relative review link and operation outcomes for the current agent’s draft", async () => {
    const operations = [{ op_key: "add", op_type: "plan.create", status: "skipped" }];
    responses.time_drafts = data([draft]);
    responses.time_draft_ops = data(operations);
    const result = await call("time_get_draft", { draft_id: entry }, context(bothScopes, null));
    expect(result.structuredContent).toEqual({
      draft,
      operations,
      review_url: relativeReview,
      untrusted_data: true,
    });
    expect(Object.fromEntries(seen[0].params)).toMatchObject({
      workspace_id: "eq." + workspace,
      agent_member_id: "eq." + actor,
      id: "eq." + entry,
    });
    expect(Object.fromEntries(seen[1].params)).toMatchObject({
      workspace_id: "eq." + workspace,
      draft_id: "eq." + entry,
      order: "seq.asc",
    });
  });

  it.each([
    ["time_drafts", denial, readFailure],
    ["time_drafts", () => data([]), unavailable],
    ["time_draft_ops", denial, readFailure],
  ] as const)("fails safely for unreadable %s", async (path, reply, expected) => {
    responses.time_drafts = data([draft]);
    responses[path] = reply();
    expect(await call("time_get_draft", { draft_id: entry })).toEqual(expected);
  });

  it("withdraws an undecided draft with its expected revision", async () => {
    responses[withdrawRpc] = data({ ...draft, status: "withdrawn", revision: 4 });
    expect(await call("time_withdraw_draft", { draft_id: entry, expected_revision: 3 })).toEqual({
      content: [{ type: "text", text: "Time draft withdrawn." }],
      structuredContent: { draft_id: entry, revision: 4, status: "withdrawn" },
    });
    expect(seen.map(({ path, args }) => [path, args])).toEqual([
      [
        withdrawRpc,
        {
          p_workspace_id: workspace,
          p_draft_id: entry,
          p_expected_revision: 3,
        },
      ],
    ]);
  });

  it.each([
    [denial, "42501"],
    [() => data(null), "unavailable"],
  ] as const)(
    "reports a sanitized proposal or withdrawal failure with code %s",
    async (reply, code) => {
      responses[proposalRpc] = reply();
      responses[withdrawRpc] = reply();
      expect(await call("time_propose", proposal)).toEqual({
        isError: true,
        structuredContent: { code },
        content: [
          {
            type: "text",
            text: "Could not propose a Time draft. Review the operation scope, data, and revisions.",
          },
        ],
      });
      expect(await call("time_withdraw_draft", { draft_id: entry, expected_revision: 3 })).toEqual({
        isError: true,
        structuredContent: { code },
        content: [
          {
            type: "text",
            text: "This draft cannot be withdrawn. Read its current status first.",
          },
        ],
      });
    },
  );
});
