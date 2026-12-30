BEGIN;
SELECT no_plan();

CREATE FUNCTION pg_temp.s6o(label text) RETURNS uuid LANGUAGE sql IMMUTABLE AS $$
  SELECT md5('time-calendar-outbox-' || label)::uuid
$$;
CREATE FUNCTION pg_temp.s6o_sign_in() RETURNS void LANGUAGE sql AS $$
  SELECT set_config('request.jwt.claims',jsonb_build_object('sub',pg_temp.s6o('user'),
    'email','s6-outbox@example.test','role','authenticated','session_id',pg_temp.s6o('session'))::text,true)
$$;
CREATE FUNCTION pg_temp.s6o_event(p_title text,p_hour text,p_etag text) RETURNS jsonb LANGUAGE sql STABLE AS $$
  SELECT jsonb_build_object('provider_event_id',current_setting('test.s6o.event'),'status','confirmed','kind','single','etag',p_etag,
    'snapshot',jsonb_build_object('title',p_title,'start','2030-07-12T' || p_hour || ':00:00Z',
      'end','2030-07-12T' || p_hour || ':30:00Z','all_day',false,'time_zone','UTC','notes',NULL,'location',NULL),
    'payload',jsonb_build_object('orbit_plan_id',current_setting('test.s6o.plan')),'can_write',true,'importable',true)
$$;

INSERT INTO auth.users(id,email,aud,role)
VALUES (pg_temp.s6o('user'),'s6-outbox@example.test','authenticated','authenticated');
INSERT INTO public.allowed_users(auth_user_id,email) VALUES (pg_temp.s6o('user'),'s6-outbox@example.test');
INSERT INTO public.time_workspaces(id,slug,name,mode)
VALUES (pg_temp.s6o('workspace'),'time-calendar-outbox-test','Calendar outbox test','organization');
INSERT INTO public.time_members(id,workspace_id,auth_user_id,email,display_name,handle,role)
VALUES (pg_temp.s6o('member'),pg_temp.s6o('workspace'),pg_temp.s6o('user'),'s6-outbox@example.test','Member','s6-outbox','member');
INSERT INTO public.time_teams(id,workspace_id,key,name) VALUES (pg_temp.s6o('team'),pg_temp.s6o('workspace'),'GOU','Calendar');
INSERT INTO public.time_team_members(workspace_id,team_id,member_id,team_role)
VALUES (pg_temp.s6o('workspace'),pg_temp.s6o('team'),pg_temp.s6o('member'),'member');
UPDATE public.time_calendar_accounts SET next_attempt_at = 'infinity';
INSERT INTO public.time_calendar_accounts(id,workspace_id,member_id,provider_account_id,label,access_mode,granted_scopes)
VALUES (pg_temp.s6o('account'),pg_temp.s6o('workspace'),pg_temp.s6o('member'),'outbox-google','Test','read_write','{}');
INSERT INTO public.time_calendar_credentials(account_id,refresh_token_enc,key_version,enc_nonce)
VALUES (pg_temp.s6o('account'),repeat('x',32),1,repeat('y',16));
INSERT INTO public.time_calendar_calendars(id,account_id,workspace_id,member_id,provider_calendar_id,summary,team_id,
  access_role,read_enabled,is_destination)
VALUES (pg_temp.s6o('calendar'),pg_temp.s6o('account'),pg_temp.s6o('workspace'),pg_temp.s6o('member'),'remote-calendar',
  'Writable',pg_temp.s6o('team'),'owner',true,false);

SET LOCAL ROLE authenticated;
SELECT pg_temp.s6o_sign_in();
SELECT set_config('test.s6o.plan',(public.time_create_plan(pg_temp.s6o('workspace'),pg_temp.s6o('request'),
  jsonb_build_object('team_id',pg_temp.s6o('team'),'kind','meeting','title','Orbit meeting','time_mode','timed',
    'plan_date','2030-07-12','start_time','09:00','duration_minutes',30,'priority_override',2))).id::text,true);
RESET ROLE;
SELECT is((SELECT count(*) FROM public.time_calendar_outbox WHERE account_id = pg_temp.s6o('account')),0::bigint,
  'a connected calendar does not automatically write before destination consent');
SET LOCAL ROLE authenticated;
SELECT set_config('test.s6o.link',public.time_calendar_set_export(pg_temp.s6o('workspace'),
  current_setting('test.s6o.plan')::uuid,true,pg_temp.s6o('calendar'))::text,true);
