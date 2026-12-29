BEGIN;
SELECT no_plan();

CREATE FUNCTION pg_temp.tr(key text) RETURNS uuid LANGUAGE sql IMMUTABLE AS $$
  SELECT md5('time-trash-' || key)::uuid
$$;
CREATE FUNCTION pg_temp.tr_sign_in(label text) RETURNS void LANGUAGE sql AS $$
  SELECT set_config('request.jwt.claims',jsonb_build_object('sub',pg_temp.tr('user-' || label),
    'email','trash-' || label || '@example.test','role','authenticated')::text,true)
$$;

INSERT INTO auth.users(id,email,aud,role)
SELECT pg_temp.tr('user-' || label),'trash-' || label || '@example.test','authenticated','authenticated'
FROM unnest(ARRAY['owner','member','guest']) label;
INSERT INTO public.allowed_users(auth_user_id,email)
SELECT id,email FROM auth.users WHERE id IN (pg_temp.tr('user-owner'),pg_temp.tr('user-member'),pg_temp.tr('user-guest'));
INSERT INTO public.time_workspaces(id,slug,name,mode,auto_join_all_teams,guest_access_enabled)
VALUES (pg_temp.tr('ws'),'time-trash','Trash','organization',false,true);
INSERT INTO public.time_members(id,workspace_id,auth_user_id,email,display_name,handle,role)
SELECT pg_temp.tr(label),pg_temp.tr('ws'),pg_temp.tr('user-' || label),'trash-' || label || '@example.test',
  initcap(label),'trash-' || label,label
FROM unnest(ARRAY['owner','member','guest']) label;
INSERT INTO public.time_teams(id,workspace_id,key,name) VALUES
  (pg_temp.tr('team'),pg_temp.tr('ws'),'TRS','Public team'),
  (pg_temp.tr('secret'),pg_temp.tr('ws'),'SEC','Private team');
INSERT INTO public.time_team_members(workspace_id,team_id,member_id,team_role)
VALUES (pg_temp.tr('ws'),pg_temp.tr('team'),pg_temp.tr('owner'),'team_admin'),
       (pg_temp.tr('ws'),pg_temp.tr('team'),pg_temp.tr('member'),'member'),
       (pg_temp.tr('ws'),pg_temp.tr('team'),pg_temp.tr('guest'),'member'),
       (pg_temp.tr('ws'),pg_temp.tr('secret'),pg_temp.tr('member'),'member');
INSERT INTO public.time_projects(id,workspace_id,lead_team_id,name)
VALUES (pg_temp.tr('project'),pg_temp.tr('ws'),pg_temp.tr('team'),'Old project');
INSERT INTO public.time_projects(id,workspace_id,lead_team_id,name,deleted_at,updated_by)
VALUES (pg_temp.tr('guest-project'),pg_temp.tr('ws'),pg_temp.tr('team'),'Earlier guest project',clock_timestamp(),pg_temp.tr('guest'));
INSERT INTO public.time_project_teams(workspace_id,project_id,team_id,added_via)
VALUES (pg_temp.tr('ws'),pg_temp.tr('project'),pg_temp.tr('secret'),'manual') ON CONFLICT DO NOTHING;
INSERT INTO public.time_directions(id,workspace_id,project_id,name)
VALUES (pg_temp.tr('direction'),pg_temp.tr('ws'),pg_temp.tr('project'),'Old direction');
INSERT INTO public.time_weekly_goals(id,workspace_id,project_id,week_start,title)
VALUES (pg_temp.tr('goal'),pg_temp.tr('ws'),pg_temp.tr('project'),'2026-12-28','Old goal');
INSERT INTO public.time_tasks(id,workspace_id,team_id,project_id,direction_id,title)
VALUES (pg_temp.tr('task'),pg_temp.tr('ws'),pg_temp.tr('team'),pg_temp.tr('project'),pg_temp.tr('direction'),'Old task'),
       (pg_temp.tr('unrelated'),pg_temp.tr('ws'),pg_temp.tr('team'),pg_temp.tr('project'),pg_temp.tr('direction'),'Earlier task'),
       (pg_temp.tr('hidden'),pg_temp.tr('ws'),pg_temp.tr('secret'),pg_temp.tr('project'),pg_temp.tr('direction'),'Private task');

