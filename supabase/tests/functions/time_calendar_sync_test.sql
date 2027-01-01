BEGIN;
SELECT no_plan();

CREATE FUNCTION pg_temp.s6(label text) RETURNS uuid LANGUAGE sql IMMUTABLE AS $$
  SELECT md5('time-calendar-sync-' || label)::uuid
$$;
CREATE FUNCTION pg_temp.s6_sign_in(label text) RETURNS void LANGUAGE sql AS $$
  SELECT set_config('request.jwt.claims',jsonb_build_object('sub',pg_temp.s6('user-' || label),
    'email','s6-sync-' || label || '@example.test','role','authenticated','session_id',pg_temp.s6('session'))::text,true)
$$;
CREATE FUNCTION pg_temp.s6_agent() RETURNS void LANGUAGE sql AS $$
  SELECT set_config('request.jwt.claims',jsonb_build_object('sub',pg_temp.s6('user-member'),
    'email','s6-sync-member@example.test','role','authenticated','time_actor',pg_temp.s6('agent'),
    'time_grant',pg_temp.s6('agent-grant'),'time_scopes',ARRAY['time:read','time:draft'])::text,true)
$$;
CREATE FUNCTION pg_temp.s6_event(p_id text,p_title text,p_start text,p_end text,p_visibility text DEFAULT 'default',
  p_orbit_id uuid DEFAULT NULL,p_etag text DEFAULT 'etag1') RETURNS jsonb LANGUAGE sql IMMUTABLE AS $$
  SELECT jsonb_build_object('provider_event_id',p_id,'status','confirmed','kind','single','etag',p_etag,
    'snapshot',jsonb_build_object('title',p_title,'start',p_start,'end',p_end,'all_day',length(p_start) = 10,
      'time_zone','UTC','notes','private-note-marker','location','private-location-marker'),
    'payload',jsonb_build_object('visibility',p_visibility,'orbit_plan_id',p_orbit_id),
    'can_write',true,'importable',true)
$$;

INSERT INTO auth.users(id,email,aud,role)
SELECT pg_temp.s6('user-' || label),'s6-sync-' || label || '@example.test','authenticated','authenticated'
FROM unnest(ARRAY['owner','member']) label;
INSERT INTO public.allowed_users(auth_user_id,email)
SELECT id,email FROM auth.users WHERE id IN (pg_temp.s6('user-owner'),pg_temp.s6('user-member'));
INSERT INTO public.time_workspaces(id,slug,name,mode,time_zone)
VALUES (pg_temp.s6('workspace'),'time-calendar-sync-test','Calendar sync test','organization','Europe/Berlin');
INSERT INTO public.time_members(id,workspace_id,auth_user_id,email,display_name,handle,role)
SELECT pg_temp.s6(label),pg_temp.s6('workspace'),pg_temp.s6('user-' || label),'s6-sync-' || label || '@example.test',
  initcap(label),'s6-sync-' || label,label FROM unnest(ARRAY['owner','member']) label;
INSERT INTO public.time_teams(id,workspace_id,key,name) VALUES (pg_temp.s6('team'),pg_temp.s6('workspace'),'GSY','Calendar');
INSERT INTO public.time_team_members(workspace_id,team_id,member_id,team_role)
SELECT pg_temp.s6('workspace'),pg_temp.s6('team'),pg_temp.s6(label),
  CASE WHEN label = 'owner' THEN 'team_admin' ELSE 'member' END FROM unnest(ARRAY['owner','member']) label;
INSERT INTO public.mcp_oauth_clients(client_id,redirect_uris,scope)
VALUES ('s6-sync-agent-fixture',ARRAY['https://example.test/never-call'],'time:read time:draft');
INSERT INTO public.time_members(id,workspace_id,display_name,handle,kind,role,origin,agent_client_id,sponsor_member_id)
VALUES (pg_temp.s6('agent'),pg_temp.s6('workspace'),'Assistant','s6-sync-assistant','agent','agent','agent',
  's6-sync-agent-fixture',pg_temp.s6('member'));
