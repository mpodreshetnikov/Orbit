CREATE OR REPLACE FUNCTION public.time_task_batch_active(p_workspace_id uuid)
RETURNS public.time_task_batches LANGUAGE sql STABLE SET search_path = '' AS $$
  SELECT b.* FROM public.time_task_batches b WHERE b.workspace_id = p_workspace_id AND b.phase = 'applying';
$$;

CREATE OR REPLACE FUNCTION public.time_task_batch_undo_fields(p_task_id uuid)
RETURNS jsonb LANGUAGE sql STABLE SET search_path = '' AS $$
  SELECT e.before_fields FROM public.time_task_activity_contexts c
  JOIN public.time_task_batches b ON b.undo_group_id = c.group_id AND b.phase = 'undoing'
  JOIN public.time_task_batch_entries e ON e.batch_id = b.id AND e.task_id = c.task_id
  WHERE c.task_id = p_task_id;
$$;

CREATE OR REPLACE FUNCTION public.time_task_batch_undo_event(p_task_id uuid,p_kind text)
RETURNS uuid LANGUAGE sql STABLE SET search_path = '' AS $$
  SELECT a.id FROM public.time_task_activity_contexts c
  JOIN public.time_task_batches b ON b.undo_group_id = c.group_id AND b.phase = 'undoing'
  JOIN public.time_activity a ON a.group_id = b.id AND a.entity_type = 'task' AND a.entity_id = c.task_id
  WHERE c.task_id = p_task_id AND CASE p_kind
    WHEN 'state' THEN a.event_type = 'task.state_type_changed'
    WHEN 'labels' THEN a.event_type = 'task.updated' AND a.changes @> '[{"field":"labels"}]'
    ELSE a.event_type <> 'task.state_type_changed' AND NOT a.changes @> '[{"field":"labels"}]'
  END
  ORDER BY a.seq DESC LIMIT 1;
$$;

CREATE OR REPLACE FUNCTION public.time_task_batch_label_ids(p_task_id uuid)
RETURNS uuid[] LANGUAGE sql STABLE SET search_path = '' AS $$
  SELECT ARRAY(SELECT l.label_id FROM public.time_task_labels l WHERE l.task_id = p_task_id ORDER BY l.label_id);
$$;

CREATE OR REPLACE FUNCTION public.time_task_batch_family_ids(p_workspace_id uuid,p_root_id uuid)
RETURNS uuid[] LANGUAGE sql STABLE SET search_path = '' AS $$
  SELECT ARRAY(SELECT f.id FROM public.time_task_descendants(p_workspace_id,p_root_id) f ORDER BY f.id);
$$;

CREATE OR REPLACE FUNCTION public.time_task_batch_sibling_ids(p_workspace_id uuid,p_scope jsonb)
RETURNS uuid[] LANGUAGE sql STABLE SET search_path = '' AS $$
  SELECT ARRAY(SELECT t.id FROM public.time_tasks t
    WHERE t.workspace_id = p_workspace_id AND t.deleted_at IS NULL
      AND t.team_id = (p_scope->>'team_id')::uuid
      AND t.project_id IS NOT DISTINCT FROM (p_scope->>'project_id')::uuid
      AND t.direction_id IS NOT DISTINCT FROM (p_scope->>'direction_id')::uuid
      AND t.parent_task_id IS NOT DISTINCT FROM (p_scope->>'parent_task_id')::uuid
    ORDER BY t.id);
$$;

CREATE OR REPLACE FUNCTION public.time_task_batch_capture(p_batch_id uuid,p_task_ids uuid[])
RETURNS void LANGUAGE plpgsql SET search_path = '' AS $$
BEGIN
  -- Client task RPCs share the workspace lock. Row locks also protect the
  -- captured revisions against a system writer before undo bookkeeping.
  PERFORM FROM public.time_tasks t WHERE t.id = ANY(p_task_ids) ORDER BY t.id FOR UPDATE;
  INSERT INTO public.time_task_batch_entries(batch_id,task_id,before_revision,before_fields,before_labels)
  SELECT p_batch_id,t.id,t.revision,fields.value,public.time_task_batch_label_ids(t.id)
  FROM public.time_tasks t
  CROSS JOIN LATERAL (
    SELECT jsonb_object_agg(f.key,f.value) AS value FROM jsonb_each(to_jsonb(t)) f
    WHERE f.key IN ('team_id','number','project_id','direction_id','parent_task_id','milestone_id','cycle_id',
      'state_id','sort_order','priority','estimate','assignee_member_id','delegate_member_id',
      'started_at','completed_at','canceled_at','archived_at','deleted_at','is_unplanned','unplanned_on')
  ) fields WHERE t.id = ANY(p_task_ids)
  ON CONFLICT (batch_id,task_id) DO NOTHING;
  INSERT INTO public.time_task_activity_contexts (task_id,group_id,group_kind)
  SELECT id,p_batch_id,'bulk' FROM unnest(p_task_ids) id ON CONFLICT (task_id) DO NOTHING;
