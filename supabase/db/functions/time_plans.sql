CREATE OR REPLACE FUNCTION public.time_require_plan_editor(p_workspace_id uuid,p_team_id uuid,p_member_id uuid,p_actor uuid)
RETURNS void LANGUAGE plpgsql SET search_path = '' AS $$
BEGIN
  PERFORM public.time_require_task_team(p_workspace_id,p_team_id);
  IF p_member_id <> p_actor AND NOT public.time_has_team_role(p_team_id,'team_admin') THEN
    RAISE insufficient_privilege USING MESSAGE = 'Forbidden';
  END IF;
END;
$$;

CREATE OR REPLACE FUNCTION public.time_plan_task(p_workspace_id uuid,p_task_id uuid)
RETURNS public.time_tasks LANGUAGE plpgsql SET search_path = '' AS $$
DECLARE
  v_task public.time_tasks;
BEGIN
  IF p_task_id IS NULL THEN RETURN NULL; END IF;
  SELECT * INTO v_task FROM public.time_tasks WHERE workspace_id = p_workspace_id AND id = p_task_id FOR UPDATE;
  IF NOT FOUND THEN RAISE insufficient_privilege USING MESSAGE = 'Forbidden'; END IF;
  PERFORM public.time_require_task_team(p_workspace_id,v_task.team_id);
  IF v_task.deleted_at IS NOT NULL OR v_task.archived_at IS NOT NULL THEN
    RAISE check_violation USING MESSAGE = 'Task is unavailable';
  END IF;
  RETURN v_task;
END;
$$;

CREATE OR REPLACE FUNCTION public.time_plan_task_estimate(p_task public.time_tasks)
RETURNS integer LANGUAGE sql STABLE SET search_path = '' AS $$
  SELECT p_task.estimate FROM public.time_teams
  WHERE id = p_task.team_id AND estimate_unit = 'minutes';
$$;

CREATE OR REPLACE FUNCTION public.time_plan_append_order(p_member_id uuid,p_plan_date date)
RETURNS numeric LANGUAGE plpgsql SET search_path = '' AS $$
BEGIN
  -- Generation and interactive creation both reserve positions for this planner.
  PERFORM pg_advisory_xact_lock(hashtextextended('time_plan_member:' || p_member_id::text,0));
  RETURN (SELECT coalesce(max(sort_order),0) + 1024 FROM public.time_plans
    WHERE member_id = p_member_id AND plan_date = p_plan_date);
END;
$$;

CREATE OR REPLACE FUNCTION public.time_planner_member_zone(p_workspace_id uuid,p_member_id uuid)
RETURNS text LANGUAGE plpgsql STABLE SECURITY DEFINER SET search_path = '' AS $$
DECLARE
  v_actor uuid := public.time_current_member(p_workspace_id);
  v_zone text;
BEGIN
  IF v_actor IS NULL OR NOT public.time_is_human_actor() THEN
    RAISE insufficient_privilege USING MESSAGE = 'Forbidden';
  END IF;
  SELECT coalesce(s.time_zone,w.time_zone) INTO v_zone
  FROM public.time_members m JOIN public.time_workspaces w ON w.id = m.workspace_id
  LEFT JOIN public.time_member_settings s ON s.member_id = m.id
  WHERE m.id = p_member_id AND m.workspace_id = p_workspace_id AND m.kind = 'human' AND m.status = 'active'
    AND (m.id = v_actor OR EXISTS (SELECT FROM public.time_team_members tm JOIN public.time_team_members actor
      ON actor.team_id = tm.team_id AND actor.member_id = v_actor WHERE tm.member_id = m.id));
  IF NOT FOUND THEN RAISE insufficient_privilege USING MESSAGE = 'Forbidden'; END IF;
  RETURN v_zone;
END;
$$;

CREATE OR REPLACE FUNCTION public.time_validate_plan_fields(p_fields jsonb,p_type text)
RETURNS void LANGUAGE plpgsql SET search_path = '' AS $$
DECLARE
  v_schedule constant text[] := ARRAY['plan_date','time_mode','start_time','duration_minutes','estimate_minutes'];
  v_metadata constant text[] := ARRAY['title','priority_override','location','notes'];
  v_allowed text[] := CASE p_type
    WHEN 'create' THEN v_schedule || v_metadata || ARRAY['kind','member_id','team_id','task_id','new_task']
    WHEN 'update' THEN v_schedule || v_metadata
    WHEN 'move' THEN ARRAY['plan_date','start_time']
    ELSE '{}'::text[] END;
