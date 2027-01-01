CREATE OR REPLACE FUNCTION public.time_require_work_bounds(p_start timestamptz,p_end timestamptz)
RETURNS void LANGUAGE plpgsql SET search_path = '' AS $$
BEGIN
  IF p_start IS NULL OR p_end IS NULL OR NOT isfinite(p_start) OR NOT isfinite(p_end)
    OR p_end > statement_timestamp() OR p_end - p_start NOT BETWEEN interval '1 minute' AND interval '24 hours' THEN
    RAISE check_violation USING MESSAGE = 'Expected one minute to 24 hours of past work';
  END IF;
END;
$$;

CREATE OR REPLACE FUNCTION public.time_select_work_plan(p_workspace_id uuid,p_actor uuid,p_plan_id uuid,p_task_id uuid)
RETURNS public.time_plans LANGUAGE plpgsql SET search_path = '' AS $$
DECLARE
  v_plan public.time_plans;
BEGIN
  IF p_plan_id IS NULL THEN RETURN NULL; END IF;
  SELECT * INTO v_plan FROM public.time_plans WHERE id = p_plan_id AND workspace_id = p_workspace_id
    AND member_id = p_actor AND deleted_at IS NULL;
  IF NOT FOUND THEN RAISE insufficient_privilege USING MESSAGE = 'Forbidden'; END IF;
  PERFORM public.time_require_task_team(p_workspace_id,v_plan.team_id);
  IF v_plan.kind = 'task' AND v_plan.task_id IS NULL THEN
    v_plan := public.time_materialize_plan_task(p_workspace_id,v_plan.id,v_plan.revision);
  END IF;
  IF p_task_id IS NOT NULL AND p_task_id IS DISTINCT FROM v_plan.task_id THEN
    RAISE check_violation USING MESSAGE = 'The slot does not belong to this task';
  END IF;
  RETURN v_plan;
END;
$$;

CREATE OR REPLACE FUNCTION public.time_work_mark_unplanned(p_session public.time_work_sessions,p_zone text,p_actor uuid)
RETURNS void LANGUAGE sql SET search_path = '' AS $$
  UPDATE public.time_tasks SET is_unplanned = true,unplanned_on = (p_session.started_at AT TIME ZONE p_zone)::date,updated_by = p_actor
  WHERE id = p_session.task_id AND p_session.is_unplanned AND deleted_at IS NULL AND (unplanned_on IS NULL OR unplanned_on < (p_session.started_at AT TIME ZONE p_zone)::date);
$$;

CREATE OR REPLACE FUNCTION public.time_create_work_entry(p_workspace_id uuid,p_request_id uuid,p_fields jsonb)
RETURNS public.time_work_sessions LANGUAGE plpgsql SECURITY DEFINER SET search_path = '' AS $$
DECLARE
  v_actor uuid := public.time_lock_actor(p_workspace_id,'member');
  v_zone text := public.time_planner_member_zone(p_workspace_id,v_actor);
  v_digest bytea := sha256(convert_to(p_fields::text,'UTF8'));
  v_request public.time_tracking_requests;
  v_session public.time_work_sessions;
  v_plan public.time_plans;
  v_task public.time_tasks;
  v_task_id uuid := (p_fields->>'task_id')::uuid;
  v_plan_id uuid := (p_fields->>'plan_id')::uuid;
  v_new_task jsonb := p_fields->'new_task';
  v_start timestamptz := date_trunc('second',(p_fields->>'start_at')::timestamptz);
  v_end timestamptz := date_trunc('second',(p_fields->>'end_at')::timestamptz);
  v_group uuid;
