BEGIN;
SELECT no_plan();

CREATE FUNCTION pg_temp.tf(key text) RETURNS uuid LANGUAGE sql IMMUTABLE AS $$
  SELECT md5('time-task-family-' || key)::uuid
$$;

CREATE FUNCTION pg_temp.tf_sign_in(label text) RETURNS void LANGUAGE sql AS $$
  SELECT set_config('request.jwt.claims',jsonb_build_object('sub',pg_temp.tf('user-' || label),
    'email','ttf-' || label || '@example.test','role','authenticated')::text,true)
$$;

INSERT INTO auth.users(id,email,aud,role)
VALUES (pg_temp.tf('user-owner'),'ttf-owner@example.test','authenticated','authenticated'),
       (pg_temp.tf('user-member'),'ttf-member@example.test','authenticated','authenticated');
INSERT INTO public.allowed_users(auth_user_id,email)
SELECT id,email FROM auth.users WHERE id IN (pg_temp.tf('user-owner'),pg_temp.tf('user-member'));
INSERT INTO public.time_workspaces(id,slug,name,mode,auto_join_all_teams)
VALUES (pg_temp.tf('ws'),'time-task-family','Task families','organization',false);
INSERT INTO public.time_members(id,workspace_id,auth_user_id,email,display_name,handle,role)
VALUES (pg_temp.tf('owner'),pg_temp.tf('ws'),pg_temp.tf('user-owner'),'ttf-owner@example.test','Owner','ttf-owner','owner'),
       (pg_temp.tf('member'),pg_temp.tf('ws'),pg_temp.tf('user-member'),'ttf-member@example.test','Member','ttf-member','member');
INSERT INTO public.time_teams(id,workspace_id,key,name) VALUES (pg_temp.tf('team'),pg_temp.tf('ws'),'TFM','Family team');
INSERT INTO public.time_team_members(workspace_id,team_id,member_id,team_role)
VALUES (pg_temp.tf('ws'),pg_temp.tf('team'),pg_temp.tf('owner'),'team_admin'),
       (pg_temp.tf('ws'),pg_temp.tf('team'),pg_temp.tf('member'),'member');
INSERT INTO public.time_tasks(id,workspace_id,team_id,parent_task_id,title)
VALUES (pg_temp.tf('root'),pg_temp.tf('ws'),pg_temp.tf('team'),NULL,'Parent'),
       (pg_temp.tf('child-one'),pg_temp.tf('ws'),pg_temp.tf('team'),pg_temp.tf('root'),'First child'),
       (pg_temp.tf('child-two'),pg_temp.tf('ws'),pg_temp.tf('team'),pg_temp.tf('root'),'Second child'),
       (pg_temp.tf('automatic'),pg_temp.tf('ws'),pg_temp.tf('team'),NULL,'Automatic parent'),
       (pg_temp.tf('automatic-child'),pg_temp.tf('ws'),pg_temp.tf('team'),pg_temp.tf('automatic'),'Automatic child');

SET LOCAL ROLE authenticated;
SELECT pg_temp.tf_sign_in('owner');
CREATE TEMP TABLE family_ids(completion uuid) ON COMMIT DROP;
INSERT INTO family_ids DEFAULT VALUES;

SELECT throws_ok(format('SELECT public.time_complete_task(%L,%L,1)',pg_temp.tf('ws'),pg_temp.tf('root')),
  'PT422',NULL,'the ask policy requires a choice while there are open descendants');
SELECT throws_ok(format('SELECT public.time_update_task(%L,%L,1,%L::jsonb)',pg_temp.tf('ws'),pg_temp.tf('root'),
  jsonb_build_object('state_id',(SELECT id FROM public.time_workflow_states WHERE team_id=pg_temp.tf('team')
    AND type='completed' AND is_type_default))::text),'PT422',NULL,'direct state edits cannot bypass that choice');
UPDATE family_ids SET completion=public.time_complete_task(pg_temp.tf('ws'),pg_temp.tf('root'),1,'parent');
SELECT is((SELECT count(*) FROM public.time_tasks WHERE completed_at IS NOT NULL AND team_id=pg_temp.tf('team')),1::bigint,
  'parent-only completion leaves the children open');