END;
$$;

CREATE OR REPLACE FUNCTION public.time_validate_task_batch(p_items jsonb,p_action jsonb)
RETURNS void LANGUAGE plpgsql SET search_path = '' AS $$
DECLARE
  v_action text := p_action->>'type';
  v_fields text[];
  v_required text[];
BEGIN
  IF jsonb_typeof(p_items) IS DISTINCT FROM 'array' OR jsonb_typeof(p_action) IS DISTINCT FROM 'object' THEN
    RAISE invalid_parameter_value USING MESSAGE = 'Expected a task selection and action';
  END IF;
  IF jsonb_array_length(p_items) NOT BETWEEN 1 AND 100 OR EXISTS (
    SELECT FROM jsonb_array_elements(p_items) i(value)
    WHERE jsonb_typeof(i.value) <> 'object' OR i.value - ARRAY['task_id','revision'] <> '{}'
      OR jsonb_typeof(i.value->'task_id') IS DISTINCT FROM 'string'
      OR jsonb_typeof(i.value->'revision') IS DISTINCT FROM 'number'
      OR i.value->>'revision' !~ '^[1-9][0-9]*$'
  ) OR jsonb_array_length(p_items) <> (SELECT count(DISTINCT i.task_id)
    FROM jsonb_to_recordset(p_items) i(task_id uuid,revision integer)) THEN
    RAISE invalid_parameter_value USING MESSAGE = 'Select 1–100 distinct tasks with revisions';
  END IF;

  v_fields := CASE v_action
    WHEN 'complete' THEN ARRAY['mode']
    WHEN 'cancel' THEN ARRAY['mode']
    WHEN 'state' THEN ARRAY['state_id','mode']
    WHEN 'priority' THEN ARRAY['priority']
    WHEN 'estimate' THEN ARRAY['estimate']
    WHEN 'label' THEN ARRAY['label_id','assigned']
    WHEN 'assignee' THEN ARRAY['assignee_member_id']
    WHEN 'move' THEN ARRAY['team_id','project_id','direction_id']
    WHEN 'unplanned' THEN ARRAY['is_unplanned']
    WHEN 'trash' THEN ARRAY['keep_children']
    WHEN 'reorder' THEN ARRAY['team_id','project_id','direction_id','parent_task_id']
    WHEN 'reopen' THEN '{}'::text[]
    WHEN 'archive' THEN '{}'::text[]
    WHEN 'unarchive' THEN '{}'::text[]
    WHEN 'restore' THEN '{}'::text[]
    END;
  v_required := v_fields;
  IF v_action IN ('complete','cancel','trash','move') THEN v_required := '{}'; END IF;
  IF v_action = 'state' THEN v_required := ARRAY['state_id']; END IF;
  IF v_fields IS NULL OR p_action - (v_fields || 'type'::text) <> '{}' OR NOT p_action ?& v_required
    OR (v_action = 'move' AND NOT p_action ?| v_fields)
    OR EXISTS (SELECT FROM jsonb_each(p_action) f(key,value) WHERE CASE key
      WHEN 'mode' THEN jsonb_typeof(value) NOT IN ('string','null')
        OR value #>> '{}' NOT IN ('parent','all')
      WHEN 'priority' THEN jsonb_typeof(value) <> 'number' OR value::text !~ '^[0-9]+$'
      WHEN 'estimate' THEN jsonb_typeof(value) <> 'null'
        AND (jsonb_typeof(value) <> 'number' OR value::text !~ '^[0-9]+$')
      WHEN 'assigned' THEN jsonb_typeof(value) <> 'boolean'
      WHEN 'is_unplanned' THEN jsonb_typeof(value) <> 'boolean'
      WHEN 'keep_children' THEN jsonb_typeof(value) <> 'boolean'
      WHEN 'assignee_member_id' THEN jsonb_typeof(value) NOT IN ('string','null')
      WHEN 'project_id' THEN jsonb_typeof(value) NOT IN ('string','null')
      WHEN 'direction_id' THEN jsonb_typeof(value) NOT IN ('string','null')
      WHEN 'parent_task_id' THEN jsonb_typeof(value) NOT IN ('string','null')
      ELSE jsonb_typeof(value) <> 'string' END)
  THEN RAISE invalid_parameter_value USING MESSAGE = 'Invalid bulk task action'; END IF;
