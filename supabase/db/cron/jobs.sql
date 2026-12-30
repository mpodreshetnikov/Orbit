-- pg_cron job definitions
-- Uses upsert-like pattern: unschedule by name if exists, then schedule

-- Enable extensions (idempotent)
CREATE EXTENSION IF NOT EXISTS pg_cron;
CREATE EXTENSION IF NOT EXISTS pg_net;

-- ============================================================================
-- Job: med-event-generation-hourly
-- Generate med_dose_events for all users with active regimens
-- Runs every hour at :00
-- ============================================================================
SELECT cron.unschedule('med-event-generation-hourly')
WHERE EXISTS (SELECT 1 FROM cron.job WHERE jobname = 'med-event-generation-hourly');

SELECT cron.schedule(
  'med-event-generation-hourly',
  '0 * * * *',
  $$SELECT * FROM public.run_med_event_generation_for_all_users(28)$$
);

-- Replenish the planning horizon without competing with the top-of-hour jobs.
SELECT cron.unschedule('time-recurrences-hourly')
WHERE EXISTS (SELECT 1 FROM cron.job WHERE jobname = 'time-recurrences-hourly');

SELECT cron.schedule(
  'time-recurrences-hourly',
  '5 * * * *',
  $$SELECT public.time_generate_recurrences()$$
);

-- Retire the separate producers. The notifications tick now dispatches Time
-- before calling the edge worker, so delivery always sees this tick's rows.
SELECT cron.unschedule('time-plan-reminders')
WHERE EXISTS (SELECT 1 FROM cron.job WHERE jobname = 'time-plan-reminders');
SELECT cron.unschedule('time-timer-maintenance')
WHERE EXISTS (SELECT 1 FROM cron.job WHERE jobname = 'time-timer-maintenance');

-- ============================================================================
-- Job: notifications
-- Call notifications-cron Edge Function via pg_net
-- Runs every minute
-- ============================================================================
SELECT cron.unschedule('notifications')
WHERE EXISTS (SELECT 1 FROM cron.job WHERE jobname = 'notifications');

SELECT cron.schedule(
  'notifications',
  '* * * * *',
  $$SELECT public.run_notifications_cron_http()$$
);

-- ============================================================================
-- Job: money-fx-sync-daily
-- Call money-fx-sync Edge Function via pg_net
-- Runs daily at 00:05
-- ============================================================================
SELECT cron.unschedule('money-fx-sync-daily')
WHERE EXISTS (SELECT 1 FROM cron.job WHERE jobname = 'money-fx-sync-daily');

SELECT cron.schedule(
  'money-fx-sync-daily',
  '5 0 * * *',
  $$SELECT public.run_money_fx_sync_http()$$
);

-- ============================================================================
-- Job: delete-job-run-details
-- Delete old pg_cron run history to keep only the last 7 days
-- Runs daily at 00:00
-- ============================================================================
SELECT cron.unschedule('delete-job-run-details')
WHERE EXISTS (SELECT 1 FROM cron.job WHERE jobname = 'delete-job-run-details');

SELECT cron.schedule(
  'delete-job-run-details',
  '0 0 * * *',
  $$DELETE FROM cron.job_run_details WHERE end_time < now() - interval '7 days'$$
);

-- ============================================================================
-- Job: release-abandoned-record-processing
-- Return records whose pipeline claim outlived its lease to a retryable state
-- Runs every five minutes
-- ============================================================================
SELECT cron.unschedule('release-abandoned-record-processing')
WHERE EXISTS (SELECT 1 FROM cron.job WHERE jobname = 'release-abandoned-record-processing');

SELECT cron.schedule(
  'release-abandoned-record-processing',
  '*/5 * * * *',
  $$SELECT public.release_abandoned_record_processing()$$
);

-- Queue a pass only when the instance has opted into Google Calendar.
SELECT cron.unschedule('time-calendar-sync')
WHERE EXISTS (SELECT 1 FROM cron.job WHERE jobname = 'time-calendar-sync');

SELECT cron.schedule(
  'time-calendar-sync',
  '* * * * *',
  $$SELECT public.run_time_calendar_sync_http()$$
);