SELECT public.time_undo_task_completion(pg_temp.tf('ws'),(SELECT completion FROM family_ids));
SELECT is((SELECT count(*) FROM public.time_tasks WHERE completed_at IS NOT NULL AND team_id=pg_temp.tf('team')),0::bigint,
  'undo of parent-only completion reopens the parent');

UPDATE family_ids SET completion=public.time_complete_task(pg_temp.tf('ws'),pg_temp.tf('root'),3,'all');
SELECT is((SELECT count(*) FROM public.time_tasks WHERE completed_at IS NOT NULL AND team_id=pg_temp.tf('team')),3::bigint,
  'complete all updates the parent and both children');
SELECT is((SELECT count(*) FROM public.time_activity WHERE group_id=(SELECT completion FROM family_ids)
  AND event_type='task.state_type_changed'),3::bigint,'all completion state events share one group');
SELECT pg_temp.tf_sign_in('member');
SELECT throws_ok(format('SELECT public.time_undo_task_completion(%L,%L)',pg_temp.tf('ws'),(SELECT completion FROM family_ids)),
  '42501',NULL,'another team member cannot undo the original actor’s completion');
SELECT pg_temp.tf_sign_in('owner');
SELECT public.time_undo_task_completion(pg_temp.tf('ws'),(SELECT completion FROM family_ids));
SELECT is((SELECT count(*) FROM public.time_tasks WHERE completed_at IS NOT NULL AND team_id=pg_temp.tf('team')),0::bigint,
  'one undo restores the state and completion dates of all three tasks');
SELECT is((SELECT count(*) FROM public.time_activity WHERE is_undo AND undo_of_id IN (
  SELECT id FROM public.time_activity WHERE group_id=(SELECT completion FROM family_ids))),3::bigint,
  'the grouped undo events refer to their respective original events');
SELECT throws_ok(format('SELECT public.time_undo_task_completion(%L,%L)',pg_temp.tf('ws'),(SELECT completion FROM family_ids)),
  'PT409',NULL,'a completion cannot be undone twice');

UPDATE family_ids SET completion=public.time_complete_task(pg_temp.tf('ws'),pg_temp.tf('root'),5,'all');
SELECT public.time_update_task(pg_temp.tf('ws'),pg_temp.tf('child-one'),4,'{"title":"Edited after completion"}');
SELECT throws_ok(format('SELECT public.time_undo_task_completion(%L,%L)',pg_temp.tf('ws'),(SELECT completion FROM family_ids)),
  'PT409',NULL,'a subsequent child edit makes the entire grouped undo stale');
SELECT is((SELECT count(*) FROM public.time_tasks WHERE completed_at IS NOT NULL AND team_id=pg_temp.tf('team')),3::bigint,
  'a stale grouped undo changes none of the task states');

SELECT public.time_update_team(pg_temp.tf('ws'),pg_temp.tf('team'),'{"auto_complete_parent":true,"subtask_max_depth":2}');
UPDATE family_ids SET completion=public.time_complete_task(pg_temp.tf('ws'),pg_temp.tf('automatic-child'),1);
SELECT is((SELECT count(*) FROM public.time_tasks WHERE id IN (pg_temp.tf('automatic'),pg_temp.tf('automatic-child'))
  AND completed_at IS NOT NULL),2::bigint,'auto-completion closes a parent when the last active child completes');
SELECT public.time_undo_task_completion(pg_temp.tf('ws'),(SELECT completion FROM family_ids));
SELECT is((SELECT count(*) FROM public.time_tasks WHERE id IN (pg_temp.tf('automatic'),pg_temp.tf('automatic-child'))
  AND completed_at IS NULL),2::bigint,'undo includes the automatically completed ancestor');
SELECT public.time_create_task(pg_temp.tf('ws'),pg_temp.tf('team'),'Grandchild',pg_temp.tf('request-grandchild'),
  jsonb_build_object('parent_task_id',pg_temp.tf('automatic-child')));
SELECT throws_ok(format('SELECT public.time_update_team(%L,%L,%L::jsonb)',pg_temp.tf('ws'),pg_temp.tf('team'),'{"subtask_max_depth":1}'),
  '23514',NULL,'the team limit cannot be lowered below stored nesting depth');
RESET ROLE;

SELECT * FROM finish();
ROLLBACK;
