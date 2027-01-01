GRANT SELECT ON public.time_live_updates TO authenticated;

DROP POLICY IF EXISTS time_live_updates_read ON public.time_live_updates;
CREATE POLICY time_live_updates_read ON public.time_live_updates FOR SELECT TO authenticated
  USING ((SELECT public.time_is_human_actor()) AND CASE feature
    WHEN 'tasks' THEN (SELECT public.time_is_team_member(scope_id))
    WHEN 'goals' THEN (SELECT public.time_can_read_project(scope_id))
    ELSE scope_id = (SELECT public.time_current_member(workspace_id))
  END);
