# First production rollout of Time

## Before deploying

1. Confirm the target database, Orbit origin, and release commit. On a restored copy of the target,
   rehearse the upgrade with `db-run`, then run `db-lint` and `db-test`. A `db-reset` on disposable
   local data also checks fresh installs. See the [database quality gates](./QUALITY.md#migration-order-policy)
   and [command reference](../AGENTS.md). Use PostgreSQL 17 or later for the Time migrations.
2. Record a recoverable point before the first migration and save the previous release commit.
   For self-hosted, use `sudo deploy/orbit backup now` and `sudo deploy/orbit backup verify`. For
   hosted Supabase, verify the backup or point-in-time recovery for the target project in its
   dashboard. Preserve the deployment settings and any Calendar keyring with the backups.
3. Confirm who will own the Family workspace. Before bootstrap, that person must be on the Orbit
   allowlist and have signed in with their confirmed Google account. Keep Google Calendar and Time MCP off
   for the first check. Set `TIME_NOTIFICATIONS_ENABLED=0` on the edge worker if the pilot should
   use the in-app inbox without sending web push.
4. With the existing administrative database connection, inspect the target catalog and migration
   history. Compare `npx --no-install supabase migration list --db-url "$DATABASE_URL"` and the
   pending plan from `npx --no-install supabase db push --include-all --dry-run --db-url "$DATABASE_URL"`
   with the intended release. Investigate unknown or unexpected versions before deploying.

   ```sql
   SELECT c.relname, EXISTS (
     SELECT FROM pg_attribute a
     WHERE a.attrelid = c.oid AND a.attname = 'workspace_id' AND NOT a.attisdropped
   ) AS has_workspace_scope
   FROM pg_class c JOIN pg_namespace n ON n.oid = c.relnamespace
   WHERE n.nspname = 'public' AND c.relkind IN ('r', 'p')
     AND c.relname IN ('time_projects', 'time_directions', 'time_tasks', 'time_weekly_goals');
   ```

## Deploy in order

**Standard upgrade.** On self-hosted Orbit, use the normal [update process](./SELF_HOSTING.md#everyday-commands).
It applies migrations and deploy SQL before starting the new web app and workers. With GitHub
deployments, check the job for the actual instance. Igor's environment is `production-kakos`.
Confirm the deploy ran to completion in that environment.

On hosted Supabase and Vercel, the production jobs currently run independently. Arrange for the
Vercel promotion to wait for the same commit's Supabase deployment to succeed. The Supabase job
applies migrations, then functions, triggers, policies and cron SQL, then publishes Edge Functions.
The DB deploy stamp is written before the Edge Functions are published. Confirm the worker deploy
also succeeded before promoting the web build. Hosted Calendar secrets and Vault entries are
configured separately. See [Google Calendar setup](./SELF_HOSTING.md#google-calendar-and-time-notifications-optional).

**Existing unscoped prototype.** If the catalog query returns any table without workspace scope,
hold the standard deployment. The catalog migration requires a bootstrapped Family and the early
Time SQL. Pause writes to the prototype and rehearse the following sequence on a copy of the actual
database before scheduling the cutover.

1. Retain the staging checkpoint `a93ba2fd6f29910015f5c2eb01d6ed2e8fde4a6b` with the release.
   In a separate checkout at that commit, confirm the dry run ends
   with `20261229110000_time_activity`. Apply the approved pending migrations through that version
   with `npx --no-install supabase db push --include-all --yes --db-url "$DATABASE_URL"`, then apply
   the SQL from the same checkout with `node supabase/db/run-deploy.js --database-url "$DATABASE_URL"`.
2. Run the owner bootstrap below before applying `20261229120000_time_catalog`. Check the owner,
   the default `TIME` team and its workflow states. Review the membership list. Eligible accounts
   associated with legacy rows can become members during this bootstrap.
3. Deploy the target release using the standard upgrade path. Compare the migrated record IDs,
   counts, links, ordering and trash with the preflight copy. Open and edit a migrated record on
   the copy to verify compatibility with the prototype's triggers and constraints. Validate Time
   access before resuming writes. A partially migrated or otherwise different prototype needs an
   upgrade plan based on its recorded migration versions and actual schema.

## Activate Family and verify access

On a standard upgrade, do this after migrations and deploy SQL succeed. On a prototype, use the
point in the sequence above. In a private `psql` session using the existing database operator
connection, enter the approved email at the prompt. The command should return the workspace UUID.

```sql
\prompt 'Approved Time owner email: ' time_owner_email
SELECT public.time_bootstrap_family(:'time_owner_email'::text);
\unset time_owner_email
```

An existing Family is returned as-is. Verify the owner and default team in the app before moving
on. If the email is ineligible, confirm the account has signed in to the target instance and is
on its allowlist, then retry with the approved email.

- As the owner, open **Time → Members → Add member** and select an approved Orbit
  account. The Family's active open teams include new members automatically. Confirm access in
  a separate browser session signed in as the ordinary member. Create a disposable task, plan a
  slot and record a short interval. Reload and verify they appear under that account.
- With an Orbit account outside the Time membership, confirm existing Orbit sections open and
  `/time` shows the membership prompt without household data.
- Check recent `cron.job_run_details` for `time-recurrences-hourly` and `notifications` and verify
  a repeat and an inbox reminder through the app. If Calendar is enabled, inspect `time-calendar-sync`
  and complete a real Google read-only connection. If web push is enabled, send a Time test push
  to the pilot device and confirm receipt there.
- Before removing the last owner from the Orbit allowlist, promote another existing member to
  owner and verify their access in a separate session. Restoring the previous allowlist entry or
  rerunning bootstrap leaves the previous membership deactivated.

## Recover from a failed rollout

If the failure is recoverable, keep public promotion and new memberships on hold, fix the failure,
and rerun the same deployment. Check the migration history, SQL deploy phase and worker version
separately. A web or worker rollback leaves the database migrations in place. The previous
notification worker can continue its existing deliveries. Time pushes resume when the Time-capable
worker returns, subject to the usual expiry and retry limits. Pending deliveries stay in
`time_notification_deliveries`, and confirmed pushes record receipts in `notification_digests`
with `sent_at` already set.

If the database previously ran a Time build that wrote unsent transport digests, pause notification
delivery while you apply the updated SQL and remove those pending transport pointers as a database
operator. The foreign key clears the pointer on the Time delivery row and preserves its lease and
retry state. Start the previous worker after both steps finish.

```sql
DELETE FROM public.notification_digests AS digest
USING public.time_notification_deliveries AS delivery
WHERE delivery.digest_id = digest.id
  AND digest.type = 'time' AND digest.sent_at IS NULL;
```

Keep Time MCP disabled during initial verification. If Time clients have already connected,
keep the Time-aware OAuth token endpoint in service during rollback. The previous token endpoint
cannot transfer the team grant when refreshing a Time token. If it has handled a refresh, revoke
that connection and reconnect with the intended team after restoring the Time-aware endpoint.

If you must return the database to its pre-release state, pause writes and assess data created since
the recovery point before authorizing a restore. On self-hosted, use the previous release checkout with the
[documented restore procedure](./SELF_HOSTING.md#checking-and-restoring), since `deploy/orbit restore`
runs migrations from the current checkout. For hosted Supabase, restore the selected database
recovery point and coordinate the matching Vercel and Edge Functions versions. Recheck sign-in,
ordinary Orbit access and notification jobs before reopening writes.
