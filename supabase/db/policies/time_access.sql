-- Access data changes only inside role-checked RPCs. No INSERT, UPDATE,
-- DELETE or TRUNCATE grants. OAuth grant bindings are service-only.
GRANT SELECT ON public.time_workspaces, public.time_members, public.time_teams,
  public.time_team_key_history, public.time_team_members, public.time_member_settings,
  public.time_audit_events TO authenticated;

DROP POLICY IF EXISTS time_workspaces_select ON public.time_workspaces;
CREATE POLICY time_workspaces_select ON public.time_workspaces FOR SELECT TO authenticated
  USING ((SELECT public.time_has_role(id, 'member')));

-- Use time_list_members() for the redacted directory. A guest or agent
-- must never retrieve even their own raw identity data.
DROP POLICY IF EXISTS time_members_select ON public.time_members;
CREATE POLICY time_members_select ON public.time_members FOR SELECT TO authenticated
  USING (
    (SELECT public.time_has_role(workspace_id, 'admin'))
    OR (role = 'member' AND id = (SELECT public.time_current_member(workspace_id)))
  );

DROP POLICY IF EXISTS time_teams_select ON public.time_teams;
CREATE POLICY time_teams_select ON public.time_teams FOR SELECT TO authenticated
  USING (
    (SELECT public.time_has_role(workspace_id, CASE WHEN is_private THEN 'admin' ELSE 'member' END))
    OR (SELECT public.time_is_team_member(id))
  );

-- Follow the team directory's RLS, including its private team and guest
-- restrictions. Team content itself always requires time_is_team_member().
DROP POLICY IF EXISTS time_team_key_history_select ON public.time_team_key_history;
CREATE POLICY time_team_key_history_select ON public.time_team_key_history FOR SELECT TO authenticated
  USING (EXISTS (SELECT 1 FROM public.time_teams t WHERE t.id = team_id));

DROP POLICY IF EXISTS time_team_members_select ON public.time_team_members;
CREATE POLICY time_team_members_select ON public.time_team_members FOR SELECT TO authenticated
  USING (EXISTS (SELECT 1 FROM public.time_teams t WHERE t.id = team_id));

DROP POLICY IF EXISTS time_member_settings_select ON public.time_member_settings;
CREATE POLICY time_member_settings_select ON public.time_member_settings FOR SELECT TO authenticated
  USING (
    (SELECT public.time_is_human_actor())
    AND member_id = (SELECT public.time_current_member(workspace_id))
  );

-- Raw audit payloads may contain emails. Do not expose them to ordinary members.
DROP POLICY IF EXISTS time_audit_events_select ON public.time_audit_events;
CREATE POLICY time_audit_events_select ON public.time_audit_events FOR SELECT TO authenticated
  USING ((SELECT public.time_has_role(workspace_id, 'admin')));