RESET ROLE;
SELECT ok((SELECT op = 'insert' AND payload->>'title' = 'Orbit meeting'
  AND NOT (payload ?| ARRAY['priority_override','plan_id','task_id','completed_at','estimate_minutes'])
  FROM public.time_calendar_outbox WHERE link_id = current_setting('test.s6o.link')::uuid),
  'the queued insert includes only allowed event fields');

-- A successful insert whose response was lost must keep the actual attempted
-- snapshot even after the failed queued operation is replaced by local edits.
SET LOCAL ROLE service_role;
SELECT public.time_calendar_worker_claim(pg_temp.s6o('worker'),1);
SELECT set_config('test.s6o.insert',public.time_calendar_worker_claim_outbox(
  pg_temp.s6o('worker'),pg_temp.s6o('account'))::text,true);
SELECT set_config('test.s6o.event',current_setting('test.s6o.insert')::jsonb->>'provider_event_id',true);
SELECT public.time_calendar_worker_complete_outbox(pg_temp.s6o('worker'),
  (current_setting('test.s6o.insert')::jsonb->>'id')::uuid,NULL,'network_error',now());
SET LOCAL ROLE authenticated;
SELECT public.time_apply_plan_action(pg_temp.s6o('workspace'),id,revision,
  '{"type":"update","title":"Local retained","start_time":"10:00"}')
FROM public.time_plans WHERE id=current_setting('test.s6o.plan')::uuid;
RESET ROLE;
SELECT ok((SELECT payload->>'title'='Local retained' AND attempts=1 FROM public.time_calendar_outbox
  WHERE link_id=current_setting('test.s6o.link')::uuid AND status='pending'),
  'editing a failed insert replaces the queued payload while retaining its attempted status');
SELECT is((SELECT baseline->>'title' FROM public.time_calendar_links WHERE id=current_setting('test.s6o.link')::uuid),
  'Orbit meeting','the first sent insert snapshot survives the later edit');
SET LOCAL ROLE service_role;
SELECT public.time_calendar_worker_ingest(pg_temp.s6o('worker'),pg_temp.s6o('calendar'),
  jsonb_build_array(pg_temp.s6o_event('Orbit meeting','09','recovered')),NULL,'recovery1',NULL,'2030-07-01','2030-07-31');
RESET ROLE;
SELECT ok((SELECT title='Local retained' AND starts_at='2030-07-12T10:00:00Z' FROM public.time_plans
  WHERE id=current_setting('test.s6o.plan')::uuid),'recovering the original insert never overwrites later local title or time');
SELECT ok((SELECT state='pending_push' AND conflict IS NULL AND baseline->>'title'='Orbit meeting'
  FROM public.time_calendar_links WHERE id=current_setting('test.s6o.link')::uuid),
  'recovery identifies later local changes against the immutable sent snapshot');
SET LOCAL ROLE service_role;
SELECT set_config('test.s6o.patch',public.time_calendar_worker_claim_outbox(pg_temp.s6o('worker'),pg_temp.s6o('account'))::text,true);
SELECT is(current_setting('test.s6o.patch')::jsonb->>'op','patch','a recovered insert is retried as a patch');
SELECT set_config('test.s6o.patch',public.time_calendar_worker_prepare_patch(pg_temp.s6o('worker'),
  (current_setting('test.s6o.patch')::jsonb->>'id')::uuid,pg_temp.s6o_event('Orbit meeting','09','recovered'))::text,true);
SELECT ok(current_setting('test.s6o.patch')::jsonb->'payload'->>'title'='Local retained'
  AND current_setting('test.s6o.patch')::jsonb->'payload' ? 'start','the recovery patch sends the retained title and time');
SELECT public.time_calendar_worker_complete_outbox(pg_temp.s6o('worker'),
  (current_setting('test.s6o.patch')::jsonb->>'id')::uuid,pg_temp.s6o_event('Local retained','10','patched'));
RESET ROLE;
SELECT is((SELECT state FROM public.time_calendar_links WHERE id=current_setting('test.s6o.link')::uuid),
  'synced','a successful recovery patch completes normally');

-- Local edits while the original request is in flight create a second queued
-- operation. The immutable attempt must survive completion of the old operation.
SET LOCAL ROLE authenticated;
SELECT set_config('test.s6o.plan',(public.time_create_plan(pg_temp.s6o('workspace'),pg_temp.s6o('request2'),
  jsonb_build_object('team_id',pg_temp.s6o('team'),'kind','meeting','title','Orbit meeting','time_mode','timed',
    'plan_date','2030-07-12','start_time','09:00','duration_minutes',30))).id::text,true);
