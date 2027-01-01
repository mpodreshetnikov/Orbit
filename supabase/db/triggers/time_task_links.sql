CREATE OR REPLACE FUNCTION public.time_prepare_label()
RETURNS trigger LANGUAGE plpgsql SET search_path = '' AS $$
BEGIN
  NEW.name := btrim(NEW.name);
  NEW.color := lower(NEW.color);
  IF TG_OP = 'UPDATE' AND (OLD.workspace_id <> NEW.workspace_id OR OLD.team_id IS DISTINCT FROM NEW.team_id
    OR OLD.is_group <> NEW.is_group) THEN
    RAISE check_violation USING MESSAGE = 'Label scope and kind are immutable';
  END IF;
  IF NEW.parent_label_id IS NOT NULL AND (NEW.is_group OR NOT EXISTS (
    SELECT FROM public.time_labels p WHERE p.workspace_id = NEW.workspace_id AND p.id = NEW.parent_label_id
      AND p.is_group AND p.team_id IS NOT DISTINCT FROM NEW.team_id
      AND (p.archived_at IS NULL OR NEW.archived_at IS NOT NULL)
  )) THEN
    RAISE check_violation USING MESSAGE = 'Choose a label group in the same scope';
  END IF;
  IF TG_OP = 'UPDATE' AND NEW IS DISTINCT FROM OLD THEN
    NEW.revision := OLD.revision + 1;
    NEW.updated_at := clock_timestamp();
  END IF;
  RETURN NEW;
END;
$$;

CREATE OR REPLACE FUNCTION public.time_prepare_task_label()
RETURNS trigger LANGUAGE plpgsql SET search_path = '' AS $$
BEGIN
  SELECT l.parent_label_id INTO NEW.parent_label_id FROM public.time_labels l
  JOIN public.time_tasks t ON t.workspace_id = l.workspace_id
  WHERE l.workspace_id = NEW.workspace_id AND l.id = NEW.label_id AND t.id = NEW.task_id
    AND l.archived_at IS NULL AND NOT l.is_group AND (l.team_id IS NULL OR l.team_id = t.team_id);
  IF NOT FOUND THEN RAISE check_violation USING MESSAGE = 'Label is unavailable for this task'; END IF;
  RETURN NEW;
END;
$$;

CREATE OR REPLACE FUNCTION public.time_sync_label_assignments()
RETURNS trigger LANGUAGE plpgsql SET search_path = '' AS $$
BEGIN
  IF TG_OP = 'DELETE' THEN
    PERFORM public.time_detach_unavailable_label(OLD.workspace_id,OLD.id);
    RETURN OLD;
  END IF;
  IF NEW.archived_at IS DISTINCT FROM OLD.archived_at THEN
    IF NEW.archived_at IS NOT NULL THEN
      PERFORM public.time_detach_unavailable_label(NEW.workspace_id,NEW.id);
    END IF;
    IF NEW.is_group THEN
      UPDATE public.time_labels SET archived_at = NEW.archived_at,updated_by = NEW.updated_by
      WHERE workspace_id = NEW.workspace_id AND parent_label_id = NEW.id AND archived_at IS NOT DISTINCT FROM OLD.archived_at;
    END IF;
  END IF;
  IF NEW.parent_label_id IS DISTINCT FROM OLD.parent_label_id THEN
    UPDATE public.time_task_labels SET parent_label_id = NEW.parent_label_id WHERE label_id = NEW.id;
  END IF;
  RETURN NULL;
END;
$$;

CREATE OR REPLACE FUNCTION public.time_publish_label()
RETURNS trigger LANGUAGE plpgsql SET search_path = '' AS $$
DECLARE
  v_label public.time_labels := CASE WHEN TG_OP = 'DELETE' THEN OLD ELSE NEW END;
  v_audience uuid;
  v_event text;
  v_changes jsonb := '[]';
BEGIN
  IF NOT public.time_is_human_actor() OR public.time_current_member(v_label.workspace_id) IS NULL THEN RETURN NULL; END IF;
  v_audience := CASE WHEN public.time_is_team_member(v_label.team_id) THEN v_label.team_id END;
  IF TG_OP = 'INSERT' THEN
    v_event := 'label.created';
  ELSIF TG_OP = 'DELETE' THEN
    v_event := 'label.archived';
    v_changes := jsonb_build_array(jsonb_build_object('field','deleted','from',false,'to',true));
  ELSE
    SELECT coalesce(jsonb_agg(jsonb_build_object('field',f.key,'from',to_jsonb(OLD)->f.key,'to',f.value)),'[]')
      INTO v_changes FROM jsonb_each(to_jsonb(NEW)) f(key,value)
    WHERE f.key IN ('name','color','parent_label_id','archived_at') AND to_jsonb(OLD)->f.key IS DISTINCT FROM f.value;
    IF v_changes = '[]' THEN RETURN NULL; END IF;
    v_event := CASE WHEN NEW.archived_at IS NOT NULL AND OLD.archived_at IS NULL THEN 'label.archived' ELSE 'label.updated' END;
  END IF;
  PERFORM public.time_append_activity(v_label.workspace_id,v_audience,v_event,v_label.id,v_changes,
    jsonb_build_object('title',v_label.name),v_label.revision);
  RETURN NULL;
