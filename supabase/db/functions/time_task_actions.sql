CREATE OR REPLACE FUNCTION public.time_validate_task_patch(p_patch jsonb,p_creating boolean)
RETURNS void LANGUAGE plpgsql SET search_path = '' AS $$
BEGIN
  IF jsonb_typeof(p_patch) IS DISTINCT FROM 'object' OR p_patch - (
    ARRAY['description','state_id','project_id','direction_id','parent_task_id','assignee_member_id',
      'delegate_member_id','priority','estimate','due_date','sort_order','color_index'] ||
    CASE WHEN p_creating THEN ARRAY['require_linked_project_team'] ELSE ARRAY['title','team_id'] END
  ) <> '{}' THEN
    RAISE invalid_parameter_value USING MESSAGE = 'Invalid task fields';
  END IF;
  IF EXISTS (SELECT FROM jsonb_each(p_patch) AS f(key,value) WHERE CASE
    WHEN key = 'priority' THEN jsonb_typeof(value) <> 'number' OR value::text !~ '^-?[0-9]+$'
    WHEN key IN ('estimate','color_index') THEN jsonb_typeof(value) <> 'null'
      AND (jsonb_typeof(value) <> 'number' OR value::text !~ '^-?[0-9]+$')
    WHEN key = 'sort_order' THEN jsonb_typeof(value) <> 'number'
    WHEN key = 'require_linked_project_team' THEN jsonb_typeof(value) <> 'boolean'
    WHEN key IN ('team_id','state_id','title') THEN jsonb_typeof(value) <> 'string'
    ELSE jsonb_typeof(value) NOT IN ('string','null') END
  ) THEN
    RAISE invalid_parameter_value USING MESSAGE = 'Invalid task field value';
  END IF;
END;
$$;

CREATE OR REPLACE FUNCTION public.time_get_task_for_update(
  p_workspace_id uuid,p_task_id uuid,p_expected_revision integer,p_in_trash boolean DEFAULT false
) RETURNS public.time_tasks LANGUAGE plpgsql SET search_path = '' AS $$
DECLARE
  v_task public.time_tasks;
BEGIN
  SELECT * INTO v_task FROM public.time_tasks WHERE workspace_id = p_workspace_id AND id = p_task_id FOR UPDATE;
  IF NOT FOUND THEN RAISE insufficient_privilege USING MESSAGE = 'Forbidden'; END IF;
  PERFORM public.time_require_task_team(p_workspace_id,v_task.team_id);
  IF v_task.revision IS DISTINCT FROM p_expected_revision THEN
    RAISE SQLSTATE 'PT409' USING MESSAGE = 'stale_revision';
  END IF;
  IF (v_task.deleted_at IS NOT NULL) IS DISTINCT FROM p_in_trash THEN
    RAISE check_violation USING MESSAGE = 'Task is not in the requested state';
  END IF;
  RETURN v_task;
END;
$$;

CREATE OR REPLACE FUNCTION public.time_task_parent(p_workspace_id uuid,p_parent_task_id uuid)
RETURNS public.time_tasks LANGUAGE plpgsql SET search_path = '' AS $$
DECLARE
  v_parent public.time_tasks;
BEGIN
  SELECT * INTO v_parent FROM public.time_tasks WHERE workspace_id = p_workspace_id AND id = p_parent_task_id;
  IF NOT FOUND THEN RAISE insufficient_privilege USING MESSAGE = 'Forbidden'; END IF;
  PERFORM public.time_require_task_team(p_workspace_id,v_parent.team_id);
  IF v_parent.deleted_at IS NOT NULL OR v_parent.archived_at IS NOT NULL THEN
    RAISE check_violation USING MESSAGE = 'Parent task is unavailable';
  END IF;
  RETURN v_parent;
END;
$$;

CREATE OR REPLACE FUNCTION public.time_task_descendants(p_workspace_id uuid,p_task_id uuid)
RETURNS TABLE (id uuid,depth integer) LANGUAGE sql STABLE SET search_path = '' AS $$
  WITH RECURSIVE tree(id,depth) AS (
    SELECT t.id,0 FROM public.time_tasks t WHERE t.workspace_id = p_workspace_id AND t.id = p_task_id
    UNION ALL
    SELECT t.id,parent.depth + 1 FROM tree parent JOIN public.time_tasks t ON t.parent_task_id = parent.id
    WHERE t.workspace_id = p_workspace_id
  ) CYCLE id SET is_cycle USING path
  SELECT tree.id,tree.depth FROM tree WHERE NOT tree.is_cycle;
