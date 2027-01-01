BEGIN;
SELECT no_plan();

CREATE FUNCTION pg_temp.tcat_access(label text) RETURNS uuid LANGUAGE sql IMMUTABLE AS $$
  SELECT md5('time-catalog-access-' || label)::uuid
$$;
CREATE FUNCTION pg_temp.catalog_access_sign_in(label text) RETURNS void LANGUAGE sql AS $$
  SELECT set_config('request.jwt.claims', jsonb_build_object(
    'sub', pg_temp.tcat_access('user-' || label), 'role', 'authenticated')::text, true)
$$;

INSERT INTO auth.users(id,email,aud,role)
SELECT pg_temp.tcat_access('user-' || label),'tca-' || label || '@example.test','authenticated','authenticated'
FROM unnest(ARRAY['owner','team-a','team-b','outsider','away']) AS label;
INSERT INTO public.allowed_users(auth_user_id,email)
SELECT id,email FROM auth.users WHERE email LIKE 'tca-%@example.test';
INSERT INTO public.time_workspaces(id,slug,name,mode,auto_join_all_teams)
VALUES (pg_temp.tcat_access('ws-main'),'cat-access-main','Catalog access','organization',false),
       (pg_temp.tcat_access('ws-away'),'cat-access-away','Other catalog','organization',false);
INSERT INTO public.time_members(id,workspace_id,auth_user_id,email,display_name,handle,role)
VALUES (pg_temp.tcat_access('owner'),pg_temp.tcat_access('ws-main'),pg_temp.tcat_access('user-owner'),
  'tca-owner@example.test','Owner','tca-owner','owner'),
       (pg_temp.tcat_access('member-a'),pg_temp.tcat_access('ws-main'),pg_temp.tcat_access('user-team-a'),
  'tca-team-a@example.test','Team A','tca-team-a','member'),
       (pg_temp.tcat_access('member-b'),pg_temp.tcat_access('ws-main'),pg_temp.tcat_access('user-team-b'),
  'tca-team-b@example.test','Team B','tca-team-b','member'),
       (pg_temp.tcat_access('member-away'),pg_temp.tcat_access('ws-away'),pg_temp.tcat_access('user-away'),
  'tca-away@example.test','Away','tca-away','member');
INSERT INTO public.time_teams(id,workspace_id,key,name)
VALUES (pg_temp.tcat_access('team-a'),pg_temp.tcat_access('ws-main'),'TCA','Team A'),
       (pg_temp.tcat_access('team-b'),pg_temp.tcat_access('ws-main'),'TCB','Team B'),
       (pg_temp.tcat_access('team-away'),pg_temp.tcat_access('ws-away'),'TCC','Away');
INSERT INTO public.time_team_key_history(workspace_id,team_id,key)
VALUES (pg_temp.tcat_access('ws-main'),pg_temp.tcat_access('team-a'),'TCA'),
       (pg_temp.tcat_access('ws-main'),pg_temp.tcat_access('team-b'),'TCB'),
       (pg_temp.tcat_access('ws-away'),pg_temp.tcat_access('team-away'),'TCC');
INSERT INTO public.time_team_members(workspace_id,team_id,member_id)
VALUES (pg_temp.tcat_access('ws-main'),pg_temp.tcat_access('team-a'),pg_temp.tcat_access('owner')),
       (pg_temp.tcat_access('ws-main'),pg_temp.tcat_access('team-b'),pg_temp.tcat_access('owner')),
       (pg_temp.tcat_access('ws-main'),pg_temp.tcat_access('team-a'),pg_temp.tcat_access('member-a')),
       (pg_temp.tcat_access('ws-main'),pg_temp.tcat_access('team-b'),pg_temp.tcat_access('member-b')),
       (pg_temp.tcat_access('ws-away'),pg_temp.tcat_access('team-away'),pg_temp.tcat_access('member-away'));

INSERT INTO public.time_projects(id,workspace_id,lead_team_id,name)
VALUES (pg_temp.tcat_access('project-a'),pg_temp.tcat_access('ws-main'),pg_temp.tcat_access('team-a'),'Project A'),
       (pg_temp.tcat_access('project-b'),pg_temp.tcat_access('ws-main'),pg_temp.tcat_access('team-b'),'Project B'),
       (pg_temp.tcat_access('project-away'),pg_temp.tcat_access('ws-away'),pg_temp.tcat_access('team-away'),'Away project');
