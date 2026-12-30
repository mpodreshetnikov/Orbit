BEGIN;
SELECT no_plan();
CREATE FUNCTION pg_temp.rmid(label text) RETURNS uuid LANGUAGE sql IMMUTABLE AS $$
  SELECT md5('time-report-member-names-' || label)::uuid
$$;
CREATE FUNCTION pg_temp.rm_login(label text) RETURNS void LANGUAGE sql AS $$
  SELECT set_config('request.jwt.claims',jsonb_build_object('sub',pg_temp.rmid('user-' || label),
    'email','report-name-' || label || '@example.test','role','authenticated')::text,true)
$$;
CREATE FUNCTION pg_temp.rm_report(p_ids uuid[] DEFAULT NULL,p_team boolean DEFAULT true) RETURNS jsonb LANGUAGE sql STABLE AS $$
  SELECT public.time_report(p_ids,'2021-01-05T00:00Z','2021-01-06T00:00Z',
    jsonb_build_object('workspace_id',pg_temp.rmid('ws')) || CASE WHEN p_team THEN
      jsonb_build_object('team_ids',jsonb_build_array(pg_temp.rmid('team'))) ELSE '{}'::jsonb END,'member')
$$;
INSERT INTO auth.users(id,email,aud,role)
SELECT pg_temp.rmid('user-' || label),'report-name-' || label || '@example.test','authenticated','authenticated'
FROM unnest(ARRAY['owner','peer','outsider','guest']) label;
INSERT INTO public.allowed_users(auth_user_id,email)
SELECT id,email FROM auth.users WHERE id IN (pg_temp.rmid('user-owner'),pg_temp.rmid('user-peer'),
  pg_temp.rmid('user-outsider'),pg_temp.rmid('user-guest'));
INSERT INTO public.time_workspaces(id,slug,name,mode,auto_join_all_teams,member_time_visibility,guest_access_enabled)
VALUES (pg_temp.rmid('ws'),'time-report-member-names','Member report names','organization',false,'everyone',true);
INSERT INTO public.time_members(id,workspace_id,auth_user_id,email,display_name,handle,role)
SELECT pg_temp.rmid(label),pg_temp.rmid('ws'),pg_temp.rmid('user-' || label),'report-name-' || label || '@example.test',
  CASE label WHEN 'owner' THEN 'Visible owner' WHEN 'peer' THEN 'Visible peer'
    WHEN 'outsider' THEN 'Hidden member name' ELSE 'Visible guest' END,'report-' || label,
  CASE label WHEN 'owner' THEN 'owner' WHEN 'guest' THEN 'guest' ELSE 'member' END
FROM unnest(ARRAY['owner','peer','outsider','guest']) label;
INSERT INTO public.time_teams(id,workspace_id,key,name,is_private)
VALUES (pg_temp.rmid('team'),pg_temp.rmid('ws'),'RNM','Shared report team',false),
  (pg_temp.rmid('private-team'),pg_temp.rmid('ws'),'RNP','Hidden report team',true);
INSERT INTO public.time_team_members(workspace_id,team_id,member_id,team_role)
SELECT pg_temp.rmid('ws'),pg_temp.rmid('team'),pg_temp.rmid(label),
  CASE label WHEN 'owner' THEN 'team_admin' ELSE 'member' END FROM unnest(ARRAY['owner','peer','guest']) label;
INSERT INTO public.time_team_members(workspace_id,team_id,member_id,team_role)
VALUES (pg_temp.rmid('ws'),pg_temp.rmid('private-team'),pg_temp.rmid('outsider'),'member');
INSERT INTO public.time_tasks(id,workspace_id,team_id,title)
VALUES (pg_temp.rmid('task'),pg_temp.rmid('ws'),pg_temp.rmid('team'),'Visible task'),
  (pg_temp.rmid('private-task'),pg_temp.rmid('ws'),pg_temp.rmid('private-team'),'Hidden task');

SET LOCAL ROLE authenticated;
SELECT pg_temp.rm_login('owner');
SELECT public.time_create_work_entry(pg_temp.rmid('ws'),pg_temp.rmid('owner-work'),
  jsonb_build_object('task_id',pg_temp.rmid('task'),'start_at','2021-01-05T09:00Z','end_at','2021-01-05T10:00Z'));
SELECT pg_temp.rm_login('peer');
SELECT public.time_create_work_entry(pg_temp.rmid('ws'),pg_temp.rmid('peer-work'),
  jsonb_build_object('task_id',pg_temp.rmid('task'),'start_at','2021-01-05T09:00Z','end_at','2021-01-05T09:30Z'));