INSERT INTO public.time_teams(id,workspace_id,key,name) VALUES (pg_temp.s6('other-team'),pg_temp.s6('workspace'),'GSO','Other team');
INSERT INTO public.time_team_members(workspace_id,team_id,member_id,team_role)
SELECT pg_temp.s6('workspace'),pg_temp.s6(team),pg_temp.s6(member),'member'
FROM unnest(ARRAY['team','other-team']) team CROSS JOIN unnest(ARRAY['member','agent']) member
WHERE (team,member) <> ('team','member');
INSERT INTO public.time_member_settings(workspace_id,member_id,default_team_id)
VALUES (pg_temp.s6('workspace'),pg_temp.s6('member'),pg_temp.s6('team'));
INSERT INTO public.mcp_oauth_grants(id,client_id,auth_user_id,user_email,scope,access_token_hash,access_token_expires_at)
VALUES (pg_temp.s6('agent-grant'),'s6-sync-agent-fixture',pg_temp.s6('user-member'),'s6-sync-member@example.test',
  'time:read time:draft','s6-sync-token-placeholder',now() + interval '1 hour');
INSERT INTO public.time_agent_grants(grant_id,workspace_id,agent_member_id,sponsor_member_id,scopes,registered_by_member_id,consented_team_id)
VALUES (pg_temp.s6('agent-grant'),pg_temp.s6('workspace'),pg_temp.s6('agent'),pg_temp.s6('member'),
  ARRAY['time:read','time:draft'],pg_temp.s6('member'),pg_temp.s6('team'));
INSERT INTO public.time_plans (workspace_id,team_id,member_id,kind,title,plan_date,time_zone,time_mode,sort_order)
VALUES (pg_temp.s6('workspace'),pg_temp.s6('other-team'),pg_temp.s6('member'),'meeting','other-team-marker',
  '2030-03-31','Europe/Berlin','date_only',1024);
UPDATE public.time_calendar_accounts SET next_attempt_at = 'infinity';
INSERT INTO public.time_calendar_accounts(id,workspace_id,member_id,provider_account_id,label,access_mode,granted_scopes)
VALUES (pg_temp.s6('account'),pg_temp.s6('workspace'),pg_temp.s6('member'),'google-user','Remote account','read_write','{}');
INSERT INTO public.time_calendar_credentials(account_id,refresh_token_enc,key_version,enc_nonce)
VALUES (pg_temp.s6('account'),repeat('x',32),1,repeat('y',16));

SET LOCAL ROLE service_role;
SELECT is((public.time_calendar_worker_claim(pg_temp.s6('worker'),1)->0->>'account_id')::uuid,
  pg_temp.s6('account'),'an eligible account is leased to the service worker');
SELECT is(public.time_calendar_worker_claim(pg_temp.s6('other-worker'),1),'[]'::jsonb,
  'a second worker cannot lease a running sync');
SELECT public.time_calendar_worker_update_calendars(pg_temp.s6('worker'),pg_temp.s6('account'),
  '[{"provider_calendar_id":"primary","summary":"Calendar","access_role":"owner","is_primary":true}]');
RESET ROLE;
SELECT set_config('test.s6.calendar',(SELECT id::text FROM public.time_calendar_calendars WHERE account_id = pg_temp.s6('account')),true);
SELECT ok((SELECT read_enabled AND NOT is_destination FROM public.time_calendar_calendars
  WHERE id = current_setting('test.s6.calendar')::uuid),'reading the primary requires no implicit authorization to write');

SET LOCAL ROLE service_role;
SELECT is((public.time_calendar_worker_ingest(pg_temp.s6('worker'),current_setting('test.s6.calendar')::uuid,
  jsonb_build_array(pg_temp.s6_event('event1','private-title-marker','2030-03-30T23:30:00Z','2030-03-31T01:00:00Z','private')),
  'page2',NULL,'2030-03-01T00:00:00Z','2030-03-01','2030-05-01')->>'imported')::int,1,'service imported the first page');
RESET ROLE;
SELECT ok((SELECT page_token = 'page2' AND sync_token IS NULL FROM public.time_calendar_calendars
  WHERE id = current_setting('test.s6.calendar')::uuid),'page progress does not advance the final cursor');
SELECT ok((SELECT plan_date = '2030-03-31' AND time_zone = 'Europe/Berlin' AND duration_minutes = 90
  AND source = 'calendar' AND task_id IS NULL AND visibility = 'private' FROM public.time_plans WHERE workspace_id = pg_temp.s6('workspace') AND title = 'private-title-marker'),
  'imports use the member’s local day and preserve real duration across DST');
SELECT ok(NOT EXISTS (SELECT FROM public.time_activity WHERE workspace_id = pg_temp.s6('workspace')
  AND (context::text LIKE '%private-title-marker%' OR changes::text LIKE '%private-note-marker%'
    OR changes::text LIKE '%private-location-marker%')),
  'activity omits imported titles, notes, and locations');

