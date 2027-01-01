BEGIN;
SELECT no_plan();

CREATE FUNCTION pg_temp.tt(label text) RETURNS uuid LANGUAGE sql IMMUTABLE AS $$
  SELECT md5('time-tasks-test-' || label)::uuid
$$;
CREATE FUNCTION pg_temp.tt_sign_in(label text) RETURNS void LANGUAGE sql AS $$
  SELECT set_config('request.jwt.claims', jsonb_build_object(
    'sub', pg_temp.tt('user-' || label), 'email', 'tt-' || label || '@example.test',
    'role', 'authenticated')::text, true)
$$;

INSERT INTO auth.users(id,email,aud,role)
VALUES (pg_temp.tt('user-owner'),'tt-owner@example.test','authenticated','authenticated'),
       (pg_temp.tt('user-member-a'),'tt-member-a@example.test','authenticated','authenticated'),
       (pg_temp.tt('user-member-b'),'tt-member-b@example.test','authenticated','authenticated'),
       (pg_temp.tt('user-outsider'),'tt-outsider@example.test','authenticated','authenticated');
INSERT INTO public.allowed_users(auth_user_id,email)
SELECT id,email FROM auth.users WHERE email LIKE 'tt-%@example.test';
INSERT INTO public.time_workspaces(id,slug,name,mode,auto_join_all_teams)
VALUES (pg_temp.tt('ws'),'time-task-test','Task test','organization',false);
INSERT INTO public.time_members(id,workspace_id,auth_user_id,email,display_name,handle,role)
VALUES (pg_temp.tt('owner'),pg_temp.tt('ws'),pg_temp.tt('user-owner'),'tt-owner@example.test','Owner','tt-owner','owner'),
       (pg_temp.tt('member-a'),pg_temp.tt('ws'),pg_temp.tt('user-member-a'),'tt-member-a@example.test','Member A','tt-a','member'),
       (pg_temp.tt('member-b'),pg_temp.tt('ws'),pg_temp.tt('user-member-b'),'tt-member-b@example.test','Member B','tt-b','member'),
       (pg_temp.tt('outsider'),pg_temp.tt('ws'),pg_temp.tt('user-outsider'),'tt-outsider@example.test','Outsider','tt-outsider','member');
INSERT INTO public.time_teams(id,workspace_id,key,name,is_private)
VALUES (pg_temp.tt('team-a'),pg_temp.tt('ws'),'TTA','Task A',false),
       (pg_temp.tt('team-b'),pg_temp.tt('ws'),'TTB','Task B',true);
INSERT INTO public.time_team_key_history(workspace_id,team_id,key)
VALUES (pg_temp.tt('ws'),pg_temp.tt('team-a'),'TTA'),(pg_temp.tt('ws'),pg_temp.tt('team-b'),'TTB');
INSERT INTO public.time_team_members(workspace_id,team_id,member_id,team_role)
VALUES (pg_temp.tt('ws'),pg_temp.tt('team-a'),pg_temp.tt('owner'),'team_admin'),
       (pg_temp.tt('ws'),pg_temp.tt('team-b'),pg_temp.tt('owner'),'team_admin'),
       (pg_temp.tt('ws'),pg_temp.tt('team-a'),pg_temp.tt('member-a'),'member'),
       (pg_temp.tt('ws'),pg_temp.tt('team-b'),pg_temp.tt('member-b'),'member');

SELECT has_function('public','time_create_task',ARRAY['uuid','uuid','text','uuid','jsonb']);
SELECT has_function('public','time_update_task',ARRAY['uuid','uuid','integer','jsonb']);
SELECT has_function('public','time_find_task',ARRAY['uuid','text']);
SELECT has_function('public','time_trash_task',ARRAY['uuid','uuid','integer','boolean']);
SELECT has_function('public','time_restore_task',ARRAY['uuid','uuid','integer']);
SELECT has_function('public','time_purge_task',ARRAY['uuid','uuid','integer']);
SELECT ok(NOT has_table_privilege('authenticated','public.time_tasks','INSERT'),
  'authenticated users cannot insert tasks directly');