$$;

CREATE OR REPLACE FUNCTION public.time_task_append_order(
  p_workspace_id uuid,p_team_id uuid,p_project_id uuid,p_direction_id uuid,p_parent_task_id uuid
) RETURNS numeric LANGUAGE sql STABLE SET search_path = '' AS $$
  SELECT coalesce(max(t.sort_order),0) + 1024 FROM public.time_tasks t
  WHERE t.workspace_id = p_workspace_id AND t.team_id = p_team_id AND t.deleted_at IS NULL
    AND t.project_id IS NOT DISTINCT FROM p_project_id AND t.direction_id IS NOT DISTINCT FROM p_direction_id
    AND t.parent_task_id IS NOT DISTINCT FROM p_parent_task_id;
$$;

CREATE OR REPLACE FUNCTION public.time_task_member_is_eligible(
  p_workspace_id uuid,p_team_id uuid,p_member_id uuid,p_kind text
) RETURNS boolean LANGUAGE sql STABLE SET search_path = '' AS $$
  SELECT EXISTS (
    SELECT FROM public.time_team_members tm JOIN public.time_members m ON m.id = tm.member_id
    WHERE tm.workspace_id = p_workspace_id AND tm.team_id = p_team_id AND m.id = p_member_id
      AND m.status = 'active' AND m.kind = p_kind AND (p_kind = 'agent' OR m.auth_user_id IS NOT NULL)
  );
$$;

CREATE OR REPLACE FUNCTION public.time_attach_task_project(
  p_workspace_id uuid,p_team_id uuid,p_project_id uuid,p_direction_id uuid,p_actor uuid
) RETURNS void LANGUAGE plpgsql SET search_path = '' AS $$
DECLARE
  v_project public.time_projects;
  v_batch public.time_task_batches;
  v_event_id uuid;
BEGIN
  IF p_project_id IS NULL THEN
    IF p_direction_id IS NOT NULL THEN RAISE check_violation USING MESSAGE = 'Direction requires a project'; END IF;
    RETURN;
  END IF;
  PERFORM public.time_catalog_open_project(p_workspace_id,p_project_id,false);
  PERFORM public.time_catalog_parent(p_workspace_id,p_project_id,p_direction_id,NULL);
  INSERT INTO public.time_project_teams (workspace_id,project_id,team_id,added_via,created_by)
  VALUES (p_workspace_id,p_project_id,p_team_id,'task',p_actor)
  ON CONFLICT (project_id,team_id) DO NOTHING;
  IF NOT FOUND THEN RETURN; END IF;
  UPDATE public.time_projects SET updated_by = p_actor,updated_at = clock_timestamp(),revision = revision + 1
  WHERE workspace_id = p_workspace_id AND id = p_project_id RETURNING * INTO v_project;
  v_batch := public.time_task_batch_active(p_workspace_id);
  v_event_id := public.time_append_activity(p_workspace_id,p_team_id,'project.updated',p_project_id,
    jsonb_build_array(jsonb_build_object('field','team_ids','add',jsonb_build_array(p_team_id),'remove','[]'::jsonb)),
    jsonb_build_object('title',v_project.name),v_project.revision,coalesce(v_batch.id,gen_random_uuid()),
    CASE WHEN v_batch.id IS NULL THEN 'single' ELSE 'bulk' END);
  IF v_batch.id IS NOT NULL THEN
    INSERT INTO public.time_task_batch_project_links(batch_id,project_id,team_id,event_id)
    VALUES (v_batch.id,p_project_id,p_team_id,v_event_id);
  END IF;
END;
$$;

CREATE OR REPLACE FUNCTION public.time_create_task(p_workspace_id uuid,p_team_id uuid,p_title text,
  p_request_id uuid,p_fields jsonb DEFAULT '{}')
RETURNS uuid LANGUAGE plpgsql SECURITY DEFINER SET search_path = '' AS $$
DECLARE
  v_actor uuid := public.time_lock_actor(p_workspace_id,'member');
  v_digest bytea := sha256(convert_to(jsonb_build_array(p_team_id,btrim(p_title),p_fields)::text,'UTF8'));
  v_request public.time_task_create_requests;
  v_task public.time_tasks;
  v_parent public.time_tasks;
  v_task_id uuid;