END;
$$;

CREATE OR REPLACE FUNCTION public.time_reorder_task_batch(
  p_workspace_id uuid,p_batch_id uuid,p_actor uuid,p_items jsonb,p_scope jsonb
) RETURNS jsonb LANGUAGE plpgsql SET search_path = '' AS $$
DECLARE
  v_siblings uuid[];
  v_ids uuid[];
  v_item record;
  v_renormalize boolean;
  v_results jsonb;
BEGIN
  PERFORM public.time_require_task_team(p_workspace_id,(p_scope->>'team_id')::uuid);
  v_siblings := public.time_task_batch_sibling_ids(p_workspace_id,p_scope);
  FOR v_item IN SELECT * FROM jsonb_to_recordset(p_items) i(task_id uuid,revision integer) LOOP
    PERFORM public.time_get_task_for_update(p_workspace_id,v_item.task_id,v_item.revision);
    IF NOT v_item.task_id = ANY(v_siblings) THEN
      RAISE check_violation USING MESSAGE = 'Tasks must share the reorder scope';
    END IF;
  END LOOP;
  SELECT ARRAY(SELECT (i.value->>'task_id')::uuid FROM jsonb_array_elements(p_items) i(value)) INTO v_ids;
  SELECT EXISTS (SELECT FROM public.time_tasks t JOIN public.time_tasks peer ON peer.sort_order = t.sort_order
    WHERE t.id = ANY(v_ids) AND peer.id = ANY(v_siblings) AND t.id <> peer.id) INTO v_renormalize;
  IF v_renormalize AND cardinality(v_ids) <> cardinality(v_siblings) THEN
    RAISE check_violation USING MESSAGE = 'Include all siblings when existing order values are tied';
  END IF;

  PERFORM public.time_task_batch_capture(p_batch_id,v_siblings);
  UPDATE public.time_task_batches SET reorder_scope = p_scope,sibling_ids = v_siblings WHERE id = p_batch_id;

  WITH slots AS (
    SELECT row_number() OVER (ORDER BY t.sort_order,t.id) AS position,t.sort_order
    FROM public.time_tasks t WHERE t.id = ANY(v_ids)
  ), updated AS (
    UPDATE public.time_tasks t SET updated_by = p_actor,
      sort_order = CASE WHEN v_renormalize THEN i.position * 1024 ELSE s.sort_order END
    FROM unnest(v_ids) WITH ORDINALITY AS i(id,position) JOIN slots s USING (position)
    WHERE t.id = i.id AND t.sort_order IS DISTINCT FROM
      CASE WHEN v_renormalize THEN i.position * 1024 ELSE s.sort_order END
    RETURNING t.id
  )
  SELECT jsonb_agg(jsonb_build_object('index',i.position - 1,'status',
    CASE WHEN u.id IS NULL THEN 'skipped' ELSE 'applied' END) ORDER BY i.position) INTO v_results
  FROM unnest(v_ids) WITH ORDINALITY AS i(id,position) LEFT JOIN updated u USING (id);
  RETURN v_results;
END;
$$;

CREATE OR REPLACE FUNCTION public.time_apply_task_batch_item(
  p_workspace_id uuid,p_actor uuid,p_task public.time_tasks,p_action jsonb
) RETURNS void LANGUAGE plpgsql SET search_path = '' AS $$
DECLARE
  v_action text := p_action->>'type';
  v_state public.time_workflow_states;
  v_state_type text;
  v_zone text;
  v_unplanned boolean;
