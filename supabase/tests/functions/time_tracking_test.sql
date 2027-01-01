BEGIN;
SELECT no_plan();
CREATE FUNCTION pg_temp.wt(label text) RETURNS uuid LANGUAGE sql IMMUTABLE AS $$
  SELECT md5('time-work-test-' || label)::uuid
$$;
CREATE FUNCTION pg_temp.wt_login(label text) RETURNS void LANGUAGE sql AS $$
  SELECT set_config('request.jwt.claims',jsonb_build_object('sub',pg_temp.wt('user-' || label),
    'email','wt-' || label || '@example.test','role','authenticated')::text,true)
$$;

INSERT INTO auth.users(id,email,aud,role)
SELECT pg_temp.wt('user-' || label),'wt-' || label || '@example.test','authenticated','authenticated'
FROM unnest(ARRAY['owner','peer','outsider']) label;
INSERT INTO public.allowed_users(auth_user_id,email)
SELECT id,email FROM auth.users WHERE id IN (pg_temp.wt('user-owner'),pg_temp.wt('user-peer'),pg_temp.wt('user-outsider'));
INSERT INTO public.time_workspaces(id,slug,name,mode,auto_join_all_teams)
VALUES (pg_temp.wt('ws'),'time-work-test','Tracking','organization',false);
INSERT INTO public.time_members(id,workspace_id,auth_user_id,email,display_name,handle,role)
SELECT pg_temp.wt(label),pg_temp.wt('ws'),pg_temp.wt('user-' || label),'wt-' || label || '@example.test',
  initcap(label),'wt-' || label,CASE WHEN label = 'owner' THEN 'owner' ELSE 'member' END
FROM unnest(ARRAY['owner','peer','outsider']) label;
INSERT INTO public.time_teams(id,workspace_id,key,name) VALUES (pg_temp.wt('team'),pg_temp.wt('ws'),'WKT','Tracking');
INSERT INTO public.time_team_members(workspace_id,team_id,member_id,team_role)
VALUES (pg_temp.wt('ws'),pg_temp.wt('team'),pg_temp.wt('owner'),'team_admin'),
  (pg_temp.wt('ws'),pg_temp.wt('team'),pg_temp.wt('peer'),'member');
INSERT INTO public.time_tasks(id,workspace_id,team_id,title)
VALUES (pg_temp.wt('task'),pg_temp.wt('ws'),pg_temp.wt('team'),'Track this');

INSERT INTO public.time_work_sessions (id,workspace_id,member_id,task_id,source,parallel_group_id,is_unplanned,started_at,finished_at)
VALUES (pg_temp.wt('first'),pg_temp.wt('ws'),pg_temp.wt('owner'),pg_temp.wt('task'),'manual',pg_temp.wt('group'),true,'2021-01-01 10:00Z','2021-01-01 10:30Z'),
       (pg_temp.wt('parallel'),pg_temp.wt('ws'),pg_temp.wt('owner'),pg_temp.wt('task'),'manual',pg_temp.wt('group'),true,'2021-01-01 10:00Z','2021-01-01 10:30Z'),
       (pg_temp.wt('nameless'),pg_temp.wt('ws'),pg_temp.wt('owner'),NULL,'manual',NULL,true,'2021-01-01 10:30Z','2021-01-01 11:00Z'),
       (pg_temp.wt('planned-fact'),pg_temp.wt('ws'),pg_temp.wt('owner'),pg_temp.wt('task'),'from_plan',NULL,false,'2021-01-01 10:00Z','2021-01-01 10:30Z');
INSERT INTO public.time_work_intervals (id,workspace_id,member_id,session_id,start_at,end_at,tz,closed_reason)
VALUES (pg_temp.wt('interval'),pg_temp.wt('ws'),pg_temp.wt('owner'),pg_temp.wt('first'),'2021-01-01 10:00Z','2021-01-01 10:30Z','UTC','user'),
       (pg_temp.wt('interval-parallel'),pg_temp.wt('ws'),pg_temp.wt('owner'),pg_temp.wt('parallel'),'2021-01-01 10:15Z','2021-01-01 10:30Z','UTC','user'),
       (pg_temp.wt('interval-unnamed'),pg_temp.wt('ws'),pg_temp.wt('owner'),pg_temp.wt('nameless'),'2021-01-01 10:30Z','2021-01-01 11:00Z','UTC','user'),
       (pg_temp.wt('interval-plan'),pg_temp.wt('ws'),pg_temp.wt('owner'),pg_temp.wt('planned-fact'),'2021-01-01 10:00Z','2021-01-01 10:30Z','UTC','user');
