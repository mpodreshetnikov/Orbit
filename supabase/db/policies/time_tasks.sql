REVOKE ALL ON public.time_tasks, public.time_task_identifiers FROM PUBLIC, anon, authenticated, service_role;
-- Explicit columns keep any original prototype owner fields out of the API.
GRANT SELECT (id,workspace_id,team_id,number,title,state_id,project_id,direction_id,milestone_id,cycle_id,
  sort_order,revision,created_at,updated_at,created_by,updated_by,creator_member_id,origin_draft_id,
  started_at,completed_at,canceled_at,deleted_at)
  ON public.time_tasks TO authenticated;
GRANT SELECT ON public.time_task_identifiers TO authenticated;

DROP POLICY IF EXISTS time_tasks_read ON public.time_tasks;
CREATE POLICY time_tasks_read ON public.time_tasks FOR SELECT TO authenticated
  USING ((SELECT public.time_can_read_task(id)));

DROP POLICY IF EXISTS time_task_identifiers_read ON public.time_task_identifiers;
CREATE POLICY time_task_identifiers_read ON public.time_task_identifiers FOR SELECT TO authenticated
  USING ((SELECT public.time_can_read_task(task_id)) AND (SELECT public.time_is_team_member(team_id)));

DROP POLICY IF EXISTS time_activity_task_read ON public.time_activity;
CREATE POLICY time_activity_task_read ON public.time_activity FOR SELECT TO authenticated
  USING (entity_type = 'task' AND (SELECT public.time_is_team_member(team_id))
    AND (SELECT public.time_can_read_task(entity_id)) AND (
      NOT context ? 'related_task_id' OR (
        EXISTS (SELECT FROM public.time_tasks t WHERE t.id = entity_id AND t.deleted_at IS NULL)
        AND EXISTS (SELECT FROM public.time_tasks t WHERE t.deleted_at IS NULL AND t.id = CASE
          WHEN context->>'related_task_id' ~* '^[0-9a-f]{8}(-[0-9a-f]{4}){3}-[0-9a-f]{12}$'
          THEN (context->>'related_task_id')::uuid END))));
