BEGIN;
SELECT no_plan();

SELECT has_function('public', 'time_list_addable_people', ARRAY['uuid']);
SELECT has_function('public', 'time_add_member', ARRAY['uuid', 'text', 'text', 'uuid[]']);
SELECT has_function('public', 'time_set_member_role', ARRAY['uuid', 'uuid', 'text']);
SELECT has_function('public', 'time_set_member_active', ARRAY['uuid', 'uuid', 'boolean']);
SELECT has_function('public', 'time_update_preferences', ARRAY['uuid', 'jsonb']);
SELECT has_function('public', 'time_create_team', ARRAY['uuid', 'text', 'text', 'jsonb']);
SELECT has_function('public', 'time_update_team', ARRAY['uuid', 'uuid', 'jsonb']);
SELECT has_function('public', 'time_set_team_membership', ARRAY['uuid', 'uuid', 'uuid', 'text']);
SELECT has_function('public', 'time_update_workspace', ARRAY['uuid', 'jsonb', 'integer']);
SELECT has_function('public', 'time_update_profile', ARRAY['uuid', 'uuid', 'jsonb']);

-- A closed fixture, independent of the family bootstrap and any developer data.
CREATE FUNCTION pg_temp.ws() RETURNS uuid LANGUAGE sql IMMUTABLE
  AS $$ SELECT 'eeb10000-0000-0000-0000-000000000001'::uuid $$;
CREATE FUNCTION pg_temp.member_id(p_handle text) RETURNS uuid LANGUAGE sql STABLE
  AS $$ SELECT id FROM public.time_members WHERE workspace_id=pg_temp.ws() AND handle=p_handle $$;
CREATE FUNCTION pg_temp.team_id(p_key text) RETURNS uuid LANGUAGE sql STABLE
  AS $$ SELECT id FROM public.time_teams WHERE workspace_id=pg_temp.ws() AND key=p_key $$;

INSERT INTO public.allowed_users(email)
  SELECT 'trpc-' || u || '@example.test'
  FROM unnest(ARRAY['owner','admin','member','pending','unused']) u;
INSERT INTO auth.users(id, email, aud, role)
  SELECT ('eeb10000-0000-0000-0000-00000000000' || n)::uuid, 'trpc-' || u || '@example.test',
    'authenticated', 'authenticated'
  FROM unnest(ARRAY['owner','admin','member']) WITH ORDINALITY AS t(u,n);
INSERT INTO public.time_workspaces(id, slug, name, mode)
  VALUES (pg_temp.ws(), 'trpc-tests', 'Time RPCs', 'organization');
INSERT INTO public.time_members(workspace_id, auth_user_id, email, display_name, handle, role)
  VALUES (pg_temp.ws(), pg_temp.ws(), 'trpc-owner@example.test', 'Owner', 'owner', 'owner');
INSERT INTO public.time_member_settings(workspace_id, member_id)
  VALUES (pg_temp.ws(), pg_temp.member_id('owner'));
INSERT INTO public.time_teams(workspace_id, key, name, is_private)
  VALUES (pg_temp.ws(), 'HUSH', 'Hidden', true);

SELECT ok(NOT has_function_privilege('authenticated',
  'public.time_new_identity(uuid,uuid)', 'execute'), 'identity lookup is private');
SELECT ok(NOT has_function_privilege('anon',
  'public.time_add_member(uuid,text,text,uuid[])', 'execute'), 'anonymous cannot add a member');
SET LOCAL ROLE authenticated;
SELECT set_config('request.jwt.claim.sub', pg_temp.ws()::text, true);
SELECT set_config('request.jwt.claims', '{"time_actor":"invalid"}', true);
SELECT throws_ok($$SELECT time_create_team(pg_temp.ws(), 'BAD', 'Forbidden')$$,
  '42501', NULL, 'an agent claim cannot fall back to a sponsor');
SELECT set_config('request.jwt.claims', '{}', true);
SELECT throws_ok($$SELECT time_update_workspace(pg_temp.ws(), '{"invitations_enabled":true}', 1)$$,
  '22023', NULL, 'even an owner cannot enable external access via settings');
SELECT throws_ok($$SELECT time_update_workspace(pg_temp.ws(), '{"member_time_visibility":"self_and_admins"}')$$,
  '40001', NULL, 'policy changes require confirmation of the displayed workspace revision');
