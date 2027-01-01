CREATE OR REPLACE FUNCTION public.time_prepare_task_workflow()
RETURNS trigger LANGUAGE plpgsql SET search_path = '' AS $$
DECLARE
  v_old_type text;
  v_type text;
  v_triage boolean;
  v_allocate boolean;
  v_binding_changed boolean;
  v_map_state boolean := false;
  v_at timestamptz := clock_timestamp();
  v_previous_number integer;
  v_system_change boolean := TG_OP = 'UPDATE' AND public.time_task_system_change(to_jsonb(OLD),to_jsonb(NEW));
BEGIN
  -- Catalog RPCs run with elevated table privileges. Check the actual task
  -- team on every affected row, independently of access to the project.
  IF auth.uid() IS NOT NULL AND NOT v_system_change THEN
    IF TG_OP = 'INSERT' THEN
      IF NOT public.time_is_human_actor() OR NOT public.time_has_role(NEW.workspace_id, 'member') THEN
        RAISE insufficient_privilege USING MESSAGE = 'Forbidden';
      END IF;
      PERFORM public.time_require_task_team(NEW.workspace_id, NEW.team_id);
    ELSE
      IF NOT public.time_is_human_actor()
        OR NOT public.time_has_role(OLD.workspace_id, CASE WHEN TG_OP = 'DELETE' THEN 'admin' ELSE 'member' END) THEN
        RAISE insufficient_privilege USING MESSAGE = 'Forbidden';
      END IF;
      PERFORM public.time_require_task_team(OLD.workspace_id, OLD.team_id);
      IF TG_OP = 'UPDATE' AND NEW.team_id IS DISTINCT FROM OLD.team_id THEN
        PERFORM public.time_require_task_team(NEW.workspace_id, NEW.team_id);
      END IF;
    END IF;
  END IF;
  IF TG_OP = 'DELETE' THEN RETURN OLD; END IF;

  IF TG_OP = 'INSERT' THEN
    v_allocate := true;
    v_binding_changed := true;
    NEW.state_id := coalesce(NEW.state_id, public.time_task_default_state(NEW.workspace_id, NEW.team_id, 'unstarted'));
  ELSE
    IF NEW.workspace_id IS DISTINCT FROM OLD.workspace_id OR NEW.id IS DISTINCT FROM OLD.id
      OR NEW.number IS DISTINCT FROM OLD.number THEN
      RAISE check_violation USING MESSAGE = 'Task identity is immutable';
    END IF;
    v_allocate := NEW.team_id IS DISTINCT FROM OLD.team_id;
    v_binding_changed := v_allocate OR NEW.project_id IS DISTINCT FROM OLD.project_id
      OR NEW.direction_id IS DISTINCT FROM OLD.direction_id
      OR (OLD.deleted_at IS NOT NULL AND NEW.deleted_at IS NULL);
    SELECT type INTO v_old_type FROM public.time_workflow_states WHERE id = OLD.state_id;
    IF v_allocate AND NEW.state_id = OLD.state_id THEN
      v_map_state := true;
      NEW.state_id := coalesce(public.time_task_default_state(NEW.workspace_id, NEW.team_id, v_old_type),
        public.time_task_default_state(NEW.workspace_id, NEW.team_id, 'unstarted'));
    END IF;
  END IF;

  SELECT s.type, g.triage_enabled INTO v_type, v_triage FROM public.time_workflow_states s
  JOIN public.time_teams g ON g.id = s.team_id
  WHERE s.workspace_id = NEW.workspace_id AND s.team_id = NEW.team_id AND s.id = NEW.state_id;
  IF NOT FOUND THEN RAISE foreign_key_violation USING MESSAGE = 'Task state must belong to its team'; END IF;
  IF v_type = 'triage' AND NOT v_triage AND (v_allocate OR v_old_type IS DISTINCT FROM v_type) THEN
    IF v_map_state THEN
      NEW.state_id := public.time_task_default_state(NEW.workspace_id, NEW.team_id, 'unstarted');
      v_type := 'unstarted';
    ELSE
      RAISE check_violation USING MESSAGE = 'Triage is disabled for this team';
    END IF;
  END IF;

  IF v_binding_changed AND NEW.project_id IS NOT NULL AND NOT EXISTS (
    SELECT FROM public.time_project_teams p WHERE p.workspace_id = NEW.workspace_id
      AND p.project_id = NEW.project_id AND p.team_id = NEW.team_id
  ) THEN
    RAISE check_violation USING MESSAGE = 'Task team must participate in the project';
  END IF;
  IF v_allocate THEN
    IF TG_OP = 'UPDATE' THEN
      v_previous_number := (public.time_task_batch_undo_fields(NEW.id)->>'number')::integer;
    END IF;
    IF v_previous_number IS NULL THEN
      UPDATE public.time_teams SET next_task_number = next_task_number + 1
      WHERE workspace_id = NEW.workspace_id AND id = NEW.team_id RETURNING next_task_number - 1 INTO NEW.number;
    ELSE
      IF NOT EXISTS (SELECT FROM public.time_task_identifiers i
        WHERE i.workspace_id = NEW.workspace_id AND i.team_id = NEW.team_id AND i.number = v_previous_number
          AND i.task_id = NEW.id AND NOT i.is_current) THEN
        RAISE check_violation USING MESSAGE = 'Former task identifier is unavailable';
      END IF;
      NEW.number := v_previous_number;
    END IF;
  END IF;

  NEW.started_at := CASE WHEN TG_OP = 'UPDATE' THEN OLD.started_at END;
  IF v_type = 'started' THEN NEW.started_at := coalesce(NEW.started_at, v_at); END IF;
  NEW.completed_at := CASE WHEN v_type = 'completed' THEN
    CASE WHEN v_old_type = v_type THEN OLD.completed_at ELSE v_at END END;
  NEW.canceled_at := CASE WHEN v_type = 'canceled' THEN
    CASE WHEN v_old_type = v_type THEN OLD.canceled_at ELSE v_at END END;
  IF TG_OP = 'UPDATE' AND NEW IS DISTINCT FROM OLD THEN
    NEW.revision := OLD.revision + 1;
    NEW.updated_at := v_at;
  END IF;
  RETURN NEW;
