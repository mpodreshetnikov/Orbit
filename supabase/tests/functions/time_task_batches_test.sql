BEGIN;
SELECT no_plan();

CREATE FUNCTION pg_temp.tb(key text) RETURNS uuid LANGUAGE sql IMMUTABLE AS $$
  SELECT md5('time-task-batch-' || key)::uuid
$$;

CREATE FUNCTION pg_temp.tb_sign_in(label text) RETURNS void LANGUAGE sql AS $$
  SELECT set_config('request.jwt.claims',jsonb_build_object('sub',pg_temp.tb('user-' || label),
    'email','ttb-' || label || '@example.test','role','authenticated')::text,true)
$$;

CREATE FUNCTION pg_temp.tb_item(label text,p_revision integer DEFAULT NULL) RETURNS jsonb LANGUAGE sql STABLE AS $$
  SELECT jsonb_build_object('task_id',pg_temp.tb(label),'revision',coalesce(p_revision,
    (SELECT revision FROM public.time_tasks WHERE id=pg_temp.tb(label))))
$$;

INSERT INTO auth.users(id,email,aud,role)
VALUES (pg_temp.tb('user-owner'),'ttb-owner@example.test','authenticated','authenticated'),
       (pg_temp.tb('user-member'),'ttb-member@example.test','authenticated','authenticated');
INSERT INTO public.allowed_users(auth_user_id,email)
SELECT id,email FROM auth.users WHERE id IN (pg_temp.tb('user-owner'),pg_temp.tb('user-member'));
INSERT INTO public.time_workspaces(id,slug,name,mode,auto_join_all_teams)
VALUES (pg_temp.tb('ws'),'time-task-batch','Task batches','organization',false);
INSERT INTO public.time_members(id,workspace_id,auth_user_id,email,display_name,handle,role)
VALUES (pg_temp.tb('owner'),pg_temp.tb('ws'),pg_temp.tb('user-owner'),'ttb-owner@example.test','Owner','ttb-owner','owner'),
       (pg_temp.tb('member'),pg_temp.tb('ws'),pg_temp.tb('user-member'),'ttb-member@example.test','Member','ttb-member','member');
INSERT INTO public.time_teams(id,workspace_id,key,name,is_private)
VALUES (pg_temp.tb('team'),pg_temp.tb('ws'),'TTB','Batch team',false),
       (pg_temp.tb('other'),pg_temp.tb('ws'),'TTO','Destination team',false),
       (pg_temp.tb('hidden'),pg_temp.tb('ws'),'HID','Private team',true);
INSERT INTO public.time_team_members(workspace_id,team_id,member_id,team_role)
VALUES (pg_temp.tb('ws'),pg_temp.tb('team'),pg_temp.tb('owner'),'team_admin'),
       (pg_temp.tb('ws'),pg_temp.tb('other'),pg_temp.tb('owner'),'team_admin'),
       (pg_temp.tb('ws'),pg_temp.tb('team'),pg_temp.tb('member'),'member');
INSERT INTO public.time_tasks(id,workspace_id,team_id,parent_task_id,title,sort_order)
VALUES (pg_temp.tb('root'),pg_temp.tb('ws'),pg_temp.tb('team'),NULL,'Parent',1024),
       (pg_temp.tb('other-root'),pg_temp.tb('ws'),pg_temp.tb('team'),NULL,'Other parent',2048),
       (pg_temp.tb('unselected'),pg_temp.tb('ws'),pg_temp.tb('team'),NULL,'Unselected',3072),
       (pg_temp.tb('child'),pg_temp.tb('ws'),pg_temp.tb('team'),pg_temp.tb('root'),'Child',1024),
       (pg_temp.tb('secret'),pg_temp.tb('ws'),pg_temp.tb('hidden'),NULL,'Secret task',1024);

SELECT has_function('public','time_batch_tasks',ARRAY['uuid','jsonb','jsonb'],'bulk task RPC is deployed');
SELECT has_function('public','time_undo_task_batch',ARRAY['uuid','uuid'],'bulk undo RPC is deployed');
SELECT has_function('public','time_save_workflow_state',ARRAY['uuid','uuid','jsonb'],'workflow settings RPC is deployed');

SET LOCAL ROLE authenticated;
SELECT pg_temp.tb_sign_in('owner');
CREATE TEMP TABLE tb_receipts(name text PRIMARY KEY,result jsonb) ON COMMIT DROP;
CREATE FUNCTION pg_temp.tb_group(p_name text) RETURNS uuid LANGUAGE sql STABLE AS $$
  SELECT (result->>'group_id')::uuid FROM tb_receipts WHERE name=p_name