SELECT set_config('test.s6o.link',public.time_calendar_set_export(pg_temp.s6o('workspace'),
  current_setting('test.s6o.plan')::uuid,true,pg_temp.s6o('calendar'))::text,true);
SET LOCAL ROLE service_role;
SELECT set_config('test.s6o.insert',public.time_calendar_worker_claim_outbox(pg_temp.s6o('worker'),pg_temp.s6o('account'))::text,true);
SELECT set_config('test.s6o.event',current_setting('test.s6o.insert')::jsonb->>'provider_event_id',true);
SET LOCAL ROLE authenticated;
SELECT public.time_apply_plan_action(pg_temp.s6o('workspace'),id,revision,'{"type":"update","title":"Local in flight"}')
FROM public.time_plans WHERE id=current_setting('test.s6o.plan')::uuid;
SET LOCAL ROLE service_role;
SELECT public.time_calendar_worker_complete_outbox(pg_temp.s6o('worker'),
  (current_setting('test.s6o.insert')::jsonb->>'id')::uuid,NULL,'network_error',now());
SELECT public.time_calendar_worker_ingest(pg_temp.s6o('worker'),pg_temp.s6o('calendar'),
  jsonb_build_array(pg_temp.s6o_event('Remote independent edit','09','recovered-conflict')),
  NULL,'recovery2',NULL,'2030-07-01','2030-07-31');
RESET ROLE;
SELECT is((SELECT title FROM public.time_plans WHERE id=current_setting('test.s6o.plan')::uuid),
  'Local in flight','an in-flight local edit survives insert recovery');
SELECT ok((SELECT state='conflict' AND conflict->'groups'='["title"]'::jsonb FROM public.time_calendar_links
  WHERE id=current_setting('test.s6o.link')::uuid),'a remote change against the actual insert snapshot records a conflict');

-- A retry can recover directly through insert completion (Google 409 + GET),
-- with no preceding ingest and no other queued operation left after completion.
SET LOCAL ROLE authenticated;
SELECT set_config('test.s6o.plan',(public.time_create_plan(pg_temp.s6o('workspace'),pg_temp.s6o('request3'),
  jsonb_build_object('team_id',pg_temp.s6o('team'),'kind','meeting','title','Orbit meeting','time_mode','timed',
    'plan_date','2030-07-12','start_time','09:00','duration_minutes',30))).id::text,true);
SELECT set_config('test.s6o.link',public.time_calendar_set_export(pg_temp.s6o('workspace'),
  current_setting('test.s6o.plan')::uuid,true,pg_temp.s6o('calendar'))::text,true);
RESET ROLE;
-- Park the previous conflict's pending write so this claim targets the new insert.
UPDATE public.time_calendar_outbox SET next_attempt_at='infinity' WHERE status IN ('pending','failed')
  AND link_id<>current_setting('test.s6o.link')::uuid;
SET LOCAL ROLE service_role;
SELECT set_config('test.s6o.insert',public.time_calendar_worker_claim_outbox(pg_temp.s6o('worker'),pg_temp.s6o('account'))::text,true);
SELECT set_config('test.s6o.event',current_setting('test.s6o.insert')::jsonb->>'provider_event_id',true);
SELECT public.time_calendar_worker_complete_outbox(pg_temp.s6o('worker'),
  (current_setting('test.s6o.insert')::jsonb->>'id')::uuid,NULL,'network_error',now());
SET LOCAL ROLE authenticated;
SELECT public.time_apply_plan_action(pg_temp.s6o('workspace'),id,revision,
  '{"type":"update","title":"Local direct recovery","start_time":"10:00"}')
FROM public.time_plans WHERE id=current_setting('test.s6o.plan')::uuid;
SET LOCAL ROLE service_role;
SELECT set_config('test.s6o.insert',public.time_calendar_worker_claim_outbox(pg_temp.s6o('worker'),pg_temp.s6o('account'))::text,true);
SELECT public.time_calendar_worker_complete_outbox(pg_temp.s6o('worker'),
  (current_setting('test.s6o.insert')::jsonb->>'id')::uuid,pg_temp.s6o_event('Orbit meeting','09','direct-recovered'));
RESET ROLE;
SELECT ok((SELECT title='Local direct recovery' AND starts_at='2030-07-12T10:00:00Z' FROM public.time_plans
  WHERE id=current_setting('test.s6o.plan')::uuid),'409 and GET completion retains edits without preceding ingest');