END;
$$;

CREATE OR REPLACE FUNCTION public.time_save_task_identifier()
RETURNS trigger LANGUAGE plpgsql SET search_path = '' AS $$
BEGIN
  IF TG_OP = 'UPDATE' AND NEW.team_id = OLD.team_id THEN RETURN NULL; END IF;
  UPDATE public.time_task_identifiers SET is_current = false WHERE task_id = NEW.id AND is_current;
  INSERT INTO public.time_task_identifiers (workspace_id,team_id,number,task_id,identifier)
  SELECT NEW.workspace_id,NEW.team_id,NEW.number,NEW.id,g.key || '-' || NEW.number
  FROM public.time_teams g WHERE g.id = NEW.team_id
  ON CONFLICT (team_id,number) DO UPDATE SET is_current = true,identifier = excluded.identifier
  WHERE public.time_task_identifiers.task_id = excluded.task_id;
  IF NOT FOUND THEN RAISE unique_violation USING MESSAGE = 'Task identifier already allocated'; END IF;
  RETURN NULL;
END;
$$;

CREATE OR REPLACE FUNCTION public.time_refresh_task_identifiers()
RETURNS trigger LANGUAGE plpgsql SET search_path = '' AS $$
BEGIN
  UPDATE public.time_task_identifiers SET identifier = NEW.key || '-' || number
  WHERE team_id = NEW.id AND is_current;
  RETURN NULL;
END;
$$;

CREATE OR REPLACE FUNCTION public.time_publish_task_change()
RETURNS trigger LANGUAGE plpgsql SET search_path = '' AS $$
DECLARE
  v_actor uuid := public.time_current_member(NEW.workspace_id);
  v_context jsonb;
  v_changes jsonb := '[]';
  v_before jsonb;
  v_code text;
  v_old_type text;
  v_type text;
  v_group uuid := gen_random_uuid();
  v_moved boolean := false;
  v_audience_team uuid := NEW.team_id;
  v_state_changes jsonb;
  v_group_kind text := 'single';
  v_undo_of_id uuid;
  v_system_change boolean := TG_OP = 'UPDATE' AND public.time_task_system_change(to_jsonb(OLD),to_jsonb(NEW));
