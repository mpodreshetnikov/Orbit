CREATE OR REPLACE FUNCTION public.time_timer_snapshot(p_workspace_id uuid,p_actor uuid)
RETURNS jsonb LANGUAGE sql STABLE SET search_path = '' AS $$
  WITH state AS (SELECT * FROM public.time_timer_state WHERE workspace_id = p_workspace_id AND member_id = p_actor),
    sessions AS (SELECT s.* FROM public.time_work_sessions s JOIN state t ON s.parallel_group_id = t.parallel_group_id
      WHERE s.member_id = p_actor AND s.deleted_at IS NULL),
    intervals AS (SELECT i.* FROM public.time_work_intervals i JOIN sessions s ON s.id = i.session_id WHERE i.deleted_at IS NULL)
  SELECT jsonb_build_object('state',(SELECT to_jsonb(t) FROM state t),'server_time',statement_timestamp(),
    'sessions',coalesce((SELECT jsonb_agg(to_jsonb(s) ORDER BY s.started_at,s.id) FROM sessions s),'[]'),
    'intervals',coalesce((SELECT jsonb_agg(to_jsonb(i) ORDER BY i.start_at,i.id) FROM intervals i),'[]'));
$$;

CREATE OR REPLACE FUNCTION public.time_read_timer(p_workspace_id uuid)
RETURNS jsonb LANGUAGE plpgsql STABLE SECURITY DEFINER SET search_path = '' AS $$
DECLARE
  v_actor uuid := public.time_current_member(p_workspace_id);
BEGIN
  IF v_actor IS NULL OR NOT public.time_is_human_actor() THEN RAISE insufficient_privilege USING MESSAGE = 'Forbidden'; END IF;
  RETURN public.time_timer_snapshot(p_workspace_id,v_actor);
END;
$$;

CREATE OR REPLACE FUNCTION public.time_timer_open_intervals(p_group uuid,p_member uuid,p_at timestamptz,p_tz text,p_actor uuid)
RETURNS void LANGUAGE plpgsql SET search_path = '' AS $$
DECLARE
  v_scope record;
BEGIN
  -- User-driven opens snapshot current task and project names under this definer.
  -- Recheck every active task participant before creating those snapshots.
  IF p_actor IS NOT NULL THEN
    FOR v_scope IN SELECT DISTINCT s.workspace_id,t.team_id FROM public.time_work_sessions s
      JOIN public.time_tasks t ON t.id = s.task_id AND t.workspace_id = s.workspace_id
      WHERE s.member_id = p_member AND s.parallel_group_id = p_group AND s.finished_at IS NULL
    LOOP
      IF public.time_current_member(v_scope.workspace_id) IS DISTINCT FROM p_member THEN
        RAISE insufficient_privilege USING MESSAGE = 'Forbidden';
      END IF;
      PERFORM public.time_require_task_team(v_scope.workspace_id,v_scope.team_id);
    END LOOP;
  END IF;
  INSERT INTO public.time_work_intervals (workspace_id,member_id,session_id,start_at,tz,created_by,updated_by)
  SELECT s.workspace_id,s.member_id,s.id,p_at,p_tz,p_actor,p_actor FROM public.time_work_sessions s
  WHERE s.member_id = p_member AND s.parallel_group_id = p_group AND s.finished_at IS NULL AND NOT EXISTS (
    SELECT FROM public.time_work_intervals i WHERE i.session_id = s.id AND i.end_at IS NULL AND i.deleted_at IS NULL
  );
END;
$$;

CREATE OR REPLACE FUNCTION public.time_timer_close_sessions(p_timer public.time_timer_state,p_session_id uuid,p_at timestamptz,
  p_reason text,p_finish boolean,p_actor uuid)
RETURNS void LANGUAGE plpgsql SET search_path = '' AS $$
DECLARE
  v_system_stop boolean := p_reason = 'stop' AND p_actor IS NULL;
