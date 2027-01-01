CREATE OR REPLACE FUNCTION public.time_save_workflow_state(p_workspace_id uuid,p_team_id uuid,p_state jsonb)
RETURNS uuid LANGUAGE plpgsql SECURITY DEFINER SET search_path = '' AS $$
DECLARE
  v_actor uuid := public.time_lock_actor(p_workspace_id,'member');
  v_before public.time_workflow_states;
  v_after public.time_workflow_states;
  v_default public.time_workflow_states;
  v_demoted public.time_workflow_states;
  v_revision integer;
BEGIN
  IF NOT public.time_can_manage_team(p_team_id) OR NOT EXISTS (
    SELECT FROM public.time_teams WHERE workspace_id = p_workspace_id AND id = p_team_id AND archived_at IS NULL
      AND (NOT is_private OR public.time_is_team_member(id))
  ) THEN RAISE insufficient_privilege USING MESSAGE = 'Forbidden'; END IF;

  IF jsonb_typeof(p_state) IS DISTINCT FROM 'object' OR p_state - ARRAY[
    'id','revision','type','name','color','position','is_type_default'
  ] <> '{}' OR NOT p_state ?& ARRAY['type','name','color','position','is_type_default']
    OR EXISTS (SELECT FROM jsonb_each(p_state) f(key,value) WHERE CASE key
      WHEN 'is_type_default' THEN jsonb_typeof(value) <> 'boolean'
      WHEN 'position' THEN jsonb_typeof(value) <> 'number' OR value::text !~ '^[0-9]+$'
      WHEN 'revision' THEN jsonb_typeof(value) <> 'number' OR value::text !~ '^[1-9][0-9]*$'
      ELSE jsonb_typeof(value) <> 'string' END)
    OR (p_state ? 'id') IS DISTINCT FROM (p_state ? 'revision')
  THEN RAISE invalid_parameter_value USING MESSAGE = 'Invalid workflow state'; END IF;

  v_after := jsonb_populate_record(NULL::public.time_workflow_states,p_state);
  v_after.name := btrim(v_after.name);
  v_revision := v_after.revision;
  IF v_after.id IS NOT NULL THEN
    SELECT * INTO v_before FROM public.time_workflow_states
    WHERE workspace_id = p_workspace_id AND team_id = p_team_id AND id = v_after.id FOR UPDATE;
    IF NOT FOUND THEN RAISE insufficient_privilege USING MESSAGE = 'Forbidden'; END IF;
    IF v_before.revision <> v_revision THEN RAISE SQLSTATE 'PT409' USING MESSAGE = 'stale_revision'; END IF;
    IF v_before.type <> v_after.type THEN
      RAISE check_violation USING MESSAGE = 'Workflow state type is immutable';
    END IF;
    IF v_before.is_type_default AND NOT v_after.is_type_default THEN
      RAISE check_violation USING MESSAGE = 'Promote another default state first';
    END IF;
    IF v_before.is_duplicate_state AND v_after.is_type_default THEN
      RAISE check_violation USING MESSAGE = 'The duplicate state cannot be a type default';
    END IF;
  END IF;

  SELECT * INTO v_default FROM public.time_workflow_states
  WHERE workspace_id = p_workspace_id AND team_id = p_team_id AND type = v_after.type AND is_type_default;
  IF NOT FOUND THEN v_after.is_type_default := true; END IF;
  IF v_after.is_type_default AND v_default.id IS NOT NULL AND v_default.id IS DISTINCT FROM v_after.id THEN
    UPDATE public.time_workflow_states SET is_type_default = false, updated_by = v_actor,
      updated_at = clock_timestamp(), revision = revision + 1
    WHERE id = v_default.id RETURNING * INTO v_demoted;
    PERFORM public.time_access_event(p_workspace_id,v_actor,'team.workflow_state_updated','workflow_state',
      v_default.id,to_jsonb(v_default),to_jsonb(v_demoted));
  END IF;

  IF v_after.id IS NULL THEN
    INSERT INTO public.time_workflow_states (workspace_id,team_id,type,name,color,position,is_type_default,created_by,updated_by)
    VALUES (p_workspace_id,p_team_id,v_after.type,v_after.name,v_after.color,v_after.position,v_after.is_type_default,v_actor,v_actor)
    RETURNING * INTO v_after;
  ELSIF (v_before.name,v_before.color,v_before.position,v_before.is_type_default) IS DISTINCT FROM
    (v_after.name,v_after.color,v_after.position,v_after.is_type_default) THEN
    UPDATE public.time_workflow_states SET name = v_after.name,color = v_after.color,position = v_after.position,
      is_type_default = v_after.is_type_default,updated_by = v_actor,updated_at = clock_timestamp(),revision = revision + 1
    WHERE id = v_after.id RETURNING * INTO v_after;
  ELSE
    RETURN v_after.id;
  END IF;
  PERFORM public.time_access_event(p_workspace_id,v_actor,
    CASE WHEN v_before.id IS NULL THEN 'team.workflow_state_created' ELSE 'team.workflow_state_updated' END,
    'workflow_state',v_after.id,CASE WHEN v_before.id IS NOT NULL THEN to_jsonb(v_before) END,to_jsonb(v_after));
  RETURN v_after.id;
END;
$$;

REVOKE ALL ON FUNCTION public.time_save_workflow_state(uuid,uuid,jsonb) FROM PUBLIC,anon,authenticated,service_role;
GRANT EXECUTE ON FUNCTION public.time_save_workflow_state(uuid,uuid,jsonb) TO authenticated;
