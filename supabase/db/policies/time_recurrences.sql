REVOKE ALL ON public.time_recurrence_series,public.time_recurrence_exceptions,public.time_recurrence_requests
  FROM PUBLIC,anon,authenticated,service_role;
GRANT SELECT ON public.time_recurrence_series,public.time_recurrence_exceptions TO authenticated;
GRANT SELECT (source_series_id) ON public.time_tasks TO authenticated;

DROP POLICY IF EXISTS time_recurrence_series_read ON public.time_recurrence_series;
CREATE POLICY time_recurrence_series_read ON public.time_recurrence_series FOR SELECT TO authenticated
  USING (member_id = (SELECT public.time_current_member(workspace_id))
    AND (SELECT public.time_is_human_actor()) AND (SELECT public.time_is_team_member(team_id)));

DROP POLICY IF EXISTS time_recurrence_exceptions_read ON public.time_recurrence_exceptions;
CREATE POLICY time_recurrence_exceptions_read ON public.time_recurrence_exceptions FOR SELECT TO authenticated
  USING (EXISTS (SELECT FROM public.time_recurrence_series s WHERE s.id = time_recurrence_exceptions.series_id));

DROP POLICY IF EXISTS time_activity_series_read ON public.time_activity;
CREATE POLICY time_activity_series_read ON public.time_activity FOR SELECT TO authenticated
  USING (entity_type = 'series' AND (SELECT public.time_is_team_member(team_id))
    AND EXISTS (SELECT FROM public.time_recurrence_series s WHERE s.id = time_activity.entity_id));
