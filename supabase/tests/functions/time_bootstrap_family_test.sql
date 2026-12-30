BEGIN;
SELECT no_plan();
SELECT has_function('public', 'time_bootstrap_family', ARRAY['text'],
  'A database operator can explicitly bootstrap the Time workspace');

-- The production path is operator-only. These fixtures never leave this transaction.
-- Park any installed family and newer catalog until rollback so this pre-migration
-- fixture also runs after the project and task tables acquire workspace columns.
UPDATE public.time_workspaces SET deleted_at = now(), slug = 'old-' || id
  WHERE mode = 'family' OR slug = 'family';
CREATE SCHEMA time_bootstrap_fixture;
ALTER TABLE IF EXISTS public.time_projects SET SCHEMA time_bootstrap_fixture;
ALTER TABLE IF EXISTS public.time_directions SET SCHEMA time_bootstrap_fixture;
ALTER TABLE IF EXISTS public.time_weekly_goals SET SCHEMA time_bootstrap_fixture;
ALTER TABLE IF EXISTS public.time_tasks SET SCHEMA time_bootstrap_fixture;

INSERT INTO auth.users (id, email, aud, role, created_at, last_sign_in_at, email_confirmed_at)
VALUES
  ('b2100000-0000-4000-8000-000000000001', 't2-owner@example.com', 'authenticated',
    'authenticated', '2022-01-03', '2022-01-03', '2022-01-03'),
  ('b2100000-0000-4000-8000-000000000002', 't2-legacy@example.com', 'authenticated',
    'authenticated', '2022-01-02', '2022-01-02', '2022-01-02'),
  ('b2100000-0000-4000-8000-000000000003', 't2-unrelated@example.com', 'authenticated',
    'authenticated', '2022-01-01', '2022-01-01', '2022-01-01'),
  ('b2100000-0000-4000-8000-000000000004', 't2-unverified@example.com', 'authenticated',
    'authenticated', '2021-01-01', '2021-01-01', NULL),
  ('b2100000-0000-4000-8000-000000000005', 't2-removed@example.com', 'authenticated',
    'authenticated', '2020-01-01', '2020-01-01', '2020-01-01'),
  ('b2100000-0000-4000-8000-000000000006', 't2-unlinked@example.com', 'authenticated',
    'authenticated', '2020-01-04', '2020-01-04', '2020-01-04');
INSERT INTO public.allowed_users (email, auth_user_id)
SELECT email, id FROM auth.users
WHERE id BETWEEN 'b2100000-0000-4000-8000-000000000001' AND 'b2100000-0000-4000-8000-000000000004';
INSERT INTO public.allowed_users (email) VALUES ('T2-unlinked@example.com');
INSERT INTO public.persons (name, kind, auth_user_id)
VALUES ('Owner profile', 'human', 'b2100000-0000-4000-8000-000000000001');

-- Minimal unscoped prototype. No task number exists yet, and trash still consumes a number.
CREATE TABLE public.time_projects (id uuid, created_by uuid);
CREATE TABLE public.time_directions (id uuid);
CREATE TABLE public.time_weekly_goals (id uuid, owner_id uuid);
CREATE TABLE public.time_tasks (id uuid, created_by uuid, deleted_at timestamptz);
INSERT INTO public.time_projects VALUES (gen_random_uuid(), 'b2100000-0000-4000-8000-000000000002');
INSERT INTO public.time_weekly_goals VALUES
  (gen_random_uuid(), 'b2100000-0000-4000-8000-000000000005'),
  (gen_random_uuid(), 'b2100000-0000-4000-8000-000000000006');
INSERT INTO public.time_tasks VALUES
  (gen_random_uuid(), 'b2100000-0000-4000-8000-000000000002', NULL),
  (gen_random_uuid(), NULL, now());

SELECT throws_ok($$SELECT public.time_bootstrap_family('t2-removed@example.com')$$,
  '22023', NULL, 'a stale identity cannot be made owner');