SELECT ok(NOT has_table_privilege('authenticated','public.time_tasks','UPDATE'),
  'authenticated users cannot update tasks directly');
SELECT ok(NOT has_table_privilege('authenticated','public.time_tasks','DELETE'),
  'authenticated users cannot delete tasks directly');

SET LOCAL ROLE authenticated;
SELECT pg_temp.tt_sign_in('owner');
CREATE TEMP TABLE task_ids(root uuid,child uuid,other uuid,next_task uuid,project uuid,direction uuid) ON COMMIT DROP;
INSERT INTO task_ids DEFAULT VALUES;
UPDATE task_ids SET project=public.time_create_project(pg_temp.tt('ws'),'Task project',pg_temp.tt('team-a'));
UPDATE task_ids SET direction=public.time_create_direction(pg_temp.tt('ws'),project,'Task direction');

-- Idempotency, numbering, and default workflow state.
UPDATE task_ids SET root=public.time_create_task(pg_temp.tt('ws'),pg_temp.tt('team-a'),'  Draft task  ',
  pg_temp.tt('request-root'),jsonb_build_object('project_id',project,'direction_id',direction,'priority',3));
SELECT is(public.time_create_task(pg_temp.tt('ws'),pg_temp.tt('team-a'),'Draft task',pg_temp.tt('request-root'),
  jsonb_build_object('project_id',(SELECT project FROM task_ids),'direction_id',(SELECT direction FROM task_ids),'priority',3)),
  (SELECT root FROM task_ids),'a repeated matching create request returns its original task');
SELECT throws_ok(format('SELECT public.time_create_task(%L,%L,%L,%L,%L::jsonb)',
  pg_temp.tt('ws'),pg_temp.tt('team-a'),'Different request payload',pg_temp.tt('request-root'),'{}'),
  '22023',NULL,'a reused request id with different content is rejected');
