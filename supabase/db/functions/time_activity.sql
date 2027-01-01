-- Internal helpers run with the privileges of an authorized producer, never
-- as a client RPC. The producer locks and checks the live entity, then appends
-- in the same transaction. The caller cannot supply a different human actor.
CREATE OR REPLACE FUNCTION public.time_append_activity(
  p_workspace_id uuid, p_team_id uuid, p_event_type text, p_entity_id uuid,
  p_changes jsonb DEFAULT '[]', p_context jsonb DEFAULT '{}', p_revision_after integer DEFAULT NULL,
  p_group_id uuid DEFAULT gen_random_uuid(), p_group_kind text DEFAULT 'single', p_undo_of_id uuid DEFAULT NULL
) RETURNS uuid LANGUAGE plpgsql SET search_path = '' AS $$
DECLARE
  v_actor uuid := public.time_current_member(p_workspace_id);
  v_id uuid;
  v_draft public.time_draft_apply_contexts;
BEGIN
  IF v_actor IS NULL OR NOT public.time_is_human_actor()
    OR (p_team_id IS NOT NULL AND NOT public.time_is_team_member(p_team_id)) THEN
    RAISE insufficient_privilege USING MESSAGE = 'Forbidden';
  END IF;
  SELECT * INTO v_draft FROM public.time_draft_apply_contexts
  WHERE transaction_id = pg_current_xact_id_if_assigned() AND workspace_id = p_workspace_id AND confirmer_member_id = v_actor;
  IF FOUND THEN
    INSERT INTO public.time_activity (workspace_id,team_id,event_type,entity_id,changes,context,revision_after,
      actor_kind,actor_member_id,confirmed_by_member_id,via,draft_id,group_id,group_kind)
    VALUES (p_workspace_id,p_team_id,p_event_type,p_entity_id,p_changes,p_context,p_revision_after,
      'agent',v_draft.agent_member_id,v_actor,'web',v_draft.draft_id,v_draft.group_id,'draft_apply') RETURNING id INTO v_id;
    RETURN v_id;
  END IF;
  INSERT INTO public.time_activity
    (workspace_id, team_id, event_type, entity_id, changes, context, revision_after,
     actor_kind, actor_member_id, via, group_id, group_kind, is_undo, undo_of_id)
  VALUES
    (p_workspace_id, p_team_id, p_event_type, p_entity_id, p_changes, p_context, p_revision_after,
     'human', v_actor, 'web', p_group_id, p_group_kind, p_undo_of_id IS NOT NULL, p_undo_of_id)
  RETURNING id INTO v_id;
  RETURN v_id;
END;
$$;

-- The catalog cutover calls this once, after reconciling actual transferred
-- rows, in its own transaction. Do not call from seed, sign-in or team creation.
CREATE OR REPLACE FUNCTION public.time_record_catalog_migration(
  p_workspace_id uuid, p_team_id uuid, p_rows_migrated bigint
) RETURNS uuid LANGUAGE plpgsql SET search_path = '' AS $$
DECLARE
  v_id uuid;
BEGIN
  IF p_rows_migrated = 0 THEN RETURN NULL; END IF;
  IF p_rows_migrated IS NULL OR p_rows_migrated < 0 OR NOT EXISTS (
    SELECT 1 FROM public.time_team_key_history h
    WHERE h.workspace_id = p_workspace_id AND h.team_id = p_team_id AND h.key = 'TIME'
  ) THEN
    RAISE invalid_parameter_value USING MESSAGE = 'Expected the original team and a transfer count';
  END IF;

  INSERT INTO public.time_activity
    (workspace_id, team_id, event_type, entity_id, actor_kind, via, system_reason, group_kind)
  VALUES
    (p_workspace_id, p_team_id, 'system.migrated', p_team_id, 'system', 'migration', 'migration', 'system_run')
  ON CONFLICT (workspace_id) WHERE event_type = 'system.migrated' DO NOTHING
  RETURNING id INTO v_id;

  IF FOUND THEN
    INSERT INTO public.time_audit_events
      (workspace_id, actor_kind, via, action, target_type, target_id, after, request_id)
    VALUES
      (p_workspace_id, 'system', 'migration', 'catalog.migrated', 'team', p_team_id,
       jsonb_build_object('rows_migrated', p_rows_migrated), v_id);
  ELSE
    SELECT a.id INTO v_id FROM public.time_activity a
    WHERE a.workspace_id = p_workspace_id AND a.team_id = p_team_id AND a.event_type = 'system.migrated'
      AND EXISTS (
        SELECT 1 FROM public.time_audit_events e WHERE e.workspace_id = a.workspace_id
          AND e.request_id = a.id AND e.action = 'catalog.migrated' AND e.target_id = a.team_id
          AND e.after->>'rows_migrated' = p_rows_migrated::text
      );
    IF NOT FOUND THEN
      RAISE check_violation USING MESSAGE = 'Transfer does not match the recorded migration';
    END IF;
  END IF;
  RETURN v_id;
