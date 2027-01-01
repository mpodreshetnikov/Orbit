CREATE OR REPLACE FUNCTION public.time_project_team_is_visible(p_team_id uuid)
RETURNS boolean LANGUAGE sql STABLE SECURITY DEFINER SET search_path = '' AS $$
  SELECT EXISTS (
    SELECT FROM public.time_teams t WHERE t.id = p_team_id AND (
      public.time_is_team_member(t.id)
      OR (NOT t.is_private AND public.time_has_role(t.workspace_id, 'admin'))
    )
  );
$$;

CREATE OR REPLACE FUNCTION public.time_can_read_project(p_project_id uuid)
RETURNS boolean LANGUAGE sql STABLE SECURITY DEFINER SET search_path = '' AS $$
  SELECT EXISTS (
    SELECT FROM public.time_projects p JOIN public.time_project_teams t ON t.project_id = p.id
    WHERE p.id = p_project_id AND public.time_is_team_member(t.team_id)
      AND (p.deleted_at IS NULL OR NOT public.time_is_human_actor() OR public.time_has_role(p.workspace_id, 'member'))
  );
$$;

CREATE OR REPLACE FUNCTION public.time_can_edit_project(p_project_id uuid)
RETURNS boolean LANGUAGE sql STABLE SECURITY DEFINER SET search_path = '' AS $$
  SELECT EXISTS (
    SELECT FROM public.time_project_teams pt JOIN public.time_teams t ON t.id = pt.team_id
    WHERE pt.project_id = p_project_id AND t.archived_at IS NULL
      AND public.time_is_team_member(t.id)
      AND public.time_is_human_actor() AND public.time_has_role(pt.workspace_id, 'member')
  );
$$;

CREATE OR REPLACE FUNCTION public.time_project_lead_is_eligible(
  p_workspace_id uuid, p_project_id uuid, p_member_id uuid
) RETURNS boolean LANGUAGE sql STABLE SET search_path = '' AS $$
  SELECT EXISTS (
    SELECT FROM public.time_project_teams pt
    JOIN public.time_team_members tm ON tm.workspace_id = pt.workspace_id AND tm.team_id = pt.team_id
    JOIN public.time_members m ON m.workspace_id = tm.workspace_id AND m.id = tm.member_id
    WHERE pt.workspace_id = p_workspace_id AND pt.project_id = p_project_id AND m.id = p_member_id
      AND m.kind = 'human' AND m.status = 'active' AND m.auth_user_id IS NOT NULL
  );
$$;

CREATE OR REPLACE FUNCTION public.time_share_project_team(p_project_id uuid, p_member_id uuid)
RETURNS boolean LANGUAGE sql STABLE SET search_path = '' AS $$
  SELECT EXISTS (
    SELECT FROM public.time_project_teams pt JOIN public.time_team_members tm ON tm.team_id = pt.team_id
    WHERE pt.project_id = p_project_id AND tm.member_id = p_member_id AND public.time_is_team_member(pt.team_id)
  );
$$;

CREATE OR REPLACE FUNCTION public.time_get_project_assignments(p_workspace_id uuid, p_project_id uuid)
RETURNS TABLE (lead_team_id uuid, lead_member_id uuid)
LANGUAGE sql STABLE SECURITY DEFINER SET search_path = '' AS $$
  SELECT CASE WHEN public.time_project_team_is_visible(p.lead_team_id) THEN p.lead_team_id END,
    CASE WHEN public.time_share_project_team(p.id, p.lead_member_id) THEN p.lead_member_id END
  FROM public.time_projects p
  WHERE p.workspace_id = p_workspace_id AND p.id = p_project_id AND public.time_can_read_project(p.id);
$$;

CREATE OR REPLACE FUNCTION public.time_find_project(p_workspace_id uuid, p_reference text)
RETURNS uuid LANGUAGE sql STABLE SET search_path = '' AS $$
  SELECT p.id FROM public.time_projects p
  WHERE p.workspace_id = p_workspace_id AND (
    p.number = CASE WHEN btrim(p_reference) ~* '^PRJ-[1-9][0-9]{0,9}$' THEN substr(btrim(p_reference), 5)::bigint END
    OR p.id = CASE WHEN btrim(p_reference) ~* '^[0-9a-f]{8}(-[0-9a-f]{4}){3}-[0-9a-f]{12}$'
      THEN btrim(p_reference)::uuid END
  );
$$;

CREATE OR REPLACE FUNCTION public.time_validate_project_reminder(p_rule jsonb, p_has_options boolean)
RETURNS void LANGUAGE plpgsql SET search_path = '' AS $$
DECLARE
  v_limits record;