BEGIN
  IF jsonb_typeof(p_fields) IS DISTINCT FROM 'object' OR p_fields - v_allowed <> '{}'
    OR (p_type = 'create' AND NOT p_fields ?& ARRAY['kind','plan_date','time_mode'])
    OR (p_type = 'move' AND NOT p_fields ? 'plan_date')
    OR (p_type = 'update' AND p_fields = '{}')
    OR EXISTS (SELECT FROM jsonb_each(p_fields) f(key,value) WHERE CASE
      WHEN key IN ('duration_minutes','estimate_minutes','priority_override') THEN jsonb_typeof(value) <> 'null'
        AND (jsonb_typeof(value) <> 'number' OR value::text !~ '^[0-9]+$')
      WHEN key IN ('title','location','notes','start_time') THEN jsonb_typeof(value) NOT IN ('string','null')
      WHEN key = 'new_task' THEN jsonb_typeof(value) <> 'object' OR value - ARRAY['title','fields'] <> '{}'
        OR jsonb_typeof(value->'title') IS DISTINCT FROM 'string'
        OR (value ? 'fields' AND jsonb_typeof(value->'fields') <> 'object')
      ELSE jsonb_typeof(value) <> 'string' END)
    OR (p_fields ? 'plan_date' AND p_fields->>'plan_date' !~ '^[0-9]{4}-[0-9]{2}-[0-9]{2}$')
    OR (p_fields ? 'time_mode' AND p_fields->>'time_mode' NOT IN ('timed','date_only','all_day'))
    OR p_fields->>'start_time' !~ '^([01][0-9]|2[0-3]):[0-5][0-9]$'
  THEN RAISE invalid_parameter_value USING MESSAGE = 'Invalid plan fields'; END IF;
END;
$$;

CREATE OR REPLACE FUNCTION public.time_resolve_plan_schedule(p_plan public.time_plans,p_patch jsonb,p_task_estimate integer)
RETURNS public.time_plans LANGUAGE plpgsql SET search_path = '' AS $$
DECLARE
  v_mode text := coalesce(p_patch->>'time_mode',p_plan.time_mode);
  v_date date := coalesce((p_patch->>'plan_date')::date,p_plan.plan_date);
  v_clock time := coalesce((p_patch->>'start_time')::time,(p_plan.starts_at AT TIME ZONE p_plan.time_zone)::time);
  v_zone text := p_plan.time_zone;
BEGIN
  IF v_zone IS NULL OR (p_plan.series_id IS NULL AND p_patch ?| ARRAY['plan_date','start_time']) THEN
    -- A moved task can leave its owner outside the new team. An editor of
    -- the destination team still schedules in that owner's zone.
    SELECT coalesce(s.time_zone,w.time_zone) INTO v_zone FROM public.time_workspaces w
    LEFT JOIN public.time_member_settings s ON s.member_id = p_plan.member_id
    WHERE w.id = p_plan.workspace_id;
  END IF;
  IF v_date IS DISTINCT FROM p_plan.plan_date THEN
    p_plan.sort_order := public.time_plan_append_order(p_plan.member_id,v_date);
  END IF;
  IF v_mode = 'timed' THEN
    IF v_clock IS NULL OR (p_patch ? 'start_time' AND p_patch->>'start_time' IS NULL)
      OR p_patch->>'estimate_minutes' IS NOT NULL THEN
      RAISE check_violation USING MESSAGE = 'Timed slots need a start time and duration';
    END IF;
    IF v_date IS DISTINCT FROM p_plan.plan_date OR v_zone IS DISTINCT FROM p_plan.time_zone OR p_patch ? 'start_time' THEN
      p_plan.starts_at := (v_date + v_clock) AT TIME ZONE v_zone;
      -- PostgreSQL resolves a repeated wall-clock minute to the later
      -- instant. A skipped minute has no instant and cannot round-trip.
      IF p_plan.starts_at AT TIME ZONE v_zone <> v_date + v_clock THEN
        RAISE check_violation USING MESSAGE = 'Start time does not exist in the planner time zone';
      END IF;
    END IF;
    IF p_patch ? 'duration_minutes' THEN p_plan.duration_minutes := (p_patch->>'duration_minutes')::integer; END IF;
    p_plan.duration_minutes := coalesce(p_plan.duration_minutes,CASE WHEN p_task_estimate <= 1440 THEN p_task_estimate END,
      (SELECT default_slot_minutes FROM public.time_planner_preferences WHERE member_id = p_plan.member_id),30);
  ELSE
    IF p_patch->>'start_time' IS NOT NULL OR p_patch->>'duration_minutes' IS NOT NULL
      OR (v_mode = 'all_day' AND p_patch->>'estimate_minutes' IS NOT NULL) THEN
      RAISE check_violation USING MESSAGE = 'Time fields do not match the plan mode';
    END IF;
    p_plan.starts_at := NULL;
    p_plan.duration_minutes := NULL;
  END IF;
  p_plan.estimate_minutes := CASE WHEN v_mode = 'date_only' THEN CASE
    WHEN p_patch ? 'estimate_minutes' THEN (p_patch->>'estimate_minutes')::integer
    WHEN p_plan.time_mode = 'date_only' THEN p_plan.estimate_minutes
    ELSE p_task_estimate END END;
  p_plan.time_zone := v_zone;
  p_plan.time_mode := v_mode;
  IF v_mode <> 'all_day' THEN p_plan.span_days := 1; END IF;
  p_plan.plan_date := v_date;
  RETURN p_plan;
