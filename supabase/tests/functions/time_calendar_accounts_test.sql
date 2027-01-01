BEGIN;
SELECT no_plan();
CREATE FUNCTION pg_temp.cal(label text) RETURNS uuid LANGUAGE sql IMMUTABLE AS $$
  SELECT md5('calendar-account-test-' || label)::uuid
$$;
CREATE FUNCTION pg_temp.cal_login(label text,device text DEFAULT 'desktop') RETURNS void LANGUAGE sql AS $$
  SELECT set_config('request.jwt.claims',jsonb_build_object('sub',pg_temp.cal('user-' || label),
    'email','cal-' || label || '@example.test','role','authenticated',
    'session_id',pg_temp.cal(label || device))::text,true)
$$;
INSERT INTO auth.users(id,email,aud,role)
SELECT pg_temp.cal('user-' || label),'cal-' || label || '@example.test','authenticated','authenticated' FROM unnest(ARRAY['owner','peer']) label;
INSERT INTO public.allowed_users(auth_user_id,email)
SELECT NULL::uuid,email FROM auth.users WHERE id IN (pg_temp.cal('user-owner'),pg_temp.cal('user-peer'));
INSERT INTO public.time_workspaces(id,slug,name,mode,auto_join_all_teams)
VALUES (pg_temp.cal('ws'),'calendar-account-test','Calendar','organization',false);
INSERT INTO public.time_members(id,workspace_id,auth_user_id,email,display_name,handle,role)
SELECT pg_temp.cal(label),pg_temp.cal('ws'),pg_temp.cal('user-' || label),'cal-' || label || '@example.test',
  initcap(label),'cal-' || label,CASE WHEN label = 'owner' THEN 'owner' ELSE 'member' END FROM unnest(ARRAY['owner','peer']) label;

SELECT ok(NOT has_table_privilege(r, 'public.time_calendar_credentials', 'select')
  AND NOT has_table_privilege(r, 'public.time_calendar_oauth_states', 'select'),
  r || ' cannot read credentials or pending consents')
FROM unnest(ARRAY['anon','authenticated','service_role']) r;

SET LOCAL ROLE authenticated;
SELECT pg_temp.cal_login('owner');
CREATE TEMP TABLE pending ON COMMIT DROP AS SELECT public.time_calendar_connect_start(
  pg_temp.cal('ws'),'read_only',repeat('a',64),repeat('v',48)) id;
GRANT SELECT ON pending TO service_role;
SELECT pg_temp.cal_login('peer');
SELECT throws_ok($$SELECT public.time_calendar_connect_consume(repeat('a',64))$$,
  '42501','Calendar consent expired','another member cannot finish consent');
SELECT pg_temp.cal_login('owner','phone');
SELECT throws_ok($$SELECT public.time_calendar_connect_consume(repeat('a',64))$$,
  '42501','Calendar consent expired','another device cannot redeem this state');
SELECT pg_temp.cal_login('owner');
SELECT is(public.time_calendar_connect_consume(repeat('a',64))->>'pkce_verifier',repeat('v',48),
  'the initiating session recovers its verifier');
SELECT throws_ok($$SELECT public.time_calendar_connect_consume(repeat('a',64))$$,
  '42501','Calendar consent expired','state is single-use even for its owner');
SELECT throws_ok($$SELECT public.time_calendar_connect_complete(
  (SELECT id FROM pending),'google-id','owner@example.test','{}',NULL,NULL,NULL)$$,
  '42501',NULL,'a browser cannot install its own credential');
SET LOCAL ROLE service_role;
SELECT is(public.time_calendar_connect_complete((SELECT id FROM pending),'google-id','owner@example.test',
  ARRAY['https://www.googleapis.com/auth/calendar.events.readonly',
    'https://www.googleapis.com/auth/calendar.calendarlist.readonly'],repeat('q',64),1,repeat('v',16))->>'status',
  'active','authorized server can finish read-only consent');
SELECT throws_ok($$SELECT public.time_calendar_connect_complete(
  (SELECT id FROM pending),'google-id','owner@example.test','{}',NULL,NULL,NULL)$$,
  '42501','Calendar consent expired','completed consent cannot be replayed');

SET LOCAL ROLE authenticated;
SELECT is(jsonb_array_length(public.time_calendar_list_accounts(pg_temp.cal('ws'))),1,'owner sees the account');
SELECT ok(NOT (public.time_calendar_list_accounts(pg_temp.cal('ws'))->0 ?|
  ARRAY['provider_account_id','granted_scopes','refresh_token_enc','worker_id','calendar_list_sync_token']),
  'the account list omits provider identifiers and tokens');
SELECT pg_temp.cal_login('peer');
SELECT is(public.time_calendar_list_accounts(pg_temp.cal('ws')),'[]'::jsonb,'a peer cannot enumerate accounts');
UPDATE pending SET id = public.time_calendar_connect_start(
  pg_temp.cal('ws'),'read_write',repeat('b',64),repeat('v',48));
SELECT public.time_calendar_connect_consume(repeat('b',64));
SET LOCAL ROLE service_role;
SELECT throws_ok($$SELECT public.time_calendar_connect_complete(
  (SELECT id FROM pending),'google-id','owner@example.test','{}',NULL,NULL,NULL)$$,
  'PT409','calendar_account_unavailable','the same provider identity cannot be claimed by a peer');
SELECT is(public.time_calendar_connect_complete((SELECT id FROM pending),
  'other-google-id','peer@example.test',ARRAY['https://www.googleapis.com/auth/calendar.events.readonly'],
  NULL,NULL,NULL)->>'status','insufficient_scope','partial consent does not grant write access');
SELECT * FROM finish();
ROLLBACK;
