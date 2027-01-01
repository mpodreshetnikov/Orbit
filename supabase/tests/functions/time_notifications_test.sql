BEGIN;
SELECT no_plan();

CREATE FUNCTION pg_temp.tnid(label text) RETURNS uuid LANGUAGE sql IMMUTABLE AS $$
  SELECT md5('time-notifications-test-' || label)::uuid
$$;
CREATE FUNCTION pg_temp.tn_sign_in(label text) RETURNS void LANGUAGE sql AS $$
  SELECT set_config('request.jwt.claims',jsonb_build_object('sub',pg_temp.tnid('user-' || label),
    'email','tn-' || label || '@example.test','role','authenticated')::text,true)
$$;
CREATE FUNCTION pg_temp.tn_notice(label text) RETURNS uuid LANGUAGE sql STABLE AS $$
  SELECT id FROM public.time_notifications WHERE entity_id = pg_temp.tnid(label) AND type = 'plan.reminder'
$$;
CREATE FUNCTION pg_temp.tn_legacy_pending(label text) RETURNS SETOF text LANGUAGE sql STABLE AS $$
  SELECT type FROM public.notification_digests
  WHERE auth_user_id = pg_temp.tnid('user-' || label) AND sent_at IS NULL
  ORDER BY scheduled_at LIMIT 1000
$$;

INSERT INTO auth.users(id,email,aud,role)
SELECT pg_temp.tnid('user-' || label),'tn-' || label || '@example.test','authenticated','authenticated'
FROM unnest(ARRAY['owner','reader']) label;
INSERT INTO public.allowed_users(auth_user_id,email)
SELECT id,email FROM auth.users WHERE id IN (pg_temp.tnid('user-owner'),pg_temp.tnid('user-reader'));
INSERT INTO public.time_workspaces(id,slug,name,mode,time_zone,auto_join_all_teams)
VALUES (pg_temp.tnid('ws'),'time-notifications','Notifications','organization','America/New_York',false);
INSERT INTO public.time_members(id,workspace_id,auth_user_id,email,display_name,handle,role)
SELECT pg_temp.tnid(label),pg_temp.tnid('ws'),pg_temp.tnid('user-' || label),
  'tn-' || label || '@example.test',label,'tn-' || label,role
FROM (VALUES ('owner','owner'),('reader','member')) fixture(label,role);
INSERT INTO public.time_teams(id,workspace_id,key,name)
VALUES (pg_temp.tnid('team'),pg_temp.tnid('ws'),'TNT','Notification tests');
INSERT INTO public.time_team_members(workspace_id,team_id,member_id,team_role)
SELECT pg_temp.tnid('ws'),pg_temp.tnid('team'),pg_temp.tnid(label),'team_admin'
FROM unnest(ARRAY['owner','reader']) label;
INSERT INTO public.push_subscriptions(auth_user_id,endpoint,p256dh,auth)
SELECT pg_temp.tnid('user-' || label),'https://example.test/no-send/' || label,'fixture','fixture'
FROM unnest(ARRAY['owner','reader']) label;
INSERT INTO public.notification_digests(auth_user_id,type,scheduled_at,payload_json)
VALUES (pg_temp.tnid('user-owner'),'checkup','2099-01-02 09:59:00+00','{"title":"Checkup"}');

INSERT INTO public.time_plans(id,workspace_id,team_id,member_id,kind,title,plan_date,time_zone,time_mode,
  starts_at,duration_minutes,sort_order,canceled_at,reminder_schedule_changed_at)
SELECT pg_temp.tnid(label),pg_temp.tnid('ws'),pg_temp.tnid('team'),pg_temp.tnid(member_id),'meeting',label,
  '2099-01-02','America/New_York',CASE WHEN starts_at IS NULL THEN 'date_only' ELSE 'timed' END,
  starts_at::timestamptz,CASE WHEN starts_at IS NOT NULL THEN 30 END,position,canceled_at::timestamptz,
  coalesce(changed_at::timestamptz,clock_timestamp())
