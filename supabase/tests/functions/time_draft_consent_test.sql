BEGIN;
SELECT no_plan();
CREATE FUNCTION pg_temp.dc(label text) RETURNS uuid LANGUAGE sql IMMUTABLE AS $$
  SELECT md5('time-draft-consent-test-' || label)::uuid
$$;
CREATE FUNCTION pg_temp.dc_login(p_grant text DEFAULT NULL,p_scopes text[] DEFAULT ARRAY['time:read','time:draft'])
RETURNS void LANGUAGE sql AS $$
  SELECT set_config('request.jwt.claims',(jsonb_build_object('sub',pg_temp.dc('user'),
    'email','draft-consent@example.test','role','authenticated') || CASE WHEN p_grant IS NULL THEN '{}'::jsonb
    ELSE jsonb_build_object('time_actor',pg_temp.dc('agent'),'time_grant',pg_temp.dc(p_grant),'time_scopes',p_scopes) END)::text,true)
$$;
INSERT INTO auth.users(id,email,aud,role) VALUES (pg_temp.dc('user'),'draft-consent@example.test','authenticated','authenticated');
INSERT INTO public.allowed_users(auth_user_id,email) VALUES (pg_temp.dc('user'),'draft-consent@example.test');
INSERT INTO public.time_workspaces(id,slug,name,mode,auto_join_all_teams)
VALUES (pg_temp.dc('ws'),'time-draft-consent-test','Consent scopes','organization',false);
INSERT INTO public.time_members(id,workspace_id,auth_user_id,email,display_name,handle,role)
VALUES (pg_temp.dc('owner'),pg_temp.dc('ws'),pg_temp.dc('user'),'draft-consent@example.test','Owner','dc-owner','owner');
INSERT INTO public.mcp_oauth_clients(client_id,redirect_uris,scope)
VALUES ('draft-consent-fixture',ARRAY['https://example.test/callback'],'time:read time:draft');
INSERT INTO public.time_members(id,workspace_id,display_name,handle,kind,role,origin,agent_client_id,sponsor_member_id)
VALUES (pg_temp.dc('agent'),pg_temp.dc('ws'),'Assistant','dc-assistant','agent','agent','agent','draft-consent-fixture',pg_temp.dc('owner'));
INSERT INTO public.time_teams(id,workspace_id,key,name) VALUES
  (pg_temp.dc('a'),pg_temp.dc('ws'),'DCA','Team A'),(pg_temp.dc('b'),pg_temp.dc('ws'),'DCB','Team B');
INSERT INTO public.time_team_members(workspace_id,team_id,member_id,team_role)
SELECT pg_temp.dc('ws'),pg_temp.dc(team),pg_temp.dc(member),CASE WHEN member = 'owner' THEN 'team_admin' ELSE 'member' END
FROM unnest(ARRAY['a','b']) team CROSS JOIN unnest(ARRAY['owner','agent']) member;
INSERT INTO public.mcp_oauth_grants(id,client_id,auth_user_id,user_email,scope,access_token_hash,access_token_expires_at)
SELECT pg_temp.dc(g.id),'draft-consent-fixture',pg_temp.dc('user'),'draft-consent@example.test',g.scope,
  'consent-test-placeholder-' || g.id,now() + interval '1 hour'
FROM (VALUES ('grant-a','time:read time:draft'),('grant-b','time:read time:draft'),('grant-read','time:read')) g(id,scope);
INSERT INTO public.time_agent_grants(grant_id,workspace_id,agent_member_id,sponsor_member_id,scopes,registered_by_member_id,consented_team_id)
SELECT pg_temp.dc(g.id),pg_temp.dc('ws'),pg_temp.dc('agent'),pg_temp.dc('owner'),string_to_array(g.scope,' '),pg_temp.dc('owner'),pg_temp.dc(g.team)
FROM (VALUES ('grant-a','time:read time:draft','a'),('grant-b','time:read time:draft','b'),('grant-read','time:read','a')) g(id,scope,team);
INSERT INTO public.time_tasks (id,workspace_id,team_id,title) VALUES
  (pg_temp.dc('task-a'),pg_temp.dc('ws'),pg_temp.dc('a'),'Task A'),(pg_temp.dc('task-b'),pg_temp.dc('ws'),pg_temp.dc('b'),'Task B');

