-- All mutations share the workspace lock with membership changes.
CREATE OR REPLACE FUNCTION public.time_create_team(
  p_workspace_id uuid, p_key text, p_name text, p_details jsonb DEFAULT '{}'
) RETURNS uuid LANGUAGE plpgsql SECURITY DEFINER SET search_path = '' AS $$
DECLARE
  v_actor uuid := public.time_lock_actor(p_workspace_id, 'member');
  v_workspace public.time_workspaces;
  v_team public.time_teams;
  v_joined uuid;
BEGIN
  SELECT * INTO STRICT v_workspace FROM public.time_workspaces WHERE id = p_workspace_id;
  IF v_workspace.team_creation_policy = 'admins' AND NOT public.time_has_role(p_workspace_id, 'admin') THEN
    RAISE insufficient_privilege USING MESSAGE = 'Forbidden';
  END IF;
  IF jsonb_typeof(p_details) IS DISTINCT FROM 'object'
    OR p_details - ARRAY['description', 'icon', 'color_index', 'sort_order', 'time_zone'] <> '{}' THEN
    RAISE invalid_parameter_value USING MESSAGE = 'Invalid team details';
  END IF;
  INSERT INTO public.time_teams
    (workspace_id, key, name, description, icon, color_index, sort_order, time_zone, created_by, updated_by)
  VALUES (p_workspace_id, p_key, btrim(p_name), p_details->>'description', p_details->>'icon',
    coalesce((p_details->>'color_index')::smallint, 0), coalesce((p_details->>'sort_order')::integer, 0),
    p_details->>'time_zone', v_actor, v_actor)
  RETURNING * INTO v_team;
  INSERT INTO public.time_team_key_history(workspace_id, key, team_id)
    VALUES (p_workspace_id, p_key, v_team.id);
  PERFORM public.time_access_event(p_workspace_id, v_actor, 'team.created', 'team', v_team.id, NULL, to_jsonb(v_team));
  FOR v_joined IN
    INSERT INTO public.time_team_members
      (workspace_id, team_id, member_id, team_role, joined_via, created_by, updated_by)
    SELECT p_workspace_id, v_team.id, id, CASE WHEN id = v_actor THEN 'team_admin' ELSE 'member' END,
      CASE WHEN v_workspace.auto_join_all_teams THEN 'auto' ELSE 'self' END, v_actor, v_actor
    FROM public.time_members WHERE workspace_id = p_workspace_id AND status = 'active'
      AND kind = 'human' AND role <> 'guest' AND (v_workspace.auto_join_all_teams OR id = v_actor)
    RETURNING member_id
  LOOP
    PERFORM public.time_access_event(p_workspace_id, v_actor, 'team.member_added', 'team', v_team.id,
      NULL, jsonb_build_object('member_id', v_joined));
  END LOOP;
  RETURN v_team.id;
END;
$$;

CREATE OR REPLACE FUNCTION public.time_update_team(
  p_workspace_id uuid, p_team_id uuid, p_patch jsonb
) RETURNS void LANGUAGE plpgsql SECURITY DEFINER SET search_path = '' AS $$
DECLARE
  v_actor uuid := public.time_lock_actor(p_workspace_id, 'member');
  v_before public.time_teams;
  v_after public.time_teams;
  v_event text := 'team.updated';
  v_process_fields constant text[] := ARRAY['estimate_unit','subtask_max_depth','subtask_close_policy',
    'auto_complete_parent','auto_start_on_timer','auto_archive_after_days','triage_enabled'];
