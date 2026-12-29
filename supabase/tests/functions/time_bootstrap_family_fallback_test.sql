BEGIN;
SELECT no_plan();

-- No linked verified login, even if an operator has invited someone by email.
-- Isolate the fixture from existing allowlisted users until the final rollback.
UPDATE public.time_workspaces SET deleted_at = now(), slug = 'old-' || id
  WHERE mode = 'family' OR slug = 'family';
ALTER TABLE public.allowed_users RENAME TO time_bootstrap_saved_allowlist;
CREATE TABLE public.allowed_users (LIKE public.time_bootstrap_saved_allowlist INCLUDING ALL);
INSERT INTO public.allowed_users (email) VALUES ('t2-pending@example.com');
SELECT is(public.time_bootstrap_family(), NULL::uuid,
  'an empty installation can wait for an eligible sign-in');
SELECT is((SELECT count(*) FROM public.time_workspaces WHERE mode = 'family' AND deleted_at IS NULL), 0::bigint,
  'no workspace without an owner');

-- Later sign-ins must not reorder candidates. Equal first sign-ins use an ID tie-breaker.
INSERT INTO auth.users (id, email, aud, role, created_at, last_sign_in_at, email_confirmed_at)
VALUES
  ('b2200000-0000-4000-8000-000000000003', 't2-newer@example.com', 'authenticated',
    'authenticated', '2022-01-03', '2022-01-03', '2022-01-03'),
  ('b2200000-0000-4000-8000-000000000002', 't2-peer@example.com', 'authenticated',
    'authenticated', '2022-01-01', '2022-01-02', '2022-01-01'),
  ('b2200000-0000-4000-8000-000000000001', 't2-first@example.com', 'authenticated',
    'authenticated', '2022-01-01', '2022-04-04', '2022-01-01'),
  ('b2200000-0000-4000-8000-000000000004', 't2-unconfirmed@example.com', 'authenticated',
    'authenticated', '2021-01-01', '2021-01-01', NULL);
INSERT INTO public.allowed_users (email, auth_user_id)
SELECT email, id FROM auth.users
WHERE id BETWEEN 'b2200000-0000-4000-8000-000000000001' AND 'b2200000-0000-4000-8000-000000000004';

SELECT ok(public.time_bootstrap_family() IS NOT NULL, 'explicit operator request can select a fallback');
SELECT results_eq($$SELECT m.role, m.email FROM public.time_members m
    JOIN public.time_workspaces w ON w.id = m.workspace_id WHERE w.slug = 'family'$$,
  $$VALUES ('owner', 't2-first@example.com')$$,
  'earliest eligible sign-in wins, and an installation without a catalog grants no other access');
SELECT is((SELECT t.next_task_number FROM public.time_teams t
  JOIN public.time_workspaces w ON w.default_team_id = t.id WHERE w.slug = 'family'), 1,
  'first task on an installation without a legacy catalog will use number 1');

SELECT * FROM finish();
ROLLBACK;