END;
$$;

CREATE OR REPLACE FUNCTION public.time_create_plan(p_workspace_id uuid,p_request_id uuid,p_fields jsonb)
RETURNS public.time_plans LANGUAGE plpgsql SECURITY DEFINER SET search_path = '' AS $$
DECLARE
  v_actor uuid := public.time_lock_actor(p_workspace_id,'member');
  v_digest bytea := sha256(convert_to(p_fields::text,'UTF8'));
  v_request public.time_plan_create_requests;
  v_task public.time_tasks;
  v_plan public.time_plans;
  v_new_task jsonb := p_fields->'new_task';
BEGIN
  IF p_request_id IS NULL THEN RAISE invalid_parameter_value USING MESSAGE = 'Request ID is required'; END IF;
  PERFORM public.time_validate_plan_fields(p_fields,'create');
  SELECT * INTO v_request FROM public.time_plan_create_requests
  WHERE workspace_id = p_workspace_id AND actor_member_id = v_actor AND request_id = p_request_id;
  IF FOUND THEN
    SELECT * INTO v_plan FROM public.time_plans WHERE id = v_request.plan_id;
    IF NOT FOUND THEN RAISE check_violation USING MESSAGE = 'Plan from this request has been purged'; END IF;
    PERFORM public.time_require_plan_editor(p_workspace_id,v_plan.team_id,v_plan.member_id,v_actor);
    PERFORM public.time_plan_task(p_workspace_id,v_plan.task_id);
    IF v_request.payload_digest <> v_digest THEN
      RAISE invalid_parameter_value USING MESSAGE = 'Request ID was used with different plan data';
    END IF;
    RETURN v_plan;
  END IF;

  v_plan := jsonb_populate_record(NULL::public.time_plans,p_fields);
  v_plan.workspace_id := p_workspace_id;
  IF v_plan.kind = 'task' THEN
    IF (v_plan.task_id IS NULL) = (v_new_task IS NULL) OR (v_new_task IS NOT NULL AND v_plan.team_id IS NULL) THEN
      RAISE invalid_parameter_value USING MESSAGE = 'Select one existing or new task';
    END IF;
    IF v_new_task IS NOT NULL THEN
      v_plan.task_id := public.time_create_task(p_workspace_id,v_plan.team_id,v_new_task->>'title',
        gen_random_uuid(),coalesce(v_new_task->'fields','{}'));
    END IF;
    v_task := public.time_plan_task(p_workspace_id,v_plan.task_id);
    IF v_task.completed_at IS NOT NULL OR v_task.canceled_at IS NOT NULL THEN
      RAISE check_violation USING MESSAGE = 'Task is closed';
    END IF;
    IF v_plan.team_id IS NOT NULL AND v_plan.team_id <> v_task.team_id THEN
      RAISE check_violation USING MESSAGE = 'Plan team must match the task team';
    END IF;
    v_plan.team_id := v_task.team_id;
    IF v_plan.member_id IS NULL AND public.time_has_team_role(v_plan.team_id,'team_admin')
      AND public.time_task_member_is_eligible(p_workspace_id,v_plan.team_id,v_task.assignee_member_id,'human') THEN
      v_plan.member_id := v_task.assignee_member_id;
    END IF;
  ELSIF v_plan.kind <> 'meeting' OR v_plan.task_id IS NOT NULL OR v_new_task IS NOT NULL OR v_plan.team_id IS NULL THEN
    RAISE invalid_parameter_value USING MESSAGE = 'Meetings need a team and cannot have a task';
  END IF;
  v_plan.member_id := coalesce(v_plan.member_id,v_actor);
  PERFORM public.time_require_plan_editor(p_workspace_id,v_plan.team_id,v_plan.member_id,v_actor);
  IF NOT public.time_task_member_is_eligible(p_workspace_id,v_plan.team_id,v_plan.member_id,'human') THEN
    RAISE insufficient_privilege USING MESSAGE = 'Planner owner must be an active human teammate';
  END IF;
  -- Creation uses the same schedule resolver as a patch against an empty slot.
  v_plan.plan_date := NULL;
  v_plan.time_mode := NULL;
  v_plan := public.time_resolve_plan_schedule(v_plan,p_fields,public.time_plan_task_estimate(v_task));
  INSERT INTO public.time_plans (workspace_id,team_id,member_id,task_id,kind,title,plan_date,time_zone,
    time_mode,starts_at,duration_minutes,estimate_minutes,priority_override,location,notes,sort_order,created_by,updated_by)
  VALUES (p_workspace_id,v_plan.team_id,v_plan.member_id,v_plan.task_id,v_plan.kind,btrim(v_plan.title),v_plan.plan_date,
    v_plan.time_zone,v_plan.time_mode,v_plan.starts_at,v_plan.duration_minutes,v_plan.estimate_minutes,
    v_plan.priority_override,v_plan.location,v_plan.notes,v_plan.sort_order,v_actor,v_actor)
  RETURNING * INTO v_plan;
  INSERT INTO public.time_plan_create_requests (workspace_id,actor_member_id,request_id,plan_id,payload_digest)
  VALUES (p_workspace_id,v_actor,p_request_id,v_plan.id,v_digest);
  RETURN v_plan;
