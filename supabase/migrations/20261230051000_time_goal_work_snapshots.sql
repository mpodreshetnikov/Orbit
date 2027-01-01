-- Keep union-ready, scope-filterable goal totals after a period is closed.
CREATE TABLE public.time_goal_work_snapshots (
  goal_id uuid NOT NULL REFERENCES public.time_weekly_goals(id) ON DELETE CASCADE,
  member_id uuid NOT NULL,
  team_id uuid,
  task_id uuid NOT NULL,
  work tstzmultirange NOT NULL,
  UNIQUE NULLS NOT DISTINCT (goal_id,member_id,team_id,task_id)
);
ALTER TABLE public.time_goal_work_snapshots ENABLE ROW LEVEL SECURITY;
REVOKE ALL ON public.time_goal_work_snapshots FROM PUBLIC,anon,authenticated,service_role;