FROM (VALUES
  ('due','owner','2099-01-02 10:30:00+00',1,NULL,NULL),
  ('moved','owner','2099-01-02 10:30:00+00',2,NULL,NULL),
  ('closed','owner','2099-01-02 10:30:00+00',3,NULL,NULL),
  ('send','owner','2099-01-02 10:30:00+00',4,NULL,NULL),
  ('canceled','owner','2099-01-02 10:30:00+00',5,'2099-01-02 09:59:00+00',NULL),
  ('day','owner',NULL,6,NULL,NULL),
  ('old','owner','2099-01-02 10:29:00+00',7,NULL,NULL),
  ('edited','owner','2099-01-02 10:30:00+00',8,NULL,'2099-01-02 10:00:01+00'),
  ('custom','reader','2099-01-02 10:07:00+00',1,NULL,NULL)
) fixture(label,member_id,starts_at,position,canceled_at,changed_at);

SET LOCAL ROLE authenticated;
SELECT pg_temp.tn_sign_in('owner');
SELECT public.time_save_notification_preferences(pg_temp.tnid('ws'),
  '{"morning_digest_enabled":true,"morning_digest_time":"05:00","show_content_on_lock_screen":false}');
SELECT throws_ok(format('SELECT public.time_save_notification_preferences(%L,%L::jsonb)',
  pg_temp.tnid('ws'),'{"reminder_offsets_minutes":[1441]}'),'22023',NULL,'out-of-range offsets are rejected');
SELECT throws_ok(format('SELECT public.time_save_notification_preferences(%L,%L::jsonb)',
  pg_temp.tnid('ws'),'{"reminder_offsets_minutes":[10,20,30,40,50]}'),'22023',NULL,'at most four offsets are allowed');
SELECT throws_ok('SELECT * FROM public.time_claim_notification_deliveries()', '42501',NULL,'client cannot claim push deliveries');
SELECT pg_temp.tn_sign_in('reader');
SELECT public.time_save_notification_preferences(pg_temp.tnid('ws'),'{"reminder_offsets_minutes":[7,7]}');
SELECT is((SELECT reminder_offsets_minutes FROM public.time_planner_preferences),ARRAY[7]::smallint[],
  'offsets are configurable and deduplicated');

RESET ROLE;
SELECT public.time_dispatch_plan_reminders('2099-01-02 10:00:20+00');
SELECT public.time_dispatch_plan_reminders('2099-01-02 10:00:20+00');
SELECT is((SELECT count(*) FROM public.time_notifications WHERE workspace_id = pg_temp.tnid('ws')
  AND type = 'plan.reminder'),5::bigint,'one reminder per eligible plan and due offset after retries');
SELECT is((SELECT count(*) FROM public.time_notifications WHERE entity_id IN (
  pg_temp.tnid('canceled'),pg_temp.tnid('day'),pg_temp.tnid('old'),pg_temp.tnid('edited')
)),0::bigint,'canceled, untimed, past and newly edited slots have no past-due reminder');
SELECT is((SELECT payload->>'planned' FROM public.time_notifications WHERE entity_id = pg_temp.tnid('owner')
  AND type = 'plan.morning_digest'),'7','morning digest is generated in the owner zone');
SELECT is((SELECT payload->>'offset_minutes' FROM public.time_notifications WHERE id = pg_temp.tn_notice('custom')),'7',
  'owner-specific offset controls dispatch');
SELECT is((SELECT digest_id FROM public.time_notification_deliveries WHERE notification_id = pg_temp.tn_notice('send')),
  NULL::uuid,'a pending Time delivery has no transport digest');
SELECT results_eq($$SELECT * FROM pg_temp.tn_legacy_pending('owner')$$,$$VALUES ('checkup'::text)$$,
  'the previous notification worker sees the checkup while Time deliveries are pending');

SET LOCAL ROLE authenticated;
SELECT pg_temp.tn_sign_in('reader');
SELECT is((SELECT count(*) FROM public.time_notifications),1::bigint,'inbox is scoped to the recipient');
SELECT throws_ok(format('SELECT public.time_apply_notification_action(%L,%L::uuid[],%L)',pg_temp.tnid('ws'),
  ARRAY[(SELECT n.id FROM public.time_notifications n LIMIT 1),gen_random_uuid()],'read'),
  '42501',NULL,'a bulk action including an unavailable notification fails atomically');
SELECT is((SELECT read_at FROM public.time_notifications),NULL::timestamptz,'bulk validation rolls back partial reads');
SELECT pg_temp.tn_sign_in('owner');
SELECT public.time_apply_notification_action(pg_temp.tnid('ws'),ARRAY[pg_temp.tn_notice('due')],'read');
SELECT ok((SELECT read_at IS NOT NULL FROM public.time_notifications WHERE id = pg_temp.tn_notice('due')),
  'mark read persists across inbox sessions');
