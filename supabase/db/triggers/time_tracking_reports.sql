CREATE OR REPLACE TRIGGER time_goal_capture_work AFTER UPDATE OF period_closed_at ON public.time_weekly_goals
  FOR EACH ROW WHEN (OLD.period_closed_at IS NULL AND NEW.period_closed_at IS NOT NULL)
  EXECUTE FUNCTION public.time_capture_goal_work();
