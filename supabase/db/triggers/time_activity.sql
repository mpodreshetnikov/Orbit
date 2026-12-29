CREATE OR REPLACE TRIGGER time_validate_event_names
  BEFORE INSERT OR UPDATE OF code, aliases ON public.time_event_types
  FOR EACH ROW EXECUTE FUNCTION public.time_validate_event_names();

CREATE OR REPLACE TRIGGER time_prepare_activity
  BEFORE INSERT ON public.time_activity
  FOR EACH ROW EXECUTE FUNCTION public.time_prepare_activity();
CREATE OR REPLACE TRIGGER time_guard_activity
  BEFORE UPDATE ON public.time_activity
  FOR EACH ROW EXECUTE FUNCTION public.time_guard_activity();
CREATE OR REPLACE TRIGGER time_protect_activity
  BEFORE DELETE OR TRUNCATE ON public.time_activity
  FOR EACH STATEMENT EXECUTE FUNCTION public.time_guard_activity();

CREATE OR REPLACE TRIGGER time_purge_entity_history
  AFTER INSERT ON public.time_activity
  FOR EACH ROW WHEN (NEW.event_type = NEW.entity_type || '.purged')
  EXECUTE FUNCTION public.time_purge_entity_history();
CREATE OR REPLACE TRIGGER time_queue_activity
  AFTER INSERT ON public.time_activity
  FOR EACH ROW EXECUTE FUNCTION public.time_queue_activity();
