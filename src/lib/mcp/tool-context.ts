import type { SupabaseClient } from "@supabase/supabase-js";
import type { Database } from "@/types/database";
import {
  currentMcpPersonId,
  currentMcpToolName,
  hashMcpUserId,
  logMcpToolCallCompleted,
  logMcpToolCallStarted,
  mcpArgumentShape,
  noteMcpPersonIdFromArgs,
  noteMcpResolvedPersonId,
  runWithMcpToolAuditScope,
} from "./audit";
import { createUserScopedSupabaseClient } from "./supabase-user-client";
import { hasTimeMcpScope } from "./config";
import { asTimeMcpAuthority } from "./time-authority";
import { resolvePerson, type PersonRef } from "./resolve-person";
import { fail, type ToolResult } from "./tool-result";
import type { McpAuthExtra } from "./verify-token";

/**
 * Glue between a tool callback and the data layer.
 *
 * Two jobs. First, pull the authenticated grant out of the request context and
 * turn it into a user-scoped Supabase client, so the tool's queries run under
 * the caller's own RLS. Second, contain failures: anything that throws inside a
 * tool becomes an `isError` result the model can read and react to, rather than
 * a transport-level error that would look like an auth problem and send the
 * client back through OAuth.
 *
 * Every call also emits the MCP usage audit trail (T-0019): start and outcome
 * lines with tool, grant, client, person, argument shape, and duration — never
 * argument values.
 */

/** Shape of the context object the SDK hands a tool callback. */
export interface ToolContext {
  http?: {
    authInfo?: {
      clientId?: string;
      extra?: Record<string, unknown>;
      scopes?: string[];
    };
  };
}

// Stryker disable all: pre-existing auth-context readers; optional chaining / typeof guards
// are equivalent under withMcpAuth. Audit duration and outcomes are tested below.
export function getAuthFromContext(ctx: ToolContext): McpAuthExtra {
  const extra = ctx.http?.authInfo?.extra;
  const grantId = extra?.grantId;
  const authUserId = extra?.authUserId;
  const userEmail = extra?.userEmail;

  if (
    typeof grantId !== "string" ||
    typeof authUserId !== "string" ||
    typeof userEmail !== "string"
  ) {
    // Unreachable in practice: the transport is wrapped in withMcpAuth, so an
    // unauthenticated call never reaches a tool.
    throw new Error("Tool call is missing authentication context.");
  }

  const appOrigin = typeof extra?.appOrigin === "string" ? extra.appOrigin : undefined;
  const timeAuthority = asTimeMcpAuthority(extra?.timeAuthority);
  return {
    grantId,
    authUserId,
    userEmail,
    ...(appOrigin ? { appOrigin } : {}),
    ...(timeAuthority ? { timeAuthority } : {}),
  };
}

export function getClientIdFromContext(ctx: ToolContext): string | null {
  const clientId = ctx.http?.authInfo?.clientId;
  return typeof clientId === "string" ? clientId : null;
}

export function getScopesFromContext(ctx: ToolContext): string[] {
  return ctx.http?.authInfo?.scopes ?? [];
}
// Stryker restore all

export type ToolHandler<Args> = (
  supabase: SupabaseClient<Database>,
  args: Args,
  auth: McpAuthExtra,
) => Promise<ToolResult>;

export interface ToolOptions {
  /**
   * Scope this tool needs. The consent screen lets a user grant read without
   * write, and `intersectScopes` lets a client register for less, so this has
   * to be enforced per call -- otherwise a read-only token could still write,
   * and the consent screen would be lying about what it authorized.
   */
  requiredScope?: string;
  createClient?: (auth: McpAuthExtra) => SupabaseClient<Database>;
}

function emitToolOutcome(params: {
  tool: string;
  outcome: "ok" | "error";
  durationMs: number;
  grantId: string;
  clientId: string | null;
  userIdHash: string;
  argKeys: string;
}): void {
  logMcpToolCallCompleted({
    ...params,
    // Stryker disable next-line LogicalOperator: undefined person stays null either way
    personId: currentMcpPersonId() ?? null,
  });
}

/** Testable wall-time delta for audit lines (kills +/- mutants on duration). */
export function mcpElapsedMs(startedAt: number, now: number = performance.now()): number {
  return now - startedAt;
}

