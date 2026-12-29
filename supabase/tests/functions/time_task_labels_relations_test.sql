BEGIN;
SELECT no_plan();

CREATE FUNCTION pg_temp.tlr(label text) RETURNS uuid LANGUAGE sql IMMUTABLE AS $$
  SELECT md5('time-task-label-rel-' || label)::uuid
$$;
CREATE FUNCTION pg_temp.tlr_sign_in(label text) RETURNS void LANGUAGE sql AS $$
  SELECT set_config('request.jwt.claims', jsonb_build_object(
    'sub', pg_temp.tlr('user-' || label), 'email', 'tlr-' || label || '@example.test',
    'role', 'authenticated')::text, true)
$$;

INSERT INTO auth.users(id,email,aud,role)
VALUES (pg_temp.tlr('user-owner'),'tlr-owner@example.test','authenticated','authenticated'),
       (pg_temp.tlr('user-admin'),'tlr-admin@example.test','authenticated','authenticated'),
       (pg_temp.tlr('user-team-admin'),'tlr-team-admin@example.test','authenticated','authenticated'),
       (pg_temp.tlr('user-a'),'tlr-a@example.test','authenticated','authenticated'),
       (pg_temp.tlr('user-b'),'tlr-b@example.test','authenticated','authenticated'),
       (pg_temp.tlr('user-outside'),'tlr-outside@example.test','authenticated','authenticated');
INSERT INTO public.allowed_users(auth_user_id,email)
SELECT id,email FROM auth.users WHERE email LIKE 'tlr-%@example.test';
INSERT INTO public.time_workspaces(id,slug,name,mode,auto_join_all_teams)
VALUES (pg_temp.tlr('ws'),'time-task-label-relation','Task labels and relations','organization',false);
INSERT INTO public.time_members(id,workspace_id,auth_user_id,email,display_name,handle,role)
VALUES (pg_temp.tlr('owner'),pg_temp.tlr('ws'),pg_temp.tlr('user-owner'),'tlr-owner@example.test','Owner','tlr-owner','owner'),
       (pg_temp.tlr('admin'),pg_temp.tlr('ws'),pg_temp.tlr('user-admin'),'tlr-admin@example.test','Admin','tlr-admin','admin'),
       (pg_temp.tlr('team-admin'),pg_temp.tlr('ws'),pg_temp.tlr('user-team-admin'),'tlr-team-admin@example.test','Team admin','tlr-team-admin','member'),
       (pg_temp.tlr('member-a'),pg_temp.tlr('ws'),pg_temp.tlr('user-a'),'tlr-a@example.test','Member A','tlr-a','member'),
       (pg_temp.tlr('member-b'),pg_temp.tlr('ws'),pg_temp.tlr('user-b'),'tlr-b@example.test','Member B','tlr-b','member');
INSERT INTO public.time_teams(id,workspace_id,key,name,is_private)
VALUES (pg_temp.tlr('team-a'),pg_temp.tlr('ws'),'TLA','Labels A',false),
       (pg_temp.tlr('team-b'),pg_temp.tlr('ws'),'TLB','Labels B',true);
INSERT INTO public.time_team_key_history(workspace_id,team_id,key)
VALUES (pg_temp.tlr('ws'),pg_temp.tlr('team-a'),'TLA'),(pg_temp.tlr('ws'),pg_temp.tlr('team-b'),'TLB');
INSERT INTO public.time_team_members(workspace_id,team_id,member_id,team_role)
VALUES (pg_temp.tlr('ws'),pg_temp.tlr('team-a'),pg_temp.tlr('owner'),'team_admin'),
       (pg_temp.tlr('ws'),pg_temp.tlr('team-b'),pg_temp.tlr('owner'),'team_admin'),
       (pg_temp.tlr('ws'),pg_temp.tlr('team-a'),pg_temp.tlr('team-admin'),'team_admin'),
       (pg_temp.tlr('ws'),pg_temp.tlr('team-a'),pg_temp.tlr('member-a'),'member'),
       (pg_temp.tlr('ws'),pg_temp.tlr('team-b'),pg_temp.tlr('member-b'),'member');

