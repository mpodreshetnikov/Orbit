BEGIN;
SELECT no_plan();

CREATE FUNCTION pg_temp.tcat(label text) RETURNS uuid LANGUAGE sql IMMUTABLE AS $$
  SELECT md5('time-catalog-test-' || label)::uuid
$$;
CREATE FUNCTION pg_temp.catalog_sign_in(label text) RETURNS void LANGUAGE sql AS $$
  SELECT set_config('request.jwt.claims', jsonb_build_object(
    'sub', pg_temp.tcat('user-' || label), 'email', 'tc-' || label || '@example.test',
    'role', 'authenticated')::text, true)
$$;

INSERT INTO auth.users(id, email, aud, role)
VALUES (pg_temp.tcat('user-owner'),'tc-owner@example.test','authenticated','authenticated'),
       (pg_temp.tcat('user-admin'),'tc-admin@example.test','authenticated','authenticated'),
       (pg_temp.tcat('user-team-admin'),'tc-team-admin@example.test','authenticated','authenticated');
INSERT INTO public.allowed_users(auth_user_id,email)
SELECT id,email FROM auth.users WHERE email IN ('tc-owner@example.test','tc-admin@example.test','tc-team-admin@example.test');
INSERT INTO public.time_workspaces(id,slug,name,mode,auto_join_all_teams)
VALUES (pg_temp.tcat('ws'),'time-cat-test','Catalog test','organization',false);
INSERT INTO public.time_members(id,workspace_id,auth_user_id,email,display_name,handle,role)
VALUES (pg_temp.tcat('owner'),pg_temp.tcat('ws'),pg_temp.tcat('user-owner'),'tc-owner@example.test','Owner','tc-owner','owner'),
       (pg_temp.tcat('admin'),pg_temp.tcat('ws'),pg_temp.tcat('user-admin'),'tc-admin@example.test','Admin','tc-admin','admin');
INSERT INTO public.time_members(id,workspace_id,auth_user_id,email,display_name,handle,role)
VALUES (pg_temp.tcat('team-admin'),pg_temp.tcat('ws'),pg_temp.tcat('user-team-admin'),
  'tc-team-admin@example.test','Team admin','tc-team-admin','member');
INSERT INTO public.time_teams(id,workspace_id,key,name)
VALUES (pg_temp.tcat('team-a'),pg_temp.tcat('ws'),'TCA','Catalog A'),
       (pg_temp.tcat('team-b'),pg_temp.tcat('ws'),'TCB','Catalog B');
INSERT INTO public.time_team_key_history(workspace_id,team_id,key)
VALUES (pg_temp.tcat('ws'),pg_temp.tcat('team-a'),'TCA'),(pg_temp.tcat('ws'),pg_temp.tcat('team-b'),'TCB');
INSERT INTO public.time_team_members(workspace_id,team_id,member_id,team_role)
VALUES (pg_temp.tcat('ws'),pg_temp.tcat('team-a'),pg_temp.tcat('owner'),'team_admin'),
       (pg_temp.tcat('ws'),pg_temp.tcat('team-b'),pg_temp.tcat('owner'),'team_admin'),
       (pg_temp.tcat('ws'),pg_temp.tcat('team-a'),pg_temp.tcat('admin'),'team_admin'),
       (pg_temp.tcat('ws'),pg_temp.tcat('team-a'),pg_temp.tcat('team-admin'),'team_admin');

SELECT has_function('public','time_create_project',ARRAY['uuid','text','uuid','jsonb']);
SELECT has_function('public','time_create_direction',ARRAY['uuid','uuid','text','uuid','jsonb']);
SELECT has_function('public','time_create_weekly_goal',ARRAY['uuid','uuid','date','text']);
SELECT has_function('public','time_move_direction',ARRAY['uuid','uuid','integer','uuid','uuid','uuid']);
SELECT has_function('public','time_trash_catalog_item',ARRAY['uuid','text','uuid','integer']);
SELECT has_function('public','time_restore_catalog_item',ARRAY['uuid','text','uuid','integer']);
SELECT has_function('public','time_purge_catalog_item',ARRAY['uuid','text','uuid','integer']);

SET LOCAL ROLE authenticated;
SELECT pg_temp.catalog_sign_in('owner');
CREATE TEMP TABLE catalog_ids(project_a uuid, project_b uuid, root uuid, child uuid, leaf uuid,
  goal_a uuid, goal_b uuid, goal_other uuid, trash_dir uuid, keep_dir uuid, purge_project uuid) ON COMMIT DROP;