SET LOCAL ROLE authenticated;
SELECT pg_temp.tr_sign_in('owner');
SELECT is(public.time_preview_catalog_trash(pg_temp.tr('ws'),'project',pg_temp.tr('project'),1),
  '{"directions":1,"goals":1,"tasks":2,"openTasks":2}'::jsonb,'preview omits the third task from the hidden team');
SELECT throws_ok(format('SELECT public.time_trash_catalog_with_options(%L,%L,%L,1,false)',
  pg_temp.tr('ws'),'project',pg_temp.tr('project')),'42501',NULL,'catalog cascade requires access to every affected team');
SELECT throws_ok(format('SELECT public.time_trash_catalog_with_options(%L,%L,%L,1,true)',
  pg_temp.tr('ws'),'project',pg_temp.tr('project')),'42501',NULL,'keeping tasks also requires access to every affected team');
SELECT ok((SELECT deleted_at IS NULL FROM public.time_projects WHERE id=pg_temp.tr('project')),
  'failed cross-team trash leaves the project active');
SELECT pg_temp.tr_sign_in('member');
SELECT public.time_trash_task(pg_temp.tr('ws'),pg_temp.tr('unrelated'),1);
SELECT is(public.time_preview_catalog_trash(pg_temp.tr('ws'),'project',pg_temp.tr('project'),1),
  '{"directions":1,"goals":1,"tasks":2,"openTasks":2}'::jsonb,'preview counts open, active tasks and catalog descendants');
SELECT public.time_trash_catalog_with_options(pg_temp.tr('ws'),'project',pg_temp.tr('project'),1,false);
SELECT is((SELECT count(*) FROM public.time_list_trash(pg_temp.tr('ws'))
  WHERE bundle_id=pg_temp.tr('project')),5::bigint,'catalog and task cascade form one bundle');
SELECT is((SELECT count(DISTINCT group_id) FROM public.time_list_trash(pg_temp.tr('ws'))
  WHERE bundle_id=pg_temp.tr('project')),1::bigint,'all bundle items share an activity group');
SELECT is((SELECT actor_name FROM public.time_list_trash(pg_temp.tr('ws')) WHERE id=pg_temp.tr('task')),
  'Member','list includes the deletion actor');
SELECT is((SELECT project_title FROM public.time_list_trash(pg_temp.tr('ws')) WHERE id=pg_temp.tr('task')),
  'Old project','task includes visible project context');

SELECT pg_temp.tr_sign_in('owner');
SELECT is((SELECT count(*) FROM public.time_list_trash(pg_temp.tr('ws'))
  WHERE bundle_id=pg_temp.tr('project')),4::bigint,'owner sees only descendants from joined teams');
SELECT is((SELECT count(*) FROM public.time_list_trash(pg_temp.tr('ws')) WHERE title='Private task'),0::bigint,
  'browse omits a hidden task');
SELECT throws_ok(format('SELECT public.time_purge_trash_item(%L,%L,%L,2,4)',
  pg_temp.tr('ws'),'project',pg_temp.tr('project')),'23514',NULL,
  'confirmation cannot purge hidden or earlier descendants');
SELECT throws_ok(format('SELECT public.time_restore_trash_item(%L,%L,%L,2,%L)',
  pg_temp.tr('ws'),'project',pg_temp.tr('project'),'bundle'),'42501',NULL,'bundle restore cannot update a hidden team');
SELECT throws_ok(format('SELECT public.time_purge_catalog_item(%L,%L,%L,2)',
  pg_temp.tr('ws'),'project',pg_temp.tr('project')),'23514',NULL,'legacy purge preserves earlier independent trash');
