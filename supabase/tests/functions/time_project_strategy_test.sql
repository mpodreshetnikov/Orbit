BEGIN;
SELECT no_plan();

CREATE FUNCTION pg_temp.tproj(label text) RETURNS uuid LANGUAGE sql IMMUTABLE AS $$
  SELECT md5('time-project-strategy-' || label)::uuid
$$;
CREATE FUNCTION pg_temp.project_sign_in(label text) RETURNS void LANGUAGE sql AS $$
  SELECT set_config('request.jwt.claims', jsonb_build_object(
    'sub', pg_temp.tproj('user-' || label), 'email', 'tps-' || label || '@example.test',
    'role', 'authenticated')::text, true)
$$;

INSERT INTO auth.users(id,email,aud,role)
VALUES (pg_temp.tproj('user-owner'),'tps-owner@example.test','authenticated','authenticated'),
       (pg_temp.tproj('user-admin'),'tps-admin@example.test','authenticated','authenticated'),
       (pg_temp.tproj('user-member-a'),'tps-member-a@example.test','authenticated','authenticated'),
       (pg_temp.tproj('user-member-b'),'tps-member-b@example.test','authenticated','authenticated');
INSERT INTO public.allowed_users(auth_user_id,email)
SELECT id,email FROM auth.users WHERE email LIKE 'tps-%@example.test';
INSERT INTO public.time_workspaces(id,slug,name,mode,auto_join_all_teams)
VALUES (pg_temp.tproj('ws'),'time-projects-test','Project strategy test','organization',false);
INSERT INTO public.time_members(id,workspace_id,auth_user_id,email,display_name,handle,role)
VALUES (pg_temp.tproj('owner'),pg_temp.tproj('ws'),pg_temp.tproj('user-owner'),'tps-owner@example.test','Owner','tps-owner','owner'),
       (pg_temp.tproj('admin'),pg_temp.tproj('ws'),pg_temp.tproj('user-admin'),'tps-admin@example.test','Admin','tps-admin','admin'),
       (pg_temp.tproj('member-a'),pg_temp.tproj('ws'),pg_temp.tproj('user-member-a'),'tps-member-a@example.test','Member A','tps-a','member'),
       (pg_temp.tproj('member-b'),pg_temp.tproj('ws'),pg_temp.tproj('user-member-b'),'tps-member-b@example.test','Member B','tps-b','member');
INSERT INTO public.time_teams(id,workspace_id,key,name,is_private)
VALUES (pg_temp.tproj('team-a'),pg_temp.tproj('ws'),'TPA','Team A',false),
       (pg_temp.tproj('team-b'),pg_temp.tproj('ws'),'TPB','Team B',true);
INSERT INTO public.time_team_key_history(workspace_id,team_id,key)
VALUES (pg_temp.tproj('ws'),pg_temp.tproj('team-a'),'TPA'),(pg_temp.tproj('ws'),pg_temp.tproj('team-b'),'TPB');
INSERT INTO public.time_team_members(workspace_id,team_id,member_id,team_role)
VALUES (pg_temp.tproj('ws'),pg_temp.tproj('team-a'),pg_temp.tproj('owner'),'team_admin'),
       (pg_temp.tproj('ws'),pg_temp.tproj('team-b'),pg_temp.tproj('owner'),'team_admin'),
       (pg_temp.tproj('ws'),pg_temp.tproj('team-a'),pg_temp.tproj('admin'),'team_admin'),
       (pg_temp.tproj('ws'),pg_temp.tproj('team-a'),pg_temp.tproj('member-a'),'member'),
       (pg_temp.tproj('ws'),pg_temp.tproj('team-b'),pg_temp.tproj('member-a'),'member'),
       (pg_temp.tproj('ws'),pg_temp.tproj('team-b'),pg_temp.tproj('member-b'),'member');
INSERT INTO public.time_members(id,workspace_id,kind,role,origin,agent_client_id,display_name,handle,sponsor_member_id)
VALUES (pg_temp.tproj('agent'),pg_temp.tproj('ws'),'agent','agent','agent','strategy-test-agent',
  'Agent','tps-agent',pg_temp.tproj('owner'));