$$;

INSERT INTO tb_receipts VALUES ('partial',public.time_batch_tasks(pg_temp.tb('ws'),
  jsonb_build_array(pg_temp.tb_item('root'),pg_temp.tb_item('other-root',42),pg_temp.tb_item('secret',1),
    pg_temp.tb_item('missing',1)),'{"type":"priority","priority":2}'));
SELECT is((SELECT result->'results' FROM tb_receipts WHERE name='partial'), '[
  {"index":0,"status":"applied"},{"index":1,"status":"failed","code":"stale_revision"},
  {"index":2,"status":"failed","code":"forbidden"},{"index":3,"status":"failed","code":"forbidden"}
]'::jsonb,'report distinguishes stale readable rows but keeps hidden and missing rows indistinguishable');
SELECT is((SELECT priority FROM public.time_tasks WHERE id=pg_temp.tb('root')),2::smallint,
  'a stale row does not roll back a successful row');
SELECT is((SELECT group_kind FROM public.time_activity WHERE group_id=pg_temp.tb_group('partial')),'bulk',
  'a successful bulk item publishes to the shared activity group');
SELECT pg_temp.tb_sign_in('member');
SELECT throws_ok(format('SELECT public.time_undo_task_batch(%L,%L)',pg_temp.tb('ws'),pg_temp.tb_group('partial')),
  '42501',NULL,'only the original actor can undo a batch');
SELECT pg_temp.tb_sign_in('owner');
SELECT public.time_undo_task_batch(pg_temp.tb('ws'),pg_temp.tb_group('partial'));
SELECT is((SELECT priority FROM public.time_tasks WHERE id=pg_temp.tb('root')),0::smallint,
  'bulk undo restores the successful row');
SELECT is((SELECT count(*) FROM public.time_activity WHERE group_kind='undo' AND undo_of_id IN (
  SELECT id FROM public.time_activity WHERE group_id=pg_temp.tb_group('partial'))),1::bigint,
  'undo activity refers to the original bulk event');
SELECT throws_ok(format('SELECT public.time_undo_task_batch(%L,%L)',pg_temp.tb('ws'),pg_temp.tb_group('partial')),
  'PT409',NULL,'a batch is undone at most once');

INSERT INTO tb_receipts VALUES ('ask',public.time_batch_tasks(pg_temp.tb('ws'),
  jsonb_build_array(pg_temp.tb_item('root'),pg_temp.tb_item('other-root')),'{"type":"complete"}'));
SELECT is((SELECT result->'results' FROM tb_receipts WHERE name='ask'),
  '[{"index":0,"status":"failed","code":"subtask_completion_choice_required"},{"index":1,"status":"applied"}]'::jsonb,
  'bulk completion honors the team subtask policy per row');
INSERT INTO tb_receipts VALUES ('complete',public.time_batch_tasks(pg_temp.tb('ws'),
  jsonb_build_array(pg_temp.tb_item('child'),pg_temp.tb_item('root')),'{"type":"complete","mode":"all"}'));
SELECT is((SELECT count(*) FROM public.time_activity WHERE group_id=pg_temp.tb_group('complete')
  AND event_type='task.state_type_changed'),2::bigint,'overlapping selections complete each changed family member within one group');
SELECT public.time_create_task(pg_temp.tb('ws'),pg_temp.tb('team'),'New child',pg_temp.tb('request-new-child'),
  jsonb_build_object('parent_task_id',pg_temp.tb('root')));
SELECT throws_ok(format('SELECT public.time_undo_task_batch(%L,%L)',pg_temp.tb('ws'),pg_temp.tb_group('complete')),
  'PT409',NULL,'a child added after the operation blocks grouped undo');

INSERT INTO tb_receipts VALUES ('archive',public.time_batch_tasks(pg_temp.tb('ws'),
  jsonb_build_array(pg_temp.tb_item('root'),pg_temp.tb_item('unselected')),'{"type":"archive"}'));
SELECT is((SELECT result->'results' FROM tb_receipts WHERE name='archive'),
  '[{"index":0,"status":"applied"},{"index":1,"status":"failed","code":"invalid_change"}]'::jsonb,
  'archive accepts only closed tasks');
SELECT public.time_undo_task_batch(pg_temp.tb('ws'),pg_temp.tb_group('archive'));
SELECT is((SELECT archived_at FROM public.time_tasks WHERE id=pg_temp.tb('root')),NULL::timestamptz,
  'undo clears the archive timestamp');