SELECT public.time_restore_trash_item(pg_temp.tr('ws'),'task',pg_temp.tr('task'),2,'single');
SELECT ok((SELECT deleted_at IS NULL AND project_id IS NULL AND direction_id IS NULL
  FROM public.time_tasks WHERE id=pg_temp.tr('task')),'single restore returns a task safely without unavailable bindings');

RESET ROLE;
UPDATE public.time_projects SET updated_by=pg_temp.tr('guest') WHERE id=pg_temp.tr('project');
SET LOCAL ROLE authenticated;
SELECT pg_temp.tr_sign_in('guest');
SELECT results_eq(format('SELECT id FROM public.time_list_trash(%L)',pg_temp.tr('ws')),
  format('VALUES (%L::uuid)',pg_temp.tr('guest-project')),'guests see only their own deletions');
SELECT is((SELECT count(*) FROM public.time_projects WHERE id=pg_temp.tr('project')),0::bigint,
  'direct catalog reads also hide other users’ deletions from guests');
SELECT pg_temp.tr_sign_in('member');
SELECT throws_ok(format('SELECT public.time_purge_trash_item(%L,%L,%L,2,1)',
  pg_temp.tr('ws'),'task',pg_temp.tr('unrelated')),'42501',NULL,'only a human owner or admin can purge');
SELECT public.time_restore_trash_item(pg_temp.tr('ws'),'project',pg_temp.tr('project'),2,'bundle');
SELECT ok((SELECT deleted_at IS NULL AND project_id=pg_temp.tr('project') FROM public.time_tasks WHERE id=pg_temp.tr('hidden')),
  'restoring the bundle reinstates remaining bindings');
SELECT ok((SELECT deleted_at IS NOT NULL FROM public.time_tasks WHERE id=pg_temp.tr('unrelated')),
  'restoring a bundle preserves the earlier task deletion');

CREATE TEMP TABLE trash_extra (name text PRIMARY KEY, id uuid) ON COMMIT DROP;
INSERT INTO trash_extra VALUES ('family',public.time_create_task(pg_temp.tr('ws'),pg_temp.tr('team'),'Parent',
  pg_temp.tr('request-family'),jsonb_build_object('project_id',pg_temp.tr('project'),'direction_id',pg_temp.tr('direction'))));
INSERT INTO trash_extra VALUES ('family-child',public.time_create_task(pg_temp.tr('ws'),pg_temp.tr('team'),'Child',
  pg_temp.tr('request-family-child'),jsonb_build_object('parent_task_id',(SELECT id FROM trash_extra WHERE name='family'))));
INSERT INTO trash_extra VALUES ('family-earlier',public.time_create_task(pg_temp.tr('ws'),pg_temp.tr('team'),'Earlier child',
  pg_temp.tr('request-family-earlier'),jsonb_build_object('parent_task_id',(SELECT id FROM trash_extra WHERE name='family'))));
SELECT public.time_trash_task(pg_temp.tr('ws'),(SELECT id FROM trash_extra WHERE name='family-earlier'),1);

SELECT public.time_trash_catalog_with_options(pg_temp.tr('ws'),'project',pg_temp.tr('project'),3,true);
SELECT ok((SELECT deleted_at IS NULL AND project_id IS NULL AND direction_id IS NULL
  FROM public.time_tasks WHERE id=pg_temp.tr('hidden')),'keep tasks clears both project and direction');
SELECT pg_temp.tr_sign_in('owner');
SELECT throws_ok(format('SELECT public.time_restore_trash_item(%L,%L,%L,4,%L)',
  pg_temp.tr('ws'),'project',pg_temp.tr('project'),'undo'),'42501',NULL,'group undo cannot reattach a hidden task');
SELECT pg_temp.tr_sign_in('member');
SELECT public.time_restore_trash_item(pg_temp.tr('ws'),'project',pg_temp.tr('project'),4,'undo');
SELECT ok((SELECT deleted_at IS NULL AND project_id=pg_temp.tr('project') AND direction_id=pg_temp.tr('direction')
  FROM public.time_tasks WHERE id=pg_temp.tr('hidden')),'undo reattaches kept tasks');