INSERT INTO public.time_team_members(workspace_id,team_id,member_id)
VALUES (pg_temp.tproj('ws'),pg_temp.tproj('team-a'),pg_temp.tproj('agent'));

SELECT has_function('public','time_update_project_strategy',ARRAY['uuid','uuid','integer','jsonb']);
SELECT has_function('public','time_change_project_team',ARRAY['uuid','uuid','integer','uuid','text']);
SELECT has_function('public','time_set_project_lead',ARRAY['uuid','uuid','integer','uuid']);
SELECT has_function('public','time_find_project',ARRAY['uuid','text']);
SELECT has_function('public','time_get_project_assignments',ARRAY['uuid','uuid']);

SET LOCAL ROLE authenticated;
SELECT pg_temp.project_sign_in('owner');
CREATE TEMP TABLE project_ids(first_id uuid, second_id uuid, after_purge uuid) ON COMMIT DROP;
INSERT INTO project_ids(first_id,second_id)
VALUES (public.time_create_project(pg_temp.tproj('ws'),'First project',pg_temp.tproj('team-a')),
       public.time_create_project(pg_temp.tproj('ws'),'Second project',pg_temp.tproj('team-a')));
SELECT results_eq(format($$SELECT kind,status,priority,number FROM public.time_projects
  WHERE id=%L$$,(SELECT first_id FROM project_ids)),
  $$VALUES ('area','started',0::smallint,1)$$,
  'name-only project creation uses C1 defaults and starts PRJ numbering');
SELECT is(public.time_find_project(pg_temp.tproj('ws'),'pRj-1'),(SELECT first_id FROM project_ids),
  'project identifiers resolve case-insensitively');
SELECT is(public.time_find_project(pg_temp.tproj('ws'),(SELECT first_id::text FROM project_ids)),
  (SELECT first_id FROM project_ids),'project UUID lookup resolves the same project');
SELECT is((SELECT number FROM public.time_projects WHERE id=(SELECT second_id FROM project_ids)),2,
  'project number increments atomically');
SELECT throws_ok(format('SELECT public.time_set_project_lead(%L,%L,1,%L)',
  pg_temp.tproj('ws'),(SELECT first_id FROM project_ids),pg_temp.tproj('agent')),
  '23514',NULL,'an agent cannot be assigned as project lead');
SELECT throws_ok(format('SELECT lead_team_id,lead_member_id FROM public.time_projects WHERE id=%L',
  (SELECT first_id FROM project_ids)),'42501',NULL,
  'raw lead fields are not exposed through project rows');
SELECT ok((SELECT NOT initiatives_enabled FROM public.time_strategy_settings WHERE workspace_id=pg_temp.tproj('ws')),
  'Release 2 initiative entry remains disabled by default (D-19)');
SELECT pg_temp.project_sign_in('member-a');
SELECT throws_ok(format('SELECT public.time_update_strategy_settings(%L,1,%L::jsonb)',
  pg_temp.tproj('ws'),'{"default_progress_basis":"estimate"}'),
  '42501',NULL,'project strategy settings require Admin+');
SELECT pg_temp.project_sign_in('owner');
SELECT public.time_update_strategy_settings(pg_temp.tproj('ws'),1,'{"default_progress_basis":"estimate"}');
SELECT is((SELECT default_progress_basis FROM public.time_strategy_settings WHERE workspace_id=pg_temp.tproj('ws')),
  'estimate','workspace strategy defaults can be changed by an owner');
SELECT throws_ok(format('SELECT public.time_update_strategy_settings(%L,1,%L::jsonb)',
  pg_temp.tproj('ws'),'{"default_progress_basis":"count"}'),
  'PT409',NULL,'strategy settings reject stale revisions');
SELECT throws_ok(format('SELECT public.time_update_strategy_settings(%L,2,%L::jsonb)',
  pg_temp.tproj('ws'),'{"initiatives_enabled":true}'),
  '22023',NULL,'D-19 keeps initiatives unavailable in Release 1');