SELECT has_function('public','time_create_label',ARRAY['uuid','text','text','uuid','uuid','boolean']);
SELECT has_function('public','time_update_label',ARRAY['uuid','uuid','integer','jsonb']);
SELECT has_function('public','time_delete_label',ARRAY['uuid','uuid','integer']);
SELECT has_function('public','time_set_task_label',ARRAY['uuid','uuid','integer','uuid','boolean']);
SELECT has_function('public','time_add_task_relation',ARRAY['uuid','uuid','integer','uuid','text']);
SELECT has_function('public','time_remove_task_relation',ARRAY['uuid','uuid','integer','uuid']);
SELECT ok(NOT has_table_privilege('authenticated','public.time_labels','INSERT,UPDATE,DELETE,TRUNCATE'),
  'authenticated clients cannot directly mutate labels');
SELECT ok(NOT has_table_privilege('authenticated','public.time_task_labels','INSERT,UPDATE,DELETE,TRUNCATE'),
  'authenticated clients cannot directly mutate task label links');
SELECT ok(NOT has_table_privilege('authenticated','public.time_task_relations','INSERT,UPDATE,DELETE,TRUNCATE'),
  'authenticated clients cannot directly mutate task relations');

SET LOCAL ROLE authenticated;
SELECT pg_temp.tlr_sign_in('owner');
CREATE TEMP TABLE tlr_ids(task_a uuid,task_b uuid,task_c uuid,task_d uuid,child uuid,workspace_label uuid,admin_label uuid,
  delete_child uuid,archive_revision integer,delete_revision integer,
  team_label uuid,group_id uuid,group_one uuid,group_two uuid,delete_group uuid,
  block_ab uuid,related_ac uuid,duplicate_ab uuid,duplicate_cb uuid) ON COMMIT DROP;
INSERT INTO tlr_ids DEFAULT VALUES;
UPDATE tlr_ids SET task_a=public.time_create_task(pg_temp.tlr('ws'),pg_temp.tlr('team-a'),'Task A',pg_temp.tlr('req-a'));
UPDATE tlr_ids SET task_b=public.time_create_task(pg_temp.tlr('ws'),pg_temp.tlr('team-b'),'Task B',pg_temp.tlr('req-b'));
UPDATE tlr_ids SET task_c=public.time_create_task(pg_temp.tlr('ws'),pg_temp.tlr('team-a'),'Task C',pg_temp.tlr('req-c'));
UPDATE tlr_ids SET task_d=public.time_create_task(pg_temp.tlr('ws'),pg_temp.tlr('team-a'),'Task D',pg_temp.tlr('req-d'));

-- Labels are scoped, normalized, grouped, and independent from task creation.
UPDATE tlr_ids SET workspace_label=public.time_create_label(pg_temp.tlr('ws'),'Urgent Home','#AA1100');
SELECT pg_temp.tlr_sign_in('admin');
UPDATE tlr_ids SET admin_label=public.time_create_label(pg_temp.tlr('ws'),'Admin workspace label','#000000');
SELECT ok((SELECT team_id IS NULL FROM public.time_labels WHERE id=(SELECT admin_label FROM tlr_ids)),
  'a workspace admin can create a workspace label without team membership');
SELECT pg_temp.tlr_sign_in('team-admin');
UPDATE tlr_ids SET team_label=public.time_create_label(pg_temp.tlr('ws'),'Renovation','#12AB34',pg_temp.tlr('team-a'));
SELECT pg_temp.tlr_sign_in('owner');
SELECT is((SELECT color FROM public.time_labels WHERE id=(SELECT team_label FROM tlr_ids)),'#12ab34',
  'label colors are stored as canonical lowercase hex');
SELECT throws_ok(format('SELECT public.time_create_label(%L,%L,%L)',
  pg_temp.tlr('ws'),' urgent home ','#AA1100'),
  '23505',NULL,'trimmed case-insensitive duplicate workspace names are rejected');
