BEGIN;
SELECT no_plan();

CREATE FUNCTION pg_temp.wp(label text) RETURNS uuid LANGUAGE sql IMMUTABLE AS $$
  SELECT md5('time-plans-test-' || label)::uuid
$$;
CREATE FUNCTION pg_temp.wp_sign_in(label text) RETURNS void LANGUAGE sql AS $$
  SELECT set_config('request.jwt.claims',jsonb_build_object('sub',pg_temp.wp('user-' || label),
    'email','wp-' || label || '@example.test','role','authenticated')::text,true)
$$;

INSERT INTO auth.users(id,email,aud,role)
SELECT pg_temp.wp('user-' || label),'wp-' || label || '@example.test','authenticated','authenticated'
FROM unnest(ARRAY['owner','member','peer','admin','outsider']) label;
INSERT INTO public.allowed_users(auth_user_id,email)
SELECT id,email FROM auth.users WHERE id = ANY(ARRAY[pg_temp.wp('user-owner'),pg_temp.wp('user-member'),
  pg_temp.wp('user-peer'),pg_temp.wp('user-admin'),pg_temp.wp('user-outsider')]);
INSERT INTO public.time_workspaces(id,slug,name,mode,auto_join_all_teams)
VALUES (pg_temp.wp('ws'),'time-plans-test','Planner test','organization',false);
INSERT INTO public.time_members(id,workspace_id,auth_user_id,email,display_name,handle,role)
SELECT pg_temp.wp(label),pg_temp.wp('ws'),pg_temp.wp('user-' || label),'wp-' || label || '@example.test',
  initcap(label),'wp-' || label,CASE WHEN label IN ('owner','admin') THEN label ELSE 'member' END
FROM unnest(ARRAY['owner','member','peer','admin','outsider']) label;
INSERT INTO public.time_member_settings(workspace_id,member_id,time_zone)
VALUES (pg_temp.wp('ws'),pg_temp.wp('member'),'America/New_York');
INSERT INTO public.time_teams(id,workspace_id,key,name,is_private)
VALUES (pg_temp.wp('team'),pg_temp.wp('ws'),'WPT','Planner',false),
  (pg_temp.wp('private'),pg_temp.wp('ws'),'WPP','Private',true);
INSERT INTO public.time_team_key_history(workspace_id,team_id,key)
VALUES (pg_temp.wp('ws'),pg_temp.wp('team'),'WPT'),(pg_temp.wp('ws'),pg_temp.wp('private'),'WPP');
INSERT INTO public.time_team_members(workspace_id,team_id,member_id,team_role)
SELECT pg_temp.wp('ws'),pg_temp.wp('team'),pg_temp.wp(label),CASE WHEN label = 'owner' THEN 'team_admin' ELSE 'member' END
FROM unnest(ARRAY['owner','member','peer','admin']) label
UNION ALL SELECT pg_temp.wp('ws'),pg_temp.wp('private'),pg_temp.wp('owner'),'team_admin';

SELECT ok(NOT has_table_privilege('authenticated','public.time_plans','UPDATE'), 'plan writes require an RPC');
SELECT ok(NOT has_table_privilege('authenticated','public.time_plan_create_requests','SELECT'),
  'plan creation request registry is private');
SET LOCAL ROLE authenticated;
SELECT pg_temp.wp_sign_in('outsider');
SELECT throws_ok(format('SELECT public.time_planner_member_zone(%L,%L)',pg_temp.wp('ws'),pg_temp.wp('member')),
  '42501',NULL,'a workspace member outside the planner owner’s teams cannot read the owner’s zone');
SELECT pg_temp.wp_sign_in('member');
CREATE TEMP TABLE wp_ids(task uuid,timed uuid,untimed uuid,manual uuid,meeting uuid,all_day uuid,quick_fields jsonb)
  ON COMMIT DROP;
INSERT INTO wp_ids (quick_fields) VALUES (jsonb_build_object('kind','task','team_id',pg_temp.wp('team'),
  'new_task','{"title":"Call office","fields":{"estimate":45}}'::jsonb,'plan_date','2028-03-11',
  'time_mode','timed','start_time','09:00'));
SELECT public.time_save_planner_preferences(pg_temp.wp('ws'),
  '{"default_slot_minutes":50,"work_weekdays":[6,2,2],"goals_grouping":"manual","goal_minutes":360}');
