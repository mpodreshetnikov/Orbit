BEGIN;
SELECT no_plan();

CREATE FUNCTION pg_temp.tct(label text) RETURNS uuid LANGUAGE sql IMMUTABLE AS $$
  SELECT md5('time-calendar-task-title-' || label)::uuid
$$;
CREATE FUNCTION pg_temp.tct_sign_in() RETURNS void LANGUAGE sql AS $$
  SELECT set_config('request.jwt.claims',jsonb_build_object('sub',pg_temp.tct('user'),
    'email','tct@example.test','role','authenticated','session_id',pg_temp.tct('session'))::text,true)
$$;
CREATE FUNCTION pg_temp.tct_event(p_op jsonb) RETURNS jsonb LANGUAGE sql STABLE AS $$
  SELECT jsonb_build_object('provider_event_id',p_op->>'provider_event_id','status','confirmed','kind','single',
    'etag','"updated"','snapshot',(p_op->'baseline') || (p_op->'payload'),
    'payload',jsonb_build_object('orbit_plan_id',p_op->>'plan_id'),'can_write',true,'importable',true)
$$;

INSERT INTO auth.users(id,email,aud,role)
VALUES (pg_temp.tct('user'),'tct@example.test','authenticated','authenticated');
INSERT INTO public.allowed_users(auth_user_id,email) VALUES (pg_temp.tct('user'),'tct@example.test');
INSERT INTO public.time_workspaces(id,slug,name,mode)
VALUES (pg_temp.tct('workspace'),'time-calendar-task-title-test','Calendar task title test','organization');
INSERT INTO public.time_members(id,workspace_id,auth_user_id,email,display_name,handle,role)
VALUES (pg_temp.tct('member'),pg_temp.tct('workspace'),pg_temp.tct('user'),'tct@example.test','Member','tct','member');
INSERT INTO public.time_teams(id,workspace_id,key,name) VALUES (pg_temp.tct('team'),pg_temp.tct('workspace'),'TCT','Calendar');
INSERT INTO public.time_team_members(workspace_id,team_id,member_id,team_role)
VALUES (pg_temp.tct('workspace'),pg_temp.tct('team'),pg_temp.tct('member'),'member');
UPDATE public.time_calendar_accounts SET next_attempt_at = 'infinity';
INSERT INTO public.time_calendar_accounts(id,workspace_id,member_id,provider_account_id,label,access_mode,granted_scopes,settings)
VALUES (pg_temp.tct('account'),pg_temp.tct('workspace'),pg_temp.tct('member'),'task-title-google','Test','read_write','{}',
  '{"export_default":"meetings","export_title_mode":"full"}');
INSERT INTO public.time_calendar_credentials(account_id,refresh_token_enc,key_version,enc_nonce)
VALUES (pg_temp.tct('account'),repeat('x',32),1,repeat('y',16));
INSERT INTO public.time_calendar_calendars(id,account_id,workspace_id,member_id,provider_calendar_id,summary,team_id,
  access_role,read_enabled,is_destination)
VALUES (pg_temp.tct('calendar'),pg_temp.tct('account'),pg_temp.tct('workspace'),pg_temp.tct('member'),'remote-calendar',
  'Writable',pg_temp.tct('team'),'owner',true,false);

SET LOCAL ROLE authenticated;
SELECT pg_temp.tct_sign_in();
CREATE TEMP TABLE tct_ids(inherited_task uuid,inherited_plan uuid,override_task uuid,override_plan uuid,
  generic_task uuid,generic_plan uuid) ON COMMIT DROP;
INSERT INTO tct_ids DEFAULT VALUES;
UPDATE tct_ids SET inherited_task=public.time_create_task(pg_temp.tct('workspace'),pg_temp.tct('team'),
  'Original task',pg_temp.tct('create-inherited'),'{}');
UPDATE tct_ids SET inherited_plan=(public.time_create_plan(pg_temp.tct('workspace'),pg_temp.tct('create-plan-inherited'),
  jsonb_build_object('team_id',pg_temp.tct('team'),'task_id',inherited_task,'kind','task','time_mode','timed',
    'plan_date','2030-07-12','start_time','09:00','duration_minutes',30))).id;
UPDATE tct_ids SET override_task=public.time_create_task(pg_temp.tct('workspace'),pg_temp.tct('team'),
  'Override task',pg_temp.tct('create-override'),'{}');
UPDATE tct_ids SET override_plan=(public.time_create_plan(pg_temp.tct('workspace'),pg_temp.tct('create-plan-override'),
  jsonb_build_object('team_id',pg_temp.tct('team'),'task_id',override_task,'kind','task','title','User title',
    'time_mode','timed','plan_date','2030-07-12','start_time','10:00','duration_minutes',30))).id;
SELECT public.time_calendar_set_export(pg_temp.tct('workspace'),inherited_plan,true,pg_temp.tct('calendar')) FROM tct_ids;
SELECT public.time_calendar_set_export(pg_temp.tct('workspace'),override_plan,true,pg_temp.tct('calendar')) FROM tct_ids;
RESET ROLE;

