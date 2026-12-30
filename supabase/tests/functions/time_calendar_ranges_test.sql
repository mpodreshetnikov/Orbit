BEGIN;
SELECT no_plan();

CREATE FUNCTION pg_temp.range_id(label text) RETURNS uuid LANGUAGE sql IMMUTABLE AS $$
  SELECT md5('time-calendar-range-' || label)::uuid;
$$;
CREATE FUNCTION pg_temp.range_sign_in(label text) RETURNS void LANGUAGE sql AS $$
  SELECT set_config('request.jwt.claims',jsonb_build_object('sub',pg_temp.range_id(label || '-user'),
    'email','calendar-range-' || label || '@example.test','role','authenticated',
    'session_id',pg_temp.range_id('session'))::text,true);
$$;
CREATE FUNCTION pg_temp.range_day(offset_days integer) RETURNS date LANGUAGE sql STABLE AS $$
  SELECT (statement_timestamp() AT TIME ZONE 'America/Los_Angeles')::date + offset_days;
$$;
CREATE FUNCTION pg_temp.range_request(from_offset integer,to_offset integer) RETURNS jsonb LANGUAGE sql AS $$
  SELECT public.time_calendar_request_range(pg_temp.range_id('workspace'),
    pg_temp.range_day(from_offset),pg_temp.range_day(to_offset));
$$;
CREATE FUNCTION pg_temp.range_event(event_id text,from_offset integer,to_offset integer) RETURNS jsonb LANGUAGE sql AS $$
  SELECT jsonb_build_object('provider_event_id',event_id,'status','confirmed','kind','instance',
    'recurring_event_id','recurring-master','original_start',pg_temp.range_day(from_offset),'etag','range-etag',
    'snapshot',jsonb_build_object('title','Provider occurrence','start',pg_temp.range_day(from_offset),
      'end',pg_temp.range_day(to_offset),'all_day',true,'time_zone','America/Los_Angeles'),
    'payload','{}'::jsonb,'can_write',false,'importable',true);
$$;

INSERT INTO auth.users(id,email,aud,role)
SELECT pg_temp.range_id(label || '-user'),'calendar-range-' || label || '@example.test','authenticated','authenticated'
FROM unnest(ARRAY['owner','member']) label;
INSERT INTO public.allowed_users(auth_user_id,email)
SELECT id,email FROM auth.users WHERE id IN (pg_temp.range_id('owner-user'),pg_temp.range_id('member-user'));
INSERT INTO public.time_workspaces(id,slug,name,mode,time_zone)
VALUES (pg_temp.range_id('workspace'),'time-calendar-range-test','Calendar range test','organization','Europe/Berlin');
INSERT INTO public.time_members(id,workspace_id,auth_user_id,email,display_name,handle,role)
SELECT pg_temp.range_id(label),pg_temp.range_id('workspace'),pg_temp.range_id(label || '-user'),
  'calendar-range-' || label || '@example.test',initcap(label),'calendar-range-' || label,label
FROM unnest(ARRAY['owner','member']) label;
INSERT INTO public.time_member_settings(workspace_id,member_id,time_zone)
SELECT pg_temp.range_id('workspace'),pg_temp.range_id(label),'America/Los_Angeles'
FROM unnest(ARRAY['owner','member']) label;
INSERT INTO public.time_teams(id,workspace_id,key,name)
VALUES (pg_temp.range_id('team'),pg_temp.range_id('workspace'),'GR','Calendar ranges');
INSERT INTO public.time_team_members(workspace_id,team_id,member_id,team_role)
SELECT pg_temp.range_id('workspace'),pg_temp.range_id('team'),pg_temp.range_id(label),
  CASE WHEN label = 'owner' THEN 'team_admin' ELSE 'member' END FROM unnest(ARRAY['owner','member']) label;
UPDATE public.time_calendar_accounts SET next_attempt_at = 'infinity';
INSERT INTO public.time_calendar_accounts(id,workspace_id,member_id,provider_account_id,label,access_mode,granted_scopes,next_attempt_at)
VALUES (pg_temp.range_id('account'),pg_temp.range_id('workspace'),pg_temp.range_id('member'),'google-range-account',
  'Private connection','read_only','{}','infinity');
