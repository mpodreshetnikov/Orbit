CREATE OR REPLACE FUNCTION public.time_can_read_work(p_workspace_id uuid,p_member_id uuid,p_team_id uuid)
RETURNS boolean LANGUAGE sql STABLE SECURITY DEFINER SET search_path = '' AS $$
  SELECT coalesce(public.time_current_member(p_workspace_id) = p_member_id OR (
    p_team_id IS NOT NULL AND public.time_is_team_member(p_team_id) AND EXISTS (
      SELECT FROM public.time_workspaces w WHERE w.id = p_workspace_id
        AND (w.member_time_visibility = 'everyone' OR public.time_has_role(w.id,'admin'))
    )),false);
$$;

CREATE OR REPLACE FUNCTION public.time_can_read_work_session(p_session_id uuid)
RETURNS boolean LANGUAGE sql STABLE SECURITY DEFINER SET search_path = '' AS $$
  SELECT EXISTS (SELECT FROM public.time_work_sessions s WHERE s.id = p_session_id AND (
    public.time_current_member(s.workspace_id) = s.member_id OR (s.deleted_at IS NULL AND EXISTS (
      SELECT FROM public.time_work_intervals i WHERE i.session_id = s.id AND i.deleted_at IS NULL
        AND public.time_can_read_work(s.workspace_id,s.member_id,i.team_id_snapshot)
    ))));
$$;

CREATE OR REPLACE FUNCTION public.time_work_interval_snapshot(p_interval public.time_work_intervals,p_session public.time_work_sessions)
RETURNS public.time_work_intervals LANGUAGE plpgsql SET search_path = '' AS $$
DECLARE
  v_team_id uuid;
BEGIN
  SELECT t.id,t.team_id,t.title,g.key || '-' || t.number,t.project_id,p.name,t.direction_id,d.name
  INTO p_interval.task_id_snapshot,v_team_id,p_interval.task_title_snapshot,p_interval.task_identifier_snapshot,
    p_interval.project_id_snapshot,p_interval.project_name_snapshot,p_interval.direction_id_snapshot,p_interval.direction_name_snapshot
  FROM public.time_tasks t JOIN public.time_teams g ON g.id = t.team_id
  LEFT JOIN public.time_projects p ON p.id = t.project_id LEFT JOIN public.time_directions d ON d.id = t.direction_id
  WHERE t.id = p_session.task_id AND t.workspace_id = p_session.workspace_id;
  p_interval.team_id_snapshot := coalesce(v_team_id,CASE WHEN p_session.plan_id IS NOT NULL
    THEN (p_session.plan_snapshot->>'team_id')::uuid END);
  SELECT name INTO p_interval.team_name_snapshot FROM public.time_teams WHERE id = p_interval.team_id_snapshot;
  RETURN p_interval;
END;
$$;

CREATE OR REPLACE FUNCTION public.time_prepare_work_session()
RETURNS trigger LANGUAGE plpgsql SET search_path = '' AS $$
DECLARE
  v_plan public.time_plans;
BEGIN
  IF TG_OP = 'INSERT' AND NOT EXISTS (SELECT FROM public.time_members m WHERE m.id = NEW.member_id
    AND m.workspace_id = NEW.workspace_id AND m.kind = 'human') THEN
    RAISE check_violation USING MESSAGE = 'Work owner must be human';
  END IF;
  IF TG_OP = 'UPDATE' AND (NEW.workspace_id,NEW.member_id,NEW.source,NEW.parallel_group_id,NEW.is_unplanned)
    IS DISTINCT FROM (OLD.workspace_id,OLD.member_id,OLD.source,OLD.parallel_group_id,OLD.is_unplanned) THEN
    RAISE check_violation USING MESSAGE = 'Work owner, source and group are immutable';
  END IF;
  IF NEW.plan_id IS NOT NULL AND (TG_OP = 'INSERT' OR NEW.plan_id IS DISTINCT FROM OLD.plan_id) THEN
    SELECT * INTO v_plan FROM public.time_plans p WHERE p.id = NEW.plan_id AND p.workspace_id = NEW.workspace_id
      AND p.member_id = NEW.member_id AND p.task_id IS NOT DISTINCT FROM NEW.task_id AND p.deleted_at IS NULL;
    IF NOT FOUND THEN RAISE check_violation USING MESSAGE = 'Work plan must belong to this member and match the task'; END IF;
    NEW.plan_snapshot := jsonb_build_object('id',v_plan.id,
      'title',CASE WHEN v_plan.source = 'calendar' THEN 'Calendar meeting' ELSE v_plan.title END,'team_id',v_plan.team_id,
      'start_at',v_plan.starts_at,'duration_minutes',v_plan.duration_minutes,'estimate_minutes',v_plan.estimate_minutes,
      'time_mode',v_plan.time_mode,'date',v_plan.plan_date,'tz',v_plan.time_zone);
  END IF;
  IF (TG_OP = 'INSERT' OR NEW.task_id IS DISTINCT FROM OLD.task_id) AND NEW.task_id IS NOT NULL THEN
    NEW.title := coalesce(NEW.title,(SELECT title FROM public.time_tasks WHERE id = NEW.task_id));
  END IF;
  IF TG_OP = 'UPDATE' AND NEW IS DISTINCT FROM OLD THEN
    NEW.revision := OLD.revision + 1;
    NEW.updated_at := statement_timestamp();
  END IF;
  RETURN NEW;