BEGIN
  IF p_request_id IS NULL OR jsonb_typeof(p_fields) IS DISTINCT FROM 'object' OR p_fields - ARRAY['start_at','end_at','task_id',
    'plan_id','title','note','new_task','parallel_with_interval_id'] <> '{}'
    OR EXISTS (SELECT FROM jsonb_each(p_fields) f(key,value) WHERE CASE WHEN key = 'new_task' THEN
      jsonb_typeof(value) <> 'object' OR value - ARRAY['team_id','title','fields'] <> '{}'
      OR jsonb_typeof(value->'team_id') IS DISTINCT FROM 'string' OR jsonb_typeof(value->'title') IS DISTINCT FROM 'string'
      OR (value ? 'fields' AND jsonb_typeof(value->'fields') <> 'object')
      ELSE jsonb_typeof(value) NOT IN ('string','null') END)
    OR (v_new_task IS NOT NULL AND (v_task_id IS NOT NULL OR v_plan_id IS NOT NULL)) THEN
    RAISE invalid_parameter_value USING MESSAGE = 'Invalid manual work entry';
  END IF;
  PERFORM public.time_require_work_bounds(v_start,v_end);
  SELECT * INTO v_request FROM public.time_tracking_requests WHERE workspace_id = p_workspace_id
    AND member_id = v_actor AND domain = 'manual' AND request_id = p_request_id;
  IF FOUND THEN
    IF v_request.payload_digest <> v_digest THEN RAISE invalid_parameter_value USING MESSAGE = 'Request ID was used with different work data'; END IF;
    SELECT * INTO v_session FROM public.time_work_sessions WHERE id = v_request.entity_id;
    IF NOT FOUND THEN RAISE check_violation USING MESSAGE = 'Work from this request has been purged'; END IF;
    RETURN v_session;
  END IF;
  IF v_new_task IS NOT NULL THEN
    v_task_id := public.time_create_task(p_workspace_id,(v_new_task->>'team_id')::uuid,v_new_task->>'title',gen_random_uuid(),
      coalesce(v_new_task->'fields','{}'));
  END IF;
  v_plan := public.time_select_work_plan(p_workspace_id,v_actor,v_plan_id,v_task_id);
  v_task_id := coalesce(v_task_id,v_plan.task_id);
  v_task := public.time_plan_task(p_workspace_id,v_task_id);
  IF p_fields->>'parallel_with_interval_id' IS NOT NULL THEN
    SELECT coalesce(i.parallel_group_id,i.id) INTO v_group FROM public.time_work_intervals i
    WHERE i.id = (p_fields->>'parallel_with_interval_id')::uuid AND i.workspace_id = p_workspace_id AND i.member_id = v_actor
      AND i.deleted_at IS NULL AND i.source <> 'from_plan' AND i.start_at < v_end AND coalesce(i.end_at,statement_timestamp()) > v_start;
    IF NOT FOUND THEN RAISE check_violation USING MESSAGE = 'Select your own overlapping time'; END IF;
  END IF;
  INSERT INTO public.time_work_sessions (workspace_id,member_id,task_id,plan_id,title,note,source,parallel_group_id,
    is_unplanned,started_at,finished_at,created_by,updated_by)
  VALUES (p_workspace_id,v_actor,v_task.id,v_plan.id,coalesce(nullif(btrim(p_fields->>'title'),''),
    CASE WHEN v_plan.source = 'calendar' THEN 'Calendar meeting' ELSE v_plan.title END),
    nullif(btrim(p_fields->>'note'),''),'manual',v_group,v_task.id IS NULL OR v_plan.id IS NULL
      OR (v_start AT TIME ZONE v_plan.time_zone)::date <> v_plan.plan_date,v_start,v_end,v_actor,v_actor)
  RETURNING * INTO v_session;
  INSERT INTO public.time_work_intervals (workspace_id,member_id,session_id,start_at,end_at,tz,closed_reason,created_by,updated_by)
  VALUES (p_workspace_id,v_actor,v_session.id,v_start,v_end,v_zone,'user',v_actor,v_actor);
  INSERT INTO public.time_tracking_requests (workspace_id,member_id,domain,request_id,payload_digest,entity_id)
  VALUES (p_workspace_id,v_actor,'manual',p_request_id,v_digest,v_session.id);
  PERFORM public.time_work_mark_unplanned(v_session,v_zone,v_actor);
  RETURN v_session;
