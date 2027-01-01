BEGIN;
SELECT no_plan();

CREATE FUNCTION pg_temp.mid(label text) RETURNS uuid LANGUAGE sql IMMUTABLE AS $$
  SELECT md5('time-mcp-fixture-' || label)::uuid
$$;
CREATE FUNCTION pg_temp.mcp_sign_in(p_grant uuid DEFAULT NULL,p_agent uuid DEFAULT NULL)
RETURNS void LANGUAGE sql AS $$
  SELECT set_config('request.jwt.claims', (jsonb_build_object('sub',pg_temp.mid('user'),
    'email','mcp-time-fixture@example.test','role','authenticated') ||
    CASE WHEN p_grant IS NOT NULL THEN jsonb_build_object('time_grant',p_grant,'time_actor',p_agent,
      'time_scopes',ARRAY['time:read','time:draft']) ELSE '{}' END)::text,true)
$$;

INSERT INTO auth.users(id,email,aud,role)
VALUES (pg_temp.mid('user'),'mcp-time-fixture@example.test','authenticated','authenticated');
INSERT INTO public.allowed_users(auth_user_id,email)
VALUES (pg_temp.mid('user'),'mcp-time-fixture@example.test');
INSERT INTO public.time_workspaces(id,slug,name,mode,auto_join_all_teams)
VALUES (pg_temp.mid('ws'),'time-mcp-fixture','Time MCP fixture','organization',false);
INSERT INTO public.time_members(id,workspace_id,auth_user_id,email,display_name,handle,role)
VALUES (pg_temp.mid('sponsor'),pg_temp.mid('ws'),pg_temp.mid('user'),'mcp-time-fixture@example.test','Sponsor','tc-mcp','owner');
INSERT INTO public.time_teams(id,workspace_id,key,name,is_private)
SELECT pg_temp.mid(label),pg_temp.mid('ws'),key,label,true FROM (VALUES ('team-a','MCA'),('team-b','MCB'),('private','MCC')) t(label,key);
INSERT INTO public.time_team_members(workspace_id,team_id,member_id,team_role)
SELECT pg_temp.mid('ws'),pg_temp.mid(label),pg_temp.mid('sponsor'),'team_admin' FROM unnest(ARRAY['team-a','team-b']) label;

INSERT INTO public.mcp_oauth_clients(client_id,client_name,redirect_uris,scope)
VALUES ('time-fixture-client','Fixture agent',ARRAY['https://example.test/never-call'],'time:read time:draft');
INSERT INTO public.mcp_oauth_authorization_codes(id,code_hash,client_id,auth_user_id,user_email,redirect_uri,scope,
  code_challenge,expires_at,consumed_at,time_consent_team_id,time_replayed_at)
SELECT pg_temp.mid(label),label,'time-fixture-client',pg_temp.mid('user'),'mcp-time-fixture@example.test',
  'https://example.test/never-call','time:read time:draft','fixture',clock_timestamp()+interval '1 minute',
  clock_timestamp(),pg_temp.mid(team),CASE WHEN label = 'replayed' THEN clock_timestamp() END
FROM (VALUES ('code-a','team-a'),('code-b','team-b'),('not-approved','private'),('replayed','team-a')) c(label,team);
INSERT INTO public.mcp_oauth_clients(client_id,client_name,redirect_uris,scope)
VALUES ('time-fixture-mixed','Mixed fixture',ARRAY['https://example.test/never-call'],'time:read health:read money:read');
INSERT INTO public.mcp_oauth_authorization_codes(id,code_hash,client_id,auth_user_id,user_email,redirect_uri,scope,
  code_challenge,expires_at,consumed_at,time_consent_team_id)
VALUES (pg_temp.mid('code-mixed'),'fixture-mixed','time-fixture-mixed',pg_temp.mid('user'),'mcp-time-fixture@example.test',
  'https://example.test/never-call','time:read health:read money:read','fixture',
  clock_timestamp()+interval '1 minute',clock_timestamp(),pg_temp.mid('team-a'));

SET LOCAL ROLE authenticated;
SELECT pg_temp.mcp_sign_in();
SELECT is((SELECT count(*) FROM public.time_mcp_consent_teams()),2::bigint,'browser consent only offers the sponsor teams');
SELECT throws_ok('SELECT * FROM public.time_mcp_issue_grant(''bad'',''bad'')','42501',NULL,'only OAuth service can issue a Time grant');
SELECT throws_ok('SELECT * FROM public.time_mcp_resolve_grant(NULL,NULL,NULL)','42501',NULL,'clients cannot resolve Time claims');
RESET ROLE;

CREATE TEMP TABLE mcp_fixture(label text PRIMARY KEY,grant_id uuid,agent_id uuid) ON COMMIT DROP;
INSERT INTO mcp_fixture(label,grant_id)
SELECT 'first',grant_id FROM public.time_mcp_issue_grant(repeat('a',64),repeat('b',64),pg_temp.mid('code-a'));
INSERT INTO mcp_fixture(label,grant_id)
SELECT 'separate',grant_id FROM public.time_mcp_issue_grant(repeat('c',64),repeat('d',64),pg_temp.mid('code-b'));
UPDATE mcp_fixture f SET agent_id = g.agent_member_id FROM public.time_agent_grants g WHERE g.grant_id = f.grant_id;
GRANT SELECT ON mcp_fixture TO authenticated;

