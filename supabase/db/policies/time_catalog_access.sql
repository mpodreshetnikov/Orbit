-- Catalog writes use user-scoped RPCs. Column grants also keep any original
-- prototype owner columns out of the public API on an upgraded database.
REVOKE ALL ON public.time_projects, public.time_directions, public.time_weekly_goals
  FROM PUBLIC, anon, authenticated, service_role;

GRANT SELECT (id, workspace_id, lead_team_id, name, color_index, icon, sort_order,
  closed_at, deleted_at, revision, created_at, updated_at, created_by, updated_by)
  ON public.time_projects TO authenticated;
GRANT SELECT (id, workspace_id, project_id, parent_id, name, color_index, sort_order,
  closed_at, deleted_at, revision, created_at, updated_at, created_by, updated_by)
  ON public.time_directions TO authenticated;
GRANT SELECT (id, workspace_id, project_id, title, week_start, completed_at, sort_order,
  deleted_at, revision, created_at, updated_at, created_by, updated_by)
  ON public.time_weekly_goals TO authenticated;

DROP POLICY IF EXISTS time_projects_read ON public.time_projects;
CREATE POLICY time_projects_read ON public.time_projects FOR SELECT TO authenticated
  USING ((SELECT public.time_can_read_project(id)) AND (
    deleted_at IS NULL OR (SELECT NOT public.time_is_human_actor())
    OR (SELECT public.time_has_role(workspace_id,'member'))
    OR (SELECT public.time_can_read_deleted_catalog('project',id))));

DROP POLICY IF EXISTS time_directions_read ON public.time_directions;
CREATE POLICY time_directions_read ON public.time_directions FOR SELECT TO authenticated
  USING ((SELECT public.time_can_read_project(project_id)) AND (
    deleted_at IS NULL OR (SELECT NOT public.time_is_human_actor())
    OR (SELECT public.time_has_role(workspace_id,'member'))
    OR (SELECT public.time_can_read_deleted_catalog('direction',id))));

DROP POLICY IF EXISTS time_weekly_goals_read ON public.time_weekly_goals;
CREATE POLICY time_weekly_goals_read ON public.time_weekly_goals FOR SELECT TO authenticated
  USING ((SELECT public.time_can_read_project(project_id)) AND (
    deleted_at IS NULL OR (SELECT NOT public.time_is_human_actor())
    OR (SELECT public.time_has_role(workspace_id,'member'))
    OR (SELECT public.time_can_read_deleted_catalog('goal',id))));
