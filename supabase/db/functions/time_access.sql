-- Resolve the actor inside the database. Definer functions have no writable
-- schema on their search path and read membership without recursing into RLS.
CREATE OR REPLACE FUNCTION public.time_family_gate()
RETURNS boolean LANGUAGE sql STABLE SECURITY DEFINER SET search_path = ''
AS $$
  SELECT auth.uid() IS NOT NULL AND public.is_allowed_user();
$$;

CREATE OR REPLACE FUNCTION public.time_is_human_actor()
RETURNS boolean LANGUAGE sql STABLE SECURITY DEFINER SET search_path = ''
AS $$
  -- A malformed or null agent claim is never a fallback to the sponsor.
  SELECT auth.uid() IS NOT NULL AND NOT coalesce(auth.jwt() ?| ARRAY['time_actor','time_grant','time_scopes'], false);
$$;

CREATE OR REPLACE FUNCTION public.time_agent_consent_is_live(p_workspace_id uuid,p_team_id uuid,p_agent_id uuid,p_sponsor_id uuid)
RETURNS boolean LANGUAGE sql STABLE SET search_path = '' AS $$
  -- Existing legacy links have no team; every new Time OAuth link does.
  SELECT p_team_id IS NULL OR EXISTS (SELECT FROM public.time_teams t
    JOIN public.time_team_members a ON a.team_id = t.id AND a.member_id = p_agent_id
    JOIN public.time_team_members s ON s.team_id = t.id AND s.member_id = p_sponsor_id
    WHERE t.id = p_team_id AND t.workspace_id = p_workspace_id AND t.archived_at IS NULL);
$$;

CREATE OR REPLACE FUNCTION public.time_current_member(p_workspace_id uuid)
RETURNS uuid LANGUAGE plpgsql STABLE SECURITY DEFINER SET search_path = ''
AS $$
DECLARE
  v_human public.time_members%ROWTYPE;
  v_claims jsonb := auth.jwt();
BEGIN
  IF NOT public.time_family_gate() THEN
    RETURN NULL;
  END IF;

  SELECT m.* INTO v_human
    FROM public.time_members m
    JOIN public.time_workspaces w ON w.id = m.workspace_id
   WHERE m.workspace_id = p_workspace_id AND m.auth_user_id = (SELECT auth.uid())
     AND w.deleted_at IS NULL AND m.kind = 'human' AND m.status = 'active'
     AND (m.role <> 'guest' OR (w.guest_access_enabled AND EXISTS (
       SELECT 1 FROM public.time_team_members tm WHERE tm.member_id = m.id
     )));
  IF NOT FOUND THEN
    RETURN NULL;
  END IF;
  IF public.time_is_human_actor() THEN
    RETURN v_human.id;
  END IF;

  -- Resolve the signed subject against the current sponsor, client, scopes
  -- and both grants on every call, even before a short-lived JWT expires.
  RETURN (
    SELECT a.id
      FROM public.time_members a
      JOIN public.time_agent_grants g ON g.agent_member_id = a.id AND g.sponsor_member_id = v_human.id
      JOIN public.mcp_oauth_grants o ON o.id = g.grant_id AND o.auth_user_id = v_human.auth_user_id
      JOIN public.mcp_oauth_clients c ON c.client_id = o.client_id AND c.client_id = a.agent_client_id
     WHERE a.workspace_id = p_workspace_id AND a.kind = 'agent' AND a.status = 'active'
       AND g.workspace_id = p_workspace_id AND v_human.role IN ('owner','admin','member')
       AND a.sponsor_member_id = v_human.id AND a.id::text = v_claims ->> 'time_actor'
       AND g.grant_id::text = v_claims ->> 'time_grant'
       AND g.revoked_at IS NULL AND o.revoked_at IS NULL AND c.disabled_at IS NULL
       AND o.access_token_expires_at > statement_timestamp()
       AND 'time:read' = ANY(string_to_array(o.scope, ' '))
       AND 'time:read' = ANY(g.scopes) AND jsonb_typeof(v_claims -> 'time_scopes') = 'array'
       AND (v_claims -> 'time_scopes') ? 'time:read'
       AND public.time_agent_consent_is_live(p_workspace_id,g.consented_team_id,a.id,v_human.id)
  );
END;
$$;

CREATE OR REPLACE FUNCTION public.time_is_member(p_workspace_id uuid)
RETURNS boolean LANGUAGE sql STABLE SECURITY DEFINER SET search_path = ''
AS $$
  SELECT public.time_current_member(p_workspace_id) IS NOT NULL;
$$;

