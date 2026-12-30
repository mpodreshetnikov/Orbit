const { spawnSync } = require("node:child_process");
const { createClient } = require("@supabase/supabase-js");

const OWNER_EMAIL = "e2e-time-owner@example.test";
const UUID = /^[a-f0-9]{8}-(?:[a-f0-9]{4}-){3}[a-f0-9]{12}$/i;
const AUTH_OPTIONS = { auth: { persistSession: false, autoRefreshToken: false } };

function shouldSeedTimeOwner(env) {
  if (env.E2E_SEED_TIME_OWNER !== "1") return false;
  if (
    env.CI !== "true" ||
    env.GITHUB_ACTIONS !== "true" ||
    env.RUNNER_ENVIRONMENT !== "github-hosted" ||
    env.GITHUB_JOB !== "quality-gates"
  ) {
    throw new Error("The Time owner fixture requires the GitHub-hosted Quality Gates job");
  }
  return true;
}

function isLocalHttp(value) {
  const url = URL.canParse(value ?? "") && new URL(value);
  return (
    url &&
    url.protocol === "http:" &&
    ["127.0.0.1", "localhost"].includes(url.hostname) &&
    !url.username &&
    !url.password
  );
}

async function seedTimeOwner(vars, projectId, options = {}) {
  const { env = process.env, connect = createClient, spawn = spawnSync } = options;
  if (!shouldSeedTimeOwner(env)) return;
  if (
    !projectId ||
    !/^[a-z0-9_-]+$/i.test(projectId) ||
    !isLocalHttp(vars.API_URL) ||
    !isLocalHttp(env.E2E_BASE_URL) ||
    !vars.ANON_KEY ||
    !vars.SERVICE_ROLE_KEY ||
    env.NEXT_PUBLIC_SUPABASE_URL !== vars.API_URL ||
    env.NEXT_PUBLIC_SUPABASE_ANON_KEY !== vars.ANON_KEY ||
    env.SUPABASE_SERVICE_ROLE_KEY !== vars.SERVICE_ROLE_KEY ||
    (env.E2E_TIME_OWNER_EMAIL && env.E2E_TIME_OWNER_EMAIL !== OWNER_EMAIL)
  ) {
    throw new Error("The Time owner fixture requires the local E2E stack and its own credentials");
  }

  const admin = connect(vars.API_URL, vars.SERVICE_ROLE_KEY, AUTH_OPTIONS);
  const { error: createError } = await admin.auth.admin.createUser({
    email: OWNER_EMAIL,
    email_confirm: true,
  });
  if (createError && !["email_exists", "user_already_exists"].includes(createError.code)) {
    throw new Error("Could not create the synthetic Time owner in local Auth");
  }

  const auth = connect(vars.API_URL, vars.ANON_KEY, AUTH_OPTIONS).auth;
  const { data: link, error: linkError } = await admin.auth.admin.generateLink({
    type: "magiclink",
    email: OWNER_EMAIL,
  });
  if (linkError || !link.properties?.hashed_token) {
    throw new Error("Could not create the synthetic Time owner's local sign-in link");
  }
  const { data: login, error: loginError } = await auth.verifyOtp({
    type: "magiclink",
    token_hash: link.properties.hashed_token,
  });
  const ownerId = login.user?.id;
  if (
    loginError ||
    !login.session ||
    login.user?.email !== OWNER_EMAIL ||
    !UUID.test(ownerId ?? "")
  ) {
    throw new Error("Could not sign in as the synthetic Time owner in local Auth");
  }

  const result = spawn(
    "docker",
    [
      "--host",
      "unix:///var/run/docker.sock",
      "exec",
      "-i",
      "--user",
      "postgres",
      `supabase_db_${projectId}`,
      "psql",
      "-Xq",
      "-v",
      "ON_ERROR_STOP=1",
      "-U",
      "postgres",
      "-d",
      "postgres",
    ],
    {
      encoding: "utf8",
      // The address is fixed, and the subject was checked against UUID before use.
      input: `
DO $$
DECLARE
  owner_email constant text := '${OWNER_EMAIL}';
  owner_id constant uuid := '${ownerId}';
  family_id uuid;
BEGIN
  -- The Auth insert trigger may already have linked a pre-approved address.
  INSERT INTO public.allowed_users (email, auth_user_id) VALUES (owner_email, owner_id)
  ON CONFLICT DO NOTHING;
  UPDATE public.allowed_users SET auth_user_id = owner_id
  WHERE email = owner_email AND auth_user_id IS NULL
    AND NOT EXISTS (SELECT 1 FROM public.allowed_users WHERE auth_user_id = owner_id);

  family_id := public.time_bootstrap_family(owner_email);
  IF NOT EXISTS (
    SELECT 1 FROM public.time_workspaces w
    JOIN public.time_members m ON m.workspace_id = w.id
    JOIN public.time_team_members tm ON tm.member_id = m.id AND tm.team_id = w.default_team_id
    JOIN public.time_teams t ON t.id = tm.team_id AND t.workspace_id = w.id
    JOIN public.allowed_users a ON a.auth_user_id = m.auth_user_id AND a.email = owner_email
    WHERE w.id = family_id AND w.mode = 'family' AND w.deleted_at IS NULL
      AND m.auth_user_id = owner_id AND m.email = owner_email AND m.kind = 'human'
      AND m.role = 'owner' AND m.status = 'active'
      AND t.key = 'TIME' AND t.archived_at IS NULL AND tm.team_role = 'team_admin'
  ) THEN
    RAISE EXCEPTION 'The active Time family does not belong to the E2E fixture';
  END IF;
END $$;
`,
    },
  );
  if (result.status !== 0) {
    throw new Error("Could not bootstrap and verify the synthetic Time owner in local Postgres");
  }
  env.E2E_TIME_OWNER_EMAIL = OWNER_EMAIL;
}

module.exports = { seedTimeOwner, shouldSeedTimeOwner };