END;
$$;

CREATE OR REPLACE FUNCTION public.time_apply_plan_action(
  p_workspace_id uuid,p_plan_id uuid,p_expected_revision integer,p_action jsonb
) RETURNS public.time_plans LANGUAGE plpgsql SECURITY DEFINER SET search_path = '' AS $$
DECLARE
  v_actor uuid := public.time_lock_actor(p_workspace_id,'member');
  v_type text := p_action->>'type';
  v_fields jsonb := p_action - 'type';
  v_before public.time_plans;
  v_plan public.time_plans;
  v_task public.time_tasks;
BEGIN
  IF v_type IS NULL OR v_type NOT IN ('update','move','complete','cancel','reopen','trash','restore') THEN
    RAISE invalid_parameter_value USING MESSAGE = 'Invalid plan action';
  END IF;
  PERFORM public.time_validate_plan_fields(v_fields,v_type);
  SELECT * INTO v_before FROM public.time_plans WHERE workspace_id = p_workspace_id AND id = p_plan_id;
  IF NOT FOUND THEN RAISE insufficient_privilege USING MESSAGE = 'Forbidden'; END IF;
  PERFORM public.time_require_plan_editor(p_workspace_id,v_before.team_id,v_before.member_id,v_actor);
  v_task := public.time_plan_task(p_workspace_id,v_before.task_id);
  -- Match the lock order of task lifecycle writes (task before plan).
  SELECT * INTO v_before FROM public.time_plans WHERE workspace_id = p_workspace_id AND id = p_plan_id FOR UPDATE;
  IF NOT FOUND THEN RAISE insufficient_privilege USING MESSAGE = 'Forbidden'; END IF;
  PERFORM public.time_require_plan_editor(p_workspace_id,v_before.team_id,v_before.member_id,v_actor);
  IF v_before.source = 'calendar' AND v_before.member_id <> v_actor THEN
    RAISE insufficient_privilege USING MESSAGE = 'Forbidden';
  END IF;
  IF v_before.is_read_only AND v_type IN ('update','move') AND
    v_fields ?| ARRAY['title','plan_date','time_mode','start_time','duration_minutes','notes','location'] THEN
    RAISE check_violation USING MESSAGE = 'Calendar event is read only';
  END IF;
  IF v_before.revision IS DISTINCT FROM p_expected_revision THEN
    RAISE SQLSTATE 'PT409' USING MESSAGE = 'stale_revision';
  END IF;
  IF (v_before.deleted_at IS NOT NULL) <> (v_type = 'restore') THEN
    RAISE check_violation USING MESSAGE = 'Plan is not in the requested state';
  END IF;
  IF v_type IN ('complete','cancel') AND (v_before.completed_at IS NOT NULL OR v_before.canceled_at IS NOT NULL) THEN
    RAISE check_violation USING MESSAGE = 'Plan is already closed';
  END IF;
  IF v_type = 'reopen' AND (v_task.completed_at IS NOT NULL OR v_task.canceled_at IS NOT NULL) THEN
    RAISE check_violation USING MESSAGE = 'Reopen the linked task to reopen this plan';
  END IF;

  v_plan := v_before;
  CASE v_type
    WHEN 'update','move' THEN
      v_plan := public.time_resolve_plan_schedule(v_plan,v_fields,public.time_plan_task_estimate(v_task));
      IF v_fields ? 'title' THEN v_plan.title := btrim(v_fields->>'title'); END IF;
      IF v_fields ? 'priority_override' THEN v_plan.priority_override := (v_fields->>'priority_override')::smallint; END IF;
      IF v_fields ? 'location' THEN v_plan.location := v_fields->>'location'; END IF;
      IF v_fields ? 'notes' THEN v_plan.notes := v_fields->>'notes'; END IF;
    WHEN 'complete' THEN v_plan.completed_at := statement_timestamp();
    WHEN 'cancel' THEN v_plan.canceled_at := statement_timestamp();
    WHEN 'reopen' THEN v_plan.completed_at := NULL; v_plan.canceled_at := NULL; v_plan.closed_by_event_id := NULL;
    WHEN 'trash' THEN v_plan.deleted_at := statement_timestamp();
    WHEN 'restore' THEN v_plan.deleted_at := NULL;
  END CASE;
  IF v_plan IS NOT DISTINCT FROM v_before THEN RETURN v_before; END IF;
  UPDATE public.time_plans SET title = v_plan.title,plan_date = v_plan.plan_date,time_zone = v_plan.time_zone,
    time_mode = v_plan.time_mode,starts_at = v_plan.starts_at,duration_minutes = v_plan.duration_minutes,
    estimate_minutes = v_plan.estimate_minutes,priority_override = v_plan.priority_override,
    location = v_plan.location,notes = v_plan.notes,sort_order = v_plan.sort_order,
    span_days = v_plan.span_days,
    completed_at = v_plan.completed_at,canceled_at = v_plan.canceled_at,closed_by_event_id = v_plan.closed_by_event_id,
    deleted_at = v_plan.deleted_at,updated_by = v_actor
  WHERE id = p_plan_id RETURNING * INTO v_plan;
  RETURN v_plan;