INSERT INTO public.time_directions(id,workspace_id,project_id,name)
VALUES (pg_temp.tcat_access('direction-a'),pg_temp.tcat_access('ws-main'),pg_temp.tcat_access('project-a'),'Direction A'),
       (pg_temp.tcat_access('direction-b'),pg_temp.tcat_access('ws-main'),pg_temp.tcat_access('project-b'),'Direction B'),
       (pg_temp.tcat_access('direction-away'),pg_temp.tcat_access('ws-away'),pg_temp.tcat_access('project-away'),'Away direction');
INSERT INTO public.time_weekly_goals(id,workspace_id,project_id,week_start,title)
VALUES (pg_temp.tcat_access('goal-a'),pg_temp.tcat_access('ws-main'),pg_temp.tcat_access('project-a'),'2026-12-28','Goal A'),
       (pg_temp.tcat_access('goal-b'),pg_temp.tcat_access('ws-main'),pg_temp.tcat_access('project-b'),'2026-12-28','Goal B'),
       (pg_temp.tcat_access('goal-away'),pg_temp.tcat_access('ws-away'),pg_temp.tcat_access('project-away'),'2026-12-28','Away goal');

SELECT ok(c.relrowsecurity
    AND NOT has_table_privilege('authenticated',c.oid,'INSERT,UPDATE,DELETE,TRUNCATE')
    AND NOT has_table_privilege('anon',c.oid,'SELECT,INSERT,UPDATE,DELETE,TRUNCATE'),
    c.relname || ' has scoped RLS and no direct client writes')
FROM pg_class c WHERE c.relnamespace='public'::regnamespace
  AND c.relname IN ('time_projects','time_directions','time_weekly_goals') ORDER BY c.relname;

SET LOCAL ROLE authenticated;
SELECT pg_temp.catalog_access_sign_in('outsider');
SELECT is((SELECT count(*) FROM public.time_projects),0::bigint,
  'an allowlisted Orbit user without Time membership cannot read catalog data');
SELECT is((SELECT count(*) FROM public.time_directions),0::bigint,
  'an allowlisted outsider cannot read directions');
SELECT is((SELECT count(*) FROM public.time_weekly_goals),0::bigint,
  'an allowlisted outsider cannot read weekly goals');

SELECT pg_temp.catalog_access_sign_in('team-a');
SELECT results_eq($$SELECT name FROM public.time_projects ORDER BY name$$,
  $$VALUES ('Project A')$$,'a team member sees only projects led by an accessible team');
SELECT is((SELECT count(*) FROM public.time_directions),1::bigint,'direction visibility follows project access');
SELECT is((SELECT count(*) FROM public.time_weekly_goals),1::bigint,'goal visibility follows project access');
SELECT throws_ok(format('SELECT public.time_update_project(%L,%L,1,%L::jsonb)',
  pg_temp.tcat_access('ws-main'),pg_temp.tcat_access('project-b'),'{"name":"Cross team write"}'),
  '42501',NULL,'a team member cannot edit another team project');
SELECT throws_ok($$INSERT INTO public.time_projects(workspace_id,lead_team_id,name)
  VALUES (pg_temp.tcat_access('ws-main'),pg_temp.tcat_access('team-a'),'Direct insert')$$,
  '42501',NULL,'authenticated users cannot bypass catalog RPCs with direct insert');
SELECT throws_ok(format('UPDATE public.time_directions SET name=%L WHERE id=%L',
  'Direct update',pg_temp.tcat_access('direction-a')),'42501',NULL,
  'authenticated users cannot update catalog rows directly');
SELECT throws_ok(format('DELETE FROM public.time_weekly_goals WHERE id=%L',
  pg_temp.tcat_access('goal-a')),'42501',NULL,'authenticated users cannot delete catalog rows directly');

SELECT pg_temp.catalog_access_sign_in('team-b');
SELECT results_eq($$SELECT name FROM public.time_projects ORDER BY name$$,
  $$VALUES ('Project B')$$,'a second team sees its own independent project');
SELECT is((SELECT count(*) FROM public.time_directions),1::bigint,'second team cannot see first-team directions');

SELECT pg_temp.catalog_access_sign_in('away');
SELECT results_eq($$SELECT name FROM public.time_projects ORDER BY name$$,
  $$VALUES ('Away project')$$,'a member in another workspace sees only that workspace');
SELECT is((SELECT count(*) FROM public.time_weekly_goals),1::bigint,'workspace isolation includes weekly goals');
RESET ROLE;

SELECT * FROM finish();
ROLLBACK;