BEGIN
  IF jsonb_typeof(p_rule) IS DISTINCT FROM 'object' OR p_rule - (ARRAY['interval_days','weekday','hour'] || CASE
    WHEN p_has_options THEN ARRAY['enabled','followups'] ELSE '{}'::text[] END) <> '{}' THEN
    RAISE invalid_parameter_value USING MESSAGE = 'Invalid reminder schedule';
  END IF;
  FOR v_limits IN SELECT * FROM (VALUES ('interval_days',1,365), ('weekday',1,7), ('hour',0,23)) AS limits(key, low, high)
  LOOP
    IF jsonb_typeof(p_rule->v_limits.key) IS DISTINCT FROM 'number'
      OR (p_rule->>v_limits.key) !~ '^[0-9]{1,3}$' THEN
      RAISE invalid_parameter_value USING MESSAGE = 'Invalid reminder schedule';
    END IF;
    IF (p_rule->>v_limits.key)::integer NOT BETWEEN v_limits.low AND v_limits.high THEN
      RAISE invalid_parameter_value USING MESSAGE = 'Invalid reminder schedule';
    END IF;
  END LOOP;
  IF p_has_options THEN
    IF jsonb_typeof(p_rule->'enabled') IS DISTINCT FROM 'boolean'
      OR jsonb_typeof(p_rule->'followups') IS DISTINCT FROM 'array' THEN
      RAISE invalid_parameter_value USING MESSAGE = 'Invalid reminder settings';
    END IF;
    IF EXISTS (SELECT FROM jsonb_array_elements(p_rule->'followups') f(value)
      WHERE jsonb_typeof(f.value) <> 'number' OR f.value::text !~ '^[1-9][0-9]{0,2}$') THEN
      RAISE invalid_parameter_value USING MESSAGE = 'Invalid reminder follow-up';
    END IF;
  END IF;
END;
$$;

CREATE OR REPLACE FUNCTION public.time_validate_strategy_patch(p_patch jsonb, p_keys text[])
RETURNS void LANGUAGE plpgsql SET search_path = '' AS $$
BEGIN
  IF jsonb_typeof(p_patch) IS DISTINCT FROM 'object' OR p_patch - p_keys <> '{}' THEN
    RAISE invalid_parameter_value USING MESSAGE = 'Invalid project strategy fields';
  END IF;
  IF EXISTS (SELECT FROM jsonb_each(p_patch) AS field(key, value) WHERE CASE key
      WHEN 'priority' THEN jsonb_typeof(value) <> 'number' OR value::text !~ '^-?[0-9]{1,4}$'
      WHEN 'initiative_max_depth' THEN jsonb_typeof(value) <> 'number' OR value::text !~ '^-?[0-9]{1,4}$'
      WHEN 'project_reminders' THEN jsonb_typeof(value) <> 'object'
      WHEN 'initiative_reminders' THEN jsonb_typeof(value) <> 'object'
      WHEN 'update_schedule_rule' THEN jsonb_typeof(value) NOT IN ('object', 'null')
      ELSE CASE WHEN key IN ('summary','description','start_date','start_precision','target_date','target_precision')
        THEN jsonb_typeof(value) NOT IN ('string', 'null') ELSE jsonb_typeof(value) <> 'string' END
    END) THEN
    RAISE invalid_parameter_value USING MESSAGE = 'Invalid project strategy values';
  END IF;
END;
$$;

CREATE OR REPLACE FUNCTION public.time_update_project_strategy(
  p_workspace_id uuid, p_project_id uuid, p_expected_revision integer, p_patch jsonb
) RETURNS void LANGUAGE plpgsql SECURITY DEFINER SET search_path = '' AS $$
DECLARE
  v_actor uuid := public.time_lock_actor(p_workspace_id, 'member');
  v_before public.time_projects := jsonb_populate_record(NULL::public.time_projects,
    public.time_catalog_item(p_workspace_id, 'project', p_project_id, p_expected_revision, false));
  v_after public.time_projects;
BEGIN
  PERFORM public.time_validate_strategy_patch(p_patch, ARRAY['kind','status','summary','description','priority',
    'start_date','start_precision','target_date','target_precision','progress_basis','update_schedule','update_schedule_rule']);
  v_after := jsonb_populate_record(v_before, p_patch);
  IF p_patch ? 'start_date' AND NOT p_patch ? 'start_precision' THEN
    v_after.start_precision := CASE WHEN v_after.start_date IS NOT NULL THEN coalesce(v_before.start_precision, 'day') END;
  END IF;
  IF p_patch ? 'target_date' AND NOT p_patch ? 'target_precision' THEN
    v_after.target_precision := CASE WHEN v_after.target_date IS NOT NULL THEN coalesce(v_before.target_precision, 'day') END;
  END IF;
  IF v_after.update_schedule = 'custom' THEN
    PERFORM public.time_validate_project_reminder(v_after.update_schedule_rule, false);
  ELSIF p_patch ? 'update_schedule' AND NOT p_patch ? 'update_schedule_rule' THEN
    v_after.update_schedule_rule := NULL;
  END IF;
  IF v_after IS NOT DISTINCT FROM v_before THEN RETURN; END IF;
  UPDATE public.time_projects SET kind = v_after.kind, status = v_after.status, summary = v_after.summary,
    description = v_after.description, priority = v_after.priority, start_date = v_after.start_date,
    start_precision = v_after.start_precision, target_date = v_after.target_date, target_precision = v_after.target_precision,
    progress_basis = v_after.progress_basis, update_schedule = v_after.update_schedule, update_schedule_rule = v_after.update_schedule_rule,
    updated_by = v_actor, updated_at = clock_timestamp(), revision = revision + 1
  WHERE workspace_id = p_workspace_id AND id = p_project_id;