END;
$$;

CREATE OR REPLACE FUNCTION public.time_remove_previous_team_labels()
RETURNS trigger LANGUAGE plpgsql SET search_path = '' AS $$
DECLARE
  v_removed jsonb;
  v_context record;
BEGIN
  WITH removed AS (
    DELETE FROM public.time_task_labels tl USING public.time_labels l
    WHERE tl.task_id = NEW.id AND l.id = tl.label_id AND l.team_id IS NOT NULL AND l.team_id <> NEW.team_id
    RETURNING tl.label_id
  )
  SELECT jsonb_agg(label_id ORDER BY label_id) INTO v_removed FROM removed;
  IF v_removed IS NOT NULL AND public.time_is_human_actor() AND public.time_is_team_member(OLD.team_id) THEN
    SELECT * INTO v_context FROM public.time_task_activity_group(NEW.id);
    PERFORM public.time_append_activity(NEW.workspace_id,OLD.team_id,'task.updated',NEW.id,
      jsonb_build_array(jsonb_build_object('field','labels','add','[]'::jsonb,'remove',v_removed)),
      jsonb_build_object('title',OLD.title),NEW.revision,
      coalesce(v_context.group_id,gen_random_uuid()),coalesce(v_context.group_kind,'single'),
      CASE WHEN v_context.group_kind = 'undo' THEN
        coalesce(public.time_task_batch_undo_event(NEW.id,'labels'),v_context.undo_of_id) END);
  END IF;
  RETURN NULL;
END;
$$;

CREATE OR REPLACE FUNCTION public.time_prepare_task_relation()
RETURNS trigger LANGUAGE plpgsql SET search_path = '' AS $$
DECLARE v_task_id uuid;
BEGIN
  IF TG_OP = 'DELETE' THEN
    PERFORM public.time_lock_task_relations(OLD.workspace_id);
    RETURN OLD;
  END IF;
  PERFORM public.time_lock_task_relations(NEW.workspace_id);
  IF TG_OP = 'UPDATE' AND (NEW.workspace_id <> OLD.workspace_id OR NEW.type <> OLD.type OR NEW.task_id <> OLD.task_id) THEN
    RAISE check_violation USING MESSAGE = 'Relation source and kind are immutable';
  END IF;
  IF NEW.type = 'related' AND NEW.task_id > NEW.related_task_id THEN
    v_task_id := NEW.task_id;
    NEW.task_id := NEW.related_task_id;
    NEW.related_task_id := v_task_id;
  ELSIF NEW.type = 'duplicate' THEN
    NEW.related_task_id := public.time_task_original(NEW.workspace_id,NEW.related_task_id);
  END IF;
  IF NEW.task_id = NEW.related_task_id THEN RAISE check_violation USING MESSAGE = 'Task cannot link to itself'; END IF;
  IF NEW.type = 'blocks' AND EXISTS (
    WITH RECURSIVE blocked(id) AS (
      SELECT NEW.related_task_id
      UNION
      SELECT r.related_task_id FROM blocked b JOIN public.time_task_relations r ON r.task_id = b.id
      WHERE r.workspace_id = NEW.workspace_id AND r.type = 'blocks' AND r.id <> NEW.id
    )
    SELECT FROM blocked WHERE id = NEW.task_id
  ) THEN
    RAISE check_violation USING MESSAGE = 'Blocking relations cannot form a cycle';
  END IF;
  IF TG_OP = 'UPDATE' THEN NEW.updated_at := clock_timestamp(); END IF;
  RETURN NEW;
END;
$$;

CREATE OR REPLACE FUNCTION public.time_check_duplicate_task_state()
RETURNS trigger LANGUAGE plpgsql SET search_path = '' AS $$
DECLARE
  v_linked boolean;
  v_duplicate boolean;
BEGIN
  IF TG_OP = 'UPDATE' AND NEW.state_id = OLD.state_id AND NEW.team_id = OLD.team_id THEN RETURN NEW; END IF;
  SELECT EXISTS (SELECT FROM public.time_task_relations r WHERE r.task_id = NEW.id AND r.type = 'duplicate') INTO v_linked;
  IF TG_OP = 'UPDATE' AND v_linked AND NEW.team_id <> OLD.team_id AND NEW.state_id = OLD.state_id THEN
    SELECT id INTO NEW.state_id FROM public.time_workflow_states
    WHERE workspace_id = NEW.workspace_id AND team_id = NEW.team_id AND is_duplicate_state;
    IF NOT FOUND THEN RAISE check_violation USING MESSAGE = 'Target team has no duplicate state'; END IF;
  END IF;
  SELECT EXISTS (SELECT FROM public.time_workflow_states s WHERE s.id = NEW.state_id AND s.is_duplicate_state) INTO v_duplicate;
  IF v_linked <> v_duplicate THEN
    RAISE check_violation USING MESSAGE = 'Use the duplicate relation to set or clear duplicate status';
  END IF;
  RETURN NEW;