SELECT time_update_workspace(pg_temp.ws(), '{"member_time_visibility":"self_and_admins"}', 1);
SELECT throws_ok($$SELECT time_update_workspace(pg_temp.ws(), '{"member_time_visibility":"everyone"}', 1)$$,
  '40001', NULL, 'stale policy confirmation refused');
SELECT ok((SELECT before->>'member_time_visibility'='everyone' AND after->>'member_time_visibility'='self_and_admins'
  FROM time_audit_events WHERE workspace_id=pg_temp.ws() AND action='workspace.updated'),
  'workspace policy audit contains prior and resulting states');
SELECT throws_ok($$SELECT time_disable_member(pg_temp.ws(), NULL, pg_temp.member_id('owner'), 'manual')$$,
  '42501', NULL, 'internal role mutation helper is inaccessible even to an owner');
SELECT is((SELECT count(*) FROM public.time_list_addable_people(pg_temp.ws())
  WHERE email LIKE 'trpc-%'), 4::bigint, 'candidates include both linked and pending users');
SELECT throws_ok($$SELECT time_add_member(pg_temp.ws(), 'unknown@example.test')$$,
  '22023', NULL, 'unlisted email cannot be added');

SELECT time_create_team(pg_temp.ws(), 'HOME', 'Home');
SELECT is((SELECT next_task_number FROM time_teams WHERE id=pg_temp.team_id('HOME')),
  1, 'a team starts at one');
SELECT throws_ok($$SELECT time_create_team(pg_temp.ws(), 'ADR', 'Reserved')$$,
  '23514', NULL, 'reserved key rejected');
SELECT throws_ok($$SELECT time_create_team(pg_temp.ws(), 'H', 'Too short')$$,
  '23514', NULL, 'single-letter key rejected');
SELECT throws_ok($$SELECT time_create_team(pg_temp.ws(), 'NEW', 'Test', '{"is_private":true}')$$,
  '22023', NULL, 'private teams disabled on public creation');
SELECT throws_ok($$SELECT time_update_team(pg_temp.ws(), pg_temp.team_id('HOME'), '{"next_task_number":1}')$$,
  '22023', NULL, 'task counter is not a setting');
SELECT time_update_team(pg_temp.ws(), pg_temp.team_id('HOME'),
  '{"key":"FLAT","subtask_max_depth":3,"auto_complete_parent":true}');
SELECT ok((SELECT subtask_max_depth=3 AND auto_complete_parent FROM time_teams
  WHERE id=pg_temp.team_id('FLAT')), 'admin updates task settings with the key');
SELECT throws_ok($$SELECT time_create_team(pg_temp.ws(), 'HOME', 'Taken')$$,
  '23505', NULL, 'another team cannot take a retired key');
SELECT time_update_team(pg_temp.ws(), pg_temp.team_id('FLAT'), '{"key":"HOME"}');
SELECT ok((SELECT retired_at IS NULL FROM time_team_key_history
  WHERE workspace_id=pg_temp.ws() AND key='HOME'), 'same team can take its key back');

SELECT time_add_member(pg_temp.ws(), 'trpc-admin@example.test', 'admin');
SELECT time_add_member(pg_temp.ws(), ' TRPC-MEMBER@example.TEST ');
SELECT time_add_member(pg_temp.ws(), 'trpc-member@example.test');
SELECT time_add_member(pg_temp.ws(), 'trpc-pending@example.test');
SELECT is((SELECT count(*) FROM time_members WHERE workspace_id=pg_temp.ws()), 4::bigint,
  'case-insensitive repeated add is idempotent and allowlist is not auto-joined');
SELECT is((SELECT count(*) FROM time_audit_events WHERE workspace_id=pg_temp.ws()
  AND action='member.added'), 3::bigint, 'one audit event per actual addition');
SELECT is((SELECT count(*) FROM time_team_members WHERE team_id=pg_temp.team_id('HOME')),
  4::bigint, 'all manually added people join the open team');
SELECT time_create_team(pg_temp.ws(), 'WORK', 'Work');
SELECT is((SELECT count(*) FROM time_team_members WHERE team_id=pg_temp.team_id('WORK')
  AND joined_via='auto'), 4::bigint, 'new open team auto-joins all active people');
SELECT is((SELECT count(*) FROM time_team_members WHERE team_id=pg_temp.team_id('HUSH')),
  0::bigint, 'private teams do not auto-join anyone');