SELECT throws_ok($$SELECT public.time_bootstrap_family('t2-unverified@example.com')$$,
  '22023', NULL, 'a linked but unverified account cannot be made owner');
SELECT throws_ok($$SELECT public.time_bootstrap_family(' ')$$,
  '22023', NULL, 'an empty explicit email never falls back to another owner');
SELECT is((SELECT count(*) FROM public.time_workspaces WHERE mode = 'family' AND deleted_at IS NULL), 0::bigint,
  'invalid owner leaves no partial family');
SELECT ok(NOT has_function_privilege('anon', 'public.time_bootstrap_family(text)', 'EXECUTE')
    AND NOT has_function_privilege('authenticated', 'public.time_bootstrap_family(text)', 'EXECUTE')
    AND NOT has_function_privilege('service_role', 'public.time_bootstrap_family(text)', 'EXECUTE'),
  'no API role can claim ownership');
SELECT ok(NOT has_function_privilege('authenticated', 'public.time_seed_workflow_states(uuid)', 'EXECUTE'),
  'authenticated users cannot call the workflow seeder directly');

CREATE TEMP TABLE bootstrap AS
SELECT public.time_bootstrap_family(' T2-OWNER@example.com ') AS workspace_id;
SELECT is((SELECT w.name FROM public.time_workspaces w JOIN bootstrap b ON b.workspace_id = w.id
    WHERE w.mode = 'family' AND w.slug = 'family' AND NOT w.invitations_enabled AND w.auto_join_all_teams),
  'Семья', 'one family with restricted defaults');
SELECT is((SELECT t.next_task_number FROM public.time_teams t
    JOIN public.time_workspaces w ON w.default_team_id = t.id
    JOIN bootstrap b ON t.workspace_id = b.workspace_id
    JOIN public.time_team_key_history h ON h.team_id = t.id
    WHERE t.key = 'TIME' AND t.name = 'Время' AND h.key = t.key AND h.retired_at IS NULL),
  3, 'default team and key include the deleted task in the next number');
SELECT is((SELECT count(*) FROM public.time_tasks WHERE deleted_at IS NOT NULL AND created_by IS NULL),
  1::bigint, 'legacy rows are neither rewritten nor removed');
SELECT results_eq($$SELECT m.role, m.email FROM public.time_members m JOIN bootstrap USING (workspace_id)
  WHERE m.status = 'active' AND m.origin = 'migration' ORDER BY m.role, m.email$$,
  $$VALUES ('member', 't2-legacy@example.com'), ('member', 't2-unlinked@example.com'),
           ('owner', 't2-owner@example.com')$$,
  'explicit owner wins over account age and only eligible catalog owners also join');
SELECT is((SELECT count(*) FROM public.time_members JOIN bootstrap USING (workspace_id)), 3::bigint,
  'no blanket allowlist enrollment, inactive identities or duplicate members');
SELECT is((SELECT p.name FROM public.time_members m JOIN bootstrap USING (workspace_id)
  JOIN public.persons p ON p.id = m.person_id WHERE m.role = 'owner'),
  'Owner profile', 'a linked human profile is preserved');
SELECT is((SELECT count(*) FROM public.time_team_members tm JOIN bootstrap USING (workspace_id)
  JOIN public.time_member_settings s ON s.member_id = tm.member_id AND s.default_team_id = tm.team_id
  WHERE tm.joined_via = 'auto' AND NOT s.closed_on_top AND s.prefs = '{}'::jsonb), 3::bigint,
  'every initial participant has a default profile and joins TIME');

SELECT results_eq($$SELECT name, type, is_type_default, is_duplicate_state
    FROM public.time_workflow_states JOIN bootstrap USING (workspace_id) ORDER BY position$$,
  $$VALUES ('Backlog', 'backlog', true, false), ('Todo', 'unstarted', true, false),
           ('In Progress', 'started', true, false), ('Done', 'completed', true, false),
           ('Canceled', 'canceled', true, false), ('Duplicate', 'canceled', false, true)$$,
  'new team has six ordered statuses with exactly one default per type');