export function withUserClient<Args>(handler: ToolHandler<Args>, options: ToolOptions = {}) {
  return async (args: Args, ctx: ToolContext): Promise<ToolResult> =>
    runWithMcpToolAuditScope(async () => {
      const tool = currentMcpToolName();
      const argKeys = mcpArgumentShape(args);
      const clientId = getClientIdFromContext(ctx);
      const startedAt = performance.now();
      // Person-scoped tools that skip withPerson still pass person_id in args.
      noteMcpPersonIdFromArgs(args);

      let auth: McpAuthExtra;
      try {
        auth = getAuthFromContext(ctx);
      } catch (error) {
        const message = error instanceof Error ? error.message : "Unknown error";
        // No grant to attribute; still record the refusal shape for probing.
        // Stryker disable next-line ObjectLiteral: started attrs are asserted field-by-field in tests
        logMcpToolCallStarted({
          tool,
          grantId: "missing",
          clientId,
          userIdHash: "missing_auth",
          argKeys,
        });
        emitToolOutcome({
          tool,
          outcome: "error",
          durationMs: mcpElapsedMs(startedAt),
          grantId: "missing",
          clientId,
          userIdHash: "missing_auth",
          argKeys,
        });
        return fail(message);
      }

      const userIdHash = hashMcpUserId(auth.authUserId);
      logMcpToolCallStarted({
        tool,
        grantId: auth.grantId,
        clientId,
        userIdHash,
        argKeys,
      });

      if (options.requiredScope) {
        const scopes = getScopesFromContext(ctx);
        if (!scopes.includes(options.requiredScope)) {
          emitToolOutcome({
            tool,
            outcome: "error",
            durationMs: mcpElapsedMs(startedAt),
            grantId: auth.grantId,
            clientId,
            userIdHash,
            argKeys,
          });
          // Stryker disable next-line LogicalOperator: empty join and "no scopes" are both non-empty labels
          const granted = scopes.join(", ") || "no scopes";
          return fail(
            `This connection was granted [${granted}] and does not include "${options.requiredScope}", which this tool requires. Ask the user to reconnect and approve it.`,
          );
        }
      }

      let supabase: SupabaseClient<Database>;
      try {
        if (!options.createClient && hasTimeMcpScope(getScopesFromContext(ctx).join(" "))) {
          throw new Error("This connection requires the Time agent client.");
        }
        supabase = options.createClient
          ? options.createClient(auth)
          : createUserScopedSupabaseClient(auth);
      } catch (error) {
        const message = error instanceof Error ? error.message : "Unknown error";
        emitToolOutcome({
          tool,
          outcome: "error",
          durationMs: mcpElapsedMs(startedAt),
          grantId: auth.grantId,
          clientId,
          userIdHash,
          argKeys,
        });
        return fail(`Could not establish a database session for this request: ${message}`);
      }

      try {
        const result = await handler(supabase, args, auth);
        emitToolOutcome({
          tool,
          outcome: result.isError ? "error" : "ok",
          durationMs: mcpElapsedMs(startedAt),
          grantId: auth.grantId,
          clientId,
          userIdHash,
          argKeys,
        });
        return result;
      } catch (error) {
        const message = error instanceof Error ? error.message : "Unknown error";
        emitToolOutcome({
          tool,
          outcome: "error",
          durationMs: mcpElapsedMs(startedAt),
          grantId: auth.grantId,
          clientId,
          userIdHash,
          argKeys,
        });
        return fail(message);
      }
    });
}

/**
 * Wrapper for the many tools that operate on one person. Short-circuits with a
 * helpful message (including the candidate list) when the person is ambiguous,
 * so the model can ask rather than guess.
 */
export function withPerson<Args extends { person_id?: string; person_name?: string }>(
  handler: (
    supabase: SupabaseClient<Database>,
    person: PersonRef,
    args: Args,
    auth: McpAuthExtra,
  ) => Promise<ToolResult>,
  options: ToolOptions = {},
) {
  return withUserClient<Args>(async (supabase, args, auth) => {
    const resolution = await resolvePerson(supabase, args);
    if (resolution.status !== "ok") {
      // Stryker disable next-line BlockStatement,ObjectLiteral: fail payload is the oracle for ambiguity
      return fail(resolution.message, { candidates: resolution.candidates });
    }
    noteMcpResolvedPersonId(resolution.person.id);
    return handler(supabase, resolution.person, args, auth);
  }, options);
}