BEGIN
  IF p_reason NOT IN ('auto_cap','task_closed') AND NOT v_system_stop AND EXISTS (SELECT FROM public.time_work_sessions s
    LEFT JOIN public.time_work_intervals i ON i.session_id = s.id AND i.end_at IS NULL AND i.deleted_at IS NULL
    WHERE s.member_id = p_timer.member_id AND s.parallel_group_id = p_timer.parallel_group_id AND s.finished_at IS NULL
      AND (p_session_id IS NULL OR s.id = p_session_id) AND p_at < greatest(s.started_at,i.start_at)) THEN
    RAISE check_violation USING MESSAGE = 'Timer moment precedes a running participant';
  END IF;
  UPDATE public.time_work_intervals i SET
    end_at = CASE WHEN p_at > i.start_at THEN least(p_at,i.start_at + interval '24 hours') END,
    closed_reason = CASE WHEN p_at > i.start_at THEN p_reason END,
    deleted_at = CASE WHEN p_at <= i.start_at OR (NOT v_system_stop AND p_at < i.start_at + interval '5 seconds')
      THEN statement_timestamp() END,
    needs_review = p_reason = 'auto_cap' OR p_at > i.start_at + interval '24 hours',updated_by = p_actor
  FROM public.time_work_sessions s WHERE s.id = i.session_id AND s.member_id = p_timer.member_id
    AND s.parallel_group_id = p_timer.parallel_group_id AND s.finished_at IS NULL
    AND (p_session_id IS NULL OR s.id = p_session_id) AND i.end_at IS NULL AND i.deleted_at IS NULL;
  IF p_finish THEN
    UPDATE public.time_work_sessions SET finished_at = greatest(started_at,p_at),updated_by = p_actor
    WHERE member_id = p_timer.member_id AND parallel_group_id = p_timer.parallel_group_id AND finished_at IS NULL
      AND (p_session_id IS NULL OR id = p_session_id);
  END IF;
END;
$$;

CREATE OR REPLACE FUNCTION public.time_timer_log(p_timer public.time_timer_state,p_session_id uuid,p_kind text,p_at timestamptz,p_device text)
RETURNS void LANGUAGE sql SET search_path = '' AS $$
  INSERT INTO public.time_focus_events (workspace_id,member_id,parallel_group_id,session_id,task_id,kind,at,device_id)
  VALUES (p_timer.workspace_id,p_timer.member_id,p_timer.parallel_group_id,p_session_id,
    (SELECT task_id FROM public.time_work_sessions WHERE id = p_session_id),p_kind,p_at,p_device);
$$;

CREATE OR REPLACE FUNCTION public.time_timer_resolve_notices(p_timer public.time_timer_state,p_at timestamptz)
RETURNS void LANGUAGE sql SET search_path = '' AS $$
  UPDATE public.time_notifications SET resolved_at = p_at,updated_at = p_at
  WHERE recipient_member_id = p_timer.member_id AND type IN ('timer.forgotten','timer.midnight')
    AND resolved_at IS NULL AND payload->>'group_id' = p_timer.parallel_group_id::text;
$$;

CREATE OR REPLACE FUNCTION public.time_timer_add_session(p_timer public.time_timer_state,p_action jsonb,p_started timestamptz,p_tz text)
RETURNS public.time_work_sessions LANGUAGE plpgsql SET search_path = '' AS $$
DECLARE
  v_task public.time_tasks;
  v_task_id uuid := (p_action->>'task_id')::uuid;
  v_plan public.time_plans;
  v_plan_id uuid := (p_action->>'plan_id')::uuid;
  v_member uuid := p_timer.member_id;
  v_today date := (p_started AT TIME ZONE p_tz)::date;
  v_plans uuid[];
  v_session public.time_work_sessions;
  v_started uuid;