INSERT INTO public.time_calendar_credentials(account_id,refresh_token_enc,key_version,enc_nonce)
VALUES (pg_temp.range_id('account'),repeat('x',32),1,repeat('y',16));
INSERT INTO public.time_calendar_calendars(id,account_id,workspace_id,member_id,provider_calendar_id,summary,team_id,
  time_zone,access_role,read_enabled,visible_in_view,sync_token,page_token,window_from,window_to)
SELECT pg_temp.range_id(label),pg_temp.range_id('account'),pg_temp.range_id('workspace'),pg_temp.range_id('member'),
  label,'Calendar',pg_temp.range_id('team'),'America/Los_Angeles','reader',label <> 'disabled',label <> 'hidden',
  'ordinary-sync','ordinary-page',pg_temp.range_day(-30),pg_temp.range_day(91)
FROM unnest(ARRAY['calendar','hidden','disabled']) label;

SET LOCAL ROLE authenticated;
SELECT pg_temp.range_sign_in('owner');
SELECT is(pg_temp.range_request(-161,-160),' {"status":"idle","clipped":false}'::jsonb,
  'a workspace owner cannot enqueue requests for another member');
SELECT throws_ok(format('SELECT public.time_calendar_request_range(%L,current_date,current_date)',
  pg_temp.range_id('other-workspace')),'42501','Forbidden','a foreign workspace is denied');
SELECT pg_temp.range_sign_in('member');
SELECT throws_ok('SELECT pg_temp.range_request(5,4)','22023','Invalid calendar range','reversed dates are rejected');
SELECT throws_ok(format('SELECT public.time_calendar_request_range(%L,%L,current_date)',
  pg_temp.range_id('workspace'),'-infinity'),'22023','Invalid calendar range','infinite dates are rejected');
SELECT is(pg_temp.range_request(-30,90),' {"status":"ready","clipped":false}'::jsonb,
  'the completed regular window covers both inclusive display dates');
SELECT is(pg_temp.range_request(-500,-366),' {"status":"outside","clipped":true}'::jsonb,
  'a view wholly before the history limit is outside');
SELECT is(pg_temp.range_request(367,700),' {"status":"outside","clipped":true}'::jsonb,
  'a view wholly after the future limit is outside');
SELECT is(pg_temp.range_request(-400,-365),' {"status":"pending","clipped":true}'::jsonb,
  'the earliest member-local day is retained when clipping');
SELECT is(pg_temp.range_request(366,400),' {"status":"pending","clipped":true}'::jsonb,
  'the latest member-local day is retained when clipping');
SELECT is(pg_temp.range_request(-161,-160)->>'status','pending','the first historical view queues work');
SELECT is(pg_temp.range_request(-161,-160)->>'status','pending','polling a missing view leaves it pending');
SELECT is(pg_temp.range_request(-158,-157)->>'status','pending','a disjoint historical view queues separately');
SELECT is(pg_temp.range_request(89,91)->>'status','pending','the first day beyond regular coverage queues');
RESET ROLE;

SELECT results_eq($$SELECT lower(days),upper(days) FROM public.time_calendar_range_requests
  WHERE calendar_id = pg_temp.range_id('calendar') ORDER BY days$$,
  $$VALUES (pg_temp.range_day(-365),pg_temp.range_day(-364)), (pg_temp.range_day(-161),pg_temp.range_day(-159)),
    (pg_temp.range_day(-158),pg_temp.range_day(-156)), (pg_temp.range_day(91),pg_temp.range_day(92)),
    (pg_temp.range_day(366),pg_temp.range_day(367))$$,
  'only exact missing ranges were queued, including exclusive range endpoints');
SELECT ok(NOT EXISTS (SELECT FROM public.time_calendar_range_requests
  WHERE calendar_id IN (pg_temp.range_id('hidden'),pg_temp.range_id('disabled'))),
  'disabled and hidden calendars were never queued');
SELECT set_config('test.range.old_request',(SELECT id::text FROM public.time_calendar_range_requests
  WHERE calendar_id = pg_temp.range_id('calendar') AND lower(days) = pg_temp.range_day(-161)),true);
SELECT set_config('test.range.other_request',(SELECT id::text FROM public.time_calendar_range_requests
  WHERE calendar_id = pg_temp.range_id('calendar') AND lower(days) = pg_temp.range_day(-158)),true);
