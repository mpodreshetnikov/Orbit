BEGIN;
SELECT no_plan();
CREATE FUNCTION pg_temp.wd(label text) RETURNS uuid LANGUAGE sql IMMUTABLE AS $$
  SELECT md5('time-draft-test-' || label)::uuid
$$;
CREATE FUNCTION pg_temp.wd_login(label text,p_scopes text[] DEFAULT NULL) RETURNS void LANGUAGE sql AS $$
  SELECT set_config('request.jwt.claims', (jsonb_build_object('sub',pg_temp.wd('user-' || label),
    'email','wd-' || label || '@example.test','role','authenticated') || CASE WHEN p_scopes IS NULL THEN '{}'::jsonb
    ELSE jsonb_build_object('time_actor',pg_temp.wd('agent'),'time_grant',pg_temp.wd('grant'),'time_scopes',p_scopes) END)::text,true)
$$;
INSERT INTO auth.users(id,email,aud,role)
SELECT pg_temp.wd('user-' || label),'wd-' || label || '@example.test','authenticated','authenticated' FROM unnest(ARRAY['owner','peer']) label;
INSERT INTO public.allowed_users(auth_user_id,email)
SELECT id,email FROM auth.users WHERE id IN (pg_temp.wd('user-owner'),pg_temp.wd('user-peer'));
INSERT INTO public.time_workspaces(id,slug,name,mode,auto_join_all_teams)
VALUES (pg_temp.wd('ws'),'time-draft-test','Drafts','organization',false);
INSERT INTO public.time_members(id,workspace_id,auth_user_id,email,display_name,handle,role)
SELECT pg_temp.wd(label),pg_temp.wd('ws'),pg_temp.wd('user-' || label),'wd-' || label || '@example.test',
  initcap(label),'wd-' || label,CASE WHEN label = 'owner' THEN 'owner' ELSE 'member' END FROM unnest(ARRAY['owner','peer']) label;
INSERT INTO public.mcp_oauth_clients(client_id,redirect_uris) VALUES ('draft-fixture',ARRAY['https://example.test/callback']);
INSERT INTO public.mcp_oauth_grants(id,client_id,auth_user_id,user_email,scope,access_token_hash,access_token_expires_at)
VALUES (pg_temp.wd('grant'),'draft-fixture',pg_temp.wd('user-owner'),'wd-owner@example.test','time:read time:draft',
  'draft-test-placeholder',now() + interval '1 hour');
INSERT INTO public.time_members(id,workspace_id,display_name,handle,kind,role,origin,agent_client_id,sponsor_member_id)
VALUES (pg_temp.wd('agent'),pg_temp.wd('ws'),'Assistant','wd-assistant','agent','agent','agent','draft-fixture',pg_temp.wd('owner'));
INSERT INTO public.time_agent_grants(grant_id,workspace_id,agent_member_id,sponsor_member_id,scopes,registered_by_member_id)
VALUES (pg_temp.wd('grant'),pg_temp.wd('ws'),pg_temp.wd('agent'),pg_temp.wd('owner'),ARRAY['time:read','time:draft'],pg_temp.wd('owner'));
INSERT INTO public.time_teams(id,workspace_id,key,name,is_private)
VALUES (pg_temp.wd('team'),pg_temp.wd('ws'),'DRF','Drafts',false),(pg_temp.wd('private'),pg_temp.wd('ws'),'DRP','Private',true);
INSERT INTO public.time_team_members(workspace_id,team_id,member_id,team_role)
VALUES (pg_temp.wd('ws'),pg_temp.wd('team'),pg_temp.wd('owner'),'team_admin'),
  (pg_temp.wd('ws'),pg_temp.wd('team'),pg_temp.wd('peer'),'member'),(pg_temp.wd('ws'),pg_temp.wd('team'),pg_temp.wd('agent'),'member'),
  (pg_temp.wd('ws'),pg_temp.wd('private'),pg_temp.wd('owner'),'team_admin');

SET LOCAL ROLE authenticated;
SELECT pg_temp.wd_login('owner',ARRAY['time:read']);
SELECT throws_ok(format('SELECT public.time_agent_create_draft(%L,%L,%L)',pg_temp.wd('ws'),'Read-only grant','[]'),
  '42501','forbidden_scope','a read-only agent cannot propose');
SELECT pg_temp.wd_login('owner',ARRAY['time:read','time:draft']);
CREATE TEMP TABLE wd_ids(draft uuid,stale uuid,rollback uuid,expired uuid,blocked uuid,task uuid,proposed jsonb,preview jsonb) ON COMMIT DROP;
INSERT INTO wd_ids (proposed) VALUES (jsonb_build_array(
  jsonb_build_object('op_key','task','type','task.create','args',jsonb_build_object('team_id',pg_temp.wd('team'),'title','Draft created task')),
  jsonb_build_object('op_key','plan','type','plan.create','args',jsonb_build_object('kind','task','task_id','$task','time_mode','date_only','plan_date',current_date + 1)),
  jsonb_build_object('op_key','log','type','interval.create','args','{"task_id":"$task","start_at":"2024-06-01T10:00:00Z","end_at":"2024-06-01T10:30:00Z"}'::jsonb)));
