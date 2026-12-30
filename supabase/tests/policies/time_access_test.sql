BEGIN;
SELECT no_plan();

-- All identities are local to this transaction. Derive stable, distinct IDs
-- for auth accounts, members, teams and workspaces to make the fixtures legible.
CREATE FUNCTION pg_temp.tid(label text) RETURNS uuid LANGUAGE sql IMMUTABLE AS $$
  SELECT md5('time-access-test-' || label)::uuid
$$;
CREATE FUNCTION pg_temp.sign_in(who text, extra jsonb DEFAULT '{}')
RETURNS void LANGUAGE sql AS $$
  SELECT set_config('request.jwt.claims', (jsonb_build_object(
    'sub', pg_temp.tid('user-' || who), 'email', 'time-' || who || '@example.test',
    'role', 'authenticated') || extra)::text, true)
$$;

SELECT has_table('public', 'time_workspaces', 'Workspaces exist');
SELECT has_table('public', 'time_members', 'Membership is independent from the allowlist');
SELECT has_function('public', 'time_current_member', ARRAY['uuid']);
SELECT has_function('public', 'time_has_team_role', ARRAY['uuid','text']);

SELECT ok(c.relrowsecurity
          AND NOT has_table_privilege('authenticated', c.oid, 'INSERT,UPDATE,DELETE,TRUNCATE')
          AND NOT has_table_privilege('anon', c.oid, 'SELECT,INSERT,UPDATE,DELETE,TRUNCATE'),
          c.relname || ' enforces RLS, no anonymous access or direct client writes')
FROM pg_class c WHERE c.relnamespace = 'public'::regnamespace
  AND c.relname IN ('time_workspaces', 'time_teams', 'time_members', 'time_team_members',
                    'time_team_key_history', 'time_audit_events', 'time_member_settings', 'time_agent_grants')
ORDER BY c.relname;

SELECT ok(NOT has_table_privilege('authenticated', 'public.time_agent_grants', 'SELECT'),
  'clients cannot read grant bindings');
SELECT ok(NOT has_function_privilege('anon', 'public.time_current_member(uuid)', 'EXECUTE'),
  'anonymous calls are denied even before actor resolution');

INSERT INTO auth.users (id, email, aud, role)
SELECT pg_temp.tid('user-' || n), 'time-' || n || '@example.test', 'authenticated', 'authenticated'
FROM unnest(ARRAY['owner','admin','member','guest','outside','inactive','removed']) AS n;
INSERT INTO public.allowed_users (auth_user_id, email)
SELECT id, email FROM auth.users
WHERE email IN ('time-owner@example.test','time-admin@example.test','time-member@example.test',
                'time-guest@example.test','time-outside@example.test','time-inactive@example.test');

INSERT INTO public.time_workspaces (id, name, slug, mode, guest_access_enabled, auto_join_all_teams)
VALUES (pg_temp.tid('ws'), 'Main', 'test-access-main', 'organization', true, false),
       (pg_temp.tid('away'), 'Other', 'test-access-away', 'organization', false, false);
INSERT INTO public.time_members (id, workspace_id, auth_user_id, email, display_name, handle, role, status)
SELECT pg_temp.tid(n), pg_temp.tid('ws'), pg_temp.tid('user-' || n), 'time-' || n || '@example.test',
       n, n, CASE WHEN n IN ('inactive','removed') THEN 'member' ELSE n END,
       CASE WHEN n = 'inactive' THEN 'deactivated' ELSE 'active' END
FROM unnest(ARRAY['owner','admin','member','guest','inactive','removed']) AS n;
INSERT INTO public.time_teams (id, workspace_id, name, key, is_private)
VALUES (pg_temp.tid('home'), pg_temp.tid('ws'), 'Home', 'HOME', false),
       (pg_temp.tid('work'), pg_temp.tid('ws'), 'Work', 'WORK', false),
       (pg_temp.tid('private'), pg_temp.tid('ws'), 'Secret', 'PRIV', true),
       (pg_temp.tid('other'), pg_temp.tid('away'), 'Other', 'HOME', false);
