CREATE OR REPLACE FUNCTION public.time_complete_task(p_workspace_id uuid,p_task_id uuid,p_expected_revision integer,
  p_mode text DEFAULT NULL,p_state_id uuid DEFAULT NULL)
RETURNS uuid LANGUAGE plpgsql SECURITY DEFINER SET search_path = '' AS $$
DECLARE
  v_actor uuid := public.time_lock_actor(p_workspace_id,'member');
  v_task public.time_tasks := public.time_get_task_for_update(p_workspace_id,p_task_id,p_expected_revision);
  v_state public.time_workflow_states;
  v_policy text;
  v_mode text := p_mode;
  v_open_children boolean;
  v_completion_id uuid;
  v_parent_id uuid;
  v_parent public.time_tasks;
  v_done_state uuid;
  v_group_kind text;
  v_outer_group uuid := (public.time_task_batch_active(p_workspace_id)).id;
BEGIN
  IF p_mode IS NOT NULL AND p_mode NOT IN ('parent','all') THEN
    RAISE invalid_parameter_value USING MESSAGE = 'Unknown subtask completion choice';
  END IF;
  SELECT * INTO v_state FROM public.time_workflow_states s WHERE s.workspace_id = p_workspace_id AND s.team_id = v_task.team_id
    AND s.id = coalesce(p_state_id,public.time_task_default_state(p_workspace_id,v_task.team_id,'completed'))
    AND s.type IN ('completed','canceled') AND NOT s.is_duplicate_state;
  IF NOT FOUND THEN RAISE check_violation USING MESSAGE = 'Choose a terminal state from the task team'; END IF;
  IF v_task.archived_at IS NOT NULL THEN RAISE check_violation USING MESSAGE = 'Task is archived'; END IF;

  SELECT EXISTS (SELECT FROM public.time_task_descendants(p_workspace_id,p_task_id) f
    JOIN public.time_tasks t ON t.id = f.id JOIN public.time_workflow_states s ON s.id = t.state_id
    WHERE f.depth > 0 AND t.deleted_at IS NULL AND t.archived_at IS NULL AND s.type NOT IN ('completed','canceled'))
    INTO v_open_children;
  IF v_mode IS NULL THEN
    SELECT subtask_close_policy INTO v_policy FROM public.time_teams WHERE id = v_task.team_id;
    IF v_open_children AND v_policy = 'ask' THEN
      RAISE SQLSTATE 'PT422' USING MESSAGE = 'subtask_completion_choice_required';
    END IF;
    v_mode := CASE WHEN v_open_children AND v_policy = 'cascade' THEN 'all' ELSE 'parent' END;
  END IF;

  INSERT INTO public.time_task_completions (workspace_id,team_id,actor_member_id,root_task_id,mode)
  VALUES (p_workspace_id,v_task.team_id,v_actor,p_task_id,v_mode) RETURNING id INTO v_completion_id;
  v_group_kind := CASE WHEN v_mode = 'all' THEN 'bulk' ELSE 'single' END;
  WITH snapshot AS (
    SELECT t.id,t.state_id,t.started_at,t.completed_at,t.canceled_at,t.revision, CASE
      WHEN t.id = p_task_id AND s.type <> v_state.type THEN v_state.id
      WHEN f.depth > 0 AND v_mode = 'all' AND t.archived_at IS NULL AND t.deleted_at IS NULL
        AND s.type NOT IN ('completed','canceled') THEN v_state.id END AS target_state
    FROM public.time_task_descendants(p_workspace_id,p_task_id) f
    JOIN public.time_tasks t ON t.id = f.id JOIN public.time_workflow_states s ON s.id = t.state_id
  )
  INSERT INTO public.time_task_completion_entries (completion_id,task_id,before_state_id,target_state_id,
    before_started_at,before_completed_at,before_canceled_at,expected_revision)
  SELECT v_completion_id,id,state_id,target_state,started_at,completed_at,canceled_at,
    revision + CASE WHEN target_state IS NOT NULL THEN 1 ELSE 0 END FROM snapshot;

  INSERT INTO public.time_task_activity_contexts (task_id,group_id,group_kind)
  SELECT task_id,v_completion_id,v_group_kind FROM public.time_task_completion_entries
  WHERE completion_id = v_completion_id AND target_state_id IS NOT NULL ON CONFLICT (task_id) DO NOTHING;
  UPDATE public.time_tasks t SET state_id = e.target_state_id,updated_by = v_actor
  FROM public.time_task_completion_entries e WHERE e.completion_id = v_completion_id
    AND e.task_id = t.id AND e.target_state_id IS NOT NULL;
  IF NOT FOUND THEN
    DELETE FROM public.time_task_completions WHERE id = v_completion_id;
    RETURN NULL;
  END IF;

  IF v_state.type = 'completed' AND EXISTS (SELECT FROM public.time_teams WHERE id = v_task.team_id AND auto_complete_parent) THEN
    v_parent_id := v_task.parent_task_id;
    v_done_state := public.time_task_default_state(p_workspace_id,v_task.team_id,'completed');
    WHILE v_parent_id IS NOT NULL LOOP
      SELECT p.* INTO v_parent FROM public.time_tasks p JOIN public.time_workflow_states s ON s.id = p.state_id
      WHERE p.id = v_parent_id AND p.deleted_at IS NULL AND p.archived_at IS NULL AND s.type NOT IN ('completed','canceled')
        AND NOT EXISTS (SELECT FROM public.time_tasks t JOIN public.time_workflow_states child_state ON child_state.id = t.state_id
          WHERE t.parent_task_id = p.id AND t.deleted_at IS NULL AND t.archived_at IS NULL AND child_state.type <> 'completed');
      EXIT WHEN NOT FOUND;
      INSERT INTO public.time_task_completion_entries (completion_id,task_id,before_state_id,target_state_id,
        before_started_at,before_completed_at,before_canceled_at,expected_revision,in_root_family)
      VALUES (v_completion_id,v_parent.id,v_parent.state_id,v_done_state,v_parent.started_at,
        v_parent.completed_at,v_parent.canceled_at,v_parent.revision + 1,false);
      INSERT INTO public.time_task_activity_contexts (task_id,group_id,group_kind)
      VALUES (v_parent.id,v_completion_id,v_group_kind) ON CONFLICT (task_id) DO NOTHING;
      UPDATE public.time_tasks SET state_id = v_done_state,updated_by = v_actor WHERE id = v_parent.id;
      v_parent_id := v_parent.parent_task_id;
    END LOOP;
  END IF;

  IF v_outer_group IS NOT NULL THEN
    -- D5 owns the undo for every row in the bulk transaction. Avoid a
    -- second receipt that could undo one family independently.
    DELETE FROM public.time_task_activity_contexts WHERE group_id = v_completion_id;
    DELETE FROM public.time_task_completions WHERE id = v_completion_id;
    RETURN v_outer_group;
  END IF;
  UPDATE public.time_task_completion_entries e SET event_id = a.id
  FROM public.time_activity a WHERE e.completion_id = v_completion_id AND e.task_id = a.entity_id
    AND e.target_state_id IS NOT NULL AND a.group_id = v_completion_id AND a.event_type = 'task.state_type_changed';
  IF EXISTS (SELECT FROM public.time_task_completion_entries WHERE completion_id = v_completion_id
    AND target_state_id IS NOT NULL AND event_id IS NULL) THEN
    RAISE check_violation USING MESSAGE = 'Completion could not record its activity';
  END IF;
  DELETE FROM public.time_task_activity_contexts WHERE group_id = v_completion_id;
  UPDATE public.time_task_completions SET phase = 'completed' WHERE id = v_completion_id;
  RETURN v_completion_id;