SELECT throws_ok($$UPDATE public.time_workflow_states SET is_type_default = true
  WHERE is_duplicate_state AND workspace_id IN (SELECT workspace_id FROM bootstrap)$$,
  '23505', NULL, 'another default of the same type is refused');

UPDATE public.time_workflow_states SET name = 'Custom'
  WHERE type = 'started' AND workspace_id IN (SELECT workspace_id FROM bootstrap);
SELECT is((SELECT revision FROM public.time_workflow_states JOIN bootstrap USING (workspace_id)
  WHERE name = 'Custom'), 2, 'edits advance the status revision');
SELECT public.time_seed_workflow_states(NULL);
SELECT is((SELECT count(*) FROM public.time_workflow_states JOIN bootstrap USING (workspace_id)
  WHERE name = 'Custom'), 1::bigint, 'redeploy preserves edited states');

UPDATE public.time_teams SET next_task_number = 25 WHERE workspace_id IN (SELECT workspace_id FROM bootstrap);
INSERT INTO public.time_projects VALUES (gen_random_uuid(), 'b2100000-0000-4000-8000-000000000003');
SELECT is(public.time_bootstrap_family('t2-unrelated@example.com'), (SELECT workspace_id FROM bootstrap),
  'rerun returns the existing workspace without replacing its owner');
SELECT is((SELECT next_task_number FROM public.time_teams JOIN bootstrap USING (workspace_id)), 25,
  'rerun does not reset live counters or create another team');
SELECT is((SELECT email FROM public.time_members JOIN bootstrap USING (workspace_id) WHERE role = 'owner'),
  't2-owner@example.com', 'rerun cannot change ownership');
SELECT is((SELECT count(*) FROM public.time_audit_events a JOIN bootstrap USING (workspace_id)
  JOIN public.time_members m ON a.target_id = m.id
  WHERE a.via = 'migration' AND a.actor_kind = 'system' AND a.action = 'member.added'
    AND a.after->>'role' = 'owner' AND m.role = 'owner' AND NOT (a.after ? 'email')),
  1::bigint, 'owner assignment audited once without recording private identity details');

INSERT INTO public.time_teams (workspace_id, key, name)
  SELECT workspace_id, 'WORK', 'Work' FROM bootstrap;
SELECT is((SELECT count(*) FROM public.time_workflow_states s JOIN public.time_teams t ON t.id = s.team_id
  WHERE t.key = 'WORK' AND t.workspace_id IN (SELECT workspace_id FROM bootstrap)),
  6::bigint, 'subsequent teams start with their own six states');

ALTER TABLE public.time_tasks ADD COLUMN number integer;
UPDATE public.time_tasks SET number = 42 WHERE deleted_at IS NOT NULL;
SELECT is((SELECT next_task_number FROM public.time_legacy_catalog_seed()), 43,
  'an existing number gap is preserved even if the highest task is in trash');
ALTER TABLE public.time_tasks ADD COLUMN team_id uuid;
SELECT is((SELECT next_task_number FROM public.time_legacy_catalog_seed()), 1,
  'a scoped task table is never interpreted as the household prototype');

SET LOCAL ROLE authenticated;
SELECT set_config('request.jwt.claim.sub', 'b2100000-0000-4000-8000-000000000003', true);
SELECT is((SELECT count(*) FROM public.time_workflow_states), 0::bigint,
  'a newly inserted legacy row cannot enroll another user on rerun');
SELECT set_config('request.jwt.claim.sub', 'b2100000-0000-4000-8000-000000000002', true);
SELECT is((SELECT count(*) FROM public.time_workflow_states), 6::bigint,
  'a catalog owner sees TIME workflow states but none from another team');
SELECT throws_ok($$DELETE FROM public.time_workflow_states$$,
  '42501', NULL, 'direct writes to states are forbidden for members');
SELECT throws_ok($$SELECT public.time_bootstrap_family()$$,
  '42501', NULL, 'membership does not permit an API user to run the operator bootstrap');
RESET ROLE;

SELECT * FROM finish();
ROLLBACK;