SET LOCAL ROLE service_role;
SELECT public.time_calendar_worker_ingest(pg_temp.s6('worker'),current_setting('test.s6.calendar')::uuid,
  jsonb_build_array(pg_temp.s6_event('event2','All day event','2030-03-30','2030-04-03')),
  NULL,'sync1','2030-03-01T00:00:00Z','2030-03-01','2030-05-01');
RESET ROLE;
SELECT ok((SELECT time_mode = 'all_day' AND starts_at IS NULL AND span_days = 4
  FROM public.time_plans WHERE workspace_id = pg_temp.s6('workspace') AND title = 'All day event'),'all-day spans use exclusive end dates');
SELECT ok((SELECT page_token IS NULL AND sync_token = 'sync1' FROM public.time_calendar_calendars
  WHERE id = current_setting('test.s6.calendar')::uuid),'the terminal page advances the increment cursor');
SELECT set_config('test.s6.plan',(SELECT id::text FROM public.time_plans WHERE workspace_id = pg_temp.s6('workspace') AND title = 'private-title-marker'),true);

SET LOCAL ROLE authenticated;
SELECT pg_temp.s6_agent();
SELECT is((SELECT count(*) FROM jsonb_array_elements(public.time_calendar_range(pg_temp.s6('workspace'),
  '2030-03-31','2030-03-31')) slot WHERE slot->>'title' = 'Busy'),2::bigint,
  'a sponsor’s default agent scope returns only masked owned calendar windows in the consented team');
SELECT ok(public.time_calendar_range(pg_temp.s6('workspace'),'2030-03-31','2030-03-31')::text
  !~ '(private-title-marker|private-note-marker|private-location-marker|other-team-marker)',
  'a consented agent cannot see private text or the other team’s plans');
SELECT pg_temp.s6_sign_in('member');
SELECT public.time_calendar_update_account(pg_temp.s6('workspace'),pg_temp.s6('account'),'{"agent_read":"off"}');
SELECT pg_temp.s6_agent();
SELECT is(public.time_calendar_range(pg_temp.s6('workspace'),'2030-03-31','2030-03-31'),'[]'::jsonb,
  'turning agent calendar reads off takes effect for an existing grant');
SELECT pg_temp.s6_sign_in('member');
SELECT public.time_calendar_update_account(pg_temp.s6('workspace'),pg_temp.s6('account'),'{"agent_read":"details"}');
SELECT pg_temp.s6_agent();
SELECT is((SELECT slot->>'title' FROM jsonb_array_elements(public.time_calendar_range(pg_temp.s6('workspace'),
  '2030-03-31','2030-03-31')) slot WHERE slot->>'id' = current_setting('test.s6.plan')),
  'private-title-marker','the sponsor can explicitly grant their agent calendar details');
SELECT throws_ok(format('SELECT public.time_calendar_update_account(%L,%L,%L)',
  pg_temp.s6('workspace'),pg_temp.s6('account'),'{"agent_read":"off"}'),'42501',NULL,'an agent cannot change calendar settings');
SELECT set_config('test.s6.draft',(public.time_agent_create_draft(pg_temp.s6('workspace'),'Calendar proposal',
  jsonb_build_array(jsonb_build_object('op_key','edit','type','plan.update','target',current_setting('test.s6.plan'),
    'expected_revision',1,'args',jsonb_build_object('title','Proposed update'))))).id::text,true);
SELECT is((SELECT base_snapshot->>'title' FROM public.time_draft_ops WHERE draft_id = current_setting('test.s6.draft')::uuid),
  'private-title-marker','a detail-authorized agent may propose an edit to the private meeting');
SELECT pg_temp.s6_sign_in('member');
SELECT public.time_calendar_update_account(pg_temp.s6('workspace'),pg_temp.s6('account'),'{"agent_read":"busy"}');
SELECT pg_temp.s6_agent();
SELECT is((SELECT count(*) FROM public.time_draft_ops WHERE draft_id = current_setting('test.s6.draft')::uuid),0::bigint,
  'reducing calendar access also hides formerly authorized draft snapshots from the agent');
RESET ROLE;

SET LOCAL ROLE authenticated;
SELECT pg_temp.s6_sign_in('owner');
SELECT is(public.time_calendar_range(pg_temp.s6('workspace'),'2030-03-30','2030-04-04'),'[]'::jsonb,
  'workspace owner and team admin do not see private imported slots');