BEGIN
  IF v_plan_id IS NULL AND v_task_id IS NOT NULL THEN
    SELECT ARRAY(SELECT p.id FROM public.time_plans p WHERE p.workspace_id = p_timer.workspace_id AND p.member_id = v_member
      AND p.task_id = v_task_id AND p.plan_date = v_today AND p.completed_at IS NULL AND p.canceled_at IS NULL AND p.deleted_at IS NULL
      ORDER BY p.sort_order LIMIT 2) INTO v_plans;
    IF cardinality(v_plans) > 1 THEN RAISE SQLSTATE 'PT422' USING MESSAGE = 'plan_choice_required'; END IF;
    v_plan_id := v_plans[1];
  END IF;
  v_plan := public.time_select_work_plan(p_timer.workspace_id,v_member,v_plan_id,v_task_id);
  v_task := public.time_plan_task(p_timer.workspace_id,coalesce(v_task_id,v_plan.task_id));
  IF (v_task.completed_at IS NOT NULL OR v_task.canceled_at IS NOT NULL)
    AND NOT coalesce((p_action->>'allow_closed_task')::boolean,false) THEN
    RAISE SQLSTATE 'PT422' USING MESSAGE = 'closed_task_confirmation_required';
  END IF;
  IF v_task.id IS NOT NULL AND EXISTS (SELECT FROM public.time_work_sessions s
    WHERE s.member_id = v_member AND s.task_id = v_task.id AND s.finished_at IS NULL) THEN
    RAISE check_violation USING MESSAGE = 'Task already participates in this timer';
  END IF;
  IF v_task.id IS NOT NULL AND EXISTS (SELECT FROM public.time_teams WHERE id = v_task.team_id AND auto_start_on_timer)
    AND EXISTS (SELECT FROM public.time_workflow_states WHERE id = v_task.state_id AND type IN ('backlog','unstarted')) THEN
    v_started := public.time_task_default_state(v_task.workspace_id,v_task.team_id,'started');
    IF v_started IS NOT NULL THEN UPDATE public.time_tasks SET state_id = v_started,updated_by = v_member WHERE id = v_task.id; END IF;
  END IF;
  INSERT INTO public.time_work_sessions (workspace_id,member_id,task_id,plan_id,title,source,parallel_group_id,is_unplanned,
    started_at,created_by,updated_by)
  VALUES (p_timer.workspace_id,v_member,v_task.id,v_plan.id,coalesce(nullif(btrim(p_action->>'title'),''),
    CASE WHEN v_plan.source = 'calendar' THEN 'Calendar meeting' ELSE v_plan.title END),'timer',
    p_timer.parallel_group_id,v_task.id IS NULL OR v_plan.id IS NULL OR v_today <> v_plan.plan_date,p_started,v_member,v_member)
  RETURNING * INTO v_session;
  PERFORM public.time_work_mark_unplanned(v_session,p_tz,v_member);
  RETURN v_session;
END;
$$;

CREATE OR REPLACE FUNCTION public.time_apply_timer_command(p_workspace_id uuid,p_request_id uuid,p_expected_revision integer,p_action jsonb)
RETURNS jsonb LANGUAGE plpgsql SECURITY DEFINER SET search_path = '' AS $$
DECLARE
  v_actor uuid := public.time_lock_actor(p_workspace_id,'member');
  v_zone text := public.time_planner_member_zone(p_workspace_id,v_actor);
  v_digest bytea := sha256(convert_to(jsonb_build_array(p_expected_revision,p_action)::text,'UTF8'));
  v_request public.time_tracking_requests;
  v_type text := p_action->>'type';
  v_device text := p_action->>'device_id';
  v_timer public.time_timer_state;
  v_session public.time_work_sessions;
  v_target uuid := (p_action->>'session_id')::uuid;
  v_now timestamptz := date_trunc('second',statement_timestamp());
  v_at timestamptz := date_trunc('second',coalesce((p_action->>'at')::timestamptz,(p_action->>'client_at')::timestamptz,v_now));
  v_started_ago integer := coalesce((p_action->>'started_ago')::integer,0);
  v_status text;
  v_event text;
  v_existing boolean;
  v_discarded jsonb;