INSERT INTO public.time_team_key_history(workspace_id, team_id, key)
SELECT workspace_id, id, key FROM public.time_teams WHERE workspace_id IN (pg_temp.tid('ws'), pg_temp.tid('away'));
INSERT INTO public.time_team_members (workspace_id, team_id, member_id, team_role)
SELECT pg_temp.tid('ws'), pg_temp.tid('home'), pg_temp.tid(n),
       CASE WHEN n = 'member' THEN 'team_admin' ELSE 'member' END
FROM unnest(ARRAY['owner','member','guest','inactive','removed']) AS n;
INSERT INTO public.time_member_settings(workspace_id, member_id)
SELECT workspace_id, id FROM public.time_members WHERE workspace_id = pg_temp.tid('ws');
INSERT INTO public.time_audit_events(workspace_id, actor_kind, via, action, target_type)
VALUES (pg_temp.tid('ws'), 'system', 'db', 'workspace.created', 'workspace');

SELECT throws_ok($$ INSERT INTO public.time_team_members(workspace_id, team_id, member_id)
  VALUES (pg_temp.tid('away'), pg_temp.tid('other'), pg_temp.tid('owner')) $$,
  '23503', NULL, 'workspace IDs cannot be mixed in membership rows');
SELECT throws_ok($$ UPDATE public.time_workspaces SET default_team_id = pg_temp.tid('other')
  WHERE id = pg_temp.tid('ws') $$, '23503', NULL, 'default team must belong to workspace');
SELECT throws_ok($$ UPDATE public.time_teams SET key = 'ADR' WHERE id = pg_temp.tid('work') $$,
  '23514', NULL, 'reserved team keys are rejected');
UPDATE public.time_teams SET parent_team_id = pg_temp.tid('work') WHERE id = pg_temp.tid('home');
SELECT throws_ok($$ UPDATE public.time_teams SET parent_team_id = pg_temp.tid('home')
  WHERE id = pg_temp.tid('work') $$, '23514', 'Team hierarchy cannot contain a cycle', 'no hierarchy cycles');
SELECT is((SELECT revision FROM public.time_teams WHERE id = pg_temp.tid('home')), 2,
  'a successful update increments revision once');
SELECT throws_ok($$ UPDATE public.time_members SET role = 'admin' WHERE id = pg_temp.tid('owner') $$,
  '23514', 'Cannot remove the last active owner', 'cannot demote last owner');
SELECT throws_ok($$ DELETE FROM public.time_members WHERE id = pg_temp.tid('owner') $$,
  '23514', 'Cannot remove the last active owner', 'cannot delete last owner');
SELECT throws_ok($$ UPDATE public.time_members SET status = 'deactivated' WHERE id = pg_temp.tid('owner') $$,
  '23514', 'Cannot remove the last active owner', 'cannot deactivate last owner');
INSERT INTO public.persons(id, name, kind) VALUES (pg_temp.tid('pet'), 'Kitten', 'pet');
SELECT throws_ok($$ UPDATE public.time_members SET person_id = pg_temp.tid('pet')
  WHERE id = pg_temp.tid('member') $$, '23514', 'Only a person can be linked to a human member', 'no pet links');
SELECT throws_ok($$ UPDATE public.time_audit_events SET action='changed' WHERE workspace_id = pg_temp.tid('ws') $$,
  '42501', 'Time access events are append-only', 'audit history cannot be changed');
SELECT throws_ok($$ DELETE FROM public.time_audit_events WHERE workspace_id = pg_temp.tid('ws') $$,
  '42501', 'Time access events are append-only', 'audit history cannot be erased');