INSERT INTO catalog_ids(project_a,project_b)
VALUES (public.time_create_project(pg_temp.tcat('ws'),'Catalog A',pg_temp.tcat('team-a')),
       public.time_create_project(pg_temp.tcat('ws'),'Catalog B',pg_temp.tcat('team-a')));
UPDATE catalog_ids SET root=public.time_create_direction(pg_temp.tcat('ws'),project_a,'Root');
UPDATE catalog_ids SET child=public.time_create_direction(pg_temp.tcat('ws'),project_a,'Child',root);
UPDATE catalog_ids SET leaf=public.time_create_direction(pg_temp.tcat('ws'),project_a,'Leaf',child);

SELECT throws_ok(format('SELECT public.time_move_direction(%L,%L,1,%L,%L,NULL)',
  pg_temp.tcat('ws'),(SELECT root FROM catalog_ids),(SELECT project_a FROM catalog_ids),(SELECT leaf FROM catalog_ids)),
  '23514', NULL, 'a direction cannot be moved below its descendant');
SELECT is((SELECT parent_id FROM public.time_directions WHERE id=(SELECT root FROM catalog_ids)),NULL::uuid,
  'a rejected cycle leaves the tree unchanged');
SELECT throws_ok(format('SELECT public.time_create_direction(%L,%L,%L,%L)',
  pg_temp.tcat('ws'),(SELECT project_b FROM catalog_ids),'Foreign parent',(SELECT child FROM catalog_ids)),
  '22023', NULL, 'a direction cannot use a parent from another project');

-- S4-FR-23: multiple goals, including duplicate titles, are valid for one project/week.
UPDATE catalog_ids SET goal_a=public.time_create_weekly_goal(pg_temp.tcat('ws'),project_a,'2026-12-28','Ship the catalog');
UPDATE catalog_ids SET goal_b=public.time_create_weekly_goal(pg_temp.tcat('ws'),project_a,'2026-12-28','Ship the catalog');
UPDATE catalog_ids SET goal_other=public.time_create_weekly_goal(pg_temp.tcat('ws'),project_a,'2027-01-04','Ship the catalog');
SELECT is((SELECT count(*) FROM public.time_weekly_goals WHERE project_id=(SELECT project_a FROM catalog_ids)
  AND week_start='2026-12-28'),2::bigint,'a project may have multiple same-name goals in one week');
SELECT throws_ok(format('SELECT public.time_create_weekly_goal(%L,%L,%L,%L)',
  pg_temp.tcat('ws'),(SELECT project_a FROM catalog_ids),'2026-12-29','Not Monday'),
  '23514', NULL, 'weekly goal dates must start on Monday');

SELECT public.time_update_weekly_goal(pg_temp.tcat('ws'),(SELECT goal_a FROM catalog_ids),1,
  '{"title":"Release candidate","completed":true}');
SELECT ok((SELECT title='Release candidate' AND completed_at IS NOT NULL
  FROM public.time_weekly_goals WHERE id=(SELECT goal_a FROM catalog_ids)),
  'a weekly goal can be renamed and marked complete');
SELECT throws_ok(format('SELECT public.time_update_weekly_goal(%L,%L,1,%L::jsonb)',
  pg_temp.tcat('ws'),(SELECT goal_a FROM catalog_ids),'{"title":"Stale write"}'),
  'PT409', NULL, 'a stale goal revision is rejected');

SELECT public.time_reorder_project(pg_temp.tcat('ws'),(SELECT project_b FROM catalog_ids),1,(SELECT project_a FROM catalog_ids));
SELECT ok((SELECT b.sort_order < a.sort_order FROM public.time_projects a,public.time_projects b
  WHERE a.id=(SELECT project_a FROM catalog_ids) AND b.id=(SELECT project_b FROM catalog_ids)),
  'project reorder updates sibling order');
SELECT public.time_update_project(pg_temp.tcat('ws'),(SELECT project_b FROM catalog_ids),2,
  '{"name":"Renamed project","closed":true}');
SELECT ok((SELECT name='Renamed project' AND closed_at IS NOT NULL
  FROM public.time_projects WHERE id=(SELECT project_b FROM catalog_ids)),
  'project rename and close are persisted');
SELECT public.time_update_project(pg_temp.tcat('ws'),(SELECT project_b FROM catalog_ids),3,'{"closed":false}');
SELECT ok((SELECT closed_at IS NULL FROM public.time_projects WHERE id=(SELECT project_b FROM catalog_ids)),
  'project can be reopened');
