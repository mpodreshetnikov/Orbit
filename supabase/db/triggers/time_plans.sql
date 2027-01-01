CREATE OR REPLACE TRIGGER time_plan_prepare BEFORE INSERT OR UPDATE ON public.time_plans
  FOR EACH ROW EXECUTE FUNCTION public.time_prepare_plan();
CREATE OR REPLACE TRIGGER time_plan_publish_change AFTER INSERT OR UPDATE OR DELETE ON public.time_plans
  FOR EACH ROW EXECUTE FUNCTION public.time_publish_plan_change();
-- This follows time_task_publish_change so its state-change event is available.
CREATE OR REPLACE TRIGGER time_task_sync_plans AFTER UPDATE ON public.time_tasks
  FOR EACH ROW WHEN (OLD.title IS DISTINCT FROM NEW.title OR OLD.team_id IS DISTINCT FROM NEW.team_id OR OLD.completed_at IS DISTINCT FROM NEW.completed_at
    OR OLD.canceled_at IS DISTINCT FROM NEW.canceled_at)
  EXECUTE FUNCTION public.time_sync_task_plans();