END;
$$;

CREATE OR REPLACE FUNCTION public.time_set_project_lead(
  p_workspace_id uuid, p_project_id uuid, p_expected_revision integer, p_lead_member_id uuid
) RETURNS void LANGUAGE plpgsql SECURITY DEFINER SET search_path = '' AS $$
DECLARE
  v_actor uuid := public.time_lock_actor(p_workspace_id, 'member');
  v_before public.time_projects := jsonb_populate_record(NULL::public.time_projects,
    public.time_catalog_item(p_workspace_id, 'project', p_project_id, p_expected_revision, false));
BEGIN
  IF p_lead_member_id IS NOT NULL AND (
    NOT public.time_project_lead_is_eligible(p_workspace_id, p_project_id, p_lead_member_id)
    OR NOT public.time_share_project_team(p_project_id, p_lead_member_id)
  ) THEN
    RAISE check_violation USING MESSAGE = 'Project lead must be an active person from a shared project team';
  END IF;
  IF v_before.lead_member_id IS NOT DISTINCT FROM p_lead_member_id THEN RETURN; END IF;
  UPDATE public.time_projects SET lead_member_id = p_lead_member_id,
    updated_by = v_actor, updated_at = clock_timestamp(), revision = revision + 1
  WHERE workspace_id = p_workspace_id AND id = p_project_id;
END;
$$;

CREATE OR REPLACE FUNCTION public.time_change_project_team(
  p_workspace_id uuid, p_project_id uuid, p_expected_revision integer, p_team_id uuid, p_action text
) RETURNS void LANGUAGE plpgsql SECURITY DEFINER SET search_path = '' AS $$
DECLARE
  v_actor uuid := public.time_lock_actor(p_workspace_id, 'member');
  v_before public.time_projects := jsonb_populate_record(NULL::public.time_projects,
    public.time_catalog_item(p_workspace_id, 'project', p_project_id, p_expected_revision, false));
  v_team_id uuid;
  v_changed_team uuid;
  v_tasks regclass := public.time_catalog_table('task');
  v_lead_was_cleared boolean := false;