END;
$$;

CREATE OR REPLACE FUNCTION public.time_reorder_plans(
  p_workspace_id uuid,p_member_id uuid,p_plan_date date,p_items jsonb
) RETURNS SETOF public.time_plans LANGUAGE plpgsql SECURITY DEFINER SET search_path = '' AS $$
DECLARE
  v_actor uuid := public.time_lock_actor(p_workspace_id,'member');
  v_ids uuid[];
  v_item record;
  v_plan public.time_plans;
BEGIN
  IF jsonb_typeof(p_items) IS DISTINCT FROM 'array' OR jsonb_array_length(p_items) NOT BETWEEN 1 AND 300
    OR EXISTS (SELECT FROM jsonb_array_elements(p_items) i(value) WHERE jsonb_typeof(value) <> 'object'
      OR value - ARRAY['id','revision'] <> '{}' OR jsonb_typeof(value->'id') IS DISTINCT FROM 'string'
      OR jsonb_typeof(value->'revision') IS DISTINCT FROM 'number' OR value->>'revision' !~ '^[1-9][0-9]*$') THEN
    RAISE invalid_parameter_value USING MESSAGE = 'Expected 1–300 plans with revisions';
  END IF;
  SELECT array_agg(DISTINCT i.id) INTO v_ids FROM jsonb_to_recordset(p_items) i(id uuid,revision integer);
  IF cardinality(v_ids) <> jsonb_array_length(p_items) OR p_member_id IS NULL OR p_plan_date IS NULL THEN
    RAISE invalid_parameter_value USING MESSAGE = 'Select distinct plans for one member and day';
  END IF;
  FOR v_item IN SELECT * FROM jsonb_to_recordset(p_items) i(id uuid,revision integer) ORDER BY i.id LOOP
    SELECT * INTO v_plan FROM public.time_plans p WHERE p.id = v_item.id AND p.workspace_id = p_workspace_id;
    IF NOT FOUND THEN RAISE insufficient_privilege USING MESSAGE = 'Forbidden'; END IF;
    PERFORM public.time_require_plan_editor(p_workspace_id,v_plan.team_id,v_plan.member_id,v_actor);
    PERFORM public.time_plan_task(p_workspace_id,v_plan.task_id);
    SELECT * INTO v_plan FROM public.time_plans p WHERE p.id = v_item.id FOR UPDATE;
    IF v_plan.source = 'calendar' AND v_plan.member_id <> v_actor THEN
      RAISE insufficient_privilege USING MESSAGE = 'Forbidden';
    END IF;
    IF NOT FOUND THEN RAISE insufficient_privilege USING MESSAGE = 'Forbidden'; END IF;
    PERFORM public.time_require_plan_editor(p_workspace_id,v_plan.team_id,v_plan.member_id,v_actor);
    IF v_plan.revision IS DISTINCT FROM v_item.revision THEN
      RAISE SQLSTATE 'PT409' USING MESSAGE = 'stale_revision';
    END IF;
    IF v_plan.member_id <> p_member_id OR v_plan.plan_date <> p_plan_date OR v_plan.deleted_at IS NOT NULL THEN
      RAISE check_violation USING MESSAGE = 'Plans must be available and share the reorder day and owner';
    END IF;
  END LOOP;
  -- Permute the selected ranks. The ranks of hidden, deleted and unselected
  -- slots are reserved, so they keep their original place within the day.
  WITH ranks AS (
    SELECT p.sort_order,row_number() OVER (ORDER BY p.sort_order) AS position
    FROM public.time_plans p WHERE p.id = ANY(v_ids)
  )
  UPDATE public.time_plans p SET sort_order = r.sort_order,updated_by = v_actor
  FROM jsonb_array_elements(p_items) WITH ORDINALITY AS i(value,position) JOIN ranks r USING (position)
  WHERE p.id = (i.value->>'id')::uuid AND p.sort_order <> r.sort_order;
  RETURN QUERY SELECT p.* FROM public.time_plans p WHERE p.id = ANY(v_ids) ORDER BY p.sort_order;
END;
$$;

CREATE OR REPLACE FUNCTION public.time_save_planner_preferences(p_workspace_id uuid,p_patch jsonb)
RETURNS public.time_planner_preferences LANGUAGE plpgsql SECURITY DEFINER SET search_path = '' AS $$
DECLARE
  v_actor uuid := public.time_lock_actor(p_workspace_id,'member');
  v_before public.time_planner_preferences;
  v_after public.time_planner_preferences;
