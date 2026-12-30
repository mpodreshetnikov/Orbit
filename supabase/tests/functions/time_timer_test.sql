BEGIN;
SELECT no_plan();
CREATE FUNCTION pg_temp.wtm(label text) RETURNS uuid LANGUAGE sql IMMUTABLE AS $$
  SELECT md5('time-timer-test-' || label)::uuid
$$;
CREATE FUNCTION pg_temp.wtm_login(label text) RETURNS void LANGUAGE sql AS $$
  SELECT set_config('request.jwt.claims',jsonb_build_object('sub',pg_temp.wtm('user-' || label),
    'email','wtm-' || label || '@example.test','role','authenticated')::text,true)
$$;
CREATE FUNCTION pg_temp.wtm_before(p_minutes integer) RETURNS timestamptz LANGUAGE sql STABLE AS $$
  SELECT date_trunc('second',statement_timestamp()) - make_interval(mins => p_minutes)
$$;
CREATE FUNCTION pg_temp.wtm_revision() RETURNS integer LANGUAGE sql STABLE AS $$
  SELECT coalesce((public.time_read_timer(pg_temp.wtm('ws'))->'state'->>'revision')::integer,0)
$$;

INSERT INTO auth.users(id,email,aud,role)
SELECT pg_temp.wtm('user-' || label),'wtm-' || label || '@example.test','authenticated','authenticated'
FROM unnest(ARRAY['owner','peer','revoked','paused']) label;
INSERT INTO public.allowed_users(auth_user_id,email)
SELECT pg_temp.wtm('user-' || label),'wtm-' || label || '@example.test'
FROM unnest(ARRAY['owner','peer','revoked','paused']) label;
INSERT INTO public.time_workspaces(id,slug,name,mode,auto_join_all_teams)
VALUES (pg_temp.wtm('ws'),'time-timer-test','Timer','organization',false);
INSERT INTO public.time_members(id,workspace_id,auth_user_id,email,display_name,handle,role)
SELECT pg_temp.wtm(label),pg_temp.wtm('ws'),pg_temp.wtm('user-' || label),'wtm-' || label || '@example.test',
  initcap(label),'wtm-' || label,CASE WHEN label = 'owner' THEN 'owner' ELSE 'member' END
FROM unnest(ARRAY['owner','peer','revoked','paused']) label;
INSERT INTO public.time_member_settings(workspace_id,member_id,time_zone,prefs)
VALUES (pg_temp.wtm('ws'),pg_temp.wtm('owner'),'UTC','{}'),
  (pg_temp.wtm('ws'),pg_temp.wtm('peer'),'UTC','{"time_tracking":{"timer_cap_hours":4,"forgotten_notify_after_min":60}}'),
  (pg_temp.wtm('ws'),pg_temp.wtm('revoked'),'UTC','{}'),
  (pg_temp.wtm('ws'),pg_temp.wtm('paused'),'UTC','{}');
INSERT INTO public.time_teams(id,workspace_id,key,name,auto_start_on_timer) VALUES (pg_temp.wtm('team'),pg_temp.wtm('ws'),'TMR','Timer',true);
INSERT INTO public.time_team_members(workspace_id,team_id,member_id,team_role)
VALUES (pg_temp.wtm('ws'),pg_temp.wtm('team'),pg_temp.wtm('owner'),'team_admin'),(pg_temp.wtm('ws'),pg_temp.wtm('team'),pg_temp.wtm('peer'),'member');
INSERT INTO public.time_tasks(id,workspace_id,team_id,title)
VALUES (pg_temp.wtm('task'),pg_temp.wtm('ws'),pg_temp.wtm('team'),'Primary task'),
  (pg_temp.wtm('other'),pg_temp.wtm('ws'),pg_temp.wtm('team'),'Parallel task');
INSERT INTO public.time_teams(id,workspace_id,key,name,is_private)
VALUES (pg_temp.wtm('secret'),pg_temp.wtm('ws'),'SEC','Private',true);
INSERT INTO public.time_team_members(workspace_id,team_id,member_id,team_role)
VALUES (pg_temp.wtm('ws'),pg_temp.wtm('secret'),pg_temp.wtm('owner'),'team_admin');
INSERT INTO public.time_tasks(id,workspace_id,team_id,title)
VALUES (pg_temp.wtm('secret-task'),pg_temp.wtm('ws'),pg_temp.wtm('secret'),'Private task');

SET LOCAL ROLE authenticated;
SELECT pg_temp.wtm_login('owner');
CREATE TEMP TABLE wtm_ids(group_id uuid,revision integer,started timestamptz,pause_at timestamptz,stop_at timestamptz,participant uuid,discarded jsonb)
  ON COMMIT DROP;
