BEGIN;
SELECT no_plan();

CREATE FUNCTION pg_temp.tla(key text) RETURNS uuid LANGUAGE sql IMMUTABLE AS $$
  SELECT md5('time-relation-activity-' || key)::uuid
$$;

CREATE FUNCTION pg_temp.tla_sign_in(label text) RETURNS void LANGUAGE sql AS $$
  SELECT set_config('request.jwt.claims', jsonb_build_object('sub',pg_temp.tla('user-' || label),
    'email','tla-' || label || '@example.test','role','authenticated')::text,true)
$$;

INSERT INTO auth.users(id,email,aud,role)
VALUES (pg_temp.tla('user-owner'),'tla-owner@example.test','authenticated','authenticated'),
       (pg_temp.tla('user-viewer'),'tla-viewer@example.test','authenticated','authenticated');
INSERT INTO public.allowed_users(auth_user_id,email)
SELECT id,email FROM auth.users WHERE id IN (pg_temp.tla('user-owner'),pg_temp.tla('user-viewer'));
INSERT INTO public.time_workspaces(id,slug,name,mode,auto_join_all_teams)
VALUES (pg_temp.tla('ws'),'time-relation-activity','Relation activity access','organization',false);
INSERT INTO public.time_members(id,workspace_id,auth_user_id,email,display_name,handle,role)
VALUES (pg_temp.tla('owner'),pg_temp.tla('ws'),pg_temp.tla('user-owner'),'tla-owner@example.test','Owner','tla-owner','owner'),
       (pg_temp.tla('viewer'),pg_temp.tla('ws'),pg_temp.tla('user-viewer'),'tla-viewer@example.test','Viewer','tla-viewer','member');
INSERT INTO public.time_teams(id,workspace_id,key,name,is_private)
VALUES (pg_temp.tla('team-a'),pg_temp.tla('ws'),'TLA','Visible team',false),
       (pg_temp.tla('team-b'),pg_temp.tla('ws'),'TLB','Private team',true);
INSERT INTO public.time_team_members(workspace_id,team_id,member_id,team_role)
VALUES (pg_temp.tla('ws'),pg_temp.tla('team-a'),pg_temp.tla('owner'),'team_admin'),
       (pg_temp.tla('ws'),pg_temp.tla('team-b'),pg_temp.tla('owner'),'team_admin'),
       (pg_temp.tla('ws'),pg_temp.tla('team-a'),pg_temp.tla('viewer'),'member');
INSERT INTO public.time_tasks(id,workspace_id,team_id,title)
VALUES (pg_temp.tla('task-a'),pg_temp.tla('ws'),pg_temp.tla('team-a'),'Public task'),
       (pg_temp.tla('task-b'),pg_temp.tla('ws'),pg_temp.tla('team-b'),'Private task');

SET LOCAL ROLE authenticated;
SELECT pg_temp.tla_sign_in('owner');
SELECT public.time_add_task_relation(pg_temp.tla('ws'),pg_temp.tla('task-a'),1,pg_temp.tla('task-b'),'related');
SELECT is((SELECT count(*) FROM public.time_activity WHERE workspace_id=pg_temp.tla('ws') AND context ? 'related_task_id'),2::bigint,
  'a member of both endpoint teams can read both relation events');
SELECT pg_temp.tla_sign_in('viewer');
SELECT is((SELECT count(*) FROM public.time_tasks WHERE id IN (pg_temp.tla('task-a'),pg_temp.tla('task-b'))),1::bigint,
  'viewer can still see the task in their own team');
SELECT is((SELECT count(*) FROM public.time_activity WHERE workspace_id=pg_temp.tla('ws') AND context ? 'related_task_id'),0::bigint,
  'a single endpoint membership reveals no relation activity or IDs');
SELECT is((SELECT count(*) FROM public.time_task_relations WHERE workspace_id=pg_temp.tla('ws')),0::bigint,
  'the linked row is also hidden from that viewer');

SELECT pg_temp.tla_sign_in('owner');
SELECT public.time_set_team_membership(pg_temp.tla('ws'),pg_temp.tla('team-b'),pg_temp.tla('viewer'),'member');
SELECT pg_temp.tla_sign_in('viewer');
SELECT is((SELECT count(*) FROM public.time_activity WHERE workspace_id=pg_temp.tla('ws') AND context ? 'related_task_id'),2::bigint,
  'granting access to the private team enables the existing history');
SELECT pg_temp.tla_sign_in('owner');
SELECT public.time_trash_task(pg_temp.tla('ws'),pg_temp.tla('task-b'),2);
SELECT is((SELECT count(*) FROM public.time_activity WHERE workspace_id=pg_temp.tla('ws') AND context ? 'related_task_id'),0::bigint,
  'a trashed endpoint hides relation activity even for someone who can read the trash');
SELECT public.time_restore_task(pg_temp.tla('ws'),pg_temp.tla('task-b'),3);
SELECT is((SELECT count(*) FROM public.time_activity WHERE workspace_id=pg_temp.tla('ws') AND context ? 'related_task_id'),2::bigint,
  'restoring the endpoint restores visibility to the original relation activity');
SELECT public.time_set_team_membership(pg_temp.tla('ws'),pg_temp.tla('team-b'),pg_temp.tla('viewer'),NULL);
SELECT pg_temp.tla_sign_in('viewer');
SELECT is((SELECT count(*) FROM public.time_activity WHERE workspace_id=pg_temp.tla('ws') AND context ? 'related_task_id'),0::bigint,
  'membership removal hides relation history the viewer previously saw');
SELECT pg_temp.tla_sign_in('owner');
SELECT public.time_trash_task(pg_temp.tla('ws'),pg_temp.tla('task-b'),4);
SELECT public.time_purge_task(pg_temp.tla('ws'),pg_temp.tla('task-b'),5);
SELECT is((SELECT count(*) FROM public.time_activity WHERE workspace_id=pg_temp.tla('ws') AND context ? 'related_task_id'),0::bigint,
  'purge leaves no visible relation activity referring to the removed endpoint');
RESET ROLE;

SELECT * FROM finish();
ROLLBACK;