BEGIN
  IF p_request_id IS NULL OR jsonb_typeof(p_action) IS DISTINCT FROM 'object' OR v_type IS NULL
    OR v_type NOT IN ('start','switch','add_parallel','pause','resume','stop','finish_participant','edit_start','continue')
    OR p_action - (ARRAY['type','device_id','client_at'] || CASE
      WHEN v_type IN ('start','switch','add_parallel') THEN ARRAY['task_id','plan_id','title','started_ago','session_id','allow_closed_task']
      WHEN v_type IN ('pause','stop') THEN ARRAY['at'] WHEN v_type = 'edit_start' THEN ARRAY['at','session_id']
      WHEN v_type = 'finish_participant' THEN ARRAY['session_id'] ELSE '{}'::text[] END) <> '{}'
    OR EXISTS (SELECT FROM jsonb_each(p_action) f(key,value) WHERE CASE key
      WHEN 'started_ago' THEN jsonb_typeof(value) <> 'number' OR value::text !~ '^[0-9]+$'
      WHEN 'allow_closed_task' THEN jsonb_typeof(value) <> 'boolean'
      ELSE jsonb_typeof(value) NOT IN ('string','null') END)
    OR v_at > v_now OR v_started_ago NOT BETWEEN 0 AND 720 OR v_device = ''
    OR ((p_action->>'client_at')::timestamptz NOT BETWEEN v_now - interval '12 hours' AND statement_timestamp()) THEN
    RAISE invalid_parameter_value USING MESSAGE = 'Invalid timer command or moment';
  END IF;
  SELECT * INTO v_request FROM public.time_tracking_requests WHERE workspace_id = p_workspace_id AND member_id = v_actor
    AND domain = 'timer' AND request_id = p_request_id;
  IF FOUND THEN
    IF v_request.payload_digest <> v_digest THEN RAISE invalid_parameter_value USING MESSAGE = 'Request ID was used with a different timer command'; END IF;
    RETURN public.time_timer_snapshot(p_workspace_id,v_actor);
  END IF;
  SELECT * INTO v_timer FROM public.time_timer_state WHERE member_id = v_actor FOR UPDATE;
  v_existing := FOUND;
  IF coalesce(v_timer.revision,0) IS DISTINCT FROM p_expected_revision THEN
    RAISE SQLSTATE 'PT409' USING MESSAGE = 'stale_revision',DETAIL = public.time_timer_snapshot(p_workspace_id,v_actor)::text;
  END IF;
  IF v_existing AND v_started_ago > 0 OR NOT v_existing AND v_type NOT IN ('start','switch','add_parallel') THEN
    RAISE check_violation USING MESSAGE = 'Timer is not in the requested state';
  END IF;
  IF v_existing AND v_type <> 'edit_start' AND (v_at < v_timer.status_changed_at OR EXISTS (
    SELECT FROM public.time_work_sessions s WHERE s.member_id = v_actor AND s.parallel_group_id = v_timer.parallel_group_id
      AND s.finished_at IS NULL AND s.started_at > v_at)) THEN
    RAISE check_violation USING MESSAGE = 'Timer moment precedes the last state change';
  END IF;
  IF NOT v_existing THEN
    v_timer.workspace_id := p_workspace_id;
    v_timer.member_id := v_actor;
    v_timer.parallel_group_id := gen_random_uuid();
  END IF;
  IF v_target IS NOT NULL AND NOT EXISTS (SELECT FROM public.time_work_sessions WHERE id = v_target
    AND member_id = v_actor AND parallel_group_id = v_timer.parallel_group_id AND finished_at IS NULL) THEN
    RAISE check_violation USING MESSAGE = 'Select an active participant';
  END IF;
  v_target := coalesce(v_target,v_timer.primary_session_id);
  v_status := v_timer.status;
  IF v_type IN ('start','switch','add_parallel') THEN
    IF v_type = 'add_parallel' AND (SELECT count(*) FROM public.time_work_sessions s WHERE s.member_id = v_actor AND s.finished_at IS NULL) >= 20 THEN
      RAISE check_violation USING MESSAGE = 'A timer supports at most 20 participants';
    END IF;
    IF v_existing AND v_type <> 'add_parallel' THEN
      PERFORM public.time_timer_close_sessions(v_timer,v_target,v_at,'switch',true,v_actor);
    END IF;
    v_at := v_at - make_interval(mins => v_started_ago);
    v_session := public.time_timer_add_session(v_timer,p_action,v_at,v_zone);
    v_event := CASE WHEN NOT v_existing THEN 'start' WHEN v_type = 'add_parallel' THEN 'parallel_add'
      WHEN v_timer.status = 'running' OR v_type = 'start' THEN 'switch' END;
    IF v_type <> 'add_parallel' OR NOT v_existing THEN
      IF NOT v_existing OR v_target = v_timer.primary_session_id THEN v_timer.primary_session_id := v_session.id; END IF;
    END IF;
    IF v_type <> 'switch' OR NOT v_existing THEN v_status := 'running'; END IF;
    IF v_status = 'running' THEN
      PERFORM public.time_timer_open_intervals(v_timer.parallel_group_id,v_actor,v_at,v_zone,v_actor);
    END IF;
    v_target := v_session.id;
  ELSIF v_type = 'pause' AND v_timer.status = 'running' THEN
    PERFORM public.time_timer_close_sessions(v_timer,NULL,v_at,'pause',false,v_actor);
    v_status := 'paused'; v_event := 'pause';
  ELSIF v_type = 'resume' AND v_timer.status = 'paused' THEN
    IF v_at < v_timer.status_changed_at THEN RAISE check_violation USING MESSAGE = 'Resume follows the pause moment'; END IF;
    PERFORM public.time_timer_open_intervals(v_timer.parallel_group_id,v_actor,v_at,v_zone,v_actor);
    v_status := 'running'; v_event := 'resume';
  ELSIF v_type IN ('stop','finish_participant') THEN
    PERFORM public.time_timer_close_sessions(v_timer,CASE WHEN v_type = 'finish_participant' THEN v_target END,v_at,'stop',true,v_actor);
    IF v_type = 'stop' OR v_target = v_timer.primary_session_id THEN
      SELECT s.id INTO v_timer.primary_session_id FROM public.time_work_sessions s WHERE s.member_id = v_actor
        AND s.parallel_group_id = v_timer.parallel_group_id AND s.finished_at IS NULL ORDER BY s.started_at,s.id LIMIT 1;
    END IF;
    v_event := CASE WHEN v_timer.primary_session_id IS NULL THEN 'stop' ELSE 'parallel_remove' END;
  ELSIF v_type = 'edit_start' AND v_timer.status = 'running' THEN
    IF NOT p_action ? 'at' OR EXISTS (SELECT FROM public.time_work_intervals WHERE session_id = v_target
      AND deleted_at IS NULL AND end_at > v_at) THEN RAISE check_violation USING MESSAGE = 'Start overlaps earlier work in this session'; END IF;
    UPDATE public.time_work_intervals SET start_at = v_at,is_edited = true,updated_by = v_actor
    WHERE session_id = v_target AND end_at IS NULL AND deleted_at IS NULL;
    UPDATE public.time_work_sessions SET started_at = (SELECT min(i.start_at) FROM public.time_work_intervals i
      WHERE i.session_id = v_target AND i.deleted_at IS NULL),updated_by = v_actor WHERE id = v_target;
    SELECT min(i.start_at) INTO v_timer.status_changed_at FROM public.time_work_intervals i JOIN public.time_work_sessions s ON s.id = i.session_id
    WHERE s.member_id = v_actor AND s.parallel_group_id = v_timer.parallel_group_id AND i.end_at IS NULL AND i.deleted_at IS NULL;
  ELSIF v_type <> 'continue' THEN
    RAISE check_violation USING MESSAGE = 'Timer is not in the requested state';
  END IF;
  IF v_event IS NOT NULL THEN PERFORM public.time_timer_log(v_timer,v_target,v_event,v_at,v_device); END IF;
  PERFORM public.time_timer_resolve_notices(v_timer,v_now);
  IF v_timer.primary_session_id IS NULL THEN
    DELETE FROM public.time_timer_state WHERE member_id = v_actor;
  ELSE
    IF v_status IS DISTINCT FROM v_timer.status THEN v_timer.status_changed_at := v_at; END IF;
    INSERT INTO public.time_timer_state (workspace_id,member_id,parallel_group_id,primary_session_id,status,
      status_changed_at,revision,last_device_id,updated_at)
    VALUES (p_workspace_id,v_actor,v_timer.parallel_group_id,v_timer.primary_session_id,v_status,v_timer.status_changed_at,
      nextval('public.time_timer_revision_seq'),v_device,v_now)
    ON CONFLICT (member_id) DO UPDATE SET primary_session_id = excluded.primary_session_id,status = excluded.status,
      status_changed_at = excluded.status_changed_at,revision = excluded.revision,last_device_id = excluded.last_device_id,updated_at = excluded.updated_at;
  END IF;
  INSERT INTO public.time_tracking_requests (workspace_id,member_id,domain,request_id,payload_digest,entity_id)
  VALUES (p_workspace_id,v_actor,'timer',p_request_id,v_digest,v_timer.parallel_group_id);
  SELECT coalesce(jsonb_agg(jsonb_build_object('id',i.id,'revision',i.revision) ORDER BY i.start_at,i.id),'[]')
  INTO v_discarded FROM public.time_work_intervals i WHERE i.member_id = v_actor AND i.parallel_group_id = v_timer.parallel_group_id
    AND i.deleted_at = statement_timestamp() AND i.end_at - i.start_at < interval '5 seconds';
  RETURN public.time_timer_snapshot(p_workspace_id,v_actor) || jsonb_build_object('discarded',v_discarded);
