BEGIN;
SELECT no_plan();

CREATE FUNCTION pg_temp.taccess(label text) RETURNS uuid LANGUAGE sql IMMUTABLE AS $$
  SELECT md5('time-task-access-' || label)::uuid
$$;
CREATE FUNCTION pg_temp.ta_sign_in(label text) RETURNS void LANGUAGE sql AS $$
  SELECT set_config('request.jwt.claims', jsonb_build_object(
    'sub', pg_temp.taccess('user-' || label), 'email', 'tta-' || label || '@example.test',
    'role', 'authenticated')::text, true)
$$;

INSERT INTO auth.users(id,email,aud,role)
VALUES (pg_temp.taccess('user-owner'),'tta-owner@example.test','authenticated','authenticated'),
       (pg_temp.taccess('user-member'),'tta-member@example.test','authenticated','authenticated'),
       (pg_temp.taccess('user-outsider'),'tta-outsider@example.test','authenticated','authenticated');
INSERT INTO public.allowed_users(auth_user_id,email)
SELECT id,email FROM auth.users WHERE email LIKE 'tta-%@example.test';
INSERT INTO public.time_workspaces(id,slug,name,mode,auto_join_all_teams)
VALUES (pg_temp.taccess('ws'),'time-task-access','Task access','organization',false);
INSERT INTO public.time_members(id,workspace_id,auth_user_id,email,display_name,handle,role)
VALUES (pg_temp.taccess('owner'),pg_temp.taccess('ws'),pg_temp.taccess('user-owner'),'tta-owner@example.test','Owner','tta-owner','owner'),
       (pg_temp.taccess('member'),pg_temp.taccess('ws'),pg_temp.taccess('user-member'),'tta-member@example.test','Member','tta-member','member'),
       (pg_temp.taccess('outsider'),pg_temp.taccess('ws'),pg_temp.taccess('user-outsider'),'tta-outsider@example.test','Outsider','tta-outsider','member');
INSERT INTO public.time_teams(id,workspace_id,key,name,is_private)
VALUES (pg_temp.taccess('team'),pg_temp.taccess('ws'),'TAX','Access team',false);
INSERT INTO public.time_team_key_history(workspace_id,team_id,key)
VALUES (pg_temp.taccess('ws'),pg_temp.taccess('team'),'TAX');
INSERT INTO public.time_team_members(workspace_id,team_id,member_id,team_role)
VALUES (pg_temp.taccess('ws'),pg_temp.taccess('team'),pg_temp.taccess('owner'),'team_admin'),
       (pg_temp.taccess('ws'),pg_temp.taccess('team'),pg_temp.taccess('member'),'member');

-- Insert through the trusted fixture role so this stage does not depend on create_task.
INSERT INTO public.time_tasks(workspace_id,team_id,title)
VALUES (pg_temp.taccess('ws'),pg_temp.taccess('team'),'Access task');
SELECT is((SELECT number FROM public.time_tasks WHERE title='Access task'),1,
  'trusted task insert allocates the first team number');
SELECT is((SELECT identifier FROM public.time_task_identifiers WHERE task_id=(
  SELECT id FROM public.time_tasks WHERE title='Access task') AND is_current),'TAX-1',
  'trusted task insert creates the current team identifier');

SELECT ok(NOT has_table_privilege('authenticated','public.time_tasks','INSERT,UPDATE,DELETE,TRUNCATE'),
  'authenticated clients cannot directly mutate task rows');
SELECT ok(NOT has_table_privilege('authenticated','public.time_task_identifiers','INSERT,UPDATE,DELETE,TRUNCATE'),
  'authenticated clients cannot directly mutate task identifiers');

SET LOCAL ROLE authenticated;
SELECT pg_temp.ta_sign_in('member');
SELECT is((SELECT count(*) FROM public.time_tasks WHERE title='Access task'),1::bigint,
  'team member can read the task and its generated number');
SELECT is((SELECT count(*) FROM public.time_task_identifiers WHERE identifier='TAX-1'),1::bigint,
  'team member can read the current identifier');
SELECT is(public.time_find_task(pg_temp.taccess('ws'),'TAX-1'),
  (SELECT id FROM public.time_tasks WHERE title='Access task'),
  'member can resolve an identifier in their team');
SELECT throws_ok(format('UPDATE public.time_tasks SET title=%L WHERE title=%L','Denied','Access task'),
  '42501',NULL,'direct task update is denied even for a team member');
SELECT pg_temp.ta_sign_in('outsider');
SELECT is((SELECT count(*) FROM public.time_tasks),0::bigint,'nonmember cannot read task rows or numbers');
SELECT is((SELECT count(*) FROM public.time_task_identifiers),0::bigint,'nonmember cannot read identifiers');
SELECT is(public.time_find_task(pg_temp.taccess('ws'),'TAX-1'),NULL::uuid,
  'identifier lookup does not reveal an inaccessible task');
SELECT pg_temp.ta_sign_in('owner');
SELECT public.time_update_team(pg_temp.taccess('ws'),pg_temp.taccess('team'),'{"key":"TAY"}');
SELECT is((SELECT key FROM public.time_teams WHERE id=pg_temp.taccess('team')),'TAY',
  'authorized team key changes update the current key');
SELECT is((SELECT identifier FROM public.time_task_identifiers WHERE task_id=(
  SELECT id FROM public.time_tasks WHERE title='Access task') AND is_current),'TAY-1',
  'team key change refreshes the current task identifier');
SELECT is(public.time_find_task(pg_temp.taccess('ws'),'TAX-1'),
  (SELECT id FROM public.time_tasks WHERE title='Access task'),
  'task lookup continues to resolve the old team key');
SELECT is((SELECT count(*) FROM public.time_task_identifiers WHERE task_id=(
  SELECT id FROM public.time_tasks WHERE title='Access task')),
  1::bigint,'renaming a team key does not issue a second task number');
RESET ROLE;

SELECT * FROM finish();
ROLLBACK;