SELECT is((SELECT count(*) FROM public.time_plans WHERE id = current_setting('test.s6.plan')::uuid),0::bigint,
  'direct slot reads cannot bypass privacy');
SELECT pg_temp.s6_sign_in('member');
SELECT public.time_calendar_update_calendar(pg_temp.s6('workspace'),current_setting('test.s6.calendar')::uuid,'{"share_mode":"details"}');
SELECT pg_temp.s6_sign_in('owner');
SELECT is((SELECT row->>'title' FROM jsonb_array_elements(public.time_calendar_range(pg_temp.s6('workspace'),
  '2030-03-31','2030-03-31')) row WHERE row->>'visibility' = 'busy'),'Busy',
  'Google-private events are masked even on a detailed calendar');
SELECT ok((SELECT NOT (row ?| ARRAY['calendar','notes','location','task_id','source'])
  FROM jsonb_array_elements(public.time_calendar_range(pg_temp.s6('workspace'),'2030-03-31','2030-03-31')) row
  WHERE row->>'visibility' = 'busy'),'busy projections contain no notes, location, task or connection markers');
SELECT is((SELECT row->>'title' FROM jsonb_array_elements(public.time_calendar_range(pg_temp.s6('workspace'),
  '2030-04-02','2030-04-02')) row),'All day event','detailed all-day event is visible on the final covered day');

SET LOCAL ROLE service_role;
SELECT public.time_calendar_worker_reset_cursor(pg_temp.s6('worker'),current_setting('test.s6.calendar')::uuid);
SELECT public.time_calendar_worker_ingest(pg_temp.s6('worker'),current_setting('test.s6.calendar')::uuid,'[]',
  NULL,'sync2','2030-03-01T00:00:00Z','2030-03-01','2030-05-01');
RESET ROLE;
SELECT is((SELECT count(*) FROM public.time_plans WHERE workspace_id = pg_temp.s6('workspace') AND deleted_at IS NULL AND source = 'calendar'),2::bigint,
  'an empty healthy response after 410 does not remove local data');
SET LOCAL ROLE service_role;
SELECT public.time_calendar_worker_ingest(pg_temp.s6('worker'),current_setting('test.s6.calendar')::uuid,
  '[{"provider_event_id":"event1","status":"cancelled","kind":"single"}]',
  'page3',NULL,NULL,'2030-03-01','2030-05-01');
RESET ROLE;
SELECT ok((SELECT deleted_at IS NULL FROM public.time_plans WHERE id = current_setting('test.s6.plan')::uuid),
  'a cancellation does not apply until all pages are available');
SET LOCAL ROLE service_role;
SELECT public.time_calendar_worker_ingest(pg_temp.s6('worker'),current_setting('test.s6.calendar')::uuid,'[]',
  NULL,'sync3',NULL,'2030-03-01','2030-05-01');
RESET ROLE;
SELECT ok((SELECT deleted_at IS NOT NULL FROM public.time_plans WHERE id = current_setting('test.s6.plan')::uuid),
  'explicit cancellation trashes an imported meeting without dependents');

SET LOCAL ROLE authenticated;
SELECT pg_temp.s6_sign_in('member');
SELECT public.time_calendar_update_calendar(pg_temp.s6('workspace'),current_setting('test.s6.calendar')::uuid,
  '{"is_destination":true}');
SELECT set_config('test.s6.native',(public.time_create_plan(pg_temp.s6('workspace'),pg_temp.s6('native-request'),
  jsonb_build_object('team_id',pg_temp.s6('team'),'kind','meeting','title','Orbit meeting','time_mode','timed',
    'plan_date','2030-03-31','start_time','09:00','duration_minutes',30))).id::text,true);
SELECT public.time_calendar_set_export(pg_temp.s6('workspace'),current_setting('test.s6.native')::uuid,
  true,current_setting('test.s6.calendar')::uuid);
RESET ROLE;
SELECT is((SELECT count(*) FROM public.time_calendar_outbox WHERE account_id = pg_temp.s6('account')),1::bigint,
  'the destination has an outstanding export before reading is disabled');
SET LOCAL ROLE authenticated;
SELECT public.time_calendar_update_calendar(pg_temp.s6('workspace'),current_setting('test.s6.calendar')::uuid,
  '{"read_enabled":false}');
SELECT public.time_calendar_update_calendar(pg_temp.s6('workspace'),current_setting('test.s6.calendar')::uuid,
  '{"read_enabled":true}');