BEGIN
  IF NOT public.time_can_manage_team(p_team_id) OR
    (p_patch ?| ARRAY['key', 'archived'] AND NOT public.time_has_role(p_workspace_id, 'admin')) THEN
    RAISE insufficient_privilege USING MESSAGE = 'Forbidden';
  END IF;
  SELECT * INTO v_before FROM public.time_teams
    WHERE id = p_team_id AND workspace_id = p_workspace_id FOR UPDATE;
  IF NOT FOUND OR jsonb_typeof(p_patch) IS DISTINCT FROM 'object' OR p_patch - ARRAY[
    'key','name','description','icon','color_index','sort_order','time_zone','archived','expected_revision'
  ] - v_process_fields <> '{}' THEN
    RAISE invalid_parameter_value USING MESSAGE = 'Invalid team or settings';
  END IF;
  IF p_patch ?| v_process_fields AND (v_before.archived_at IS NOT NULL OR
    (v_before.is_private AND NOT public.time_is_team_member(p_team_id))) THEN
    RAISE insufficient_privilege USING MESSAGE = 'Forbidden';
  END IF;
  IF p_patch ? 'expected_revision' THEN
    IF jsonb_typeof(p_patch->'expected_revision') <> 'number' OR
      p_patch->>'expected_revision' !~ '^[1-9][0-9]*$' THEN
      RAISE invalid_parameter_value USING MESSAGE = 'Invalid expected revision';
    END IF;
    IF p_patch->'expected_revision' <> to_jsonb(v_before.revision) THEN
      RAISE SQLSTATE 'PT409' USING MESSAGE = 'stale_revision';
    END IF;
    p_patch := p_patch - 'expected_revision';
  END IF;
  v_after := jsonb_populate_record(v_before, p_patch - 'archived');
  IF v_after.estimate_unit IS DISTINCT FROM v_before.estimate_unit AND EXISTS (
    SELECT FROM public.time_tasks WHERE team_id = p_team_id AND estimate IS NOT NULL
  ) THEN
    RAISE check_violation USING MESSAGE = 'Clear existing team estimates before changing the unit';
  END IF;
  IF p_patch ? 'archived' THEN
    IF jsonb_typeof(p_patch->'archived') <> 'boolean' OR p_patch - 'archived' <> '{}' THEN
      RAISE invalid_parameter_value USING MESSAGE = 'Archive in a separate action';
    END IF;
    IF (p_patch->>'archived')::boolean THEN
      IF EXISTS (SELECT FROM public.time_workspaces WHERE default_team_id = p_team_id)
        OR NOT EXISTS (SELECT FROM public.time_teams
          WHERE workspace_id = p_workspace_id AND archived_at IS NULL AND id <> p_team_id) THEN
        RAISE check_violation USING MESSAGE = 'Cannot archive the last or default team';
      END IF;
      v_after.archived_at := coalesce(v_before.archived_at, now());
      v_event := 'team.archived';
    ELSE
      v_after.archived_at := NULL;
      v_event := 'team.restored';
    END IF;
  END IF;
  IF v_after IS NOT DISTINCT FROM v_before THEN RETURN; END IF;
  UPDATE public.time_teams SET key = v_after.key, name = btrim(v_after.name),
    description = v_after.description, icon = v_after.icon, color_index = v_after.color_index,
    sort_order = v_after.sort_order, estimate_unit = v_after.estimate_unit,
    subtask_max_depth = v_after.subtask_max_depth, subtask_close_policy = v_after.subtask_close_policy,
    auto_complete_parent = v_after.auto_complete_parent, auto_start_on_timer = v_after.auto_start_on_timer,
    auto_archive_after_days = v_after.auto_archive_after_days, triage_enabled = v_after.triage_enabled,
    time_zone = v_after.time_zone, archived_at = v_after.archived_at, updated_by = v_actor
    WHERE id = p_team_id RETURNING * INTO v_after;
  IF v_after.key <> v_before.key THEN
    UPDATE public.time_team_key_history SET retired_at = now() WHERE team_id = p_team_id AND retired_at IS NULL;
    INSERT INTO public.time_team_key_history(workspace_id, key, team_id)
      VALUES (p_workspace_id, v_after.key, p_team_id)
      ON CONFLICT (workspace_id, key) DO UPDATE SET retired_at = NULL, active_from = now()
      WHERE public.time_team_key_history.team_id = p_team_id;
    IF NOT FOUND THEN
      RAISE unique_violation USING MESSAGE = 'Team key reserved by another team';
    END IF;
    v_event := 'team.key_changed';
  END IF;
  IF v_event = 'team.archived' THEN
    UPDATE public.time_member_settings SET default_team_id = NULL, updated_by = v_actor
      WHERE default_team_id = p_team_id;
  END IF;
  PERFORM public.time_access_event(p_workspace_id, v_actor, v_event, 'team', p_team_id,
    to_jsonb(v_before), to_jsonb(v_after));
END;
$$;

