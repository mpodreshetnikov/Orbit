BEGIN;
SELECT no_plan();

CREATE FUNCTION pg_temp.gid(label text) RETURNS uuid LANGUAGE sql IMMUTABLE AS $$
  SELECT md5('time-goal-period-test-' || label)::uuid
$$;
CREATE FUNCTION pg_temp.goal_sign_in(label text) RETURNS void LANGUAGE sql AS $$
  SELECT set_config('request.jwt.claims',jsonb_build_object('sub',pg_temp.gid('user-' || label),
    'email','tgp-' || label || '@example.test','role','authenticated')::text,true)
$$;
CREATE FUNCTION pg_temp.goal_action(
  label text, action text, tasks uuid[] DEFAULT '{}', directions uuid[] DEFAULT '{}', note text DEFAULT NULL
) RETURNS TABLE(revision integer, continuation_goal_id uuid) LANGUAGE sql AS $$
  SELECT result.* FROM public.time_weekly_goals g CROSS JOIN LATERAL
    public.time_apply_goal_action(g.workspace_id,g.id,g.revision,action,tasks,directions,note) result
  WHERE g.id = pg_temp.gid(label)
$$;
CREATE FUNCTION pg_temp.goal_progress(label text)
RETURNS TABLE(goal_id uuid,status text,task_ids uuid[],completed_task_ids uuid[],work_seconds bigint,captured_at timestamptz)
LANGUAGE sql STABLE AS $$
  SELECT * FROM public.time_read_goal_periods(pg_temp.gid('ws'),p_goal_id => pg_temp.gid(label))
$$;

INSERT INTO auth.users(id,email,aud,role)
VALUES (pg_temp.gid('user-owner'),'tgp-owner@example.test','authenticated','authenticated'),
  (pg_temp.gid('user-reader'),'tgp-reader@example.test','authenticated','authenticated');
INSERT INTO public.allowed_users(auth_user_id,email)
SELECT id,email FROM auth.users WHERE id IN (pg_temp.gid('user-owner'),pg_temp.gid('user-reader'));
INSERT INTO public.time_workspaces(id,slug,name,mode,time_zone,auto_join_all_teams)
VALUES (pg_temp.gid('ws'),'time-goal-period','Goal periods','organization','Asia/Tokyo',false);
INSERT INTO public.time_members(id,workspace_id,auth_user_id,email,display_name,handle,role)
VALUES (pg_temp.gid('owner'),pg_temp.gid('ws'),pg_temp.gid('user-owner'),'tgp-owner@example.test','Owner','tgp-owner','owner'),
  (pg_temp.gid('reader'),pg_temp.gid('ws'),pg_temp.gid('user-reader'),'tgp-reader@example.test','Reader','tgp-reader','member');
INSERT INTO public.time_teams(id,workspace_id,key,name,is_private)
VALUES (pg_temp.gid('team'),pg_temp.gid('ws'),'TGP','Goals',false),
  (pg_temp.gid('private'),pg_temp.gid('ws'),'TGH','Hidden',true);
INSERT INTO public.time_team_members(workspace_id,team_id,member_id,team_role)
VALUES (pg_temp.gid('ws'),pg_temp.gid('team'),pg_temp.gid('owner'),'team_admin'),
  (pg_temp.gid('ws'),pg_temp.gid('private'),pg_temp.gid('owner'),'team_admin'),
  (pg_temp.gid('ws'),pg_temp.gid('team'),pg_temp.gid('reader'),'member');

INSERT INTO public.time_projects(id,workspace_id,lead_team_id,name)
SELECT pg_temp.gid(label),pg_temp.gid('ws'),pg_temp.gid('team'),label FROM unnest(ARRAY['project','other']) label;
INSERT INTO public.time_project_teams(workspace_id,project_id,team_id)
VALUES (pg_temp.gid('ws'),pg_temp.gid('project'),pg_temp.gid('private'));
INSERT INTO public.time_directions(id,workspace_id,project_id,parent_id,name)
VALUES (pg_temp.gid('root'),pg_temp.gid('ws'),pg_temp.gid('project'),NULL,'Tests'),
  (pg_temp.gid('nested'),pg_temp.gid('ws'),pg_temp.gid('project'),pg_temp.gid('root'),'Nested'),
  (pg_temp.gid('outside'),pg_temp.gid('ws'),pg_temp.gid('other'),NULL,'Outside');
INSERT INTO public.time_tasks(id,workspace_id,team_id,project_id,direction_id,title,state_id)
SELECT pg_temp.gid(label),pg_temp.gid('ws'),pg_temp.gid(team),pg_temp.gid(project),pg_temp.gid(direction),label,
  public.time_task_default_state(pg_temp.gid('ws'),pg_temp.gid(team),state)