CREATE TEMP TABLE wtm_timer_signal ON COMMIT DROP AS SELECT * FROM public.time_live_updates WITH NO DATA;
INSERT INTO wtm_ids (pause_at,stop_at) VALUES (pg_temp.wtm_before(90),pg_temp.wtm_before(60));
SELECT ok((public.time_read_timer(pg_temp.wtm('ws'))->'state') = 'null','timer initially has no state row');
SELECT public.time_apply_timer_command(pg_temp.wtm('ws'),pg_temp.wtm('start'),0,
  jsonb_build_object('type','start','task_id',pg_temp.wtm('task'),'started_ago',120,'device_id','phone'));
SELECT is((SELECT count(*) FROM public.time_live_updates WHERE workspace_id = pg_temp.wtm('ws') AND feature = 'timer'),
  1::bigint,'starting a timer creates an owner-scoped Realtime signal');
SELECT public.time_send_test_notification(pg_temp.wtm('ws'));
SELECT is((SELECT count(*) FROM public.time_live_updates WHERE workspace_id = pg_temp.wtm('ws') AND feature = 'inbox'),
  1::bigint,'an Inbox insert creates a Realtime signal');
UPDATE wtm_ids SET group_id = (SELECT parallel_group_id FROM public.time_timer_state),revision = pg_temp.wtm_revision(),
  started = (SELECT start_at FROM public.time_work_intervals WHERE end_at IS NULL);
SELECT ok((SELECT t.status = 'running' AND t.last_device_id = 'phone' AND i.tz = 'UTC' AND i.start_at < now() - interval '119 minutes'
  FROM public.time_timer_state t JOIN public.time_work_intervals i ON i.session_id = t.primary_session_id),
  'retroactive start records server-resolved time and the owner’s zone');
SELECT ok((SELECT s.type = 'started' AND t.is_unplanned FROM public.time_tasks t
  JOIN public.time_workflow_states s ON s.id = t.state_id WHERE t.id = pg_temp.wtm('task')),
  'timer start advances an open task and records unplanned work without a slot');
SELECT is((public.time_apply_timer_command(pg_temp.wtm('ws'),pg_temp.wtm('start'),0,
  jsonb_build_object('type','start','task_id',pg_temp.wtm('task'),'started_ago',120,'device_id','phone'))->'state'->>'revision')::integer,
  (SELECT revision FROM wtm_ids),'a retried request returns the current state without a second start');
SELECT throws_ok(format('SELECT public.time_apply_timer_command(%L,%L,0,%L)',pg_temp.wtm('ws'),pg_temp.wtm('stale'),'{"type":"pause"}'),
  'PT409','stale_revision','another device cannot use a stale revision');
SELECT public.time_apply_timer_command(pg_temp.wtm('ws'),pg_temp.wtm('parallel'),pg_temp.wtm_revision(),
  jsonb_build_object('type','add_parallel','task_id',pg_temp.wtm('other'),'client_at',pg_temp.wtm_before(110)));
SELECT is((SELECT count(*) FROM public.time_work_intervals WHERE end_at IS NULL AND deleted_at IS NULL),2::bigint,
  'parallel work opens a second interval in the same timer group');
SELECT public.time_apply_timer_command(pg_temp.wtm('ws'),pg_temp.wtm('pause'),pg_temp.wtm_revision(),
  jsonb_build_object('type','pause','at',(SELECT pause_at FROM wtm_ids),'device_id','laptop'));
SELECT results_eq('SELECT end_at FROM public.time_work_intervals WHERE deleted_at IS NULL ORDER BY id',
  'SELECT pause_at FROM wtm_ids UNION ALL SELECT pause_at FROM wtm_ids','retroactive pause closes all participants at one moment');
SELECT public.time_apply_timer_command(pg_temp.wtm('ws'),pg_temp.wtm('resume'),pg_temp.wtm_revision(),
  jsonb_build_object('type','resume','client_at',pg_temp.wtm_before(80)));
SELECT is((SELECT count(*) FROM public.time_work_intervals WHERE end_at IS NULL AND deleted_at IS NULL),2::bigint,
  'resuming opens fresh intervals for every participant');
UPDATE wtm_ids SET participant = (SELECT id FROM public.time_work_sessions WHERE task_id = pg_temp.wtm('other') AND finished_at IS NULL);
SELECT public.time_apply_timer_command(pg_temp.wtm('ws'),pg_temp.wtm('finish'),pg_temp.wtm_revision(),
  jsonb_build_object('type','finish_participant','session_id',(SELECT participant FROM wtm_ids),'client_at',pg_temp.wtm_before(75)));
