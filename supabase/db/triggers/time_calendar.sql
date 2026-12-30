CREATE OR REPLACE TRIGGER time_calendar_plan_change AFTER INSERT OR UPDATE ON public.time_plans
  FOR EACH ROW EXECUTE FUNCTION public.time_calendar_plan_change();

CREATE OR REPLACE TRIGGER time_calendar_plan_purge BEFORE DELETE ON public.time_plans
  FOR EACH ROW EXECUTE FUNCTION public.time_calendar_plan_change();

CREATE OR REPLACE TRIGGER time_calendar_suspend_member AFTER UPDATE OF status ON public.time_members
  FOR EACH ROW WHEN (OLD.status = 'active' AND NEW.status = 'deactivated' AND NEW.kind = 'human')
  EXECUTE FUNCTION public.time_calendar_suspend_member();