FROM (VALUES ('open','team','project','root','unstarted'),('nested-task','team','project','nested','unstarted'),
  ('already-done','team','project','nested','completed'),('secret','private','project','nested','unstarted'),
  ('candidate-only','team','project',NULL,'unstarted'),('foreign','team','other','outside','unstarted'),
  ('canceled','team','project','nested','canceled')) t(label,team,project,direction,state);
INSERT INTO public.time_tasks(id,workspace_id,team_id,project_id,direction_id,title,parent_task_id)
VALUES (pg_temp.gid('subtask'),pg_temp.gid('ws'),pg_temp.gid('team'),pg_temp.gid('project'),
  pg_temp.gid('root'),'Subtask',pg_temp.gid('open'));

INSERT INTO public.time_weekly_goals(id,workspace_id,project_id,week_start,title,success_criterion)
SELECT pg_temp.gid(label),pg_temp.gid('ws'),pg_temp.gid('project'),week_start::date,title,criterion
FROM (VALUES ('source','2000-01-03','Ship','Published'),('candidate','2000-01-10','Ship','Published'),
  ('other-criterion','2000-01-10','Ship',NULL),('ambiguous','2000-01-03','Ambiguous',NULL),
  ('duplicate-a','2000-01-10','Ambiguous',NULL),('duplicate-b','2000-01-10','Ambiguous',NULL),
  ('current','2099-01-05','Current',NULL),('parent-only','2000-01-03','Parent only',NULL),
  ('dst','2026-03-02','Boundary',NULL)) g(label,week_start,title,criterion);
-- Sunday in UTC, Monday in the workspace.
UPDATE public.time_weekly_goals SET completed_at = '2026-03-08 15:00:00+00'
WHERE id = pg_temp.gid('dst');

SET LOCAL ROLE authenticated;
SELECT pg_temp.goal_sign_in('owner');
SELECT is((SELECT status FROM pg_temp.goal_progress('source')),'missed','an unmarked elapsed period is missed');
SELECT is((SELECT status FROM pg_temp.goal_progress('dst')),'achieved_late','the workspace week end is exclusive');
SELECT is((SELECT status FROM pg_temp.goal_progress('current')),'in_progress','an unmarked future period is open');

SELECT * FROM pg_temp.goal_action('parent-only','include',ARRAY[pg_temp.gid('open')]);
SELECT is((SELECT task_ids FROM pg_temp.goal_progress('parent-only')),ARRAY[pg_temp.gid('open')],
  'binding a parent directly does not bind its subtask');
SELECT * FROM pg_temp.goal_action('source','include',ARRAY[pg_temp.gid('open'),pg_temp.gid('already-done')],
  ARRAY[pg_temp.gid('root')]);
SELECT is((SELECT cardinality(task_ids) FROM pg_temp.goal_progress('source')),4,
  'nested, private and inherited direction tasks count once, excluding closed-at-bind and canceled tasks');
SELECT is((SELECT count(*) FROM public.time_goal_tasks WHERE goal_id = pg_temp.gid('source')),1::bigint,
  'direct assignment skips a task already completed at binding');
SELECT * FROM pg_temp.goal_action('source','exclude',ARRAY[pg_temp.gid('nested-task')]);
SELECT is((SELECT mode FROM public.time_goal_tasks WHERE goal_id = pg_temp.gid('source')
  AND task_id = pg_temp.gid('nested-task')),'exclude','unbinding records a visible exclusion');
SELECT is((SELECT cardinality(task_ids) FROM pg_temp.goal_progress('source')),3,'exclusion removes only the chosen task');
SELECT * FROM pg_temp.goal_action('source','clear',ARRAY[pg_temp.gid('nested-task')]);

SELECT * FROM pg_temp.goal_action('source','exclude','{}',ARRAY[pg_temp.gid('nested')]);
SELECT is((SELECT cardinality(task_ids) FROM pg_temp.goal_progress('source')),2,'direction exclusion covers its subtree');
SELECT * FROM pg_temp.goal_action('source','include',ARRAY[pg_temp.gid('nested-task'),pg_temp.gid('secret')]);
SELECT is((SELECT cardinality(task_ids) FROM pg_temp.goal_progress('source')),4,'direct inclusion overrides direction exclusions');
SELECT * FROM pg_temp.goal_action('source','clear','{}',ARRAY[pg_temp.gid('nested')]);
SELECT throws_ok(format('SELECT * FROM pg_temp.goal_action(%L,%L,%L::uuid[],%L::uuid[])',
  'source','include',ARRAY[pg_temp.gid('candidate-only')],ARRAY[pg_temp.gid('outside')]),
  '42501',NULL,'cross-project direction makes the entire bulk selection fail');