END;
$$;

CREATE OR REPLACE FUNCTION public.time_release_task_timers()
RETURNS trigger LANGUAGE plpgsql SET search_path = '' AS $$
DECLARE
  v_task public.time_tasks := CASE WHEN TG_OP = 'DELETE' THEN OLD ELSE NEW END;
  v_active record;
  v_timer public.time_timer_state;
  v_replacement uuid;
  v_zone text;
  v_at timestamptz := date_trunc('second',statement_timestamp());
BEGIN
  FOR v_active IN SELECT s.id AS session_id,t AS timer FROM public.time_work_sessions s JOIN public.time_timer_state t
    ON t.member_id = s.member_id AND t.parallel_group_id = s.parallel_group_id
    WHERE s.task_id = v_task.id AND s.finished_at IS NULL AND (TG_OP = 'DELETE' OR NEW.deleted_at IS NOT NULL
      OR NEW.archived_at IS NOT NULL OR NEW.completed_at IS NOT NULL OR NEW.canceled_at IS NOT NULL
      OR (NEW.team_id <> OLD.team_id AND NOT EXISTS (SELECT FROM public.time_team_members m
        WHERE m.team_id = NEW.team_id AND m.member_id = s.member_id)))
    ORDER BY t.member_id FOR UPDATE OF t LOOP
    v_timer := v_active.timer;
    PERFORM public.time_timer_close_sessions(v_timer,v_active.session_id,v_at,'task_closed',true,NULL);
    SELECT s.id INTO v_replacement FROM public.time_work_sessions s WHERE s.member_id = v_timer.member_id
      AND s.parallel_group_id = v_timer.parallel_group_id AND s.finished_at IS NULL ORDER BY s.started_at,s.id LIMIT 1;
    IF v_replacement IS NULL THEN
      SELECT coalesce(s.time_zone,w.time_zone) INTO v_zone FROM public.time_workspaces w LEFT JOIN public.time_member_settings s
        ON s.member_id = v_timer.member_id WHERE w.id = v_timer.workspace_id;
      INSERT INTO public.time_work_sessions (workspace_id,member_id,source,parallel_group_id,is_unplanned,started_at)
      VALUES (v_timer.workspace_id,v_timer.member_id,'timer',v_timer.parallel_group_id,true,v_at) RETURNING id INTO v_replacement;
      IF v_timer.status = 'running' THEN
        PERFORM public.time_timer_open_intervals(v_timer.parallel_group_id,v_timer.member_id,v_at,v_zone,NULL);
      END IF;
      PERFORM public.time_timer_log(v_timer,v_replacement,'switch',v_at,NULL);
    ELSE
      PERFORM public.time_timer_log(v_timer,v_active.session_id,'parallel_remove',v_at,NULL);
    END IF;
    UPDATE public.time_timer_state SET primary_session_id = CASE WHEN primary_session_id = v_active.session_id
      THEN v_replacement ELSE primary_session_id END,revision = nextval('public.time_timer_revision_seq'),updated_at = v_at
    WHERE member_id = v_timer.member_id;
    PERFORM public.time_timer_resolve_notices(v_timer,v_at);
  END LOOP;
  RETURN CASE WHEN TG_OP = 'DELETE' THEN OLD ELSE NEW END;
