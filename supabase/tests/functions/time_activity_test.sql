BEGIN;
SELECT no_plan();
SELECT has_table('public', 'time_event_types', 'An event registry exists');
SELECT has_table('public', 'time_activity', 'An activity log exists');
SELECT has_table('public', 'time_activity_outbox', 'An outbox exists');
SELECT has_function('public', 'time_record_catalog_migration', ARRAY['uuid','uuid','bigint']);
SELECT has_function('public', 'time_append_activity', ARRAY[
  'uuid','uuid','text','uuid','jsonb','jsonb','integer','uuid','text','uuid'
]);
SELECT ok(NOT EXISTS (
  SELECT 1 FROM public.time_event_types WHERE btrim(template_ru) = '' OR btrim(template_en) = ''
    OR (undoable IS DISTINCT FROM (undo_handler IS NOT NULL))
), 'all registered events are localized and honest about undo');
SELECT is((SELECT count(*) FROM public.time_event_types
  WHERE code IN ('system.migrated','task.purged','direction.purged','project.purged')),
  4::bigint, 'initial event names have registry entries');
SELECT throws_ok($$INSERT INTO public.time_event_types
  (code, entity_type, owner_section, category, i18n_key, template_en, template_ru)
  VALUES ('task.bad','task','S3','update','bad','English',' ')$$,
  '23514', NULL, 'every registration requires a Russian label');
SELECT throws_ok($$INSERT INTO public.time_event_types
  (code, entity_type, owner_section, category, i18n_key, template_en, template_ru, aliases)
  VALUES ('task.bad','task','S3','update','bad','English','Русский','{task.purged}')$$,
  '23505', NULL, 'aliases cannot shadow canonical event codes');

-- Test-only registrations exercise the extension points used by future producers.
INSERT INTO public.time_event_types
  (code, entity_type, owner_section, category, i18n_key, template_ru, template_en, quiet_in_grace, aliases)
VALUES
  ('task.fixture_created','task','S3','create','testCreate','Создано','Created',false,'{}'),
  ('task.fixture_updated','task','S3','update','testUpdate','Изменено','Changed',true,'{}');

-- The planner migration now registers plan.trashed and its plan.deleted alias.
SELECT ok((SELECT 'plan.deleted' = ANY(aliases) FROM public.time_event_types WHERE code = 'plan.trashed'),
  'the planner registers its compatibility alias');

CREATE FUNCTION pg_temp.aid(label text) RETURNS uuid LANGUAGE sql IMMUTABLE AS $$
  SELECT md5('activity-' || label)::uuid
$$;
INSERT INTO public.allowed_users(email) VALUES ('activity@example.test');
INSERT INTO auth.users(id, email, aud, role)
VALUES (pg_temp.aid('user'),'activity@example.test','authenticated','authenticated');
INSERT INTO public.time_workspaces(id, slug, name, mode)
VALUES (pg_temp.aid('ws'),'activity','Activity','organization'),
       (pg_temp.aid('away'),'away-activity','Away','organization');
INSERT INTO public.time_members(id, workspace_id, auth_user_id, email, display_name, handle)
VALUES (pg_temp.aid('member'),pg_temp.aid('ws'),pg_temp.aid('user'),'activity@example.test','A','member');
INSERT INTO public.time_teams(id, workspace_id, key, name)
VALUES (pg_temp.aid('team'), pg_temp.aid('ws'), 'TIME', 'Time'),
       (pg_temp.aid('other'), pg_temp.aid('ws'), 'HOME', 'Home');
INSERT INTO public.time_team_key_history(workspace_id,team_id,key)
VALUES (pg_temp.aid('ws'), pg_temp.aid('team'),'TIME');
INSERT INTO public.time_team_members(workspace_id,team_id,member_id)
VALUES (pg_temp.aid('ws'), pg_temp.aid('team'), pg_temp.aid('member'));

SELECT is(public.time_record_catalog_migration(pg_temp.aid('ws'), pg_temp.aid('team'), 0),
  NULL::uuid, 'an empty catalog is not a migration');
SELECT is((SELECT count(*) FROM time_activity WHERE workspace_id = pg_temp.aid('ws')),
  0::bigint, 'creating a workspace did not backfill fictional activity');
