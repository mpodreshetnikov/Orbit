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

SET LOCAL ROLE service_role;
SELECT public.time_calendar_worker_claim(pg_temp.s6o('worker'),1);
SELECT set_config('test.s6o.insert',public.time_calendar_worker_claim_outbox(
  pg_temp.s6o('worker'),pg_temp.s6o('account'))::text,true);
SELECT set_config('test.s6o.event',current_setting('test.s6o.insert')::jsonb->>'provider_event_id',true);
SELECT ok(current_setting('test.s6o.event') ~ '^orbit[0-9a-f]{64}$','insert assigns a stable Google ID before network I/O');
SELECT public.time_calendar_worker_complete_outbox(pg_temp.s6o('worker'),
  (current_setting('test.s6o.insert')::jsonb->>'id')::uuid,pg_temp.s6o_event('Orbit meeting','09','inserted'));
RESET ROLE;
SELECT is((SELECT state FROM public.time_calendar_links WHERE id = current_setting('test.s6o.link')::uuid),'synced',
  'the insert response records the synchronized baseline');

SET LOCAL ROLE authenticated;
SELECT public.time_apply_plan_action(pg_temp.s6o('workspace'),id,revision,'{"type":"update","priority_override":3}')
FROM public.time_plans WHERE id = current_setting('test.s6o.plan')::uuid;
RESET ROLE;
SELECT is((SELECT count(*) FROM public.time_calendar_outbox WHERE link_id = current_setting('test.s6o.link')::uuid
  AND status = 'pending'),0::bigint,'editing an Orbit-only field queues no Google change');

SET LOCAL ROLE authenticated;
SELECT public.time_apply_plan_action(pg_temp.s6o('workspace'),id,revision,'{"type":"update","start_time":"10:00"}')
FROM public.time_plans WHERE id = current_setting('test.s6o.plan')::uuid;
SET LOCAL ROLE service_role;
SELECT set_config('test.s6o.patch',public.time_calendar_worker_claim_outbox(
  pg_temp.s6o('worker'),pg_temp.s6o('account'))::text,true);
SELECT set_config('test.s6o.patch',public.time_calendar_worker_prepare_patch(pg_temp.s6o('worker'),
  (current_setting('test.s6o.patch')::jsonb->>'id')::uuid,pg_temp.s6o_event('Google renamed','09','remote-title'))::text,true);
SELECT ok(current_setting('test.s6o.patch')::jsonb->'payload' ? 'start' AND
  NOT (current_setting('test.s6o.patch')::jsonb->'payload' ? 'title'),'independent changes merge without overwriting Google’s title');
SELECT is(current_setting('test.s6o.patch')::jsonb->>'remote_etag','remote-title','patch is prepared against the fresh ETag');
SELECT public.time_calendar_worker_complete_outbox(pg_temp.s6o('worker'),
  (current_setting('test.s6o.patch')::jsonb->>'id')::uuid,pg_temp.s6o_event('Google renamed','10','after-move'));
RESET ROLE;
SELECT ok((SELECT title = 'Google renamed' AND starts_at = '2030-07-12T10:00:00Z' AND priority_override = 3
  FROM public.time_plans WHERE id = current_setting('test.s6o.plan')::uuid),'merged local slot keeps independent Orbit fields');

SET LOCAL ROLE authenticated;
SELECT public.time_apply_plan_action(pg_temp.s6o('workspace'),id,revision,'{"type":"update","start_time":"11:00"}')
FROM public.time_plans WHERE id = current_setting('test.s6o.plan')::uuid;
SET LOCAL ROLE service_role;
SELECT public.time_calendar_worker_ingest(pg_temp.s6o('worker'),pg_temp.s6o('calendar'),
  jsonb_build_array(pg_temp.s6o_event('Google renamed','12','remote-time')),NULL,'sync1',NULL,'2030-07-01','2030-07-31');
RESET ROLE;
SELECT ok((SELECT state = 'conflict' AND conflict->'groups' = '["time"]'
  FROM public.time_calendar_links WHERE id = current_setting('test.s6o.link')::uuid),
  'changing the same time group on both sides records a conflict');
SET LOCAL ROLE authenticated;
SELECT public.time_calendar_resolve_conflict(pg_temp.s6o('workspace'),current_setting('test.s6o.link')::uuid,'time','google');
SELECT is((SELECT starts_at FROM public.time_plans WHERE id = current_setting('test.s6o.plan')::uuid),
  '2030-07-12T12:00:00Z'::timestamptz,'choosing Google resolves the time conflict and applies its time');
SELECT public.time_calendar_delete_event(pg_temp.s6o('workspace'),current_setting('test.s6o.link')::uuid);

RESET ROLE;
UPDATE public.time_calendar_links SET remote_etag = 'changed-after-confirmation',error_code = 'precondition_failed'
WHERE id = current_setting('test.s6o.link')::uuid;
SET LOCAL ROLE service_role;
SELECT set_config('test.s6o.delete',public.time_calendar_worker_claim_outbox(
  pg_temp.s6o('worker'),pg_temp.s6o('account'))::text,true);
SELECT is(current_setting('test.s6o.delete')::jsonb->>'op','delete','only the explicit calendar delete queues a Google deletion');
SELECT is(current_setting('test.s6o.delete')::jsonb->>'remote_etag','remote-time',
  'deletion never silently adopts a version fetched after confirmation');
SELECT public.time_calendar_worker_complete_outbox(pg_temp.s6o('worker'),(current_setting('test.s6o.delete')::jsonb->>'id')::uuid);
RESET ROLE;
SELECT ok((SELECT state = 'detached' AND plan_id IS NULL AND detached_at IS NOT NULL
  FROM public.time_calendar_links WHERE id = current_setting('test.s6o.link')::uuid),'remote deletion leaves a deduplication tombstone');
SELECT ok((SELECT deleted_at IS NULL FROM public.time_plans WHERE id = current_setting('test.s6o.plan')::uuid),
  'the explicit Google-only deletion keeps the Orbit slot');

SELECT ok((SELECT error_code IS NULL FROM public.time_calendar_links
  WHERE id = current_setting('test.s6o.link')::uuid), 'detaching clears the previous sync error');
SET LOCAL ROLE authenticated;
SELECT is(public.time_calendar_attention(pg_temp.s6o('workspace')),'[]'::jsonb,
  'detached slots never remain in the attention queue');
SELECT * FROM finish();
ROLLBACK;