-- An active OAuth client and grant still require the matching signed identity,
-- a live Time grant, and both the sponsor and agent on the requested team.
INSERT INTO public.mcp_oauth_clients(client_id, redirect_uris)
VALUES ('test-time-client', ARRAY['https://example.test/callback']);
INSERT INTO public.mcp_oauth_grants(id, client_id, auth_user_id, user_email, scope,
    access_token_hash, access_token_expires_at)
VALUES (pg_temp.tid('grant'), 'test-time-client', pg_temp.tid('user-owner'),
    'time-owner@example.test', 'time:read', 'time-access-fixture', now() + interval '1 hour');
INSERT INTO public.time_members(id, workspace_id, display_name, handle, kind, role, origin, agent_client_id, sponsor_member_id)
VALUES (pg_temp.tid('agent'), pg_temp.tid('ws'), 'Assistant', 'assistant', 'agent', 'agent',
        'agent', 'test-time-client', pg_temp.tid('owner'));
INSERT INTO public.time_agent_grants(grant_id, workspace_id, agent_member_id, sponsor_member_id,
                                     scopes, registered_by_member_id)
VALUES (pg_temp.tid('grant'), pg_temp.tid('ws'), pg_temp.tid('agent'), pg_temp.tid('owner'),
        ARRAY['time:read'], pg_temp.tid('owner'));
INSERT INTO public.time_team_members(workspace_id, team_id, member_id)
SELECT pg_temp.tid('ws'), pg_temp.tid(n), pg_temp.tid('agent') FROM unnest(ARRAY['home','work']) AS n;

SET LOCAL ROLE authenticated;
SELECT pg_temp.sign_in('outside');
SELECT ok(public.time_family_gate() AND NOT public.time_is_member(pg_temp.tid('ws')),
  'a person can sign in to Orbit without access to Time');
SELECT is((SELECT count(*) FROM (
  SELECT id FROM public.time_workspaces UNION ALL SELECT id FROM public.time_teams
  UNION ALL SELECT id FROM public.time_members UNION ALL SELECT member_id FROM public.time_member_settings
  UNION ALL SELECT team_id FROM public.time_team_key_history UNION ALL SELECT id FROM public.time_audit_events
  UNION ALL SELECT member_id FROM public.time_team_members
  UNION ALL SELECT id FROM public.time_list_members(pg_temp.tid('ws'))
) visible), 0::bigint, 'non-member has no visible rows, even through the directory');
SELECT pg_temp.sign_in('removed');
SELECT ok(NOT public.time_is_member(pg_temp.tid('ws')), 'allowlist removal overrides active membership');
SELECT pg_temp.sign_in('inactive');
SELECT ok(NOT public.time_is_team_member(pg_temp.tid('home')), 'deactivation overrides team membership');

SELECT pg_temp.sign_in('owner');
SELECT ok(public.time_has_role(pg_temp.tid('ws'),'owner') AND public.time_has_role(pg_temp.tid('ws'),'member'),
  'owner passes lower human role thresholds');
SELECT ok(NOT public.time_is_member(pg_temp.tid('away')), 'ownership does not cross workspaces');
SELECT throws_ok($$ UPDATE public.time_teams SET next_task_number = 99 $$, '42501', NULL,
  'even the owner cannot write the task counter directly');
SELECT throws_ok($$ DELETE FROM public.time_audit_events $$, '42501', NULL, 'owner cannot clear the log');

SELECT pg_temp.sign_in('admin');
SELECT ok(public.time_has_role(pg_temp.tid('ws'),'admin') AND NOT public.time_has_role(pg_temp.tid('ws'),'owner'),
  'admin does not inherit ownership');
SELECT is((SELECT count(*) FROM public.time_teams), 3::bigint, 'admin sees own workspace team metadata only');
SELECT ok(public.time_can_manage_team(pg_temp.tid('private')) AND NOT public.time_is_team_member(pg_temp.tid('private')),
  'administration does not grant content access');
SELECT is((SELECT count(*) FROM public.time_audit_events), 1::bigint, 'admin can inspect the log');
SELECT is((SELECT count(email) FROM public.time_list_members(pg_temp.tid('ws'))), 6::bigint,
  'admin sees human addresses');