END;
$$;

CREATE OR REPLACE FUNCTION public.time_undo_task_completion(p_workspace_id uuid,p_completion_id uuid)
RETURNS void LANGUAGE plpgsql SECURITY DEFINER SET search_path = '' AS $$
DECLARE
  v_actor uuid := public.time_lock_actor(p_workspace_id,'member');
  v_completion public.time_task_completions;
  v_undo_group_id uuid := gen_random_uuid();
BEGIN
  SELECT * INTO v_completion FROM public.time_task_completions
  WHERE workspace_id = p_workspace_id AND id = p_completion_id AND actor_member_id = v_actor FOR UPDATE;
  IF NOT FOUND THEN RAISE insufficient_privilege USING MESSAGE = 'Forbidden'; END IF;
  PERFORM public.time_require_task_team(p_workspace_id,v_completion.team_id);
  IF v_completion.phase <> 'completed' OR EXISTS (
    WITH family AS (SELECT f.id FROM public.time_task_descendants(p_workspace_id,v_completion.root_task_id) f),
    recorded AS (SELECT e.task_id,e.expected_revision FROM public.time_task_completion_entries e
      WHERE e.completion_id = p_completion_id AND e.in_root_family)
    SELECT FROM recorded r FULL JOIN family f ON f.id = r.task_id
    LEFT JOIN public.time_tasks t ON t.id = f.id
    WHERE r.task_id IS NULL OR f.id IS NULL OR t.revision IS DISTINCT FROM r.expected_revision
  ) OR EXISTS (SELECT FROM public.time_task_completion_entries e LEFT JOIN public.time_tasks t ON t.id = e.task_id
    WHERE e.completion_id = p_completion_id AND NOT e.in_root_family AND t.revision IS DISTINCT FROM e.expected_revision) THEN
    RAISE SQLSTATE 'PT409' USING MESSAGE = 'stale_revision';
  END IF;

  UPDATE public.time_task_completions SET phase = 'undoing',undo_group_id = v_undo_group_id WHERE id = p_completion_id;
  INSERT INTO public.time_task_activity_contexts (task_id,group_id,group_kind,undo_of_id)
  SELECT task_id,v_undo_group_id,'undo',event_id FROM public.time_task_completion_entries
  WHERE completion_id = p_completion_id AND target_state_id IS NOT NULL;
  UPDATE public.time_tasks t SET state_id = e.before_state_id,updated_by = v_actor
  FROM public.time_task_completion_entries e WHERE e.completion_id = p_completion_id
    AND e.task_id = t.id AND e.target_state_id IS NOT NULL;
  DELETE FROM public.time_task_activity_contexts WHERE group_id = v_undo_group_id;
  UPDATE public.time_task_completions SET phase = 'undone' WHERE id = p_completion_id;
END;
$$;

REVOKE ALL ON FUNCTION public.time_complete_task(uuid,uuid,integer,text,uuid),
  public.time_undo_task_completion(uuid,uuid) FROM PUBLIC,anon,authenticated,service_role;
GRANT EXECUTE ON FUNCTION public.time_complete_task(uuid,uuid,integer,text,uuid),public.time_undo_task_completion(uuid,uuid)
  TO authenticated;