SELECT ok((SELECT goal_minutes = 360 AND work_weekdays = '{2,6}'::smallint[] AND planner_sort = 'manual'
  AND default_slot_minutes = 50 AND goals_grouping = 'manual' FROM public.time_planner_preferences),
  'planner preferences are patched without replacing defaults');
SELECT throws_ok(format('SELECT public.time_save_planner_preferences(%L,%L)',pg_temp.wp('ws'),'{"work_weekdays":[0]}'),
  '22023',NULL,'only ISO weekdays are accepted');
SELECT throws_ok(format('SELECT public.time_create_plan(%L,%L,%L)',pg_temp.wp('ws'),pg_temp.wp('invalid'),
  (SELECT quick_fields || '{"time_mode":"all_day"}' FROM wp_ids)),
  '23514',NULL,'all-day slots cannot carry a start time');
SELECT is((SELECT count(*) FROM public.time_tasks WHERE title = 'Call office'),0::bigint,'invalid quick slot rolls back its task');
UPDATE wp_ids SET timed = (public.time_create_plan(pg_temp.wp('ws'),pg_temp.wp('quick'),quick_fields)).id;
UPDATE wp_ids SET task = (SELECT task_id FROM public.time_plans WHERE id = timed);
SELECT is((public.time_create_plan(pg_temp.wp('ws'),pg_temp.wp('quick'),(SELECT quick_fields FROM wp_ids))).id,
  (SELECT timed FROM wp_ids),'matching retry returns the original slot with no new task');
SELECT is((SELECT count(*) FROM public.time_tasks WHERE title = 'Call office'),1::bigint,'quick entry created one task');
SELECT throws_ok(format('SELECT public.time_create_plan(%L,%L,%L)',pg_temp.wp('ws'),pg_temp.wp('quick'),
  (SELECT quick_fields || '{"title":"Changed"}' FROM wp_ids)),'22023',NULL,'reused request keys bind to one payload');
SELECT ok((SELECT starts_at = '2028-03-11 14:00Z' AND duration_minutes = 45 AND plan_date = '2028-03-11'
  AND time_zone = 'America/New_York' FROM public.time_plans WHERE id = (SELECT timed FROM wp_ids)),
  'timed creation resolves in the owner zone and defaults to the task estimate');
SELECT public.time_apply_plan_action(pg_temp.wp('ws'),(SELECT timed FROM wp_ids),1,'{"type":"move","plan_date":"2028-03-12"}');
SELECT ok((SELECT starts_at = '2028-03-12 13:00Z' AND duration_minutes = 45 AND revision = 2
  FROM public.time_plans WHERE id = (SELECT timed FROM wp_ids)),'moves preserve wall time and real minutes across DST');
SELECT throws_ok(format('SELECT public.time_apply_plan_action(%L,%L,2,%L)',pg_temp.wp('ws'),(SELECT timed FROM wp_ids),
  '{"type":"update","start_time":"02:30"}'),'23514',NULL,'a skipped DST minute is rejected');
SELECT throws_ok(format('SELECT public.time_apply_plan_action(%L,%L,1,%L)',pg_temp.wp('ws'),(SELECT timed FROM wp_ids),
  '{"type":"trash"}'),'PT409',NULL,'a stale mutation cannot trash a moved slot');

UPDATE wp_ids SET untimed = (public.time_create_plan(pg_temp.wp('ws'),pg_temp.wp('untimed'),
  jsonb_build_object('kind','task','task_id',task,'time_mode','date_only','plan_date','2028-03-12'))).id,
  manual = (public.time_create_plan(pg_temp.wp('ws'),pg_temp.wp('manual'),
  jsonb_build_object('kind','task','task_id',task,'time_mode','date_only','plan_date','2028-02-29','estimate_minutes',NULL))).id;
SELECT ok((SELECT estimate_minutes = 45 AND starts_at IS NULL AND duration_minutes IS NULL
  FROM public.time_plans WHERE id = (SELECT untimed FROM wp_ids)), 'date-only slots inherit effort without a start or duration');
SELECT ok((SELECT plan_date = '2028-02-29' AND estimate_minutes IS NULL FROM public.time_plans
  WHERE id = (SELECT manual FROM wp_ids)), 'leap date and an explicit empty estimate survive creation');