SET LOCAL ROLE service_role;
SELECT public.time_calendar_worker_claim(pg_temp.tct('worker'),1);
SELECT set_config('test.tct.op',public.time_calendar_worker_claim_outbox(pg_temp.tct('worker'),pg_temp.tct('account'))::text,true);
SELECT public.time_calendar_worker_complete_outbox(pg_temp.tct('worker'),(current_setting('test.tct.op')::jsonb->>'id')::uuid,
  pg_temp.tct_event(current_setting('test.tct.op')::jsonb));
SELECT set_config('test.tct.op',public.time_calendar_worker_claim_outbox(pg_temp.tct('worker'),pg_temp.tct('account'))::text,true);
SELECT public.time_calendar_worker_complete_outbox(pg_temp.tct('worker'),(current_setting('test.tct.op')::jsonb->>'id')::uuid,
  pg_temp.tct_event(current_setting('test.tct.op')::jsonb));
RESET ROLE;

SET LOCAL ROLE authenticated;
SELECT public.time_update_task(pg_temp.tct('workspace'),inherited_task,1,'{"title":"Renamed task"}') FROM tct_ids;
SELECT public.time_update_task(pg_temp.tct('workspace'),override_task,1,'{"title":"Override renamed"}') FROM tct_ids;
RESET ROLE;
SELECT ok((SELECT op='patch' AND payload->>'title'='Renamed task'
  FROM public.time_calendar_outbox WHERE link_id IN (
    SELECT id FROM public.time_calendar_links WHERE plan_id=(SELECT inherited_plan FROM tct_ids)) AND status='pending'),
  'renaming an inherited task title queues the effective title for its calendar event');
SELECT is((SELECT count(*) FROM public.time_calendar_outbox q JOIN public.time_calendar_links l ON l.id=q.link_id
  WHERE l.plan_id=(SELECT override_plan FROM tct_ids) AND q.status='pending'),0::bigint,
  'renaming a task does not replace a user title override');

SET LOCAL ROLE authenticated;
SELECT public.time_update_task(pg_temp.tct('workspace'),inherited_task,2,'{"title":"Original task"}') FROM tct_ids;
RESET ROLE;
SELECT ok(NOT EXISTS (SELECT FROM public.time_calendar_outbox q JOIN public.time_calendar_links l ON l.id=q.link_id
  WHERE l.plan_id=(SELECT inherited_plan FROM tct_ids) AND q.status IN ('pending','failed')),
  'reverting a rename before delivery clears its stale patch');
SELECT is((SELECT revision FROM public.time_plans WHERE id=(SELECT inherited_plan FROM tct_ids)),
  1,'inherited title changes do not revise the work slot');
SET LOCAL ROLE authenticated;
SELECT public.time_update_task(pg_temp.tct('workspace'),inherited_task,3,'{"title":"Final title"}') FROM tct_ids;
RESET ROLE;
SET LOCAL ROLE service_role;
SELECT set_config('test.tct.op',public.time_calendar_worker_claim_outbox(pg_temp.tct('worker'),pg_temp.tct('account'))::text,true);
SELECT is(current_setting('test.tct.op')::jsonb->'payload'->>'title','Final title',
  'the worker receives only the final inherited title');
SELECT public.time_calendar_worker_complete_outbox(pg_temp.tct('worker'),(current_setting('test.tct.op')::jsonb->>'id')::uuid,
  pg_temp.tct_event(current_setting('test.tct.op')::jsonb));
RESET ROLE;

UPDATE public.time_calendar_accounts SET settings=settings || '{"export_title_mode":"generic"}'::jsonb
  WHERE id=pg_temp.tct('account');
SET LOCAL ROLE authenticated;
UPDATE tct_ids SET generic_task=public.time_create_task(pg_temp.tct('workspace'),pg_temp.tct('team'),
  'Generic before',pg_temp.tct('create-generic'),'{}');
UPDATE tct_ids SET generic_plan=(public.time_create_plan(pg_temp.tct('workspace'),pg_temp.tct('create-plan-generic'),
  jsonb_build_object('team_id',pg_temp.tct('team'),'task_id',generic_task,'kind','task','time_mode','timed',
    'plan_date','2030-07-12','start_time','11:00','duration_minutes',30))).id;
SELECT public.time_calendar_set_export(pg_temp.tct('workspace'),generic_plan,true,pg_temp.tct('calendar')) FROM tct_ids;
RESET ROLE;
SET LOCAL ROLE service_role;
SELECT set_config('test.tct.op',public.time_calendar_worker_claim_outbox(pg_temp.tct('worker'),pg_temp.tct('account'))::text,true);
SELECT is(current_setting('test.tct.op')::jsonb->'payload'->>'title','Busy','generic exports keep their fixed title');
SELECT public.time_calendar_worker_complete_outbox(pg_temp.tct('worker'),(current_setting('test.tct.op')::jsonb->>'id')::uuid,
  pg_temp.tct_event(current_setting('test.tct.op')::jsonb));
RESET ROLE;
SET LOCAL ROLE authenticated;
SELECT public.time_update_task(pg_temp.tct('workspace'),generic_task,1,'{"title":"Generic renamed"}') FROM tct_ids;
RESET ROLE;
SELECT is((SELECT count(*) FROM public.time_calendar_outbox q JOIN public.time_calendar_links l ON l.id=q.link_id
  WHERE l.plan_id=(SELECT generic_plan FROM tct_ids) AND q.status='pending'),0::bigint,
  'renaming an inherited task title leaves generic exports unchanged');

SELECT * FROM finish();
ROLLBACK;
