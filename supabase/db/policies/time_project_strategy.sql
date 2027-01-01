\ir time_catalog_access.sql

-- Apply the base policies and these column restrictions in the same deploy
-- transaction. Project access through one team must not disclose a private
-- leading team or a lead the caller cannot see through their own teams.
REVOKE SELECT (lead_team_id, lead_member_id) ON public.time_projects FROM authenticated;
GRANT SELECT (number, kind, status, summary, description, priority, start_date, start_precision,
  target_date, target_precision, progress_basis, update_schedule, update_schedule_rule, started_at, completed_at, canceled_at)
  ON public.time_projects TO authenticated;

REVOKE ALL ON public.time_project_teams, public.time_strategy_settings, public.time_strategy_counters
  FROM PUBLIC, anon, authenticated, service_role;
GRANT SELECT (workspace_id, project_id, team_id, added_via, created_at)
  ON public.time_project_teams TO authenticated;
GRANT SELECT ON public.time_strategy_settings TO authenticated;

DROP POLICY IF EXISTS time_project_teams_read ON public.time_project_teams;
CREATE POLICY time_project_teams_read ON public.time_project_teams FOR SELECT TO authenticated
  USING ((SELECT public.time_can_read_project(project_id)) AND (SELECT public.time_project_team_is_visible(team_id)));

DROP POLICY IF EXISTS time_strategy_settings_read ON public.time_strategy_settings;
CREATE POLICY time_strategy_settings_read ON public.time_strategy_settings FOR SELECT TO authenticated
  USING ((SELECT public.time_has_role(workspace_id, 'admin')));

DROP POLICY IF EXISTS time_directions_read ON public.time_directions;
CREATE POLICY time_directions_read ON public.time_directions FOR SELECT TO authenticated
  USING ((SELECT public.time_can_read_project(project_id)) AND (
    deleted_at IS NULL OR NOT (SELECT public.time_is_human_actor()) OR (SELECT public.time_has_role(workspace_id, 'member'))
  ));

DROP POLICY IF EXISTS time_weekly_goals_read ON public.time_weekly_goals;
CREATE POLICY time_weekly_goals_read ON public.time_weekly_goals FOR SELECT TO authenticated
  USING ((SELECT public.time_can_read_project(project_id)) AND (
    deleted_at IS NULL OR NOT (SELECT public.time_is_human_actor()) OR (SELECT public.time_has_role(workspace_id, 'member'))
  ));