END;
$$;

CREATE OR REPLACE FUNCTION public.time_split_long_timer_intervals(p_timer public.time_timer_state,p_zone text,p_now timestamptz)
RETURNS void LANGUAGE plpgsql SET search_path = '' AS $$
DECLARE
  v_interval public.time_work_intervals;
  v_end timestamptz;
BEGIN
  FOR v_interval IN SELECT i.* FROM public.time_work_intervals i JOIN public.time_work_sessions s ON s.id = i.session_id
    WHERE i.member_id = p_timer.member_id AND s.parallel_group_id = p_timer.parallel_group_id AND s.finished_at IS NULL
      AND i.end_at IS NULL AND i.deleted_at IS NULL AND i.start_at + interval '24 hours' <= p_now FOR UPDATE OF i LOOP
    WHILE v_interval.start_at + interval '24 hours' <= p_now LOOP
      v_end := v_interval.start_at + interval '24 hours';
      UPDATE public.time_work_intervals SET end_at = v_end,closed_reason = 'auto_cap',needs_review = true,updated_by = NULL
      WHERE id = v_interval.id;
      INSERT INTO public.time_work_intervals (workspace_id,member_id,session_id,start_at,tz,needs_review)
      VALUES (v_interval.workspace_id,v_interval.member_id,v_interval.session_id,v_end,p_zone,true) RETURNING * INTO v_interval;
    END LOOP;
  END LOOP;
