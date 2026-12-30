GRANT SELECT ON public.time_event_types, public.time_activity TO authenticated;

DROP POLICY IF EXISTS time_event_types_select ON public.time_event_types;
CREATE POLICY time_event_types_select ON public.time_event_types
  FOR SELECT TO authenticated USING (
    -- Defer to the workspace and team policies. Restricted actors can see
    -- their team even though they cannot read workspace settings.
    EXISTS (SELECT FROM public.time_workspaces) OR EXISTS (SELECT FROM public.time_teams)
  );

-- Only the content-free migration marker has an audience before catalog
-- entities exist. Producers must add the live entity visibility check with
-- their read policies. Historical team membership alone would leak moved
-- tasks, private plans or reports. No client policy exposes the outbox.
DROP POLICY IF EXISTS time_activity_migration_select ON public.time_activity;
CREATE POLICY time_activity_migration_select ON public.time_activity
  FOR SELECT TO authenticated
  USING (event_type = 'system.migrated' AND (SELECT public.time_is_team_member(team_id)));