BEGIN
  IF jsonb_typeof(p_patch) IS DISTINCT FROM 'object' OR p_patch - ARRAY['goal_minutes','work_weekdays',
    'planner_sort','planner_agenda','default_slot_minutes','goals_grouping','today_goals_collapsed'] <> '{}'
    OR EXISTS (SELECT FROM jsonb_each(p_patch) f(key,value) WHERE CASE
      WHEN key IN ('goal_minutes','default_slot_minutes') THEN jsonb_typeof(value) <> 'number' OR value::text !~ '^[0-9]+$'
      WHEN key = 'work_weekdays' THEN jsonb_typeof(value) <> 'array' OR EXISTS (
        SELECT FROM jsonb_array_elements(CASE WHEN jsonb_typeof(value) = 'array' THEN value ELSE '[]' END) AS day(value)
        WHERE day.value::text !~ '^[1-7]$')
      WHEN key = 'today_goals_collapsed' THEN jsonb_typeof(value) <> 'boolean'
      ELSE jsonb_typeof(value) <> 'string' END) THEN
    RAISE invalid_parameter_value USING MESSAGE = 'Invalid planner preferences';
  END IF;
  INSERT INTO public.time_planner_preferences (workspace_id,member_id,created_by,updated_by)
  VALUES (p_workspace_id,v_actor,v_actor,v_actor) ON CONFLICT (member_id) DO NOTHING;
  SELECT * INTO v_before FROM public.time_planner_preferences WHERE member_id = v_actor FOR UPDATE;
  v_after := jsonb_populate_record(v_before,p_patch);
  v_after.work_weekdays := ARRAY(SELECT DISTINCT day FROM unnest(v_after.work_weekdays) day ORDER BY day);
  IF v_after IS NOT DISTINCT FROM v_before THEN RETURN v_before; END IF;
  UPDATE public.time_planner_preferences SET goal_minutes = v_after.goal_minutes,work_weekdays = v_after.work_weekdays,
    planner_sort = v_after.planner_sort,planner_agenda = v_after.planner_agenda,
    default_slot_minutes = v_after.default_slot_minutes,goals_grouping = v_after.goals_grouping,
    today_goals_collapsed = v_after.today_goals_collapsed,updated_at = statement_timestamp(),
    updated_by = v_actor,revision = revision + 1
  WHERE member_id = v_actor RETURNING * INTO v_after;
  RETURN v_after;
END;
$$;

CREATE OR REPLACE FUNCTION public.time_prepare_plan()
RETURNS trigger LANGUAGE plpgsql SET search_path = '' AS $$
BEGIN
  IF TG_OP = 'INSERT' OR NEW.time_zone IS DISTINCT FROM OLD.time_zone THEN
    -- Recurrence inserts validate their IANA zone once, and the recurrence
    -- trigger makes that identity immutable. Keep this as nested IFs so the
    -- planner cannot also run the costly pg_timezone_names scan per child.
    IF NOT EXISTS (
      SELECT FROM public.time_recurrence_series s
      WHERE s.id = NEW.series_id AND s.workspace_id = NEW.workspace_id
        AND s.team_id = NEW.team_id AND s.member_id = NEW.member_id
        AND s.time_zone = NEW.time_zone
    ) THEN
      IF NOT EXISTS (SELECT FROM pg_timezone_names WHERE name = NEW.time_zone) THEN
        RAISE check_violation USING MESSAGE = 'Expected a planner time zone';
      END IF;
    END IF;
  END IF;
  IF NEW.starts_at IS NOT NULL AND NEW.plan_date <> (NEW.starts_at AT TIME ZONE NEW.time_zone)::date THEN
    RAISE check_violation USING MESSAGE = 'Plan date must match the local start date';
  END IF;
  IF TG_OP = 'INSERT' OR NEW.member_id IS DISTINCT FROM OLD.member_id THEN
    IF NOT EXISTS (SELECT FROM public.time_members WHERE id = NEW.member_id AND kind = 'human') THEN
      RAISE check_violation USING MESSAGE = 'Planner owner must be human';
    END IF;
  END IF;
  IF NEW.task_id IS NOT NULL AND NOT EXISTS (SELECT FROM public.time_tasks t
    WHERE t.id = NEW.task_id AND t.workspace_id = NEW.workspace_id AND t.team_id = NEW.team_id) THEN
    RAISE check_violation USING MESSAGE = 'Plan team must match the task team';
  END IF;
  IF TG_OP = 'UPDATE' AND NEW IS DISTINCT FROM OLD THEN
    NEW.revision := OLD.revision + 1;
    NEW.updated_at := statement_timestamp();
  END IF;
  RETURN NEW;
END;
$$;

CREATE OR REPLACE FUNCTION public.time_publish_plan_change()
RETURNS trigger LANGUAGE plpgsql SET search_path = '' AS $$
DECLARE
  v_plan public.time_plans := CASE WHEN TG_OP = 'DELETE' THEN OLD ELSE NEW END;
  v_before jsonb := CASE WHEN TG_OP = 'UPDATE' THEN to_jsonb(OLD) ELSE '{}' END;
  v_team_id uuid := coalesce(OLD.team_id,NEW.team_id);
  v_context jsonb;
  v_changes jsonb := '[]';
  v_code text;