SELECT throws_ok(format('SELECT public.time_agent_create_draft(%L,%L,%L)',pg_temp.wd('ws'),'Forbidden','[{"op_key":"a","type":"timer.start"}]'),
  '42501','forbidden_operation','timer commands are absent from the draft whitelist');
SELECT throws_ok(format('SELECT public.time_agent_create_draft(%L,%L,%L)',pg_temp.wd('ws'),'Hidden',jsonb_build_array(
  jsonb_build_object('op_key','a','type','task.create','args',jsonb_build_object('team_id',pg_temp.wd('private'),'title','Hidden team')))),
  '42501','forbidden_subject','a sponsor’s private team does not widen agent rights');
SELECT throws_ok(format('SELECT public.time_agent_create_draft(%L,%L,%L)',pg_temp.wd('ws'),'Forward reference',
  (SELECT jsonb_build_array(proposed->1,proposed->0) FROM wd_ids)), '22023','unknown_ref','a draft cannot reference a later operation');
UPDATE wd_ids SET draft = (public.time_agent_create_draft(pg_temp.wd('ws'),'Plan and record work',proposed,NULL,'first')).id;
SELECT is((public.time_agent_create_draft(pg_temp.wd('ws'),'Plan and record work',(SELECT proposed FROM wd_ids),NULL,'first')).id,
  (SELECT draft FROM wd_ids),'an idempotent proposal returns its existing draft');
SELECT is((SELECT count(*) FROM public.time_tasks WHERE title = 'Draft created task'),0::bigint,'proposal changes no business rows');
SELECT is((SELECT count(*) FROM public.time_plans WHERE workspace_id = pg_temp.wd('ws')),0::bigint,'proposal creates no slots or reminders');
SELECT is((SELECT count(*) FROM public.time_draft_ops),3::bigint,'the originating agent can read its ordered operations');
SELECT throws_ok(format('SELECT public.time_create_task(%L,%L,%L,%L)',pg_temp.wd('ws'),pg_temp.wd('team'),'Direct agent write',pg_temp.wd('direct')),
  '42501',NULL,'a draft-enabled agent still cannot call domain write functions');
SELECT throws_ok(format('UPDATE public.time_draft_ops SET args = %L WHERE draft_id = %L','{}',(SELECT draft FROM wd_ids)),
  '42501',NULL,'draft operations cannot be directly edited');
SELECT throws_ok(format('SELECT public.time_confirm_draft(%L,%L,1,ARRAY[%L],%L,%L)',pg_temp.wd('ws'),(SELECT draft FROM wd_ids),
  'task',repeat('0',64),pg_temp.wd('agent-confirm')),'42501',NULL,'a valid agent actor cannot confirm its own draft');

SELECT pg_temp.wd_login('peer');
SELECT is((SELECT count(id) FROM public.time_drafts WHERE workspace_id = pg_temp.wd('ws')),0::bigint,'another team member cannot browse the sponsor’s drafts');
SELECT pg_temp.wd_login('owner');
UPDATE wd_ids SET preview = public.time_preview_draft(pg_temp.wd('ws'),draft,ARRAY['plan','log']);
SELECT is((SELECT preview->'op_keys' FROM wd_ids),'["task","plan","log"]'::jsonb,'selecting dependent operations includes their earlier creation');
SELECT throws_ok(format('SELECT public.time_confirm_draft(%L,%L,1,ARRAY[%L],%L,%L)',pg_temp.wd('ws'),(SELECT draft FROM wd_ids),
  'task',(SELECT preview->>'preview_hash' FROM wd_ids),pg_temp.wd('different-selection')),'PT409','stale_revision',
  'the preview is bound to the exact selected operations');
SELECT is((public.time_confirm_draft(pg_temp.wd('ws'),(SELECT draft FROM wd_ids),1,ARRAY['plan','log'],
  (SELECT preview->>'preview_hash' FROM wd_ids),pg_temp.wd('confirm'))->>'status'),'confirmed','the human applies one approved atomic batch');
UPDATE wd_ids SET task = (SELECT id FROM public.time_tasks WHERE title = 'Draft created task');
SELECT ok((SELECT t.creator_member_id = pg_temp.wd('owner') AND t.origin_draft_id = d.draft
  FROM public.time_tasks t JOIN wd_ids d ON t.id = d.task),'created task belongs to the confirmer and preserves draft provenance');
SELECT ok((SELECT s.origin_draft_id = d.draft AND s.member_id = pg_temp.wd('owner') FROM public.time_work_sessions s JOIN wd_ids d ON s.task_id = d.task),
  'manual work created by a draft preserves origin and remains owned by the confirmer');
SELECT is((SELECT count(*) FROM public.time_activity a JOIN wd_ids d ON d.draft = a.draft_id
  WHERE a.group_kind = 'draft_apply' AND a.actor_member_id = pg_temp.wd('agent') AND a.confirmed_by_member_id = pg_temp.wd('owner')
    AND a.event_type IN ('task.created','plan.created','interval.created')),3::bigint,'activity identifies agent authorship and the approving human');