SELECT ok((SELECT t.project_id=pg_temp.tr('project') AND t.parent_task_id=p.id
  FROM public.time_tasks t JOIN trash_extra c ON c.name='family-child' AND c.id=t.id
  JOIN trash_extra p ON p.name='family'),'undo restores a family’s placement as a unit');
SELECT ok((SELECT t.deleted_at IS NOT NULL AND t.revision=2
  FROM public.time_tasks t JOIN trash_extra c ON c.name='family-earlier' AND c.id=t.id),
  'kept family preserves the prior deletion and revision');
SELECT public.time_trash_task(pg_temp.tr('ws'),(SELECT id FROM trash_extra WHERE name='family'),3,true);
SELECT is((SELECT kept_count FROM public.time_list_trash(pg_temp.tr('ws'))
  WHERE id=(SELECT id FROM trash_extra WHERE name='family')),1,'trash offers to return only the kept active child');
SELECT public.time_restore_trash_item(pg_temp.tr('ws'),'task',(SELECT id FROM trash_extra WHERE name='family'),4,'kept_children');
SELECT ok((SELECT t.parent_task_id=p.id FROM public.time_tasks t JOIN trash_extra c ON c.name='family-child' AND c.id=t.id
  JOIN trash_extra p ON p.name='family'),'restore can reattach the kept child');

SELECT public.time_trash_task(pg_temp.tr('ws'),(SELECT id FROM trash_extra WHERE name='family'),5);
SELECT pg_temp.tr_sign_in('owner');
SELECT throws_ok(format('SELECT public.time_purge_task(%L,%L,6)',pg_temp.tr('ws'),(SELECT id FROM trash_extra WHERE name='family')),
  '23514',NULL,'legacy task purge cannot consume an older child deletion');
SELECT pg_temp.tr_sign_in('member');
SELECT public.time_restore_trash_item(pg_temp.tr('ws'),'task',(SELECT id FROM trash_extra WHERE name='family'),6,'bundle');

SELECT public.time_trash_catalog_item(pg_temp.tr('ws'),'direction',pg_temp.tr('direction'),5);
SELECT public.time_restore_trash_item(pg_temp.tr('ws'),'task',pg_temp.tr('unrelated'),2,'bindings');
SELECT ok((SELECT t.deleted_at IS NULL AND project_id=pg_temp.tr('project') AND direction_id=pg_temp.tr('direction')
  FROM public.time_tasks t WHERE id=pg_temp.tr('unrelated')),'restore with the bindings restores the independently deleted direction');
SELECT public.time_trash_task(pg_temp.tr('ws'),pg_temp.tr('unrelated'),3);
SELECT pg_temp.tr_sign_in('owner');
SELECT throws_ok(format('SELECT public.time_purge_trash_item(%L,%L,%L,4,2)',
  pg_temp.tr('ws'),'task',pg_temp.tr('unrelated')),'23514',NULL,'purge requires an exact count');
SELECT public.time_purge_trash_item(pg_temp.tr('ws'),'task',pg_temp.tr('unrelated'),4,1);
SELECT is((SELECT count(*) FROM public.time_tasks WHERE id=pg_temp.tr('unrelated')),0::bigint,
  'the confirmed task is removed');
SELECT public.time_purge_trash_item(pg_temp.tr('ws'),'project',pg_temp.tr('guest-project'),1,1);
RESET ROLE;
SELECT ok((SELECT context->>'identifier' LIKE 'PRJ-%' AND context->>'title' = 'Earlier guest project'
  FROM public.time_activity WHERE entity_id=pg_temp.tr('guest-project') AND event_type='project.purged'),
  'purge keeps the project identifier and title snapshot');
SELECT ok((SELECT bool_and(redacted_at IS NOT NULL AND context='{}' AND changes='[]') FROM public.time_activity
  WHERE entity_id=pg_temp.tr('unrelated') AND event_type <> 'task.purged'),'purge redacts the task’s activity snapshots');
SELECT * FROM finish();
ROLLBACK;