-- A null role removes membership. A self-join never elevates a member.
CREATE OR REPLACE FUNCTION public.time_set_team_membership(
  p_workspace_id uuid, p_team_id uuid, p_member_id uuid, p_team_role text
) RETURNS void LANGUAGE plpgsql SECURITY DEFINER SET search_path = '' AS $$
DECLARE
  v_actor uuid := public.time_lock_actor(p_workspace_id, 'member');
  v_private boolean;
  v_role text;
  v_previous text;
  v_joined_via text := 'added';
  v_event text;
BEGIN
  SELECT is_private INTO v_private FROM public.time_teams
    WHERE workspace_id = p_workspace_id AND id = p_team_id AND archived_at IS NULL;
  IF NOT FOUND OR NOT (public.time_can_manage_team(p_team_id)
      OR (v_actor = p_member_id AND NOT v_private AND coalesce(p_team_role, 'member') = 'member')) THEN
    RAISE insufficient_privilege USING MESSAGE = 'Forbidden';
  END IF;
  SELECT role INTO v_role FROM public.time_members
    WHERE workspace_id = p_workspace_id AND id = p_member_id AND status = 'active';
  IF NOT FOUND OR p_team_role NOT IN ('team_admin', 'member')
    OR (p_team_role = 'team_admin' AND v_role IN ('agent','guest')) THEN
    RAISE invalid_parameter_value USING MESSAGE = 'Invalid member or team role';
  END IF;
  SELECT team_role INTO v_previous FROM public.time_team_members
    WHERE team_id = p_team_id AND member_id = p_member_id;
  IF v_previous IS NOT DISTINCT FROM p_team_role THEN RETURN; END IF;
  IF v_previous = 'team_admin' AND EXISTS (
    SELECT FROM public.time_team_members tm JOIN public.time_members m ON m.id = tm.member_id
      WHERE tm.team_id = p_team_id AND tm.member_id <> p_member_id AND m.status = 'active'
      HAVING count(*) > 0 AND NOT bool_or(tm.team_role = 'team_admin')
  ) THEN
    RAISE check_violation USING MESSAGE = 'Appoint another team admin first';
  END IF;
  IF p_team_role IS NULL THEN
    IF v_role = 'guest' AND NOT EXISTS (SELECT FROM public.time_team_members
      WHERE member_id = p_member_id AND team_id <> p_team_id) THEN
      RAISE check_violation USING MESSAGE = 'A guest needs at least one team';
    END IF;
    DELETE FROM public.time_team_members WHERE team_id = p_team_id AND member_id = p_member_id;
    UPDATE public.time_member_settings SET default_team_id = NULL, updated_by = v_actor
      WHERE member_id = p_member_id AND default_team_id = p_team_id;
    v_event := 'team.member_removed';
  ELSIF v_previous IS NULL THEN
    IF v_actor = p_member_id THEN
      v_joined_via := CASE WHEN v_private THEN 'break_glass' ELSE 'self' END;
    END IF;
    INSERT INTO public.time_team_members(workspace_id, team_id, member_id, team_role, joined_via, created_by, updated_by)
      VALUES (p_workspace_id, p_team_id, p_member_id, p_team_role, v_joined_via, v_actor, v_actor);
    v_event := CASE WHEN v_joined_via = 'break_glass' THEN 'team.break_glass_join' ELSE 'team.member_added' END;
  ELSE
    UPDATE public.time_team_members SET team_role = p_team_role, updated_by = v_actor
      WHERE team_id = p_team_id AND member_id = p_member_id;
    v_event := 'team.role_changed';
  END IF;
  PERFORM public.time_access_event(p_workspace_id, v_actor, v_event, 'team', p_team_id,
    jsonb_build_object('member_id', p_member_id, 'team_role', v_previous),
    jsonb_build_object('member_id', p_member_id, 'team_role', p_team_role));
END;
$$;

REVOKE ALL ON FUNCTION public.time_create_team(uuid,text,text,jsonb), public.time_update_team(uuid,uuid,jsonb),
  public.time_set_team_membership(uuid,uuid,uuid,text) FROM PUBLIC, anon, authenticated, service_role;
GRANT EXECUTE ON FUNCTION public.time_create_team(uuid,text,text,jsonb), public.time_update_team(uuid,uuid,jsonb),
  public.time_set_team_membership(uuid,uuid,uuid,text) TO authenticated;