SELECT public.time_apply_plan_action(pg_temp.wp('ws'),(SELECT manual FROM wp_ids),1,'{"type":"complete"}');
SELECT public.time_update_task(pg_temp.wp('ws'),(SELECT task FROM wp_ids),1,jsonb_build_object('state_id',
 (SELECT id FROM public.time_workflow_states WHERE team_id = pg_temp.wp('team') AND type = 'completed' AND is_type_default)));
SELECT is((SELECT count(*) FROM public.time_plans p JOIN wp_ids i ON p.task_id = i.task
  WHERE p.completed_at IS NOT NULL AND p.closed_by_event_id IS NOT NULL),2::bigint,
  'completing a task closes its open slots and records the originating event');
SELECT public.time_batch_tasks(pg_temp.wp('ws'),jsonb_build_array(jsonb_build_object('task_id',(SELECT task FROM wp_ids),
  'revision',2)),'{"type":"archive"}');
SELECT is((SELECT count(*) FROM public.time_plans p JOIN wp_ids i ON p.task_id = i.task),0::bigint,
  'archiving a task hides its slots');
SELECT public.time_batch_tasks(pg_temp.wp('ws'),jsonb_build_array(jsonb_build_object('task_id',(SELECT task FROM wp_ids),
  'revision',3)),'{"type":"unarchive"}');
SELECT public.time_update_task(pg_temp.wp('ws'),(SELECT task FROM wp_ids),4,jsonb_build_object('state_id',
  (SELECT id FROM public.time_workflow_states WHERE team_id = pg_temp.wp('team') AND type = 'unstarted' AND is_type_default)));
SELECT results_eq('SELECT (completed_at IS NULL) FROM public.time_plans WHERE id IN (SELECT timed FROM wp_ids UNION ALL
  SELECT untimed FROM wp_ids UNION ALL SELECT manual FROM wp_ids) ORDER BY plan_date,sort_order',
  'VALUES (false),(true),(true)','leaving the terminal state reopens only task-closed slots');
SELECT public.time_trash_task(pg_temp.wp('ws'),(SELECT task FROM wp_ids),5,false);
SELECT is((SELECT count(*) FROM public.time_plans p JOIN wp_ids i ON p.task_id = i.task),0::bigint,'task trash hides all linked slots');
SELECT public.time_restore_task(pg_temp.wp('ws'),(SELECT task FROM wp_ids),6);
SELECT is((SELECT count(*) FROM public.time_plans p JOIN wp_ids i ON p.task_id = i.task),3::bigint,'task restore returns linked slots');

UPDATE wp_ids SET meeting = (public.time_create_plan(pg_temp.wp('ws'),pg_temp.wp('meeting'),
  jsonb_build_object('kind','meeting','team_id',pg_temp.wp('team'),'title','Team call','plan_date','2028-03-12',
    'time_mode','timed','start_time','23:45','location','https://example.test/meet'))).id,
  all_day = (public.time_create_plan(pg_temp.wp('ws'),pg_temp.wp('all-day'),
  jsonb_build_object('kind','meeting','team_id',pg_temp.wp('team'),'title','Maintenance','plan_date','2028-03-12',
    'time_mode','all_day'))).id;
SELECT ok((SELECT starts_at = '2028-03-13 03:45Z' AND plan_date = '2028-03-12' AND duration_minutes = 50
  FROM public.time_plans WHERE id = (SELECT meeting FROM wp_ids)), 'cross-midnight meetings belong to the start day');
SELECT public.time_reorder_plans(pg_temp.wp('ws'),pg_temp.wp('member'),'2028-03-12',
  (SELECT jsonb_agg(jsonb_build_object('id',p.id,'revision',p.revision) ORDER BY p.sort_order DESC)
    FROM public.time_plans p JOIN wp_ids i ON p.id IN (i.meeting,i.timed)));
SELECT ok((SELECT m.sort_order < t.sort_order AND m.starts_at > t.starts_at FROM wp_ids i
  JOIN public.time_plans m ON m.id = i.meeting JOIN public.time_plans t ON t.id = i.timed),
  'reordering swaps selected ranks without moving either timed slot');