SELECT is((SELECT consented_team_id FROM public.time_agent_grants g JOIN mcp_fixture f USING(grant_id) WHERE f.label='first'),
  pg_temp.mid('team-a'),'consented team is persisted with the grant');
SELECT is((SELECT count(DISTINCT agent_id) FROM mcp_fixture),1::bigint,'one agent identity spans separate consented grants');
SELECT throws_ok(format('SELECT * FROM public.time_mcp_issue_grant(%L,%L,%L)',repeat('e',64),repeat('f',64),pg_temp.mid('not-approved')),
  '42501',NULL,'cannot grant an inaccessible team');
SELECT throws_ok(format('SELECT * FROM public.time_mcp_issue_grant(%L,%L,%L)',repeat('e',64),repeat('f',64),pg_temp.mid('replayed')),
  '42501',NULL,'replayed approval code cannot issue a grant');
SELECT throws_ok(format('SELECT * FROM public.time_mcp_issue_grant(%L,%L,%L)',repeat('e',64),repeat('f',64),pg_temp.mid('code-mixed')),
  '42501',NULL,'Time grant issuance rejects mixed domains even when the registered client lists all scopes');
SELECT is((SELECT count(*) FROM public.time_mcp_resolve_grant((SELECT grant_id FROM mcp_fixture WHERE label='first'),
  pg_temp.mid('user'),'different-client')),0::bigint,'the resolver binds the verified client');
SELECT is((SELECT team_id FROM public.time_mcp_resolve_grant((SELECT grant_id FROM mcp_fixture WHERE label='first'),
  pg_temp.mid('user'),'time-fixture-client')),pg_temp.mid('team-a'),'an eligible grant resolves its precise team');

SET LOCAL ROLE authenticated;
SELECT pg_temp.mcp_sign_in(grant_id,agent_id) FROM mcp_fixture WHERE label='first';
SELECT ok(public.time_is_team_member(pg_temp.mid('team-a')),'scoped agent can read its consented team');
SELECT ok(NOT public.time_is_team_member(pg_temp.mid('team-b')),'another active grant cannot broaden this JWT');
SELECT is((SELECT count(*) FROM public.time_mcp_consent_teams()),0::bigint,'an agent cannot request OAuth consent');
RESET ROLE;

INSERT INTO public.time_drafts(id,workspace_id,agent_member_id,sponsor_member_id,grant_id,title,payload_hash,ops_total)
SELECT pg_temp.mid('draft'),pg_temp.mid('ws'),agent_id,pg_temp.mid('sponsor'),grant_id,'Fixture pending draft','\x00',1
FROM mcp_fixture WHERE label='first';
INSERT INTO mcp_fixture(label,grant_id)
SELECT 'rotated',g.grant_id FROM public.time_mcp_issue_grant(repeat('e',64),repeat('f',64),
  p_rotated_from => (SELECT grant_id FROM mcp_fixture WHERE label='first')) g;
SELECT is((SELECT grant_id FROM public.time_drafts WHERE id=pg_temp.mid('draft')),
  (SELECT grant_id FROM mcp_fixture WHERE label='rotated'),'rotation updates the pending draft link atomically');
SELECT is((SELECT revision FROM public.time_drafts WHERE id=pg_temp.mid('draft')),2,'rotation invalidates the old preview revision');
SELECT throws_ok(format('SELECT * FROM public.time_mcp_issue_grant(%L,%L,p_rotated_from => %L)',
  repeat('e',64),repeat('f',64),(SELECT grant_id FROM mcp_fixture WHERE label='first')),
  'PT409','Time refresh already used','only one refresh can rotate the same grant');
SELECT is((SELECT count(*) FROM public.time_mcp_resolve_grant((SELECT grant_id FROM mcp_fixture WHERE label='first'),
  pg_temp.mid('user'),'time-fixture-client')),0::bigint,'the former token no longer resolves');
SELECT public.time_mcp_revoke_grant_chain((SELECT grant_id FROM mcp_fixture WHERE label='first'));
SELECT is((SELECT count(*) FROM public.time_mcp_resolve_grant((SELECT grant_id FROM mcp_fixture WHERE label='rotated'),
  pg_temp.mid('user'),'time-fixture-client')),0::bigint,'revocation includes later refresh grants');
SELECT is((SELECT status FROM public.time_drafts WHERE id=pg_temp.mid('draft')),'rejected','revocation rejects pending proposals');
SELECT is((SELECT team_id FROM public.time_mcp_resolve_grant((SELECT grant_id FROM mcp_fixture WHERE label='separate'),
  pg_temp.mid('user'),'time-fixture-client')),pg_temp.mid('team-b'),'separate explicit consent remains active');

SELECT * FROM finish();
ROLLBACK;