SELECT results_eq(format('SELECT t.number,i.identifier,s.type FROM public.time_tasks t
  JOIN public.time_task_identifiers i ON i.task_id=t.id AND i.is_current
  JOIN public.time_workflow_states s ON s.id=t.state_id WHERE t.id=%L',(SELECT root FROM task_ids)),
  $$VALUES (1,'TTA-1','unstarted')$$,'creation allocates a team number, identifier, and default unstarted state');
SELECT is(public.time_find_task(pg_temp.tt('ws'),'tta-1'),(SELECT root FROM task_ids),
  'task identifiers resolve without case sensitivity');
SELECT is(public.time_find_task(pg_temp.tt('ws'),(SELECT root::text FROM task_ids)),(SELECT root FROM task_ids),
  'task UUIDs resolve to the visible task');

UPDATE task_ids SET child=public.time_create_task(pg_temp.tt('ws'),pg_temp.tt('team-a'),'Child task',
  pg_temp.tt('request-child'),jsonb_build_object('parent_task_id',root));
SELECT ok((SELECT c.team_id=p.team_id AND c.project_id=p.project_id AND c.direction_id=p.direction_id
  AND c.priority=p.priority AND c.assignee_member_id IS NULL
  FROM public.time_tasks c JOIN public.time_tasks p ON p.id=c.parent_task_id WHERE c.id=(SELECT child FROM task_ids)),
  'a child inherits team, project, direction, and priority, but not assignment');
SELECT throws_ok(format('SELECT public.time_update_task(%L,%L,1,%L::jsonb)',
  pg_temp.tt('ws'),(SELECT root FROM task_ids),jsonb_build_object('parent_task_id',(SELECT child FROM task_ids))::text),
  '23514',NULL,'a task cannot be moved under its own descendant');
SELECT throws_ok(format('SELECT public.time_update_task(%L,%L,1,%L::jsonb)',
  pg_temp.tt('ws'),(SELECT child FROM task_ids),jsonb_build_object('team_id',pg_temp.tt('team-b'))::text),
  '23514',NULL,'moving a child alone cannot violate its parent team');

-- Workflow stamps and field patching.
UPDATE task_ids SET other=public.time_create_task(pg_temp.tt('ws'),pg_temp.tt('team-a'),'Workflow task',
  pg_temp.tt('request-other'),'{}');
SELECT public.time_update_task(pg_temp.tt('ws'),(SELECT other FROM task_ids),1,
  '{"title":"Ready task","description":"Details","priority":4,"estimate":5,"due_date":"2027-01-15"}');
SELECT ok((SELECT title='Ready task' AND description='Details' AND priority=4 AND estimate=5
  AND due_date='2027-01-15' AND revision=2 FROM public.time_tasks WHERE id=(SELECT other FROM task_ids)),
  'task fields update together with one revision increment');
SELECT throws_ok(format('SELECT public.time_update_task(%L,%L,1,%L::jsonb)',
  pg_temp.tt('ws'),(SELECT other FROM task_ids),'{"title":"stale"}'),
  'PT409',NULL,'stale task revisions are rejected');
SELECT public.time_update_task(pg_temp.tt('ws'),(SELECT other FROM task_ids),2,
  jsonb_build_object('state_id',(SELECT id FROM public.time_workflow_states WHERE team_id=pg_temp.tt('team-a')
    AND type='started' AND is_type_default)));
SELECT ok((SELECT started_at IS NOT NULL AND completed_at IS NULL AND canceled_at IS NULL
  FROM public.time_tasks WHERE id=(SELECT other FROM task_ids)),'entering a started state sets its timestamp');
SELECT public.time_update_task(pg_temp.tt('ws'),(SELECT other FROM task_ids),3,
  jsonb_build_object('state_id',(SELECT id FROM public.time_workflow_states WHERE team_id=pg_temp.tt('team-a')
    AND type='completed' AND is_type_default)));
SELECT ok((SELECT completed_at IS NOT NULL AND canceled_at IS NULL AND started_at IS NOT NULL
  FROM public.time_tasks WHERE id=(SELECT other FROM task_ids)),'completion stamps completion and retains first start');
SELECT public.time_update_task(pg_temp.tt('ws'),(SELECT other FROM task_ids),4,
  jsonb_build_object('state_id',(SELECT id FROM public.time_workflow_states WHERE team_id=pg_temp.tt('team-a')
    AND type='unstarted' AND is_type_default)));
SELECT ok((SELECT completed_at IS NULL AND canceled_at IS NULL AND started_at IS NOT NULL
  FROM public.time_tasks WHERE id=(SELECT other FROM task_ids)),'leaving a terminal state clears terminal stamps only');
SELECT public.time_update_task(pg_temp.tt('ws'),(SELECT other FROM task_ids),5,
  jsonb_build_object('state_id',(SELECT id FROM public.time_workflow_states WHERE team_id=pg_temp.tt('team-a')
    AND type='canceled' AND is_type_default)));
SELECT ok((SELECT canceled_at IS NOT NULL AND completed_at IS NULL AND started_at IS NOT NULL
  FROM public.time_tasks WHERE id=(SELECT other FROM task_ids)),
  'cancellation sets its stamp and keeps completion exclusive');
SELECT public.time_update_task(pg_temp.tt('ws'),(SELECT other FROM task_ids),6,
  jsonb_build_object('state_id',(SELECT id FROM public.time_workflow_states WHERE team_id=pg_temp.tt('team-a')
    AND type='unstarted' AND is_type_default)));
SELECT ok((SELECT canceled_at IS NULL AND completed_at IS NULL AND started_at IS NOT NULL
  FROM public.time_tasks WHERE id=(SELECT other FROM task_ids)),
  'reopening a canceled task clears terminal stamps without resetting first start');

-- A team move preserves lookup through the retired identifier and remaps its family.
SELECT public.time_update_task(pg_temp.tt('ws'),(SELECT root FROM task_ids),1,
  jsonb_build_object('team_id',pg_temp.tt('team-b')));
SELECT ok((SELECT p.team_id=pg_temp.tt('team-b') AND c.team_id=p.team_id
  FROM public.time_tasks p JOIN public.time_tasks c ON c.parent_task_id=p.id
  WHERE p.id=(SELECT root FROM task_ids)),'moving a parent carries all descendants to its new team');
SELECT is(public.time_find_task(pg_temp.tt('ws'),'TTA-1'),(SELECT root FROM task_ids),
  'a retired team identifier remains a resolving alias');
SELECT is(public.time_find_task(pg_temp.tt('ws'),'TTB-1'),(SELECT root FROM task_ids),
  'team move assigns the next target-team identifier');
SELECT is((SELECT count(*) FROM public.time_task_identifiers WHERE task_id=(SELECT root FROM task_ids)),2::bigint,
  'team movement records both historical and current identifiers');
SELECT is((SELECT number FROM public.time_tasks WHERE id=(SELECT root FROM task_ids)),1,
  'task numbering is team scoped');
SELECT public.time_trash_task(pg_temp.tt('ws'),(SELECT root FROM task_ids),2,false);
SELECT ok((SELECT deleted_at IS NOT NULL FROM public.time_tasks WHERE id=(SELECT root FROM task_ids))
  AND (SELECT deleted_at IS NOT NULL FROM public.time_tasks WHERE id=(SELECT child FROM task_ids)),
  'trashing a parent moves its active family to the trash');
SELECT public.time_restore_task(pg_temp.tt('ws'),(SELECT root FROM task_ids),3);
SELECT ok((SELECT deleted_at IS NULL FROM public.time_tasks WHERE id=(SELECT root FROM task_ids))
  AND (SELECT deleted_at IS NULL FROM public.time_tasks WHERE id=(SELECT child FROM task_ids)),
  'restoring a parent restores the family trashed with it');
SELECT public.time_trash_task(pg_temp.tt('ws'),(SELECT other FROM task_ids),7,false);
SELECT ok((SELECT deleted_at IS NOT NULL FROM public.time_tasks WHERE id=(SELECT other FROM task_ids)),
  'a task can be moved to trash independently');
SELECT public.time_purge_task(pg_temp.tt('ws'),(SELECT other FROM task_ids),8);
SELECT throws_ok(format('SELECT public.time_create_task(%L,%L,%L,%L,%L::jsonb)',
  pg_temp.tt('ws'),pg_temp.tt('team-a'),'Retry purged task',pg_temp.tt('request-other'),'{}'),
  '23514',NULL,'a purged idempotency request cannot recreate its task');
UPDATE task_ids SET next_task=public.time_create_task(pg_temp.tt('ws'),pg_temp.tt('team-a'),'After purge',
  pg_temp.tt('request-next'),'{}');
SELECT is((SELECT number FROM public.time_tasks WHERE id=(SELECT next_task FROM task_ids)),4,
  'purging a task does not reuse its team number');
SELECT pg_temp.tt_sign_in('member-a');
SELECT throws_ok(format('SELECT public.time_create_task(%L,%L,%L,%L,%L::jsonb)',
  pg_temp.tt('ws'),pg_temp.tt('team-b'),'Unauthorized team',pg_temp.tt('request-foreign'),'{}'),
  '42501',NULL,'a nonmember cannot create a task in another team');
SELECT is((SELECT count(*) FROM public.time_tasks WHERE id=(SELECT next_task FROM task_ids)),1::bigint,
  'team members can read active tasks in their team');
SELECT is((SELECT count(*) FROM public.time_tasks WHERE id=(SELECT root FROM task_ids)),0::bigint,
  'team members cannot read tasks belonging to a different private team');
SELECT is(public.time_find_task(pg_temp.tt('ws'),'TTA-1'),NULL::uuid,
  'retired identifiers do not reveal tasks in an inaccessible team');
SELECT throws_ok(format('SELECT public.time_update_task(%L,%L,2,%L::jsonb)',
  pg_temp.tt('ws'),(SELECT next_task FROM task_ids),'{"title":"stale"}'),
  'PT409',NULL,'a team member cannot write with a stale revision');
SELECT throws_ok(format('SELECT public.time_update_task(%L,%L,1,%L::jsonb)',
  pg_temp.tt('ws'),(SELECT root FROM task_ids),'{"title":"denied"}'),
  '42501',NULL,'a task write requires membership in its current team');

-- Project quick creation keeps project visibility changes explicit.
SELECT pg_temp.tt_sign_in('owner');
CREATE TEMP TABLE quick_ids(project uuid, branch uuid, leaf uuid, task uuid) ON COMMIT DROP;
INSERT INTO quick_ids(project) VALUES (public.time_create_project(pg_temp.tt('ws'),'Shared project',pg_temp.tt('team-b')));
SELECT public.time_change_project_team(pg_temp.tt('ws'),project,1,pg_temp.tt('team-a'),'add') FROM quick_ids;
SELECT pg_temp.tt_sign_in('member-b');
SELECT throws_ok(format('SELECT public.time_create_task(%L,%L,%L,%L,%L::jsonb)',
  pg_temp.tt('ws'),pg_temp.tt('team-a'),'Quick task',pg_temp.tt('quick-request'),
  jsonb_build_object('project_id',project,'require_linked_project_team',true)),
  'PT409','project_team_unavailable','quick creation requires membership in the selected linked team') FROM quick_ids;
SELECT pg_temp.tt_sign_in('owner');
SELECT public.time_change_project_team(pg_temp.tt('ws'),project,2,pg_temp.tt('team-a'),'remove') FROM quick_ids;
SELECT throws_ok(format('SELECT public.time_create_task(%L,%L,%L,%L,%L::jsonb)',
  pg_temp.tt('ws'),pg_temp.tt('team-a'),'Quick task',pg_temp.tt('quick-request'),
  jsonb_build_object('project_id',project,'require_linked_project_team',true)),
  'PT409','project_team_unavailable','quick creation rejects a team unlinked after opening the form') FROM quick_ids;
SELECT is((SELECT count(*) FROM public.time_tasks WHERE project_id = quick_ids.project),0::bigint,
  'a rejected quick create leaves the project without a task') FROM quick_ids;
SELECT is((SELECT count(*) FROM public.time_project_teams WHERE project_id = quick_ids.project
  AND team_id = pg_temp.tt('team-a')),0::bigint,'a rejected quick create leaves the team unlinked') FROM quick_ids;
UPDATE quick_ids SET task = public.time_create_task(pg_temp.tt('ws'),pg_temp.tt('team-b'),'Quick task',
  pg_temp.tt('quick-request'),jsonb_build_object('project_id',project,'require_linked_project_team',true));
SELECT is((SELECT team_id FROM public.time_tasks WHERE id = quick_ids.task),pg_temp.tt('team-b'),
  'quick creation saves with an eligible team after a failed attempt') FROM quick_ids;

UPDATE quick_ids SET branch = public.time_create_direction(pg_temp.tt('ws'),project,'Closed branch');
UPDATE quick_ids SET leaf = public.time_create_direction(pg_temp.tt('ws'),project,'Descendant',branch);
SELECT public.time_update_direction(pg_temp.tt('ws'),branch,1,'{"closed":true}') FROM quick_ids;
SELECT throws_ok(format('SELECT public.time_create_task(%L,%L,%L,%L,%L::jsonb)',
  pg_temp.tt('ws'),pg_temp.tt('team-b'),'Closed branch task',pg_temp.tt('closed-request'),
  jsonb_build_object('project_id',project,'direction_id',leaf,'require_linked_project_team',true)),
  '23514','Parent direction is closed or in the trash','quick creation rejects a descendant of a closed direction') FROM quick_ids;
SELECT throws_ok(format('SELECT public.time_update_task(%L,%L,1,%L::jsonb)',pg_temp.tt('ws'),task,
  jsonb_build_object('direction_id',leaf)),
  '23514','Parent direction is closed or in the trash','task movement rejects a descendant of a closed direction') FROM quick_ids;
SELECT public.time_update_project(pg_temp.tt('ws'),project,p.revision,'{"closed":true}')
FROM quick_ids JOIN public.time_projects p ON p.id=quick_ids.project;
SELECT throws_ok(format('SELECT public.time_create_task(%L,%L,%L,%L,%L::jsonb)',
  pg_temp.tt('ws'),pg_temp.tt('team-b'),'Closed project task',pg_temp.tt('closed-request'),
  jsonb_build_object('project_id',project,'require_linked_project_team',true)),
  '23514','Project is closed or in the trash','quick creation rejects a closed project') FROM quick_ids;
RESET ROLE;

SELECT * FROM finish();
ROLLBACK;
