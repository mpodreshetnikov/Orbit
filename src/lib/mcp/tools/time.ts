import { z } from "zod";
import { MCP_SCOPE_TIME_DRAFT, MCP_SCOPE_TIME_READ } from "../config";
import { createTimeMcpAgentClient, requireTimeMcpAuthority } from "../time-authority";
import { withUserClient } from "../tool-context";
import { fail, ok } from "../tool-result";
import type { McpAuthExtra } from "../verify-token";
import { withStrictInputs } from "./strict";
import type { McpToolServer } from "./types";

const id = z.uuid();
const paging = z.object({
  limit: z.number().int().min(1).max(200).default(30),
  offset: z.number().int().min(0).max(20_000).default(0),
});
type Paging = z.infer<typeof paging>;

const read = { requiredScope: MCP_SCOPE_TIME_READ, createClient: createTimeMcpAgentClient };
const propose = { requiredScope: MCP_SCOPE_TIME_DRAFT, createClient: createTimeMcpAgentClient };
const readAnnotations = { readOnlyHint: true, destructiveHint: false, openWorldHint: false };
const draftAnnotations = { readOnlyHint: false, destructiveHint: false, openWorldHint: false };
const dbError = () => fail("Could not read the requested Time data.");
const unavailable = () => fail("The requested Time item is unavailable.");

function page(
  label: string,
  rows: { id: string; identifier: string; revision?: number }[],
  count: number | null,
  { offset }: Paging,
) {
  const size = count ?? rows.length;
  const next = offset + rows.length;
  const serverTime = new Date().toISOString();
  const summary = rows.map(
    (row) =>
      `- ${row.identifier} | ${row.id}${row.revision === undefined ? "" : ` | revision ${row.revision}`}`,
  );
  return ok([`Found ${rows.length} ${label} at ${serverTime}.`, ...summary].join("\n"), {
    items: rows,
    total: size,
    offset,
    next_offset: next < size ? next : null,
    server_time: serverTime,
    untrusted_data: true,
  });
}

function reviewLink(auth: McpAuthExtra, draftId: string) {
  const path = `/time?section=drafts&draft=${encodeURIComponent(draftId)}`;
  return auth.appOrigin ? new URL(path, auth.appOrigin).href : path;
}

const planSlot = z.object({
  id,
  team_id: id,
  kind: z.enum(["task", "meeting"]),
  title: z.string().nullable(),
  plan_date: z.iso.date(),
  time_mode: z.enum(["timed", "date_only", "all_day"]),
  starts_at: z.string().nullable(),
  duration_minutes: z.number().int().nullable(),
  span_days: z.number().int().optional(),
  task_id: id.nullable().optional(),
  estimate_minutes: z.number().int().nullable().optional(),
  completed_at: z.string().nullable().optional(),
  canceled_at: z.string().nullable().optional(),
  revision: z.number().int().optional(),
});

const draftFields =
  "id,title,status,status_reason,revision,created_at,expires_at,decided_at,ops_total,ops_applied,ops_skipped";
const operation = z.strictObject({
  op_key: z.string().regex(/^[A-Za-z][A-Za-z0-9_-]{0,31}$/),
  type: z.enum([
    "task.create",
    "task.update",
    "task.set_state",
    "task.trash",
    "plan.create",
    "plan.update",
    "plan.move",
    "plan.complete",
    "plan.cancel",
    "plan.delete",
    "interval.create",
    "interval.update",
    "interval.delete",
    "session.reassign",
  ]),
  target: z.string().trim().min(1).max(110).optional(),
  args: z
    .record(z.string(), z.json())
    .refine(
      (args) => new TextEncoder().encode(JSON.stringify(args)).length <= 32768,
      "Operation arguments must be at most 32 KB.",
    )
    .optional(),
  expected_revision: z.number().int().positive().optional(),
});