BEGIN
  IF p_action IS NULL OR p_action NOT IN ('add','remove','lead') THEN
    RAISE invalid_parameter_value USING MESSAGE = 'Invalid project team action';
  END IF;
  SELECT id INTO v_team_id FROM public.time_teams
  WHERE workspace_id = p_workspace_id AND id = p_team_id AND (archived_at IS NULL OR p_action = 'remove')
    AND public.time_project_team_is_visible(id);
  IF NOT FOUND THEN RAISE insufficient_privilege USING MESSAGE = 'Forbidden'; END IF;

  IF p_action = 'remove' THEN
    IF v_before.lead_team_id = v_team_id THEN
      RAISE check_violation USING MESSAGE = 'Assign a different leading team first';
    END IF;
    -- D1a supplies the task-unlink operation. Preserve the staged prototype
    -- tasks if they are still attached to this team's project.
    IF v_tasks IS NOT NULL THEN
      EXECUTE format('SELECT team_id FROM %s WHERE workspace_id = $1 AND project_id = $2
        AND team_id = $3 AND deleted_at IS NULL LIMIT 1', v_tasks) INTO v_changed_team
      USING p_workspace_id, p_project_id, v_team_id;
      IF v_changed_team IS NOT NULL THEN
        RAISE check_violation USING MESSAGE = 'The team has active tasks in this project';
      END IF;
    END IF;
    DELETE FROM public.time_project_teams WHERE project_id = p_project_id AND team_id = v_team_id
    RETURNING team_id INTO v_changed_team;
    IF NOT FOUND THEN RETURN; END IF;
    -- If the removal also clears the lead, the trigger records both changes
    -- together at this revision.
    v_lead_was_cleared := v_before.lead_member_id IS NOT NULL AND EXISTS (
      SELECT FROM public.time_projects WHERE id = p_project_id AND lead_member_id IS NULL
    );
  ELSE
    INSERT INTO public.time_project_teams (workspace_id, project_id, team_id, created_by)
      VALUES (p_workspace_id, p_project_id, v_team_id, v_actor)
      ON CONFLICT (project_id, team_id) DO NOTHING RETURNING team_id INTO v_changed_team;
    IF NOT FOUND AND (p_action = 'add' OR v_before.lead_team_id = v_team_id) THEN RETURN; END IF;
  END IF;

  IF v_lead_was_cleared THEN RETURN; END IF;
  UPDATE public.time_projects SET lead_team_id = CASE WHEN p_action = 'lead' THEN v_team_id ELSE lead_team_id END,
    updated_by = v_actor, updated_at = clock_timestamp(), revision = p_expected_revision + 1
  WHERE workspace_id = p_workspace_id AND id = p_project_id;

  IF v_changed_team IS NOT NULL THEN
    PERFORM public.time_append_activity(p_workspace_id, NULL, 'project.updated', p_project_id,
      jsonb_build_array(jsonb_build_object('field', 'team_ids', 'add', CASE WHEN p_action <> 'remove'
        THEN jsonb_build_array(v_changed_team) ELSE '[]'::jsonb END, 'remove', CASE WHEN p_action = 'remove'
        THEN jsonb_build_array(v_changed_team) ELSE '[]'::jsonb END)),
      jsonb_build_object('title', v_before.name), p_expected_revision + 1);
  END IF;
END;
$$;

CREATE OR REPLACE FUNCTION public.time_update_strategy_settings(
  p_workspace_id uuid, p_expected_revision integer, p_patch jsonb
) RETURNS void LANGUAGE plpgsql SECURITY DEFINER SET search_path = '' AS $$
DECLARE
  v_actor uuid := public.time_lock_actor(p_workspace_id, 'admin');
  v_before public.time_strategy_settings;
  v_after public.time_strategy_settings;
BEGIN
  PERFORM public.time_validate_strategy_patch(p_patch, ARRAY['initiative_max_depth','project_reminders','initiative_reminders','default_progress_basis']);
  SELECT * INTO STRICT v_before FROM public.time_strategy_settings WHERE workspace_id = p_workspace_id FOR UPDATE;
  IF v_before.revision IS DISTINCT FROM p_expected_revision THEN
    RAISE SQLSTATE 'PT409' USING MESSAGE = 'stale_revision';
  END IF;
  v_after := jsonb_populate_record(v_before, p_patch);
  IF p_patch ? 'project_reminders' THEN
    v_after.project_reminders := v_before.project_reminders || v_after.project_reminders;
    PERFORM public.time_validate_project_reminder(v_after.project_reminders, true);
  END IF;
  IF p_patch ? 'initiative_reminders' THEN
    v_after.initiative_reminders := v_before.initiative_reminders || v_after.initiative_reminders;
    PERFORM public.time_validate_project_reminder(v_after.initiative_reminders, true);
  END IF;
  IF v_after IS NOT DISTINCT FROM v_before THEN RETURN; END IF;
  UPDATE public.time_strategy_settings SET initiative_max_depth = v_after.initiative_max_depth,
    project_reminders = v_after.project_reminders, initiative_reminders = v_after.initiative_reminders,
    default_progress_basis = v_after.default_progress_basis, updated_by = v_actor,
    updated_at = clock_timestamp(), revision = revision + 1
  WHERE workspace_id = p_workspace_id RETURNING * INTO v_after;
  PERFORM public.time_access_event(p_workspace_id, v_actor, 'strategy.settings_updated', 'workspace', p_workspace_id,
    to_jsonb(v_before), to_jsonb(v_after));
END;
$$;

REVOKE ALL ON FUNCTION public.time_project_team_is_visible(uuid), public.time_project_lead_is_eligible(uuid,uuid,uuid),
  public.time_share_project_team(uuid,uuid), public.time_get_project_assignments(uuid,uuid), public.time_find_project(uuid,text),
  public.time_validate_project_reminder(jsonb,boolean), public.time_validate_strategy_patch(jsonb,text[]),
  public.time_update_project_strategy(uuid,uuid,integer,jsonb), public.time_set_project_lead(uuid,uuid,integer,uuid),
  public.time_change_project_team(uuid,uuid,integer,uuid,text), public.time_update_strategy_settings(uuid,integer,jsonb)
  FROM PUBLIC, anon, authenticated, service_role;
GRANT EXECUTE ON FUNCTION public.time_project_team_is_visible(uuid), public.time_get_project_assignments(uuid,uuid),
  public.time_find_project(uuid,text), public.time_update_project_strategy(uuid,uuid,integer,jsonb),
  public.time_set_project_lead(uuid,uuid,integer,uuid), public.time_change_project_team(uuid,uuid,integer,uuid,text),
  public.time_update_strategy_settings(uuid,integer,jsonb) TO authenticated;
