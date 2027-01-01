import { createClient, type SupabaseClient } from "@supabase/supabase-js";
import type { Database } from "@/types/database";
import {
  getSupabaseAnonKey,
  getSupabaseJwtSecret,
  getSupabaseUrl,
  isTimeMcpEnabled,
  isTimeMcpScopeSet,
} from "./config";
import { mintSupabaseUserJwt } from "./crypto";
import { getOAuthAdminClient } from "./oauth-store";
import type { McpAuthExtra, McpAuthInfo } from "./verify-token";

export type TimeMcpAuthority = {
  workspaceId: string;
  actorId: string;
  teamId: string;
  sponsorId: string;
  scopes: string[];
};

// Resolves only the bridge for an already verified OAuth bearer. All Time
// business reads and draft RPCs use the scoped agent client below.
export async function resolveTimeMcpAuthority(
  auth: McpAuthInfo,
  client?: ReturnType<typeof getOAuthAdminClient>,
): Promise<TimeMcpAuthority | null> {
  if (!isTimeMcpEnabled() || !isTimeMcpScopeSet(auth.scopes.join(" "))) return null;
  const { data, error } = await (client ?? getOAuthAdminClient()).rpc("time_mcp_resolve_grant", {
    p_grant_id: auth.extra.grantId,
    p_auth_user_id: auth.extra.authUserId,
    p_client_id: auth.clientId,
  });
  if (error) throw new Error("Time access verification is unavailable.");
  const row = Array.isArray(data) ? data[0] : undefined;
  if (!row || !Array.isArray(row.scopes)) return null;
  const scopes = auth.scopes.filter((scope) => row.scopes.includes(scope));
  return (
    asTimeMcpAuthority({
      workspaceId: row.workspace_id,
      actorId: row.agent_member_id,
      teamId: row.team_id,
      sponsorId: row.sponsor_member_id,
      scopes,
    }) ?? null
  );
}

export function asTimeMcpAuthority(value: unknown): TimeMcpAuthority | undefined {
  if (!value || typeof value !== "object") return undefined;
  const grant = value as Partial<TimeMcpAuthority>;
  if (
    typeof grant.workspaceId !== "string" ||
    typeof grant.actorId !== "string" ||
    typeof grant.teamId !== "string" ||
    typeof grant.sponsorId !== "string" ||
    !Array.isArray(grant.scopes) ||
    !isTimeMcpScopeSet(grant.scopes.join(" "))
  )
    return undefined;
  return grant as TimeMcpAuthority;
}

export function requireTimeMcpAuthority(auth: McpAuthExtra): TimeMcpAuthority {
  const grant = asTimeMcpAuthority(auth.timeAuthority);
  if (!isTimeMcpEnabled() || !grant) throw new Error("Time access is unavailable.");
  return grant;
}

export function createTimeMcpAgentClient(auth: McpAuthExtra): SupabaseClient<Database> {
  const authority = requireTimeMcpAuthority(auth);
  const url = getSupabaseUrl();
  const token = mintSupabaseUserJwt({
    userId: auth.authUserId,
    email: auth.userEmail,
    supabaseUrl: url,
    secret: getSupabaseJwtSecret(),
    timeAgent: { actorId: authority.actorId, grantId: auth.grantId, scopes: authority.scopes },
  });
  return createClient<Database>(url, getSupabaseAnonKey(), {
    global: { headers: { Authorization: `Bearer ${token}` } },
    auth: { persistSession: false, autoRefreshToken: false },
  });
}