BEGIN
  -- Recurrence generation supplies its own system task.created event.
  IF TG_OP = 'INSERT' AND NEW.source_series_id IS NOT NULL AND NEW.created_by IS NULL THEN RETURN NULL; END IF;
  IF NOT v_system_change AND (v_actor IS NULL OR NOT public.time_is_human_actor()) THEN RETURN NULL; END IF;
  SELECT g.group_id,g.group_kind,g.undo_of_id INTO v_group,v_group_kind,v_undo_of_id
  FROM public.time_task_activity_group(NEW.id) g;
  IF NOT FOUND THEN v_group := gen_random_uuid(); v_group_kind := 'single'; END IF;
  SELECT jsonb_build_object('title',NEW.title,'identifier',g.key || '-' || NEW.number) INTO v_context
    FROM public.time_teams g WHERE g.id = NEW.team_id;
  IF TG_OP = 'INSERT' THEN
    v_code := 'task.created';
  ELSE
    v_before := to_jsonb(OLD);
    SELECT coalesce(jsonb_agg(jsonb_build_object('field',f.key,'from',v_before->f.key,'to',f.value)
      ORDER BY f.key), '[]'::jsonb) INTO v_changes
    FROM jsonb_each(to_jsonb(NEW)) f(key,value)
    WHERE f.key = ANY(ARRAY['title','description','state_id','team_id','number','project_id','direction_id',
      'parent_task_id','assignee_member_id','delegate_member_id','priority','estimate','due_date','sort_order',
      'color_index','milestone_id','cycle_id','archived_at','deleted_at','started_at','completed_at','canceled_at',
      'is_unplanned','unplanned_on'])
      AND v_before->f.key IS DISTINCT FROM f.value;
    IF v_changes = '[]' THEN RETURN NULL; END IF;
    IF NEW.state_id IS DISTINCT FROM OLD.state_id THEN
      SELECT type INTO v_old_type FROM public.time_workflow_states WHERE id = OLD.state_id;
      SELECT type INTO v_type FROM public.time_workflow_states WHERE id = NEW.state_id;
    END IF;
    v_moved := NEW.team_id <> OLD.team_id OR NEW.project_id IS DISTINCT FROM OLD.project_id
      OR NEW.direction_id IS DISTINCT FROM OLD.direction_id
      OR to_jsonb(NEW)->'parent_task_id' IS DISTINCT FROM v_before->'parent_task_id';
    v_code := CASE WHEN NEW.deleted_at IS DISTINCT FROM OLD.deleted_at THEN
        CASE WHEN NEW.deleted_at IS NULL THEN 'task.restored' ELSE 'task.trashed' END
      WHEN v_moved THEN 'task.moved' ELSE 'task.updated' END;
    IF NEW.team_id <> OLD.team_id THEN
      -- Undo needs the old links, but they must stay behind the source
      -- team's audience boundary after the task has moved.
      v_audience_team := OLD.team_id;
    END IF;
  END IF;
  IF v_type IS DISTINCT FROM v_old_type THEN
    v_state_changes := jsonb_build_array(jsonb_build_object('field','state_type','from',v_old_type,'to',v_type));
    IF v_audience_team = NEW.team_id THEN v_state_changes := v_changes || v_state_changes; END IF;
    IF v_system_change THEN
      INSERT INTO public.time_activity (workspace_id,team_id,event_type,entity_id,actor_kind,via,
        system_reason,group_kind,changes,context,revision_after)
      VALUES (NEW.workspace_id,NEW.team_id,'task.state_type_changed',NEW.id,'system','db',
        'duplicate_original_unavailable','system_run',v_state_changes,v_context,NEW.revision);
    ELSE
      PERFORM public.time_append_activity(NEW.workspace_id,NEW.team_id,'task.state_type_changed',NEW.id,
        v_state_changes,v_context,NEW.revision,v_group,v_group_kind,
        CASE WHEN v_group_kind = 'undo' THEN
          coalesce(public.time_task_batch_undo_event(NEW.id,'state'),v_undo_of_id) END);
    END IF;
    IF v_code = 'task.updated' THEN RETURN NULL; END IF;
  END IF;
  PERFORM public.time_append_activity(NEW.workspace_id,v_audience_team,v_code,NEW.id,v_changes,v_context,NEW.revision,
    v_group,v_group_kind,CASE WHEN v_group_kind = 'undo' THEN
      coalesce(public.time_task_batch_undo_event(NEW.id,'row'),v_undo_of_id) END);
  RETURN NULL;
END;
$$;

REVOKE ALL ON FUNCTION public.time_prepare_task_workflow(),public.time_save_task_identifier(),
  public.time_refresh_task_identifiers(),public.time_publish_task_change() FROM PUBLIC,anon,authenticated,service_role;

DROP TRIGGER IF EXISTS time_guard_legacy_project_task_scope ON public.time_tasks;
CREATE OR REPLACE TRIGGER time_task_prepare_workflow BEFORE INSERT OR UPDATE OR DELETE ON public.time_tasks
  FOR EACH ROW EXECUTE FUNCTION public.time_prepare_task_workflow();
CREATE OR REPLACE TRIGGER time_task_register_identifier AFTER INSERT OR UPDATE OF team_id ON public.time_tasks
  FOR EACH ROW EXECUTE FUNCTION public.time_save_task_identifier();
CREATE OR REPLACE TRIGGER time_team_refresh_task_identifiers AFTER UPDATE OF key ON public.time_teams
  FOR EACH ROW WHEN (OLD.key IS DISTINCT FROM NEW.key) EXECUTE FUNCTION public.time_refresh_task_identifiers();
CREATE OR REPLACE TRIGGER time_task_publish_change AFTER INSERT OR UPDATE ON public.time_tasks
  FOR EACH ROW EXECUTE FUNCTION public.time_publish_task_change();