RESET ROLE;
SELECT ok(NOT EXISTS (SELECT FROM public.time_calendar_links WHERE plan_id = current_setting('test.s6.native')::uuid)
  AND NOT EXISTS (SELECT FROM public.time_calendar_outbox WHERE account_id = pg_temp.s6('account'))
  AND NOT (SELECT is_destination FROM public.time_calendar_calendars WHERE id = current_setting('test.s6.calendar')::uuid),
  're-enabling reading leaves the former export detached and the write destination disabled');

SET LOCAL ROLE service_role;
SELECT public.time_calendar_worker_ingest(pg_temp.s6('worker'),current_setting('test.s6.calendar')::uuid,
  jsonb_build_array(pg_temp.s6_event('retained','Retained meeting','2030-03-31T12:00:00Z','2030-03-31T13:00:00Z')),
  NULL,'sync4','2030-03-01T00:00:00Z','2030-03-01','2030-05-01');
SELECT public.time_calendar_worker_set_channel(pg_temp.s6('worker'),pg_temp.s6('account'),NULL,
  pg_temp.s6('list-channel'),'list-resource',now() + interval '1 day');
SELECT public.time_calendar_worker_set_channel(pg_temp.s6('worker'),pg_temp.s6('account'),current_setting('test.s6.calendar')::uuid,
  pg_temp.s6('event-channel'),'event-resource',now() + interval '1 day');
SELECT public.time_calendar_worker_ingest(pg_temp.s6('worker'),current_setting('test.s6.calendar')::uuid,
  '[{"provider_event_id":"retained","status":"cancelled","kind":"single"}]',
  'uncommitted-deletions',NULL,NULL,'2030-03-01','2030-05-01');

SET LOCAL ROLE authenticated;
SELECT pg_temp.s6_sign_in('owner');
SELECT throws_ok(format('SELECT public.time_calendar_disconnect(%L,%L,true)',pg_temp.s6('workspace'),pg_temp.s6('account')),
  '42501',NULL,'a workspace owner cannot disconnect another member’s account');
SELECT pg_temp.s6_sign_in('member');
SELECT public.time_calendar_set_export(pg_temp.s6('workspace'),current_setting('test.s6.native')::uuid,
  true,current_setting('test.s6.calendar')::uuid);
SELECT public.time_calendar_disconnect(pg_temp.s6('workspace'),pg_temp.s6('account'),true);
RESET ROLE;
SELECT ok((SELECT status = 'disconnected' AND worker_id IS NULL AND cardinality(granted_scopes) = 0
  FROM public.time_calendar_accounts WHERE id = pg_temp.s6('account'))
  AND NOT EXISTS (SELECT FROM public.time_calendar_credentials WHERE account_id = pg_temp.s6('account'))
  AND NOT EXISTS (SELECT FROM public.time_calendar_channels WHERE account_id = pg_temp.s6('account')),
  'disconnect retires the grant, leases and both watch types');
SELECT ok(NOT EXISTS (SELECT FROM public.time_calendar_events WHERE calendar_id = current_setting('test.s6.calendar')::uuid)
  AND NOT EXISTS (SELECT FROM public.time_calendar_pending_deletions WHERE calendar_id = current_setting('test.s6.calendar')::uuid)
  AND NOT EXISTS (SELECT FROM public.time_calendar_outbox WHERE account_id = pg_temp.s6('account'))
  AND NOT EXISTS (SELECT FROM public.time_calendar_links WHERE calendar_id = current_setting('test.s6.calendar')::uuid
    AND (plan_id IS NOT NULL OR state <> 'detached' OR baseline <> '{}' OR remote_etag IS NOT NULL)),
  'disconnect erases the mirror and all queued work and leaves only deduplication tombstones');
SELECT ok((SELECT visibility = 'private' AND deleted_at IS NULL AND NOT is_read_only
  FROM public.time_plans WHERE workspace_id = pg_temp.s6('workspace') AND title = 'Retained meeting'),
  'kept imported meetings become editable private local slots');

SET LOCAL ROLE authenticated;
SELECT public.time_calendar_connect_start(pg_temp.s6('workspace'),'read_write',repeat('a',64),repeat('x',43),pg_temp.s6('account'));
SELECT set_config('test.s6.reconnect',public.time_calendar_connect_consume(repeat('a',64))->>'consent_id',true);
SET LOCAL ROLE service_role;
SELECT throws_ok(format('SELECT public.time_calendar_connect_complete(%L,%L,%L,%L,%L,1,%L)',
  current_setting('test.s6.reconnect'),'wrong-google-user','Wrong account','{}',repeat('x',32),repeat('y',16)),
  'PT409',NULL,'reconnecting the old account requires the same Google identity');