SELECT time_set_team_membership(pg_temp.ws(), pg_temp.team_id('HUSH'), pg_temp.member_id('owner'), 'member');
SELECT is((SELECT count(*) FROM time_audit_events WHERE workspace_id=pg_temp.ws()
  AND action='team.break_glass_join' AND actor_member_id=pg_temp.member_id('owner')), 1::bigint,
  'admin self-join to a private team leaves a dedicated record');
SELECT throws_ok($$SELECT time_update_team(pg_temp.ws(), pg_temp.team_id('WORK'), '{"key":"FLAT"}')$$,
  '23505', NULL, 'rename also respects historical keys');
SELECT ok((SELECT retired_at IS NULL FROM time_team_key_history WHERE workspace_id=pg_temp.ws()
  AND key='WORK'), 'failed rename did not retire the current key');
SELECT time_update_team(pg_temp.ws(), pg_temp.team_id('WORK'), '{"archived":true}');
SELECT throws_ok($$SELECT time_create_team(pg_temp.ws(), 'WORK', 'Replacement')$$,
  '23505', NULL, 'archiving does not release the team key');
SELECT time_update_team(pg_temp.ws(), pg_temp.team_id('WORK'), '{"archived":false}');
SELECT throws_ok($$SELECT time_set_member_role(pg_temp.ws(), pg_temp.member_id('owner'), 'admin')$$,
  '23514', NULL, 'cannot demote last owner');
SELECT throws_ok($$SELECT time_set_member_active(pg_temp.ws(), pg_temp.member_id('owner'), false)$$,
  '23514', NULL, 'cannot deactivate last owner');
SELECT time_set_member_role(pg_temp.ws(),
  (SELECT id FROM time_members WHERE email='trpc-pending@example.test'), 'owner');
SELECT throws_ok($$SELECT time_set_member_role(pg_temp.ws(), pg_temp.member_id('owner'), 'admin')$$,
  '23514', NULL, 'an unlinked owner cannot take over from the last signed-in owner');
SELECT throws_ok($$SELECT time_set_member_active(pg_temp.ws(), pg_temp.member_id('owner'), false)$$,
  '23514', NULL, 'an unlinked owner cannot allow the last signed-in owner to leave');
SELECT time_set_member_role(pg_temp.ws(),
  (SELECT id FROM time_members WHERE email='trpc-pending@example.test'), 'member');
SELECT throws_ok($$SELECT time_add_member(pg_temp.ws(), 'trpc-unused@example.test', 'member',
  ARRAY[pg_temp.ws()])$$, '22023', NULL, 'reject a nonexistent or foreign team without adding the person');

SELECT set_config('request.jwt.claim.sub', 'eeb10000-0000-0000-0000-000000000002', true);
SELECT time_update_workspace(pg_temp.ws(), '{"name":"Teams","time_zone":"Europe/Paris"}');
SELECT ok((SELECT name='Teams' AND time_zone='Europe/Paris' FROM time_workspaces WHERE id=pg_temp.ws()),
  'admin updates workspace presentation');
SELECT throws_ok($$SELECT time_update_workspace(pg_temp.ws(), '{"member_time_visibility":"everyone"}', 3)$$,
  '42501', NULL, 'admin cannot change time visibility');
SELECT throws_ok($$SELECT time_update_profile(pg_temp.ws(), pg_temp.member_id('owner'), '{"handle":"external"}')$$,
  '42501', NULL, 'admin cannot edit the owner profile');
SELECT throws_ok($$SELECT time_set_member_role(pg_temp.ws(), pg_temp.member_id('owner'), 'member')$$,
  '42501', NULL, 'admin cannot demote an owner');
SELECT throws_ok($$SELECT time_set_member_active(pg_temp.ws(), pg_temp.member_id('owner'), false)$$,
  '42501', NULL, 'admin cannot disable an owner');
SELECT throws_ok($$SELECT time_add_member(pg_temp.ws(), 'trpc-unused@example.test', 'admin')$$,
  '42501', NULL, 'admin cannot appoint another admin');
SELECT throws_ok($$SELECT time_add_member(pg_temp.ws(), 'trpc-unused@example.test', 'guest')$$,
  '22023', NULL, 'manual guest creation refused');
SELECT time_set_team_membership(pg_temp.ws(), pg_temp.team_id('HOME'),
  (SELECT id FROM time_members WHERE email='trpc-member@example.test'), 'team_admin');