SELECT set_config('test.range.new_request',(SELECT id::text FROM public.time_calendar_range_requests
  WHERE calendar_id = pg_temp.range_id('calendar') AND lower(days) = pg_temp.range_day(91)),true);

SELECT ok(NOT has_table_privilege('authenticated','public.time_calendar_range_requests','SELECT')
  AND NOT has_table_privilege('service_role','public.time_calendar_range_requests','UPDATE')
  AND NOT has_function_privilege('anon','public.time_calendar_request_range(uuid,date,date)','EXECUTE')
  AND NOT has_function_privilege('authenticated','public.time_calendar_worker_ranges(uuid,uuid)','EXECUTE')
  AND NOT has_function_privilege('authenticated','public.time_calendar_worker_ingest_range(uuid,uuid,jsonb,text,integer)','EXECUTE'),
  'request details stay private and only the service role can consume them');
SET LOCAL ROLE service_role;
SELECT is(public.time_calendar_worker_claim(pg_temp.range_id('worker'),1)->0->>'account_id',
  pg_temp.range_id('account')::text,'queued viewer requests make the account due for work');
SELECT throws_ok(format('SELECT public.time_calendar_worker_ranges(%L,%L)',
  pg_temp.range_id('wrong-worker'),pg_temp.range_id('account')),'PT409','calendar_worker_lease_lost',
  'another worker cannot list requests from this lease');
SELECT is(jsonb_array_length(public.time_calendar_worker_ranges(pg_temp.range_id('worker'),pg_temp.range_id('account'))),5,
  'the account lease returns all five pending intervals');
SELECT throws_ok(format('SELECT public.time_calendar_worker_ingest_range(%L,%L,%L,NULL)',pg_temp.range_id('wrong-worker'),
  current_setting('test.range.old_request'),'[]'),'PT409','calendar_worker_lease_lost',
  'another worker cannot publish this request');
SELECT throws_ok(format('SELECT public.time_calendar_worker_ingest_range(%L,%L,(SELECT jsonb_agg(%L::jsonb)
  FROM generate_series(1,401)),NULL)',pg_temp.range_id('worker'),current_setting('test.range.old_request'),'{}'),
  '22023','Invalid calendar range page','batch ingestion rejects more than 400 events');
SELECT public.time_calendar_worker_ingest_range(pg_temp.range_id('worker'),current_setting('test.range.old_request')::uuid,
  jsonb_build_array(pg_temp.range_event('occurrence',-161,-160),pg_temp.range_event('outside',-150,-149)),'range-page-2');
SELECT is((SELECT item->>'page_token' FROM jsonb_array_elements(
  public.time_calendar_worker_ranges(pg_temp.range_id('worker'),pg_temp.range_id('account'))) item
  WHERE item->>'id' = current_setting('test.range.old_request')),'range-page-2','the pending request retains its own cursor');
SELECT public.time_calendar_worker_reset_range(pg_temp.range_id('worker'),current_setting('test.range.old_request')::uuid);
SELECT is((SELECT item->>'page_token' FROM jsonb_array_elements(
  public.time_calendar_worker_ranges(pg_temp.range_id('worker'),pg_temp.range_id('account'))) item
  WHERE item->>'id' = current_setting('test.range.old_request')),NULL,'a rejected page token can be restarted');
RESET ROLE;

SET LOCAL ROLE authenticated;
SELECT is(pg_temp.range_request(-161,-160)->>'status','pending','an imported page does not certify the full window');
RESET ROLE;
SET LOCAL ROLE service_role;
SELECT public.time_calendar_worker_ingest_range(pg_temp.range_id('worker'),current_setting('test.range.old_request')::uuid,
  jsonb_build_array(pg_temp.range_event('occurrence',-161,-160),' {"provider_event_id":"recurring-master","status":"cancelled","kind":"master"}'::jsonb),NULL);
SELECT public.time_calendar_worker_ingest_range(pg_temp.range_id('worker'),current_setting('test.range.old_request')::uuid,
  jsonb_build_array(pg_temp.range_event('late-replay',-161,-160)),NULL);
