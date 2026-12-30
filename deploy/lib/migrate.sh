#!/usr/bin/env bash
# Runs inside the `migrate` container (deploy/web.Dockerfile, target tools), started by
# `deploy/orbit migrate`. Brings the database to this commit's schema the same way the hosted
# production deploy does (scripts/just/deploy-supabase.cjs), then writes the per-instance state
# that the hosted setup kept in the dashboard: the Vault secrets pg_cron reads, and the allowlist.
set -euo pipefail

: "${DATABASE_URL:?DATABASE_URL is required}"
: "${PROJECT_URL_INTERNAL:?PROJECT_URL_INTERNAL is required}"
cd /app

echo "==> Applying migrations"
npx --no-install supabase db push --include-all --yes --db-url "$DATABASE_URL"

echo "==> Applying functions, triggers, policies and cron (supabase/db/deploy.sql)"
node supabase/db/run-deploy.js --database-url "$DATABASE_URL"

echo "==> Writing Vault secrets read by pg_cron"
calendar_token=""
case "${TIME_CALENDAR_ENABLED:-0}" in
  1|true) calendar_token="${TIME_CALENDAR_CRON_SECRET:?Missing Calendar cron secret}" ;;
esac
# psql does not substitute variables inside a DO body, so the values travel as session settings.
psql "$DATABASE_URL" -v ON_ERROR_STOP=1 -q \
  -v project_url="$PROJECT_URL_INTERNAL" \
  -v calendar_token="$calendar_token" \
  -v fx_token="${MONEY_FX_SYNC_TOKEN:-}" <<'SQL'
\o /dev/null
select set_config('orbit.project_url', :'project_url', false),
       set_config('orbit.calendar_token', :'calendar_token', false),
       set_config('orbit.fx_token', :'fx_token', false);
\o
do $$
declare
  wanted record;
  existing uuid;
begin
  if current_setting('orbit.calendar_token') = '' then
    delete from vault.secrets where name = 'time_calendar_cron_secret';
  end if;
  for wanted in
    select * from (values
      ('project_url', current_setting('orbit.project_url')),
      ('time_calendar_cron_secret', current_setting('orbit.calendar_token')),
      ('money_fx_sync_token', current_setting('orbit.fx_token'))
    ) as v(name, value)
    where v.value <> ''
  loop
    select id into existing from vault.secrets where name = wanted.name;
    if existing is null then
      perform vault.create_secret(wanted.value, wanted.name);
    else
      perform vault.update_secret(existing, wanted.value);
    end if;
  end loop;
end $$;
SQL

# ORBIT_ALLOWED_EMAILS is the whole allowlist: an address taken out of it loses access here, because
# middleware, RLS and MCP all consult public.allowed_users. An empty value leaves the table alone, so
# an instance managed some other way is not emptied by accident.
if [[ -n "${ORBIT_ALLOWED_EMAILS:-}" ]]; then
  echo "==> Allowlist: ${ORBIT_ALLOWED_EMAILS}"
  psql "$DATABASE_URL" -v ON_ERROR_STOP=1 -q -v emails="$ORBIT_ALLOWED_EMAILS" <<'SQL'
begin;
create temp table wanted on commit drop as
  select distinct lower(trim(e)) as email from unnest(string_to_array(:'emails', ',')) as e where trim(e) <> '';
delete from public.allowed_users where lower(email) not in (select email from wanted);
insert into public.allowed_users (email) select email from wanted on conflict (email) do nothing;
commit;
SQL
fi

# Both upgrade paths reach this checkpoint. The next release can migrate a
# legacy catalog only after operator setup. Report readiness without printing
# SQL output or connection errors to public logs. Diagnostics are advisory.
if [[ ! -f supabase/migrations/20261229120000_time_catalog.sql ]]; then
  time_migration_versions=()
  for time_migration in supabase/migrations/*.sql; do
    time_migration_name=${time_migration##*/}
    time_migration_versions+=("${time_migration_name%%_*}")
  done
  time_versions_csv=$(IFS=,; printf '%s' "${time_migration_versions[*]}")
  if time_result=$(PGCONNECT_TIMEOUT=3 timeout 12s psql "$DATABASE_URL" -X -qAt -v ON_ERROR_STOP=1 \
    -v "migration_versions=$time_versions_csv" -v "deploy_sha=${GIT_SHA:-}" \
    -f deploy/lib/verify-time-schema.sql 2>/dev/null) \
    && [[ "$time_result" == VERIFIED ]]; then
    printf '%s\n' '::notice::Orbit Time schema verified at 20261229110000, standard catalog path'
  else
    printf '%s\n' '::notice::Orbit Time schema verification unavailable'
  fi
fi

echo "==> Database is at ${GIT_SHA:-this commit}"
