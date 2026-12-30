DROP TRIGGER IF EXISTS time_live_timer ON public.time_timer_state;
CREATE TRIGGER time_live_timer AFTER INSERT OR UPDATE OR DELETE ON public.time_timer_state
  FOR EACH ROW EXECUTE FUNCTION public.time_publish_live_update('timer','member_id');

DROP TRIGGER IF EXISTS time_live_inbox ON public.time_notifications;
CREATE TRIGGER time_live_inbox AFTER INSERT OR UPDATE OR DELETE ON public.time_notifications
  FOR EACH ROW EXECUTE FUNCTION public.time_publish_live_update('inbox','recipient_member_id');

DROP TRIGGER IF EXISTS time_live_drafts ON public.time_drafts;
CREATE TRIGGER time_live_drafts AFTER INSERT OR UPDATE OR DELETE ON public.time_drafts
  FOR EACH ROW EXECUTE FUNCTION public.time_publish_live_update('drafts','sponsor_member_id');

DROP TRIGGER IF EXISTS time_live_plans ON public.time_plans;
CREATE TRIGGER time_live_plans AFTER INSERT OR UPDATE OR DELETE ON public.time_plans
  FOR EACH ROW EXECUTE FUNCTION public.time_publish_live_update('plans','member_id');

DROP TRIGGER IF EXISTS time_live_tasks ON public.time_tasks;
CREATE TRIGGER time_live_tasks AFTER INSERT OR UPDATE OR DELETE ON public.time_tasks
  FOR EACH ROW EXECUTE FUNCTION public.time_publish_live_update('tasks','team_id');

DROP TRIGGER IF EXISTS time_live_goals ON public.time_weekly_goals;
CREATE TRIGGER time_live_goals AFTER INSERT OR UPDATE OR DELETE ON public.time_weekly_goals
  FOR EACH ROW EXECUTE FUNCTION public.time_publish_live_update('goals','project_id');

DROP TRIGGER IF EXISTS time_live_member_preferences ON public.time_member_settings;
CREATE TRIGGER time_live_member_preferences AFTER INSERT OR UPDATE OR DELETE ON public.time_member_settings
  FOR EACH ROW EXECUTE FUNCTION public.time_publish_live_update('preferences','member_id');

DROP TRIGGER IF EXISTS time_live_planner_preferences ON public.time_planner_preferences;
CREATE TRIGGER time_live_planner_preferences AFTER INSERT OR UPDATE OR DELETE ON public.time_planner_preferences
  FOR EACH ROW EXECUTE FUNCTION public.time_publish_live_update('preferences','member_id');

DROP TRIGGER IF EXISTS time_live_notification_preferences ON public.time_notification_prefs;
CREATE TRIGGER time_live_notification_preferences AFTER INSERT OR UPDATE OR DELETE ON public.time_notification_prefs
  FOR EACH ROW EXECUTE FUNCTION public.time_publish_live_update('preferences','member_id');
