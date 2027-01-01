DROP POLICY IF EXISTS time_activity_report_export_read ON public.time_activity;
CREATE POLICY time_activity_report_export_read ON public.time_activity FOR SELECT TO authenticated
  USING (event_type = 'report.exported' AND actor_member_id = (SELECT public.time_current_member(workspace_id)));