SELECT throws_ok(format('SELECT public.time_create_label(%L,%L,%L)',
  pg_temp.tlr('ws'),'Bad color','red'),
  '23514',NULL,'non-hex colors are rejected');
SELECT pg_temp.tlr_sign_in('a');
SELECT throws_ok(format('SELECT public.time_create_label(%L,%L,%L)',
  pg_temp.tlr('ws'),'Member workspace label','#000000'),
  '42501',NULL,'workspace labels require workspace Admin+');
SELECT throws_ok(format('SELECT public.time_create_label(%L,%L,%L,%L)',
  pg_temp.tlr('ws'),'Member team label','#000000',pg_temp.tlr('team-a')),
  '42501',NULL,'team labels require a team admin');
SELECT pg_temp.tlr_sign_in('owner');
UPDATE tlr_ids SET group_id=public.time_create_label(pg_temp.tlr('ws'),'Priority','#0000FF',pg_temp.tlr('team-a'),NULL,true);
UPDATE tlr_ids SET group_one=public.time_create_label(pg_temp.tlr('ws'),'High','#FF0000',pg_temp.tlr('team-a'),group_id);
UPDATE tlr_ids SET group_two=public.time_create_label(pg_temp.tlr('ws'),'Normal','#00FF00',pg_temp.tlr('team-a'),group_id);
UPDATE tlr_ids SET delete_group=public.time_create_label(pg_temp.tlr('ws'),'Disposable group','#123456',pg_temp.tlr('team-a'),NULL,true);
UPDATE tlr_ids SET delete_child=public.time_create_label(pg_temp.tlr('ws'),'Disposable option','#654321',pg_temp.tlr('team-a'),delete_group);
SELECT throws_ok(format('SELECT public.time_set_task_label(%L,%L,1,%L,true)',
  pg_temp.tlr('ws'),(SELECT task_a FROM tlr_ids),(SELECT group_id FROM tlr_ids)),
  '23514',NULL,'a label group itself cannot be assigned');
SELECT throws_ok(format('SELECT public.time_create_label(%L,%L,%L,%L,%L,true)',
  pg_temp.tlr('ws'),'Nested group','#222222',pg_temp.tlr('team-a'),(SELECT group_id FROM tlr_ids)),
  '23514',NULL,'label groups cannot be nested');
SELECT throws_ok(format('SELECT public.time_create_label(%L,%L,%L,%L,%L)',
  pg_temp.tlr('ws'),' high ','#FF0000',pg_temp.tlr('team-a'),(SELECT group_id FROM tlr_ids)),
  '23505',NULL,'label names are unique after normalization within their parent group');
SELECT public.time_set_task_label(pg_temp.tlr('ws'),(SELECT task_a FROM tlr_ids),1,(SELECT workspace_label FROM tlr_ids),true);
SELECT public.time_set_task_label(pg_temp.tlr('ws'),(SELECT task_a FROM tlr_ids),2,(SELECT team_label FROM tlr_ids),true);
SELECT public.time_set_task_label(pg_temp.tlr('ws'),(SELECT task_a FROM tlr_ids),3,(SELECT group_one FROM tlr_ids),true);
SELECT throws_ok(format('SELECT public.time_set_task_label(%L,%L,4,%L,true)',
  pg_temp.tlr('ws'),(SELECT task_a FROM tlr_ids),(SELECT group_two FROM tlr_ids)),
  '23514',NULL,'one task cannot receive two labels from the same label group');
UPDATE tlr_ids SET child=public.time_create_task(pg_temp.tlr('ws'),pg_temp.tlr('team-a'),'Child A',pg_temp.tlr('req-child'),
  jsonb_build_object('parent_task_id',task_a));
SELECT is((SELECT count(*) FROM public.time_task_labels WHERE task_id=(SELECT child FROM tlr_ids)),0::bigint,
  'a subtask does not inherit parent labels');
SELECT throws_ok(format('SELECT public.time_set_task_label(%L,%L,1,%L,true)',
  pg_temp.tlr('ws'),(SELECT task_a FROM tlr_ids),(SELECT team_label FROM tlr_ids)),
  'PT409',NULL,'label assignment checks task revision');