SELECT is(public.time_calendar_connect_complete(current_setting('test.s6.reconnect')::uuid,'google-user','Reconnected',
  ARRAY['https://www.googleapis.com/auth/calendar.events','https://www.googleapis.com/auth/calendar.calendarlist.readonly'],
  repeat('x',32),1,repeat('y',16))->>'status','active','the same Google identity can authorize a clean reconnect');
SELECT public.time_calendar_worker_claim(pg_temp.s6('reconnect-worker'),1);
SELECT public.time_calendar_worker_update_calendars(pg_temp.s6('reconnect-worker'),pg_temp.s6('account'),
  '[{"provider_calendar_id":"primary","summary":"Current Google roster","access_role":"owner","is_primary":true}]');
SELECT is(public.time_calendar_worker_claim_outbox(pg_temp.s6('reconnect-worker'),pg_temp.s6('account')),NULL::jsonb,
  'a clean reconnect cannot deliver queued changes from the old connection');
SELECT is(public.time_calendar_accept_webhook(pg_temp.s6('list-channel'),'list-resource','1'),false,
  'a disconnected watch cannot wake the reconnected account');
RESET ROLE;
SELECT ok((SELECT NOT read_enabled AND NOT is_destination AND share_mode = 'private' AND summary = 'Current Google roster'
  FROM public.time_calendar_calendars WHERE id = current_setting('test.s6.calendar')::uuid),
  'reconnect loads current roster details without enabling past calendar selections');
SET LOCAL ROLE authenticated;
SELECT public.time_calendar_update_calendar(pg_temp.s6('workspace'),current_setting('test.s6.calendar')::uuid,'{"read_enabled":true}');
SET LOCAL ROLE service_role;
SELECT public.time_calendar_worker_ingest(pg_temp.s6('reconnect-worker'),current_setting('test.s6.calendar')::uuid,
  jsonb_build_array(pg_temp.s6_event('retained','Fresh remote title','2030-03-31T12:00:00Z','2030-03-31T13:00:00Z')),
  NULL,'fresh-cursor','2030-03-01T00:00:00Z','2030-03-01','2030-05-01');
RESET ROLE;
SELECT ok(NOT EXISTS (SELECT FROM public.time_plans WHERE workspace_id = pg_temp.s6('workspace') AND title = 'Fresh remote title')
  AND EXISTS (SELECT FROM public.time_plans WHERE workspace_id = pg_temp.s6('workspace') AND title = 'Retained meeting'
    AND visibility = 'private' AND deleted_at IS NULL),'a fresh import neither overwrites nor duplicates the retained local meeting');

INSERT INTO public.time_plans (id,workspace_id,team_id,member_id,kind,title,plan_date,time_zone,
  time_mode,sort_order,starts_at,duration_minutes)
VALUES
  (pg_temp.s6('across-week'),pg_temp.s6('workspace'),pg_temp.s6('team'),pg_temp.s6('member'),
    'meeting','Across the week boundary','2030-03-30','Europe/Berlin','timed',2048,'2030-03-30 22:30:00+00',1440),
  (pg_temp.s6('ends-at-midnight'),pg_temp.s6('workspace'),pg_temp.s6('team'),pg_temp.s6('member'),
    'meeting','Until midnight','2030-03-31','Europe/Berlin','timed',105472,'2030-03-31 21:30:00+00',30);

SET LOCAL ROLE authenticated;
SELECT pg_temp.s6_sign_in('member');
SELECT results_eq(format($sql$
  SELECT slot->>'id',slot->>'plan_date',(slot->>'duration_minutes')::int
  FROM jsonb_array_elements(public.time_calendar_range(%L,'2030-04-01','2030-04-07',%L)) slot
  WHERE slot->>'id' IN (%L,%L)
$sql$,pg_temp.s6('workspace'),pg_temp.s6('member'),pg_temp.s6('across-week'),pg_temp.s6('ends-at-midnight')),format($sql$
  VALUES (%L::text,'2030-03-30'::text,1440)
$sql$,pg_temp.s6('across-week')),
  'an Orbit slot crossing a DST jump appears in the next week with its original ID, start date and elapsed duration');
RESET ROLE;

SELECT * FROM finish();
ROLLBACK;
