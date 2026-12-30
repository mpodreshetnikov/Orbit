import { ACCESS_TOKEN_TTL_SECONDS, isTimeMcpScopeSet } from "./config";
import { generateToken, sha256Hex } from "./crypto";
import { getOAuthAdminClient, type IssuedTokens } from "./oauth-store";

type TimeGrantResult =
  | { kind: "issued"; tokens: IssuedTokens }
  | { kind: "unavailable" | "replayed" };

export async function issueTimeMcpGrant(
  source: { codeId: string } | { previousId: string },
  client = getOAuthAdminClient(),
): Promise<TimeGrantResult> {
  const accessToken = generateToken();
  const refreshToken = generateToken();
  const { data, error } = await client.rpc("time_mcp_issue_grant", {
    p_access_hash: sha256Hex(accessToken),
    p_refresh_hash: sha256Hex(refreshToken),
    ...("codeId" in source ? { p_code_id: source.codeId } : { p_rotated_from: source.previousId }),
  });
  if (error?.code === "PT409") return { kind: "replayed" };
  const grant = Array.isArray(data) ? data[0] : undefined;
  if (error || !grant) return { kind: "unavailable" };
  const { scope, grant_id: grantId } = grant;
  if (typeof scope !== "string" || !isTimeMcpScopeSet(scope) || typeof grantId !== "string") {
    return { kind: "unavailable" };
  }
  return {
    kind: "issued",
    tokens: {
      accessToken,
      refreshToken,
      expiresInSeconds: ACCESS_TOKEN_TTL_SECONDS,
      scope,
      grantId,
    },
  };
}