SELECT throws_ok($$SELECT time_record_catalog_migration(pg_temp.aid('ws'),pg_temp.aid('other'),3)$$,
  '22023', NULL, 'only the original TIME team can hold the marker');
SELECT is(public.time_record_catalog_migration(pg_temp.aid('ws'), pg_temp.aid('team'), 7),
          public.time_record_catalog_migration(pg_temp.aid('ws'), pg_temp.aid('team'), 7),
          'replaying the cutover returns the original marker');
SELECT is((SELECT count(*) FROM time_activity WHERE workspace_id = pg_temp.aid('ws')
  AND actor_kind='system' AND via='migration' AND system_reason='migration'
  AND event_type='system.migrated' AND actor_member_id IS NULL),
  1::bigint, 'one system event, without historical edits');
SELECT is((SELECT count(*) FROM time_audit_events WHERE workspace_id = pg_temp.aid('ws')
  AND action='catalog.migrated' AND after->>'rows_migrated'='7'),
  1::bigint, 'a separate audit record is written exactly once');
SELECT throws_ok($$SELECT time_record_catalog_migration(pg_temp.aid('ws'),pg_temp.aid('team'),6)$$,
  '23514', NULL, 'a conflicting number of transferred rows is not a replay');

SELECT throws_ok($$SELECT time_append_activity(pg_temp.aid('ws'),pg_temp.aid('team'),
  'task.fixture_updated',pg_temp.aid('task'))$$, '42501', NULL, 'a human write needs a live session');
SELECT set_config('request.jwt.claims', jsonb_build_object('sub',pg_temp.aid('user'))::text, true);
SELECT throws_ok($$SELECT time_append_activity(pg_temp.aid('ws'),pg_temp.aid('other'),
  'task.fixture_updated',pg_temp.aid('task'))$$, '42501', NULL, 'membership in the specific team is required');
SELECT throws_ok($$SELECT time_append_activity(pg_temp.aid('ws'),pg_temp.aid('team'),
  'task.unknown',pg_temp.aid('task'))$$, '23503', NULL, 'unknown event code rejected');
SELECT throws_ok($$SELECT time_append_activity(pg_temp.aid('ws'),pg_temp.aid('team'),
  'task.fixture_updated',pg_temp.aid('task'),'[{}]')$$, '23514', NULL, 'each delta needs a field');
SELECT throws_ok($$SELECT time_append_activity(pg_temp.aid('ws'),pg_temp.aid('team'),
  'system.migrated',pg_temp.aid('team'))$$, '23514', NULL, 'a human cannot claim migration');
SELECT throws_ok($$SELECT time_append_activity(pg_temp.aid('ws'),pg_temp.aid('team'),
  'task.fixture_updated',pg_temp.aid('task'),p_group_kind:='draft_apply')$$,
  '23514', NULL, 'a direct edit cannot be presented as a confirmed draft');
SELECT throws_ok($$INSERT INTO time_activity(workspace_id, team_id, event_type, entity_id, actor_kind,
  actor_member_id, via) VALUES (pg_temp.aid('away'),pg_temp.aid('team'),'task.fixture_updated',
  pg_temp.aid('task'),'human',pg_temp.aid('member'),'web')$$,
  '23503', NULL, 'no cross-workspace activity');
SELECT throws_ok($$INSERT INTO time_activity(workspace_id, team_id, event_type, entity_id, actor_kind,
  actor_member_id, via) VALUES (pg_temp.aid('ws'),pg_temp.aid('team'),'task.fixture_updated',
  pg_temp.aid('task'),'agent',pg_temp.aid('member'),'mcp')$$,
  '23514', NULL, 'an agent action needs a real agent, draft and confirming human');

SAVEPOINT before_write;
SELECT time_append_activity(pg_temp.aid('ws'),pg_temp.aid('team'),'task.fixture_created',pg_temp.aid('rollback'));
SELECT is((SELECT count(*) FROM time_activity_outbox WHERE workspace_id = pg_temp.aid('ws')),
          2::bigint,'the outbox is written in the transaction');
ROLLBACK TO before_write;
SELECT is((SELECT count(*) FROM time_activity_outbox WHERE workspace_id = pg_temp.aid('ws')),
          1::bigint, 'rollback leaves no outbox orphan');

