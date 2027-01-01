import { NextResponse } from "next/server";
import { buildErrorRedirectUrl, buildSuccessRedirectUrl } from "@/lib/mcp/authorize-request";
import {
  getOAuthSigningSecret,
  hasTimeMcpScope,
  isMcpServerEnabled,
  isTimeMcpEnabled,
  isTimeMcpScopeSet,
} from "@/lib/mcp/config";
import { verifyConsentToken } from "@/lib/mcp/crypto";
import { createAuthorizationCode, getClient } from "@/lib/mcp/oauth-store";
import { createServerSupabaseClient } from "@/lib/supabase-server";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";

/**
 * Receives the consent form submission and, on approval, mints the
 * authorization code the client will exchange for tokens.
 *
 * Two independent checks gate this:
 *  1. The Supabase session cookie must identify a signed-in user -- the code is
 *     bound to *that* user, never to whatever the form claims.
 *  2. The consent token must verify against the posted parameters, proving the
 *     user approved these exact values and not edited ones.
 */
export async function POST(request: Request) {
  if (!isMcpServerEnabled()) {
    return new Response("Not Found", { status: 404 });
  }

  const form = await request.formData();
  const field = (name: string): string | null => {
    const value = form.get(name);
    return typeof value === "string" ? value : null;
  };

  const clientId = field("client_id");
  const redirectUri = field("redirect_uri");
  const scope = field("scope");
  const codeChallenge = field("code_challenge");
  const consentToken = field("consent_token");
  const state = field("state");
  const resource = field("resource");
  const decision = field("decision");
  const teams = field("time_team_options") ?? "";
  const selectedTeam = field("time_team_id");

  if (!clientId || !redirectUri || !scope || !codeChallenge || !consentToken) {
    return new Response("Malformed consent submission.", { status: 400 });
  }

  // Re-validate the client and the redirect target from storage rather than
  // trusting the form, so a tampered redirect_uri cannot leak a code.
  const client = await getClient(clientId);
  if (!client || !client.redirect_uris.includes(redirectUri)) {
    return new Response("This connection request is no longer valid.", { status: 400 });
  }

  const time = hasTimeMcpScope(scope);
  if (time && (!isTimeMcpEnabled() || !isTimeMcpScopeSet(scope) || !teams)) {
    return new Response("Time consent is unavailable.", { status: 400 });
  }
  const timeSupabase = time ? await createServerSupabaseClient() : null;
  const timeUser = timeSupabase ? (await timeSupabase.auth.getUser()).data.user : null;
  if (time && !timeUser) return new Response("You are not signed in.", { status: 401 });
  const consentValid = verifyConsentToken(
    consentToken,
    {
      clientId,
      redirectUri,
      scope,
      state,
      codeChallenge,
      resource,
      ...(timeUser && teams ? { timeConsent: { userId: timeUser.id, teams } } : {}),
    },
    getOAuthSigningSecret(),
  );
  if (!consentValid) {
    return new Response(
      "This consent request has expired or was modified. Start the connection again.",
      { status: 400 },
    );
  }

  if (decision !== "approve") {
    return NextResponse.redirect(
      buildErrorRedirectUrl(redirectUri, "access_denied", "The user denied the request.", state),
      { status: 303 },
    );
  }

  const supabase = timeSupabase ?? (await createServerSupabaseClient());
  const user = timeUser ?? (await supabase.auth.getUser()).data.user;

  if (!user?.email) {
    return new Response("You are not signed in. Sign in and start the connection again.", {
      status: 401,
    });
  }
  if (time) {
    const available =
      selectedTeam && teams.split(",").includes(selectedTeam)
        ? await supabase.rpc("time_mcp_consent_teams")
        : null;
    if (available?.error || !available?.data?.some((team) => team.team_id === selectedTeam)) {
      return new Response("Choose a team you can still access.", { status: 400 });
    }
  }

  const code = await createAuthorizationCode({
    clientId,
    authUserId: user.id,
    userEmail: user.email,
    redirectUri,
    scope,
    codeChallenge,
    resource,
    ...(time && selectedTeam ? { timeConsentTeamId: selectedTeam } : {}),
  });

  // 303 so the browser follows with GET after the form POST.
  return NextResponse.redirect(buildSuccessRedirectUrl(redirectUri, code, state), { status: 303 });
}