END;
$$;

CREATE OR REPLACE FUNCTION public.time_prepare_work_interval()
RETURNS trigger LANGUAGE plpgsql SET search_path = '' AS $$
DECLARE
  v_session public.time_work_sessions;
BEGIN
  IF TG_OP = 'UPDATE' AND (NEW.workspace_id,NEW.member_id,NEW.session_id,NEW.source,NEW.parallel_group_id,NEW.tz)
    IS DISTINCT FROM (OLD.workspace_id,OLD.member_id,OLD.session_id,OLD.source,OLD.parallel_group_id,OLD.tz) THEN
    RAISE check_violation USING MESSAGE = 'Interval identity and recording zone are immutable';
  END IF;
  IF TG_OP = 'INSERT' THEN
    SELECT * INTO v_session FROM public.time_work_sessions WHERE id = NEW.session_id
      AND workspace_id = NEW.workspace_id AND member_id = NEW.member_id AND deleted_at IS NULL;
    IF NOT FOUND THEN RAISE check_violation USING MESSAGE = 'Interval needs an available session in the same scope'; END IF;
    NEW.source := v_session.source;
    NEW.parallel_group_id := v_session.parallel_group_id;
    IF NOT EXISTS (SELECT FROM pg_timezone_names WHERE name = NEW.tz) THEN
      RAISE check_violation USING MESSAGE = 'Expected an IANA interval zone';
    END IF;
    NEW := public.time_work_interval_snapshot(NEW,v_session);
  END IF;
  IF NEW.source <> 'from_plan' AND (NEW.start_at > statement_timestamp() OR NEW.end_at > statement_timestamp()) THEN
    RAISE check_violation USING MESSAGE = 'Recorded work cannot be in the future';
  END IF;
  IF NEW.deleted_at IS NULL AND (NEW.end_at IS NULL OR NEW.end_at > NEW.start_at)
    AND EXISTS (SELECT FROM public.time_work_intervals i WHERE i.session_id = NEW.session_id
      AND i.id <> NEW.id AND i.deleted_at IS NULL AND (NEW.end_at IS NULL OR i.start_at < NEW.end_at)
      AND (i.end_at IS NULL OR i.end_at > NEW.start_at)) THEN
    RAISE exclusion_violation USING MESSAGE = 'Intervals of the same session cannot overlap';
  END IF;
  IF TG_OP = 'UPDATE' AND NEW IS DISTINCT FROM OLD THEN
    NEW.revision := OLD.revision + 1;
    NEW.updated_at := statement_timestamp();
  END IF;
  RETURN NEW;
END;
$$;

CREATE OR REPLACE FUNCTION public.time_check_timer_binding()
RETURNS trigger LANGUAGE plpgsql SET search_path = '' AS $$
DECLARE
  v_member uuid := coalesce(NEW.member_id,OLD.member_id);
  v_timer public.time_timer_state;
  v_active_count integer;
  v_valid_count integer;
BEGIN
  IF TG_TABLE_NAME <> 'time_timer_state' AND coalesce(to_jsonb(NEW)->>'source',to_jsonb(OLD)->>'source') <> 'timer' THEN
    RETURN NULL;
  END IF;
  SELECT * INTO v_timer FROM public.time_timer_state WHERE member_id = v_member;
  SELECT count(*),count(*) FILTER (WHERE s.parallel_group_id = v_timer.parallel_group_id AND
    (v_timer.status = 'running') = EXISTS (SELECT FROM public.time_work_intervals i
      WHERE i.session_id = s.id AND i.end_at IS NULL AND i.deleted_at IS NULL))
  INTO v_active_count,v_valid_count FROM public.time_work_sessions s WHERE s.member_id = v_member AND s.finished_at IS NULL;
  IF (v_timer.member_id IS NULL AND v_active_count <> 0) OR (v_timer.member_id IS NOT NULL AND (
    v_active_count NOT BETWEEN 1 AND 20 OR v_active_count <> v_valid_count OR NOT EXISTS (
      SELECT FROM public.time_work_sessions s WHERE s.id = v_timer.primary_session_id AND s.finished_at IS NULL
    ))) OR EXISTS (SELECT FROM public.time_work_intervals i JOIN public.time_work_sessions s ON s.id = i.session_id
      WHERE i.member_id = v_member AND i.end_at IS NULL AND i.deleted_at IS NULL AND s.finished_at IS NOT NULL) THEN
    RAISE check_violation USING MESSAGE = 'Active timer sessions and intervals must match the group state';
  END IF;
  RETURN NULL;
END;
$$;

