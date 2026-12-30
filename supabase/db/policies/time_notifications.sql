GRANT SELECT (id,workspace_id,recipient_member_id,type,category,entity_type,entity_id,payload,count,priority,class,
  expires_at,resolved_at,read_at,snoozed_until,deleted_at,created_at,updated_at)
  ON public.time_notifications TO authenticated;
GRANT SELECT ON public.time_notification_prefs TO authenticated;

DROP POLICY IF EXISTS time_notifications_read ON public.time_notifications;
CREATE POLICY time_notifications_read ON public.time_notifications FOR SELECT TO authenticated
  USING ((SELECT public.time_can_read_notification(id)));

DROP POLICY IF EXISTS time_notification_prefs_read ON public.time_notification_prefs;
CREATE POLICY time_notification_prefs_read ON public.time_notification_prefs FOR SELECT TO authenticated
  USING ((SELECT public.time_is_human_actor()) AND member_id = (SELECT public.time_current_member(workspace_id)));

-- Time digests are opaque transport records. Preserve the existing
-- authenticated notification API policies for the other providers.
DROP POLICY IF EXISTS time_notification_transport_private ON public.notification_digests;
CREATE POLICY time_notification_transport_private ON public.notification_digests AS RESTRICTIVE FOR ALL TO authenticated
  USING (type <> 'time') WITH CHECK (type <> 'time');
