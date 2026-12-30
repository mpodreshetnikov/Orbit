BEGIN;
SELECT no_plan();

CREATE FUNCTION pg_temp.wr(label text) RETURNS uuid LANGUAGE sql IMMUTABLE AS $$
  SELECT md5('time-recurrence-test-' || label)::uuid
$$;
CREATE FUNCTION pg_temp.wr_login(label text) RETURNS void LANGUAGE sql AS $$
  SELECT set_config('request.jwt.claims',jsonb_build_object('sub',pg_temp.wr('user-' || label),
    'email','wr-' || label || '@example.test','role','authenticated')::text,true)
$$;
CREATE FUNCTION pg_temp.wr_today() RETURNS date LANGUAGE sql STABLE AS $$
  SELECT (statement_timestamp() AT TIME ZONE 'America/New_York')::date
$$;
CREATE FUNCTION pg_temp.wr_rule(fields jsonb,first_day date,last_day date) RETURNS date[] LANGUAGE sql STABLE AS $$
  SELECT ARRAY(SELECT public.time_recurrence_dates(jsonb_populate_record(NULL::public.time_recurrence_series,
    '{"time_zone":"America/New_York","interval":1,"end_kind":"never"}'::jsonb || fields),first_day,last_day))
$$;

SELECT is(pg_temp.wr_rule('{"frequency":"month","monthly_pattern":"day_of_month","anchor_date":"2028-01-31"}',
  '2028-01-01','2028-05-31'),'{2028-01-31,2028-03-31,2028-05-31}'::date[],'monthly day 31 skips short months');
SELECT is(pg_temp.wr_rule('{"frequency":"month","monthly_pattern":"weekday_ordinal","month_ordinal":5,"weekdays":[5],"anchor_date":"2028-01-01"}',
  '2028-01-01','2028-03-31'),'{2028-01-28,2028-02-25,2028-03-31}'::date[],'last Friday uses the last occurrence in each month');
SELECT is(pg_temp.wr_rule('{"frequency":"year","anchor_date":"2028-02-29","end_kind":"after","end_count":2}',
  '2028-01-01','2036-12-31'),'{2028-02-29,2032-02-29}'::date[],'yearly leap day counts actual repetitions');
SELECT is(pg_temp.wr_rule('{"frequency":"week","interval":2,"weekdays":[1,3],"anchor_date":"2028-01-05","end_kind":"after","end_count":3}',
  '2028-01-06','2028-03-01'),'{2028-01-17,2028-01-19}'::date[],'biweekly rules count from the anchor before a backfill window');
SELECT is(pg_temp.wr_rule('{"frequency":"day","start_time":"02:30","anchor_date":"2028-03-11","end_kind":"after","end_count":3}',
  '2028-03-11','2028-03-20'),'{2028-03-11,2028-03-13,2028-03-14}'::date[],'DST gap is skipped without using up the repetition count');

INSERT INTO auth.users(id,email,aud,role)
SELECT pg_temp.wr('user-' || label),'wr-' || label || '@example.test','authenticated','authenticated' FROM unnest(ARRAY['owner','peer']) label;
INSERT INTO public.allowed_users(auth_user_id,email)
SELECT id,email FROM auth.users WHERE id IN (pg_temp.wr('user-owner'),pg_temp.wr('user-peer'));
INSERT INTO public.time_workspaces(id,slug,name,mode,auto_join_all_teams)
VALUES (pg_temp.wr('ws'),'time-recurrences-test','Recurrences','organization',false);
INSERT INTO public.time_members(id,workspace_id,auth_user_id,email,display_name,handle,role)
SELECT pg_temp.wr(label),pg_temp.wr('ws'),pg_temp.wr('user-' || label),'wr-' || label || '@example.test',
  initcap(label),'wr-' || label,CASE WHEN label = 'owner' THEN 'owner' ELSE 'member' END FROM unnest(ARRAY['owner','peer']) label;