SELECT pg_temp.rm_login('outsider');
SELECT public.time_create_work_entry(pg_temp.rmid('ws'),pg_temp.rmid('hidden-work'),
  jsonb_build_object('task_id',pg_temp.rmid('private-task'),'start_at','2021-01-05T09:00Z','end_at','2021-01-05T11:00Z'));
SELECT pg_temp.rm_login('peer');
SELECT public.time_create_work_entry(pg_temp.rmid('ws'),pg_temp.rmid('personal-work'),
  '{"title":"Personal private work","start_at":"2021-01-05T12:00Z","end_at":"2021-01-05T12:15Z"}');

SELECT is((SELECT count(*) FROM public.time_members WHERE id=pg_temp.rmid('owner')),0::bigint,
  'an ordinary member still cannot query a teammate raw identity');
SELECT results_eq($$SELECT r->>'title' FROM jsonb_array_elements(pg_temp.rm_report()->'rows') r ORDER BY r->>'title'$$,
  $$VALUES ('Visible owner'),('Visible peer')$$,'member groups resolve both visible directory names');
SELECT is(pg_temp.rm_report()->>'total_seconds','5400','resolving names leaves union time totals unchanged');
SELECT is((SELECT r->>'title' FROM jsonb_array_elements(pg_temp.rm_report()->'rows') r
  WHERE r->>'group_id'=pg_temp.rmid('owner')::text),'Visible owner','member group identity matches its directory title');
SELECT is(jsonb_array_length(pg_temp.rm_report(ARRAY[pg_temp.rmid('owner')])->'rows'),1,
  'an explicit member filter retains only that visible work group');
SELECT ok(pg_temp.rm_report()::text NOT LIKE '%Hidden member name%'
  AND pg_temp.rm_report()::text NOT LIKE '%report-name-owner@example.test%',
  'member titles add no hidden work names or raw teammate email');

SELECT pg_temp.rm_login('owner');
SELECT results_eq($$SELECT r->>'title' FROM jsonb_array_elements(pg_temp.rm_report()->'rows') r ORDER BY r->>'title'$$,
  $$VALUES ('Visible owner'),('Visible peer')$$,'workspace owners receive the same member group labels');
SELECT is(pg_temp.rm_report(NULL,false)->>'total_seconds','5400',
  'workspace reporting still excludes another member personal time and unjoined private-team work');
SELECT is(jsonb_array_length(pg_temp.rm_report(ARRAY[pg_temp.rmid('outsider')],false)->'rows'),0,
  'requesting a known hidden member id cannot expose their work or name');

SELECT pg_temp.rm_login('guest');
SELECT results_eq($$SELECT r->>'title' FROM jsonb_array_elements(pg_temp.rm_report()->'rows') r ORDER BY r->>'title'$$,
  $$VALUES ('Visible owner'),('Visible peer')$$,'guests resolve only names visible through the shared-team directory');
SELECT ok(pg_temp.rm_report(NULL,false)::text NOT LIKE '%Hidden member name%',
  'guest reports do not disclose names outside assigned teams');
SELECT is(jsonb_array_length(pg_temp.rm_report(ARRAY[pg_temp.rmid('outsider')],false)->'rows'),0,
  'guest member-id filters cannot bypass private work visibility');

RESET ROLE;
UPDATE public.time_members SET display_name='Renamed visible owner' WHERE id=pg_temp.rmid('owner');
SET LOCAL ROLE authenticated;
SELECT pg_temp.rm_login('peer');
SELECT is((SELECT r->>'title' FROM jsonb_array_elements(pg_temp.rm_report()->'rows') r
  WHERE r->>'group_id'=pg_temp.rmid('owner')::text),'Renamed visible owner',
  'reports use the current visible directory name after a rename');
RESET ROLE;
UPDATE public.time_members SET status='deactivated',deactivated_at=now() WHERE id=pg_temp.rmid('peer');
SET LOCAL ROLE authenticated;
SELECT pg_temp.rm_login('owner');
SELECT is((SELECT r->>'title' FROM jsonb_array_elements(pg_temp.rm_report()->'rows') r
  WHERE r->>'group_id'=pg_temp.rmid('peer')::text),'Visible peer',
  'historical work keeps a label when the existing directory still exposes a deactivated member');
SELECT * FROM finish();
ROLLBACK;
