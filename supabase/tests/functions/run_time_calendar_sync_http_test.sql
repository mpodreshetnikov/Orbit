BEGIN;
SELECT plan(6);
SELECT ok(EXISTS (
  SELECT FROM cron.job WHERE jobname = 'time-calendar-sync'
  AND schedule = '* * * * *' AND command = 'SELECT public.run_time_calendar_sync_http()'
), 'calendar runs every minute');
SELECT ok(NOT has_function_privilege(r, 'public.run_time_calendar_sync_http()', 'execute'),
  r || ' cannot enqueue worker runs')
FROM unnest(ARRAY['anon','authenticated','service_role']) r;

-- pg_net can only send a committed request. This transaction always rolls back.
DELETE FROM vault.secrets WHERE name IN ('time_calendar_cron_secret','project_url');
DO $$ BEGIN PERFORM vault.create_secret('https://calendar.test/', 'project_url'); END $$;
CREATE TEMP TABLE calendar_baseline AS SELECT coalesce(max(id),0) AS id FROM net.http_request_queue;
SELECT public.run_time_calendar_sync_http();
SELECT is((SELECT count(*) FROM net.http_request_queue
  WHERE id > (SELECT id FROM calendar_baseline) AND url LIKE '%/time-calendar-sync'),
  0::bigint,'disabled integrations do not send requests');
DO $$ BEGIN PERFORM vault.create_secret('test-only-token', 'time_calendar_cron_secret'); END $$;
SELECT public.run_time_calendar_sync_http();
SELECT is((SELECT count(*) FROM net.http_request_queue
  WHERE id > (SELECT id FROM calendar_baseline)
    AND url = 'https://calendar.test/functions/v1/time-calendar-sync'
    AND headers->>'X-Time-Calendar-Token' = 'test-only-token' AND method = 'POST'),
  1::bigint,'worker receives its dedicated credential and endpoint');
SELECT * FROM finish();
ROLLBACK;