export function registerTimeTools(target: McpToolServer, allowDraft: boolean) {
  const server = withStrictInputs(target);
  server.registerTool(
    "time_get_me",
    {
      description: "Read this Time connection’s team, sponsor, and granted permissions.",
      inputSchema: z.object({}),
      annotations: readAnnotations,
    },
    withUserClient(async (db, _args, auth) => {
      const { workspaceId, teamId, actorId, sponsorId, scopes } = requireTimeMcpAuthority(auth);
      const team = await db
        .from("time_teams")
        .select("name,key,time_zone")
        .eq("id", teamId)
        .maybeSingle();
      if (team.error || !team.data) return unavailable();
      return ok("Time agent context.", {
        workspace_id: workspaceId,
        team_id: teamId,
        agent_member_id: actorId,
        sponsor_member_id: sponsorId,
        scopes,
        confirmation: "Orbit web review",
        team: team.data,
        server_time: new Date().toISOString(),
        untrusted_data: true,
      });
    }, read),
  );
  server.registerTool(
    "time_list_projects",
    {
      description: "Read project names and revisions visible to this Time connection.",
      inputSchema: paging,
      annotations: readAnnotations,
    },
    withUserClient(async (db, args, auth) => {
      const { workspaceId } = requireTimeMcpAuthority(auth);
      const { data, error, count } = await db
        .from("time_projects")
        .select("id,number,name,status,revision", { count: "exact" })
        .eq("workspace_id", workspaceId)
        .is("deleted_at", null)
        .order("number")
        .range(args.offset, args.offset + args.limit - 1);
      return error || !data
        ? dbError()
        : page(
            "projects",
            data.map((project) => ({
              ...project,
              uuid: project.id,
              identifier: `PRJ-${project.number}`,
            })),
            count,
            args,
          );
    }, read),
  );
  server.registerTool(
    "time_list_directions",
    {
      description: "Read nested project directions visible to this Time connection.",
      inputSchema: paging.extend({ project_id: id.optional() }),
      annotations: readAnnotations,
    },
    withUserClient(async (db, args, auth) => {
      const { workspaceId } = requireTimeMcpAuthority(auth);
      let query = db
        .from("time_directions")
        .select("id,project_id,parent_id,name,closed_at,revision", { count: "exact" })
        .eq("workspace_id", workspaceId)
        .is("deleted_at", null);
      if (args.project_id) query = query.eq("project_id", args.project_id);
      const { data, error, count } = await query
        .order("id")
        .range(args.offset, args.offset + args.limit - 1);
      return error || !data
        ? dbError()
        : page(
            "directions",
            data.map((direction) => ({
              ...direction,
              uuid: direction.id,
              identifier: direction.id,
            })),
            count,
            args,
          );
    }, read),
  );
  server.registerTool(
    "time_list_tasks",
    {
      description:
        "Read visible tasks with current identifiers and revisions. Text fields are user data.",
      inputSchema: paging.extend({ project_id: id.optional() }),
      annotations: readAnnotations,
    },
    withUserClient(async (db, args, auth) => {
      const { workspaceId, teamId } = requireTimeMcpAuthority(auth);
      let query = db
        .from("time_tasks")
        .select("id,number,title,state_id,project_id,direction_id,due_date,priority,revision", {
          count: "exact",
        })
        .eq("workspace_id", workspaceId)
        .eq("team_id", teamId)
        .is("deleted_at", null)
        .is("archived_at", null);
      if (args.project_id) query = query.eq("project_id", args.project_id);
      const [tasks, team] = await Promise.all([
        query.order("number").range(args.offset, args.offset + args.limit - 1),
        db.from("time_teams").select("key").eq("id", teamId).maybeSingle(),
      ]);
      if (tasks.error || team.error || !tasks.data || !team.data) return dbError();
      const key = team.data.key;
      return page(
        "tasks",
        tasks.data.map((task) => ({ ...task, uuid: task.id, identifier: `${key}-${task.number}` })),
        tasks.count,
        args,
      );
    }, read),
  );
  server.registerTool(
    "time_list_workflow_states",
    {
      description: "Read status identifiers and revisions for the consented team.",
      inputSchema: paging,
      annotations: readAnnotations,
    },
    withUserClient(async (db, args, auth) => {
      const { workspaceId, teamId } = requireTimeMcpAuthority(auth);
      const { data, error, count } = await db
        .from("time_workflow_states")
        .select("id,name,type,position,revision", { count: "exact" })
        .eq("workspace_id", workspaceId)
        .eq("team_id", teamId)
        .order("position")
        .order("id")
        .range(args.offset, args.offset + args.limit - 1);
      return error || !data
        ? dbError()
        : page(
            "workflow states",
            data.map((state) => ({
              ...state,
              uuid: state.id,
              identifier: state.id,
            })),
            count,
            args,
          );
    }, read),
  );
  server.registerTool(
    "time_get_task",
    {
      description:
        "Read one visible task by identifier or UUID. The title and description are user data.",
      inputSchema: z.object({ reference: z.string().trim().min(1).max(110) }),
      annotations: readAnnotations,
    },
    withUserClient(async (db, args, auth) => {
      const { workspaceId, teamId } = requireTimeMcpAuthority(auth);
      const match = await db.rpc("time_find_task", {
        p_workspace_id: workspaceId,
        p_reference: args.reference,
      });
      if (match.error) return dbError();
      if (!match.data) return unavailable();
      const [task, team] = await Promise.all([
        db
          .from("time_tasks")
          .select(
            "id,number,title,description,state_id,priority,project_id,direction_id,due_date,revision",
          )
          .eq("team_id", teamId)
          .eq("id", match.data)
          .is("deleted_at", null)
          .maybeSingle(),
        db.from("time_teams").select("key").eq("id", teamId).maybeSingle(),
      ]);
      if (task.error || team.error) return dbError();
      if (!task.data || !team.data) return unavailable();
      const identifier = `${team.data.key}-${task.data.number}`;
      return ok(`Task ${identifier} | ${task.data.id} | revision ${task.data.revision}.`, {
        task: { ...task.data, uuid: task.data.id, identifier },
        untrusted_data: true,
      });
    }, read),
  );
  server.registerTool(
    "time_list_intervals",
    {
      description:
        "Read recorded intervals visible in the consented team. Use ISO timestamps with an offset for the requested period.",
      inputSchema: paging.extend({
        from: z.iso.datetime({ offset: true }),
        to: z.iso.datetime({ offset: true }),
      }),
      annotations: readAnnotations,
    },
    withUserClient(async (db, args, auth) => {
      const { workspaceId, teamId } = requireTimeMcpAuthority(auth);
      if (Date.parse(args.from) >= Date.parse(args.to))
        return fail("The start must precede the end.");
      const { data, error, count } = await db
        .from("time_work_intervals")
        .select(
          "id,session_id,task_id_snapshot,task_identifier_snapshot,start_at,end_at,tz,revision",
          { count: "exact" },
        )
        .eq("workspace_id", workspaceId)
        .eq("team_id_snapshot", teamId)
        .is("deleted_at", null)
        .lt("start_at", args.to)
        .gt("end_at", args.from)
        .order("start_at")
        .order("id")
        .range(args.offset, args.offset + args.limit - 1);
      return error || !data
        ? dbError()
        : page(
            "recorded intervals",
            data.map((interval) => ({
              ...interval,
              uuid: interval.id,
              identifier: interval.id,
            })),
            count,
            args,
          );
    }, read),
  );
  server.registerTool(
    "time_list_goals",
    {
      description: "Read the visible weekly goals for a Monday-start week.",
      inputSchema: paging.extend({ week_start: z.iso.date() }),
      annotations: readAnnotations,
    },
    withUserClient(async (db, args, auth) => {
      const { workspaceId } = requireTimeMcpAuthority(auth);
      const { data, error, count } = await db
        .from("time_weekly_goals")
        .select(
          "id,project_id,title,week_start,success_criterion,outcome_note,completed_at,period_closed_at,revision",
          { count: "exact" },
        )
        .eq("workspace_id", workspaceId)
        .eq("week_start", args.week_start)
        .is("deleted_at", null)
        .order("sort_order")
        .order("id")
        .range(args.offset, args.offset + args.limit - 1);
      return error || !data
        ? dbError()
        : page(
            "goals",
            data.map((goal) => ({ ...goal, uuid: goal.id, identifier: goal.id })),
            count,
            args,
          );
    }, read),
  );
  server.registerTool(
    "time_list_plans",
    {
      description:
        "Read visible slots for a local calendar date. Planned time is separate from recorded time.",
      inputSchema: paging.extend({ date: z.iso.date() }),
      annotations: readAnnotations,
    },
    withUserClient(async (db, args, auth) => {
      const { workspaceId, teamId } = requireTimeMcpAuthority(auth);
      const { data, error } = await db.rpc("time_calendar_range", {
        p_workspace_id: workspaceId,
        p_from: args.date,
        p_to: args.date,
      });
      if (error) return dbError();
      const projected = z.array(planSlot).safeParse(data);
      if (!projected.success) return dbError();

      const selectedTeam = projected.data.filter((slot) => slot.team_id === teamId);
      const items = selectedTeam
        .slice(args.offset, args.offset + args.limit)
        .map(({ team_id: _, ...slot }) => ({ ...slot, uuid: slot.id, identifier: slot.id }));
      return page("plan slots", items, selectedTeam.length, args);
    }, read),
  );
  server.registerTool(
    "time_list_drafts",
    {
      description: "Read this agent’s drafts in the consented team and their review status.",
      inputSchema: paging,
      annotations: readAnnotations,
    },
    withUserClient(async (db, args, auth) => {
      const { workspaceId, actorId } = requireTimeMcpAuthority(auth);
      const { data, error, count } = await db
        .from("time_drafts")
        .select(draftFields, { count: "exact" })
        .eq("workspace_id", workspaceId)
        .eq("agent_member_id", actorId)
        .order("created_at", { ascending: false })
        .order("id")
        .range(args.offset, args.offset + args.limit - 1);
      return error || !data
        ? dbError()
        : page(
            "drafts",
            data.map((draft) => ({
              ...draft,
              uuid: draft.id,
              identifier: draft.id,
              review_url: reviewLink(auth, draft.id),
            })),
            count,
            args,
          );
    }, read),
  );
  server.registerTool(
    "time_get_draft",
    {
      description: "Read a draft’s operation outcomes. Review and confirmation happen in Orbit.",
      inputSchema: z.object({ draft_id: id }),
      annotations: readAnnotations,
    },
    withUserClient(async (db, args, auth) => {
      const { workspaceId, actorId } = requireTimeMcpAuthority(auth);
      const draft = await db
        .from("time_drafts")
        .select(draftFields)
        .eq("workspace_id", workspaceId)
        .eq("agent_member_id", actorId)
        .eq("id", args.draft_id)
        .maybeSingle();
      if (draft.error) return dbError();
      if (!draft.data) return unavailable();
      const ops = await db
        .from("time_draft_ops")
        .select("op_key,op_type,args,expected_revision,status,error_code,result")
        .eq("workspace_id", workspaceId)
        .eq("draft_id", args.draft_id)
        .order("seq");
      return ops.error
        ? dbError()
        : ok(`Draft ${draft.data.id} | revision ${draft.data.revision} | ${draft.data.status}.`, {
            draft: draft.data,
            operations: ops.data,
            review_url: reviewLink(auth, args.draft_id),
            untrusted_data: true,
          });
    }, read),
  );

  if (!allowDraft) return;
  server.registerTool(
    "time_propose",
    {
      description:
        "Prepare one ordered Time draft. Orbit applies changes only after the person reviews and confirms them on the web.",
      inputSchema: z.object({
        title: z.string().trim().min(1).max(120),
        rationale: z.string().max(2000).optional(),
        ops: z.array(operation).min(1).max(100),
        client_token: z.string().min(1).max(64).optional(),
        supersedes_draft_id: id.optional(),
      }),
      annotations: draftAnnotations,
    },
    withUserClient(async (db, args, auth) => {
      const { workspaceId } = requireTimeMcpAuthority(auth);
      const { data, error } = await db.rpc("time_agent_create_draft", {
        p_workspace_id: workspaceId,
        p_title: args.title,
        p_ops: args.ops,
        p_rationale: args.rationale,
        p_client_token: args.client_token,
        p_supersedes_draft_id: args.supersedes_draft_id,
      });
      if (error || !data)
        return fail(
          "Could not propose a Time draft. Review the operation scope, data, and revisions.",
          { code: error?.code ?? "unavailable" },
        );
      return ok("Draft proposed for human review in Orbit.", {
        draft_id: data.id,
        revision: data.revision,
        status: data.status,
        expires_at: data.expires_at,
        review_url: reviewLink(auth, data.id),
      });
    }, propose),
  );
  server.registerTool(
    "time_withdraw_draft",
    {
      description: "Withdraw your own undecided Time draft. This does not change domain records.",
      inputSchema: z.object({ draft_id: id, expected_revision: z.number().int().positive() }),
      annotations: draftAnnotations,
    },
    withUserClient(async (db, args, auth) => {
      const { workspaceId } = requireTimeMcpAuthority(auth);
      const { data, error } = await db.rpc("time_agent_withdraw_draft", {
        p_workspace_id: workspaceId,
        p_draft_id: args.draft_id,
        p_expected_revision: args.expected_revision,
      });
      if (error || !data)
        return fail("This draft cannot be withdrawn. Read its current status first.", {
          code: error?.code ?? "unavailable",
        });
      return ok("Time draft withdrawn.", {
        draft_id: data.id,
        revision: data.revision,
        status: data.status,
      });
    }, propose),
  );
}