BEGIN
  IF p_request_id IS NULL THEN RAISE invalid_parameter_value USING MESSAGE = 'Request ID is required'; END IF;
  PERFORM public.time_validate_task_patch(p_fields,true);
  SELECT * INTO v_request FROM public.time_task_create_requests
  WHERE workspace_id = p_workspace_id AND creator_member_id = v_actor AND request_id = p_request_id;
  IF FOUND THEN
    IF NOT EXISTS (SELECT FROM public.time_tasks WHERE id = v_request.task_id) THEN
      RAISE check_violation USING MESSAGE = 'Task from this request has been purged';
    END IF;
    IF NOT public.time_can_read_task(v_request.task_id) THEN RAISE insufficient_privilege USING MESSAGE = 'Forbidden'; END IF;
    IF v_request.payload_digest <> v_digest THEN
      RAISE invalid_parameter_value USING MESSAGE = 'Request ID was used with different task data';
    END IF;
    RETURN v_request.task_id;
  END IF;

  v_task := jsonb_populate_record(NULL::public.time_tasks,p_fields);
  v_task.team_id := p_team_id;
  IF v_task.parent_task_id IS NOT NULL THEN
    v_parent := public.time_task_parent(p_workspace_id,v_task.parent_task_id);
    v_task.team_id := v_parent.team_id;
    v_task.project_id := v_parent.project_id;
    v_task.direction_id := v_parent.direction_id;
    v_task.milestone_id := v_parent.milestone_id;
    v_task.priority := coalesce(v_task.priority,v_parent.priority);
  END IF;
  IF p_fields->'require_linked_project_team' = 'true'::jsonb THEN
    -- Project team and membership changes take the same workspace lock as creation.
    IF v_task.team_id IS DISTINCT FROM p_team_id OR NOT EXISTS (
      SELECT FROM public.time_project_teams pt
      JOIN public.time_teams t ON t.workspace_id = pt.workspace_id AND t.id = pt.team_id
      WHERE pt.workspace_id = p_workspace_id AND pt.project_id = v_task.project_id AND pt.team_id = v_task.team_id
        AND t.archived_at IS NULL AND public.time_is_team_member(t.id)
    ) THEN
      RAISE SQLSTATE 'PT409' USING MESSAGE = 'project_team_unavailable';
    END IF;
    PERFORM public.time_catalog_open_project(p_workspace_id,v_task.project_id,false);
    PERFORM public.time_catalog_parent(p_workspace_id,v_task.project_id,v_task.direction_id,NULL);
  ELSE
    PERFORM public.time_require_task_team(p_workspace_id,v_task.team_id);
    PERFORM public.time_attach_task_project(p_workspace_id,v_task.team_id,v_task.project_id,v_task.direction_id,v_actor);
  END IF;
  INSERT INTO public.time_tasks (workspace_id,team_id,title,description,state_id,project_id,direction_id,parent_task_id,
    milestone_id,assignee_member_id,delegate_member_id,priority,estimate,due_date,sort_order,color_index,
    creator_member_id,created_by,updated_by)
  VALUES (p_workspace_id,v_task.team_id,btrim(p_title),v_task.description,v_task.state_id,v_task.project_id,
    v_task.direction_id,v_task.parent_task_id,v_task.milestone_id,v_task.assignee_member_id,v_task.delegate_member_id,
    coalesce(v_task.priority,0),v_task.estimate,v_task.due_date,coalesce(v_task.sort_order,
      public.time_task_append_order(p_workspace_id,v_task.team_id,v_task.project_id,v_task.direction_id,v_task.parent_task_id)),
    v_task.color_index,v_actor,v_actor,v_actor) RETURNING id INTO v_task_id;
  INSERT INTO public.time_task_create_requests (workspace_id,creator_member_id,request_id,task_id,payload_digest)
  VALUES (p_workspace_id,v_actor,p_request_id,v_task_id,v_digest);
  RETURN v_task_id;
END;
$$;

CREATE OR REPLACE FUNCTION public.time_update_task(p_workspace_id uuid,p_task_id uuid,p_expected_revision integer,p_patch jsonb)
RETURNS void LANGUAGE plpgsql SECURITY DEFINER SET search_path = '' AS $$
DECLARE
  v_actor uuid := public.time_lock_actor(p_workspace_id,'member');
  v_before public.time_tasks := public.time_get_task_for_update(p_workspace_id,p_task_id,p_expected_revision);
  v_after public.time_tasks;
  v_parent public.time_tasks;
  v_team_changed boolean;
  v_project_changed boolean;
  v_placement_changed boolean;
  v_unit_changed boolean := false;
