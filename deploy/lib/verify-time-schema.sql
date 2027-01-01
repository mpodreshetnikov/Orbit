-- Verify the Time release after deploy.sql and the migration ledger are up to date.
-- Check deployment metadata only. Return a fixed token and no database values.
BEGIN READ ONLY;
SET LOCAL statement_timeout = '4s';
SET LOCAL lock_timeout = '250ms';
SET LOCAL idle_in_transaction_session_timeout = '5s';

WITH expected_versions AS (
  SELECT unnest(string_to_array(:'migration_versions', ',')) AS version
),
actual_versions AS (
  SELECT version::text AS version FROM supabase_migrations.schema_migrations
),
migration_status AS (
  SELECT (SELECT array_agg(version ORDER BY version) FROM expected_versions) =
         (SELECT array_agg(version ORDER BY version) FROM actual_versions)
     AND (SELECT count(*) FROM actual_versions WHERE version IN
          ('20261229090000', '20261229100000', '20261229110000',
           '20261229120000', '20261230090000', '20261230100000')) = 6 AS ok
),
required_tables(name, authenticated_select) AS (
  VALUES
    ('time_workspaces', true), ('time_members', true), ('time_teams', true),
    ('time_team_key_history', true), ('time_team_members', true), ('time_member_settings', true),
    ('time_audit_events', true), ('time_agent_grants', false),
    ('time_workflow_states', true), ('time_event_types', true),
    ('time_activity', true), ('time_activity_outbox', false)
),
table_status AS (
  SELECT count(*) = 12 AND bool_and(c.relrowsecurity
    AND NOT has_table_privilege('anon', c.oid, 'SELECT,INSERT,UPDATE,DELETE,TRUNCATE,REFERENCES,TRIGGER')
    AND has_table_privilege('authenticated', c.oid, 'SELECT') = r.authenticated_select
    AND NOT has_table_privilege('authenticated', c.oid, 'INSERT,UPDATE,DELETE,TRUNCATE,REFERENCES,TRIGGER')
  ) AS ok
  FROM required_tables r
  JOIN pg_class c ON c.relnamespace = 'public'::regnamespace AND c.relname = r.name
    AND c.relkind IN ('r', 'p')
),
time_table_count AS (
  SELECT count(*) >= 71 AND bool_and(c.relrowsecurity) AS ok FROM pg_class c
  WHERE c.relnamespace = 'public'::regnamespace AND c.relkind IN ('r', 'p')
    AND left(c.relname, 5) = 'time_'
),
function_status AS (
  SELECT bool_and(to_regprocedure(required.signature) IS NOT NULL) AS ok
  FROM (VALUES
    ('public.time_current_member(uuid)'),
    ('public.time_is_team_member(uuid)'),
    ('public.time_bootstrap_family(text)'),
    ('public.time_seed_workflow_states(uuid)'),
    ('public.time_append_activity(uuid,uuid,text,uuid,jsonb,jsonb,integer,uuid,text,uuid)'),
    ('public.time_record_catalog_migration(uuid,uuid,bigint)'),
    ('public.time_prepare_activity()'),
    ('public.time_queue_activity()')
  ) AS required(signature)
),
allowlist_trigger_status AS (
  SELECT EXISTS (
    SELECT 1 FROM pg_trigger t
    WHERE t.tgrelid = to_regclass('public.allowed_users')
      AND t.tgname = 'time_allowlist_changed'
      AND NOT t.tgisinternal AND t.tgenabled IN ('O', 'A')
      AND t.tgfoid = to_regprocedure('public.time_allowlist_changed()')
  ) AS ok
),
catalog_status AS (
  SELECT count(*) = 4 AS ok
  FROM pg_class c
  JOIN pg_attribute a ON a.attrelid = c.oid AND a.attname = 'workspace_id'
    AND a.attnum > 0 AND NOT a.attisdropped AND a.attnotnull
  WHERE c.relnamespace = 'public'::regnamespace AND c.relkind IN ('r', 'p')
    AND c.relname IN ('time_projects', 'time_directions', 'time_tasks', 'time_weekly_goals')
),
oauth_status AS (
  SELECT count(*) = 2 AND to_regclass('public.mcp_oauth_grants_rotation') IS NOT NULL AS ok
  FROM pg_attribute a
  WHERE a.attrelid = to_regclass('public.mcp_oauth_authorization_codes')
    AND a.attname IN ('time_consent_team_id', 'time_replayed_at')
    AND a.attnum > 0 AND NOT a.attisdropped
)
SELECT CASE WHEN current_setting('server_version_num')::integer >= 170000
  AND nullif(:'deploy_sha', '') = (SELECT git_sha FROM public.db_deploy_log ORDER BY id DESC LIMIT 1)
  AND (SELECT ok FROM migration_status)
  AND (SELECT ok FROM table_status)
  AND (SELECT ok FROM time_table_count)
  AND (SELECT ok FROM function_status)
  AND (SELECT ok FROM allowlist_trigger_status)
  AND (SELECT ok FROM catalog_status)
  AND (SELECT ok FROM oauth_status)
  THEN 'VERIFIED' ELSE 'UNVERIFIED' END;

ROLLBACK;
