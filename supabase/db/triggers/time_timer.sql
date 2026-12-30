CREATE OR REPLACE TRIGGER time_task_timer_transition AFTER UPDATE ON public.time_tasks
  FOR EACH ROW WHEN (OLD.completed_at IS DISTINCT FROM NEW.completed_at OR OLD.canceled_at IS DISTINCT FROM NEW.canceled_at
    OR OLD.deleted_at IS DISTINCT FROM NEW.deleted_at OR OLD.archived_at IS DISTINCT FROM NEW.archived_at
    OR OLD.team_id IS DISTINCT FROM NEW.team_id)
  EXECUTE FUNCTION public.time_release_task_timers();
CREATE OR REPLACE TRIGGER time_task_timer_before_purge BEFORE DELETE ON public.time_tasks
  FOR EACH ROW EXECUTE FUNCTION public.time_release_task_timers();