CREATE OR REPLACE FUNCTION public.time_has_role(p_workspace_id uuid, p_min_role text)
RETURNS boolean LANGUAGE sql STABLE SECURITY DEFINER SET search_path = ''
AS $$
  -- Agent is deliberately outside this ordered human hierarchy.
  SELECT EXISTS (
    SELECT 1 FROM public.time_members m
    WHERE m.id = (SELECT public.time_current_member(p_workspace_id))
      AND array_position(ARRAY['guest','member','admin','owner'], m.role)
       >= array_position(ARRAY['guest','member','admin','owner'], p_min_role)
  );
$$;

CREATE OR REPLACE FUNCTION public.time_is_team_member(p_team_id uuid)
RETURNS boolean LANGUAGE sql STABLE SECURITY DEFINER SET search_path = ''
AS $$
  SELECT EXISTS (
    SELECT 1 FROM public.time_teams t
    JOIN public.time_members m ON m.id = public.time_current_member(t.workspace_id)
    JOIN public.time_team_members tm ON tm.team_id = t.id AND tm.member_id = m.id
    WHERE t.id = p_team_id AND (m.kind = 'human' OR (EXISTS (
      SELECT 1 FROM public.time_team_members s
       WHERE s.team_id = t.id AND s.member_id = m.sponsor_member_id
    ) AND EXISTS (
      SELECT FROM public.time_agent_grants g WHERE g.grant_id::text = auth.jwt()->>'time_grant'
        AND (g.consented_team_id IS NULL OR g.consented_team_id = t.id)
    )))
  );
$$;

CREATE OR REPLACE FUNCTION public.time_has_team_role(p_team_id uuid, p_role text)
RETURNS boolean LANGUAGE sql STABLE SECURITY DEFINER SET search_path = ''
AS $$
  SELECT CASE p_role
    WHEN 'member' THEN public.time_is_team_member(p_team_id)
    WHEN 'team_admin' THEN EXISTS (
      SELECT 1 FROM public.time_team_members tm
      JOIN public.time_members m ON m.id = tm.member_id
      WHERE tm.team_id = p_team_id AND tm.team_role = 'team_admin'
        AND m.id = public.time_current_member(tm.workspace_id)
        AND m.role IN ('owner', 'admin', 'member')
    )
    ELSE false
  END;
$$;

CREATE OR REPLACE FUNCTION public.time_can_manage_team(p_team_id uuid)
RETURNS boolean LANGUAGE sql STABLE SECURITY DEFINER SET search_path = ''
AS $$
  -- Management rights do not grant access to the team's content.
  SELECT EXISTS (
    SELECT 1 FROM public.time_teams t WHERE t.id = p_team_id
      AND (public.time_has_role(t.workspace_id, 'admin')
           OR public.time_has_team_role(t.id, 'team_admin'))
  );
$$;

CREATE OR REPLACE FUNCTION public.time_list_members(p_workspace_id uuid)
RETURNS TABLE (
  id uuid, display_name text, handle text, avatar_url text,
  kind text, role text, status text, email text
)
LANGUAGE sql STABLE SECURITY DEFINER SET search_path = ''
AS $$
  -- The base table contains identity links and email. Share only this directory
  -- with other members, and restrict guests and agents to their own teammates.
  WITH actor AS MATERIALIZED (
    SELECT a.id, a.role FROM public.time_members a
    WHERE a.id = (SELECT public.time_current_member(p_workspace_id))
  )
  SELECT m.id, m.display_name, m.handle, m.avatar_url, m.kind, m.role, m.status,
         CASE WHEN a.role IN ('owner', 'admin') OR (a.role = 'member' AND a.id = m.id)
              THEN m.email END
  FROM public.time_members m CROSS JOIN actor a
  WHERE m.workspace_id = p_workspace_id
    AND (a.role IN ('owner', 'admin', 'member') OR EXISTS (
      SELECT 1 FROM public.time_team_members tm
      WHERE tm.member_id = m.id AND public.time_is_team_member(tm.team_id)
    ));
$$;

REVOKE ALL ON FUNCTION public.time_family_gate(), public.time_is_human_actor(),
  public.time_agent_consent_is_live(uuid,uuid,uuid,uuid),
  public.time_current_member(uuid), public.time_is_member(uuid), public.time_has_role(uuid,text),
  public.time_is_team_member(uuid), public.time_has_team_role(uuid,text),
  public.time_can_manage_team(uuid), public.time_list_members(uuid)
  FROM PUBLIC, anon, authenticated, service_role;
GRANT EXECUTE ON FUNCTION public.time_family_gate(), public.time_is_human_actor(),
  public.time_current_member(uuid), public.time_is_member(uuid), public.time_has_role(uuid,text),
  public.time_is_team_member(uuid), public.time_has_team_role(uuid,text),
  public.time_can_manage_team(uuid), public.time_list_members(uuid)
  TO authenticated;
