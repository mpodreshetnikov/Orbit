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
INSERT INTO public.time_workspaces(id,slug,name,mode,auto_join_all_teams,time_zone)
VALUES (pg_temp.wt('ws'),'time-work-test','Tracking','organization',false,'America/Los_Angeles');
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
INSERT INTO public.time_projects(id,workspace_id,lead_team_id,name)
VALUES (pg_temp.wt('project'),pg_temp.wt('ws'),pg_temp.wt('team'),'Training');
UPDATE public.time_tasks SET project_id=pg_temp.wt('project') WHERE id=pg_temp.wt('task');
INSERT INTO public.time_weekly_goals(id,workspace_id,project_id,week_start,title)
VALUES (pg_temp.wt('goal'),pg_temp.wt('ws'),pg_temp.wt('project'),'2021-01-04','Run a half marathon');

SET LOCAL ROLE authenticated;
SELECT pg_temp.wt_login('owner');
SELECT * FROM public.time_apply_goal_action(pg_temp.wt('ws'),pg_temp.wt('goal'),1,'include',ARRAY[pg_temp.wt('task')]);
CREATE TEMP TABLE work_test(id uuid) ON COMMIT DROP;
INSERT INTO work_test SELECT (public.time_create_work_entry(pg_temp.wt('ws'),pg_temp.wt('request'),
  jsonb_build_object('task_id',pg_temp.wt('task'),'start_at','2021-01-05T11:00Z','end_at','2021-01-05T12:15Z'))).id;
SELECT (public.time_create_work_entry(pg_temp.wt('ws'),pg_temp.wt('request2'),jsonb_build_object('title','Stretch',
  'parallel_with_interval_id',i.id,'start_at','2021-01-05T12:00Z','end_at','2021-01-05T12:30Z'))).id
FROM public.time_work_intervals i JOIN work_test t ON i.session_id=t.id;

CREATE FUNCTION pg_temp.wt_period() RETURNS bigint LANGUAGE sql STABLE AS $$
  SELECT work_seconds FROM public.time_read_goal_periods(pg_temp.wt('ws'),'2021-01-04',pg_temp.wt('goal'))
$$;
CREATE FUNCTION pg_temp.wt_report() RETURNS jsonb LANGUAGE sql STABLE AS $$
  SELECT public.time_report(ARRAY[pg_temp.wt('owner')],'2021-01-04T00:00Z','2021-01-11T00:00Z',
    jsonb_build_object('workspace_id',pg_temp.wt('ws')),'project')
$$;
SELECT is((pg_temp.wt_report()->>'total_seconds')::int,5400,'parallel sessions count once per member');
SELECT is((pg_temp.wt_report()->>'overlap_seconds')::int,900,'report identifies the 15 minute overlap');
SELECT is(pg_temp.wt_report()->'source_seconds'->>'manual','5400','recording method uses union time');
SELECT is(jsonb_array_length(pg_temp.wt_report()->'days'),7,'report includes all days in the requested week');
SELECT is(pg_temp.wt_report()->'days'->1->>'seconds','5400','the day chart uses the same union');
SELECT is(jsonb_array_length(pg_temp.wt_report()->'rows'),2,'unassigned work has its own group');
SELECT is(public.time_union_seconds(ARRAY[pg_temp.wt('owner')],'2021-01-05T12:00Z','2021-01-05T12:10Z','{}'),
  600::bigint,'clipping overlapping sessions to a smaller range does not double count');
SELECT is(public.time_union_seconds(ARRAY[pg_temp.wt('owner')],'2021-01-05T00:00Z','2021-01-06T00:00Z',
  '{"include_no_project":false}'),4500::bigint,'excluding unassigned work only keeps the project');
SELECT is((SELECT own_seconds FROM public.time_task_fact(ARRAY[pg_temp.wt('task')])),4500::bigint,'actual by task');
SELECT is(pg_temp.wt_period(),4500::bigint,'only the time of linked tasks counts towards the goal');
SELECT public.time_apply_goal_action(pg_temp.wt('ws'),g.id,g.revision,'close')
FROM public.time_weekly_goals g WHERE g.id=pg_temp.wt('goal');
SELECT public.time_apply_work_action(pg_temp.wt('ws'),s.id,s.revision,'{"type":"trash_session"}')
FROM public.time_work_sessions s JOIN work_test t USING(id);
SELECT is(pg_temp.wt_report()->>'total_seconds','1800','the live report updates after trash');
SELECT is(pg_temp.wt_period(),4500::bigint,'the closed period retains its captured total');

