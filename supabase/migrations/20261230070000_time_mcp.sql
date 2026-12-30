-- A Time grant records a specific team that the sponsor approved in Orbit.
-- Old OAuth grants are left untouched and cannot resolve as Time grants.
ALTER TABLE public.mcp_oauth_authorization_codes
  ADD COLUMN time_consent_team_id uuid REFERENCES public.time_teams(id) ON DELETE SET NULL,
  ADD COLUMN time_replayed_at timestamptz;
ALTER TABLE public.time_agent_grants
  ADD COLUMN consented_team_id uuid,
  ADD FOREIGN KEY (workspace_id,consented_team_id) REFERENCES public.time_teams(workspace_id,id);
CREATE INDEX IF NOT EXISTS mcp_oauth_grants_rotation ON public.mcp_oauth_grants(rotated_from);