SELECT is((public.time_confirm_draft(pg_temp.wd('ws'),(SELECT draft FROM wd_ids),1,ARRAY['plan','log'],
  (SELECT preview->>'preview_hash' FROM wd_ids),pg_temp.wd('confirm'))->>'status'),'confirmed','exact confirmation retry applies nothing twice');

SELECT pg_temp.wd_login('owner',ARRAY['time:read','time:draft']);
UPDATE wd_ids SET rollback = (public.time_agent_create_draft(pg_temp.wd('ws'),'Overlap rollback',jsonb_build_array(
  jsonb_build_object('op_key','task','type','task.create','args',jsonb_build_object('team_id',pg_temp.wd('team'),'title','Rollback task')),
  proposed->2))).id,
  stale = (public.time_agent_create_draft(pg_temp.wd('ws'),'Update task later',jsonb_build_array(jsonb_build_object(
    'op_key','update','type','task.update','target',task,'expected_revision',(SELECT revision FROM public.time_tasks WHERE id = task),
    'args','{"title":"Should not apply"}'::jsonb)))).id,
  expired = (public.time_agent_create_draft(pg_temp.wd('ws'),'Expiry',jsonb_build_array(proposed->0))).id;
SELECT pg_temp.wd_login('owner');
UPDATE wd_ids SET preview = public.time_preview_draft(pg_temp.wd('ws'),rollback,NULL);
SELECT is((public.time_confirm_draft(pg_temp.wd('ws'),(SELECT rollback FROM wd_ids),1,ARRAY['task','log'],
  (SELECT preview->>'preview_hash' FROM wd_ids),pg_temp.wd('overlap-confirm'))->>'error_code'),'overlap','domain overlap aborts the selected batch');
SELECT is((SELECT count(*) FROM public.time_tasks WHERE title = 'Rollback task'),0::bigint,'a later operation failure leaves no earlier task or activity');
UPDATE wd_ids SET preview = public.time_preview_draft(pg_temp.wd('ws'),stale,NULL);
SELECT public.time_update_task(pg_temp.wd('ws'),(SELECT task FROM wd_ids),
  (SELECT t.revision FROM public.time_tasks t JOIN wd_ids d ON t.id = d.task),'{"title":"Human edited"}');
SELECT throws_ok(format('SELECT public.time_confirm_draft(%L,%L,1,ARRAY[%L],%L,%L)',pg_temp.wd('ws'),(SELECT stale FROM wd_ids),
  'update',(SELECT preview->>'preview_hash' FROM wd_ids),pg_temp.wd('stale-confirm')),'PT409','stale_revision','target edits invalidate the issued preview');
SELECT is((public.time_preview_draft(pg_temp.wd('ws'),(SELECT stale FROM wd_ids),NULL)->'operations'->0->>'status'),'stale',
  'the new preview reports the operation’s stale revision');
SELECT is((public.time_reject_draft(pg_temp.wd('ws'),(SELECT stale FROM wd_ids),1,'Newer task edit kept')).status,'rejected','the sponsor can reject without effects');
RESET ROLE;
SELECT public.time_expire_drafts(statement_timestamp() + interval '8 days');
SELECT is((SELECT status FROM public.time_drafts WHERE id = (SELECT expired FROM wd_ids)),'expired','maintenance expires overdue drafts');
SET LOCAL ROLE authenticated;
SELECT pg_temp.wd_login('owner',ARRAY['time:read','time:draft']);
UPDATE wd_ids SET blocked = (public.time_agent_create_draft(pg_temp.wd('ws'),'Revoke after preview',jsonb_build_array(proposed->0))).id;
SELECT pg_temp.wd_login('owner');
UPDATE wd_ids SET preview = public.time_preview_draft(pg_temp.wd('ws'),blocked,NULL);
RESET ROLE;
UPDATE public.mcp_oauth_grants SET revoked_at = statement_timestamp() WHERE id = pg_temp.wd('grant');
SET LOCAL ROLE authenticated;
SELECT throws_ok(format('SELECT public.time_confirm_draft(%L,%L,1,ARRAY[%L],%L,%L)',pg_temp.wd('ws'),(SELECT blocked FROM wd_ids),
  'task',(SELECT preview->>'preview_hash' FROM wd_ids),pg_temp.wd('revoked-confirm')),'42501','forbidden_scope',
  'revoking the grant invalidates an already displayed preview');
RESET ROLE;
SELECT public.time_expire_drafts();
SELECT is((SELECT status_reason FROM public.time_drafts WHERE id = (SELECT blocked FROM wd_ids)),
  'scope_revoked','maintenance records the revoked grant without applying the draft');
SELECT ok(NOT EXISTS (SELECT FROM public.time_draft_apply_contexts),'approval leaves no authorization context outside the transaction action');
SELECT * FROM finish();
ROLLBACK;