END;
$$;

CREATE OR REPLACE FUNCTION public.time_validate_event_names()
RETURNS trigger LANGUAGE plpgsql SET search_path = '' AS $$
DECLARE
  v_names text[] := array_prepend(NEW.code, NEW.aliases);
BEGIN
  IF EXISTS (SELECT 1 FROM unnest(NEW.aliases) a
             WHERE a IS NULL OR a !~ '^[a-z][a-z_]*[.][a-z][a-z_]*$') THEN
    RAISE check_violation USING MESSAGE = 'Invalid event alias';
  END IF;
  IF cardinality(v_names) <> (SELECT count(DISTINCT value) FROM unnest(v_names) value)
    OR EXISTS (
      SELECT 1 FROM public.time_event_types t WHERE (TG_OP = 'INSERT' OR t.code <> OLD.code)
        AND (t.code = ANY(v_names) OR t.aliases && v_names)
    ) THEN
    RAISE unique_violation USING MESSAGE = 'Ambiguous event name';
  END IF;
  RETURN NEW;
END;
$$;

CREATE OR REPLACE FUNCTION public.time_prepare_activity()
RETURNS trigger LANGUAGE plpgsql SET search_path = '' AS $$
DECLARE
  v_event public.time_event_types;
  v_change jsonb;
  v_only_sort boolean;
BEGIN
  BEGIN
    SELECT * INTO STRICT v_event FROM public.time_event_types t
    WHERE t.code = NEW.event_type OR NEW.event_type = ANY(t.aliases);
  EXCEPTION WHEN no_data_found THEN
    RAISE foreign_key_violation USING MESSAGE = 'Unregistered event';
  END;
  NEW.event_type := v_event.code;
  NEW.entity_type := v_event.entity_type;
  NEW.occurred_at := statement_timestamp();

  IF NEW.redacted_at IS NOT NULL OR jsonb_typeof(NEW.changes) IS DISTINCT FROM 'array' THEN
    RAISE check_violation USING MESSAGE = 'Invalid activity payload';
  END IF;
  v_only_sort := jsonb_array_length(NEW.changes) > 0;
  FOR v_change IN SELECT value FROM jsonb_array_elements(NEW.changes) LOOP
    IF jsonb_typeof(v_change->'field') IS DISTINCT FROM 'string' OR btrim(v_change->>'field') = ''
      OR NOT ((v_change ?& ARRAY['from','to']) OR
              (v_change ?& ARRAY['add','remove'] AND jsonb_typeof(v_change->'add')='array'
               AND jsonb_typeof(v_change->'remove')='array')) THEN
      RAISE check_violation USING MESSAGE = 'Invalid activity field change';
    END IF;
    v_only_sort := v_only_sort AND v_change->>'field' = 'sort_order';
  END LOOP;
  IF NEW.event_type = NEW.entity_type || '.purged' AND (
    NEW.changes <> '[]' OR NEW.context - ARRAY['title','identifier'] <> '{}'
    OR jsonb_typeof(NEW.context->'title') IS DISTINCT FROM 'string'
    OR (NEW.context ? 'identifier' AND jsonb_typeof(NEW.context->'identifier') <> 'string')
  ) THEN
    RAISE check_violation USING MESSAGE = 'Purge keeps only the identifier and title';
  END IF;

  IF (NEW.group_kind = 'draft_apply' AND NEW.actor_kind <> 'agent')
    OR (NEW.group_kind = 'system_run' AND NEW.actor_kind <> 'system') THEN
    RAISE check_violation USING MESSAGE = 'Invalid activity group for this actor';
  END IF;
  IF EXISTS (
    SELECT 1 FROM public.time_members m
    WHERE (m.id = NEW.actor_member_id AND m.kind <> NEW.actor_kind)
       OR (m.id = NEW.confirmed_by_member_id AND m.kind <> 'human')
  ) THEN
    RAISE check_violation USING MESSAGE = 'Invalid actor or confirming member';
  END IF;
  IF NEW.undo_of_id IS NOT NULL AND NOT EXISTS (
    SELECT 1 FROM public.time_activity a JOIN public.time_event_types t ON t.code = a.event_type
    WHERE a.id = NEW.undo_of_id AND a.workspace_id = NEW.workspace_id
      AND a.entity_type = NEW.entity_type AND a.entity_id = NEW.entity_id
      AND t.undoable AND a.redacted_at IS NULL AND NOT a.is_undo
  ) THEN
    RAISE check_violation USING MESSAGE = 'Invalid undo target';
  END IF;

  -- Serialize history for an entity so a concurrent write cannot leave
  -- unredacted content after purge. Entity mutations already lock their row.
  PERFORM pg_advisory_xact_lock(hashtextextended('time_activity:' || NEW.entity_id::text, 0));
  IF EXISTS (
    SELECT 1 FROM public.time_activity a WHERE a.workspace_id = NEW.workspace_id
      AND a.entity_type = NEW.entity_type AND a.entity_id = NEW.entity_id
      AND a.event_type = NEW.entity_type || '.purged'
  ) THEN
    RAISE check_violation USING MESSAGE = 'Cannot append history after purge';
  END IF;

  NEW.quiet := v_only_sort OR (v_event.quiet_in_grace AND EXISTS (
    SELECT 1 FROM public.time_activity a JOIN public.time_event_types t ON t.code = a.event_type
    WHERE a.workspace_id = NEW.workspace_id AND a.entity_type = NEW.entity_type
      AND a.entity_id = NEW.entity_id AND a.actor_member_id = NEW.actor_member_id
      AND t.category = 'create' AND a.occurred_at >= NEW.occurred_at - interval '180 seconds'
  ));
  RETURN NEW;