END;
$$;

CREATE OR REPLACE FUNCTION public.time_sync_duplicate_relation_state()
RETURNS trigger LANGUAGE plpgsql SET search_path = '' AS $$
DECLARE
  v_task public.time_tasks;
  v_state uuid;
  v_actor uuid;
  v_system boolean;
BEGIN
  IF TG_OP = 'INSERT' THEN
    IF NEW.type <> 'duplicate' THEN RETURN NULL; END IF;
    SELECT * INTO v_task FROM public.time_tasks WHERE id = NEW.task_id;
    SELECT id INTO v_state FROM public.time_workflow_states
    WHERE workspace_id = NEW.workspace_id AND team_id = v_task.team_id AND is_duplicate_state;
    IF NOT FOUND THEN RAISE check_violation USING MESSAGE = 'Task team has no duplicate state'; END IF;
    UPDATE public.time_tasks SET state_id = v_state,updated_by = NEW.created_by WHERE id = NEW.task_id;
    -- If an original becomes a duplicate, keep its existing inbound links
    -- attached to the new original without editing those tasks.
    UPDATE public.time_task_relations SET related_task_id = NEW.related_task_id,updated_by = NEW.created_by
    WHERE workspace_id = NEW.workspace_id AND related_task_id = NEW.task_id AND type = 'duplicate';
  ELSE
    IF OLD.type <> 'duplicate' THEN RETURN NULL; END IF;
    SELECT * INTO v_task FROM public.time_tasks WHERE id = OLD.task_id;
    IF NOT FOUND THEN RETURN NULL; END IF;
    v_state := public.time_task_default_state(v_task.workspace_id,v_task.team_id,'unstarted');
    v_actor := public.time_current_member(v_task.workspace_id);
    v_system := NOT (public.time_is_human_actor() AND public.time_has_role(v_task.workspace_id,'member')
      AND public.time_is_team_member(v_task.team_id) AND EXISTS (
        SELECT FROM public.time_teams WHERE id = v_task.team_id AND archived_at IS NULL));
    IF v_system THEN
      INSERT INTO public.time_task_duplicate_resets (task_id,workspace_id,state_id) VALUES (v_task.id,v_task.workspace_id,v_state);
    END IF;
    UPDATE public.time_tasks SET state_id = v_state,updated_by = CASE WHEN NOT v_system THEN v_actor END WHERE id = v_task.id;
    IF v_system THEN DELETE FROM public.time_task_duplicate_resets WHERE task_id = v_task.id; END IF;
  END IF;
  RETURN NULL;
END;
$$;

REVOKE ALL ON FUNCTION public.time_prepare_label(),public.time_prepare_task_label(),public.time_sync_label_assignments(),
  public.time_publish_label(),public.time_remove_previous_team_labels(),public.time_prepare_task_relation(),
  public.time_check_duplicate_task_state(),public.time_sync_duplicate_relation_state() FROM PUBLIC,anon,authenticated,service_role;

CREATE OR REPLACE TRIGGER time_label_prepare BEFORE INSERT OR UPDATE ON public.time_labels
  FOR EACH ROW EXECUTE FUNCTION public.time_prepare_label();
CREATE OR REPLACE TRIGGER time_label_assignments AFTER UPDATE OF archived_at,parent_label_id ON public.time_labels
  FOR EACH ROW EXECUTE FUNCTION public.time_sync_label_assignments();
CREATE OR REPLACE TRIGGER time_label_remove_assignments BEFORE DELETE ON public.time_labels
  FOR EACH ROW EXECUTE FUNCTION public.time_sync_label_assignments();
CREATE OR REPLACE TRIGGER time_label_publish AFTER INSERT OR UPDATE OR DELETE ON public.time_labels
  FOR EACH ROW EXECUTE FUNCTION public.time_publish_label();
CREATE OR REPLACE TRIGGER time_task_label_prepare BEFORE INSERT OR UPDATE ON public.time_task_labels
  FOR EACH ROW EXECUTE FUNCTION public.time_prepare_task_label();
CREATE OR REPLACE TRIGGER time_task_remove_old_team_labels AFTER UPDATE OF team_id ON public.time_tasks
  FOR EACH ROW WHEN (OLD.team_id <> NEW.team_id) EXECUTE FUNCTION public.time_remove_previous_team_labels();
CREATE OR REPLACE TRIGGER time_task_relation_prepare BEFORE INSERT OR UPDATE OR DELETE ON public.time_task_relations
  FOR EACH ROW EXECUTE FUNCTION public.time_prepare_task_relation();
CREATE OR REPLACE TRIGGER time_task_relation_duplicate AFTER INSERT OR DELETE ON public.time_task_relations
  FOR EACH ROW EXECUTE FUNCTION public.time_sync_duplicate_relation_state();
CREATE OR REPLACE TRIGGER time_task_links_prepare_state BEFORE INSERT OR UPDATE OF state_id,team_id ON public.time_tasks
  FOR EACH ROW EXECUTE FUNCTION public.time_check_duplicate_task_state();