SELECT public.time_apply_notification_action(pg_temp.tnid('ws'),ARRAY[
  (SELECT id FROM public.time_notifications WHERE type = 'plan.morning_digest')
],'snooze','2099-01-02 10:05:00+00');
SELECT is((SELECT snoozed_until FROM public.time_notifications WHERE type = 'plan.morning_digest'),
  '2099-01-02 10:05:00+00'::timestamptz,'snooze stores the chosen time');

RESET ROLE;
UPDATE public.time_plans SET starts_at = '2099-01-02 11:30:00+00' WHERE id = pg_temp.tnid('moved');
UPDATE public.time_plans SET completed_at = '2099-01-02 10:00:25+00' WHERE id = pg_temp.tnid('closed');
SELECT is((SELECT count(*) FROM public.time_notifications WHERE entity_id IN (pg_temp.tnid('moved'),pg_temp.tnid('closed'))
  AND resolved_at IS NOT NULL),2::bigint,'moving and completing a slot resolve outstanding reminders');

SET LOCAL ROLE service_role;
CREATE TEMP TABLE tn_claim ON COMMIT DROP AS
SELECT * FROM public.time_claim_notification_deliveries('2099-01-02 10:00:30+00');
SELECT is((SELECT count(*) FROM tn_claim WHERE entity_id IN (
  pg_temp.tnid('due'),pg_temp.tnid('moved'),pg_temp.tnid('closed'),pg_temp.tnid('owner')
)),0::bigint,'read, moved, completed and snoozed notifications are not delivered');
SELECT is((SELECT time_zone FROM tn_claim WHERE entity_id = pg_temp.tnid('send')),'America/New_York',
  'the push composer receives the recipient zone');
SELECT ok((SELECT hide_content FROM tn_claim WHERE entity_id = pg_temp.tnid('send')),
  'the transport honors lock-screen privacy');
SELECT is((SELECT count(*) FROM public.time_claim_notification_deliveries('2099-01-02 10:00:31+00')),
  0::bigint,'a second worker cannot claim a leased delivery');
SELECT public.time_finish_notification_delivery(delivery_id,attempt,'failed','2099-01-02 10:00:30+00')
FROM tn_claim WHERE entity_id = pg_temp.tnid('send');

RESET ROLE;
SELECT results_eq($$SELECT * FROM pg_temp.tn_legacy_pending('owner')$$,$$VALUES ('checkup'::text)$$,
  'a failed attempt awaiting retry stays out of the previous worker queue');
INSERT INTO public.notification_digests(id,auth_user_id,type,scheduled_at,payload_json)
VALUES (pg_temp.tnid('legacy-digest'),pg_temp.tnid('user-reader'),'time','2099-01-02 10:00:00+00',
  jsonb_build_object('notification_id',pg_temp.tn_notice('custom')));
UPDATE public.time_notification_deliveries SET digest_id = pg_temp.tnid('legacy-digest')
WHERE notification_id = pg_temp.tn_notice('custom');

SET LOCAL ROLE service_role;
SELECT public.time_finish_notification_delivery(delivery_id,attempt,'sent','2099-01-02 10:00:31+00')
FROM tn_claim WHERE entity_id = pg_temp.tnid('custom');
SELECT is((SELECT attempt FROM public.time_claim_notification_deliveries('2099-01-02 10:01:31+00')
  WHERE entity_id=pg_temp.tnid('send')),2,'failed delivery is retried once the backoff passes');
SELECT throws_ok(format('SELECT public.time_finish_notification_delivery(%L,2,%L,NULL)',delivery_id,'sent'),
  '22023','Invalid delivery completion time','delivery confirmation requires a receipt timestamp')
FROM tn_claim WHERE entity_id = pg_temp.tnid('send');
SELECT public.time_finish_notification_delivery(delivery_id,2,'sent','2099-01-02 10:01:31+00')
FROM tn_claim WHERE entity_id = pg_temp.tnid('send');
SELECT public.time_finish_notification_delivery(delivery_id,2,'sent','2099-01-02 10:01:32+00')
FROM tn_claim WHERE entity_id = pg_temp.tnid('send');

RESET ROLE;
SELECT is((SELECT attempt_count FROM public.time_notification_deliveries
  WHERE notification_id = pg_temp.tn_notice('send')),2,'delivery attempts are recorded');