BEGIN
  PERFORM public.time_validate_task_patch(p_patch,false);
  v_after := jsonb_populate_record(v_before,p_patch);
  v_after.title := btrim(v_after.title);
  IF v_after.parent_task_id IS NOT NULL THEN
    v_parent := public.time_task_parent(p_workspace_id,v_after.parent_task_id);
    IF EXISTS (SELECT FROM public.time_task_descendants(p_workspace_id,p_task_id) WHERE id = v_parent.id) THEN
      RAISE check_violation USING MESSAGE = 'Task cannot be the child of itself or its descendant';
    END IF;
    IF v_after.parent_task_id = v_before.parent_task_id AND (
      v_after.team_id <> v_parent.team_id OR v_after.project_id IS DISTINCT FROM v_parent.project_id
      OR v_after.direction_id IS DISTINCT FROM v_parent.direction_id
    ) THEN
      RAISE check_violation USING MESSAGE = 'A subtask follows the placement of its parent';
    END IF;
    v_after.team_id := v_parent.team_id;
    v_after.project_id := v_parent.project_id;
    v_after.direction_id := v_parent.direction_id;
  ELSIF v_after.project_id IS DISTINCT FROM v_before.project_id AND NOT p_patch ? 'direction_id' THEN
    v_after.direction_id := NULL;
  END IF;

  v_team_changed := v_after.team_id <> v_before.team_id;
  v_project_changed := v_after.project_id IS DISTINCT FROM v_before.project_id;
  v_placement_changed := v_team_changed OR v_project_changed OR v_after.direction_id IS DISTINCT FROM v_before.direction_id;
  IF v_placement_changed OR v_after.parent_task_id IS DISTINCT FROM v_before.parent_task_id THEN
    PERFORM public.time_require_task_team(p_workspace_id,v_after.team_id);
    PERFORM public.time_attach_task_project(p_workspace_id,v_after.team_id,v_after.project_id,v_after.direction_id,v_actor);
    IF NOT p_patch ? 'sort_order' THEN
      v_after.sort_order := public.time_task_append_order(p_workspace_id,v_after.team_id,v_after.project_id,
        v_after.direction_id,v_after.parent_task_id);
    END IF;
  END IF;
  IF v_project_changed THEN v_after.milestone_id := v_parent.milestone_id; END IF;
  IF v_team_changed THEN
    SELECT before_team.estimate_unit <> after_team.estimate_unit INTO v_unit_changed
    FROM public.time_teams before_team,public.time_teams after_team
    WHERE before_team.id = v_before.team_id AND after_team.id = v_after.team_id;
    IF v_unit_changed AND NOT p_patch ? 'estimate' THEN v_after.estimate := NULL; END IF;
    IF NOT p_patch ? 'assignee_member_id' AND NOT public.time_task_member_is_eligible(
      p_workspace_id,v_after.team_id,v_after.assignee_member_id,'human') THEN v_after.assignee_member_id := NULL; END IF;
    IF NOT p_patch ? 'delegate_member_id' AND NOT public.time_task_member_is_eligible(
      p_workspace_id,v_after.team_id,v_after.delegate_member_id,'agent') THEN v_after.delegate_member_id := NULL; END IF;
  END IF;
  IF v_after IS NOT DISTINCT FROM v_before THEN RETURN; END IF;

  WITH family AS (SELECT id FROM public.time_task_descendants(p_workspace_id,p_task_id))
  UPDATE public.time_tasks t SET team_id = v_after.team_id,project_id = v_after.project_id,direction_id = v_after.direction_id,
    parent_task_id = CASE WHEN t.id = p_task_id THEN v_after.parent_task_id ELSE t.parent_task_id END,
    milestone_id = CASE WHEN t.id = p_task_id THEN v_after.milestone_id WHEN NOT v_project_changed THEN t.milestone_id END,
    cycle_id = CASE WHEN NOT v_team_changed THEN t.cycle_id END,
    state_id = CASE WHEN t.id = p_task_id THEN v_after.state_id ELSE t.state_id END,
    title = CASE WHEN t.id = p_task_id THEN v_after.title ELSE t.title END,
    description = CASE WHEN t.id = p_task_id THEN v_after.description ELSE t.description END,
    sort_order = CASE WHEN t.id = p_task_id THEN v_after.sort_order ELSE t.sort_order END,
    color_index = CASE WHEN t.id = p_task_id THEN v_after.color_index ELSE t.color_index END,
    priority = CASE WHEN t.id = p_task_id THEN v_after.priority ELSE t.priority END,
    estimate = CASE WHEN t.id = p_task_id THEN v_after.estimate WHEN NOT v_unit_changed THEN t.estimate END,
    due_date = CASE WHEN t.id = p_task_id THEN v_after.due_date ELSE t.due_date END,
    assignee_member_id = CASE WHEN t.id = p_task_id THEN v_after.assignee_member_id WHEN NOT v_team_changed
      OR public.time_task_member_is_eligible(p_workspace_id,v_after.team_id,t.assignee_member_id,'human') THEN t.assignee_member_id END,
    delegate_member_id = CASE WHEN t.id = p_task_id THEN v_after.delegate_member_id WHEN NOT v_team_changed
      OR public.time_task_member_is_eligible(p_workspace_id,v_after.team_id,t.delegate_member_id,'agent') THEN t.delegate_member_id END,
    updated_by = v_actor,updated_at = clock_timestamp(),revision = t.revision + 1
  FROM family f WHERE t.workspace_id = p_workspace_id AND t.id = f.id AND (t.id = p_task_id OR v_placement_changed);
