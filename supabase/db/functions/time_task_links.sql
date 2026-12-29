CREATE OR REPLACE FUNCTION public.time_can_read_label(p_label_id uuid)
RETURNS boolean LANGUAGE sql STABLE SECURITY DEFINER SET search_path = '' AS $$
  SELECT EXISTS (SELECT FROM public.time_labels l WHERE l.id = p_label_id AND (
    (l.team_id IS NULL AND public.time_is_member(l.workspace_id)) OR public.time_is_team_member(l.team_id)));
$$;

CREATE OR REPLACE FUNCTION public.time_can_read_live_task(p_task_id uuid)
RETURNS boolean LANGUAGE sql STABLE SECURITY DEFINER SET search_path = '' AS $$
  SELECT EXISTS (SELECT FROM public.time_tasks t
    WHERE t.id = p_task_id AND t.deleted_at IS NULL AND public.time_is_team_member(t.team_id));
$$;

CREATE OR REPLACE FUNCTION public.time_require_label_scope(p_workspace_id uuid,p_team_id uuid)
RETURNS void LANGUAGE plpgsql SET search_path = '' AS $$
BEGIN
  IF p_team_id IS NULL THEN
    IF public.time_has_role(p_workspace_id,'admin') THEN RETURN; END IF;
  ELSIF EXISTS (SELECT FROM public.time_teams t WHERE t.workspace_id = p_workspace_id AND t.id = p_team_id
    AND t.archived_at IS NULL AND (NOT t.is_private OR public.time_is_team_member(t.id))
    AND public.time_can_manage_team(t.id)) THEN
    RETURN;
  END IF;
  RAISE insufficient_privilege USING MESSAGE = 'Forbidden';
END;
$$;

CREATE OR REPLACE FUNCTION public.time_label_for_update(p_workspace_id uuid,p_label_id uuid,p_expected_revision integer)
RETURNS public.time_labels LANGUAGE plpgsql SET search_path = '' AS $$
DECLARE v_label public.time_labels;
BEGIN
  SELECT * INTO v_label FROM public.time_labels WHERE workspace_id = p_workspace_id AND id = p_label_id FOR UPDATE;
  IF NOT FOUND THEN RAISE insufficient_privilege USING MESSAGE = 'Forbidden'; END IF;
  PERFORM public.time_require_label_scope(p_workspace_id,v_label.team_id);
  IF v_label.revision IS DISTINCT FROM p_expected_revision THEN
    RAISE SQLSTATE 'PT409' USING MESSAGE = 'stale_revision';
  END IF;
  RETURN v_label;
END;
$$;

CREATE OR REPLACE FUNCTION public.time_create_label(p_workspace_id uuid,p_name text,p_color text,
  p_team_id uuid DEFAULT NULL,p_parent_label_id uuid DEFAULT NULL,p_is_group boolean DEFAULT false)
RETURNS uuid LANGUAGE plpgsql SECURITY DEFINER SET search_path = '' AS $$
DECLARE
  v_actor uuid := public.time_lock_actor(p_workspace_id,'member');
  v_id uuid;
BEGIN
  PERFORM public.time_require_label_scope(p_workspace_id,p_team_id);
  INSERT INTO public.time_labels (workspace_id,team_id,parent_label_id,name,color,is_group,created_by,updated_by)
  VALUES (p_workspace_id,p_team_id,p_parent_label_id,p_name,p_color,p_is_group,v_actor,v_actor) RETURNING id INTO v_id;
  RETURN v_id;
END;
$$;

CREATE OR REPLACE FUNCTION public.time_update_label(p_workspace_id uuid,p_label_id uuid,p_expected_revision integer,p_patch jsonb)
RETURNS void LANGUAGE plpgsql SECURITY DEFINER SET search_path = '' AS $$
DECLARE
  v_actor uuid := public.time_lock_actor(p_workspace_id,'member');
  v_label public.time_labels := public.time_label_for_update(p_workspace_id,p_label_id,p_expected_revision);
  v_after public.time_labels;