SELECT public.time_create_label(pg_temp.tb('ws'),'Move label','#1155aa',pg_temp.tb('team')) AS label_id \gset
INSERT INTO tb_receipts VALUES ('label',public.time_batch_tasks(pg_temp.tb('ws'),
  jsonb_build_array(pg_temp.tb_item('root')),jsonb_build_object('type','label','label_id',:'label_id','assigned',true)));
SELECT is((SELECT count(*) FROM public.time_activity WHERE group_id=pg_temp.tb_group('label')
  AND changes@>'[{"field":"labels"}]'),1::bigint,'label assignment belongs to the bulk group');

SELECT identifier FROM public.time_task_identifiers WHERE task_id=pg_temp.tb('root') AND is_current \gset
INSERT INTO tb_receipts VALUES ('move',public.time_batch_tasks(pg_temp.tb('ws'),
  jsonb_build_array(pg_temp.tb_item('root')),jsonb_build_object('type','move','team_id',pg_temp.tb('other'))));
SELECT is((SELECT count(*) FROM public.time_activity WHERE group_id=pg_temp.tb_group('move')
  AND changes@>'[{"field":"labels"}]'),1::bigint,'dropping source-team labels belongs to the move group');
SELECT public.time_undo_task_batch(pg_temp.tb('ws'),pg_temp.tb_group('move'));
SELECT is((SELECT label_id FROM public.time_task_labels WHERE task_id=pg_temp.tb('root')),:'label_id'::uuid,
  'move undo restores the previous team label');
SELECT is((SELECT team_id FROM public.time_tasks WHERE id=pg_temp.tb('child')),pg_temp.tb('team'),
  'move undo restores descendant placement');
SELECT is((SELECT identifier FROM public.time_task_identifiers WHERE task_id=pg_temp.tb('root') AND is_current),
  :'identifier','move undo makes the former identifier current again');

INSERT INTO tb_receipts VALUES ('remove-label',public.time_batch_tasks(pg_temp.tb('ws'),
  jsonb_build_array(pg_temp.tb_item('root')),jsonb_build_object('type','label','label_id',:'label_id','assigned',false)));
SELECT public.time_update_label(pg_temp.tb('ws'),:'label_id'::uuid,1,'{"name":"Edited after removal"}');
SELECT throws_ok(format('SELECT public.time_undo_task_batch(%L,%L)',pg_temp.tb('ws'),pg_temp.tb_group('remove-label')),
  'PT409',NULL,'a removed label changed later makes undo stale');

INSERT INTO tb_receipts VALUES ('trash',public.time_batch_tasks(pg_temp.tb('ws'),
  jsonb_build_array(pg_temp.tb_item('root'),pg_temp.tb_item('other-root')),'{"type":"trash"}'));
SELECT is((SELECT count(DISTINCT deleted_at) FROM public.time_tasks WHERE id IN
  (pg_temp.tb('root'),pg_temp.tb('child'),pg_temp.tb('other-root')) AND deleted_at IS NOT NULL),
  1::bigint,'the bulk trash and its cascade share a deletion timestamp');
SELECT is((SELECT count(*) FROM public.time_activity WHERE group_id=pg_temp.tb_group('trash')
  AND event_type='task.trashed'),4::bigint,'bulk trash groups selected tasks and descendants');
SELECT public.time_undo_task_batch(pg_temp.tb('ws'),pg_temp.tb_group('trash'));
SELECT is((SELECT count(*) FROM public.time_tasks WHERE team_id=pg_temp.tb('team') AND deleted_at IS NOT NULL),
  0::bigint,'trash undo restores the entire batch');

CREATE FUNCTION pg_temp.tb_order() RETURNS jsonb LANGUAGE sql STABLE AS $$
  SELECT jsonb_build_object('type','reorder','team_id',pg_temp.tb('team'),'project_id',NULL,
    'direction_id',NULL,'parent_task_id',NULL)
$$;
SELECT throws_ok(format('SELECT public.time_batch_tasks(%L,%L,%L)',pg_temp.tb('ws'),
  jsonb_build_array(pg_temp.tb_item('other-root'),pg_temp.tb_item('root',1)),pg_temp.tb_order()),
  'PT409',NULL,'a stale sibling aborts reorder');
SELECT throws_ok(format('SELECT public.time_batch_tasks(%L,%L,%L)',pg_temp.tb('ws'),
  jsonb_build_array(pg_temp.tb_item('other-root'),pg_temp.tb_item('child')),pg_temp.tb_order()),
  '23514',NULL,'a non-sibling aborts reorder');
INSERT INTO tb_receipts VALUES ('reorder',public.time_batch_tasks(pg_temp.tb('ws'),
  jsonb_build_array(pg_temp.tb_item('other-root'),pg_temp.tb_item('root')),pg_temp.tb_order()));
