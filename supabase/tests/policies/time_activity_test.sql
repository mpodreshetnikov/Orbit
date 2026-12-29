BEGIN;
SELECT no_plan();

SELECT ok(c.relrowsecurity
  AND NOT has_table_privilege('authenticated', c.oid, 'INSERT,UPDATE,DELETE,TRUNCATE')
  AND NOT has_table_privilege('anon', c.oid, 'SELECT,INSERT,UPDATE,DELETE,TRUNCATE'),
  c.relname || ' has RLS, no anonymous access and no client writes')
FROM pg_class c WHERE c.relnamespace = 'public'::regnamespace
  AND c.relname IN ('time_event_types','time_activity','time_activity_outbox')
ORDER BY c.relname;
SELECT ok(NOT has_table_privilege('authenticated', 'public.time_activity_outbox', 'SELECT'),
  'clients cannot inspect queue metadata or failures');
SELECT ok(NOT has_function_privilege('authenticated', p.oid, 'EXECUTE')
    AND NOT has_function_privilege('anon', p.oid, 'EXECUTE')
    AND NOT has_function_privilege('service_role', p.oid, 'EXECUTE'),
    p.proname || ' is internal, not an exposed writer')
FROM pg_proc p WHERE p.pronamespace = 'public'::regnamespace
  AND p.proname IN ('time_append_activity', 'time_record_catalog_migration',
                    'time_purge_entity_history', 'time_queue_activity')
ORDER BY p.proname;

CREATE FUNCTION pg_temp.aid(label text) RETURNS uuid LANGUAGE sql IMMUTABLE AS $$
  SELECT md5('activity-policy-' || label)::uuid
$$;
CREATE FUNCTION pg_temp.login(who text) RETURNS void LANGUAGE sql AS $$
  SELECT set_config('request.jwt.claims', jsonb_build_object(
    'role','authenticated','sub', pg_temp.aid('user-' || who))::text, true)
$$;
INSERT INTO auth.users(id, email, aud, role)
SELECT pg_temp.aid('user-' || name), 'activity-' || name || '@example.test','authenticated','authenticated'
FROM unnest(ARRAY['member','guest','admin','outside']) name;
INSERT INTO public.allowed_users(auth_user_id, email)
SELECT id, email FROM auth.users WHERE id IN (pg_temp.aid('user-admin'), pg_temp.aid('user-member'),
  pg_temp.aid('user-guest'),pg_temp.aid('user-outside'));
INSERT INTO public.time_workspaces(id, slug, name, mode, guest_access_enabled)
VALUES (pg_temp.aid('ws'),'activity-rls','Activity','organization',true);
INSERT INTO public.time_members(id, workspace_id, auth_user_id, email, display_name, handle, role)
SELECT pg_temp.aid(name), pg_temp.aid('ws'), pg_temp.aid('user-' || name),
  'activity-' || name || '@example.test', name, name, name
FROM unnest(ARRAY['member','guest','admin']) name;
INSERT INTO public.time_teams(id, workspace_id, key, name)
VALUES (pg_temp.aid('team'), pg_temp.aid('ws'), 'TIME', 'Time'),
       (pg_temp.aid('other'), pg_temp.aid('ws'), 'HOME', 'Home');
INSERT INTO public.time_team_key_history(workspace_id,team_id,key)
VALUES (pg_temp.aid('ws'),pg_temp.aid('team'),'TIME');
INSERT INTO public.time_team_members(workspace_id, team_id, member_id)
VALUES (pg_temp.aid('ws'), pg_temp.aid('team'), pg_temp.aid('member')),
       (pg_temp.aid('ws'), pg_temp.aid('other'), pg_temp.aid('guest'));
SELECT public.time_record_catalog_migration(pg_temp.aid('ws'), pg_temp.aid('team'), 2);

-- A producer's event must not surface until its live visibility check ships.
-- Original team membership is not sufficient if an entity can move.
INSERT INTO public.time_event_types(code, entity_type, owner_section, category, visibility_class,
                                    i18n_key, template_en, template_ru)
SELECT 'task.' || v, 'task','S3','update',v,'activity.test.' || v,'Test','Тест'
FROM unnest(ARRAY['entity','actor_admin','subject']) v;
SELECT pg_temp.login('member');
SELECT public.time_append_activity(pg_temp.aid('ws'), pg_temp.aid('team'), 'task.' || v,
    pg_temp.aid(v), p_context := '{"title":"Must stay private"}')
FROM unnest(ARRAY['entity','actor_admin','subject']) v;

SET LOCAL ROLE authenticated;
SELECT ok(EXISTS (SELECT FROM time_event_types WHERE code = 'system.migrated'),
  'authenticated readers can translate events');
SELECT results_eq('SELECT event_type FROM public.time_activity ORDER BY seq DESC',
  ARRAY['system.migrated'], 'member sees the safe marker only, never unscoped future records');
SELECT throws_ok($$SELECT time_record_catalog_migration(pg_temp.aid('ws'),pg_temp.aid('team'),5)$$,
  '42501', NULL, 'members cannot fabricate migrations');
SELECT throws_ok($$SELECT time_append_activity(pg_temp.aid('ws'),pg_temp.aid('team'),
  'task.entity',pg_temp.aid('task'))$$,'42501', NULL, 'members cannot fabricate events');
SELECT throws_ok('SELECT * FROM public.time_activity_outbox', '42501', NULL,
  'queue is inaccessible even to the team');
SELECT pg_temp.login('guest');
SELECT is((SELECT count(*) FROM time_activity), 0::bigint, 'guest in another team sees no activity');
SELECT pg_temp.login('admin');
SELECT is((SELECT count(*) FROM time_activity), 0::bigint, 'admin outside team sees no content');
SELECT pg_temp.login('outside');
SELECT is((SELECT count(*) FROM time_activity), 0::bigint, 'allowlist alone grants no content');
SELECT is((SELECT count(*) FROM time_event_types), 0::bigint, 'non-members cannot browse the Time registry');
RESET ROLE;
DELETE FROM public.time_team_members WHERE member_id=pg_temp.aid('member');
SET LOCAL ROLE authenticated;
SELECT pg_temp.login('member');
SELECT is((SELECT count(*) FROM time_activity), 0::bigint, 'leaving the team immediately hides its marker');

SELECT * FROM finish();
ROLLBACK;