SELECT public.time_move_direction(pg_temp.tcat('ws'),(SELECT root FROM catalog_ids),1,
  (SELECT project_b FROM catalog_ids),NULL,NULL);
SELECT ok((SELECT project_id=(SELECT project_b FROM catalog_ids) AND parent_id IS NULL
  FROM public.time_directions WHERE id=(SELECT root FROM catalog_ids)),
  'moving a direction between projects updates its project');
SELECT is((SELECT count(*) FROM public.time_directions WHERE project_id=(SELECT project_b FROM catalog_ids)),3::bigint,
  'moving a direction carries its nested subtree');

UPDATE catalog_ids SET trash_dir=public.time_create_direction(pg_temp.tcat('ws'),project_a,'Trash separately');
UPDATE catalog_ids SET keep_dir=public.time_create_direction(pg_temp.tcat('ws'),project_a,'Trash with project');
UPDATE catalog_ids SET purge_project=public.time_create_project(pg_temp.tcat('ws'),'Purge me',pg_temp.tcat('team-a'));
SELECT public.time_trash_catalog_item(pg_temp.tcat('ws'),'direction',(SELECT trash_dir FROM catalog_ids),1);
SELECT public.time_trash_catalog_item(pg_temp.tcat('ws'),'goal',(SELECT goal_other FROM catalog_ids),1);
SELECT public.time_trash_catalog_item(pg_temp.tcat('ws'),'project',(SELECT project_a FROM catalog_ids),1);
SELECT ok((SELECT deleted_at IS NOT NULL FROM public.time_directions WHERE id=(SELECT keep_dir FROM catalog_ids)),
  'trashing a project cascades to its active directions');
SELECT ok((SELECT deleted_at IS NOT NULL FROM public.time_weekly_goals WHERE id=(SELECT goal_a FROM catalog_ids)),
  'trashing a project cascades to active weekly goals');
SELECT is((SELECT d.deleted_at FROM public.time_directions d WHERE d.id=(SELECT keep_dir FROM catalog_ids)),
  (SELECT p.deleted_at FROM public.time_projects p WHERE p.id=(SELECT project_a FROM catalog_ids)),
  'cascaded directions share the project trash timestamp');
SELECT public.time_restore_catalog_item(pg_temp.tcat('ws'),'project',(SELECT project_a FROM catalog_ids),2);
SELECT ok((SELECT deleted_at IS NULL FROM public.time_projects WHERE id=(SELECT project_a FROM catalog_ids)),
  'project restore clears its trash marker');
SELECT ok((SELECT deleted_at IS NULL FROM public.time_directions WHERE id=(SELECT keep_dir FROM catalog_ids)),
  'restore brings back directions trashed with the project');
SELECT ok((SELECT deleted_at IS NOT NULL FROM public.time_directions WHERE id=(SELECT trash_dir FROM catalog_ids)),
  'restore preserves a direction trashed independently beforehand');
SELECT ok((SELECT deleted_at IS NULL AND completed_at IS NOT NULL FROM public.time_weekly_goals
  WHERE id=(SELECT goal_a FROM catalog_ids)),
  'restore brings back the goal without losing its completion');
SELECT ok((SELECT deleted_at IS NOT NULL FROM public.time_weekly_goals WHERE id=(SELECT goal_other FROM catalog_ids)),
  'restore preserves a goal trashed independently beforehand');

SELECT throws_ok(format('SELECT public.time_purge_catalog_item(%L,%L,%L,1)',
  pg_temp.tcat('ws'),'project',(SELECT purge_project FROM catalog_ids)),
  '23514', NULL, 'purge requires an item in trash');
SELECT pg_temp.catalog_sign_in('team-admin');
SELECT public.time_trash_catalog_item(pg_temp.tcat('ws'),'project',(SELECT purge_project FROM catalog_ids),1);
SELECT throws_ok(format('SELECT public.time_purge_catalog_item(%L,%L,%L,2)',
  pg_temp.tcat('ws'),'project',(SELECT purge_project FROM catalog_ids)),
  '42501', NULL, 'team admin without workspace admin role cannot purge');
SELECT pg_temp.catalog_sign_in('admin');
SELECT public.time_purge_catalog_item(pg_temp.tcat('ws'),'project',(SELECT purge_project FROM catalog_ids),2);
SELECT is((SELECT count(*) FROM public.time_projects WHERE id=(SELECT purge_project FROM catalog_ids)),
  0::bigint,'workspace admin can permanently purge a trashed project');
RESET ROLE;

SELECT * FROM finish();
ROLLBACK;