SELECT is((SELECT count(*) FROM public.time_goal_tasks WHERE goal_id = pg_temp.gid('source')),3::bigint,
  'a mixed invalid write leaves existing bindings intact');

SELECT public.time_update_task(pg_temp.gid('ws'),pg_temp.gid('nested-task'),1,
  jsonb_build_object('project_id',pg_temp.gid('other'),'direction_id',NULL));
SELECT ok((SELECT NOT (pg_temp.gid('nested-task') = ANY(task_ids)) FROM pg_temp.goal_progress('source')),
  'moving a task out of project deactivates its binding');
SELECT public.time_update_task(pg_temp.gid('ws'),pg_temp.gid('nested-task'),2,
  jsonb_build_object('project_id',pg_temp.gid('project'),'direction_id',pg_temp.gid('nested')));
SELECT ok((SELECT pg_temp.gid('nested-task') = ANY(task_ids) FROM pg_temp.goal_progress('source')),
  'returning a task to the project reactivates its binding');
SELECT public.time_create_task(pg_temp.gid('ws'),pg_temp.gid('team'),'Future task',pg_temp.gid('new-task-request'),
  jsonb_build_object('project_id',pg_temp.gid('project'),'direction_id',pg_temp.gid('nested')));
SELECT is((SELECT cardinality(task_ids) FROM pg_temp.goal_progress('source')),5,'new tasks join a bound subtree');
SELECT public.time_update_task(pg_temp.gid('ws'),pg_temp.gid('nested-task'),3,jsonb_build_object('state_id',(
  SELECT id FROM public.time_workflow_states WHERE team_id = pg_temp.gid('team') AND type = 'completed' AND is_type_default
)));
SELECT is((SELECT completed_task_ids FROM pg_temp.goal_progress('source')),ARRAY[pg_temp.gid('nested-task')],
  'completion after a bind contributes to live progress');

SELECT * FROM pg_temp.goal_action('candidate','include',ARRAY[pg_temp.gid('candidate-only')]);
SELECT pg_temp.goal_sign_in('reader');
SELECT is((SELECT cardinality(task_ids) FROM pg_temp.goal_progress('source')),4,'live progress keeps hidden team tasks private');
SELECT is((SELECT count(*) FROM public.time_goal_tasks WHERE goal_id = pg_temp.gid('source')
  AND task_id = pg_temp.gid('secret')),0::bigint,'direct binding reads share task ACL');
SELECT throws_ok(format('SELECT period_review FROM public.time_weekly_goals WHERE id=%L',pg_temp.gid('source')),
  '42501',NULL,'raw reviews are not selectable');
SELECT throws_ok(format('SELECT * FROM pg_temp.goal_action(%L,%L,%L::uuid[])','source','exclude',ARRAY[pg_temp.gid('secret')]),
  '42501',NULL,'private tasks cannot be unbound by a project member without task access');

CREATE TEMP TABLE goal_preview ON COMMIT DROP AS
SELECT * FROM public.time_preview_goal_carry(pg_temp.gid('ws'),pg_temp.gid('source'));
SELECT is((SELECT kind FROM goal_preview),'link','one exact eligible goal is offered as the continuation');
SELECT is((SELECT continuation_goal_id FROM goal_preview),pg_temp.gid('candidate'),'the readiness criterion participates in matching');

SELECT pg_temp.goal_sign_in('owner');
SELECT * FROM pg_temp.goal_action('candidate','exclude',ARRAY[pg_temp.gid('open')]);
SELECT throws_ok(format('SELECT * FROM public.time_apply_goal_action(%L,%L,%s,%L,
  p_expected_continuation_id => %L,p_expected_continuation_revision => %s)',
  pg_temp.gid('ws'),pg_temp.gid('source'),(SELECT revision FROM goal_preview),'carry',
  pg_temp.gid('candidate'),(SELECT continuation_revision FROM goal_preview)),
  'PT409','stale_continuation','a changed preview candidate aborts the entire carry');
SELECT is((SELECT captured_at FROM pg_temp.goal_progress('source')),NULL::timestamptz,'a stale carry leaves the old period live');

