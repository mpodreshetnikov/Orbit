CREATE OR REPLACE FUNCTION public.time_restore_task_batch_dates()
RETURNS trigger LANGUAGE plpgsql SET search_path = '' AS $$
DECLARE
  v_fields jsonb := public.time_task_batch_undo_fields(NEW.id);
BEGIN
  IF v_fields IS NOT NULL THEN
    NEW.started_at := (v_fields->>'started_at')::timestamptz;
    NEW.completed_at := (v_fields->>'completed_at')::timestamptz;
    NEW.canceled_at := (v_fields->>'canceled_at')::timestamptz;
  END IF;
  RETURN NEW;
END;
$$;

REVOKE ALL ON FUNCTION public.time_restore_task_batch_dates() FROM PUBLIC,anon,authenticated,service_role;

CREATE OR REPLACE TRIGGER time_task_restore_batch_dates BEFORE UPDATE ON public.time_tasks
  FOR EACH ROW WHEN (OLD.state_id IS DISTINCT FROM NEW.state_id OR OLD.team_id IS DISTINCT FROM NEW.team_id)
  EXECUTE FUNCTION public.time_restore_task_batch_dates();