SELECT public.time_apply_plan_action(pg_temp.wp('ws'),(SELECT meeting FROM wp_ids),
  (SELECT p.revision FROM public.time_plans p JOIN wp_ids i ON i.meeting = p.id),'{"type":"complete"}');
SELECT ok((SELECT completed_at IS NOT NULL AND task_id IS NULL FROM public.time_plans WHERE id = (SELECT meeting FROM wp_ids)),
  'meeting completion needs no linked task');
SELECT public.time_apply_plan_action(pg_temp.wp('ws'),(SELECT all_day FROM wp_ids),1,'{"type":"trash"}');

SELECT pg_temp.wp_sign_in('peer');
SELECT is(public.time_planner_member_zone(pg_temp.wp('ws'),pg_temp.wp('member')),'America/New_York',
  'a teammate can read the zone of the planner owner');
SELECT is((SELECT count(*) FROM public.time_plans p JOIN wp_ids i ON i.meeting = p.id),1::bigint,'teammates can read meetings');
SELECT is((SELECT count(*) FROM public.time_plans p JOIN wp_ids i ON i.all_day = p.id),0::bigint,'teammates cannot browse another member’s plan trash');
SELECT is((SELECT count(*) FROM public.time_planner_preferences),0::bigint,'teammates cannot read another member’s preferences');
SELECT throws_ok(format('SELECT public.time_apply_plan_action(%L,%L,2,%L)',pg_temp.wp('ws'),(SELECT all_day FROM wp_ids),
  '{"type":"restore"}'),'42501',NULL,'teammates cannot restore another member’s slot');
SELECT pg_temp.wp_sign_in('admin');
SELECT throws_ok(format('SELECT public.time_apply_plan_action(%L,%L,2,%L)',pg_temp.wp('ws'),(SELECT all_day FROM wp_ids),
  '{"type":"restore"}'),'42501',NULL,'workspace admin alone does not grant planner edit rights');
SELECT pg_temp.wp_sign_in('owner');
SELECT ok((SELECT deleted_at IS NOT NULL FROM public.time_plans WHERE id = (SELECT all_day FROM wp_ids)),
  'team admin can browse soft-deleted plan slots');
SELECT public.time_apply_plan_action(pg_temp.wp('ws'),(SELECT all_day FROM wp_ids),2,'{"type":"restore"}');
SELECT ok((SELECT deleted_at IS NULL AND plan_date = '2028-03-12' AND sort_order = 4096
  FROM public.time_plans WHERE id = (SELECT all_day FROM wp_ids)), 'restoring a plan slot returns it to its original day and rank');
SELECT ok((SELECT changes @> '[{"field":"deleted_at","to":null}]' FROM public.time_activity
  WHERE entity_id = (SELECT all_day FROM wp_ids) AND event_type = 'plan.restored'), 'restore activity records the field change');
SELECT public.time_update_task(pg_temp.wp('ws'),(SELECT task FROM wp_ids),7,jsonb_build_object('team_id',pg_temp.wp('private')));
SELECT is((SELECT count(*) FROM public.time_plans p JOIN wp_ids i ON i.task = p.task_id
  WHERE p.team_id = pg_temp.wp('private')),3::bigint,'task move updates the plan team and retains its owner');
SELECT pg_temp.wp_sign_in('member');
SELECT is((SELECT count(*) FROM public.time_plans p JOIN wp_ids i ON i.task = p.task_id),0::bigint,'source-only member loses access after a team move');
SELECT is((SELECT count(*) FROM public.time_activity a JOIN wp_ids i ON a.entity_id = i.timed),0::bigint,
  'source-only member cannot read prior plan activity after a private team move');
SELECT pg_temp.wp_sign_in('owner');
SELECT public.time_trash_task(pg_temp.wp('ws'),(SELECT task FROM wp_ids),8,false);
SELECT public.time_purge_task(pg_temp.wp('ws'),(SELECT task FROM wp_ids),9);
RESET ROLE;
SELECT is((SELECT count(*) FROM public.time_plans p JOIN wp_ids i ON i.task = p.task_id),0::bigint,'purging a task removes its slots');
SELECT ok((SELECT redacted_at IS NOT NULL FROM public.time_activity WHERE entity_id = (SELECT timed FROM wp_ids)
  AND event_type = 'plan.created'),'purging a task redacts its slot history');

SELECT * FROM finish();
ROLLBACK;
