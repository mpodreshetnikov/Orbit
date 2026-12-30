BEGIN;
SELECT no_plan();
CREATE FUNCTION pg_temp.tcr(label text) RETURNS uuid LANGUAGE sql IMMUTABLE AS $$
  SELECT md5('time-timer-calendar-review-' || label)::uuid
$$;
CREATE FUNCTION pg_temp.tcr_login() RETURNS void LANGUAGE sql AS $$
  SELECT set_config('request.jwt.claims',jsonb_build_object('sub',pg_temp.tcr('user'),
    'email','tcr@example.test','role','authenticated','session_id',pg_temp.tcr('session'))::text,true)
$$;
CREATE FUNCTION pg_temp.tcr_revision() RETURNS integer LANGUAGE sql STABLE AS $$
  SELECT (public.time_read_timer(pg_temp.tcr('workspace'))->'state'->>'revision')::integer
$$;

INSERT INTO auth.users(id,email,aud,role)
VALUES (pg_temp.tcr('user'),'tcr@example.test','authenticated','authenticated');
INSERT INTO public.allowed_users(auth_user_id,email) VALUES (pg_temp.tcr('user'),'tcr@example.test');
INSERT INTO public.time_workspaces(id,slug,name,mode,auto_join_all_teams)
VALUES (pg_temp.tcr('workspace'),'time-timer-calendar-review','Review','organization',false);
INSERT INTO public.time_members(id,workspace_id,auth_user_id,email,display_name,handle,role)
VALUES (pg_temp.tcr('member'),pg_temp.tcr('workspace'),pg_temp.tcr('user'),'tcr@example.test','Member','tcr','member');
INSERT INTO public.time_member_settings(workspace_id,member_id,time_zone)
VALUES (pg_temp.tcr('workspace'),pg_temp.tcr('member'),'UTC');
INSERT INTO public.time_teams(id,workspace_id,key,name,is_private)
VALUES (pg_temp.tcr('team'),pg_temp.tcr('workspace'),'TCR','Shared',false),
  (pg_temp.tcr('private-team'),pg_temp.tcr('workspace'),'PCR','Private',true);
INSERT INTO public.time_team_members(workspace_id,team_id,member_id,team_role)
VALUES (pg_temp.tcr('workspace'),pg_temp.tcr('team'),pg_temp.tcr('member'),'team_admin'),
  (pg_temp.tcr('workspace'),pg_temp.tcr('private-team'),pg_temp.tcr('member'),'team_admin');
INSERT INTO public.time_tasks(id,workspace_id,team_id,title)
VALUES (pg_temp.tcr('private-task'),pg_temp.tcr('workspace'),pg_temp.tcr('private-team'),'Private title');
INSERT INTO public.time_calendar_accounts(id,workspace_id,member_id,provider_account_id,label,access_mode,granted_scopes)
VALUES (pg_temp.tcr('account'),pg_temp.tcr('workspace'),pg_temp.tcr('member'),'review-calendar','Calendar','read_write','{}');
UPDATE public.time_calendar_accounts SET settings = settings || '{"export_horizon_days":30}'::jsonb
WHERE id = pg_temp.tcr('account');
INSERT INTO public.time_calendar_credentials(account_id,refresh_token_enc,key_version,enc_nonce)
VALUES (pg_temp.tcr('account'),repeat('x',32),1,repeat('y',16));
INSERT INTO public.time_calendar_calendars(id,account_id,workspace_id,member_id,provider_calendar_id,summary,team_id,
  access_role,read_enabled,is_destination)
VALUES (pg_temp.tcr('calendar'),pg_temp.tcr('account'),pg_temp.tcr('workspace'),pg_temp.tcr('member'),
  'review-calendar','Destination',pg_temp.tcr('team'),'owner',true,true);

SET LOCAL ROLE authenticated;
SELECT pg_temp.tcr_login();
SELECT public.time_apply_timer_command(pg_temp.tcr('workspace'),pg_temp.tcr('start'),0,
  jsonb_build_object('type','start','task_id',pg_temp.tcr('private-task'),'device_id','review'));
SELECT public.time_apply_timer_command(pg_temp.tcr('workspace'),pg_temp.tcr('pause'),pg_temp.tcr_revision(),
  jsonb_build_object('type','pause','device_id','review'));
RESET ROLE;
DELETE FROM public.time_team_members WHERE team_id = pg_temp.tcr('private-team') AND member_id = pg_temp.tcr('member');
SET LOCAL ROLE authenticated;
SELECT pg_temp.tcr_login();
SELECT throws_ok(format('SELECT public.time_apply_timer_command(%L,%L,%s,%L)',pg_temp.tcr('workspace'),pg_temp.tcr('resume'),
  pg_temp.tcr_revision(),'{"type":"resume","device_id":"review"}'),'42501',NULL,
  'resume cannot snapshot task details after private team access is revoked');
SELECT lives_ok(format('SELECT public.time_apply_timer_command(%L,%L,%s,%L)',pg_temp.tcr('workspace'),pg_temp.tcr('stop'),
  pg_temp.tcr_revision(),'{"type":"stop","device_id":"review"}'),
  'stop still closes and cleans up a paused timer after access is revoked');
SELECT is((SELECT count(*) FROM public.time_timer_state WHERE member_id = pg_temp.tcr('member')),0::bigint,
  'stopping the inaccessible timer removes its state');