SELECT public.time_calendar_worker_ingest_range(pg_temp.range_id('worker'),current_setting('test.range.other_request')::uuid,'[]',NULL);
SELECT public.time_calendar_worker_ingest_range(pg_temp.range_id('worker'),current_setting('test.range.new_request')::uuid,'[]',NULL);
RESET ROLE;

SELECT results_eq($$SELECT provider_event_id FROM public.time_calendar_links WHERE calendar_id = pg_temp.range_id('calendar')
  AND state = 'read_only' ORDER BY provider_event_id$$,$$VALUES ('occurrence'::text)$$,
  'replayed pages merge once, out-of-range events are skipped, and bounded cancellation cannot delete existing occurrences');
SELECT ok((SELECT sync_token = 'ordinary-sync' AND page_token = 'ordinary-page'
  AND window_from = pg_temp.range_day(-30) AND window_to = pg_temp.range_day(91)
  FROM public.time_calendar_calendars WHERE id = pg_temp.range_id('calendar')),
  'range ingestion preserves the regular sync token, cursor and completed window');
SELECT is(public.time_calendar_loaded_ranges(pg_temp.range_id('calendar')),
  jsonb_build_array(jsonb_build_object('window_from',pg_temp.range_day(-161),'window_to',pg_temp.range_day(-159)),
    jsonb_build_object('window_from',pg_temp.range_day(-158),'window_to',pg_temp.range_day(-156)),
    jsonb_build_object('window_from',pg_temp.range_day(91),'window_to',pg_temp.range_day(92))),
  'the regular worker can use each completed interval independently');

SET LOCAL ROLE authenticated;
SELECT is(pg_temp.range_request(-158,-157)->>'status','ready','a completed empty result covers the requested dates');
SELECT is(pg_temp.range_request(89,91)->>'status','ready','adjacent regular and on-demand coverage both count');
SELECT is(pg_temp.range_request(-161,-157)->>'status','pending','the hole between disjoint loaded ranges still needs work');
RESET ROLE;
SELECT set_config('test.range.gap_request',(SELECT id::text FROM public.time_calendar_range_requests
  WHERE calendar_id = pg_temp.range_id('calendar') AND days = daterange(pg_temp.range_day(-159),pg_temp.range_day(-158))),true);
SELECT ok(current_setting('test.range.gap_request') <> '','only the uncovered gap was added to the queue');

UPDATE public.time_calendar_range_requests SET completed_at = now() - interval '2 days'
WHERE id = current_setting('test.range.old_request')::uuid;
SET LOCAL ROLE authenticated;
SELECT is(pg_temp.range_request(-161,-161)->>'status','pending','revisiting historical coverage refreshes it after a day');
RESET ROLE;
SELECT results_eq($$SELECT days,completed_at IS NULL FROM public.time_calendar_range_requests
    WHERE calendar_id = pg_temp.range_id('calendar') AND lower(days) IN (pg_temp.range_day(-161),pg_temp.range_day(-160))
    ORDER BY days$$,
  $$VALUES (daterange(pg_temp.range_day(-161),pg_temp.range_day(-160)),true),
    (daterange(pg_temp.range_day(-160),pg_temp.range_day(-159)),false)$$,
  'rechecking an expired interval retains the portion outside the view');
INSERT INTO public.time_calendar_range_requests(calendar_id,days,member_time_zone)
VALUES (pg_temp.range_id('calendar'),daterange(pg_temp.range_day(-401),pg_temp.range_day(-400)),'America/Los_Angeles');

SET LOCAL ROLE service_role;
SELECT public.time_calendar_worker_ranges(pg_temp.range_id('worker'),pg_temp.range_id('account'));
SELECT public.time_calendar_worker_reset_cursor(pg_temp.range_id('worker'),pg_temp.range_id('calendar'));
RESET ROLE;
SELECT ok(NOT EXISTS (SELECT FROM public.time_calendar_range_requests WHERE calendar_id = pg_temp.range_id('calendar')
  AND lower(days) = pg_temp.range_day(-401)),'aged-out requests are pruned on the next worker read');
SELECT is(public.time_calendar_loaded_ranges(pg_temp.range_id('calendar')),'[]'::jsonb,
  'invalidating the regular cursor requeues covered extra windows for verification');