SELECT time_append_activity(pg_temp.aid('ws'),pg_temp.aid('team'),'task.fixture_created',pg_temp.aid('task'),
                           p_context := '{"title":"Original"}', p_revision_after := 1);
SELECT time_append_activity(pg_temp.aid('ws'),pg_temp.aid('team'),'task.fixture_updated',pg_temp.aid('task'),
                           '[{"field":"title","from":"Original","to":"New"}]', '{"title":"New"}', 2);
SELECT ok((SELECT quiet AND actor_member_id = pg_temp.aid('member') AND actor_kind='human'
  AND revision_after=2 AND changes->0->>'from'='Original'
  FROM time_activity WHERE entity_id=pg_temp.aid('task') AND event_type='task.fixture_updated'),
  'creator edits during the grace period retain the old value and trusted identity');
SELECT time_append_activity(pg_temp.aid('ws'),pg_temp.aid('team'),'task.fixture_updated',pg_temp.aid('other-task'),
                           '[{"field":"sort_order","from":0,"to":1}]');
SELECT ok((SELECT quiet FROM time_activity WHERE entity_id=pg_temp.aid('other-task')),
          'pure sort changes are quiet even outside the grace window');
SELECT time_append_activity(pg_temp.aid('ws'),pg_temp.aid('team'),'plan.deleted',pg_temp.aid('plan'),
                           p_group_id := pg_temp.aid('group'), p_group_kind := 'bulk');
SELECT ok((SELECT event_type='plan.trashed' AND entity_type='plan' AND group_kind='bulk'
  AND group_id=pg_temp.aid('group') FROM time_activity WHERE entity_id=pg_temp.aid('plan')),
  'alias resolves to a canonical typed event while preserving the operation group');

SELECT throws_ok($$UPDATE time_activity SET context='{}', changes='[]', redacted_at=now()
  WHERE entity_id=pg_temp.aid('task')$$, '42501', NULL, 'even a redaction-shaped update is forbidden');
SELECT throws_ok($$DELETE FROM time_activity WHERE entity_id=pg_temp.aid('task')$$,
  '42501', NULL, 'history cannot be deleted');
-- Include all referencing tables so PostgreSQL exercises the journal guard itself.
SELECT throws_ok('TRUNCATE time_activity, time_activity_outbox, time_plans,
  time_work_sessions, time_work_intervals, time_timer_state, time_focus_events, time_draft_ops,
  time_calendar_links, time_calendar_outbox',
  '42501', NULL, 'truncating the journal is forbidden');
SELECT throws_ok($$SELECT time_append_activity(pg_temp.aid('ws'),pg_temp.aid('team'),'task.purged',
  pg_temp.aid('task'),p_context:='{"title":{"description":"Private"}}')$$,
  '23514', NULL, 'purge snapshots cannot hide arbitrary structured content');
SELECT time_append_activity(pg_temp.aid('ws'),pg_temp.aid('team'),'task.purged',pg_temp.aid('task'),
                           p_context := '{"identifier":"TIME-1","title":"New"}');
SELECT is((SELECT count(*) FROM time_activity WHERE entity_id=pg_temp.aid('task')
  AND changes='[]' AND context='{}' AND redacted_at IS NOT NULL),
  2::bigint, 'purge removes old text and values from every prior event');
SELECT ok((SELECT redacted_at IS NULL AND context->>'title'='New'
  FROM time_activity WHERE entity_id=pg_temp.aid('task') AND event_type='task.purged'),
  'purge leaves a single title snapshot');
SELECT throws_ok($$SELECT time_append_activity(pg_temp.aid('ws'),pg_temp.aid('team'),
  'task.fixture_updated',pg_temp.aid('task'))$$, '23514', NULL, 'a stale write cannot revive purged history');
SELECT is((SELECT count(*) FROM time_activity a JOIN time_activity_outbox o ON a.id=o.activity_id
  WHERE a.workspace_id=pg_temp.aid('ws') AND o.processed_at IS NULL AND o.attempts=0),
  6::bigint, 'every event, even a quiet one, has one pending outbox row');
SELECT throws_ok($$INSERT INTO time_activity_outbox(workspace_id,activity_id)
  SELECT workspace_id,id FROM time_activity WHERE entity_id=pg_temp.aid('plan')$$,
  '23505', NULL, 'outbox cardinality enforced by primary key');
SELECT * FROM finish();
ROLLBACK;
