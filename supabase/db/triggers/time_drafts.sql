CREATE OR REPLACE TRIGGER time_draft_record_guard BEFORE UPDATE OR DELETE ON public.time_drafts
  FOR EACH ROW EXECUTE FUNCTION public.time_guard_draft_record();
CREATE OR REPLACE TRIGGER time_draft_operation_guard BEFORE UPDATE OR DELETE ON public.time_draft_ops
  FOR EACH ROW EXECUTE FUNCTION public.time_guard_draft_record();
CREATE OR REPLACE TRIGGER time_task_draft_origin BEFORE INSERT ON public.time_tasks
  FOR EACH ROW EXECUTE FUNCTION public.time_mark_draft_origin();
CREATE OR REPLACE TRIGGER time_work_session_draft_origin BEFORE INSERT ON public.time_work_sessions
  FOR EACH ROW EXECUTE FUNCTION public.time_mark_draft_origin();
