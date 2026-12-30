CREATE OR REPLACE TRIGGER time_recurrence_prepare BEFORE INSERT OR UPDATE ON public.time_recurrence_series
  FOR EACH ROW EXECUTE FUNCTION public.time_prepare_recurrence();
CREATE OR REPLACE TRIGGER time_recurrence_publish AFTER INSERT OR UPDATE ON public.time_recurrence_series
  FOR EACH ROW EXECUTE FUNCTION public.time_publish_recurrence();
CREATE OR REPLACE TRIGGER time_plan_occurrence_change BEFORE UPDATE OR DELETE ON public.time_plans
  FOR EACH ROW EXECUTE FUNCTION public.time_capture_recurrence_exception();