SELECT ok((SELECT state='pending_push' AND conflict IS NULL AND baseline->>'title'='Orbit meeting'
  FROM public.time_calendar_links WHERE id=current_setting('test.s6o.link')::uuid),
  'direct insert completion compares with the sent attempt, not the mutable retry payload');
SELECT ok((SELECT op='patch' AND payload->>'title'='Local direct recovery' AND payload ? 'start'
  FROM public.time_calendar_outbox WHERE link_id=current_setting('test.s6o.link')::uuid AND status='pending'),
  'direct insert recovery queues the retained edits for a later patch');

CREATE FUNCTION pg_temp.s6o_google(p_response text,p_importable boolean) RETURNS jsonb LANGUAGE sql STABLE AS $$
  SELECT pg_temp.s6o_event('Google meeting','09','google-' || p_response) || jsonb_build_object(
    'provider_event_id','google-declined','payload',jsonb_build_object('self_response',p_response),
    'importable',p_importable)
$$;
SET LOCAL ROLE service_role;
SELECT public.time_calendar_worker_ingest(pg_temp.s6o('worker'),pg_temp.s6o('calendar'),
  jsonb_build_array(pg_temp.s6o_google('accepted',true)),NULL,'decline1',NULL,'2030-07-01','2030-07-31');
RESET ROLE;
SELECT set_config('test.s6o.google_plan',(SELECT plan_id::text FROM public.time_calendar_links
  WHERE calendar_id=pg_temp.s6o('calendar') AND provider_event_id='google-declined'),true);
SET LOCAL ROLE authenticated;
SELECT public.time_apply_plan_action(pg_temp.s6o('workspace'),id,revision,
  '{"type":"update","title":"Local before decline"}')
FROM public.time_plans WHERE id=current_setting('test.s6o.google_plan')::uuid;
RESET ROLE;
UPDATE public.time_calendar_outbox SET next_attempt_at='infinity' WHERE status IN ('pending','failed')
  AND link_id<>(SELECT id FROM public.time_calendar_links WHERE plan_id=current_setting('test.s6o.google_plan')::uuid);
SET LOCAL ROLE service_role;
SELECT set_config('test.s6o.google_op',public.time_calendar_worker_claim_outbox(
  pg_temp.s6o('worker'),pg_temp.s6o('account'))::text,true);
SELECT is(public.time_calendar_worker_ingest(pg_temp.s6o('worker'),pg_temp.s6o('calendar'),
  jsonb_build_array(pg_temp.s6o_google('declined',false)),NULL,'decline2',NULL,'2030-07-01','2030-07-31')->>'removed',
  '1','a newly declined existing import is counted as removed on the terminal page');
RESET ROLE;
SELECT ok((SELECT deleted_at IS NOT NULL FROM public.time_plans WHERE id=current_setting('test.s6o.google_plan')::uuid),
  'declining an imported event removes its planner projection and future reminders');
SELECT ok((SELECT state='paused' AND NOT can_write FROM public.time_calendar_links
  WHERE plan_id=current_setting('test.s6o.google_plan')::uuid),'exclusion pauses the existing link for reversible reimport');
SET LOCAL ROLE service_role;
SELECT public.time_calendar_worker_complete_outbox(pg_temp.s6o('worker'),
  (current_setting('test.s6o.google_op')::jsonb->>'id')::uuid,pg_temp.s6o_google('accepted',true));
RESET ROLE;
SELECT ok((SELECT l.state='paused' AND NOT l.can_write AND p.deleted_at IS NOT NULL
  FROM public.time_calendar_links l JOIN public.time_plans p ON p.id=l.plan_id
  WHERE p.id=current_setting('test.s6o.google_plan')::uuid),
  'a stale in-flight success cannot reactivate a projection excluded as declined');
SELECT ok(NOT EXISTS(SELECT FROM public.time_calendar_outbox q JOIN public.time_calendar_links l ON l.id=q.link_id
  WHERE l.plan_id=current_setting('test.s6o.google_plan')::uuid AND q.status IN ('pending','failed','in_flight')),
  'completing an excluded in-flight request closes it without queuing another write');
SET LOCAL ROLE service_role;
SELECT public.time_calendar_worker_ingest(pg_temp.s6o('worker'),pg_temp.s6o('calendar'),
  jsonb_build_array(jsonb_set(pg_temp.s6o_google('accepted',true),'{snapshot,title}','"Accepted new title"')),NULL,'decline3',NULL,'2030-07-01','2030-07-31');
RESET ROLE;
SELECT ok((SELECT deleted_at IS NULL AND title='Accepted new title' FROM public.time_plans WHERE id=current_setting('test.s6o.google_plan')::uuid),
  'accepting again restores the same projection with its changed remote title');