BEGIN
  IF jsonb_typeof(p_patch) IS DISTINCT FROM 'object' OR p_patch - ARRAY['name','color','parent_label_id','archived'] <> '{}' THEN
    RAISE invalid_parameter_value USING MESSAGE = 'Invalid label fields';
  END IF;
  IF EXISTS (SELECT FROM jsonb_each(p_patch) f(key,value) WHERE CASE key
    WHEN 'archived' THEN jsonb_typeof(value) <> 'boolean'
    WHEN 'parent_label_id' THEN jsonb_typeof(value) NOT IN ('string','null')
    ELSE jsonb_typeof(value) <> 'string' END) THEN
    RAISE invalid_parameter_value USING MESSAGE = 'Invalid label field value';
  END IF;
  v_after := jsonb_populate_record(v_label,p_patch - 'archived');
  IF p_patch ? 'archived' THEN
    v_after.archived_at := CASE WHEN (p_patch->>'archived')::boolean THEN coalesce(v_label.archived_at,clock_timestamp()) END;
  END IF;
  IF v_after IS NOT DISTINCT FROM v_label THEN RETURN; END IF;
  UPDATE public.time_labels SET name = v_after.name,color = v_after.color,parent_label_id = v_after.parent_label_id,
    archived_at = v_after.archived_at,updated_by = v_actor
  WHERE workspace_id = p_workspace_id AND id = p_label_id;
END;
$$;

CREATE OR REPLACE FUNCTION public.time_delete_label(p_workspace_id uuid,p_label_id uuid,p_expected_revision integer)
RETURNS void LANGUAGE plpgsql SECURITY DEFINER SET search_path = '' AS $$
BEGIN
  PERFORM public.time_lock_actor(p_workspace_id,'member');
  PERFORM public.time_label_for_update(p_workspace_id,p_label_id,p_expected_revision);
  DELETE FROM public.time_labels WHERE workspace_id = p_workspace_id AND id = p_label_id;
END;
$$;

CREATE OR REPLACE FUNCTION public.time_record_task_link_change(p_task public.time_tasks,p_actor uuid,p_field text,
  p_add jsonb,p_remove jsonb,p_counterparty uuid DEFAULT NULL)
RETURNS void LANGUAGE plpgsql SET search_path = '' AS $$
DECLARE
  v_revision integer;
  v_context record;
BEGIN
  -- Duplicate state changes may have advanced the revision already.
  UPDATE public.time_tasks SET revision = revision + 1,updated_by = p_actor
  WHERE id = p_task.id AND revision = p_task.revision RETURNING revision INTO v_revision;
  IF NOT FOUND THEN SELECT revision INTO v_revision FROM public.time_tasks WHERE id = p_task.id; END IF;
  SELECT * INTO v_context FROM public.time_task_activity_group(p_task.id);
  PERFORM public.time_append_activity(p_task.workspace_id,p_task.team_id,'task.updated',p_task.id,
    jsonb_build_array(jsonb_build_object('field',p_field,'add',p_add,'remove',p_remove)),
    jsonb_strip_nulls(jsonb_build_object('title',p_task.title,'related_task_id',p_counterparty)),v_revision,
    coalesce(v_context.group_id,gen_random_uuid()),coalesce(v_context.group_kind,'single'),
    CASE WHEN v_context.group_kind = 'undo' THEN
      coalesce(public.time_task_batch_undo_event(p_task.id,p_field),v_context.undo_of_id) END);
END;
$$;

CREATE OR REPLACE FUNCTION public.time_set_task_label(p_workspace_id uuid,p_task_id uuid,p_expected_revision integer,
  p_label_id uuid,p_assigned boolean)
RETURNS void LANGUAGE plpgsql SECURITY DEFINER SET search_path = '' AS $$
DECLARE
  v_actor uuid := public.time_lock_actor(p_workspace_id,'member');
  v_task public.time_tasks := public.time_get_task_for_update(p_workspace_id,p_task_id,p_expected_revision);
  v_label public.time_labels;
