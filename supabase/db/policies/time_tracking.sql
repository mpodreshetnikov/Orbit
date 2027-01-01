REVOKE ALL ON public.time_work_sessions,public.time_work_intervals,public.time_timer_state,
  public.time_focus_events,public.time_tracking_requests FROM PUBLIC,anon,authenticated,service_role;
GRANT SELECT ON public.time_work_sessions,public.time_work_intervals,public.time_timer_state,public.time_focus_events TO authenticated;

DROP POLICY IF EXISTS time_work_sessions_read ON public.time_work_sessions;
CREATE POLICY time_work_sessions_read ON public.time_work_sessions FOR SELECT TO authenticated
  USING ((SELECT public.time_can_read_work_session(id)));

DROP POLICY IF EXISTS time_work_intervals_read ON public.time_work_intervals;
CREATE POLICY time_work_intervals_read ON public.time_work_intervals FOR SELECT TO authenticated
  USING ((SELECT public.time_can_read_work(workspace_id,member_id,team_id_snapshot))
    AND (deleted_at IS NULL OR member_id = (SELECT public.time_current_member(workspace_id))));

DROP POLICY IF EXISTS time_work_timer_read ON public.time_timer_state;
CREATE POLICY time_work_timer_read ON public.time_timer_state FOR SELECT TO authenticated
  USING ((SELECT public.time_is_human_actor()) AND member_id = (SELECT public.time_current_member(workspace_id)));

DROP POLICY IF EXISTS time_work_focus_read ON public.time_focus_events;
CREATE POLICY time_work_focus_read ON public.time_focus_events FOR SELECT TO authenticated
  USING ((SELECT public.time_is_human_actor()) AND member_id = (SELECT public.time_current_member(workspace_id)));

DROP POLICY IF EXISTS time_activity_work_read ON public.time_activity;
CREATE POLICY time_activity_work_read ON public.time_activity FOR SELECT TO authenticated
  USING ((CASE WHEN team_id IS NULL THEN actor_member_id = (SELECT public.time_current_member(workspace_id))
      ELSE (SELECT public.time_is_team_member(team_id)) END)
    AND CASE entity_type WHEN 'session' THEN (SELECT public.time_can_read_work_session(entity_id))
      WHEN 'interval' THEN EXISTS (SELECT FROM public.time_work_intervals i WHERE i.id = time_activity.entity_id)
      ELSE false END);