SELECT throws_ok(format('SELECT public.time_set_task_label(%L,%L,1,%L,true)',
  pg_temp.tlr('ws'),(SELECT task_b FROM tlr_ids),(SELECT team_label FROM tlr_ids)),
  '42501',NULL,'a task cannot use another team label');
SELECT public.time_set_task_label(pg_temp.tlr('ws'),(SELECT task_c FROM tlr_ids),1,
  (SELECT delete_child FROM tlr_ids),true);

-- Related reads require access to both endpoints; relation direction and cycles are checked.
UPDATE tlr_ids SET block_ab=public.time_add_task_relation(pg_temp.tlr('ws'),task_a,
  (SELECT revision FROM public.time_tasks WHERE id=task_a),task_b,'blocks');
SELECT throws_ok(format('SELECT public.time_add_task_relation(%L,%L,%s,%L,%L)',
  pg_temp.tlr('ws'),(SELECT task_b FROM tlr_ids),
  (SELECT revision FROM public.time_tasks WHERE id=(SELECT task_b FROM tlr_ids)),
  (SELECT task_b FROM tlr_ids),'blocks'),
  '23514',NULL,'a task cannot relate to itself');
SELECT throws_ok(format('SELECT public.time_add_task_relation(%L,%L,%s,%L,%L)',
  pg_temp.tlr('ws'),(SELECT task_b FROM tlr_ids),
  (SELECT revision FROM public.time_tasks WHERE id=(SELECT task_b FROM tlr_ids)),
  (SELECT task_a FROM tlr_ids),'blocks'),
  '23514',NULL,'reverse block edge would create a cycle');
SELECT public.time_add_task_relation(pg_temp.tlr('ws'),(SELECT task_b FROM tlr_ids),
  (SELECT revision FROM public.time_tasks WHERE id=(SELECT task_b FROM tlr_ids)),(SELECT task_c FROM tlr_ids),'blocks');
SELECT throws_ok(format('SELECT public.time_add_task_relation(%L,%L,%s,%L,%L)',
  pg_temp.tlr('ws'),(SELECT task_c FROM tlr_ids),
  (SELECT revision FROM public.time_tasks WHERE id=(SELECT task_c FROM tlr_ids)),
  (SELECT task_a FROM tlr_ids),'blocks'),
  '23514',NULL,'a transitive block cycle is rejected');
UPDATE tlr_ids SET related_ac=public.time_add_task_relation(pg_temp.tlr('ws'),task_a,
  (SELECT revision FROM public.time_tasks WHERE id=task_a),task_c,'related');
SELECT is(public.time_add_task_relation(pg_temp.tlr('ws'),(SELECT task_c FROM tlr_ids),
  (SELECT revision FROM public.time_tasks WHERE id=(SELECT task_c FROM tlr_ids)),
  (SELECT task_a FROM tlr_ids),'related'),(SELECT related_ac FROM tlr_ids),
  'reversing a related pair returns its existing relation');
UPDATE tlr_ids SET duplicate_ab=public.time_add_task_relation(pg_temp.tlr('ws'),task_a,
  (SELECT revision FROM public.time_tasks WHERE id=task_a),task_b,'duplicate');
UPDATE tlr_ids SET duplicate_cb=public.time_add_task_relation(pg_temp.tlr('ws'),task_c,
  (SELECT revision FROM public.time_tasks WHERE id=task_c),task_a,'duplicate');
SELECT is((SELECT related_task_id FROM public.time_task_relations WHERE id=(SELECT duplicate_cb FROM tlr_ids)),
  (SELECT task_b FROM tlr_ids),'duplicate chains are flattened to the original task');
SELECT ok((SELECT s.is_duplicate_state FROM public.time_tasks t
  JOIN public.time_workflow_states s ON s.id=t.state_id WHERE t.id=(SELECT task_a FROM tlr_ids)),
  'marking a duplicate selects the team duplicate state');
