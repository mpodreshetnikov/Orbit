-- The raw review contains private task IDs and is available only to the
-- period read RPC. The public goal row keeps the usual project read rules.
GRANT SELECT (success_criterion,outcome_note,period_closed_at,continued_from_goal_id)
  ON public.time_weekly_goals TO authenticated;

REVOKE ALL ON public.time_goal_tasks,public.time_goal_directions FROM PUBLIC, anon, authenticated, service_role;
GRANT SELECT (goal_id,task_id,mode) ON public.time_goal_tasks TO authenticated;
GRANT SELECT (goal_id,direction_id,mode) ON public.time_goal_directions TO authenticated;

DROP POLICY IF EXISTS time_goal_tasks_read ON public.time_goal_tasks;
CREATE POLICY time_goal_tasks_read ON public.time_goal_tasks FOR SELECT TO authenticated
  USING (EXISTS (SELECT FROM public.time_weekly_goals g WHERE g.id = goal_id AND g.deleted_at IS NULL)
    AND (SELECT public.time_can_read_task(task_id)));

DROP POLICY IF EXISTS time_goal_directions_read ON public.time_goal_directions;
CREATE POLICY time_goal_directions_read ON public.time_goal_directions FOR SELECT TO authenticated
  USING (EXISTS (SELECT FROM public.time_weekly_goals g WHERE g.id = goal_id AND g.deleted_at IS NULL)
    AND EXISTS (SELECT FROM public.time_directions d WHERE d.id = direction_id));

DROP POLICY IF EXISTS time_activity_goal_read ON public.time_activity;
CREATE POLICY time_activity_goal_read ON public.time_activity FOR SELECT TO authenticated
  USING (entity_type = 'goal' AND EXISTS (SELECT FROM public.time_weekly_goals g WHERE g.id = entity_id));
