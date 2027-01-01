CREATE OR REPLACE TRIGGER time_calendar_plan_change AFTER INSERT OR UPDATE ON public.time_plans
  FOR EACH ROW EXECUTE FUNCTION public.time_calendar_plan_change();

CREATE OR REPLACE TRIGGER time_calendar_plan_purge BEFORE DELETE ON public.time_plans
  FOR EACH ROW EXECUTE FUNCTION public.time_calendar_plan_change();

CREATE OR REPLACE TRIGGER time_calendar_suspend_member AFTER UPDATE OF status ON public.time_members
  FOR EACH ROW WHEN (OLD.status = 'active' AND NEW.status = 'deactivated' AND NEW.kind = 'human')
  EXECUTE FUNCTION public.time_calendar_suspend_member();

CREATE OR REPLACE TRIGGER time_calendar_clear_range_requests
  BEFORE UPDATE OF read_enabled,state,access_role,time_zone ON public.time_calendar_calendars
  FOR EACH ROW WHEN (OLD.read_enabled IS DISTINCT FROM NEW.read_enabled OR OLD.state IS DISTINCT FROM NEW.state
    OR OLD.access_role IS DISTINCT FROM NEW.access_role OR OLD.time_zone IS DISTINCT FROM NEW.time_zone)
  EXECUTE FUNCTION public.time_calendar_clear_range_requests();