SELECT results_eq(
  $$SELECT nd.scheduled_at,nd.sent_at,nd.payload_json FROM public.notification_digests nd
    JOIN public.time_notification_deliveries d ON d.digest_id = nd.id WHERE d.notification_id = pg_temp.tn_notice('send')$$,
  $$VALUES ('2099-01-02 10:00:00+00'::timestamptz,'2099-01-02 10:01:31+00'::timestamptz,
    jsonb_build_object('notification_id',pg_temp.tn_notice('send')))$$,
  'delivery success records an opaque digest with the original schedule and confirmation time');
SELECT is((SELECT count(*) FROM public.notification_digests
  WHERE payload_json = jsonb_build_object('notification_id',pg_temp.tn_notice('send'))),1::bigint,
  'repeated completion leaves one transport receipt');
SELECT results_eq(
  $$SELECT nd.id,nd.sent_at FROM public.notification_digests nd
    WHERE nd.payload_json = jsonb_build_object('notification_id',pg_temp.tn_notice('custom'))$$,
  $$VALUES (pg_temp.tnid('legacy-digest'),'2099-01-02 10:00:31+00'::timestamptz)$$,
  'successful delivery reuses an existing transport digest');
SELECT results_eq($$SELECT * FROM pg_temp.tn_legacy_pending('owner')$$,$$VALUES ('checkup'::text)$$,
  'the previous notification worker can still see the checkup after Time delivery');
SELECT is_empty($$SELECT * FROM pg_temp.tn_legacy_pending('reader')$$,
  'the previous notification worker omits the completed legacy digest');

SET LOCAL ROLE authenticated;
SELECT pg_temp.tn_sign_in('reader');
SELECT is((SELECT count(*) FROM public.notification_digests WHERE type = 'time'),0::bigint,
  'the confirmed Time transport receipt is private');
RESET ROLE;
SELECT public.time_dispatch_plan_reminders('2099-01-02 10:05:01+00');
SELECT ok((SELECT snoozed_until IS NULL AND read_at IS NULL FROM public.time_notifications
  WHERE entity_id = pg_temp.tnid('owner') AND type = 'plan.morning_digest'),'a due snooze returns unread');
SELECT is((SELECT count(*) FROM public.time_notification_deliveries d JOIN public.time_notifications n
  ON n.id = d.notification_id WHERE n.entity_id = pg_temp.tnid('owner') AND n.type = 'plan.morning_digest'),
  2::bigint,'snooze queues just one new delivery');

SET LOCAL ROLE authenticated;
SELECT pg_temp.tn_sign_in('owner');
SELECT public.time_save_notification_preferences(pg_temp.tnid('ws'),
  '{"categories":{"planning":{"web_push":false}}}');
SELECT is((SELECT web_push FROM public.time_notification_prefs WHERE category = 'planning'),false,
  'a member can turn off only planning pushes');
RESET ROLE;
SELECT is((SELECT count(*) FROM public.time_claim_notification_deliveries('2099-01-02 10:05:02+00')
  WHERE entity_id = pg_temp.tnid('owner')),0::bigint,'disabled category settings suppress queued push');

SELECT public.time_dispatch_plan_reminders('2099-01-02 11:00:15+00');
SELECT is((SELECT count(*) FROM public.time_notifications WHERE entity_id = pg_temp.tnid('moved')),2::bigint,
  'moving recalculates the next nominal reminder while retaining the resolved old receipt');
SELECT ok((SELECT d.suppressed_reason = 'settings' FROM public.time_notification_deliveries d
  JOIN public.time_notifications n ON n.id = d.notification_id
  WHERE n.entity_id = pg_temp.tnid('moved') AND n.resolved_at IS NULL AND n.deleted_at IS NULL),
  'in-app notification still arrives when category push is disabled');

SET LOCAL ROLE authenticated;
SELECT pg_temp.tn_sign_in('reader');
SELECT public.time_save_notification_preferences(pg_temp.tnid('ws'),'{"reminders_enabled":false}');
SELECT is((SELECT reminders_enabled FROM public.time_planner_preferences),false,'member can turn reminders off entirely');
SELECT is(public.time_send_test_notification(pg_temp.tnid('ws')),public.time_send_test_notification(pg_temp.tnid('ws')),
  'the test banner is idempotent within a minute');
SELECT * FROM finish();
ROLLBACK;
