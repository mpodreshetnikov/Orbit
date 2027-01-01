CREATE OR REPLACE FUNCTION public.time_recurrence_dates(p_series public.time_recurrence_series,p_from date,p_through date)
RETURNS SETOF date LANGUAGE sql STABLE SET search_path = '' AS $$
  WITH bounds AS (
    SELECT CASE WHEN p_series.end_kind = 'after' THEN p_series.anchor_date
      ELSE greatest(p_series.anchor_date,p_from) END AS first_day,
      least(p_through,coalesce(p_series.end_date,p_through)) AS last_day
  ), dates AS (
    SELECT b.first_day + d.day AS day FROM bounds b CROSS JOIN LATERAL generate_series(0,b.last_day - b.first_day) d(day)
  ), numbered AS (
    SELECT day,row_number() OVER (ORDER BY day) AS occurrence_number FROM dates
    WHERE CASE p_series.frequency
      WHEN 'day' THEN (day - p_series.anchor_date) % p_series.interval = 0
      WHEN 'week' THEN ((day - p_series.anchor_date + extract(isodow FROM p_series.anchor_date)::integer - 1) / 7)
        % p_series.interval = 0 AND extract(isodow FROM day)::smallint = ANY(p_series.weekdays)
      WHEN 'month' THEN ((extract(year FROM day) - extract(year FROM p_series.anchor_date)) * 12
        + extract(month FROM day) - extract(month FROM p_series.anchor_date)) % p_series.interval = 0
        AND CASE p_series.monthly_pattern WHEN 'weekday_ordinal' THEN
          extract(isodow FROM day)::smallint = ANY(p_series.weekdays) AND CASE WHEN p_series.month_ordinal = 5
            THEN extract(month FROM day + 7) <> extract(month FROM day)
            ELSE (extract(day FROM day)::integer - 1) / 7 + 1 = p_series.month_ordinal END
          ELSE extract(day FROM day) = extract(day FROM p_series.anchor_date) END
      WHEN 'year' THEN (extract(year FROM day) - extract(year FROM p_series.anchor_date)) % p_series.interval = 0
        AND extract(month FROM day) = extract(month FROM p_series.anchor_date)
        AND extract(day FROM day) = extract(day FROM p_series.anchor_date) END
      AND (p_series.start_time IS NULL OR ((day + p_series.start_time) AT TIME ZONE p_series.time_zone)
        AT TIME ZONE p_series.time_zone = day + p_series.start_time)
  )
  SELECT day FROM numbered WHERE day >= p_from AND (p_series.end_count IS NULL OR occurrence_number <= p_series.end_count)
  ORDER BY day;
$$;

CREATE OR REPLACE FUNCTION public.time_series_for_update(p_workspace_id uuid,p_series_id uuid,p_expected_revision integer,p_actor uuid)
RETURNS public.time_recurrence_series LANGUAGE plpgsql SET search_path = '' AS $$
DECLARE
  v_series public.time_recurrence_series;
BEGIN
  SELECT * INTO v_series FROM public.time_recurrence_series
  WHERE workspace_id = p_workspace_id AND id = p_series_id AND member_id = p_actor FOR NO KEY UPDATE;
  IF NOT FOUND THEN RAISE insufficient_privilege USING MESSAGE = 'Forbidden'; END IF;
  PERFORM public.time_require_task_team(p_workspace_id,v_series.team_id);
  IF v_series.revision IS DISTINCT FROM p_expected_revision THEN
    RAISE SQLSTATE 'PT409' USING MESSAGE = 'stale_revision';
  END IF;
  RETURN v_series;
END;
$$;

CREATE OR REPLACE FUNCTION public.time_merge_recurrence(p_before public.time_recurrence_series,p_fields jsonb)
RETURNS public.time_recurrence_series LANGUAGE plpgsql SET search_path = '' AS $$
DECLARE
  v_series public.time_recurrence_series;
  v_default_weekday smallint[];
