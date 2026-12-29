CREATE OR REPLACE FUNCTION public.time_can_read_project(p_project_id uuid)
RETURNS boolean LANGUAGE sql STABLE SECURITY DEFINER SET search_path = ''
AS $$
  SELECT EXISTS (
    SELECT 1 FROM public.time_projects p
    WHERE p.id = p_project_id AND public.time_is_team_member(p.lead_team_id)
  );
$$;

CREATE OR REPLACE FUNCTION public.time_can_edit_project(p_project_id uuid)
RETURNS boolean LANGUAGE sql STABLE SECURITY DEFINER SET search_path = ''
AS $$
  SELECT EXISTS (
    SELECT 1 FROM public.time_projects p
    JOIN public.time_teams t ON t.workspace_id = p.workspace_id AND t.id = p.lead_team_id
    WHERE p.id = p_project_id AND t.archived_at IS NULL
      AND public.time_is_human_actor()
      AND public.time_has_role(p.workspace_id, 'member')
      AND public.time_can_read_project(p.id)
  );
$$;

REVOKE ALL ON FUNCTION public.time_can_read_project(uuid), public.time_can_edit_project(uuid)
  FROM PUBLIC, anon, authenticated, service_role;
GRANT EXECUTE ON FUNCTION public.time_can_read_project(uuid), public.time_can_edit_project(uuid)
  TO authenticated;