BEGIN
  CASE v_action
    WHEN 'complete','cancel','reopen','state' THEN
      SELECT s.* INTO v_state FROM public.time_workflow_states s
      WHERE s.workspace_id = p_workspace_id AND s.team_id = p_task.team_id AND s.id = CASE v_action
        WHEN 'state' THEN (p_action->>'state_id')::uuid
        WHEN 'complete' THEN public.time_task_default_state(p_workspace_id,p_task.team_id,'completed')
        WHEN 'cancel' THEN public.time_task_default_state(p_workspace_id,p_task.team_id,'canceled')
        WHEN 'reopen' THEN public.time_task_default_state(p_workspace_id,p_task.team_id,'unstarted')
      END;
      IF NOT FOUND THEN RAISE check_violation USING MESSAGE = 'Choose a state from the task team'; END IF;
      SELECT type INTO v_state_type FROM public.time_workflow_states WHERE id = p_task.state_id;
      IF v_state.type IN ('completed','canceled') AND NOT v_state.is_duplicate_state
        AND (v_state_type <> v_state.type OR v_action IN ('complete','cancel')) THEN
        PERFORM public.time_complete_task(p_workspace_id,p_task.id,p_task.revision,p_action->>'mode',v_state.id);
      ELSE
        PERFORM public.time_update_task(p_workspace_id,p_task.id,p_task.revision,jsonb_build_object('state_id',v_state.id));
      END IF;
    WHEN 'priority','estimate','assignee','move' THEN
      PERFORM public.time_update_task(p_workspace_id,p_task.id,p_task.revision,p_action - 'type');
    WHEN 'label' THEN
      PERFORM public.time_set_task_label(p_workspace_id,p_task.id,p_task.revision,
        (p_action->>'label_id')::uuid,(p_action->>'assigned')::boolean);
    WHEN 'archive','unarchive' THEN
      IF v_action = 'archive' AND p_task.completed_at IS NULL AND p_task.canceled_at IS NULL THEN
        RAISE check_violation USING MESSAGE = 'Close the task before archiving';
      END IF;
      UPDATE public.time_tasks SET archived_at = CASE WHEN v_action = 'archive' THEN clock_timestamp() END,
        updated_by = p_actor WHERE id = p_task.id AND (archived_at IS NULL) = (v_action = 'archive');
    WHEN 'unplanned' THEN
      v_unplanned := (p_action->>'is_unplanned')::boolean;
      SELECT coalesce(ms.time_zone,w.time_zone) INTO v_zone FROM public.time_workspaces w
      LEFT JOIN public.time_member_settings ms ON ms.workspace_id = w.id AND ms.member_id = p_actor
      WHERE w.id = p_workspace_id;
      UPDATE public.time_tasks SET is_unplanned = v_unplanned,
        unplanned_on = CASE WHEN v_unplanned THEN (statement_timestamp() AT TIME ZONE v_zone)::date END,
        updated_by = p_actor WHERE id = p_task.id AND is_unplanned IS DISTINCT FROM v_unplanned;
    WHEN 'trash' THEN
      PERFORM public.time_trash_task(p_workspace_id,p_task.id,p_task.revision,(p_action->>'keep_children')::boolean);
    WHEN 'restore' THEN
      PERFORM public.time_restore_task(p_workspace_id,p_task.id,p_task.revision);
  END CASE;
END;
$$;

CREATE OR REPLACE FUNCTION public.time_batch_tasks(p_workspace_id uuid,p_items jsonb,p_action jsonb)
RETURNS jsonb LANGUAGE plpgsql SECURITY DEFINER SET search_path = '' AS $$
DECLARE
  v_actor uuid := public.time_lock_actor(p_workspace_id,'member');
  v_batch uuid;
  v_action text := p_action->>'type';
  v_item record;
  v_task public.time_tasks;
  v_root uuid;
  v_family boolean := v_action IN ('state','complete','cancel','move','trash','restore');
  v_before_revision integer;
  v_activity_count bigint;
  v_results jsonb := '[]'::jsonb;
  v_outcome jsonb;
  v_warning jsonb;