SELECT time_set_team_membership(pg_temp.ws(), pg_temp.team_id('HOME'), pg_temp.member_id('owner'), 'member');

SELECT set_config('request.jwt.claim.sub', 'eeb10000-0000-0000-0000-000000000003', true);
SELECT throws_ok($$SELECT time_update_workspace(pg_temp.ws(), '{"name":"Renamed"}')$$,
  '42501', NULL, 'ordinary member cannot edit workspace presentation');
SELECT time_update_profile(pg_temp.ws(), time_current_member(pg_temp.ws()), '{"display_name":"Alex","handle":"alex"}');
SELECT is((SELECT display_name FROM time_members WHERE handle='alex'), 'Alex', 'member can update own display identity');
SELECT throws_ok($$SELECT time_update_profile(pg_temp.ws(), time_current_member(pg_temp.ws()), '{"role":"owner"}')$$,
  '22023', NULL, 'profile update cannot modify roles');
SELECT throws_ok($$SELECT time_update_profile(pg_temp.ws(), time_current_member(pg_temp.ws()), '{"handle":"owner"}')$$,
  '23505', NULL, 'cannot claim another handle');
SELECT throws_ok($$SELECT time_list_addable_people(pg_temp.ws())$$,
  '42501', NULL, 'members cannot read candidates');
SELECT throws_ok($$SELECT time_create_team(pg_temp.ws(), 'USER', 'User')$$,
  '42501', NULL, 'ordinary member cannot create admin-only teams');
SELECT throws_ok($$SELECT time_add_member(pg_temp.ws(), 'trpc-unused@example.test')$$,
  '42501', NULL, 'team admin cannot add a workspace member');
SELECT throws_ok($$SELECT time_update_team(pg_temp.ws(), pg_temp.team_id('HOME'), '{"key":"HOM"}')$$,
  '42501', NULL, 'team admin cannot rename the key');
SELECT time_update_team(pg_temp.ws(), pg_temp.team_id('HOME'), '{"name":"House"}');
SELECT is((SELECT name FROM time_teams WHERE id=pg_temp.team_id('HOME')), 'House',
  'team admin can change their own team name');
SELECT throws_ok($$SELECT time_update_team(pg_temp.ws(), pg_temp.team_id('WORK'), '{"name":"Test"}')$$,
  '42501', NULL, 'team admin cannot edit other teams');
SELECT throws_ok($$SELECT time_set_team_membership(pg_temp.ws(), pg_temp.team_id('HOME'),
  time_current_member(pg_temp.ws()), NULL)$$, '23514', NULL, 'last team admin must transfer first');
SELECT time_set_team_membership(pg_temp.ws(), pg_temp.team_id('WORK'), time_current_member(pg_temp.ws()), NULL);
SELECT ok(NOT time_is_team_member(pg_temp.team_id('WORK')), 'leaving immediately removes access');
SELECT time_set_team_membership(pg_temp.ws(), pg_temp.team_id('WORK'), time_current_member(pg_temp.ws()), 'member');
SELECT ok(time_is_team_member(pg_temp.team_id('WORK')), 'can rejoin an open team');
SELECT time_update_preferences(pg_temp.ws(), '{"closed_on_top":true,"time_zone":"Europe/Paris"}');
SELECT time_update_preferences(pg_temp.ws(), '{"show_time_tracking":false}');
SELECT time_update_preferences(pg_temp.ws(), '{"prefs":{"views":{"list":true}}}');
SELECT time_update_preferences(pg_temp.ws(), '{"prefs":{"views":{"compact":false}}}');
SELECT is((SELECT prefs FROM time_member_settings WHERE member_id=time_current_member(pg_temp.ws())),
  '{"views":{"compact":false,"list":true}}'::jsonb, 'updates are merged per view preference key');
SELECT ok((SELECT closed_on_top AND NOT show_time_tracking AND time_zone='Europe/Paris'
  FROM time_member_settings WHERE member_id=time_current_member(pg_temp.ws())), 'partial preference saves preserve unrelated keys');
SELECT throws_ok($$SELECT time_update_preferences(pg_temp.ws(), '{"time_zone":"Not/AZone"}')$$,
  '22023', NULL, 'reject invalid time zone');
SELECT throws_ok($$SELECT time_update_preferences(pg_temp.ws(), '{"member_id":"other"}')$$,
  '22023', NULL, 'no target override on profile update');
RESET ROLE;