BEGIN
  IF p_assigned IS NULL THEN RAISE invalid_parameter_value USING MESSAGE = 'Assignment choice is required'; END IF;
  SELECT * INTO v_label FROM public.time_labels WHERE workspace_id = p_workspace_id AND id = p_label_id
    AND (team_id IS NULL OR team_id = v_task.team_id);
  IF NOT FOUND THEN RAISE insufficient_privilege USING MESSAGE = 'Forbidden'; END IF;
  IF p_assigned THEN
    IF v_label.is_group OR v_label.archived_at IS NOT NULL THEN
      RAISE check_violation USING MESSAGE = 'Only active individual labels can be assigned';
    END IF;
    IF EXISTS (SELECT FROM public.time_task_labels
      WHERE task_id = p_task_id AND parent_label_id = v_label.parent_label_id AND label_id <> p_label_id) THEN
      RAISE check_violation USING MESSAGE = 'A task can use only one label from each group';
    END IF;
    INSERT INTO public.time_task_labels (workspace_id,task_id,label_id,created_by)
    VALUES (p_workspace_id,p_task_id,p_label_id,v_actor) ON CONFLICT (task_id,label_id) DO NOTHING;
  ELSE
    DELETE FROM public.time_task_labels WHERE workspace_id = p_workspace_id AND task_id = p_task_id AND label_id = p_label_id;
  END IF;
  IF NOT FOUND THEN RETURN; END IF;
  PERFORM public.time_record_task_link_change(v_task,v_actor,'labels',
    CASE WHEN p_assigned THEN jsonb_build_array(p_label_id) ELSE '[]'::jsonb END,
    CASE WHEN NOT p_assigned THEN jsonb_build_array(p_label_id) ELSE '[]'::jsonb END);
END;
$$;

CREATE OR REPLACE FUNCTION public.time_lock_task_relations(p_workspace_id uuid)
RETURNS void LANGUAGE sql SET search_path = '' AS $$
  INSERT INTO public.time_task_relation_locks(workspace_id) VALUES (p_workspace_id)
  ON CONFLICT (workspace_id) DO UPDATE SET workspace_id = excluded.workspace_id;
$$;

CREATE OR REPLACE FUNCTION public.time_relation_task(p_workspace_id uuid,p_task_id uuid)
RETURNS public.time_tasks LANGUAGE plpgsql SET search_path = '' AS $$
DECLARE v_task public.time_tasks;
BEGIN
  SELECT * INTO v_task FROM public.time_tasks WHERE workspace_id = p_workspace_id AND id = p_task_id AND deleted_at IS NULL FOR UPDATE;
  IF NOT FOUND THEN RAISE insufficient_privilege USING MESSAGE = 'Forbidden'; END IF;
  PERFORM public.time_require_task_team(p_workspace_id,v_task.team_id);
  RETURN v_task;
END;
$$;

CREATE OR REPLACE FUNCTION public.time_task_original(p_workspace_id uuid,p_task_id uuid)
RETURNS uuid LANGUAGE sql STABLE SET search_path = '' AS $$
  WITH RECURSIVE originals(id,depth) AS (
    SELECT p_task_id,0
    UNION ALL
    SELECT r.related_task_id,o.depth + 1 FROM originals o JOIN public.time_task_relations r ON r.task_id = o.id
    WHERE r.workspace_id = p_workspace_id AND r.type = 'duplicate'
  ) CYCLE id SET is_cycle USING path
  SELECT o.id FROM originals o WHERE NOT o.is_cycle ORDER BY o.depth DESC LIMIT 1;
$$;

CREATE OR REPLACE FUNCTION public.time_task_system_change(p_before jsonb,p_after jsonb)
RETURNS boolean LANGUAGE sql STABLE SET search_path = '' AS $$
  SELECT (p_before - ARRAY['state_id','updated_by','updated_at','revision','started_at','completed_at','canceled_at']
      = p_after - ARRAY['state_id','updated_by','updated_at','revision','started_at','completed_at','canceled_at']
    AND EXISTS (SELECT FROM public.time_task_duplicate_resets r WHERE r.task_id = (p_before->>'id')::uuid
      AND r.workspace_id = (p_before->>'workspace_id')::uuid AND r.state_id = (p_after->>'state_id')::uuid))
    OR (p_before - ARRAY['updated_by','updated_at','revision'] = p_after - ARRAY['updated_by','updated_at','revision']
      AND EXISTS (SELECT FROM public.time_task_label_detachments r WHERE r.task_id = (p_before->>'id')::uuid
        AND r.workspace_id = (p_before->>'workspace_id')::uuid));