SELECT is((SELECT array_agg(id ORDER BY sort_order,id) FROM public.time_tasks WHERE team_id=pg_temp.tb('team')
  AND parent_task_id IS NULL),ARRAY[pg_temp.tb('other-root'),pg_temp.tb('root'),pg_temp.tb('unselected')],
  'reorder swaps submitted slots and leaves the unsubmitted sibling in place');
SELECT is((SELECT count(*) FROM public.time_activity WHERE group_id=pg_temp.tb_group('reorder') AND quiet),
  2::bigint,'manual reorder is quiet activity');
SELECT public.time_undo_task_batch(pg_temp.tb('ws'),pg_temp.tb_group('reorder'));
SELECT is((SELECT array_agg(id ORDER BY sort_order,id) FROM public.time_tasks WHERE team_id=pg_temp.tb('team')
  AND parent_task_id IS NULL),ARRAY[pg_temp.tb('root'),pg_temp.tb('other-root'),pg_temp.tb('unselected')],
  'one undo restores sibling ordering');

SELECT public.time_update_task(pg_temp.tb('ws'),pg_temp.tb('root'),
  (SELECT revision FROM public.time_tasks WHERE id=pg_temp.tb('root')),'{"estimate":2}');
SELECT throws_ok(format('SELECT public.time_update_team(%L,%L,%L)',pg_temp.tb('ws'),pg_temp.tb('team'),
  '{"estimate_unit":"points_linear"}'),'23514',NULL,'switching units cannot silently reinterpret an existing estimate');

SELECT revision AS team_revision FROM public.time_teams WHERE id=pg_temp.tb('team') \gset
SELECT public.time_update_team(pg_temp.tb('ws'),pg_temp.tb('team'),
  jsonb_build_object('expected_revision',:'team_revision'::integer,'auto_complete_parent',true));
SELECT ok((SELECT auto_complete_parent FROM public.time_teams WHERE id=pg_temp.tb('team')),
  'an admin can save task settings using the current team revision');
SELECT throws_ok(format('SELECT public.time_update_team(%L,%L,%L)',pg_temp.tb('ws'),pg_temp.tb('team'),
  jsonb_build_object('expected_revision',:'team_revision'::integer,'auto_complete_parent',false)),
  'PT409',NULL,'a stale team revision cannot overwrite task settings');
SELECT throws_ok(format('SELECT public.time_update_team(%L,%L,%L)',pg_temp.tb('ws'),pg_temp.tb('team'),
  '{"expected_revision":"1","auto_complete_parent":false}'),
  '22023',NULL,'the expected team revision must be an integer');
SELECT public.time_update_team(pg_temp.tb('ws'),pg_temp.tb('other'),'{"archived":true}');
SELECT throws_ok(format('SELECT public.time_update_team(%L,%L,%L)',pg_temp.tb('ws'),pg_temp.tb('other'),
  '{"auto_complete_parent":true}'),'42501',NULL,'task settings of an archived team cannot change');

SELECT public.time_save_workflow_state(pg_temp.tb('ws'),pg_temp.tb('team'),
  '{"type":"started","name":"Waiting for review","color":"#116699","position":20,"is_type_default":true}') AS state_id \gset
SELECT is((SELECT id FROM public.time_workflow_states WHERE team_id=pg_temp.tb('team')
  AND type='started' AND is_type_default),:'state_id'::uuid,'promoting a workflow state replaces the type default');
SELECT throws_ok(format('SELECT public.time_save_workflow_state(%L,%L,%L)',pg_temp.tb('ws'),pg_temp.tb('team'),
  jsonb_build_object('id',:'state_id','revision',1,'type','started','name','Review','color','#116699',
    'position',20,'is_type_default',false)),'23514',NULL,'a workflow type cannot lose its default');
SELECT pg_temp.tb_sign_in('member');
SELECT throws_ok(format('SELECT public.time_update_team(%L,%L,%L)',pg_temp.tb('ws'),pg_temp.tb('team'),
  '{"auto_complete_parent":false}'),'42501',NULL,'ordinary members cannot edit team task settings');
SELECT throws_ok(format('SELECT public.time_save_workflow_state(%L,%L,%L)',pg_temp.tb('ws'),pg_temp.tb('team'),
  '{"type":"started","name":"I cannot","color":"#116699","position":0,"is_type_default":false}'),
  '42501',NULL,'ordinary members cannot configure workflow states');

RESET ROLE;
SELECT * FROM finish();
ROLLBACK;