BEGIN
  PERFORM public.time_validate_task_batch(p_items,p_action);
  INSERT INTO public.time_task_batches(workspace_id,actor_member_id) VALUES (p_workspace_id,v_actor) RETURNING id INTO v_batch;

  IF v_action = 'reorder' THEN
    v_results := public.time_reorder_task_batch(p_workspace_id,v_batch,v_actor,p_items,p_action - 'type');
  ELSE
    FOR v_item IN
      -- Run selected parents before their selected children. The result is
      -- returned in the caller's original order using the input index.
      WITH RECURSIVE selected AS (
        SELECT i.position - 1 AS index,(i.value->>'task_id')::uuid AS id,(i.value->>'revision')::integer AS revision
        FROM jsonb_array_elements(p_items) WITH ORDINALITY i(value,position)
      ), ancestors AS (
        SELECT i.id,t.parent_task_id,0 AS depth FROM selected i JOIN public.time_tasks t ON t.id = i.id
        WHERE v_family AND t.workspace_id = p_workspace_id AND public.time_is_team_member(t.team_id)
        UNION ALL
        SELECT a.id,t.parent_task_id,a.depth + 1
        FROM ancestors a JOIN public.time_tasks t ON t.id = a.parent_task_id
        WHERE t.workspace_id = p_workspace_id
      )
      SELECT i.*,coalesce((SELECT max(a.depth) FROM ancestors a WHERE a.id = i.id),0) AS depth
      FROM selected i ORDER BY depth,i.index
    LOOP
      v_warning := '{}';
      BEGIN
        SELECT * INTO v_task FROM public.time_tasks WHERE workspace_id = p_workspace_id AND id = v_item.id FOR UPDATE;
        IF NOT FOUND THEN RAISE insufficient_privilege USING MESSAGE = 'Forbidden'; END IF;
        PERFORM public.time_require_task_team(p_workspace_id,v_task.team_id);
        SELECT coalesce(e.before_revision,v_task.revision) INTO v_before_revision
        FROM (SELECT true) initial LEFT JOIN public.time_task_batch_entries e
          ON e.batch_id = v_batch AND e.task_id = v_task.id;
        IF v_before_revision IS DISTINCT FROM v_item.revision THEN
          RAISE SQLSTATE 'PT409' USING MESSAGE = 'stale_revision';
        END IF;
        IF (v_task.deleted_at IS NOT NULL) IS DISTINCT FROM (v_action = 'restore') THEN
          IF v_action IN ('trash','restore') AND v_before_revision <> v_task.revision THEN
            RAISE SQLSTATE 'PT304';
          END IF;
          IF v_action = 'trash' OR v_task.deleted_at IS NOT NULL OR v_action = 'restore' THEN
            RAISE check_violation USING MESSAGE = 'Task is not in the requested state';
          END IF;
        END IF;

        v_root := v_task.id;
        IF v_action IN ('state','complete') AND EXISTS (
          SELECT FROM public.time_teams WHERE id = v_task.team_id AND auto_complete_parent
        ) THEN
          WITH RECURSIVE ancestors AS (
            SELECT v_task.id AS id,v_task.parent_task_id AS parent_task_id,0 AS depth
            UNION ALL
            SELECT t.id,t.parent_task_id,a.depth + 1 FROM ancestors a
            JOIN public.time_tasks t ON t.id = a.parent_task_id WHERE t.workspace_id = p_workspace_id
          )
          SELECT id INTO v_root FROM ancestors ORDER BY depth DESC LIMIT 1;
        END IF;

        IF v_family THEN
          PERFORM public.time_task_batch_capture(v_batch,public.time_task_batch_family_ids(p_workspace_id,v_root));
          INSERT INTO public.time_task_batch_families (batch_id,root_task_id) VALUES (v_batch,v_root) ON CONFLICT DO NOTHING;
          IF v_action = 'trash' AND (p_action->>'keep_children')::boolean THEN
            INSERT INTO public.time_task_batch_families (batch_id,root_task_id)
            SELECT v_batch,t.id FROM public.time_tasks t WHERE t.parent_task_id = v_task.id ON CONFLICT DO NOTHING;
          END IF;
        ELSE
          PERFORM public.time_task_batch_capture(v_batch,ARRAY[v_task.id]);
        END IF;

        SELECT count(*) INTO v_activity_count FROM public.time_activity WHERE group_id = v_batch;
        PERFORM public.time_apply_task_batch_item(p_workspace_id,v_actor,v_task,p_action);
        IF v_activity_count = (SELECT count(*) FROM public.time_activity WHERE group_id = v_batch) THEN
          RAISE SQLSTATE 'PT304';
        END IF;
        IF v_action = 'restore' AND EXISTS (
          SELECT FROM public.time_tasks t WHERE t.id = v_task.id AND
            (t.project_id,t.direction_id,t.parent_task_id) IS DISTINCT FROM
            (v_task.project_id,v_task.direction_id,v_task.parent_task_id)
        ) THEN v_warning := '{"warning":"placement_reset"}'; END IF;
        v_outcome := '{"status":"applied"}';
      EXCEPTION
        WHEN SQLSTATE 'PT304' THEN v_outcome := '{"status":"skipped"}';
        WHEN insufficient_privilege THEN v_outcome := '{"status":"failed","code":"forbidden"}';
        WHEN SQLSTATE 'PT409' THEN v_outcome := '{"status":"failed","code":"stale_revision"}';
        WHEN SQLSTATE 'PT422' THEN v_outcome := '{"status":"failed","code":"subtask_completion_choice_required"}';
        WHEN integrity_constraint_violation OR data_exception THEN
          v_outcome := '{"status":"failed","code":"invalid_change"}';
      END;
      v_results := v_results || jsonb_build_array(jsonb_build_object('index',v_item.index) || v_outcome || v_warning);
    END LOOP;
    SELECT jsonb_agg(r.value ORDER BY (r.value->>'index')::integer) INTO v_results FROM jsonb_array_elements(v_results) r(value);
  END IF;

  DELETE FROM public.time_task_activity_contexts WHERE group_id = v_batch;
  IF NOT EXISTS (SELECT FROM public.time_activity WHERE group_id = v_batch) THEN
    DELETE FROM public.time_task_batches WHERE id = v_batch;
    RETURN jsonb_build_object('group_id',NULL,'results',v_results);
  END IF;

  UPDATE public.time_task_batch_families f SET expected_members = public.time_task_batch_family_ids(p_workspace_id,f.root_task_id)
  WHERE f.batch_id = v_batch;
  UPDATE public.time_task_batch_entries e SET expected_revision = t.revision
  FROM public.time_tasks t WHERE e.batch_id = v_batch AND e.task_id = t.id;
  INSERT INTO public.time_task_batch_labels(batch_id,label_id,expected_revision)
  SELECT DISTINCT v_batch,l.id,l.revision FROM public.time_task_batch_entries e
  CROSS JOIN LATERAL (SELECT public.time_task_batch_label_ids(e.task_id) AS ids) after_labels
  JOIN public.time_labels l ON l.id = ANY(e.before_labels || after_labels.ids)
  WHERE e.batch_id = v_batch AND (l.id = ANY(e.before_labels)) <> (l.id = ANY(after_labels.ids));
  UPDATE public.time_task_batch_project_links l SET expected_revision = p.revision
  FROM public.time_projects p WHERE l.batch_id = v_batch AND l.project_id = p.id;

  UPDATE public.time_task_batches SET phase = 'applied' WHERE id = v_batch;
  RETURN jsonb_build_object('group_id',v_batch,'results',v_results);