-- A completed session can contain snapshots from before and after a task move.
INSERT INTO public.time_work_sessions (id,workspace_id,member_id,task_id,source,parallel_group_id,is_unplanned,started_at,finished_at)
VALUES (pg_temp.dc('mixed'),pg_temp.dc('ws'),pg_temp.dc('owner'),pg_temp.dc('task-a'),'timer',pg_temp.dc('mixed-group'),true,
  '2024-01-01 15:00Z','2024-01-01 17:00Z');
INSERT INTO public.time_work_intervals (workspace_id,member_id,session_id,start_at,end_at,tz,closed_reason)
VALUES (pg_temp.dc('ws'),pg_temp.dc('owner'),pg_temp.dc('mixed'),'2024-01-01 15:00Z','2024-01-01 16:00Z','UTC','stop');
UPDATE public.time_work_sessions SET task_id = pg_temp.dc('task-b') WHERE id = pg_temp.dc('mixed');
INSERT INTO public.time_work_intervals (workspace_id,member_id,session_id,start_at,end_at,tz,closed_reason)
VALUES (pg_temp.dc('ws'),pg_temp.dc('owner'),pg_temp.dc('mixed'),'2024-01-01 16:00Z','2024-01-01 17:00Z','UTC','stop');

SET LOCAL ROLE authenticated;
SELECT pg_temp.dc_login();
CREATE TEMP TABLE dc_ids(draft_a uuid,draft_b uuid,work_draft uuid,private_interval uuid,public_interval uuid,preview jsonb,ops jsonb)
  ON COMMIT DROP;
INSERT INTO dc_ids(ops) VALUES ('[{"op_key":"work","type":"interval.create","args":{"start_at":"2024-01-01T10:00:00Z","end_at":"2024-01-01T10:30:00Z"}}]');
SELECT public.time_create_work_entry(pg_temp.dc('ws'),pg_temp.dc('nameless'),
  '{"title":"Owner’s private entry","start_at":"2024-01-01T11:00:00Z","end_at":"2024-01-01T11:30:00Z"}');
SELECT public.time_create_work_entry(pg_temp.dc('ws'),pg_temp.dc('team-work'),
  jsonb_build_object('task_id',pg_temp.dc('task-a'),'start_at','2024-01-01T12:00:00Z','end_at','2024-01-01T12:30:00Z'));
UPDATE dc_ids SET private_interval = (SELECT id FROM public.time_work_intervals WHERE start_at = '2024-01-01T11:00:00Z'),
  public_interval = (SELECT id FROM public.time_work_intervals WHERE start_at = '2024-01-01T12:00:00Z');

SELECT pg_temp.dc_login('grant-read');
SELECT throws_ok(format('SELECT public.time_agent_create_draft(%L,%L,%L)',pg_temp.dc('ws'),'Read-only grant',(SELECT ops FROM dc_ids)),
  '42501','agent_not_registered','signed scope claims cannot add draft permission to a read-only database grant');
SELECT pg_temp.dc_login('grant-a',ARRAY['time:read']);
SELECT throws_ok(format('SELECT public.time_agent_create_draft(%L,%L,%L)',pg_temp.dc('ws'),'Read-only JWT',(SELECT ops FROM dc_ids)),
  '42501','forbidden_scope','a draft grant still requires draft scope in the current signed token');
SELECT pg_temp.dc_login('grant-a');
SELECT ok(public.time_is_team_member(pg_temp.dc('a')) AND NOT public.time_is_team_member(pg_temp.dc('b')),
  'a scoped grant reads only its consented team even when both memberships exist');