SELECT is((SELECT count(*) FROM public.time_work_sessions WHERE member_id = pg_temp.tcr('member') AND finished_at IS NULL),0::bigint,
  'stopping the inaccessible timer finishes every participant');

SELECT public.time_create_series(pg_temp.tcr('workspace'),pg_temp.tcr('series-request'),jsonb_build_object(
  'team_id',pg_temp.tcr('team'),'kind','meeting','title','Recurring meeting','anchor_date',(current_date + 35)::text,
  'preset','daily','time_mode','timed','start_time','10:00','duration_minutes',30));
RESET ROLE;
SELECT is((SELECT count(*) FROM public.time_calendar_links l JOIN public.time_plans p ON p.id = l.plan_id
  WHERE p.series_id = (SELECT id FROM public.time_recurrence_series WHERE member_id = pg_temp.tcr('member')
    AND title = 'Recurring meeting')),0::bigint,'pre-materialized meetings outside the current horizon are not exported');
UPDATE public.time_calendar_accounts SET settings = settings || '{"export_horizon_days":40}'::jsonb
WHERE id = pg_temp.tcr('account');
SELECT public.time_generate_recurrences();
SELECT is((SELECT count(*) FROM public.time_calendar_links l JOIN public.time_plans p ON p.id = l.plan_id
  WHERE p.series_id = (SELECT id FROM public.time_recurrence_series WHERE member_id = pg_temp.tcr('member')
    AND title = 'Recurring meeting')),5::bigint,
  'pre-materialized recurring meetings enter export when the consented horizon reaches them');
SELECT public.time_generate_recurrences();
SELECT is((SELECT count(*) FROM public.time_calendar_links l JOIN public.time_plans p ON p.id = l.plan_id
  WHERE p.series_id = (SELECT id FROM public.time_recurrence_series WHERE member_id = pg_temp.tcr('member')
    AND title = 'Recurring meeting')),5::bigint,'repeated generation does not duplicate calendar links');
SET LOCAL ROLE authenticated;
SELECT pg_temp.tcr_login();
SELECT public.time_calendar_set_export(pg_temp.tcr('workspace'),
  (SELECT id FROM public.time_plans WHERE series_id = (SELECT id FROM public.time_recurrence_series
    WHERE member_id = pg_temp.tcr('member') AND title = 'Recurring meeting') ORDER BY plan_date LIMIT 1),false,NULL);
RESET ROLE;
SELECT public.time_generate_recurrences();
SELECT is((SELECT count(*) FROM public.time_calendar_links l WHERE l.state = 'detached'
  AND l.provider_event_id LIKE 'orbit' || replace((SELECT id FROM public.time_plans WHERE series_id =
    (SELECT id FROM public.time_recurrence_series WHERE member_id = pg_temp.tcr('member')
      AND title = 'Recurring meeting') ORDER BY plan_date LIMIT 1)::text,'-','') || '%'),1::bigint,
  'a user-detached occurrence retains its detached link');
SELECT is((SELECT count(*) FROM public.time_calendar_links l JOIN public.time_plans p ON p.id = l.plan_id
  WHERE p.series_id = (SELECT id FROM public.time_recurrence_series WHERE member_id = pg_temp.tcr('member')
    AND title = 'Recurring meeting')),4::bigint,'the generator does not create a replacement link after opt-out');
SET LOCAL ROLE authenticated;
SELECT pg_temp.tcr_login();
SELECT public.time_create_series(pg_temp.tcr('workspace'),pg_temp.tcr('task-meetings-request'),jsonb_build_object(
  'team_id',pg_temp.tcr('team'),'kind','task','title','Timed task','anchor_date',(current_date + 2)::text,
  'preset','daily','end_kind','after','end_count',3,'time_mode','timed','start_time','11:00','duration_minutes',30));
RESET ROLE;
SELECT is((SELECT count(*) FROM public.time_calendar_links l JOIN public.time_plans p ON p.id = l.plan_id
  WHERE p.series_id = (SELECT id FROM public.time_recurrence_series WHERE member_id = pg_temp.tcr('member')
    AND title = 'Timed task')),0::bigint,'meeting-only consent excludes timed task recurrences');
UPDATE public.time_calendar_accounts SET settings = settings || '{"export_default":"all_timed"}'::jsonb
WHERE id = pg_temp.tcr('account');
SET LOCAL ROLE authenticated;
SELECT pg_temp.tcr_login();
SELECT public.time_create_series(pg_temp.tcr('workspace'),pg_temp.tcr('task-all-timed-request'),jsonb_build_object(
  'team_id',pg_temp.tcr('team'),'kind','task','title','Timed task opted in','anchor_date',(current_date + 2)::text,
  'preset','daily','end_kind','after','end_count',3,'time_mode','timed','start_time','11:00','duration_minutes',30));
RESET ROLE;
SELECT ok((SELECT count(*) > 0 FROM public.time_calendar_links l JOIN public.time_plans p ON p.id = l.plan_id
  WHERE p.series_id = (SELECT id FROM public.time_recurrence_series WHERE member_id = pg_temp.tcr('member')
    AND title = 'Timed task opted in')),'all-timed consent exports generated timed task occurrences');

SELECT * FROM finish();
ROLLBACK;