INSERT INTO public.time_member_settings(workspace_id,member_id,time_zone)
VALUES (pg_temp.wr('ws'),pg_temp.wr('owner'),'America/New_York');
INSERT INTO public.time_teams(id,workspace_id,key,name) VALUES (pg_temp.wr('team'),pg_temp.wr('ws'),'RPT','Repeats');
INSERT INTO public.time_team_key_history(workspace_id,team_id,key)
VALUES (pg_temp.wr('ws'),pg_temp.wr('team'),'RPT');
INSERT INTO public.time_team_members(workspace_id,team_id,member_id,team_role)
VALUES (pg_temp.wr('ws'),pg_temp.wr('team'),pg_temp.wr('owner'),'team_admin'),
  (pg_temp.wr('ws'),pg_temp.wr('team'),pg_temp.wr('peer'),'member');

SET LOCAL ROLE authenticated;
SELECT pg_temp.wr_login('owner');
CREATE TEMP TABLE wr_ids(meet uuid,split uuid,manual uuid,skipped uuid,task_series uuid,task_slot uuid,task uuid,meet_fields jsonb)
  ON COMMIT DROP;
INSERT INTO wr_ids (meet_fields) VALUES (jsonb_build_object('kind','meeting','team_id',pg_temp.wr('team'),
  'title','Daily check-in','anchor_date',pg_temp.wr_today(),'preset','daily','time_mode','timed','start_time','10:00'));
UPDATE wr_ids SET meet = (public.time_create_series(pg_temp.wr('ws'),pg_temp.wr('meeting'),meet_fields)).id;
SELECT is((public.time_create_series(pg_temp.wr('ws'),pg_temp.wr('meeting'),(SELECT meet_fields FROM wr_ids))).id,
  (SELECT meet FROM wr_ids),'matching series creation request is idempotent');
SELECT is((SELECT count(*) FROM public.time_plans WHERE series_id = (SELECT meet FROM wr_ids)),90::bigint,'daily recurrence fills 90 local days');
RESET ROLE;
SELECT throws_ok(format('INSERT INTO public.time_plans (workspace_id,team_id,member_id,kind,title,plan_date,time_zone,time_mode,sort_order)
  VALUES (%L,%L,%L,''meeting'',''Invalid unscoped zone'',%L,''Not/AZone'',''date_only'',0)',
  pg_temp.wr('ws'),pg_temp.wr('team'),pg_temp.wr('owner'),pg_temp.wr_today() + 200),
  '23514','Expected a planner time zone','an unscoped insert still validates the exact IANA catalog');
SELECT throws_ok(format('INSERT INTO public.time_plans (workspace_id,team_id,member_id,kind,title,plan_date,time_zone,time_mode,sort_order,series_id,occurrence_date)
  VALUES (%L,%L,%L,''meeting'',''Invalid child zone'',%L,''Not/AZone'',''date_only'',0,%L,%L)',
  pg_temp.wr('ws'),pg_temp.wr('team'),pg_temp.wr('owner'),pg_temp.wr_today() + 201,
  (SELECT meet FROM wr_ids),pg_temp.wr_today() + 201),
  '23514','Expected a planner time zone','a child with a mismatched invalid zone does not inherit the series proof');
SAVEPOINT valid_mismatched_zone;
INSERT INTO public.time_plans (workspace_id,team_id,member_id,kind,title,plan_date,time_zone,time_mode,sort_order,series_id,occurrence_date)
VALUES (pg_temp.wr('ws'),pg_temp.wr('team'),pg_temp.wr('owner'),'meeting','Valid mismatched child zone',
  pg_temp.wr_today() + 202,'Europe/Paris','date_only',0,(SELECT meet FROM wr_ids),pg_temp.wr_today() + 202);
SELECT is((SELECT time_zone FROM public.time_plans WHERE series_id = (SELECT meet FROM wr_ids)
  AND occurrence_date = pg_temp.wr_today() + 202),'Europe/Paris','a valid mismatched child zone keeps existing catalog semantics');
ROLLBACK TO SAVEPOINT valid_mismatched_zone;
RELEASE SAVEPOINT valid_mismatched_zone;
SET LOCAL ROLE authenticated;
SELECT is(public.time_backfill_series(pg_temp.wr('ws'),pg_temp.wr_today() + 89),0,'an already-filled horizon does not create duplicates');
SELECT throws_ok(format('SELECT public.time_backfill_series(%L,%L)',pg_temp.wr('ws'),pg_temp.wr_today() + 367),
  '23514',NULL,'a client cannot backfill beyond the allowed horizon');