SELECT ok((SELECT task_title_snapshot = 'Track this' AND task_identifier_snapshot = 'WKT-1'
  AND team_id_snapshot = pg_temp.wt('team') FROM public.time_work_intervals WHERE id = pg_temp.wt('interval')),
  'intervals retain the task scope and names as recording-time snapshots');
SELECT throws_ok(format('UPDATE public.time_work_intervals SET start_at = %L WHERE id = %L',
  '2021-01-01 10:29Z',pg_temp.wt('interval-unnamed')),'23P01',NULL,'database rejects overlapping groups despite direct SQL');
SELECT throws_ok(format('UPDATE public.time_work_intervals SET end_at = %L WHERE id = %L',
  '2021-01-02 11:00Z',pg_temp.wt('interval-unnamed')),'23514',NULL,'database rejects intervals longer than 24 hours');
SELECT throws_ok(format('UPDATE public.time_work_intervals SET tz = %L WHERE id = %L',
  'Europe/Berlin',pg_temp.wt('interval-unnamed')),'23514',NULL,'recording time zone is immutable');
UPDATE public.time_tasks SET title = 'Renamed' WHERE id = pg_temp.wt('task');
SELECT is((SELECT task_title_snapshot FROM public.time_work_intervals WHERE id = pg_temp.wt('interval')),
  'Track this','changing a task does not rewrite a recorded snapshot');
UPDATE public.time_work_intervals SET deleted_at = now() WHERE id = pg_temp.wt('interval-parallel');
UPDATE public.time_work_sessions SET deleted_at = now() WHERE id IN (pg_temp.wt('first'),pg_temp.wt('parallel'));
SELECT ok((SELECT hidden_by_session AND deleted_at IS NOT NULL FROM public.time_work_intervals WHERE id = pg_temp.wt('interval')),
  'session trash hides its work intervals');
UPDATE public.time_work_sessions SET deleted_at = NULL WHERE id IN (pg_temp.wt('first'),pg_temp.wt('parallel'));
SELECT ok((SELECT NOT hidden_by_session AND deleted_at IS NOT NULL FROM public.time_work_intervals WHERE id = pg_temp.wt('interval-parallel')),
  'session restore keeps an independently trashed interval in Trash');

SET LOCAL ROLE authenticated;
SELECT pg_temp.wt_login('peer');
SELECT is((SELECT count(*) FROM public.time_work_intervals WHERE workspace_id = pg_temp.wt('ws')),2::bigint,
  'a teammate sees active records in the snapshot team and no private nameless or deleted records');
SELECT is((SELECT count(*) FROM public.time_work_sessions WHERE workspace_id = pg_temp.wt('ws')),2::bigint,
  'session visibility derives from visible recorded work');
SELECT pg_temp.wt_login('outsider');
SELECT is((SELECT count(*) FROM public.time_work_intervals WHERE workspace_id = pg_temp.wt('ws')),0::bigint,
  'an outsider cannot read the team’s time');
SELECT pg_temp.wt_login('owner');
SELECT is((SELECT count(*) FROM public.time_work_intervals WHERE workspace_id = pg_temp.wt('ws')),4::bigint,
  'a member can read their own time including deleted entries');
SELECT throws_ok(format('UPDATE public.time_work_sessions SET title = %L WHERE id = %L','Forged',pg_temp.wt('first')),
  '42501',NULL,'authenticated clients cannot bypass the work command guards');
SELECT public.time_trash_task(pg_temp.wt('ws'),pg_temp.wt('task'),2,false);
SELECT public.time_purge_task(pg_temp.wt('ws'),pg_temp.wt('task'),3);
SELECT ok((SELECT task_id IS NULL AND title = 'Track this' FROM public.time_work_sessions WHERE id = pg_temp.wt('first')),
  'deleting a task keeps its sessions and the previously captured name');

SELECT * FROM finish();
ROLLBACK;
