CREATE OR REPLACE TRIGGER time_team_workflow_defaults
  AFTER INSERT ON public.time_teams
  FOR EACH ROW EXECUTE FUNCTION public.time_team_workflow_defaults();

CREATE OR REPLACE TRIGGER time_workflow_revision
  BEFORE UPDATE ON public.time_workflow_states
  FOR EACH ROW EXECUTE FUNCTION public.time_revision();

-- Backfill only teams created before this trigger was installed.
SELECT public.time_seed_workflow_states(NULL);
