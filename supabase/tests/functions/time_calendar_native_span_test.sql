BEGIN;
SELECT no_plan();
CREATE FUNCTION pg_temp.tcs(label text) RETURNS uuid LANGUAGE sql IMMUTABLE AS $$
  SELECT md5('time-calendar-native-span-' || label)::uuid
$$;
CREATE FUNCTION pg_temp.tcs_sign_in() RETURNS void LANGUAGE sql AS $$
  SELECT set_config('request.jwt.claims',jsonb_build_object('sub',pg_temp.tcs('user'),
    'email','native-span@example.test','role','authenticated','session_id',pg_temp.tcs('session'))::text,true)
$$;
CREATE FUNCTION pg_temp.tcs_event(p_id text,p_title text,p_start text,p_end text,p_plan uuid DEFAULT NULL)
RETURNS jsonb LANGUAGE sql IMMUTABLE AS $$
  SELECT jsonb_build_object('provider_event_id',p_id,'status','confirmed','kind','single','etag','span-etag',
    'snapshot',jsonb_build_object('title',p_title,'start',p_start,'end',p_end,'all_day',length(p_start) = 10,
      'time_zone','UTC','notes',NULL,'location',NULL),
    'payload',jsonb_build_object('orbit_plan_id',p_plan,'visibility','default'),'can_write',true,'importable',true)
$$;

INSERT INTO auth.users(id,email,aud,role)
VALUES (pg_temp.tcs('user'),'native-span@example.test','authenticated','authenticated');
INSERT INTO public.allowed_users(auth_user_id,email) VALUES (pg_temp.tcs('user'),'native-span@example.test');
INSERT INTO public.time_workspaces(id,slug,name,mode,time_zone)
VALUES (pg_temp.tcs('workspace'),'time-calendar-native-span','Native span','organization','UTC');
INSERT INTO public.time_members(id,workspace_id,auth_user_id,email,display_name,handle,role)
VALUES (pg_temp.tcs('member'),pg_temp.tcs('workspace'),pg_temp.tcs('user'),'native-span@example.test','Member','native-span','member');
INSERT INTO public.time_teams(id,workspace_id,key,name)
VALUES (pg_temp.tcs('team'),pg_temp.tcs('workspace'),'CNS','Calendar spans');
INSERT INTO public.time_team_members(workspace_id,team_id,member_id,team_role)
VALUES (pg_temp.tcs('workspace'),pg_temp.tcs('team'),pg_temp.tcs('member'),'team_admin');
INSERT INTO public.time_member_settings(workspace_id,member_id,default_team_id,time_zone)
VALUES (pg_temp.tcs('workspace'),pg_temp.tcs('member'),pg_temp.tcs('team'),'UTC');
INSERT INTO public.time_calendar_accounts(id,workspace_id,member_id,provider_account_id,label,access_mode,granted_scopes)
VALUES (pg_temp.tcs('account'),pg_temp.tcs('workspace'),pg_temp.tcs('member'),'span-google','Calendar','read_write','{}');
INSERT INTO public.time_calendar_credentials(account_id,refresh_token_enc,key_version,enc_nonce)
VALUES (pg_temp.tcs('account'),repeat('x',32),1,repeat('y',16));

SET LOCAL ROLE service_role;
SELECT public.time_calendar_worker_claim(pg_temp.tcs('worker'),1);
SELECT public.time_calendar_worker_update_calendars(pg_temp.tcs('worker'),pg_temp.tcs('account'),
  '[{"provider_calendar_id":"span-primary","summary":"Primary","access_role":"owner","is_primary":true}]');
RESET ROLE;
SELECT set_config('test.tcs.calendar',(SELECT id::text FROM public.time_calendar_calendars
  WHERE account_id = pg_temp.tcs('account')),true);

SET LOCAL ROLE authenticated;
SELECT pg_temp.tcs_sign_in();
SELECT set_config('test.tcs.plan',(public.time_create_plan(pg_temp.tcs('workspace'),pg_temp.tcs('request'),jsonb_build_object(
  'kind','meeting','team_id',pg_temp.tcs('team'),'title','Native all-day event','plan_date','2030-03-31','time_mode','all_day'))).id::text,true);
