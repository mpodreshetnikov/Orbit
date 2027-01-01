CREATE OR REPLACE FUNCTION public.time_sync_plan_reminders()
RETURNS trigger LANGUAGE plpgsql SET search_path = '' AS $$
DECLARE
  v_now timestamptz := clock_timestamp();
BEGIN
  IF TG_OP = 'UPDATE' THEN
    IF (NEW.member_id,NEW.team_id,NEW.task_id,NEW.title,NEW.time_mode,NEW.starts_at,NEW.completed_at,NEW.canceled_at,NEW.deleted_at)
      IS NOT DISTINCT FROM
      (OLD.member_id,OLD.team_id,OLD.task_id,OLD.title,OLD.time_mode,OLD.starts_at,OLD.completed_at,OLD.canceled_at,OLD.deleted_at)
      AND to_jsonb(NEW)->'hidden_by_series' IS NOT DISTINCT FROM to_jsonb(OLD)->'hidden_by_series' THEN
      RETURN NEW;
    END IF;
    NEW.reminder_schedule_changed_at := v_now;
  END IF;
  UPDATE public.time_notifications SET resolved_at = v_now,updated_at = v_now
  WHERE entity_type = 'plan' AND entity_id = OLD.id AND resolved_at IS NULL AND deleted_at IS NULL;
  IF TG_OP = 'DELETE' THEN RETURN OLD; END IF;
  RETURN NEW;
END;
$$;

REVOKE ALL ON FUNCTION public.time_sync_plan_reminders() FROM PUBLIC,anon,authenticated,service_role;

CREATE OR REPLACE TRIGGER time_plan_sync_reminders
  BEFORE UPDATE OR DELETE ON public.time_plans
  FOR EACH ROW EXECUTE FUNCTION public.time_sync_plan_reminders();