END;
$$;

CREATE OR REPLACE FUNCTION public.time_undo_task_batch(p_workspace_id uuid,p_group_id uuid)
RETURNS void LANGUAGE plpgsql SECURITY DEFINER SET search_path = '' AS $$
DECLARE
  v_actor uuid := public.time_lock_actor(p_workspace_id,'member');
  v_batch public.time_task_batches;
  v_undo uuid := gen_random_uuid();
  v_team_id uuid;
  v_entry record;
  v_link record;
  v_project public.time_projects;
  v_project_revision integer;
  v_task public.time_tasks;
  v_labels jsonb;
BEGIN
  SELECT * INTO v_batch FROM public.time_task_batches
  WHERE workspace_id = p_workspace_id AND id = p_group_id AND actor_member_id = v_actor FOR UPDATE;
  IF NOT FOUND THEN RAISE insufficient_privilege USING MESSAGE = 'Forbidden'; END IF;
  IF v_batch.phase <> 'applied' THEN RAISE SQLSTATE 'PT409' USING MESSAGE = 'stale_revision'; END IF;

  FOR v_team_id IN
    SELECT (e.before_fields->>'team_id')::uuid FROM public.time_task_batch_entries e WHERE e.batch_id = p_group_id
    UNION
    SELECT t.team_id FROM public.time_task_batch_entries e JOIN public.time_tasks t ON t.id = e.task_id
    WHERE e.batch_id = p_group_id
  LOOP
    PERFORM public.time_require_task_team(p_workspace_id,v_team_id);
  END LOOP;
  PERFORM FROM public.time_task_batch_entries e JOIN public.time_tasks t ON t.id = e.task_id
  WHERE e.batch_id = p_group_id ORDER BY t.id FOR UPDATE OF t;
  PERFORM FROM public.time_task_batch_labels e JOIN public.time_labels l ON l.id = e.label_id
  WHERE e.batch_id = p_group_id ORDER BY l.id FOR SHARE OF l;
  PERFORM FROM public.time_task_batch_project_links e JOIN public.time_projects p ON p.id = e.project_id
  WHERE e.batch_id = p_group_id ORDER BY p.id FOR UPDATE OF p;

  IF EXISTS (
    SELECT FROM public.time_task_batch_entries e LEFT JOIN public.time_tasks t ON t.id = e.task_id
    WHERE e.batch_id = p_group_id AND t.revision IS DISTINCT FROM e.expected_revision
  ) OR EXISTS (
    SELECT FROM public.time_task_batch_families f WHERE f.batch_id = p_group_id
      AND f.expected_members IS DISTINCT FROM public.time_task_batch_family_ids(p_workspace_id,f.root_task_id)
  ) OR EXISTS (
    SELECT FROM public.time_task_batch_labels e LEFT JOIN public.time_labels l ON l.id = e.label_id
    WHERE e.batch_id = p_group_id AND l.revision IS DISTINCT FROM e.expected_revision
  ) OR EXISTS (
    SELECT FROM public.time_task_batch_project_links e LEFT JOIN public.time_projects p ON p.id = e.project_id
    WHERE e.batch_id = p_group_id AND p.revision IS DISTINCT FROM e.expected_revision
  ) OR (v_batch.reorder_scope IS NOT NULL AND v_batch.sibling_ids IS DISTINCT FROM
    public.time_task_batch_sibling_ids(p_workspace_id,v_batch.reorder_scope))
  THEN RAISE SQLSTATE 'PT409' USING MESSAGE = 'stale_revision'; END IF;

  -- Binding checks on a live inverse move/restore also catch changes to
  -- catalog parents that never touched the task revision.
  FOR v_entry IN
    SELECT s.* FROM public.time_task_batch_entries e JOIN public.time_tasks t ON t.id = e.task_id
    CROSS JOIN LATERAL jsonb_populate_record(NULL::public.time_tasks,e.before_fields) s
    WHERE e.batch_id = p_group_id AND s.deleted_at IS NULL AND s.project_id IS NOT NULL
      AND ((s.team_id,s.project_id,s.direction_id) IS DISTINCT FROM (t.team_id,t.project_id,t.direction_id)
        OR t.deleted_at IS NOT NULL)
  LOOP
    PERFORM public.time_catalog_open_project(p_workspace_id,v_entry.project_id,true);
    PERFORM public.time_catalog_parent(p_workspace_id,v_entry.project_id,v_entry.direction_id,NULL,true);
  END LOOP;

  UPDATE public.time_task_batches SET phase = 'undoing',undo_group_id = v_undo WHERE id = p_group_id;
  INSERT INTO public.time_task_activity_contexts (task_id,group_id,group_kind,undo_of_id)
  SELECT e.task_id,v_undo,'undo',event.id FROM public.time_task_batch_entries e
  CROSS JOIN LATERAL (
    SELECT a.id FROM public.time_activity a WHERE a.group_id = p_group_id AND a.entity_type = 'task' AND a.entity_id = e.task_id
    ORDER BY (a.event_type = 'task.state_type_changed') DESC,a.id LIMIT 1
  ) event WHERE e.batch_id = p_group_id AND e.expected_revision <> e.before_revision;

  -- A single update restores the final tree before the immediate family
  -- constraint triggers evaluate placement, regardless of row order.
  UPDATE public.time_tasks t SET team_id = s.team_id,project_id = s.project_id,direction_id = s.direction_id,
    parent_task_id = s.parent_task_id,milestone_id = s.milestone_id,cycle_id = s.cycle_id,state_id = s.state_id,
    sort_order = s.sort_order,priority = s.priority,estimate = s.estimate,assignee_member_id = s.assignee_member_id,
    delegate_member_id = s.delegate_member_id,archived_at = s.archived_at,deleted_at = s.deleted_at,
    is_unplanned = s.is_unplanned,unplanned_on = s.unplanned_on,updated_by = v_actor
  FROM public.time_task_batch_entries e
  CROSS JOIN LATERAL jsonb_populate_record(NULL::public.time_tasks,e.before_fields) s
  JOIN public.time_task_activity_contexts c ON c.group_id = v_undo
  WHERE e.batch_id = p_group_id AND t.id = e.task_id AND c.task_id = t.id
    AND (t.team_id,t.project_id,t.direction_id,t.parent_task_id,t.milestone_id,t.cycle_id,t.state_id,t.sort_order,
      t.priority,t.estimate,t.assignee_member_id,t.delegate_member_id,t.archived_at,t.deleted_at,t.is_unplanned,t.unplanned_on,
      t.started_at,t.completed_at,t.canceled_at) IS DISTINCT FROM
    (s.team_id,s.project_id,s.direction_id,s.parent_task_id,s.milestone_id,s.cycle_id,s.state_id,s.sort_order,
      s.priority,s.estimate,s.assignee_member_id,s.delegate_member_id,s.archived_at,s.deleted_at,s.is_unplanned,s.unplanned_on,
      s.started_at,s.completed_at,s.canceled_at);

  -- Use the label constraint triggers and retain regular activity even for
  -- a trashed descendant whose assignment disappeared during a team move.
  FOR v_entry IN
    SELECT e.task_id,e.before_labels,public.time_task_batch_label_ids(e.task_id) AS current_labels
    FROM public.time_task_batch_entries e
    WHERE e.batch_id = p_group_id AND e.expected_revision <> e.before_revision
      AND e.before_labels <> public.time_task_batch_label_ids(e.task_id)
  LOOP
    SELECT * INTO v_task FROM public.time_tasks WHERE id = v_entry.task_id;
    WITH removed AS (
      DELETE FROM public.time_task_labels l WHERE l.task_id = v_entry.task_id AND NOT l.label_id = ANY(v_entry.before_labels)
      RETURNING l.label_id
    )
    SELECT coalesce(jsonb_agg(label_id ORDER BY label_id),'[]') INTO v_labels FROM removed;
    INSERT INTO public.time_task_labels (workspace_id,task_id,label_id,created_by)
    SELECT p_workspace_id,v_entry.task_id,id,v_actor FROM unnest(v_entry.before_labels) id
    WHERE NOT id = ANY(v_entry.current_labels);
    PERFORM public.time_record_task_link_change(v_task,v_actor,'labels',
      to_jsonb(ARRAY(SELECT id FROM unnest(v_entry.before_labels) id WHERE NOT id = ANY(v_entry.current_labels))),v_labels);
  END LOOP;

  FOR v_link IN SELECT * FROM public.time_task_batch_project_links WHERE batch_id = p_group_id LOOP
    IF NOT public.time_can_edit_project(v_link.project_id) THEN RAISE insufficient_privilege USING MESSAGE = 'Forbidden'; END IF;
    IF EXISTS (SELECT FROM public.time_tasks WHERE project_id = v_link.project_id AND team_id = v_link.team_id) THEN
      RAISE SQLSTATE 'PT409' USING MESSAGE = 'stale_revision';
    END IF;
    SELECT revision INTO v_project_revision FROM public.time_projects WHERE id = v_link.project_id;
    DELETE FROM public.time_project_teams WHERE project_id = v_link.project_id AND team_id = v_link.team_id AND added_via = 'task';
    IF NOT FOUND THEN RAISE SQLSTATE 'PT409' USING MESSAGE = 'stale_revision'; END IF;
    UPDATE public.time_projects SET updated_by = v_actor,updated_at = clock_timestamp(),revision = revision + 1
    WHERE id = v_link.project_id AND revision = v_project_revision RETURNING * INTO v_project;
    IF NOT FOUND THEN RAISE SQLSTATE 'PT409' USING MESSAGE = 'stale_revision'; END IF;
    PERFORM public.time_append_activity(p_workspace_id,v_link.team_id,'project.updated',v_link.project_id,
      jsonb_build_array(jsonb_build_object('field','team_ids','add','[]'::jsonb,'remove',jsonb_build_array(v_link.team_id))),
      jsonb_build_object('title',v_project.name),v_project.revision,v_undo,'undo',v_link.event_id);
  END LOOP;

  DELETE FROM public.time_task_activity_contexts WHERE group_id = v_undo;
  UPDATE public.time_task_batches SET phase = 'undone' WHERE id = p_group_id;
EXCEPTION
  WHEN integrity_constraint_violation OR data_exception THEN
    RAISE SQLSTATE 'PT409' USING MESSAGE = 'stale_revision';
END;
$$;

REVOKE ALL ON FUNCTION public.time_task_batch_active(uuid),public.time_task_batch_undo_fields(uuid),
  public.time_task_batch_undo_event(uuid,text),
  public.time_task_batch_label_ids(uuid),
  public.time_task_batch_family_ids(uuid,uuid),public.time_task_batch_sibling_ids(uuid,jsonb),
  public.time_task_batch_capture(uuid,uuid[]),public.time_validate_task_batch(jsonb,jsonb),
  public.time_reorder_task_batch(uuid,uuid,uuid,jsonb,jsonb),
  public.time_apply_task_batch_item(uuid,uuid,public.time_tasks,jsonb),
  public.time_batch_tasks(uuid,jsonb,jsonb),public.time_undo_task_batch(uuid,uuid)
  FROM PUBLIC,anon,authenticated,service_role;
GRANT EXECUTE ON FUNCTION public.time_batch_tasks(uuid,jsonb,jsonb),public.time_undo_task_batch(uuid,uuid) TO authenticated;
