CREATE OR REPLACE TRIGGER time_work_session_prepare BEFORE INSERT OR UPDATE ON public.time_work_sessions
  FOR EACH ROW EXECUTE FUNCTION public.time_prepare_work_session();
CREATE OR REPLACE TRIGGER time_work_interval_prepare BEFORE INSERT OR UPDATE ON public.time_work_intervals
  FOR EACH ROW EXECUTE FUNCTION public.time_prepare_work_interval();
CREATE OR REPLACE TRIGGER time_work_session_activity AFTER INSERT OR UPDATE OR DELETE ON public.time_work_sessions
  FOR EACH ROW EXECUTE FUNCTION public.time_publish_work_change();
CREATE OR REPLACE TRIGGER time_work_interval_activity AFTER INSERT OR UPDATE OR DELETE ON public.time_work_intervals
  FOR EACH ROW EXECUTE FUNCTION public.time_publish_work_change();
CREATE OR REPLACE TRIGGER time_work_session_trash AFTER UPDATE OF deleted_at ON public.time_work_sessions
  FOR EACH ROW WHEN (OLD.deleted_at IS DISTINCT FROM NEW.deleted_at) EXECUTE FUNCTION public.time_sync_work_session_trash();

DROP TRIGGER IF EXISTS time_work_session_timer_binding ON public.time_work_sessions;
CREATE CONSTRAINT TRIGGER time_work_session_timer_binding AFTER INSERT OR UPDATE OR DELETE ON public.time_work_sessions
  DEFERRABLE INITIALLY DEFERRED FOR EACH ROW EXECUTE FUNCTION public.time_check_timer_binding();
DROP TRIGGER IF EXISTS time_work_interval_timer_binding ON public.time_work_intervals;
CREATE CONSTRAINT TRIGGER time_work_interval_timer_binding AFTER INSERT OR UPDATE OR DELETE ON public.time_work_intervals
  DEFERRABLE INITIALLY DEFERRED FOR EACH ROW EXECUTE FUNCTION public.time_check_timer_binding();
DROP TRIGGER IF EXISTS time_work_timer_binding ON public.time_timer_state;
CREATE CONSTRAINT TRIGGER time_work_timer_binding AFTER INSERT OR UPDATE OR DELETE ON public.time_timer_state
  DEFERRABLE INITIALLY DEFERRED FOR EACH ROW EXECUTE FUNCTION public.time_check_timer_binding();