BEGIN
  v_code := CASE WHEN TG_OP = 'INSERT' THEN 'plan.created'
    WHEN TG_OP = 'DELETE' THEN 'plan.purged'
    WHEN NEW.deleted_at IS DISTINCT FROM OLD.deleted_at THEN
      CASE WHEN NEW.deleted_at IS NULL THEN 'plan.restored' ELSE 'plan.trashed' END
    WHEN NEW.team_id <> OLD.team_id THEN 'plan.moved'
    WHEN NEW.completed_at IS NOT NULL AND NEW.completed_at IS DISTINCT FROM OLD.completed_at THEN 'plan.completed'
    WHEN NEW.canceled_at IS NOT NULL AND NEW.canceled_at IS DISTINCT FROM OLD.canceled_at THEN 'plan.canceled'
    WHEN NEW.plan_date <> OLD.plan_date OR NEW.starts_at IS DISTINCT FROM OLD.starts_at THEN 'plan.moved'
    ELSE 'plan.updated' END;
  SELECT jsonb_build_object('title',coalesce(v_plan.title,
    (SELECT title FROM public.time_tasks WHERE id = v_plan.task_id),'Task slot')) INTO v_context;
  IF TG_OP <> 'DELETE' THEN
    SELECT coalesce(jsonb_agg(jsonb_build_object('field',f.key,'from',v_before->f.key,'to',f.value)
      ORDER BY f.key),'[]') INTO v_changes
    FROM jsonb_each(to_jsonb(v_plan)) f(key,value)
    WHERE f.key IN ('team_id','member_id','task_id','kind','title','plan_date','time_zone','time_mode','starts_at',
      'duration_minutes','estimate_minutes','priority_override','location','notes','completed_at','canceled_at',
      'closed_by_event_id','sort_order','deleted_at','series_id','occurrence_date','is_exception')
      AND v_before->f.key IS DISTINCT FROM f.value;
    IF v_changes = '[]' THEN RETURN NULL; END IF;
  END IF;
  -- Imported titles and descriptions stay in the plan and the private mirror.
  IF v_plan.source = 'calendar' THEN
    v_context := '{}';
    SELECT coalesce(jsonb_agg(change),'[]') INTO v_changes
    FROM jsonb_array_elements(v_changes) change WHERE change->>'field' NOT IN ('title','notes','location');
  END IF;
  -- Keep source-team history behind both the old and current team boundaries.
  IF v_plan.updated_by IS NOT NULL AND public.time_is_human_actor() AND public.time_is_team_member(v_team_id) THEN
    PERFORM public.time_append_activity(v_plan.workspace_id,v_team_id,v_code,v_plan.id,v_changes,v_context,v_plan.revision);
  ELSE
    INSERT INTO public.time_activity (workspace_id,team_id,event_type,entity_id,changes,context,revision_after,
      actor_kind,via,system_reason,group_kind)
    VALUES (v_plan.workspace_id,v_team_id,v_code,v_plan.id,v_changes,v_context,v_plan.revision,
      'system',CASE WHEN v_plan.source = 'calendar' THEN 'calendar_sync' ELSE 'db' END,'plan_lifecycle','system_run');
  END IF;
  RETURN NULL;
END;
$$;

CREATE OR REPLACE FUNCTION public.time_sync_task_plans()
RETURNS trigger LANGUAGE plpgsql SET search_path = '' AS $$
DECLARE
  v_closed boolean := NEW.completed_at IS NOT NULL OR NEW.canceled_at IS NOT NULL;
  v_state_changed boolean := NEW.completed_at IS DISTINCT FROM OLD.completed_at OR NEW.canceled_at IS DISTINCT FROM OLD.canceled_at;
  v_title_changed boolean := NEW.title IS DISTINCT FROM OLD.title;
  v_event_id uuid;
  v_export record;
  v_link public.time_calendar_links;
  v_snapshot jsonb;
  v_patch jsonb;