END;
$$;

CREATE OR REPLACE FUNCTION public.time_preview_work_overlap(p_workspace_id uuid,p_start_at timestamptz,p_end_at timestamptz,
  p_exclude_interval uuid DEFAULT NULL)
RETURNS jsonb LANGUAGE plpgsql STABLE SECURITY DEFINER SET search_path = '' AS $$
DECLARE
  v_actor uuid := public.time_current_member(p_workspace_id);
  v_rows jsonb;
BEGIN
  IF v_actor IS NULL OR NOT public.time_is_human_actor() THEN RAISE insufficient_privilege USING MESSAGE = 'Forbidden'; END IF;
  PERFORM public.time_require_work_bounds(p_start_at,p_end_at);
  SELECT coalesce(jsonb_agg(jsonb_build_object('id',i.id,'start_at',i.start_at,'end_at',coalesce(i.end_at,statement_timestamp()),
    'title',i.task_title_snapshot,'parallel_group_id',i.parallel_group_id) ORDER BY i.start_at,i.id),'[]')
  INTO v_rows FROM public.time_work_intervals i WHERE i.workspace_id = p_workspace_id AND i.member_id = v_actor
    AND i.deleted_at IS NULL AND i.source <> 'from_plan' AND i.id IS DISTINCT FROM p_exclude_interval
    AND i.start_at < p_end_at AND coalesce(i.end_at,statement_timestamp()) > p_start_at;
  RETURN v_rows;
END;
$$;

CREATE OR REPLACE FUNCTION public.time_apply_work_session_action(p_workspace_id uuid,p_actor uuid,p_target_id uuid,
  p_expected_revision integer,p_action jsonb)
RETURNS jsonb LANGUAGE plpgsql SET search_path = '' AS $$
DECLARE
  v_type text := p_action->>'type';
  v_session public.time_work_sessions;
  v_task public.time_tasks;
BEGIN
  SELECT * INTO v_session FROM public.time_work_sessions WHERE workspace_id = p_workspace_id AND member_id = p_actor
    AND id = p_target_id FOR UPDATE;
  IF NOT FOUND THEN RAISE insufficient_privilege USING MESSAGE = 'Forbidden'; END IF;
  IF v_session.revision IS DISTINCT FROM p_expected_revision THEN RAISE SQLSTATE 'PT409' USING MESSAGE = 'stale_revision'; END IF;
  IF v_session.finished_at IS NULL OR (v_session.deleted_at IS NOT NULL) <> (v_type IN ('restore_session','purge_session')) THEN
    RAISE check_violation USING MESSAGE = 'Work session is not in the requested state';
  END IF;
  IF v_type = 'purge_session' THEN
    DELETE FROM public.time_work_sessions WHERE id = v_session.id;
    RETURN jsonb_build_object('id',v_session.id,'purged',true);
  END IF;
  IF v_type = 'update_session' AND p_action ? 'task_id' THEN
    v_task := public.time_plan_task(p_workspace_id,(p_action->>'task_id')::uuid);
  END IF;
  UPDATE public.time_work_sessions SET
    deleted_at = CASE WHEN v_type = 'trash_session' THEN statement_timestamp() WHEN v_type = 'restore_session' THEN NULL ELSE deleted_at END,
    title = CASE WHEN p_action ? 'title' THEN nullif(btrim(p_action->>'title'),'') WHEN p_action ? 'task_id' THEN v_task.title ELSE title END,
    note = CASE WHEN p_action ? 'note' THEN nullif(btrim(p_action->>'note'),'') ELSE note END,
    task_id = CASE WHEN p_action ? 'task_id' THEN v_task.id ELSE task_id END,
    plan_id = CASE WHEN p_action ? 'task_id' AND v_task.id IS DISTINCT FROM v_session.task_id THEN NULL ELSE plan_id END,updated_by = p_actor
  WHERE id = v_session.id RETURNING * INTO v_session;
  IF p_action ? 'task_id' THEN
    WITH snapshots AS (SELECT i.id,public.time_work_interval_snapshot(i,v_session) AS snapshot
      FROM public.time_work_intervals i WHERE i.session_id = v_session.id)
    UPDATE public.time_work_intervals i SET updated_by = p_actor,
      team_id_snapshot = (s.snapshot).team_id_snapshot,team_name_snapshot = (s.snapshot).team_name_snapshot,
      project_id_snapshot = (s.snapshot).project_id_snapshot,project_name_snapshot = (s.snapshot).project_name_snapshot,
      direction_id_snapshot = (s.snapshot).direction_id_snapshot,direction_name_snapshot = (s.snapshot).direction_name_snapshot,
      task_id_snapshot = (s.snapshot).task_id_snapshot,task_title_snapshot = (s.snapshot).task_title_snapshot,
      task_identifier_snapshot = (s.snapshot).task_identifier_snapshot FROM snapshots s WHERE i.id = s.id;
  END IF;
  RETURN to_jsonb(v_session);