$$;

CREATE OR REPLACE FUNCTION public.time_task_activity_group(p_task_id uuid)
RETURNS TABLE(group_id uuid,group_kind text,undo_of_id uuid)
LANGUAGE sql STABLE SET search_path = '' AS $$
  SELECT c.group_id,c.group_kind,c.undo_of_id FROM public.time_task_activity_contexts c WHERE c.task_id = p_task_id;
$$;

CREATE OR REPLACE FUNCTION public.time_detach_unavailable_label(p_workspace_id uuid,p_label_id uuid)
RETURNS void LANGUAGE plpgsql SET search_path = '' AS $$
DECLARE
  v_actor uuid := public.time_current_member(p_workspace_id);
  v_task public.time_tasks;
  v_changes jsonb := jsonb_build_array(jsonb_build_object('field','labels','add','[]'::jsonb,'remove',jsonb_build_array(p_label_id)));
  v_revision integer;
BEGIN
  FOR v_task IN
    WITH detached AS (DELETE FROM public.time_task_labels WHERE workspace_id = p_workspace_id AND label_id = p_label_id
      RETURNING task_id)
    SELECT t.* FROM detached d JOIN public.time_tasks t ON t.id = d.task_id
  LOOP
    IF v_actor IS NOT NULL AND public.time_is_human_actor() AND public.time_is_team_member(v_task.team_id)
      AND EXISTS (SELECT FROM public.time_teams WHERE id = v_task.team_id AND archived_at IS NULL) THEN
      PERFORM public.time_record_task_link_change(v_task,v_actor,'labels','[]',jsonb_build_array(p_label_id));
    ELSE
      INSERT INTO public.time_task_label_detachments (task_id,workspace_id) VALUES (v_task.id,p_workspace_id);
      UPDATE public.time_tasks SET revision = revision + 1,updated_by = NULL WHERE id = v_task.id RETURNING revision INTO v_revision;
      DELETE FROM public.time_task_label_detachments WHERE task_id = v_task.id;
      INSERT INTO public.time_activity (workspace_id,team_id,event_type,entity_id,actor_kind,via,
        system_reason,group_kind,changes,context,revision_after)
      VALUES (p_workspace_id,v_task.team_id,'task.updated',v_task.id,'system','db','label_unavailable','system_run',
        v_changes,jsonb_build_object('title',v_task.title),v_revision);
    END IF;
  END LOOP;
END;
$$;

CREATE OR REPLACE FUNCTION public.time_add_task_relation(p_workspace_id uuid,p_task_id uuid,p_expected_revision integer,
  p_related_task_id uuid,p_type text)
RETURNS uuid LANGUAGE plpgsql SECURITY DEFINER SET search_path = '' AS $$
DECLARE
  v_actor uuid := public.time_lock_actor(p_workspace_id,'member');
  v_task public.time_tasks := public.time_get_task_for_update(p_workspace_id,p_task_id,p_expected_revision);
  v_related public.time_tasks := public.time_relation_task(p_workspace_id,p_related_task_id);
  v_relation public.time_task_relations;
  v_task_id uuid := p_task_id;
  v_related_id uuid := p_related_task_id;
BEGIN
  IF p_type IS NULL OR p_type NOT IN ('blocks','related','duplicate') THEN
    RAISE invalid_parameter_value USING MESSAGE = 'Unknown task relation type';
  END IF;
  PERFORM public.time_lock_task_relations(p_workspace_id);
  IF p_type = 'duplicate' THEN
    v_related_id := public.time_task_original(p_workspace_id,p_related_task_id);
    IF v_related_id <> p_related_task_id THEN v_related := public.time_relation_task(p_workspace_id,v_related_id); END IF;
  ELSIF p_type = 'related' THEN
    v_task_id := least(p_task_id,p_related_task_id);
    v_related_id := greatest(p_task_id,p_related_task_id);
  END IF;
  IF v_task_id = v_related_id THEN RAISE check_violation USING MESSAGE = 'Task cannot link to itself'; END IF;
  SELECT * INTO v_relation FROM public.time_task_relations
    WHERE task_id = v_task_id AND related_task_id = v_related_id AND type = p_type;
  IF FOUND THEN RETURN v_relation.id; END IF;
  IF p_type = 'duplicate' AND EXISTS (SELECT FROM public.time_task_relations WHERE task_id = p_task_id AND type = 'duplicate') THEN
    RAISE check_violation USING MESSAGE = 'Remove the existing duplicate relation first';
  END IF;
  INSERT INTO public.time_task_relations (workspace_id,task_id,related_task_id,type,created_by,updated_by)
  VALUES (p_workspace_id,v_task_id,v_related_id,p_type,v_actor,v_actor) RETURNING * INTO v_relation;
  PERFORM public.time_record_task_link_change(v_task,v_actor,'relations',jsonb_build_array(v_relation.id),'[]',v_related.id);
  PERFORM public.time_record_task_link_change(v_related,v_actor,'relations',jsonb_build_array(v_relation.id),'[]',v_task.id);
  RETURN v_relation.id;