SELECT public.time_update_project_strategy(pg_temp.tproj('ws'),(SELECT first_id FROM project_ids),1,
  '{"kind":"delivery","priority":3,"summary":"Result","description":"Details","start_date":"2026-12-01","target_date":"2027-01-31","start_precision":"month","target_precision":"month"}');
SELECT ok((SELECT kind='delivery' AND priority=3 AND summary='Result' AND description='Details'
  AND start_date='2026-12-01' AND target_date='2027-01-31' FROM public.time_projects
  WHERE id=(SELECT first_id FROM project_ids)),'delivery fields and date precision values persist');
SELECT public.time_update_project_strategy(pg_temp.tproj('ws'),(SELECT first_id FROM project_ids),2,'{"kind":"area"}');
SELECT ok((SELECT kind='area' AND start_date='2026-12-01' AND target_date='2027-01-31'
  AND priority=3 AND summary='Result' FROM public.time_projects WHERE id=(SELECT first_id FROM project_ids)),
  'switching back to area preserves delivery details');
SELECT throws_ok(format('SELECT public.time_update_project_strategy(%L,%L,3,%L::jsonb)',
  pg_temp.tproj('ws'),(SELECT first_id FROM project_ids),'{"start_date":"2027-02-01","target_date":"2027-01-01"}'),
  '23514',NULL,'project dates cannot run backwards');
SELECT throws_ok(format('SELECT public.time_update_project_strategy(%L,%L,3,%L::jsonb)',
  pg_temp.tproj('ws'),(SELECT first_id FROM project_ids),'{"unknown":"ignored"}'),
  '22023',NULL,'unknown project strategy fields are rejected');
SELECT throws_ok(format('SELECT public.time_update_project_strategy(%L,%L,1,%L::jsonb)',
  pg_temp.tproj('ws'),(SELECT first_id FROM project_ids),'{"priority":2}'),
  'PT409',NULL,'stale strategy updates are rejected');

SELECT public.time_update_project_strategy(pg_temp.tproj('ws'),(SELECT first_id FROM project_ids),3,'{"status":"completed"}');
SELECT ok((SELECT status='completed' AND completed_at IS NOT NULL AND canceled_at IS NULL
  FROM public.time_projects WHERE id=(SELECT first_id FROM project_ids)),
  'completion sets its timestamp without setting cancellation');
SELECT public.time_update_project_strategy(pg_temp.tproj('ws'),(SELECT first_id FROM project_ids),4,'{"status":"canceled"}');
SELECT ok((SELECT status='canceled' AND completed_at IS NULL AND canceled_at IS NOT NULL AND started_at IS NOT NULL
  FROM public.time_projects WHERE id=(SELECT first_id FROM project_ids)),
  'status transitions clear the previous terminal timestamp and retain first start');
SELECT public.time_update_project(pg_temp.tproj('ws'),(SELECT first_id FROM project_ids),5,'{"closed":true}');
SELECT ok((SELECT closed_at IS NOT NULL AND status='canceled' FROM public.time_projects
  WHERE id=(SELECT first_id FROM project_ids)),'C0 close is a no-op for a project already canceled');
SELECT is((SELECT revision FROM public.time_projects WHERE id=(SELECT first_id FROM project_ids)),5,
  'repeating the closed state does not increment revision');
SELECT public.time_update_project_strategy(pg_temp.tproj('ws'),(SELECT first_id FROM project_ids),5,'{"status":"started"}');
SELECT ok((SELECT closed_at IS NULL AND status='started' FROM public.time_projects
  WHERE id=(SELECT first_id FROM project_ids)),'reopening to started clears the synchronized C0 closed_at');

-- Team membership and visibility are independent of the leading team.
SELECT pg_temp.project_sign_in('member-b');
SELECT is((SELECT count(*) FROM public.time_projects WHERE id=(SELECT first_id FROM project_ids)),0::bigint,
  'a private-team member cannot see a project before joining its teams');
SELECT pg_temp.project_sign_in('member-a');
SELECT public.time_change_project_team(pg_temp.tproj('ws'),(SELECT first_id FROM project_ids),6,
  pg_temp.tproj('team-b'),'add');