BEGIN
  IF jsonb_typeof(p_fields) IS DISTINCT FROM 'object' OR p_fields - ARRAY['team_id','kind','title','project_id','direction_id',
    'time_mode','start_time','duration_minutes','estimate_minutes','task_priority','priority_override','location','notes',
    'task_defaults','anchor_date','preset','frequency','interval','weekdays','monthly_pattern','month_ordinal',
    'end_kind','end_date','end_count'] <> '{}' OR EXISTS (SELECT FROM jsonb_each(p_fields) f(key,value) WHERE CASE
      WHEN key IN ('duration_minutes','estimate_minutes','task_priority','priority_override','interval','month_ordinal','end_count')
        THEN jsonb_typeof(value) <> 'null' AND (jsonb_typeof(value) <> 'number' OR value::text !~ '^[0-9]+$')
      WHEN key = 'weekdays' THEN jsonb_typeof(value) <> 'array' OR EXISTS (
        SELECT FROM jsonb_array_elements(CASE WHEN jsonb_typeof(value) = 'array' THEN value ELSE '[]' END) AS d(day)
        WHERE day::text !~ '^[1-7]$')
      WHEN key = 'task_defaults' THEN jsonb_typeof(value) <> 'object' OR value - ARRAY['labels','color_index'] <> '{}'
        OR (value ? 'labels' AND jsonb_typeof(value->'labels') <> 'array')
      WHEN key IN ('project_id','direction_id','start_time','end_date','monthly_pattern','location','notes')
        THEN jsonb_typeof(value) NOT IN ('string','null')
      ELSE jsonb_typeof(value) <> 'string' END)
    OR p_fields->>'start_time' !~ '^([01][0-9]|2[0-3]):[0-5][0-9]$'
    OR p_fields->>'anchor_date' !~ '^[0-9]{4}-[0-9]{2}-[0-9]{2}$'
    OR p_fields->>'end_date' !~ '^[0-9]{4}-[0-9]{2}-[0-9]{2}$'
  THEN RAISE invalid_parameter_value USING MESSAGE = 'Invalid recurrence fields'; END IF;
  v_series := jsonb_populate_record(p_before,p_fields);
  v_series.title := btrim(v_series.title);
  v_series.preset := coalesce(v_series.preset,'weekly');
  v_series.frequency := CASE v_series.preset WHEN 'daily' THEN 'day' WHEN 'weekdays' THEN 'week'
    WHEN 'weekly' THEN 'week' WHEN 'monthly' THEN 'month' WHEN 'yearly' THEN 'year' ELSE v_series.frequency END;
  IF p_fields->>'preset' = 'custom' AND NOT p_fields ? 'frequency' THEN
    RAISE invalid_parameter_value USING MESSAGE = 'Custom recurrences need a frequency';
  END IF;
  v_series.interval := coalesce(v_series.interval,1);
  v_series.monthly_pattern := CASE WHEN v_series.frequency = 'month' THEN coalesce(v_series.monthly_pattern,'day_of_month') END;
  v_series.month_ordinal := CASE WHEN v_series.monthly_pattern = 'weekday_ordinal' THEN v_series.month_ordinal END;
  v_default_weekday := ARRAY[extract(isodow FROM v_series.anchor_date)::smallint];
  v_series.weekdays := CASE WHEN v_series.preset = 'weekdays' THEN ARRAY[1,2,3,4,5]::smallint[]
    WHEN v_series.frequency = 'week' OR v_series.monthly_pattern = 'weekday_ordinal' THEN
      coalesce(NULLIF(ARRAY(SELECT DISTINCT d FROM unnest(v_series.weekdays) d ORDER BY d),'{}'),v_default_weekday)
    ELSE '{}'::smallint[] END;
  v_series.end_kind := coalesce(v_series.end_kind,'never');
  IF v_series.end_kind <> 'on' THEN v_series.end_date := NULL; END IF;
  IF v_series.end_kind <> 'after' THEN v_series.end_count := NULL; END IF;
  v_series.time_mode := coalesce(v_series.time_mode,'date_only');
  IF v_series.time_mode <> 'timed' THEN
    v_series.start_time := NULL;
    v_series.duration_minutes := NULL;
  ELSE
    v_series.duration_minutes := coalesce(v_series.duration_minutes,30);
  END IF;
  IF v_series.time_mode <> 'date_only' THEN v_series.estimate_minutes := NULL; END IF;
  v_series.task_defaults := coalesce(v_series.task_defaults,'{}');
  v_series.task_priority := coalesce(v_series.task_priority,0);
  IF v_series.kind = 'meeting' THEN
    v_series.project_id := NULL; v_series.direction_id := NULL; v_series.task_defaults := '{}'; v_series.task_priority := 0;
  END IF;
  RETURN v_series;
END;
$$;