SELECT throws_ok(format('SELECT public.time_add_task_relation(%L,%L,%s,%L,%L)',
  pg_temp.tlr('ws'),(SELECT task_a FROM tlr_ids),
  (SELECT revision FROM public.time_tasks WHERE id=(SELECT task_a FROM tlr_ids)),
  (SELECT task_d FROM tlr_ids),'duplicate'),
  '23514',NULL,'one task cannot be a duplicate of two originals');

SELECT pg_temp.tlr_sign_in('a');
SELECT is((SELECT count(*) FROM public.time_labels WHERE team_id=pg_temp.tlr('team-b')),0::bigint,
  'label reads do not disclose another private team labels');
SELECT is((SELECT count(*) FROM public.time_task_relations),1::bigint,
  'only relations with both task endpoints visible are readable');
SELECT is((SELECT count(*) FROM public.time_labels WHERE team_id IS NULL),2::bigint,
  'workspace labels are visible to a joined team member');
SELECT pg_temp.tlr_sign_in('b');
SELECT is((SELECT count(*) FROM public.time_task_relations),0::bigint,
  'the other endpoint member also cannot inspect a cross-team relation');
SELECT pg_temp.tlr_sign_in('outside');
SELECT is((SELECT count(*) FROM public.time_labels),0::bigint,'nonmembers cannot read labels');
SELECT is((SELECT count(*) FROM public.time_task_relations),0::bigint,'nonmembers cannot read relations');

SELECT pg_temp.tlr_sign_in('owner');
SELECT is((SELECT count(*) FROM public.time_task_relations),5::bigint,
  'owner membership at both endpoints exposes the cross-team relation rows');
SELECT public.time_remove_task_relation(pg_temp.tlr('ws'),(SELECT task_a FROM tlr_ids),
  (SELECT revision FROM public.time_tasks WHERE id=(SELECT task_a FROM tlr_ids)),(SELECT duplicate_ab FROM tlr_ids));
SELECT ok((SELECT s.type='unstarted' FROM public.time_tasks t JOIN public.time_workflow_states s ON s.id=t.state_id
  WHERE t.id=(SELECT task_a FROM tlr_ids)),'removing duplicate relation returns the task to its unstarted type');
SELECT public.time_update_task(pg_temp.tlr('ws'),(SELECT task_a FROM tlr_ids),
  (SELECT revision FROM public.time_tasks WHERE id=(SELECT task_a FROM tlr_ids)),
  jsonb_build_object('team_id',pg_temp.tlr('team-b')));
SELECT is((SELECT count(*) FROM public.time_task_labels WHERE task_id=(SELECT task_a FROM tlr_ids)
  AND label_id=(SELECT workspace_label FROM tlr_ids)),1::bigint,'team movement keeps workspace labels');
SELECT is((SELECT count(*) FROM public.time_task_labels WHERE task_id=(SELECT task_a FROM tlr_ids)
  AND label_id IN ((SELECT team_label FROM tlr_ids),(SELECT group_one FROM tlr_ids))),0::bigint,
  'team movement removes labels from the source team');
UPDATE tlr_ids SET archive_revision=(SELECT revision FROM public.time_tasks WHERE id=task_a);
SELECT pg_temp.tlr_sign_in('admin');
SELECT public.time_update_label(pg_temp.tlr('ws'),(SELECT workspace_label FROM tlr_ids),1,'{"archived":true}');
SELECT pg_temp.tlr_sign_in('owner');
SELECT ok((SELECT archived_at IS NOT NULL FROM public.time_labels WHERE id=(SELECT workspace_label FROM tlr_ids)),
  'archiving a label preserves its record');
SELECT is((SELECT count(*) FROM public.time_task_labels WHERE label_id=(SELECT workspace_label FROM tlr_ids)),0::bigint,
  'archiving a label removes its assignments without deleting tasks');
SELECT is((SELECT revision FROM public.time_tasks WHERE id=(SELECT task_a FROM tlr_ids)),
  (SELECT archive_revision + 1 FROM tlr_ids),'workspace label archive advances the revision of an affected private task');