END;
$$;

CREATE OR REPLACE FUNCTION public.time_apply_work_action(p_workspace_id uuid,p_target_id uuid,p_expected_revision integer,p_action jsonb)
RETURNS jsonb LANGUAGE plpgsql SECURITY DEFINER SET search_path = '' AS $$
DECLARE
  v_actor uuid := public.time_lock_actor(p_workspace_id,'member');
  v_type text := p_action->>'type';
  v_interval public.time_work_intervals;
  v_start timestamptz := date_trunc('second',(p_action->>'start_at')::timestamptz);
  v_end timestamptz := date_trunc('second',(p_action->>'end_at')::timestamptz);
BEGIN
  IF jsonb_typeof(p_action) IS DISTINCT FROM 'object' OR v_type IS NULL OR v_type NOT IN ('edit_interval','acknowledge_interval',
    'trash_interval','restore_interval','update_session','trash_session','restore_session','purge_session')
    OR p_action - (ARRAY['type'] || CASE v_type WHEN 'edit_interval' THEN ARRAY['start_at','end_at']
      WHEN 'update_session' THEN ARRAY['task_id','title','note'] ELSE '{}'::text[] END) <> '{}'
    OR EXISTS (SELECT FROM jsonb_each(p_action) f(key,value) WHERE jsonb_typeof(value) NOT IN ('string','null')) THEN
    RAISE invalid_parameter_value USING MESSAGE = 'Invalid work action';
  END IF;
  IF v_type LIKE '%session' THEN
    RETURN public.time_apply_work_session_action(p_workspace_id,v_actor,p_target_id,p_expected_revision,p_action);
  END IF;
  SELECT i.* INTO v_interval FROM public.time_work_intervals i JOIN public.time_work_sessions s ON s.id = i.session_id
  WHERE i.workspace_id = p_workspace_id AND i.member_id = v_actor AND i.id = p_target_id AND s.deleted_at IS NULL FOR UPDATE OF i;
  IF NOT FOUND THEN RAISE insufficient_privilege USING MESSAGE = 'Forbidden'; END IF;
  IF v_interval.revision IS DISTINCT FROM p_expected_revision THEN RAISE SQLSTATE 'PT409' USING MESSAGE = 'stale_revision'; END IF;
  IF v_interval.end_at IS NULL OR (v_interval.deleted_at IS NOT NULL) <> (v_type = 'restore_interval') THEN
    RAISE check_violation USING MESSAGE = 'Work interval is not in the requested state';
  END IF;
  IF v_type = 'edit_interval' THEN PERFORM public.time_require_work_bounds(v_start,v_end); END IF;
  UPDATE public.time_work_intervals SET start_at = coalesce(v_start,start_at),end_at = coalesce(v_end,end_at),
    is_edited = is_edited OR v_type = 'edit_interval',needs_review = needs_review AND v_type NOT IN ('edit_interval','acknowledge_interval'),
    deleted_at = CASE WHEN v_type = 'trash_interval' THEN statement_timestamp() WHEN v_type = 'restore_interval' THEN NULL ELSE deleted_at END,
    updated_by = v_actor WHERE id = v_interval.id RETURNING * INTO v_interval;
  IF v_type = 'edit_interval' AND v_interval.source <> 'timer' THEN
    UPDATE public.time_work_sessions s SET started_at = timing.first_start,finished_at = timing.last_end,updated_by = v_actor
    FROM (SELECT min(start_at) AS first_start,max(end_at) AS last_end FROM public.time_work_intervals
      WHERE session_id = v_interval.session_id AND deleted_at IS NULL) timing WHERE s.id = v_interval.session_id;
  END IF;
  RETURN to_jsonb(v_interval);
