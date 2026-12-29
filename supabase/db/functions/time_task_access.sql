CREATE OR REPLACE FUNCTION public.time_can_read_task(p_task_id uuid)
RETURNS boolean LANGUAGE sql STABLE SECURITY DEFINER SET search_path = '' AS $$
  SELECT EXISTS (
    SELECT FROM public.time_tasks t WHERE t.id = p_task_id AND public.time_is_team_member(t.team_id)
      AND (t.deleted_at IS NULL OR NOT public.time_is_human_actor() OR public.time_has_role(t.workspace_id, 'member')
        OR coalesce((
          SELECT (a.actor_member_id = public.time_current_member(t.workspace_id)) IS TRUE FROM public.time_activity a
          WHERE a.workspace_id=t.workspace_id AND a.entity_type='task' AND a.entity_id=t.id AND a.event_type='task.trashed'
          ORDER BY a.seq DESC LIMIT 1
        ),t.updated_by = public.time_current_member(t.workspace_id),false))
  );
$$;

CREATE OR REPLACE FUNCTION public.time_find_task(p_workspace_id uuid, p_reference text)
RETURNS uuid LANGUAGE sql STABLE SECURITY DEFINER SET search_path = '' AS $$
  WITH reference AS (SELECT upper(btrim(p_reference)) AS value), matches AS (
    SELECT t.id FROM public.time_tasks t, reference r WHERE t.workspace_id = p_workspace_id
      AND t.id = CASE WHEN r.value ~ '^[0-9A-F]{8}(-[0-9A-F]{4}){3}-[0-9A-F]{12}$' THEN r.value::uuid END
    UNION
    SELECT i.task_id FROM public.time_task_identifiers i, reference r
      WHERE i.workspace_id = p_workspace_id AND i.identifier = r.value
    UNION
    SELECT i.task_id FROM reference r JOIN public.time_team_key_history k
      ON k.workspace_id = p_workspace_id AND k.key = split_part(r.value, '-', 1)
    JOIN public.time_task_identifiers i ON i.workspace_id = k.workspace_id AND i.team_id = k.team_id
      AND i.number = CASE WHEN r.value ~ '^[A-Z]{2,5}-[1-9][0-9]{0,9}$' THEN split_part(r.value, '-', 2)::bigint END
  )
  SELECT m.id FROM matches m WHERE public.time_can_read_task(m.id);
$$;

CREATE OR REPLACE FUNCTION public.time_task_default_state(p_workspace_id uuid,p_team_id uuid,p_type text)
RETURNS uuid LANGUAGE sql STABLE SET search_path = '' AS $$
  SELECT id FROM public.time_workflow_states
  WHERE workspace_id = p_workspace_id AND team_id = p_team_id AND type = p_type AND is_type_default;
$$;

CREATE OR REPLACE FUNCTION public.time_require_task_team(p_workspace_id uuid,p_team_id uuid)
RETURNS void LANGUAGE plpgsql SET search_path = '' AS $$
BEGIN
  IF NOT public.time_is_team_member(p_team_id) OR NOT EXISTS (
    SELECT FROM public.time_teams WHERE workspace_id = p_workspace_id AND id = p_team_id AND archived_at IS NULL
  ) THEN
    RAISE insufficient_privilege USING MESSAGE = 'Forbidden';
  END IF;
END;
$$;

REVOKE ALL ON FUNCTION public.time_can_read_task(uuid), public.time_find_task(uuid,text),
  public.time_task_default_state(uuid,uuid,text), public.time_require_task_team(uuid,uuid)
  FROM PUBLIC, anon, authenticated, service_role;
GRANT EXECUTE ON FUNCTION public.time_can_read_task(uuid), public.time_find_task(uuid,text) TO authenticated;