END;
$$;

CREATE OR REPLACE FUNCTION public.time_remove_task_relation(p_workspace_id uuid,p_task_id uuid,p_expected_revision integer,p_relation_id uuid)
RETURNS void LANGUAGE plpgsql SECURITY DEFINER SET search_path = '' AS $$
DECLARE
  v_actor uuid := public.time_lock_actor(p_workspace_id,'member');
  v_task public.time_tasks := public.time_get_task_for_update(p_workspace_id,p_task_id,p_expected_revision);
  v_related public.time_tasks;
  v_relation public.time_task_relations;
BEGIN
  SELECT * INTO v_relation FROM public.time_task_relations WHERE workspace_id = p_workspace_id AND id = p_relation_id
    AND (task_id = p_task_id OR related_task_id = p_task_id);
  IF NOT FOUND THEN RAISE insufficient_privilege USING MESSAGE = 'Forbidden'; END IF;
  v_related := public.time_relation_task(p_workspace_id,
    CASE WHEN v_relation.task_id = p_task_id THEN v_relation.related_task_id ELSE v_relation.task_id END);
  PERFORM public.time_lock_task_relations(p_workspace_id);
  DELETE FROM public.time_task_relations WHERE id = p_relation_id;
  IF NOT FOUND THEN RETURN; END IF;
  PERFORM public.time_record_task_link_change(v_task,v_actor,'relations','[]',jsonb_build_array(p_relation_id),v_related.id);
  PERFORM public.time_record_task_link_change(v_related,v_actor,'relations','[]',jsonb_build_array(p_relation_id),v_task.id);
END;
$$;

REVOKE ALL ON FUNCTION public.time_can_read_label(uuid),public.time_can_read_live_task(uuid),
  public.time_require_label_scope(uuid,uuid),public.time_label_for_update(uuid,uuid,integer),
  public.time_create_label(uuid,text,text,uuid,uuid,boolean),public.time_update_label(uuid,uuid,integer,jsonb),
  public.time_delete_label(uuid,uuid,integer),public.time_set_task_label(uuid,uuid,integer,uuid,boolean),
  public.time_record_task_link_change(public.time_tasks,uuid,text,jsonb,jsonb,uuid),public.time_lock_task_relations(uuid),
  public.time_relation_task(uuid,uuid),public.time_task_original(uuid,uuid),public.time_task_system_change(jsonb,jsonb),
  public.time_task_activity_group(uuid),
  public.time_add_task_relation(uuid,uuid,integer,uuid,text),public.time_remove_task_relation(uuid,uuid,integer,uuid),
  public.time_detach_unavailable_label(uuid,uuid)
  FROM PUBLIC,anon,authenticated,service_role;
GRANT EXECUTE ON FUNCTION public.time_can_read_label(uuid),public.time_can_read_live_task(uuid),
  public.time_create_label(uuid,text,text,uuid,uuid,boolean),public.time_update_label(uuid,uuid,integer,jsonb),
  public.time_delete_label(uuid,uuid,integer),public.time_set_task_label(uuid,uuid,integer,uuid,boolean),
  public.time_add_task_relation(uuid,uuid,integer,uuid,text),public.time_remove_task_relation(uuid,uuid,integer,uuid)
  TO authenticated;