SELECT is((SELECT count(*) FROM public.time_work_sessions WHERE finished_at IS NULL),1::bigint,'finishing a participant leaves the other running');
SELECT public.time_update_task(pg_temp.wtm('ws'),pg_temp.wtm('task'),
  (SELECT revision FROM public.time_tasks WHERE id = pg_temp.wtm('task')),jsonb_build_object('state_id',
  (SELECT id FROM public.time_workflow_states WHERE team_id = pg_temp.wtm('team') AND type = 'completed' AND is_type_default)));
SELECT ok((SELECT t.parallel_group_id = i.group_id AND s.task_id IS NULL AND t.status = 'running'
  FROM public.time_timer_state t JOIN public.time_work_sessions s ON s.id = t.primary_session_id CROSS JOIN wtm_ids i),
  'completing the last task keeps the timer running in the same group without a task');
SELECT is(jsonb_array_length(public.time_read_timer(pg_temp.wtm('ws'))->'sessions'),3,
  'the timer snapshot retains the elapsed sessions after switching');
SELECT pg_temp.wtm_login('peer');
SELECT is((SELECT count(*) FROM public.time_timer_state),0::bigint,'teammates cannot see live timer state');
SELECT is((SELECT count(*) FROM public.time_live_updates WHERE scope_id = pg_temp.wtm('owner')),0::bigint,
  'teammates cannot read another member’s timer, inbox and preference signals');
SELECT results_eq($$SELECT scope_id FROM public.time_live_updates WHERE feature = 'tasks'$$,
  $$SELECT pg_temp.wtm('team')$$,'a team member sees only task signals from their team');
SELECT pg_temp.wtm_login('owner');
INSERT INTO wtm_timer_signal SELECT * FROM public.time_live_updates
WHERE workspace_id = pg_temp.wtm('ws') AND feature = 'timer';
SELECT public.time_apply_timer_command(pg_temp.wtm('ws'),pg_temp.wtm('stop'),pg_temp.wtm_revision(),'{"type":"stop"}');
SELECT is(pg_temp.wtm_revision(),0,'stopping clears the one live timer row');
SELECT ok((SELECT signal.changed_at > previous.changed_at FROM public.time_live_updates signal
  JOIN wtm_timer_signal previous USING (id)),'deleting timer state updates the same Realtime signal');
SELECT set_config('request.jwt.claims',(current_setting('request.jwt.claims')::jsonb || '{"time_actor":null}'::jsonb)::text,true);
SELECT is((SELECT count(*) FROM public.time_live_updates),0::bigint,'a JWT with an agent claim cannot subscribe to human signals');
SELECT pg_temp.wtm_login('owner');
SELECT public.time_apply_timer_command(pg_temp.wtm('ws'),pg_temp.wtm('restart'),0,'{"type":"start"}');
SELECT ok(pg_temp.wtm_revision() > (SELECT revision FROM wtm_ids),'restart never reuses a prior revision');
SELECT public.time_apply_timer_command(pg_temp.wtm('ws'),pg_temp.wtm('extra-stop'),pg_temp.wtm_revision(),'{"type":"stop"}');
SELECT pg_temp.wtm_login('peer');
SELECT public.time_apply_timer_command(pg_temp.wtm('ws'),pg_temp.wtm('cap'),0,'{"type":"start","started_ago":360}');
RESET ROLE;
SELECT set_config('request.jwt.claims','{}',true);
SELECT is(public.time_dispatch_timer_maintenance(),1,'maintenance auto-stops the group after its configured cap');
SELECT is((SELECT extract(epoch FROM end_at - start_at)::integer FROM public.time_work_intervals
  WHERE closed_reason = 'auto_cap' AND needs_review),14400,'auto-stop closes at the cap and marks the record for review');
SELECT is((SELECT count(*) FROM public.time_notifications WHERE type = 'timer.auto_stopped'
  AND recipient_member_id = pg_temp.wtm('peer')),1::bigint,'auto-stop sends one inbox notice');
SELECT is(public.time_dispatch_timer_maintenance(),0,'repeating maintenance does not stop or notify twice');
SET LOCAL ROLE authenticated;
SELECT pg_temp.wtm_login('peer');
UPDATE wtm_ids SET started = date_trunc('second',statement_timestamp()) - interval '8 seconds';
SELECT public.time_apply_timer_command(pg_temp.wtm('ws'),pg_temp.wtm('quick-start'),0,
  jsonb_build_object('type','start','client_at',(SELECT started FROM wtm_ids)));