END;
$$;

CREATE OR REPLACE FUNCTION public.time_set_task_trash(p_workspace_id uuid,p_task_id uuid,p_expected_revision integer,
  p_restore boolean,p_keep_children boolean)
RETURNS void LANGUAGE plpgsql SET search_path = '' AS $$
DECLARE
  v_actor uuid := public.time_lock_actor(p_workspace_id,'member');
  v_before public.time_tasks := public.time_get_task_for_update(p_workspace_id,p_task_id,p_expected_revision,p_restore);
  v_after public.time_tasks := v_before;
  v_trashed_at timestamptz := CASE WHEN NOT p_restore THEN
    coalesce((public.time_task_batch_active(p_workspace_id)).created_at,clock_timestamp()) END;
  v_group uuid;
  v_context_ids uuid[];
BEGIN
  IF NOT EXISTS (SELECT FROM public.time_task_activity_group(p_task_id)) THEN
    v_group := gen_random_uuid();
    SELECT array_agg(t.id) INTO v_context_ids
    FROM public.time_task_descendants(p_workspace_id,p_task_id) f JOIN public.time_tasks t ON t.id=f.id
    WHERE t.deleted_at IS NOT DISTINCT FROM v_before.deleted_at;
    INSERT INTO public.time_task_activity_contexts (task_id,group_id,group_kind)
    SELECT id,v_group,CASE WHEN cardinality(v_context_ids)>1 THEN 'cascade' ELSE 'single' END
    FROM unnest(v_context_ids) id;
  END IF;
  IF p_restore THEN
    IF v_after.project_id IS NOT NULL AND NOT EXISTS (
      SELECT FROM public.time_projects p JOIN public.time_project_teams t ON t.project_id = p.id
      WHERE p.id = v_after.project_id AND p.deleted_at IS NULL AND t.team_id = v_after.team_id
    ) THEN
      v_after.project_id := NULL;
      v_after.direction_id := NULL;
      v_after.milestone_id := NULL;
    ELSIF v_after.direction_id IS NOT NULL AND NOT EXISTS (
      SELECT FROM public.time_directions WHERE id = v_after.direction_id AND deleted_at IS NULL
    ) THEN
      v_after.direction_id := NULL;
    END IF;
    IF v_after.parent_task_id IS NOT NULL AND NOT EXISTS (
      SELECT FROM public.time_tasks p WHERE p.id = v_after.parent_task_id AND p.deleted_at IS NULL
        AND p.project_id IS NOT DISTINCT FROM v_after.project_id AND p.direction_id IS NOT DISTINCT FROM v_after.direction_id
    ) THEN
      v_after.parent_task_id := NULL;
    END IF;
  ELSIF p_keep_children THEN
    UPDATE public.time_tasks SET parent_task_id = NULL,updated_by = v_actor
    WHERE workspace_id = p_workspace_id AND parent_task_id = p_task_id AND deleted_at IS NULL;
  END IF;

  WITH family AS (SELECT id FROM public.time_task_descendants(p_workspace_id,p_task_id))
  UPDATE public.time_tasks t SET project_id = v_after.project_id,direction_id = v_after.direction_id,
    milestone_id = CASE WHEN v_after.project_id IS NOT DISTINCT FROM v_before.project_id THEN t.milestone_id END,
    parent_task_id = CASE WHEN t.id = p_task_id THEN v_after.parent_task_id ELSE t.parent_task_id END,
    deleted_at = CASE WHEN t.id = p_task_id OR t.deleted_at IS NOT DISTINCT FROM v_before.deleted_at
      THEN v_trashed_at ELSE t.deleted_at END,updated_by = v_actor
  FROM family f WHERE t.workspace_id = p_workspace_id AND t.id = f.id AND (
    t.id = p_task_id OR t.deleted_at IS NOT DISTINCT FROM v_before.deleted_at
  );
  DELETE FROM public.time_task_activity_contexts WHERE task_id=ANY(v_context_ids) AND group_id=v_group;