CREATE OR REPLACE FUNCTION public.time_sync_work_session_trash()
RETURNS trigger LANGUAGE plpgsql SET search_path = '' AS $$
BEGIN
  IF NEW.deleted_at IS NOT NULL THEN
    UPDATE public.time_work_intervals SET deleted_at = NEW.deleted_at,hidden_by_session = true,updated_by = NEW.updated_by
    WHERE session_id = NEW.id AND deleted_at IS NULL;
  ELSE
    UPDATE public.time_work_intervals SET deleted_at = NULL,hidden_by_session = false,updated_by = NEW.updated_by
    WHERE session_id = NEW.id AND hidden_by_session;
  END IF;
  RETURN NULL;
END;
$$;

CREATE OR REPLACE FUNCTION public.time_publish_work_change()
RETURNS trigger LANGUAGE plpgsql SET search_path = '' AS $$
DECLARE
  v_entity text := CASE WHEN TG_TABLE_NAME = 'time_work_sessions' THEN 'session' ELSE 'interval' END;
  v_before jsonb := CASE WHEN TG_OP = 'INSERT' THEN '{}' ELSE to_jsonb(OLD) END;
  v_after jsonb := CASE WHEN TG_OP = 'DELETE' THEN '{}' ELSE to_jsonb(NEW) END;
  v_row jsonb := CASE WHEN TG_OP = 'DELETE' THEN v_before ELSE v_after END;
  v_workspace uuid := (v_row->>'workspace_id')::uuid;
  v_id uuid := (v_row->>'id')::uuid;
  v_team uuid;
  v_title text;
  v_code text;
  v_revision integer := (v_row->>'revision')::integer;
  v_changes jsonb := '[]';
BEGIN
  v_code := v_entity || '.' || CASE WHEN TG_OP = 'INSERT' THEN 'created' WHEN TG_OP = 'DELETE' THEN 'purged'
    WHEN v_after->>'deleted_at' IS DISTINCT FROM v_before->>'deleted_at' THEN
      CASE WHEN v_after->>'deleted_at' IS NULL THEN 'restored' ELSE 'trashed' END
    WHEN v_entity = 'session' AND v_before->'task_id' IS DISTINCT FROM v_after->'task_id' THEN 'reassigned'
    ELSE 'updated' END;
  IF v_entity = 'interval' THEN
    v_team := coalesce((v_before->>'team_id_snapshot')::uuid,(v_after->>'team_id_snapshot')::uuid);
    v_title := coalesce(v_row->>'task_title_snapshot',(SELECT title FROM public.time_work_sessions WHERE id = (v_row->>'session_id')::uuid));
  ELSE
    v_team := coalesce((SELECT i.team_id_snapshot FROM public.time_work_intervals i WHERE i.session_id = v_id
      ORDER BY i.start_at,i.id LIMIT 1),(v_row->'plan_snapshot'->>'team_id')::uuid,
      (SELECT team_id FROM public.time_tasks WHERE id = (coalesce(v_before->>'task_id',v_after->>'task_id'))::uuid));
    v_title := v_row->>'title';
  END IF;
  IF TG_OP <> 'DELETE' THEN
    SELECT coalesce(jsonb_agg(jsonb_build_object('field',f.key,'from',v_before->f.key,'to',f.value) ORDER BY f.key),'[]')
    INTO v_changes FROM jsonb_each(v_after) f(key,value)
    WHERE f.key IN ('task_id','plan_id','title','note','source','start_at','end_at','started_at','finished_at','closed_reason',
      'needs_review','is_edited','deleted_at') AND v_before->f.key IS DISTINCT FROM f.value;
    IF v_changes = '[]' THEN RETURN NULL; END IF;
  END IF;
  IF v_row->>'updated_by' IS NOT NULL AND public.time_is_human_actor()
    AND (v_team IS NULL OR public.time_is_team_member(v_team)) THEN
    PERFORM public.time_append_activity(v_workspace,v_team,v_code,v_id,v_changes,
      jsonb_build_object('title',coalesce(v_title,'Time record')),v_revision);
  ELSE
    INSERT INTO public.time_activity (workspace_id,team_id,event_type,entity_id,changes,context,revision_after,
      actor_kind,via,system_reason,group_kind)
    VALUES (v_workspace,v_team,v_code,v_id,v_changes,jsonb_build_object('title',coalesce(v_title,'Time record')),
      v_revision,'system','db','work_lifecycle','system_run');
  END IF;
  RETURN NULL;
END;
$$;

REVOKE ALL ON FUNCTION public.time_can_read_work(uuid,uuid,uuid),public.time_can_read_work_session(uuid),
  public.time_work_interval_snapshot(public.time_work_intervals,public.time_work_sessions),public.time_prepare_work_session(),
  public.time_prepare_work_interval(),public.time_check_timer_binding(),public.time_publish_work_change(),public.time_sync_work_session_trash()
  FROM PUBLIC,anon,authenticated,service_role;
GRANT EXECUTE ON FUNCTION public.time_can_read_work(uuid,uuid,uuid),public.time_can_read_work_session(uuid) TO authenticated;