END;
$$;

CREATE OR REPLACE FUNCTION public.time_record_plan_actuals()
RETURNS trigger LANGUAGE plpgsql SET search_path = '' AS $$
BEGIN
  IF EXISTS (SELECT FROM public.time_work_sessions s JOIN public.time_work_intervals i ON i.session_id = s.id
    WHERE s.task_id = NEW.id AND s.deleted_at IS NULL AND i.deleted_at IS NULL) THEN RETURN NULL; END IF;
  WITH candidates AS (
    SELECT p.*,coalesce(p.starts_at,(p.plan_date + time '09:00') AT TIME ZONE p.time_zone) AS starts,
      CASE p.time_mode WHEN 'all_day' THEN 0 ELSE coalesce(p.duration_minutes,p.estimate_minutes,
        CASE WHEN t.estimate_unit = 'minutes' THEN NEW.estimate END,0) END AS minutes
    FROM public.time_plans p JOIN public.time_teams t ON t.id = p.team_id
    WHERE p.task_id = NEW.id AND p.deleted_at IS NULL AND p.canceled_at IS NULL
  ), inserted AS (
    INSERT INTO public.time_work_sessions (workspace_id,member_id,task_id,plan_id,title,source,is_unplanned,started_at,finished_at)
    SELECT p.workspace_id,p.member_id,p.task_id,p.id,CASE WHEN p.source = 'calendar' THEN 'Calendar meeting' ELSE coalesce(p.title,NEW.title) END,'from_plan',false,date_trunc('second',p.starts),
      date_trunc('second',p.starts) + make_interval(mins => p.minutes) FROM candidates p WHERE p.minutes > 0
    ON CONFLICT (plan_id) WHERE source = 'from_plan' AND plan_id IS NOT NULL DO NOTHING RETURNING *
  )
  INSERT INTO public.time_work_intervals (workspace_id,member_id,session_id,start_at,end_at,tz,closed_reason,is_time_approximate)
  SELECT s.workspace_id,s.member_id,s.id,s.started_at + make_interval(mins => d.offset_minutes),
    least(s.finished_at,s.started_at + make_interval(mins => d.offset_minutes + 1440)),p.time_zone,'user',p.starts_at IS NULL
  FROM inserted s JOIN candidates p ON p.id = s.plan_id CROSS JOIN LATERAL generate_series(0,p.minutes - 1,1440) d(offset_minutes);
  RETURN NULL;
END;
$$;

REVOKE ALL ON FUNCTION public.time_require_work_bounds(timestamptz,timestamptz),public.time_select_work_plan(uuid,uuid,uuid,uuid),
  public.time_work_mark_unplanned(public.time_work_sessions,text,uuid),public.time_create_work_entry(uuid,uuid,jsonb),
  public.time_preview_work_overlap(uuid,timestamptz,timestamptz,uuid),public.time_apply_work_session_action(uuid,uuid,uuid,integer,jsonb),
  public.time_apply_work_action(uuid,uuid,integer,jsonb),public.time_record_plan_actuals() FROM PUBLIC,anon,authenticated,service_role;
GRANT EXECUTE ON FUNCTION public.time_create_work_entry(uuid,uuid,jsonb),public.time_preview_work_overlap(uuid,timestamptz,timestamptz,uuid),
  public.time_apply_work_action(uuid,uuid,integer,jsonb) TO authenticated;