TRUNCATE goal_preview;
INSERT INTO goal_preview SELECT * FROM public.time_preview_goal_carry(pg_temp.gid('ws'),pg_temp.gid('source'));
SELECT is((SELECT result.continuation_goal_id FROM goal_preview p CROSS JOIN LATERAL
  public.time_apply_goal_action(pg_temp.gid('ws'),pg_temp.gid('source'),p.revision,'carry',p_note => 'Published v1',
    p_expected_continuation_id => p.continuation_goal_id,
    p_expected_continuation_revision => p.continuation_revision) result),
  pg_temp.gid('candidate'),'carry atomically closes and links an eligible existing goal');
SELECT is((SELECT result.continuation_goal_id FROM goal_preview p CROSS JOIN LATERAL
  public.time_apply_goal_action(pg_temp.gid('ws'),pg_temp.gid('source'),p.revision,'carry') result),
  pg_temp.gid('candidate'),'replaying carry with its old revision returns the same continuation');
SELECT is((SELECT cardinality(task_ids) FROM pg_temp.goal_progress('candidate')),5,
  'carry hides previously completed tasks and retains unrelated candidate bindings');
SELECT is((SELECT completed_task_ids FROM pg_temp.goal_progress('source')),ARRAY[pg_temp.gid('nested-task')],
  'the previous period keeps its completed members');
SELECT is((SELECT outcome_note FROM public.time_weekly_goals WHERE id = pg_temp.gid('source')),'Published v1',
  'outcome note is saved in the closing transaction');
SELECT throws_ok(format('SELECT public.time_update_weekly_goal(%L,%L,%s,%L::jsonb)',
  pg_temp.gid('ws'),pg_temp.gid('source'),(SELECT revision FROM public.time_weekly_goals WHERE id = pg_temp.gid('source')),
  '{"title":"Rewritten"}'),'23514','Goal period is closed','legacy RPC cannot rewrite a closed period');

SELECT pg_temp.goal_sign_in('reader');
SELECT is((SELECT cardinality(task_ids) FROM pg_temp.goal_progress('source')),4,'the closed snapshot uses task ACL too');
SELECT * FROM pg_temp.goal_action('source','exclude',ARRAY[pg_temp.gid('nested-task')]);
SELECT is((SELECT completed_task_ids FROM pg_temp.goal_progress('source')),ARRAY[pg_temp.gid('nested-task')],
  'unbinding a task from closed history leaves the snapshot frozen');
SELECT is((SELECT count(*) FROM public.time_read_goal_periods(pg_temp.gid('ws'),p_goal_id => pg_temp.gid('source'),
  p_task_id => pg_temp.gid('nested-task'))),0::bigint,'closed-period unbind removes the goal from the task history');
SELECT * FROM pg_temp.goal_action('source','achieve');
SELECT is((SELECT status FROM pg_temp.goal_progress('source')),'achieved_late','one late manual mark is allowed');
SELECT throws_ok(format('SELECT public.time_update_weekly_goal(%L,%L,%s,%L::jsonb)',
  pg_temp.gid('ws'),pg_temp.gid('source'),(SELECT revision FROM public.time_weekly_goals WHERE id = pg_temp.gid('source')),
  '{"completed":false}'),'23514','Goal period is closed','legacy RPC cannot remove a closed achievement');
SELECT is((SELECT count(*) FROM public.time_activity WHERE entity_id = pg_temp.gid('source')
  AND event_type IN ('goal.period_closed','goal.achieved')),2::bigint,'closure and manual achievement publish events');
SELECT ok(NOT EXISTS (SELECT FROM public.time_activity WHERE entity_id = pg_temp.gid('source')
  AND changes::text LIKE '%' || pg_temp.gid('secret')::text || '%'),'goal activity exposes no private task identifier');

SELECT is((SELECT kind FROM public.time_preview_goal_carry(pg_temp.gid('ws'),pg_temp.gid('ambiguous'))),
  'create','duplicate candidate goals are ambiguous');
SELECT ok((SELECT continuation_goal_id NOT IN (pg_temp.gid('duplicate-a'),pg_temp.gid('duplicate-b'))
  FROM pg_temp.goal_action('ambiguous','carry')),'ambiguous carry creates a separate continuation');
SELECT * FROM pg_temp.goal_action('current','achieve_and_close');
SELECT is((SELECT status FROM pg_temp.goal_progress('current')),'achieved','an on-time manual mark stays achieved');

RESET ROLE;
SELECT throws_ok(format('UPDATE public.time_weekly_goals SET period_review = %L WHERE id = %L',
  '{}',pg_temp.gid('source')),'23514','Goal period is closed','SQL itself protects the frozen review');
SELECT * FROM finish();
ROLLBACK;
