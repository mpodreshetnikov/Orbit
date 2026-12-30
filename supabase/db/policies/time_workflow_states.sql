DROP POLICY IF EXISTS time_workflow_states_read ON public.time_workflow_states;
CREATE POLICY time_workflow_states_read ON public.time_workflow_states
  FOR SELECT TO authenticated USING (public.time_is_team_member(team_id));

REVOKE ALL ON public.time_workflow_states FROM PUBLIC, anon, authenticated;
GRANT SELECT ON public.time_workflow_states TO authenticated;