-- A completion response can itself be the first observation of the decline.
SET LOCAL ROLE authenticated;
SELECT public.time_apply_plan_action(pg_temp.s6o('workspace'),id,revision,
  '{"type":"update","title":"Local second edit"}')
FROM public.time_plans WHERE id=current_setting('test.s6o.google_plan')::uuid;
SET LOCAL ROLE service_role;
SELECT set_config('test.s6o.google_op',public.time_calendar_worker_claim_outbox(
  pg_temp.s6o('worker'),pg_temp.s6o('account'))::text,true);
SELECT public.time_calendar_worker_complete_outbox(pg_temp.s6o('worker'),
  (current_setting('test.s6o.google_op')::jsonb->>'id')::uuid,pg_temp.s6o_google('declined',false));
RESET ROLE;
SELECT ok((SELECT l.state='paused' AND NOT l.can_write AND p.deleted_at IS NOT NULL
  FROM public.time_calendar_links l JOIN public.time_plans p ON p.id=l.plan_id
  WHERE p.id=current_setting('test.s6o.google_plan')::uuid),
  'observing a decline in the completion response excludes the projection');
SELECT ok(NOT EXISTS(SELECT FROM public.time_calendar_outbox q JOIN public.time_calendar_links l ON l.id=q.link_id
  WHERE l.plan_id=current_setting('test.s6o.google_plan')::uuid AND q.status IN ('pending','failed','in_flight')),
  'completion never requeues a patch after merge excludes the declined projection');
SET LOCAL ROLE authenticated;
SELECT public.time_calendar_update_account(pg_temp.s6o('workspace'),pg_temp.s6o('account'),'{"import_declined":true}');
SET LOCAL ROLE service_role;
SELECT public.time_calendar_worker_ingest(pg_temp.s6o('worker'),pg_temp.s6o('calendar'),
  jsonb_build_array(pg_temp.s6o_google('declined',true)),NULL,'decline4',NULL,'2030-07-01','2030-07-31');
RESET ROLE;
SELECT ok((SELECT deleted_at IS NULL FROM public.time_plans WHERE id=current_setting('test.s6o.google_plan')::uuid),
  'the explicit import-declined setting keeps a declined projection');
SET LOCAL ROLE authenticated;
SELECT public.time_calendar_update_account(pg_temp.s6o('workspace'),pg_temp.s6o('account'),'{"import_declined":false}');
SET LOCAL ROLE service_role;
SELECT public.time_calendar_worker_ingest(pg_temp.s6o('worker'),pg_temp.s6o('calendar'),
  jsonb_build_array(pg_temp.s6o_google('declined',false)),NULL,'decline5',NULL,'2030-07-01','2030-07-31');
RESET ROLE;
SELECT ok((SELECT deleted_at IS NOT NULL FROM public.time_plans WHERE id=current_setting('test.s6o.google_plan')::uuid),
  'turning off import-declined removes an already imported declined event when reprocessed');
SET LOCAL ROLE service_role;
SELECT public.time_calendar_worker_ingest(pg_temp.s6o('worker'),pg_temp.s6o('calendar'),
  jsonb_build_array(pg_temp.s6o_google('accepted',false)),NULL,'decline6',NULL,'2030-07-01','2030-07-31');
RESET ROLE;
SELECT ok((SELECT deleted_at IS NULL FROM public.time_plans WHERE id=current_setting('test.s6o.google_plan')::uuid),
  'importable=false for a pull window does not exclude an accepted existing projection');
SELECT is((SELECT count(*) FROM public.time_calendar_links WHERE calendar_id=pg_temp.s6o('calendar')
  AND provider_event_id='google-declined'),1::bigint,'restoring an excluded import creates no duplicate link');
SET LOCAL ROLE service_role;
SELECT public.time_calendar_worker_ingest(pg_temp.s6o('worker'),pg_temp.s6o('calendar'),
  jsonb_build_array(pg_temp.s6o_event('Remote independent edit','09','orbit-declined') || jsonb_build_object(
    'payload',jsonb_build_object('orbit_plan_id',current_setting('test.s6o.plan'),'self_response','declined'),
    'importable',false)),NULL,'decline7',NULL,'2030-07-01','2030-07-31');
RESET ROLE;
SELECT ok((SELECT deleted_at IS NULL FROM public.time_plans WHERE id=current_setting('test.s6o.plan')::uuid),
  'declined-import exclusion never removes an Orbit-origin meeting');
SELECT * FROM finish();
ROLLBACK;