SELECT (public.time_create_work_entry(pg_temp.wt('ws'),pg_temp.wt('different-local-day'),
  '{"title":"Early work","start_at":"2020-12-31T01:00Z","end_at":"2020-12-31T02:00Z"}')).id;
SELECT (public.time_create_work_entry(pg_temp.wt('ws'),pg_temp.wt('cross-report-midnight'),
  '{"title":"Late work","start_at":"2020-12-31T23:30Z","end_at":"2021-01-01T00:30Z"}')).id;
SELECT is(public.time_report(ARRAY[pg_temp.wt('owner')],'2020-12-31T00:00Z','2021-01-01T00:00Z',
  jsonb_build_object('workspace_id',pg_temp.wt('ws'),'time_zone','UTC'))->'days',
  '[{"day":"2020-12-31","seconds":5400}]'::jsonb,'the UTC chart includes work recorded on the previous local date');
SELECT is(public.time_report(ARRAY[pg_temp.wt('owner')],'2020-12-31T00:00Z','2021-01-02T00:00Z',
  jsonb_build_object('workspace_id',pg_temp.wt('ws')))->'days',
  '[{"day":"2020-12-31","seconds":5400},{"day":"2021-01-01","seconds":1800}]'::jsonb,
  'the default UTC chart splits work at UTC midnight');
SELECT is(public.time_report(ARRAY[pg_temp.wt('owner')],'2020-12-31T00:00Z','2021-01-02T00:00Z',
  jsonb_build_object('workspace_id',pg_temp.wt('ws'),'time_zone','America/Los_Angeles'))->'days',
  '[{"day":"2020-12-30","seconds":3600},{"day":"2020-12-31","seconds":3600},{"day":"2021-01-01","seconds":0}]'::jsonb,
  'the same instants can be reported by Los Angeles dates');
SELECT results_eq($$
  SELECT s.day,s.start_at,s.end_at,s.duration_seconds,s.tz
  FROM (VALUES ('2020-12-31T00:00Z'::timestamptz,'2021-01-01T00:00Z'::timestamptz),
    ('2021-01-01T00:00Z'::timestamptz,'2021-01-02T00:00Z'::timestamptz)) period(from_at,to_at)
  CROSS JOIN LATERAL public.time_interval_slices(ARRAY[pg_temp.wt('owner')],period.from_at,period.to_at,
    jsonb_build_object('workspace_id',pg_temp.wt('ws'),'time_zone','UTC')) s
  ORDER BY period.from_at,s.start_at
  $$,$$VALUES
    ('2020-12-31'::date,'2020-12-31T01:00Z'::timestamptz,'2020-12-31T02:00Z'::timestamptz,3600::bigint,'America/Los_Angeles'::text),
    ('2020-12-31'::date,'2020-12-31T23:30Z'::timestamptz,'2021-01-01T00:00Z'::timestamptz,1800::bigint,'America/Los_Angeles'::text),
    ('2021-01-01'::date,'2021-01-01T00:00Z'::timestamptz,'2021-01-01T00:30Z'::timestamptz,1800::bigint,'America/Los_Angeles'::text)
  $$,'UTC day drilldowns match their chart buckets and retain the recorded zone');
SELECT is(ARRAY(SELECT s.day FROM public.time_interval_slices(ARRAY[pg_temp.wt('owner')],
  '2020-12-31T00:00Z','2021-01-02T00:00Z',jsonb_build_object('workspace_id',pg_temp.wt('ws'))) s ORDER BY s.start_at),
  ARRAY['2020-12-30','2020-12-31']::date[],'record slices without a report zone still use recording dates');

SELECT pg_temp.wt_login('peer');
SELECT is(pg_temp.wt_report()->>'total_seconds','0','a teammate cannot read personal time without a team');
SELECT pg_temp.wt_login('outsider');
SELECT is(pg_temp.wt_period(),NULL::bigint,'a closed goal does not grant access outside the team');
SELECT is(pg_temp.wt_report()->>'total_seconds','0','an outsider sees no time in the report');
SELECT * FROM finish();
ROLLBACK;
