-- Queue a short worker pass. With Calendar disabled there is no dispatch
-- token in Vault, so the built-in planner never depends on the worker.
CREATE OR REPLACE FUNCTION public.run_time_calendar_sync_http()
RETURNS void
LANGUAGE plpgsql SECURITY DEFINER SET search_path = ''
AS $$
DECLARE
  endpoint text;
  worker_token text;
BEGIN
  SELECT btrim(decrypted_secret) INTO worker_token
  FROM vault.decrypted_secrets WHERE name = 'time_calendar_cron_secret';
  IF coalesce(worker_token, '') = '' THEN RETURN; END IF;
  SELECT rtrim(btrim(decrypted_secret), '/') INTO endpoint
  FROM vault.decrypted_secrets WHERE name = 'project_url';
  IF coalesce(endpoint, '') = '' THEN RETURN; END IF;

  PERFORM net.http_post(
    url := endpoint || '/functions/v1/time-calendar-sync',
    headers := jsonb_build_object('Content-Type','application/json','X-Time-Calendar-Token',worker_token),
    body := '{}'::jsonb,
    timeout_milliseconds := 30000
  );
END;
$$;

REVOKE ALL ON FUNCTION public.run_time_calendar_sync_http() FROM PUBLIC, anon, authenticated, service_role;