SELECT set_config('test.tcs.link',public.time_calendar_set_export(pg_temp.tcs('workspace'),
  current_setting('test.tcs.plan')::uuid,true,current_setting('test.tcs.calendar')::uuid)::text,true);
RESET ROLE;
SET LOCAL ROLE service_role;
SELECT set_config('test.tcs.insert',public.time_calendar_worker_claim_outbox(
  pg_temp.tcs('worker'),pg_temp.tcs('account'))::text,true);
SELECT public.time_calendar_worker_complete_outbox(pg_temp.tcs('worker'),
  (current_setting('test.tcs.insert')::jsonb->>'id')::uuid,
  pg_temp.tcs_event(current_setting('test.tcs.insert')::jsonb->>'provider_event_id',
    'Native all-day event','2030-03-31','2030-04-01',current_setting('test.tcs.plan')::uuid));
SELECT public.time_calendar_worker_ingest(pg_temp.tcs('worker'),current_setting('test.tcs.calendar')::uuid,
  jsonb_build_array(
    pg_temp.tcs_event(current_setting('test.tcs.insert')::jsonb->>'provider_event_id',
      'Native all-day event','2030-03-30','2030-04-03',current_setting('test.tcs.plan')::uuid),
    pg_temp.tcs_event('separate-all-day','Separate imported event','2030-03-31','2030-04-02')),
  'next-page',NULL,'2030-03-01T00:00:00Z','2030-03-01','2030-05-01');
RESET ROLE;
SELECT ok((SELECT source = 'native' AND time_mode = 'all_day' AND span_days = 4 AND plan_date = '2030-03-30'
  FROM public.time_plans WHERE id = current_setting('test.tcs.plan')::uuid),
  'a multi-day Google all-day edit updates its exported native slot');
SELECT is((SELECT page_token FROM public.time_calendar_calendars WHERE id = current_setting('test.tcs.calendar')::uuid),
  'next-page','the multi-day edit does not block the rest of the calendar page');
SELECT is((SELECT count(*) FROM public.time_plans WHERE title = 'Separate imported event' AND source = 'calendar'),
  1::bigint,'other events on the same page still import');
SELECT set_config('test.tcs.import',(SELECT plan_id FROM public.time_calendar_links WHERE
  calendar_id = current_setting('test.tcs.calendar')::uuid AND provider_event_id = 'separate-all-day')::text,true);
SELECT is((SELECT span_days::integer FROM public.time_plans WHERE id = current_setting('test.tcs.import')::uuid),
  2,'the imported event starts with its actual multi-day span');

SET LOCAL ROLE authenticated;
SELECT pg_temp.tcs_sign_in();
SELECT public.time_apply_plan_action(pg_temp.tcs('workspace'),id,revision,
  '{"type":"update","time_mode":"timed","start_time":"10:00","duration_minutes":45}')
FROM public.time_plans WHERE id IN (current_setting('test.tcs.plan')::uuid,current_setting('test.tcs.import')::uuid);
RESET ROLE;
SELECT ok((SELECT time_mode = 'timed' AND span_days = 1 AND duration_minutes = 45
  FROM public.time_plans WHERE id = current_setting('test.tcs.plan')::uuid),
  'converting a multi-day all-day plan to timed mode normalizes and persists a one-day span');
SELECT ok(EXISTS (SELECT FROM public.time_calendar_outbox WHERE link_id = current_setting('test.tcs.link')::uuid
  AND op = 'patch' AND status = 'pending'),'the timed conversion queues a Google patch');
SELECT ok(EXISTS (SELECT FROM public.time_plans p JOIN public.time_calendar_links l ON l.plan_id = p.id
  JOIN public.time_calendar_outbox q ON q.link_id = l.id WHERE p.id = current_setting('test.tcs.import')::uuid
  AND p.source = 'calendar' AND p.time_mode = 'timed' AND p.span_days = 1 AND q.op = 'patch'
  AND q.status = 'pending' AND q.payload->>'all_day' = 'false'),
  'a writable multi-day import can also be saved as a timed event and queued');

SELECT * FROM finish();
ROLLBACK;