SELECT is(public.time_backfill_series(pg_temp.wr('ws'),pg_temp.wr_today() + 100),11,'bounded backfill adds the missing days once');
SELECT is((SELECT count(DISTINCT (starts_at AT TIME ZONE 'America/New_York')::time) FROM public.time_plans
  WHERE series_id = (SELECT meet FROM wr_ids)),1::bigint,'backfilled starts retain the series wall-clock time');
UPDATE wr_ids SET manual = (SELECT id FROM public.time_plans p WHERE p.series_id = meet AND p.occurrence_date = pg_temp.wr_today() + 2),
  skipped = (SELECT id FROM public.time_plans p WHERE p.series_id = meet AND p.occurrence_date = pg_temp.wr_today() + 3);
SELECT public.time_apply_plan_action(pg_temp.wr('ws'),(SELECT manual FROM wr_ids),1,'{"type":"update","title":"Local edit"}');
SELECT public.time_apply_plan_action(pg_temp.wr('ws'),(SELECT skipped FROM wr_ids),1,'{"type":"trash"}');
SELECT results_eq('SELECT kind FROM public.time_recurrence_exceptions ORDER BY occurrence_date',
  $$VALUES ('replace'),('skip')$$,'one-off edits and deletions record independent exceptions');
SELECT public.time_backfill_series(pg_temp.wr('ws'),pg_temp.wr_today() + 100);
SELECT ok((SELECT deleted_at IS NOT NULL FROM public.time_plans WHERE id = (SELECT skipped FROM wr_ids)),
  'backfill does not revive skipped occurrences');
SELECT public.time_apply_plan_action(pg_temp.wr('ws'),(SELECT skipped FROM wr_ids),2,'{"type":"restore"}');
SELECT is((SELECT count(*) FROM public.time_recurrence_exceptions WHERE kind = 'skip'),0::bigint,'restoring an occurrence removes its skip');
SELECT ok((public.time_preview_series_action(pg_temp.wr('ws'),(SELECT meet FROM wr_ids),pg_temp.wr_today() + 1)
  @> '{"revision":1,"affected_count":99,"preserved_exceptions":1}'::jsonb),'impact counts upcoming changes and manual exceptions');
UPDATE wr_ids SET split = (public.time_apply_series_action(pg_temp.wr('ws'),meet,1,
  jsonb_build_object('type','split','occurrence_date',pg_temp.wr_today() + 1,'fields','{"title":"New daily check-in"}'::jsonb))).id;
SELECT ok((SELECT revision = 2 AND end_date = pg_temp.wr_today() FROM public.time_recurrence_series WHERE id = (SELECT meet FROM wr_ids)),
  'splitting ends the former recurrence on the previous day');
SELECT ok((SELECT p.title = 'Local edit' AND p.series_id = i.meet AND p.is_exception FROM public.time_plans p JOIN wr_ids i ON p.id = i.manual),
  'splitting preserves a manual edit in the old recurrence');
SELECT is((SELECT count(*) FROM public.time_plans p JOIN wr_ids i ON p.series_id = i.split
  WHERE p.occurrence_date = pg_temp.wr_today() + 2 AND p.deleted_at IS NULL),0::bigint,'split does not duplicate a preserved occurrence');
SELECT public.time_apply_series_action(pg_temp.wr('ws'),(SELECT split FROM wr_ids),1,'{"type":"pause"}');
SELECT is((SELECT count(*) FROM public.time_plans p JOIN wr_ids i ON p.series_id = i.split WHERE p.deleted_at IS NULL),0::bigint,
  'pause hides unmodified upcoming slots');
SELECT public.time_apply_series_action(pg_temp.wr('ws'),(SELECT split FROM wr_ids),2,'{"type":"resume"}');
SELECT is((SELECT count(*) FROM public.time_plans p JOIN wr_ids i ON p.series_id = i.split WHERE p.deleted_at IS NULL),99::bigint,
  'resume restores original eligible slot rows without duplicating them');

