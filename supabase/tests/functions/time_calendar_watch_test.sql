BEGIN;
SELECT no_plan();

CREATE FUNCTION pg_temp.watch_id(label text) RETURNS uuid LANGUAGE sql IMMUTABLE AS $$
  SELECT md5('time-calendar-watch-test-' || label)::uuid
$$;
INSERT INTO auth.users(id,email,aud,role)
VALUES (pg_temp.watch_id('user'),'calendar-watch@example.test','authenticated','authenticated');
INSERT INTO public.allowed_users(auth_user_id,email)
VALUES (pg_temp.watch_id('user'),'calendar-watch@example.test');
INSERT INTO public.time_workspaces(id,slug,name,mode,auto_join_all_teams)
VALUES (pg_temp.watch_id('workspace'),'time-calendar-watch-test','Calendar watch','organization',false);
INSERT INTO public.time_members(id,workspace_id,auth_user_id,email,display_name,handle,role)
VALUES (pg_temp.watch_id('member'),pg_temp.watch_id('workspace'),pg_temp.watch_id('user'),
  'calendar-watch@example.test','Calendar watch','calendar-watch','owner');
INSERT INTO public.time_calendar_accounts(id,workspace_id,member_id,provider_account_id,label,access_mode,
  granted_scopes,worker_id,lease_expires_at,next_attempt_at,last_calendar_list_at)
VALUES (pg_temp.watch_id('account'),pg_temp.watch_id('workspace'),pg_temp.watch_id('member'),
  'watch-test-account','Calendar watch','read_only','{}',pg_temp.watch_id('lease'),
  now() + interval '10 minutes',now() + interval '15 minutes',now());

SELECT ok(NOT has_table_privilege(r, 'public.time_calendar_channels', 'select'),r || ' cannot read channel records')
FROM unnest(ARRAY['anon','authenticated','service_role']) r;
SELECT ok(NOT has_function_privilege(r, 'public.time_calendar_accept_webhook(uuid,text,text)', 'execute'),
  r || ' cannot schedule a pass through the webhook RPC')
FROM unnest(ARRAY['anon','authenticated']) r;

SET LOCAL ROLE service_role;
SELECT lives_ok($$SELECT public.time_calendar_worker_set_channel(pg_temp.watch_id('lease'),
  pg_temp.watch_id('account'),NULL,pg_temp.watch_id('channel'),'watch-resource',now() + interval '1 day')$$,
  'a leased worker registers its roster channel');
SELECT is(public.time_calendar_worker_channels(pg_temp.watch_id('lease'),pg_temp.watch_id('account'))
  ->0->>'channel_id',pg_temp.watch_id('channel')::text,'worker can look up the active roster channel');
SELECT throws_ok($$SELECT public.time_calendar_worker_set_channel(pg_temp.watch_id('wrong-lease'),
  pg_temp.watch_id('account'),NULL,pg_temp.watch_id('wrong-channel'),'watch-resource',now() + interval '1 day')$$,
  'PT409','calendar_worker_lease_lost','replacement requires an active lease');
SELECT is(public.time_calendar_accept_webhook(pg_temp.watch_id('channel'),'bad-resource','10'),
  false,'a notification for a different resource is ignored');
SELECT is(public.time_calendar_accept_webhook(pg_temp.watch_id('channel'),'watch-resource','10'),
  true,'a current matching notification requests a roster refresh');
SELECT is(public.time_calendar_accept_webhook(pg_temp.watch_id('channel'),'watch-resource','10'),
  false,'a duplicated message is ignored');
SELECT is(public.time_calendar_accept_webhook(pg_temp.watch_id('channel'),'watch-resource','9'),
  false,'an earlier message is ignored');
SELECT is(public.time_calendar_accept_webhook(pg_temp.watch_id('channel'),'watch-resource','11'),
  false,'bursts are limited per channel');

RESET ROLE;
SELECT ok((SELECT next_attempt_at <= clock_timestamp() AND last_calendar_list_at IS NULL
  FROM public.time_calendar_accounts WHERE id = pg_temp.watch_id('account')),
  'notification makes the account and roster immediately due');
UPDATE public.time_calendar_channels SET last_notification_at = now() - interval '20 seconds'
WHERE channel_id = pg_temp.watch_id('channel');
SET LOCAL ROLE service_role;
SELECT is(public.time_calendar_accept_webhook(pg_temp.watch_id('channel'),'watch-resource','11'),
  false,'a message received during a burst is still remembered');
SELECT lives_ok($$SELECT public.time_calendar_worker_set_channel(pg_temp.watch_id('lease'),
  pg_temp.watch_id('account'),NULL,pg_temp.watch_id('replacement'),'new-resource',now() + interval '1 day')$$,
  'renewal registers a new channel');
SELECT is(public.time_calendar_worker_channels(pg_temp.watch_id('lease'),pg_temp.watch_id('account'))
  ->0->>'channel_id',pg_temp.watch_id('replacement')::text,'only the replacement is offered for renewal');
SELECT is(public.time_calendar_accept_webhook(pg_temp.watch_id('channel'),'watch-resource','12'),
  true,'in-flight notifications on the old channel are still accepted briefly');

RESET ROLE;
UPDATE public.time_calendar_accounts SET status = 'paused' WHERE id = pg_temp.watch_id('account');
SET LOCAL ROLE service_role;
SELECT is(public.time_calendar_accept_webhook(pg_temp.watch_id('replacement'),'new-resource','1'),
  false,'a paused account does not schedule more requests');
SELECT * FROM finish();
ROLLBACK;