UPDATE dc_ids SET draft_a = (public.time_agent_create_draft(pg_temp.dc('ws'),'Team A draft',ops,NULL,'same-token')).id;
SELECT throws_ok(format('SELECT public.time_agent_create_draft(%L,%L,%L)',pg_temp.dc('ws'),'Private target',jsonb_build_array(
  jsonb_build_object('op_key','edit','type','interval.delete','target',(SELECT private_interval FROM dc_ids),'expected_revision',1))),
  '42501','forbidden_subject','a known UUID does not expose a sponsor’s taskless time through a draft snapshot');
SELECT throws_ok(format('SELECT public.time_agent_create_draft(%L,%L,%L)',pg_temp.dc('ws'),'Mixed session',jsonb_build_array(
  jsonb_build_object('op_key','edit','type','session.reassign','target',pg_temp.dc('mixed'),'expected_revision',2,
    'args',jsonb_build_object('task_id',pg_temp.dc('task-a'))))),
  '42501','forbidden_subject','session reassignment cannot rewrite an interval from the other team');
UPDATE dc_ids SET work_draft = (public.time_agent_create_draft(pg_temp.dc('ws'),'Team interval',jsonb_build_array(
  jsonb_build_object('op_key','edit','type','interval.delete','target',public_interval,'expected_revision',1)))).id;
SELECT is((SELECT count(id) FROM public.time_drafts WHERE id = (SELECT work_draft FROM dc_ids)),1::bigint,
  'a visible owner interval in the consented team can be proposed');
SELECT pg_temp.dc_login('grant-b');
UPDATE dc_ids SET draft_b = (public.time_agent_create_draft(pg_temp.dc('ws'),'Team B draft',ops,NULL,'same-token')).id;
SELECT ok((SELECT draft_a <> draft_b FROM dc_ids),'the same client token is independent in two consented teams');
SELECT is((SELECT count(id) FROM public.time_drafts WHERE workspace_id = pg_temp.dc('ws')),1::bigint,
  'teamless proposal rows cannot be read from a different consented team');
SELECT throws_ok(format('SELECT public.time_agent_withdraw_draft(%L,%L,1)',pg_temp.dc('ws'),(SELECT draft_a FROM dc_ids)),
  '42501','not_found','a second consent cannot withdraw a draft made in the first');

RESET ROLE;
UPDATE public.time_workspaces SET member_time_visibility = 'self_and_admins' WHERE id = pg_temp.dc('ws');
SET LOCAL ROLE authenticated;
SELECT pg_temp.dc_login('grant-a');
SELECT is((SELECT count(id) FROM public.time_drafts WHERE id = (SELECT work_draft FROM dc_ids)),0::bigint,
  'restricting time visibility also hides existing agent draft work snapshots');
SELECT pg_temp.dc_login();
UPDATE dc_ids SET preview = public.time_preview_draft(pg_temp.dc('ws'),draft_a,NULL);
RESET ROLE;
DELETE FROM public.time_team_members WHERE team_id = pg_temp.dc('a') AND member_id = pg_temp.dc('owner');
SET LOCAL ROLE authenticated;
SELECT pg_temp.dc_login('grant-a');
SELECT is(public.time_current_member(pg_temp.dc('ws')),NULL::uuid,'removing the consented membership invalidates the signed actor immediately');
SELECT throws_ok(format('SELECT public.time_agent_create_draft(%L,%L,%L)',pg_temp.dc('ws'),'After removal',(SELECT ops FROM dc_ids)),
  '42501','forbidden_scope','a previously minted actor cannot propose teamless effects after scope loss');
SELECT pg_temp.dc_login();
SELECT throws_ok(format('SELECT public.time_confirm_draft(%L,%L,1,ARRAY[%L],%L,%L)',pg_temp.dc('ws'),(SELECT draft_a FROM dc_ids),
  'work',(SELECT preview->>'preview_hash' FROM dc_ids),pg_temp.dc('confirm-after-removal')),
  '42501','forbidden_scope','the already displayed preview cannot approve after consented membership loss');
SELECT pg_temp.dc_login('grant-b');
SELECT is(public.time_current_member(pg_temp.dc('ws')),pg_temp.dc('agent'),'the independent consent in the other team is unaffected');
SELECT * FROM finish();
ROLLBACK;