END;
$$;

CREATE OR REPLACE FUNCTION public.time_queue_activity()
RETURNS trigger LANGUAGE plpgsql SET search_path = '' AS $$
BEGIN
  INSERT INTO public.time_activity_outbox(activity_id, workspace_id) VALUES (NEW.id, NEW.workspace_id);
  RETURN NULL;
END;
$$;

-- The only permitted mutation erases snapshots after a terminal purge
-- event. No fields identifying the original action may be overwritten.
CREATE OR REPLACE FUNCTION public.time_guard_activity()
RETURNS trigger LANGUAGE plpgsql SET search_path = '' AS $$
BEGIN
  IF TG_OP = 'UPDATE' AND pg_trigger_depth() > 1 THEN
    IF OLD.redacted_at IS NULL AND NEW.redacted_at IS NOT NULL AND NEW.changes = '[]' AND NEW.context = '{}'
      AND to_jsonb(OLD) - ARRAY['changes','context','redacted_at']
        = to_jsonb(NEW) - ARRAY['changes','context','redacted_at']
      AND EXISTS (
        SELECT 1 FROM public.time_activity a
        WHERE a.workspace_id = OLD.workspace_id AND a.entity_type = OLD.entity_type
          AND a.entity_id = OLD.entity_id AND a.event_type = OLD.entity_type || '.purged'
          AND a.id <> OLD.id
      ) THEN
      RETURN NEW;
    END IF;
  END IF;
  RAISE insufficient_privilege USING MESSAGE = 'Activity is append-only';
END;
$$;

CREATE OR REPLACE FUNCTION public.time_purge_entity_history()
RETURNS trigger LANGUAGE plpgsql SET search_path = '' AS $$
BEGIN
  UPDATE public.time_activity SET changes = '[]', context = '{}', redacted_at = NEW.occurred_at
  WHERE workspace_id = NEW.workspace_id AND entity_type = NEW.entity_type
    AND entity_id = NEW.entity_id AND id <> NEW.id AND redacted_at IS NULL;
  RETURN NULL;
END;
$$;

REVOKE ALL ON FUNCTION
  public.time_append_activity(uuid,uuid,text,uuid,jsonb,jsonb,integer,uuid,text,uuid),
  public.time_record_catalog_migration(uuid,uuid,bigint), public.time_validate_event_names(),
  public.time_prepare_activity(), public.time_queue_activity(), public.time_guard_activity(),
  public.time_purge_entity_history()
  FROM PUBLIC, anon, authenticated, service_role;