END;
$$;

CREATE OR REPLACE FUNCTION public.time_trash_task(p_workspace_id uuid,p_task_id uuid,p_expected_revision integer,
  p_keep_children boolean DEFAULT false)
RETURNS void LANGUAGE sql SECURITY DEFINER SET search_path = '' AS $$
  SELECT public.time_set_task_trash(p_workspace_id,p_task_id,p_expected_revision,false,coalesce(p_keep_children,false));
$$;

CREATE OR REPLACE FUNCTION public.time_restore_task(p_workspace_id uuid,p_task_id uuid,p_expected_revision integer)
RETURNS void LANGUAGE sql SECURITY DEFINER SET search_path = '' AS $$
  SELECT public.time_set_task_trash(p_workspace_id,p_task_id,p_expected_revision,true,false);
$$;

CREATE OR REPLACE FUNCTION public.time_purge_task(p_workspace_id uuid,p_task_id uuid,p_expected_revision integer)
RETURNS void LANGUAGE plpgsql SECURITY DEFINER SET search_path = '' AS $$
DECLARE
  v_task public.time_tasks;
  v_root public.time_tasks;
  v_group uuid := gen_random_uuid();
  v_key text;
BEGIN
  PERFORM public.time_lock_actor(p_workspace_id,'admin');
  v_root := public.time_get_task_for_update(p_workspace_id,p_task_id,p_expected_revision,true);
  IF EXISTS (SELECT FROM public.time_task_descendants(p_workspace_id,p_task_id) f
    JOIN public.time_tasks t ON t.id = f.id WHERE t.deleted_at IS DISTINCT FROM v_root.deleted_at) THEN
    RAISE check_violation USING MESSAGE = 'Trash scope contains items outside this bundle';
  END IF;
  FOR v_task IN
    DELETE FROM public.time_tasks t USING public.time_task_descendants(p_workspace_id,p_task_id) f
    WHERE t.workspace_id = p_workspace_id AND t.id = f.id RETURNING t.*
  LOOP
    SELECT key INTO v_key FROM public.time_teams WHERE id = v_task.team_id;
    PERFORM public.time_append_activity(p_workspace_id,v_task.team_id,'task.purged',v_task.id,
      p_context => jsonb_build_object('title',v_task.title,'identifier',v_key || '-' || v_task.number),
      p_group_id => v_group,p_group_kind => 'cascade');
  END LOOP;
END;
$$;

REVOKE ALL ON FUNCTION public.time_validate_task_patch(jsonb,boolean),public.time_get_task_for_update(uuid,uuid,integer,boolean),
  public.time_task_parent(uuid,uuid),public.time_task_descendants(uuid,uuid),public.time_task_append_order(uuid,uuid,uuid,uuid,uuid),
  public.time_task_member_is_eligible(uuid,uuid,uuid,text),public.time_attach_task_project(uuid,uuid,uuid,uuid,uuid),
  public.time_create_task(uuid,uuid,text,uuid,jsonb),public.time_update_task(uuid,uuid,integer,jsonb),
  public.time_set_task_trash(uuid,uuid,integer,boolean,boolean),public.time_trash_task(uuid,uuid,integer,boolean),
  public.time_restore_task(uuid,uuid,integer),public.time_purge_task(uuid,uuid,integer)
  FROM PUBLIC,anon,authenticated,service_role;
GRANT EXECUTE ON FUNCTION public.time_create_task(uuid,uuid,text,uuid,jsonb),public.time_update_task(uuid,uuid,integer,jsonb),
  public.time_trash_task(uuid,uuid,integer,boolean),public.time_restore_task(uuid,uuid,integer),public.time_purge_task(uuid,uuid,integer)
  TO authenticated;