SELECT pg_temp.project_sign_in('member-b');
SELECT is((SELECT count(*) FROM public.time_projects WHERE id=(SELECT first_id FROM project_ids)),1::bigint,
  'a project becomes visible to a member of its added private team');
SELECT pg_temp.project_sign_in('owner');
SELECT public.time_change_project_team(pg_temp.tproj('ws'),(SELECT first_id FROM project_ids),7,
  pg_temp.tproj('team-b'),'lead');
SELECT results_eq(format('SELECT lead_team_id,lead_member_id FROM public.time_get_project_assignments(%L,%L)',
  pg_temp.tproj('ws'),(SELECT first_id FROM project_ids)),
  format('VALUES (%L::uuid,NULL::uuid)',pg_temp.tproj('team-b')),
  'leading team can change without changing project status');
SELECT public.time_set_project_lead(pg_temp.tproj('ws'),(SELECT first_id FROM project_ids),8,pg_temp.tproj('member-b'));
SELECT results_eq(format('SELECT lead_team_id,lead_member_id FROM public.time_get_project_assignments(%L,%L)',
  pg_temp.tproj('ws'),(SELECT first_id FROM project_ids)),
  format('VALUES (%L::uuid,%L::uuid)',pg_temp.tproj('team-b'),pg_temp.tproj('member-b')),
  'an active human in a project team can be the project lead');
SELECT is((SELECT status FROM public.time_projects WHERE id=(SELECT first_id FROM project_ids)),
  'started','changing the leading team does not change project status');
SELECT throws_ok(format('SELECT public.time_change_project_team(%L,%L,9,%L,%L)',
  pg_temp.tproj('ws'),(SELECT first_id FROM project_ids),pg_temp.tproj('team-b'),'remove'),
  '23514',NULL,'the leading team cannot be removed');
SELECT public.time_set_project_lead(pg_temp.tproj('ws'),(SELECT first_id FROM project_ids),9,NULL);
SELECT results_eq(format('SELECT lead_team_id,lead_member_id FROM public.time_get_project_assignments(%L,%L)',
  pg_temp.tproj('ws'),(SELECT first_id FROM project_ids)),
  format('VALUES (%L::uuid,NULL::uuid)',pg_temp.tproj('team-b')),'project lead can be cleared');
SELECT pg_temp.project_sign_in('owner');
SELECT public.time_change_project_team(pg_temp.tproj('ws'),(SELECT first_id FROM project_ids),10,
  pg_temp.tproj('team-a'),'lead');
SELECT public.time_change_project_team(pg_temp.tproj('ws'),(SELECT first_id FROM project_ids),11,
  pg_temp.tproj('team-b'),'remove');

SELECT throws_ok(format('SELECT public.time_change_project_team(%L,%L,12,%L,%L)',
  pg_temp.tproj('ws'),(SELECT first_id FROM project_ids),pg_temp.tproj('team-b'),'invalid'),
  '22023',NULL,'unknown project team actions are rejected');
SELECT pg_temp.project_sign_in('member-b');
SELECT is((SELECT count(*) FROM public.time_projects WHERE id=(SELECT first_id FROM project_ids)),0::bigint,
  'removing a private team removes visibility for its members');
SELECT pg_temp.project_sign_in('owner');
SELECT public.time_trash_catalog_item(pg_temp.tproj('ws'),'project',(SELECT first_id FROM project_ids),12);
SELECT public.time_purge_catalog_item(pg_temp.tproj('ws'),'project',(SELECT first_id FROM project_ids),13);
UPDATE project_ids SET after_purge=
  public.time_create_project(pg_temp.tproj('ws'),'After purge',pg_temp.tproj('team-a'));
SELECT is((SELECT number FROM public.time_projects WHERE id=(SELECT after_purge FROM project_ids)),3,
  'purged project numbers are never reused');
SELECT is(public.time_find_project(pg_temp.tproj('ws'),'PRJ-1'),NULL::uuid,
  'purging removes the retired project from identifier lookup');
RESET ROLE;

SELECT * FROM finish();
ROLLBACK;