-- Linking an already-added email is distinct from adding a new participant.
INSERT INTO public.time_members(workspace_id, kind, role, origin, agent_client_id,
  display_name, handle, sponsor_member_id)
  SELECT pg_temp.ws(), 'agent', 'agent', 'agent', 'trpc-client', 'Agent', 'trpc-agent', id
  FROM time_members WHERE email='trpc-member@example.test';
INSERT INTO auth.users(id, email, aud, role)
  VALUES ('eeb10000-0000-0000-0000-000000000004','trpc-pending@example.test','authenticated','authenticated');
SELECT is((SELECT auth_user_id FROM time_members WHERE email='trpc-pending@example.test'),
  'eeb10000-0000-0000-0000-000000000004'::uuid, 'first sign-in links pre-approved email');
DELETE FROM allowed_users WHERE email='trpc-member@example.test';
SELECT ok((SELECT status='deactivated' AND deactivation_reason='allowlist_removed'
  FROM time_members WHERE email='trpc-member@example.test'), 'allowlist removal also deactivates membership');
SELECT ok((SELECT status='deactivated' AND deactivation_reason='sponsor_deactivated'
  FROM time_members WHERE handle='trpc-agent'), 'sponsor removal suspends their agents');
SELECT is((SELECT count(*) FROM time_audit_events WHERE workspace_id=pg_temp.ws()
  AND via='allowlist_sync' AND action='member.deactivated'), 2::bigint, 'audit both membership changes');
INSERT INTO allowed_users(auth_user_id, email)
  VALUES ('eeb10000-0000-0000-0000-000000000003', 'trpc-member@example.test');
SET LOCAL ROLE authenticated;
SELECT ok(NOT time_is_member(pg_temp.ws()), 'allowlist restoration alone cannot revive access');
SELECT set_config('request.jwt.claim.sub', pg_temp.ws()::text, true);
SELECT throws_ok($$SELECT time_add_member(pg_temp.ws(), 'trpc-member@example.test')$$,
  '22023', NULL, 'adding an inactive person cannot substitute for explicit reactivation');
SELECT time_set_member_active(pg_temp.ws(),
  (SELECT id FROM time_members WHERE email='trpc-member@example.test'), true);
SELECT time_set_member_role(pg_temp.ws(),
  (SELECT id FROM time_members WHERE email='trpc-member@example.test'), 'admin');
SELECT set_config('request.jwt.claim.sub', 'eeb10000-0000-0000-0000-000000000003', true);
SELECT ok(time_has_role(pg_temp.ws(), 'admin') AND time_is_team_member(pg_temp.team_id('HOME')),
  'owner promotion works and reactivation preserves team memberships');
SELECT ok((SELECT closed_on_top FROM time_member_settings WHERE member_id=time_current_member(pg_temp.ws())),
  'reactivation preserves personal preferences');
RESET ROLE;

-- A verified account can predate an email-only allowlist row (no linked auth FK).
INSERT INTO auth.users(id, email, email_confirmed_at, aud, role)
  VALUES ('eeb10000-0000-0000-0000-000000000005','existing-trpc@example.test',now(),'authenticated','authenticated');
INSERT INTO allowed_users(email) VALUES ('existing-trpc@example.test');
SET LOCAL ROLE authenticated;
SELECT set_config('request.jwt.claim.sub', pg_temp.ws()::text, true);
SELECT time_add_member(pg_temp.ws(), 'existing-trpc@example.test');
SELECT is((SELECT auth_user_id FROM time_members WHERE email='existing-trpc@example.test'),
  'eeb10000-0000-0000-0000-000000000005'::uuid, 'verified account resolved by email');
RESET ROLE;
DELETE FROM auth.users WHERE id='eeb10000-0000-0000-0000-000000000005';
INSERT INTO auth.users(id, email, email_confirmed_at, aud, role)
  VALUES ('eeb10000-0000-0000-0000-000000000006','existing-trpc@example.test',now(),'authenticated','authenticated');
SELECT ok((SELECT status='deactivated' AND auth_user_id IS NULL
  FROM time_members WHERE email='existing-trpc@example.test'), 'a replacement account cannot inherit an old membership');

DELETE FROM allowed_users WHERE email='trpc-owner@example.test';
SELECT ok((SELECT status='deactivated' AND deactivation_reason='allowlist_removed'
  FROM time_members WHERE handle='owner'), 'last-owner guard cannot block app-wide access revocation');

SELECT * FROM finish();
ROLLBACK;
