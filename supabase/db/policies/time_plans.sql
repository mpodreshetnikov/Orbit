REVOKE ALL ON public.time_plans,public.time_planner_preferences,public.time_plan_create_requests
  FROM PUBLIC,anon,authenticated,service_role;
GRANT SELECT ON public.time_plans,public.time_planner_preferences TO authenticated;

DROP POLICY IF EXISTS time_plans_read ON public.time_plans;
CREATE POLICY time_plans_read ON public.time_plans FOR SELECT TO authenticated
  USING ((SELECT public.time_is_team_member(team_id))
    AND (source = 'native' OR ((SELECT public.time_is_human_actor())
      AND member_id = (SELECT public.time_current_member(workspace_id))))
    AND (deleted_at IS NULL OR ((SELECT public.time_is_human_actor()) AND
      (member_id = (SELECT public.time_current_member(workspace_id)) OR
        (SELECT public.time_has_team_role(team_id,'team_admin')))))
    AND (task_id IS NULL OR EXISTS (SELECT FROM public.time_tasks t
      WHERE t.id = time_plans.task_id AND t.deleted_at IS NULL AND t.archived_at IS NULL)));

DROP POLICY IF EXISTS time_planner_preferences_read ON public.time_planner_preferences;
CREATE POLICY time_planner_preferences_read ON public.time_planner_preferences FOR SELECT TO authenticated
  USING ((SELECT public.time_is_human_actor()) AND member_id = (SELECT public.time_current_member(workspace_id)));

DROP POLICY IF EXISTS time_activity_plan_read ON public.time_activity;
CREATE POLICY time_activity_plan_read ON public.time_activity FOR SELECT TO authenticated
  USING (entity_type = 'plan' AND (SELECT public.time_is_team_member(team_id))
    AND EXISTS (SELECT FROM public.time_plans p WHERE p.id = time_activity.entity_id));