END;
$$;

CREATE OR REPLACE FUNCTION public.time_dispatch_timer_maintenance(p_now timestamptz DEFAULT clock_timestamp())
RETURNS integer LANGUAGE plpgsql SET search_path = '' AS $$
DECLARE
  v_tick record;
  v_timer public.time_timer_state;
  v_now timestamptz := date_trunc('second',least(p_now,statement_timestamp()));
  v_cap integer;
  v_notify integer;
  v_end timestamptz;
  v_today date;
  v_payload jsonb;
  v_bucket bigint;
  v_stopped integer := 0;
BEGIN
  FOR v_tick IN SELECT t AS timer,coalesce(s.time_zone,w.time_zone) AS zone,s.prefs->'time_tracking' AS prefs,
    entry.title FROM public.time_timer_state t JOIN public.time_workspaces w ON w.id = t.workspace_id
    JOIN public.time_work_sessions entry ON entry.id = t.primary_session_id
    LEFT JOIN public.time_member_settings s ON s.member_id = t.member_id
    ORDER BY t.workspace_id,t.member_id FOR NO KEY UPDATE OF w,t SKIP LOCKED LOOP
    v_timer := v_tick.timer;
    v_cap := CASE WHEN v_tick.prefs->'timer_cap_hours' = 'null' THEN NULL
      WHEN v_tick.prefs->>'timer_cap_hours' ~ '^([4-9]|1[0-9]|2[0-4])$' THEN (v_tick.prefs->>'timer_cap_hours')::integer ELSE 16 END;
    v_notify := CASE WHEN v_tick.prefs->'forgotten_notify_after_min' = 'null' THEN NULL
      WHEN v_tick.prefs->>'forgotten_notify_after_min' ~ '^(6[0-9]|[7-9][0-9]|[1-9][0-9]{2}|1[0-3][0-9]{2}|14[0-3][0-9]|1440)$'
        THEN (v_tick.prefs->>'forgotten_notify_after_min')::integer ELSE 240 END;
    v_end := v_timer.status_changed_at + CASE WHEN v_timer.status = 'paused' THEN interval '24 hours'
      ELSE make_interval(hours => v_cap) END;
    v_payload := jsonb_build_object('group_id',v_timer.parallel_group_id,'title',v_tick.title,
      'started_at',v_timer.status_changed_at,'at',v_now);
    IF v_end <= v_now THEN
      PERFORM public.time_timer_close_sessions(v_timer,NULL,v_end,'auto_cap',true,NULL);
      PERFORM public.time_timer_log(v_timer,v_timer.primary_session_id,'auto_stop',v_end,NULL);
      PERFORM public.time_timer_resolve_notices(v_timer,v_now);
      DELETE FROM public.time_timer_state WHERE member_id = v_timer.member_id;
      IF v_timer.status = 'running' THEN
        PERFORM public.time_emit_notification('timer.auto_stopped',v_timer.member_id,'member',v_timer.member_id,
          v_payload || jsonb_build_object('at',v_end),'timer.auto_stopped:' || v_timer.parallel_group_id,'persistent',NULL,v_now);
      END IF;
      v_stopped := v_stopped + 1;
    ELSIF v_timer.status = 'running' THEN
      IF v_cap IS NULL THEN PERFORM public.time_split_long_timer_intervals(v_timer,v_tick.zone,v_now); END IF;
      IF v_notify IS NOT NULL AND v_timer.status_changed_at + make_interval(mins => v_notify) <= v_now THEN
        v_bucket := floor((extract(epoch FROM v_now - v_timer.status_changed_at) - v_notify * 60) / 14400);
        PERFORM public.time_emit_notification('timer.forgotten',v_timer.member_id,'member',v_timer.member_id,v_payload,
          'timer.forgotten:' || v_timer.parallel_group_id || ':' || extract(epoch FROM v_timer.status_changed_at) || ':' || v_bucket,
          'transient',v_now + interval '4 hours',v_now);
      END IF;
      v_today := (v_now AT TIME ZONE v_tick.zone)::date;
      IF v_today > (v_timer.status_changed_at AT TIME ZONE v_tick.zone)::date AND v_tick.prefs->'midnight_reminder' IS DISTINCT FROM 'false' THEN
        PERFORM public.time_emit_notification('timer.midnight',v_timer.member_id,'member',v_timer.member_id,v_payload,
          'timer.midnight:' || v_timer.parallel_group_id || ':' || v_today,'transient',v_now + interval '6 hours',v_now);
      END IF;
    END IF;
  END LOOP;
  RETURN v_stopped;
END;
$$;

REVOKE ALL ON FUNCTION public.time_timer_snapshot(uuid,uuid),public.time_read_timer(uuid),
  public.time_timer_open_intervals(uuid,uuid,timestamptz,text,uuid),
  public.time_timer_close_sessions(public.time_timer_state,uuid,timestamptz,text,boolean,uuid),
  public.time_timer_log(public.time_timer_state,uuid,text,timestamptz,text),public.time_timer_resolve_notices(public.time_timer_state,timestamptz),
  public.time_timer_add_session(public.time_timer_state,jsonb,timestamptz,text),public.time_apply_timer_command(uuid,uuid,integer,jsonb),
  public.time_release_task_timers(),public.time_split_long_timer_intervals(public.time_timer_state,text,timestamptz),
  public.time_dispatch_timer_maintenance(timestamptz) FROM PUBLIC,anon,authenticated,service_role;
GRANT EXECUTE ON FUNCTION public.time_read_timer(uuid),public.time_apply_timer_command(uuid,uuid,integer,jsonb) TO authenticated;