UPDATE wtm_ids SET discarded = public.time_apply_timer_command(pg_temp.wtm('ws'),pg_temp.wtm('quick-stop'),pg_temp.wtm_revision(),
  jsonb_build_object('type','stop','at',started + interval '3 seconds'))->'discarded';
SELECT is(jsonb_array_length((SELECT discarded FROM wtm_ids)),1,'a dropped interval returns its undo identity');
SELECT public.time_apply_work_action(pg_temp.wtm('ws'),(SELECT (discarded->0->>'id')::uuid FROM wtm_ids),
  (SELECT (discarded->0->>'revision')::integer FROM wtm_ids),'{"type":"restore_interval"}');
SELECT ok((SELECT i.deleted_at IS NULL AND i.end_at - i.start_at = interval '3 seconds' FROM public.time_work_intervals i
  JOIN wtm_ids w ON i.id = (w.discarded->0->>'id')::uuid),'undo restores the exact time without extending the interval');

SELECT pg_temp.wtm_login('revoked');
SELECT public.time_apply_timer_command(pg_temp.wtm('ws'),pg_temp.wtm('revoke-start'),0,
  '{"type":"start","started_ago":20}');
SELECT public.time_apply_timer_command(pg_temp.wtm('ws'),pg_temp.wtm('revoke-parallel'),pg_temp.wtm_revision(),
  jsonb_build_object('type','add_parallel','client_at',pg_temp.wtm_before(10)));
SELECT pg_temp.wtm_login('paused');
SELECT public.time_apply_timer_command(pg_temp.wtm('ws'),pg_temp.wtm('revoke-paused-start'),0,
  '{"type":"start","started_ago":20}');
UPDATE wtm_ids SET pause_at = pg_temp.wtm_before(10);
SELECT public.time_apply_timer_command(pg_temp.wtm('ws'),pg_temp.wtm('revoke-pause'),pg_temp.wtm_revision(),
  jsonb_build_object('type','pause','at',(SELECT pause_at FROM wtm_ids)));

SELECT pg_temp.wtm_login('owner');
SELECT public.time_set_member_active(pg_temp.wtm('ws'),pg_temp.wtm('revoked'),false);
SELECT is((SELECT count(*) FROM public.time_focus_events WHERE member_id = pg_temp.wtm('revoked')),
  0::bigint,'deactivating another member does not expose their private timer history');
SELECT pg_temp.wtm_login('revoked');
SELECT throws_ok(format('SELECT public.time_read_timer(%L)',pg_temp.wtm('ws')),
  '42501','Forbidden','the deactivated member cannot read timer state');
RESET ROLE;
SELECT is((SELECT count(*) FROM public.time_timer_state WHERE member_id = pg_temp.wtm('revoked')),
  0::bigint,'manual deactivation immediately clears the running timer');
SELECT is((SELECT count(*) FROM public.time_work_intervals i
  JOIN public.time_members m ON m.id = i.member_id
  WHERE i.member_id = pg_temp.wtm('revoked') AND i.end_at = m.deactivated_at
    AND i.updated_by IS NULL AND i.deleted_at IS NULL),
  2::bigint,'both parallel intervals are retained and end at deactivation');
SELECT is((SELECT count(*) FROM public.time_focus_events
  WHERE member_id = pg_temp.wtm('revoked') AND kind = 'auto_stop' AND device_id IS NULL),
  1::bigint,'the stop is recorded as a system event');
SELECT is((SELECT status FROM public.time_timer_state WHERE member_id = pg_temp.wtm('paused')),
  'paused','other members keep their own timer state');

DELETE FROM public.allowed_users WHERE auth_user_id = pg_temp.wtm('user-paused');
SELECT is((SELECT count(*) FROM public.time_timer_state WHERE member_id = pg_temp.wtm('paused')),
  0::bigint,'allowlist removal clears a paused timer');
SELECT results_eq($$SELECT i.end_at FROM public.time_work_intervals i
  WHERE i.member_id = pg_temp.wtm('paused') AND i.deleted_at IS NULL$$,
  'SELECT pause_at FROM wtm_ids','deactivation adds no elapsed work beyond the pause');
SELECT is((SELECT count(*) FROM public.time_work_sessions
  WHERE member_id IN (pg_temp.wtm('revoked'),pg_temp.wtm('paused')) AND finished_at IS NULL),
  0::bigint,'deactivation finishes every session in a running or paused group');
SET CONSTRAINTS ALL IMMEDIATE;
SELECT * FROM finish();
ROLLBACK;