SELECT ok(EXISTS (SELECT FROM public.time_activity WHERE entity_id=(SELECT task_a FROM tlr_ids)
  AND system_reason='label_unavailable'),'workspace label archive records system activity without assuming private team access');
UPDATE tlr_ids SET delete_revision=(SELECT revision FROM public.time_tasks WHERE id=task_c);
SELECT public.time_delete_label(pg_temp.tlr('ws'),(SELECT delete_group FROM tlr_ids),1);
SELECT is((SELECT count(*) FROM public.time_labels WHERE id=(SELECT delete_child FROM tlr_ids)),0::bigint,
  'hard deletion of a label group cascades to its child labels');
SELECT is((SELECT count(*) FROM public.time_task_labels WHERE label_id=(SELECT delete_child FROM tlr_ids)),0::bigint,
  'hard deletion removes label assignments without deleting tasks');
SELECT is((SELECT count(*) FROM public.time_tasks WHERE id=(SELECT task_c FROM tlr_ids)),1::bigint,
  'deleting labels never deletes tasks');
SELECT is((SELECT revision FROM public.time_tasks WHERE id=(SELECT task_c FROM tlr_ids)),
  (SELECT delete_revision + 1 FROM tlr_ids),'deleting a group advances the revision for the removed child assignment');

SELECT throws_ok(format('SELECT public.time_update_task(%L,%L,%s,%L::jsonb)',pg_temp.tlr('ws'),(SELECT task_d FROM tlr_ids),
  (SELECT revision FROM public.time_tasks WHERE id=(SELECT task_d FROM tlr_ids)),
  jsonb_build_object('state_id',(SELECT id FROM public.time_workflow_states WHERE team_id=pg_temp.tlr('team-a') AND is_duplicate_state))::text),
  '23514',NULL,'duplicate status cannot be set without a linked original');
SELECT public.time_update_task(pg_temp.tlr('ws'),(SELECT task_c FROM tlr_ids),
  (SELECT revision FROM public.time_tasks WHERE id=(SELECT task_c FROM tlr_ids)),jsonb_build_object('team_id',pg_temp.tlr('team-b')));
SELECT ok((SELECT s.is_duplicate_state AND s.team_id=pg_temp.tlr('team-b') FROM public.time_tasks t
  JOIN public.time_workflow_states s ON s.id=t.state_id WHERE t.id=(SELECT task_c FROM tlr_ids)),
  'a linked duplicate moves into the destination team’s duplicate state');
SELECT public.time_add_task_relation(pg_temp.tlr('ws'),(SELECT task_a FROM tlr_ids),
  (SELECT revision FROM public.time_tasks WHERE id=(SELECT task_a FROM tlr_ids)),(SELECT task_d FROM tlr_ids),'duplicate');
SELECT public.time_set_team_membership(pg_temp.tlr('ws'),pg_temp.tlr('team-a'),pg_temp.tlr('admin'),'member');
SELECT pg_temp.tlr_sign_in('admin');
SELECT public.time_trash_task(pg_temp.tlr('ws'),(SELECT task_d FROM tlr_ids),
  (SELECT revision FROM public.time_tasks WHERE id=(SELECT task_d FROM tlr_ids)));
SELECT public.time_purge_task(pg_temp.tlr('ws'),(SELECT task_d FROM tlr_ids),
  (SELECT revision FROM public.time_tasks WHERE id=(SELECT task_d FROM tlr_ids)));
SELECT pg_temp.tlr_sign_in('owner');
SELECT is((SELECT s.type FROM public.time_tasks t JOIN public.time_workflow_states s ON s.id=t.state_id
  WHERE t.id=(SELECT task_a FROM tlr_ids)),'unstarted','purging the original reopens the surviving private duplicate');
SELECT ok(EXISTS (SELECT FROM public.time_activity WHERE entity_id=(SELECT task_a FROM tlr_ids)
  AND system_reason='duplicate_original_unavailable'),'original purge records the private state reset as a system event');
RESET ROLE;

SELECT * FROM finish();
ROLLBACK;