CREATE OR REPLACE FUNCTION public.time_check_recurrence_template(p_series public.time_recurrence_series,p_actor uuid)
RETURNS void LANGUAGE plpgsql SET search_path = '' AS $$
BEGIN
  PERFORM public.time_require_task_team(p_series.workspace_id,p_series.team_id);
  PERFORM public.time_attach_task_project(p_series.workspace_id,p_series.team_id,p_series.project_id,p_series.direction_id,p_actor);
  IF p_series.task_defaults ? 'color_index' AND NOT (p_series.task_defaults->'color_index')::text ~ '^[0-4]$' THEN
    RAISE invalid_parameter_value USING MESSAGE = 'Invalid recurrence task color';
  END IF;
  IF EXISTS (SELECT FROM jsonb_array_elements(coalesce(p_series.task_defaults->'labels','[]')) x(value)
    LEFT JOIN public.time_labels l ON l.id = (x.value #>> '{}')::uuid AND l.workspace_id = p_series.workspace_id
      AND NOT l.is_group AND l.archived_at IS NULL AND (l.team_id IS NULL OR l.team_id = p_series.team_id)
    WHERE jsonb_typeof(x.value) <> 'string' OR l.id IS NULL) THEN
    RAISE check_violation USING MESSAGE = 'Recurrence labels must be active in the task team';
  END IF;
END;
$$;

CREATE OR REPLACE FUNCTION public.time_insert_recurrence(p_series public.time_recurrence_series,p_actor uuid)
RETURNS public.time_recurrence_series LANGUAGE plpgsql SET search_path = '' AS $$
BEGIN
  PERFORM public.time_check_recurrence_template(p_series,p_actor);
  p_series.id := gen_random_uuid();
  p_series.created_at := statement_timestamp();
  p_series.updated_at := p_series.created_at;
  p_series.created_by := p_actor;
  p_series.updated_by := p_actor;
  p_series.revision := 1;
  p_series.enabled := true;
  p_series.deleted_at := NULL;
  p_series.materialized_through := NULL;
  INSERT INTO public.time_recurrence_series SELECT p_series.* RETURNING * INTO p_series;
  RETURN p_series;
END;
$$;

CREATE OR REPLACE FUNCTION public.time_fill_recurrence(p_series public.time_recurrence_series,p_from date,p_through date,p_limit integer DEFAULT 400)
RETURNS integer LANGUAGE plpgsql SET search_path = '' AS $$
DECLARE
  v_count integer;
BEGIN
  IF NOT p_series.enabled OR p_series.deleted_at IS NOT NULL OR p_through < p_from THEN RETURN 0; END IF;
  INSERT INTO public.time_plans (workspace_id,team_id,member_id,kind,title,plan_date,time_zone,time_mode,
    starts_at,duration_minutes,estimate_minutes,priority_override,location,notes,sort_order,series_id,occurrence_date)
  SELECT p_series.workspace_id,p_series.team_id,p_series.member_id,p_series.kind,p_series.title,d.day,p_series.time_zone,
    p_series.time_mode,(d.day + p_series.start_time) AT TIME ZONE p_series.time_zone,p_series.duration_minutes,
    p_series.estimate_minutes,p_series.priority_override,p_series.location,p_series.notes,
    public.time_plan_append_order(p_series.member_id,d.day),p_series.id,d.day
  FROM public.time_recurrence_dates(p_series,p_from,p_through) d(day)
  WHERE NOT EXISTS (SELECT FROM public.time_recurrence_exceptions x WHERE x.series_id = p_series.id AND x.occurrence_date = d.day)
    AND NOT EXISTS (SELECT FROM public.time_plans p WHERE p.series_id = p_series.id AND p.occurrence_date = d.day)
  ORDER BY d.day LIMIT p_limit
  ON CONFLICT (series_id,occurrence_date) DO NOTHING;
  GET DIAGNOSTICS v_count = ROW_COUNT;
  UPDATE public.time_recurrence_series SET materialized_through = greatest(materialized_through,p_through)
  WHERE id = p_series.id AND v_count < p_limit AND (materialized_through IS NULL OR materialized_through < p_through);
  IF v_count > 0 THEN
    INSERT INTO public.time_activity (workspace_id,team_id,event_type,entity_id,changes,context,
      actor_kind,via,system_reason,group_kind)
    VALUES (p_series.workspace_id,p_series.team_id,'series.materialized',p_series.id,
      jsonb_build_array(jsonb_build_object('field','occurrence_count','from',0,'to',v_count)),
      jsonb_build_object('title',p_series.title),'system','db','recurrence_generation','system_run');
  END IF;
  RETURN v_count;
END;
$$;

CREATE OR REPLACE FUNCTION public.time_create_series(p_workspace_id uuid,p_request_id uuid,p_fields jsonb)
RETURNS public.time_recurrence_series LANGUAGE plpgsql SECURITY DEFINER SET search_path = '' AS $$
DECLARE
  v_actor uuid := public.time_lock_actor(p_workspace_id,'member');
  v_request public.time_recurrence_requests;
  v_digest bytea := sha256(convert_to(p_fields::text,'UTF8'));
  v_from_plan uuid := (p_fields->>'from_plan_id')::uuid;
  v_from_task uuid := (p_fields->>'from_task_id')::uuid;
  v_series public.time_recurrence_series;
  v_plan public.time_plans;
  v_task public.time_tasks;
  v_today date;
BEGIN
  IF p_request_id IS NULL OR jsonb_typeof(p_fields) IS DISTINCT FROM 'object' OR (v_from_plan IS NOT NULL AND v_from_task IS NOT NULL) THEN
    RAISE invalid_parameter_value USING MESSAGE = 'Expected one recurrence template and a request ID';
  END IF;
  SELECT * INTO v_request FROM public.time_recurrence_requests WHERE workspace_id = p_workspace_id
    AND member_id = v_actor AND request_id = p_request_id;
  IF FOUND THEN
    IF v_request.payload_digest <> v_digest THEN
      RAISE invalid_parameter_value USING MESSAGE = 'Request ID was used with different recurrence fields';
    END IF;
    SELECT * INTO v_series FROM public.time_recurrence_series WHERE id = v_request.series_id;
    PERFORM public.time_require_task_team(p_workspace_id,v_series.team_id);
    RETURN v_series;
  END IF;
  IF v_from_plan IS NOT NULL THEN
    SELECT * INTO v_plan FROM public.time_plans WHERE workspace_id = p_workspace_id AND id = v_from_plan FOR UPDATE;
    IF NOT FOUND OR v_plan.member_id <> v_actor THEN RAISE insufficient_privilege USING MESSAGE = 'Forbidden'; END IF;
    PERFORM public.time_require_task_team(p_workspace_id,v_plan.team_id);
    IF v_plan.deleted_at IS NOT NULL OR v_plan.completed_at IS NOT NULL OR v_plan.canceled_at IS NOT NULL OR v_plan.series_id IS NOT NULL THEN
      RAISE check_violation USING MESSAGE = 'Use an open slot outside an existing series';
    END IF;
    v_from_task := v_plan.task_id;
  END IF;
  IF v_from_task IS NOT NULL THEN
    v_task := public.time_plan_task(p_workspace_id,v_from_task);
    IF v_task.completed_at IS NOT NULL OR v_task.canceled_at IS NOT NULL THEN
      RAISE check_violation USING MESSAGE = 'Use an open task';
    END IF;
    v_series.kind := 'task';
    v_series.team_id := v_task.team_id;
    v_series.title := v_task.title;
    v_series.project_id := v_task.project_id;
    v_series.direction_id := v_task.direction_id;
    v_series.task_priority := v_task.priority;
    v_series.estimate_minutes := public.time_plan_task_estimate(v_task);
    v_series.task_defaults := jsonb_strip_nulls(jsonb_build_object('color_index',v_task.color_index,
      'labels',(SELECT jsonb_agg(label_id ORDER BY label_id) FROM public.time_task_labels WHERE task_id = v_task.id)));
  END IF;
  v_series.workspace_id := p_workspace_id;
  v_series.member_id := v_actor;
  v_series.time_zone := public.time_planner_member_zone(p_workspace_id,v_actor);
  IF v_from_plan IS NOT NULL THEN
    v_series.kind := v_plan.kind;
    v_series.team_id := v_plan.team_id;
    v_series.title := coalesce(v_plan.title,v_series.title);
    v_series.anchor_date := v_plan.plan_date;
    v_series.time_zone := v_plan.time_zone;
    v_series.time_mode := v_plan.time_mode;
    v_series.start_time := (v_plan.starts_at AT TIME ZONE v_plan.time_zone)::time;
    v_series.duration_minutes := v_plan.duration_minutes;
    v_series.estimate_minutes := v_plan.estimate_minutes;
    v_series.priority_override := v_plan.priority_override;
    v_series.location := v_plan.location;
    v_series.notes := v_plan.notes;
  END IF;
  v_series := public.time_merge_recurrence(v_series,p_fields - ARRAY['from_plan_id','from_task_id']);
  v_today := (statement_timestamp() AT TIME ZONE v_series.time_zone)::date;
  IF v_series.anchor_date IS NULL OR v_series.anchor_date NOT BETWEEN v_today - 365 AND v_today + 366
    OR v_series.end_date < v_series.anchor_date THEN
    RAISE check_violation USING MESSAGE = 'Recurrence dates are outside the allowed window';
  END IF;
  IF (v_from_plan IS NOT NULL OR v_from_task IS NOT NULL) AND (v_series.team_id <> coalesce(v_plan.team_id,v_task.team_id)
    OR v_series.kind <> coalesce(v_plan.kind,'task')) THEN
    RAISE check_violation USING MESSAGE = 'The recurrence must share the source team and kind';
  END IF;
  v_series := public.time_insert_recurrence(v_series,v_actor);
  INSERT INTO public.time_recurrence_requests (workspace_id,member_id,request_id,series_id,payload_digest)
  VALUES (p_workspace_id,v_actor,p_request_id,v_series.id,v_digest);
  IF v_from_plan IS NOT NULL AND EXISTS (SELECT FROM public.time_recurrence_dates(v_series,v_plan.plan_date,v_plan.plan_date)) THEN
    IF v_task.source_series_id IS NOT NULL THEN RAISE check_violation USING MESSAGE = 'Task already belongs to a recurrence'; END IF;
    UPDATE public.time_plans SET series_id = v_series.id,occurrence_date = v_plan.plan_date,updated_by = v_actor WHERE id = v_plan.id;
    UPDATE public.time_tasks SET source_series_id = v_series.id,updated_by = v_actor WHERE id = v_plan.task_id;
  END IF;
  PERFORM public.time_fill_recurrence(v_series,v_today,v_today + 89);
  RETURN v_series;
END;
$$;

CREATE OR REPLACE FUNCTION public.time_create_recurrence_task(p_plan public.time_plans)
RETURNS uuid LANGUAGE plpgsql SET search_path = '' AS $$
DECLARE
  v_series public.time_recurrence_series;
  v_project_id uuid;
  v_direction_id uuid;
  v_task public.time_tasks;
BEGIN
  IF p_plan.series_id IS NULL OR p_plan.task_id IS NOT NULL OR p_plan.kind <> 'task' THEN RETURN p_plan.task_id; END IF;
  SELECT * INTO STRICT v_series FROM public.time_recurrence_series WHERE id = p_plan.series_id;
  SELECT p.id INTO v_project_id FROM public.time_projects p JOIN public.time_project_teams t ON t.project_id = p.id
  WHERE p.id = v_series.project_id AND p.deleted_at IS NULL AND t.team_id = p_plan.team_id;
  SELECT d.id INTO v_direction_id FROM public.time_directions d
  WHERE d.id = v_series.direction_id AND d.project_id = v_project_id AND d.deleted_at IS NULL;
  INSERT INTO public.time_tasks (workspace_id,team_id,title,project_id,direction_id,creator_member_id,assignee_member_id,
    estimate,priority,sort_order,color_index,source_series_id)
  SELECT p_plan.workspace_id,p_plan.team_id,coalesce(p_plan.title,v_series.title),v_project_id,v_direction_id,p_plan.member_id,
    CASE WHEN public.time_task_member_is_eligible(p_plan.workspace_id,p_plan.team_id,p_plan.member_id,'human') THEN p_plan.member_id END,
    CASE WHEN t.estimate_unit = 'minutes' THEN p_plan.estimate_minutes END,v_series.task_priority,
    public.time_task_append_order(p_plan.workspace_id,p_plan.team_id,v_project_id,v_direction_id,NULL),
    (v_series.task_defaults->>'color_index')::smallint,p_plan.series_id
  FROM public.time_teams t WHERE t.id = p_plan.team_id AND t.archived_at IS NULL
  RETURNING * INTO v_task;
  IF NOT FOUND THEN RAISE check_violation USING MESSAGE = 'The recurring task team is archived'; END IF;
  INSERT INTO public.time_task_labels (workspace_id,task_id,label_id)
  SELECT DISTINCT p_plan.workspace_id,v_task.id,l.id
  FROM jsonb_array_elements_text(coalesce(v_series.task_defaults->'labels','[]')) x(value)
  JOIN public.time_labels l ON l.id = x.value::uuid AND l.archived_at IS NULL AND NOT l.is_group
    AND l.workspace_id = p_plan.workspace_id AND (l.team_id IS NULL OR l.team_id = p_plan.team_id);
  INSERT INTO public.time_activity (workspace_id,team_id,event_type,entity_id,context,revision_after,
    actor_kind,via,system_reason,group_kind)
  SELECT v_task.workspace_id,v_task.team_id,'task.created',v_task.id,
    jsonb_build_object('title',v_task.title,'identifier',t.key || '-' || v_task.number),v_task.revision,
    'system','db','recurrence_generation','system_run' FROM public.time_teams t WHERE t.id = v_task.team_id;
  RETURN v_task.id;
END;
$$;

CREATE OR REPLACE FUNCTION public.time_materialize_plan_task(p_workspace_id uuid,p_plan_id uuid,p_expected_revision integer)
RETURNS public.time_plans LANGUAGE plpgsql SECURITY DEFINER SET search_path = '' AS $$
DECLARE
  v_actor uuid := public.time_lock_actor(p_workspace_id,'member');
  v_plan public.time_plans;
BEGIN
  SELECT * INTO v_plan FROM public.time_plans WHERE workspace_id = p_workspace_id AND id = p_plan_id FOR UPDATE;
  IF NOT FOUND THEN RAISE insufficient_privilege USING MESSAGE = 'Forbidden'; END IF;
  PERFORM public.time_require_plan_editor(p_workspace_id,v_plan.team_id,v_plan.member_id,v_actor);
  IF v_plan.deleted_at IS NOT NULL THEN RAISE check_violation USING MESSAGE = 'The occurrence is deleted'; END IF;
  IF v_plan.task_id IS NOT NULL THEN
    PERFORM public.time_plan_task(p_workspace_id,v_plan.task_id);
    RETURN v_plan;
  END IF;
  IF v_plan.revision IS DISTINCT FROM p_expected_revision THEN RAISE SQLSTATE 'PT409' USING MESSAGE = 'stale_revision'; END IF;
  IF v_plan.series_id IS NULL OR v_plan.kind <> 'task' OR v_plan.completed_at IS NOT NULL OR v_plan.canceled_at IS NOT NULL THEN
    RAISE check_violation USING MESSAGE = 'Only open task occurrences can be materialized';
  END IF;
  UPDATE public.time_plans SET task_id = public.time_create_recurrence_task(v_plan),updated_by = NULL
  WHERE id = v_plan.id RETURNING * INTO v_plan;
  RETURN v_plan;
END;
$$;

CREATE OR REPLACE FUNCTION public.time_preview_series_action(p_workspace_id uuid,p_series_id uuid,p_occurrence_date date,
  p_reset_exceptions boolean DEFAULT false)
RETURNS jsonb LANGUAGE plpgsql STABLE SECURITY DEFINER SET search_path = '' AS $$
DECLARE
  v_actor uuid := public.time_current_member(p_workspace_id);
  v_series public.time_recurrence_series;
  v_today date;
  v_result jsonb;
BEGIN
  SELECT * INTO v_series FROM public.time_recurrence_series WHERE workspace_id = p_workspace_id AND id = p_series_id
    AND member_id = v_actor AND deleted_at IS NULL;
  IF NOT FOUND OR NOT public.time_is_human_actor() THEN RAISE insufficient_privilege USING MESSAGE = 'Forbidden'; END IF;
  PERFORM public.time_require_task_team(p_workspace_id,v_series.team_id);
  v_today := (statement_timestamp() AT TIME ZONE v_series.time_zone)::date;
  IF p_occurrence_date IS NULL OR p_occurrence_date NOT BETWEEN v_today AND v_today + 366 THEN
    RAISE check_violation USING MESSAGE = 'Select today or a future day within the recurrence horizon';
  END IF;
  SELECT jsonb_build_object('revision',v_series.revision,
    'affected_count',count(*) FILTER (WHERE NOT p.is_exception OR coalesce(p_reset_exceptions,false)),
    'preserved_exceptions',count(*) FILTER (WHERE p.is_exception AND NOT coalesce(p_reset_exceptions,false)))
  INTO v_result FROM public.time_plans p WHERE p.series_id = v_series.id AND p.occurrence_date >= p_occurrence_date
    AND p.plan_date >= v_today AND p.team_id = v_series.team_id AND p.completed_at IS NULL AND p.canceled_at IS NULL
    AND p.deleted_at IS NULL;
  RETURN v_result;
END;
$$;

CREATE OR REPLACE FUNCTION public.time_hide_series_plans(p_series public.time_recurrence_series,p_cut date,p_today date,p_reset boolean)
RETURNS void LANGUAGE sql SET search_path = '' AS $$
  UPDATE public.time_plans SET deleted_at = statement_timestamp(),hidden_by_series = true,updated_by = p_series.updated_by
  WHERE series_id = p_series.id AND occurrence_date >= p_cut AND plan_date >= p_today AND team_id = p_series.team_id
    AND completed_at IS NULL AND canceled_at IS NULL AND deleted_at IS NULL AND (NOT is_exception OR p_reset);
$$;

CREATE OR REPLACE FUNCTION public.time_resume_series_plans(p_series public.time_recurrence_series,p_today date)
RETURNS void LANGUAGE sql SET search_path = '' AS $$
  UPDATE public.time_plans p SET deleted_at = NULL,hidden_by_series = false,updated_by = p_series.updated_by
  FROM public.time_recurrence_dates(p_series,p_today,p_today + 366) d(day)
  WHERE p.series_id = p_series.id AND p.occurrence_date = d.day AND p.plan_date >= p_today AND p.hidden_by_series
    AND NOT p.is_exception AND p.team_id = p_series.team_id
    AND NOT EXISTS (SELECT FROM public.time_recurrence_exceptions x WHERE x.series_id = p.series_id AND x.occurrence_date = d.day)
    AND (p.task_id IS NULL OR EXISTS (SELECT FROM public.time_tasks t
      WHERE t.id = p.task_id AND t.deleted_at IS NULL AND t.archived_at IS NULL));
$$;

CREATE OR REPLACE FUNCTION public.time_transfer_series_plans(p_old public.time_recurrence_series,p_next public.time_recurrence_series,
  p_today date,p_reset boolean)
RETURNS void LANGUAGE plpgsql SET search_path = '' AS $$
BEGIN
  WITH transferred AS (
    UPDATE public.time_plans p SET series_id = p_next.id,title = p_next.title,plan_date = d.day,time_mode = p_next.time_mode,
      starts_at = (d.day + p_next.start_time) AT TIME ZONE p_next.time_zone,duration_minutes = p_next.duration_minutes,
      estimate_minutes = p_next.estimate_minutes,priority_override = p_next.priority_override,location = p_next.location,
      notes = p_next.notes,deleted_at = NULL,hidden_by_series = false,is_exception = false,updated_by = p_next.updated_by,
      sort_order = CASE WHEN p.plan_date = d.day THEN p.sort_order ELSE public.time_plan_append_order(p_next.member_id,d.day) END
    FROM public.time_recurrence_dates(p_next,p_next.anchor_date,p_today + 366) d(day)
    WHERE p.series_id = p_old.id AND p.occurrence_date = d.day AND p.team_id = p_old.team_id AND p.plan_date >= p_today
      AND p.completed_at IS NULL AND p.canceled_at IS NULL AND (NOT p.is_exception OR p_reset)
      AND (p.task_id IS NULL OR EXISTS (SELECT FROM public.time_tasks t
        WHERE t.id = p.task_id AND t.deleted_at IS NULL AND t.archived_at IS NULL))
    RETURNING p.task_id
  )
  UPDATE public.time_tasks SET source_series_id = p_next.id,updated_by = p_next.updated_by
  WHERE id IN (SELECT task_id FROM transferred) AND source_series_id = p_old.id;

  -- A surviving or permanently purged occurrence reserves its date across a split.
  INSERT INTO public.time_recurrence_exceptions (workspace_id,series_id,occurrence_date,kind,permanent)
  SELECT p_next.workspace_id,p_next.id,remembered.occurrence_date,'skip',true FROM (
    SELECT occurrence_date FROM public.time_plans WHERE series_id = p_old.id AND occurrence_date >= p_next.anchor_date
    UNION SELECT occurrence_date FROM public.time_recurrence_exceptions WHERE series_id = p_old.id
      AND occurrence_date >= p_next.anchor_date AND permanent
  ) remembered
  ON CONFLICT (series_id,occurrence_date) DO NOTHING;
END;
$$;

CREATE OR REPLACE FUNCTION public.time_apply_series_action(p_workspace_id uuid,p_series_id uuid,p_expected_revision integer,p_action jsonb)
RETURNS public.time_recurrence_series LANGUAGE plpgsql SECURITY DEFINER SET search_path = '' AS $$
DECLARE
  v_actor uuid := public.time_lock_actor(p_workspace_id,'member');
  v_type text := p_action->>'type';
  v_reset boolean := coalesce((p_action->>'reset_exceptions')::boolean,false);
  v_series public.time_recurrence_series := public.time_series_for_update(p_workspace_id,p_series_id,p_expected_revision,v_actor);
  v_next public.time_recurrence_series;
  v_today date := (statement_timestamp() AT TIME ZONE v_series.time_zone)::date;
  v_cut date := coalesce((p_action->>'occurrence_date')::date,v_today);
  v_fields jsonb := coalesce(p_action->'fields','{}');
BEGIN
  IF jsonb_typeof(p_action) IS DISTINCT FROM 'object' OR v_type IS NULL
    OR v_type NOT IN ('split','end','pause','resume','trash','restore')
    OR p_action - (ARRAY['type'] || CASE v_type WHEN 'split' THEN ARRAY['occurrence_date','reset_exceptions','fields']
      WHEN 'end' THEN ARRAY['occurrence_date','reset_exceptions'] ELSE '{}'::text[] END) <> '{}'
    OR (p_action ? 'reset_exceptions' AND jsonb_typeof(p_action->'reset_exceptions') <> 'boolean')
    OR (v_type IN ('split','end') AND (jsonb_typeof(p_action->'occurrence_date') IS DISTINCT FROM 'string'
      OR p_action->>'occurrence_date' !~ '^[0-9]{4}-[0-9]{2}-[0-9]{2}$'))
    OR (v_type = 'split' AND v_fields ?| ARRAY['team_id','kind','anchor_date']) THEN
    RAISE invalid_parameter_value USING MESSAGE = 'Invalid recurrence action';
  END IF;
  IF (v_series.deleted_at IS NOT NULL) <> (v_type = 'restore') THEN
    RAISE check_violation USING MESSAGE = 'Recurrence is not in the requested state';
  END IF;
  IF v_type IN ('split','end') AND (v_cut NOT BETWEEN v_today AND v_today + 366
    OR NOT EXISTS (SELECT FROM public.time_recurrence_dates(v_series,v_cut,v_cut))) THEN
    RAISE check_violation USING MESSAGE = 'Select a future occurrence of this recurrence';
  END IF;
  IF v_type = 'split' THEN
    v_next := v_series;
    v_next.anchor_date := v_cut;
    v_next.split_from_series_id := v_series.id;
    IF v_series.end_kind = 'after' THEN
      SELECT v_series.end_count - count(*) INTO v_next.end_count
      FROM public.time_recurrence_dates(v_series,v_series.anchor_date,v_cut - 1);
    END IF;
    v_next := public.time_insert_recurrence(public.time_merge_recurrence(v_next,v_fields),v_actor);
    PERFORM public.time_transfer_series_plans(v_series,v_next,v_today,v_reset);
  END IF;
  UPDATE public.time_recurrence_series SET
    enabled = CASE v_type WHEN 'pause' THEN false WHEN 'resume' THEN true ELSE enabled END,
    deleted_at = CASE v_type WHEN 'trash' THEN statement_timestamp() WHEN 'restore' THEN NULL ELSE deleted_at END,
    end_kind = CASE WHEN v_type IN ('split','end') THEN 'on' ELSE end_kind END,
    end_date = CASE WHEN v_type IN ('split','end') THEN v_cut - 1 ELSE end_date END,
    end_count = CASE WHEN v_type IN ('split','end') THEN NULL ELSE end_count END,
    updated_by = v_actor
  WHERE id = v_series.id RETURNING * INTO v_series;
  IF v_type IN ('split','end','pause','trash') THEN
    PERFORM public.time_hide_series_plans(v_series,v_cut,v_today,v_reset);
  ELSIF v_series.enabled THEN
    PERFORM public.time_resume_series_plans(v_series,v_today);
    PERFORM public.time_fill_recurrence(v_series,v_today,v_today + 89);
  END IF;
  IF v_type = 'split' THEN
    PERFORM public.time_fill_recurrence(v_next,v_today,greatest(v_cut,v_today + 89));
    RETURN v_next;
  END IF;
  RETURN v_series;
END;
$$;

CREATE OR REPLACE FUNCTION public.time_backfill_series(p_workspace_id uuid,p_through date)
RETURNS integer LANGUAGE plpgsql SECURITY DEFINER SET search_path = '' AS $$
DECLARE
  v_actor uuid := public.time_lock_actor(p_workspace_id,'member');
  v_today date := (statement_timestamp() AT TIME ZONE public.time_planner_member_zone(p_workspace_id,v_actor))::date;
  v_series_now date;
  v_series public.time_recurrence_series;
  v_count integer := 0;
BEGIN
  IF p_through IS NULL OR p_through NOT BETWEEN v_today AND v_today + 366 THEN
    RAISE check_violation USING MESSAGE = 'Backfill is limited to 366 days ahead';
  END IF;
  FOR v_series IN SELECT s.* FROM public.time_recurrence_series s JOIN public.time_teams t ON t.id = s.team_id
    WHERE s.workspace_id = p_workspace_id AND s.member_id = v_actor AND s.enabled AND s.deleted_at IS NULL
      AND t.archived_at IS NULL AND public.time_is_team_member(s.team_id)
    ORDER BY s.id FOR NO KEY UPDATE OF s LOOP
    v_series_now := (statement_timestamp() AT TIME ZONE v_series.time_zone)::date;
    v_count := v_count + public.time_fill_recurrence(v_series,v_series_now,least(p_through,v_series_now + 366),400 - v_count);
    EXIT WHEN v_count >= 400;
  END LOOP;
  RETURN v_count;
END;
$$;

CREATE OR REPLACE FUNCTION public.time_generate_recurrences(p_now timestamptz DEFAULT statement_timestamp())
RETURNS integer LANGUAGE plpgsql SET search_path = '' AS $$
DECLARE
  v_series public.time_recurrence_series;
  v_plan public.time_plans;
  v_export record;
  v_today date;
  v_count integer := 0;
BEGIN
  -- Prevent overlapping workers. A locked series is picked up on the next run.
  IF NOT pg_try_advisory_xact_lock(hashtextextended('time_recurrence_generation',0)) THEN RETURN 0; END IF;
  FOR v_series IN SELECT s.* FROM public.time_recurrence_series s
    JOIN public.time_members m ON m.id = s.member_id AND m.status = 'active'
    JOIN public.time_workspaces w ON w.id = s.workspace_id AND w.deleted_at IS NULL
    JOIN public.time_teams t ON t.id = s.team_id AND t.archived_at IS NULL
    JOIN public.time_team_members tm ON tm.team_id = s.team_id AND tm.member_id = s.member_id
    WHERE s.enabled AND s.deleted_at IS NULL ORDER BY s.member_id,s.id
    FOR NO KEY UPDATE OF s,t SKIP LOCKED FOR KEY SHARE OF tm SKIP LOCKED LOOP
    v_today := (p_now AT TIME ZONE v_series.time_zone)::date;
    v_count := v_count + public.time_fill_recurrence(v_series,v_today,v_today + 89);
    -- Older recurrence runs can materialize farther ahead than calendar consent.
    -- Attach only unlocked, currently eligible slots that have no existing link.
    FOR v_export IN SELECT p AS plan,d.calendar,d.settings FROM public.time_plans p
      JOIN LATERAL (
        SELECT c AS calendar,a.settings FROM public.time_calendar_calendars c
        JOIN public.time_calendar_accounts a ON a.id = c.account_id
        WHERE c.workspace_id = v_series.workspace_id AND c.member_id = v_series.member_id
          AND c.is_destination AND c.read_enabled AND c.access_role IN ('writer','owner')
          AND c.state = 'active' AND a.status = 'active' AND a.access_mode = 'read_write'
          AND (a.settings->>'export_default' = 'all_timed' AND p.time_mode = 'timed'
            OR a.settings->>'export_default' = 'meetings' AND p.kind = 'meeting')
          AND p.plan_date < v_today + (a.settings->>'export_horizon_days')::integer
        ORDER BY a.connected_at,c.id LIMIT 1
      ) d ON true
      WHERE p.series_id = v_series.id AND p.workspace_id = v_series.workspace_id AND p.member_id = v_series.member_id
        AND p.team_id = v_series.team_id AND p.source = 'native' AND p.time_mode <> 'date_only'
        AND NOT p.is_read_only AND p.canceled_at IS NULL AND p.completed_at IS NULL
        AND p.deleted_at IS NULL AND p.plan_date BETWEEN v_today AND v_today + 89
        AND NOT EXISTS (SELECT FROM public.time_calendar_links l WHERE l.plan_id = p.id)
        -- Detach clears plan_id. The provider ID retains the original plan prefix.
        AND NOT EXISTS (SELECT FROM public.time_calendar_links l WHERE l.origin = 'orbit' AND l.state = 'detached'
          AND l.member_id = p.member_id AND l.workspace_id = p.workspace_id
          AND l.provider_event_id LIKE 'orbit' || replace(p.id::text,'-','') || '%')
      ORDER BY p.plan_date,p.id FOR UPDATE OF p SKIP LOCKED LOOP
      PERFORM public.time_calendar_attach_plan(v_export.plan,v_export.calendar,v_export.settings);
    END LOOP;
    FOR v_plan IN SELECT p.* FROM public.time_plans p WHERE p.series_id = v_series.id AND p.kind = 'task'
      AND p.task_id IS NULL AND p.deleted_at IS NULL AND p.completed_at IS NULL AND p.canceled_at IS NULL
      AND p.plan_date BETWEEN v_today AND v_today + 1 ORDER BY p.plan_date,p.id FOR UPDATE SKIP LOCKED LOOP
      UPDATE public.time_plans SET task_id = public.time_create_recurrence_task(v_plan),updated_by = NULL WHERE id = v_plan.id;
    END LOOP;
  END LOOP;
  RETURN v_count;
END;
$$;

CREATE OR REPLACE FUNCTION public.time_prepare_recurrence()
RETURNS trigger LANGUAGE plpgsql SET search_path = '' AS $$
BEGIN
  IF TG_OP = 'INSERT' THEN
    IF NOT EXISTS (SELECT FROM pg_timezone_names WHERE name = NEW.time_zone) OR NOT EXISTS (
      SELECT FROM public.time_members WHERE id = NEW.member_id AND workspace_id = NEW.workspace_id AND kind = 'human') THEN
      RAISE check_violation USING MESSAGE = 'Expected a human planner owner and IANA time zone';
    END IF;
  ELSIF (NEW.workspace_id,NEW.team_id,NEW.member_id,NEW.kind,NEW.time_zone,NEW.anchor_date,NEW.split_from_series_id)
    IS DISTINCT FROM (OLD.workspace_id,OLD.team_id,OLD.member_id,OLD.kind,OLD.time_zone,OLD.anchor_date,OLD.split_from_series_id) THEN
    RAISE check_violation USING MESSAGE = 'Recurrence identity requires a new series';
  ELSIF to_jsonb(NEW) - ARRAY['materialized_through','updated_by'] <> to_jsonb(OLD) - ARRAY['materialized_through','updated_by'] THEN
    NEW.revision := OLD.revision + 1;
    NEW.updated_at := statement_timestamp();
  END IF;
  RETURN NEW;
END;
$$;

CREATE OR REPLACE FUNCTION public.time_publish_recurrence()
RETURNS trigger LANGUAGE plpgsql SET search_path = '' AS $$
DECLARE
  v_before jsonb := CASE WHEN TG_OP = 'INSERT' THEN '{}' ELSE to_jsonb(OLD) END;
  v_code text;
  v_changes jsonb;
  v_context jsonb := jsonb_build_object('title',NEW.title);
BEGIN
  SELECT coalesce(jsonb_agg(jsonb_build_object('field',f.key,'from',v_before->f.key,'to',f.value)
    ORDER BY f.key),'[]') INTO v_changes FROM jsonb_each(to_jsonb(NEW)) f(key,value)
  WHERE f.key NOT IN ('workspace_id','id','revision','materialized_through','created_at','updated_at','created_by','updated_by')
    AND v_before->f.key IS DISTINCT FROM f.value;
  IF v_changes = '[]' THEN RETURN NULL; END IF;
  v_code := CASE WHEN TG_OP = 'INSERT' THEN 'series.created'
    WHEN NEW.deleted_at IS DISTINCT FROM OLD.deleted_at THEN CASE WHEN NEW.deleted_at IS NULL THEN 'series.restored' ELSE 'series.trashed' END
    WHEN NOT NEW.enabled AND OLD.enabled THEN 'series.paused' ELSE 'series.updated' END;
  IF public.time_is_human_actor() AND public.time_is_team_member(NEW.team_id) THEN
    PERFORM public.time_append_activity(NEW.workspace_id,NEW.team_id,v_code,NEW.id,v_changes,v_context,NEW.revision);
  ELSE
    INSERT INTO public.time_activity (workspace_id,team_id,event_type,entity_id,changes,context,revision_after,
      actor_kind,via,system_reason,group_kind)
    VALUES (NEW.workspace_id,NEW.team_id,v_code,NEW.id,v_changes,v_context,NEW.revision,'system','db','recurrence_placement','system_run');
  END IF;
  RETURN NULL;
END;
$$;

CREATE OR REPLACE FUNCTION public.time_capture_recurrence_exception()
RETURNS trigger LANGUAGE plpgsql SET search_path = '' AS $$
DECLARE
  v_fields constant text[] := ARRAY['title','plan_date','time_mode','starts_at','duration_minutes','estimate_minutes',
    'priority_override','location','notes'];
  v_replacement jsonb;
BEGIN
  IF TG_OP = 'DELETE' THEN
    IF OLD.series_id IS NOT NULL THEN
      INSERT INTO public.time_recurrence_exceptions (workspace_id,series_id,occurrence_date,kind,permanent)
      VALUES (OLD.workspace_id,OLD.series_id,OLD.occurrence_date,'skip',true)
      ON CONFLICT (series_id,occurrence_date) DO UPDATE SET kind = 'skip',permanent = true,replacement = NULL,
        updated_at = statement_timestamp();
    END IF;
    RETURN OLD;
  END IF;
  IF NEW.series_id IS NULL OR NEW.series_id IS DISTINCT FROM OLD.series_id OR NEW.updated_by IS NULL
    OR NEW.hidden_by_series IS DISTINCT FROM OLD.hidden_by_series THEN RETURN NEW; END IF;
  IF NEW.occurrence_date IS DISTINCT FROM OLD.occurrence_date THEN
    RAISE check_violation USING MESSAGE = 'Occurrence identity is immutable';
  END IF;
  IF NEW.deleted_at IS NOT NULL AND OLD.deleted_at IS NULL THEN
    NEW.is_exception := true;
    INSERT INTO public.time_recurrence_exceptions (workspace_id,series_id,occurrence_date,kind)
    VALUES (NEW.workspace_id,NEW.series_id,NEW.occurrence_date,'skip')
    ON CONFLICT (series_id,occurrence_date) DO UPDATE SET kind = 'skip',updated_at = statement_timestamp();
    RETURN NEW;
  END IF;
  SELECT jsonb_object_agg(f.key,f.value) INTO v_replacement FROM jsonb_each(to_jsonb(NEW)) f(key,value)
  WHERE f.key = ANY(v_fields) AND to_jsonb(OLD)->f.key IS DISTINCT FROM f.value;
  IF NEW.deleted_at IS NULL AND (v_replacement IS NOT NULL OR (NEW.completed_at IS NOT NULL AND OLD.completed_at IS NULL))
    AND NEW.task_id IS NULL AND NEW.kind = 'task' THEN
    NEW.task_id := public.time_create_recurrence_task(NEW);
  END IF;
  IF OLD.deleted_at IS NOT NULL AND NEW.deleted_at IS NULL AND NOT OLD.hidden_by_series THEN
    DELETE FROM public.time_recurrence_exceptions WHERE series_id = NEW.series_id AND occurrence_date = NEW.occurrence_date
      AND kind = 'skip' AND NOT permanent RETURNING replacement INTO v_replacement;
    NEW.is_exception := v_replacement IS NOT NULL;
  ELSIF OLD.hidden_by_series AND NEW.deleted_at IS NULL THEN
    NEW.hidden_by_series := false;
    v_replacement := coalesce(v_replacement,'{}');
  END IF;
  IF v_replacement IS NOT NULL THEN
    NEW.is_exception := true;
    INSERT INTO public.time_recurrence_exceptions (workspace_id,series_id,occurrence_date,kind,replacement)
    VALUES (NEW.workspace_id,NEW.series_id,NEW.occurrence_date,'replace',v_replacement)
    ON CONFLICT (series_id,occurrence_date) DO UPDATE SET kind = 'replace',
      replacement = coalesce(time_recurrence_exceptions.replacement,'{}') || EXCLUDED.replacement,
      updated_at = statement_timestamp() WHERE NOT time_recurrence_exceptions.permanent;
  END IF;
  RETURN NEW;
END;
$$;

REVOKE ALL ON FUNCTION public.time_recurrence_dates(public.time_recurrence_series,date,date),
  public.time_series_for_update(uuid,uuid,integer,uuid),public.time_merge_recurrence(public.time_recurrence_series,jsonb),
  public.time_check_recurrence_template(public.time_recurrence_series,uuid),
  public.time_insert_recurrence(public.time_recurrence_series,uuid),
  public.time_fill_recurrence(public.time_recurrence_series,date,date,integer),
  public.time_create_series(uuid,uuid,jsonb),public.time_create_recurrence_task(public.time_plans),
  public.time_materialize_plan_task(uuid,uuid,integer),public.time_preview_series_action(uuid,uuid,date,boolean),
  public.time_hide_series_plans(public.time_recurrence_series,date,date,boolean),
  public.time_resume_series_plans(public.time_recurrence_series,date),
  public.time_transfer_series_plans(public.time_recurrence_series,public.time_recurrence_series,date,boolean),
  public.time_apply_series_action(uuid,uuid,integer,jsonb),public.time_backfill_series(uuid,date),
  public.time_generate_recurrences(timestamptz),public.time_prepare_recurrence(),public.time_publish_recurrence(),
  public.time_capture_recurrence_exception() FROM PUBLIC,anon,authenticated,service_role;
GRANT EXECUTE ON FUNCTION public.time_create_series(uuid,uuid,jsonb),public.time_materialize_plan_task(uuid,uuid,integer),
  public.time_preview_series_action(uuid,uuid,date,boolean),public.time_apply_series_action(uuid,uuid,integer,jsonb),
  public.time_backfill_series(uuid,date) TO authenticated;
