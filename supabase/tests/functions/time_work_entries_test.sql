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
SET LOCAL ROLE authenticated;
SELECT pg_temp.wt_login('owner');
CREATE TEMP TABLE wt_entry(session_id uuid, interval_id uuid, payload jsonb) ON COMMIT DROP;
INSERT INTO wt_entry(payload) VALUES ('{"title":"Hydrate","start_at":"2021-01-05T23:45Z","end_at":"2021-01-06T00:15Z"}');
UPDATE wt_entry SET session_id=(public.time_create_work_entry(pg_temp.wt('ws'),pg_temp.wt('create'),payload)).id;
UPDATE wt_entry e SET interval_id=(SELECT id FROM public.time_work_intervals i WHERE i.session_id=e.session_id);
SELECT is((public.time_create_work_entry(pg_temp.wt('ws'),pg_temp.wt('create'),payload)).id,
  session_id,'retry with the same request ID returns the original session') FROM wt_entry;
SELECT is((SELECT count(*) FROM public.time_work_intervals),1::bigint,'retry leaves one interval');
SELECT throws_ok($$SELECT public.time_create_work_entry(pg_temp.wt('ws'),pg_temp.wt('create'),
  payload||'{"title":"Changed"}') FROM wt_entry$$,'22023',NULL,'a request ID cannot be reused for a different payload');
SELECT throws_ok($$SELECT public.time_create_work_entry(pg_temp.wt('ws'),gen_random_uuid(),
  '{"start_at":"2021-01-05T23:45:00Z","end_at":"2021-01-05T23:45:30Z"}')$$,'23514',NULL,'less than a minute is invalid');
SELECT throws_ok($$SELECT public.time_create_work_entry(pg_temp.wt('ws'),gen_random_uuid(),
  jsonb_build_object('start_at',now(),'end_at',now()+interval '20 minutes'))$$,'23514',NULL,'future manual time is invalid');
SELECT is((SELECT array_agg(duration_seconds ORDER BY day) FROM public.time_interval_slices(
  ARRAY[pg_temp.wt('owner')],'2021-01-05T23:00Z','2021-01-06T01:00Z','{"time_zone":"UTC"}')),
  ARRAY[900,900]::bigint[],'an interval crossing midnight is split into two days');
SELECT is(jsonb_array_length(public.time_preview_work_overlap(pg_temp.wt('ws'),'2021-01-06T00:10Z','2021-01-06T00:30Z')),
  1,'overlap preview includes a partial intersection');
SELECT is(jsonb_array_length(public.time_preview_work_overlap(pg_temp.wt('ws'),'2021-01-06T00:15Z','2021-01-06T00:30Z')),
  0,'touching endpoints are not an overlap');
SELECT throws_ok($$SELECT public.time_create_work_entry(pg_temp.wt('ws'),gen_random_uuid(),payload) FROM wt_entry$$,
  '23P01',NULL,'overlap must be intentional');
SELECT public.time_apply_work_action(pg_temp.wt('ws'),interval_id,1,
  '{"type":"edit_interval","start_at":"2021-01-05T23:40Z","end_at":"2021-01-06T00:15Z"}') FROM wt_entry;
SELECT is((SELECT extract(epoch FROM end_at-start_at)::int FROM public.time_work_intervals),2100,'edited interval is now 35 minutes');
SELECT throws_ok($$SELECT public.time_apply_work_action(pg_temp.wt('ws'),interval_id,1,'{"type":"trash_interval"}')
  FROM wt_entry$$,'PT409',NULL,'stale edits are rejected');
SELECT pg_temp.wt_login('peer');
SELECT is(jsonb_array_length(public.time_preview_work_overlap(pg_temp.wt('ws'),'2021-01-06T00:10Z','2021-01-06T00:30Z')),
  0,'private previews never reveal another member’s time');
SELECT throws_ok($$SELECT public.time_apply_work_action(pg_temp.wt('ws'),interval_id,2,'{"type":"trash_interval"}')
  FROM wt_entry$$,'42501',NULL,'another member cannot trash this interval');
SELECT pg_temp.wt_login('owner');
SELECT public.time_apply_work_action(pg_temp.wt('ws'),interval_id,2,'{"type":"trash_interval"}') FROM wt_entry;
SELECT is((SELECT count(*) FROM public.time_work_intervals WHERE deleted_at IS NULL),0::bigint,'trashed interval is inactive');
SELECT public.time_apply_work_action(pg_temp.wt('ws'),interval_id,3,'{"type":"restore_interval"}') FROM wt_entry;
SELECT is((SELECT count(*) FROM public.time_work_intervals WHERE deleted_at IS NULL),1::bigint,'the owner can restore the interval');
SELECT * FROM finish();
ROLLBACK;