UPDATE wr_ids SET task_series = (public.time_create_series(pg_temp.wr('ws'),pg_temp.wr('tasks'),
  jsonb_build_object('kind','task','team_id',pg_temp.wr('team'),'title','Read notes','anchor_date',pg_temp.wr_today() + 2,
    'preset','daily','end_kind','after','end_count',3,'time_mode','date_only','estimate_minutes',25))).id;
SELECT is((SELECT count(*) FROM public.time_plans p JOIN wr_ids i ON p.series_id = i.task_series WHERE p.task_id IS NULL),3::bigint,
  'future task occurrences begin as independent slots without task numbers');
UPDATE wr_ids SET task_slot = (SELECT p.id FROM public.time_plans p WHERE p.series_id = task_series ORDER BY p.occurrence_date LIMIT 1);
UPDATE wr_ids SET task = (public.time_materialize_plan_task(pg_temp.wr('ws'),task_slot,1)).task_id;
SELECT is((public.time_materialize_plan_task(pg_temp.wr('ws'),(SELECT task_slot FROM wr_ids),1)).task_id,
  (SELECT task FROM wr_ids),'opening a task occurrence twice allocates one task');
SELECT ok((SELECT t.source_series_id = i.task_series AND t.estimate = 25 FROM public.time_tasks t JOIN wr_ids i ON t.id = i.task),
  'materialized tasks keep recurrence provenance and a minute estimate');
SELECT public.time_update_task(pg_temp.wr('ws'),(SELECT task FROM wr_ids),1,jsonb_build_object('state_id',
  (SELECT id FROM public.time_workflow_states WHERE team_id = pg_temp.wr('team') AND type = 'completed' AND is_type_default)));
SELECT is((SELECT count(*) FROM public.time_plans p JOIN wr_ids i ON p.series_id = i.task_series WHERE p.completed_at IS NOT NULL),1::bigint,
  'completing an occurrence leaves other occurrences open');
SELECT pg_temp.wr_login('peer');
SELECT is((SELECT count(*) FROM public.time_recurrence_series WHERE workspace_id = pg_temp.wr('ws')),0::bigint,
  'teammates cannot read the owner’s recurrence templates');
SELECT is((SELECT count(*) FROM public.time_plans WHERE series_id = (SELECT task_series FROM wr_ids)),3::bigint,
  'team members retain ordinary access to occurrence slots');
SELECT throws_ok(format('SELECT public.time_apply_series_action(%L,%L,1,%L)',pg_temp.wr('ws'),(SELECT task_series FROM wr_ids),
  '{"type":"pause"}'),'42501',NULL,'teammates cannot edit another member’s recurrence');
SELECT pg_temp.wr_login('owner');
SELECT public.time_trash_task(pg_temp.wr('ws'),(SELECT task FROM wr_ids),2,false);
SELECT is((SELECT count(*) FROM public.time_plans WHERE id = (SELECT task_slot FROM wr_ids)),0::bigint,'task trash hides the occurrence');
SELECT public.time_purge_task(pg_temp.wr('ws'),(SELECT task FROM wr_ids),3);
SELECT is(public.time_backfill_series(pg_temp.wr('ws'),pg_temp.wr_today() + 100),0,'purging a task does not regenerate the same occurrence');
SELECT ok((SELECT permanent FROM public.time_recurrence_exceptions WHERE series_id = (SELECT task_series FROM wr_ids)
  AND occurrence_date = pg_temp.wr_today() + 2),'task purge permanently reserves its occurrence date');
RESET ROLE;
SELECT set_config('request.jwt.claims','{}',true);
SELECT public.time_generate_recurrences(((pg_temp.wr_today() + 2)::timestamp AT TIME ZONE 'America/New_York'));
SELECT is((SELECT count(*) FROM public.time_plans WHERE series_id = (SELECT task_series FROM wr_ids) AND task_id IS NOT NULL),1::bigint,
  'the background job materializes tasks one day ahead and skips the purged occurrence');
SELECT is(public.time_generate_recurrences(((pg_temp.wr_today() + 2)::timestamp AT TIME ZONE 'America/New_York')),0,
  'repeating the worker does not allocate another occurrence or reopen a terminal one');

SELECT * FROM finish();
ROLLBACK;