SELECT ok((SELECT bool_and(page_token IS NULL AND completed_at IS NULL) FROM public.time_calendar_range_requests
  WHERE calendar_id = pg_temp.range_id('calendar')),
  'the requeued range requests have no obsolete cursor');

SET LOCAL ROLE authenticated;
SELECT public.time_calendar_pause(pg_temp.range_id('workspace'),pg_temp.range_id('account'));
SELECT is(pg_temp.range_request(-161,-160)->>'status','idle','paused connections do not queue more work');
SELECT public.time_calendar_resume(pg_temp.range_id('workspace'),pg_temp.range_id('account'));
SELECT is(pg_temp.range_request(-161,-160)->>'status','pending','resuming exposes the existing queue');
RESET ROLE;
UPDATE public.time_calendar_accounts SET status = 'needs_reauth' WHERE id = pg_temp.range_id('account');
SET LOCAL ROLE authenticated;
SELECT is(pg_temp.range_request(-161,-160)->>'status','error','missing coverage surfaces a connection authorization failure');
RESET ROLE;
UPDATE public.time_calendar_accounts SET status = 'error',next_attempt_at = 'infinity' WHERE id = pg_temp.range_id('account');
SET LOCAL ROLE authenticated;
SELECT is(pg_temp.range_request(-161,-160)->>'status','pending','transient connection errors keep requests pending');
RESET ROLE;
SELECT is((SELECT next_attempt_at FROM public.time_calendar_accounts WHERE id = pg_temp.range_id('account')),
  'infinity'::timestamptz,'polling does not bypass transient backoff');

UPDATE public.time_calendar_accounts SET status = 'active',next_attempt_at = now() WHERE id = pg_temp.range_id('account');
SET LOCAL ROLE service_role;
SELECT public.time_calendar_worker_claim(pg_temp.range_id('new-worker'),1);
RESET ROLE;
SET LOCAL ROLE authenticated;
SELECT public.time_calendar_update_calendar(pg_temp.range_id('workspace'),pg_temp.range_id('calendar'),'{"read_enabled":false}');
SELECT is(pg_temp.range_request(-161,-160)->>'status','idle','disabling the last visible calendar removes range work');
RESET ROLE;
SET LOCAL ROLE service_role;
SELECT public.time_calendar_worker_ingest_range(pg_temp.range_id('new-worker'),current_setting('test.range.gap_request')::uuid,
  jsonb_build_array(pg_temp.range_event('disabled-replay',-159,-158)),NULL);
RESET ROLE;
SELECT is((SELECT count(*) FROM public.time_calendar_range_requests WHERE calendar_id = pg_temp.range_id('calendar')),
  0::bigint,'disabling a calendar clears outstanding and loaded ranges');
SELECT ok(NOT EXISTS (SELECT FROM public.time_calendar_events WHERE calendar_id = pg_temp.range_id('calendar')
  AND provider_event_id = 'disabled-replay'),
  'an in-flight result cannot restore a disabled range');

SET LOCAL ROLE authenticated;
SELECT public.time_calendar_update_calendar(pg_temp.range_id('workspace'),pg_temp.range_id('calendar'),'{"read_enabled":true}');
SELECT is(pg_temp.range_request(-161,-160)->>'status','pending','re-enabled calendars require fresh range coverage');
SELECT public.time_calendar_disconnect(pg_temp.range_id('workspace'),pg_temp.range_id('account'),false);
SELECT is(pg_temp.range_request(-161,-160)->>'status','idle','disconnection leaves no eligible calendar');
SELECT is(pg_temp.range_request(367,700),'{"status":"idle","clipped":true}'::jsonb,
  'an out-of-horizon view is idle after the last eligible calendar disconnects');
SELECT is(public.time_calendar_request_range(pg_temp.range_id('workspace'),'0001-01-01','9999-12-31'),
  '{"status":"idle","clipped":true}'::jsonb,'a wide planner range is clipped before it can create work');
RESET ROLE;
SELECT is((SELECT count(*) FROM public.time_calendar_range_requests r JOIN public.time_calendar_calendars c ON c.id = r.calendar_id
  WHERE c.account_id = pg_temp.range_id('account')),0::bigint,'disconnection clears the re-enabled queue');

SELECT * FROM finish();
ROLLBACK;