SELECT is((SELECT count(*) FROM public.time_member_settings), 1::bigint, 'an admin sees only their own settings');

SELECT pg_temp.sign_in('member');
SELECT is((SELECT count(*) FROM public.time_teams), 2::bigint, 'members only discover open or joined teams');
SELECT is((SELECT count(*) FROM public.time_team_key_history), 2::bigint, 'key history follows the team directory');
SELECT ok(public.time_has_team_role(pg_temp.tid('home'),'team_admin')
  AND public.time_can_manage_team(pg_temp.tid('home')) AND NOT public.time_can_manage_team(pg_temp.tid('work')),
  'team admin is scoped to the team');
SELECT is((SELECT count(*) FROM public.time_members), 1::bigint, 'member can only query their own raw identity');
SELECT is((SELECT array_agg(email) FILTER (WHERE email IS NOT NULL) FROM public.time_list_members(pg_temp.tid('ws'))),
  ARRAY['time-member@example.test'], 'only own email is in the directory');
SELECT is((SELECT count(*) FROM public.time_audit_events), 0::bigint, 'raw audit data remains private');

SELECT pg_temp.sign_in('guest');
SELECT is((SELECT array_agg(key) FROM public.time_teams), ARRAY['HOME'], 'guest sees only assigned teams');
SELECT is((SELECT count(*) FROM public.time_workspaces), 0::bigint, 'guest cannot see workspace settings');
SELECT is((SELECT count(*) FROM public.time_members), 0::bigint, 'guest cannot retrieve raw emails');
SELECT ok(NOT EXISTS (SELECT 1 FROM public.time_list_members(pg_temp.tid('ws'))
                       WHERE email IS NOT NULL OR handle = 'admin'),
  'guest directory excludes emails and people outside shared teams');
SELECT ok(NOT public.time_has_role(pg_temp.tid('ws'),'member'), 'guest is below member');

SELECT pg_temp.sign_in('owner', '{"time_actor":null}');
SELECT ok(NOT public.time_is_member(pg_temp.tid('ws')), 'malformed agent identity never falls back to sponsor');
CREATE FUNCTION pg_temp.agent_claims() RETURNS jsonb LANGUAGE sql AS $$
  SELECT jsonb_build_object('time_actor', pg_temp.tid('agent'), 'time_grant', pg_temp.tid('grant'),
                            'time_scopes', ARRAY['time:read'])
$$;
SELECT pg_temp.sign_in('owner', pg_temp.agent_claims() || '{"time_scopes":{"time:read":true}}'::jsonb);
SELECT ok(NOT public.time_is_member(pg_temp.tid('ws')), 'scope must be an array');
SELECT pg_temp.sign_in('member', pg_temp.agent_claims());
SELECT ok(NOT public.time_is_member(pg_temp.tid('ws')), 'grant cannot be used under another sponsor');
SELECT pg_temp.sign_in('owner', pg_temp.agent_claims());
SELECT is(public.time_current_member(pg_temp.tid('ws')), pg_temp.tid('agent'), 'live grant selects the agent');
SELECT ok(NOT public.time_is_human_actor() AND NOT public.time_has_role(pg_temp.tid('ws'),'admin'),
  'agent does not inherit sponsor administration rights');
SELECT is((SELECT array_agg(key) FROM public.time_teams), ARRAY['HOME'], 'agent membership intersects sponsor teams');
SELECT is((SELECT count(email) FROM public.time_list_members(pg_temp.tid('ws'))), 0::bigint, 'no agent email access');
RESET ROLE;
UPDATE public.mcp_oauth_grants SET revoked_at = now() WHERE id = pg_temp.tid('grant');
SET LOCAL ROLE authenticated;
SELECT ok(NOT public.time_is_member(pg_temp.tid('ws')), 'revocation applies during the same session');

RESET ROLE;
SELECT * FROM finish();
ROLLBACK;