BEGIN
  IF v_state_changed AND v_closed AND EXISTS (SELECT FROM public.time_plans p WHERE p.task_id = NEW.id
    AND (p.closed_by_event_id IS NOT NULL OR (p.completed_at IS NULL AND p.canceled_at IS NULL))) THEN
    SELECT a.id INTO v_event_id FROM public.time_activity a WHERE a.workspace_id = NEW.workspace_id
      AND a.entity_type = 'task' AND a.entity_id = NEW.id AND a.event_type = 'task.state_type_changed'
      AND a.revision_after = NEW.revision ORDER BY a.seq DESC LIMIT 1;
    -- System task updates also need a durable marker for reopening.
    IF v_event_id IS NULL THEN
      INSERT INTO public.time_activity (workspace_id,team_id,event_type,entity_id,changes,context,revision_after,
        actor_kind,via,system_reason,group_kind)
      VALUES (NEW.workspace_id,NEW.team_id,'task.state_type_changed',NEW.id,
        jsonb_build_array(jsonb_build_object('field','state_id','from',OLD.state_id,'to',NEW.state_id)),
        jsonb_build_object('title',NEW.title),NEW.revision,'system','db','plan_lifecycle','system_run')
      RETURNING id INTO v_event_id;
    END IF;
  END IF;
  WITH affected AS (
    SELECT p.id,v_state_changed AND (p.closed_by_event_id IS NOT NULL OR
      (v_closed AND p.completed_at IS NULL AND p.canceled_at IS NULL)) AS sync_state
    FROM public.time_plans p WHERE p.task_id = NEW.id
  )
  UPDATE public.time_plans p SET team_id = NEW.team_id,
    completed_at = CASE WHEN a.sync_state THEN NEW.completed_at ELSE p.completed_at END,
    canceled_at = CASE WHEN a.sync_state THEN NEW.canceled_at ELSE p.canceled_at END,
    closed_by_event_id = CASE WHEN a.sync_state THEN v_event_id ELSE p.closed_by_event_id END,
    updated_by = public.time_current_member(NEW.workspace_id)
  FROM affected a WHERE p.id = a.id AND (p.team_id <> NEW.team_id OR a.sync_state);

  -- Task title is inherited only when the slot has no user override. Queue the
  -- effective title directly so a rename does not change plan revisions.
  IF v_title_changed THEN
    FOR v_export IN
      SELECT l AS link,p AS plan,ac.settings FROM public.time_calendar_links l
      JOIN public.time_plans p ON p.id = l.plan_id
      JOIN public.time_calendar_calendars c ON c.id = l.calendar_id
      JOIN public.time_calendar_accounts ac ON ac.id = c.account_id
      JOIN public.time_members m ON m.id = p.member_id AND m.status = 'active'
      WHERE p.task_id = NEW.id AND p.title IS NULL AND p.deleted_at IS NULL AND p.time_mode <> 'date_only'
        AND p.team_id = NEW.team_id AND l.member_id = p.member_id AND c.member_id = p.member_id
        AND l.origin = 'orbit' AND l.can_write AND l.state NOT IN ('paused','detached','remote_deleted')
        AND ac.status = 'active' AND ac.access_mode = 'read_write'
        AND ac.settings->>'export_title_mode' = 'full'
        AND c.state = 'active' AND c.read_enabled AND c.access_role IN ('writer','owner')
        AND EXISTS (SELECT FROM public.time_team_members tm JOIN public.time_teams t ON t.id = tm.team_id
          WHERE tm.team_id = c.team_id AND tm.member_id = c.member_id AND t.archived_at IS NULL)
        AND EXISTS (SELECT FROM public.time_team_members tm JOIN public.time_teams t ON t.id = tm.team_id
          WHERE tm.team_id = NEW.team_id AND tm.member_id = p.member_id AND t.archived_at IS NULL)
      ORDER BY p.id FOR UPDATE OF p,l
    LOOP
      v_link := v_export.link;
      v_snapshot := public.time_calendar_plan_snapshot(v_export.plan,v_export.settings);
      IF v_link.state = 'pending_export' THEN
        PERFORM public.time_calendar_queue(v_link,'insert',v_snapshot,(v_export.plan).revision);
      ELSE
        v_patch := public.time_calendar_patch(v_link.baseline,v_snapshot,
          ARRAY(SELECT jsonb_array_elements_text(v_link.conflict->'groups')));
        PERFORM public.time_calendar_queue(v_link,'patch',v_patch,(v_export.plan).revision);
        UPDATE public.time_calendar_links SET state = CASE WHEN v_patch = '{}' THEN 'synced' ELSE 'pending_push' END,
          error_code = NULL WHERE id = v_link.id AND conflict IS NULL AND state <> 'error';
      END IF;
    END LOOP;
  END IF;
  RETURN NULL;
END;
$$;

REVOKE ALL ON FUNCTION
  public.time_require_plan_editor(uuid,uuid,uuid,uuid),public.time_plan_task(uuid,uuid),
  public.time_plan_task_estimate(public.time_tasks),public.time_plan_append_order(uuid,date),
  public.time_planner_member_zone(uuid,uuid),
  public.time_validate_plan_fields(jsonb,text),public.time_resolve_plan_schedule(public.time_plans,jsonb,integer),
  public.time_create_plan(uuid,uuid,jsonb),public.time_apply_plan_action(uuid,uuid,integer,jsonb),
  public.time_reorder_plans(uuid,uuid,date,jsonb),public.time_save_planner_preferences(uuid,jsonb),
  public.time_prepare_plan(),public.time_publish_plan_change(),public.time_sync_task_plans()
  FROM PUBLIC,anon,authenticated,service_role;
GRANT EXECUTE ON FUNCTION public.time_create_plan(uuid,uuid,jsonb),
  public.time_apply_plan_action(uuid,uuid,integer,jsonb),public.time_reorder_plans(uuid,uuid,date,jsonb),
  public.time_save_planner_preferences(uuid,jsonb),public.time_planner_member_zone(uuid,uuid) TO authenticated;
