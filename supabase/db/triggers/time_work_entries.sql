-- Run after the timer and plan lifecycle triggers have closed their records.
CREATE OR REPLACE TRIGGER time_task_tracking_actual AFTER UPDATE OF state_id ON public.time_tasks
  FOR EACH ROW WHEN (OLD.completed_at IS NULL AND NEW.completed_at IS NOT NULL AND NEW.deleted_at IS NULL)
  EXECUTE FUNCTION public.time_record_plan_actuals();
