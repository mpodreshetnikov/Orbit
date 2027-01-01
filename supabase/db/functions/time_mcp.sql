CREATE OR REPLACE FUNCTION public.time_mcp_consent_teams()
RETURNS TABLE(team_id uuid,team_name text,workspace_name text)
LANGUAGE sql STABLE SECURITY DEFINER SET search_path = '' AS $$
  SELECT t.id,t.name,w.name
  FROM public.time_teams t JOIN public.time_workspaces w ON w.id = t.workspace_id
  JOIN public.time_team_members tm ON tm.team_id = t.id
  WHERE tm.member_id = public.time_current_member(w.id) AND w.deleted_at IS NULL AND t.archived_at IS NULL
    AND public.time_is_human_actor() AND public.time_has_role(w.id,'member')
  ORDER BY w.name,t.name,t.id;
$$;

-- Grant resolution is used only by the MCP server after bearer validation.
-- Restrict this API to the OAuth adapter; ordinary data calls use the JWT and RLS.
CREATE OR REPLACE FUNCTION public.time_mcp_resolve_grant(p_grant_id uuid,p_auth_user_id uuid,p_client_id text)
RETURNS TABLE(workspace_id uuid,agent_member_id uuid,sponsor_member_id uuid,team_id uuid,scopes text[])
LANGUAGE sql STABLE SECURITY DEFINER SET search_path = '' AS $$
  SELECT g.workspace_id,g.agent_member_id,g.sponsor_member_id,g.consented_team_id,
    ARRAY(SELECT s FROM unnest(g.scopes) s WHERE s = ANY(regexp_split_to_array(o.scope,'[[:space:]]+')))
  FROM public.time_agent_grants g
  JOIN public.mcp_oauth_grants o ON o.id = g.grant_id
  JOIN public.mcp_oauth_clients c ON c.client_id = o.client_id
  JOIN public.time_members a ON a.id = g.agent_member_id AND a.agent_client_id = c.client_id
  JOIN public.time_members m ON m.id = g.sponsor_member_id AND m.auth_user_id = o.auth_user_id
  JOIN public.time_teams t ON t.id = g.consented_team_id AND t.archived_at IS NULL
  JOIN public.time_team_members sponsor ON sponsor.team_id = t.id AND sponsor.member_id = m.id
  JOIN public.time_team_members agent ON agent.team_id = t.id AND agent.member_id = a.id
  WHERE g.grant_id = p_grant_id AND o.auth_user_id = p_auth_user_id AND o.client_id = p_client_id
    AND a.kind = 'agent' AND a.status = 'active' AND a.sponsor_member_id = m.id AND m.role <> 'guest'
    AND g.revoked_at IS NULL AND o.revoked_at IS NULL AND c.disabled_at IS NULL
    AND o.access_token_expires_at > statement_timestamp() AND 'time:read' = ANY(g.scopes)
    AND 'time:read' = ANY(regexp_split_to_array(o.scope,'[[:space:]]+'))
    AND regexp_split_to_array(o.scope,'[[:space:]]+') <@ ARRAY['time:read','time:draft']
    AND public.time_notification_recipient_active(g.workspace_id,m.id);
$$;

CREATE OR REPLACE FUNCTION public.time_mcp_issue_grant(
  p_access_hash text,p_refresh_hash text,p_code_id uuid DEFAULT NULL,p_rotated_from uuid DEFAULT NULL
) RETURNS TABLE(grant_id uuid,scope text)
LANGUAGE plpgsql SECURITY DEFINER SET search_path = '' AS $$
DECLARE
  v_code public.mcp_oauth_authorization_codes;
  v_previous public.mcp_oauth_grants;
  v_grant public.mcp_oauth_grants;
  v_existing public.time_agent_grants;
  v_sponsor public.time_members;
  v_client public.mcp_oauth_clients;
  v_agent_id uuid;
  v_workspace_id uuid;
  v_team_id uuid;
  v_scopes text[];
BEGIN
  IF (p_code_id IS NULL) = (p_rotated_from IS NULL)
    OR p_access_hash IS NULL OR p_access_hash !~ '^[a-f0-9]{64}$'
    OR p_refresh_hash IS NULL OR p_refresh_hash !~ '^[a-f0-9]{64}$' THEN
    RAISE invalid_parameter_value USING MESSAGE = 'Invalid Time OAuth grant';
  END IF;

  IF p_code_id IS NOT NULL THEN
    SELECT * INTO v_code FROM public.mcp_oauth_authorization_codes WHERE id = p_code_id FOR UPDATE;
    IF NOT FOUND OR v_code.consumed_at IS NULL OR v_code.expires_at <= statement_timestamp()
      OR v_code.time_replayed_at IS NOT NULL OR v_code.issued_grant_id IS NOT NULL THEN
      RAISE insufficient_privilege USING MESSAGE = 'Time consent is unavailable';
    END IF;
    v_team_id := v_code.time_consent_team_id;
    SELECT workspace_id INTO v_workspace_id FROM public.time_teams WHERE id = v_team_id;
    v_grant.client_id := v_code.client_id;
    v_grant.auth_user_id := v_code.auth_user_id;
    v_grant.user_email := v_code.user_email;
    v_grant.scope := v_code.scope;
  ELSE
    SELECT workspace_id INTO v_workspace_id FROM public.time_agent_grants WHERE time_agent_grants.grant_id = p_rotated_from;
  END IF;

  -- Match the lock order of membership, draft application and revocation.
  PERFORM FROM public.time_workspaces WHERE id = v_workspace_id AND deleted_at IS NULL FOR NO KEY UPDATE;
  IF NOT FOUND THEN RAISE insufficient_privilege USING MESSAGE = 'Time consent is unavailable'; END IF;

  IF p_rotated_from IS NOT NULL THEN
    SELECT * INTO v_previous FROM public.mcp_oauth_grants WHERE id = p_rotated_from FOR UPDATE;
    IF v_previous.revoked_at IS NOT NULL THEN
      RAISE SQLSTATE 'PT409' USING MESSAGE = 'Time refresh already used';
    END IF;
    SELECT * INTO v_existing FROM public.time_agent_grants g WHERE g.grant_id = p_rotated_from FOR UPDATE;
    IF NOT FOUND OR v_existing.revoked_at IS NOT NULL OR v_previous.refresh_token_expires_at IS NULL
      OR v_previous.refresh_token_expires_at <= statement_timestamp() THEN
      RAISE insufficient_privilege USING MESSAGE = 'Time consent is unavailable';
    END IF;
    v_team_id := v_existing.consented_team_id;
    v_agent_id := v_existing.agent_member_id;
    v_grant.client_id := v_previous.client_id;
    v_grant.auth_user_id := v_previous.auth_user_id;
    v_grant.user_email := v_previous.user_email;
    v_grant.scope := v_previous.scope;
  END IF;

  SELECT * INTO v_client FROM public.mcp_oauth_clients WHERE client_id = v_grant.client_id AND disabled_at IS NULL;
  v_scopes := ARRAY(SELECT s FROM unnest(ARRAY['time:read','time:draft']) s
    WHERE s = ANY(regexp_split_to_array(v_grant.scope,'[[:space:]]+')));
  IF v_client.client_id IS NULL OR NOT ('time:read' = ANY(v_scopes)) OR NOT (
    v_scopes <@ regexp_split_to_array(v_client.scope,'[[:space:]]+')
    AND regexp_split_to_array(v_grant.scope,'[[:space:]]+') <@ v_scopes
  ) THEN RAISE insufficient_privilege USING MESSAGE = 'Time consent is unavailable'; END IF;

  SELECT m.* INTO v_sponsor FROM public.time_members m
  JOIN public.time_team_members tm ON tm.member_id = m.id
  JOIN public.time_teams t ON t.id = tm.team_id
  WHERE t.id = v_team_id AND t.archived_at IS NULL AND m.workspace_id = v_workspace_id
    AND m.auth_user_id = v_grant.auth_user_id AND m.role IN ('owner','admin','member')
    AND public.time_notification_recipient_active(v_workspace_id,m.id);
  IF NOT FOUND THEN RAISE insufficient_privilege USING MESSAGE = 'Time consent is unavailable'; END IF;

  IF p_code_id IS NOT NULL THEN
    INSERT INTO public.time_members(workspace_id,kind,role,origin,display_name,handle,agent_client_id,sponsor_member_id,
      created_by,updated_by)
    VALUES (v_workspace_id,'agent','agent','agent',coalesce(nullif(btrim(v_client.client_name),''),'MCP agent'),
      'agent-' || left(replace(gen_random_uuid()::text,'-',''),25),v_client.client_id,v_sponsor.id,v_sponsor.id,v_sponsor.id)
    ON CONFLICT (workspace_id,agent_client_id,sponsor_member_id) DO NOTHING;
    SELECT a.id INTO v_agent_id FROM public.time_members a WHERE a.workspace_id = v_workspace_id
      AND a.agent_client_id = v_client.client_id AND a.sponsor_member_id = v_sponsor.id AND a.status = 'active';
    IF NOT FOUND THEN RAISE insufficient_privilege USING MESSAGE = 'Time consent is unavailable'; END IF;
    INSERT INTO public.time_team_members(workspace_id,team_id,member_id,created_by,updated_by)
    VALUES (v_workspace_id,v_team_id,v_agent_id,v_sponsor.id,v_sponsor.id)
    ON CONFLICT (team_id,member_id) DO NOTHING;
  ELSIF v_existing.sponsor_member_id <> v_sponsor.id OR v_existing.scopes IS DISTINCT FROM v_scopes
    OR NOT EXISTS (SELECT FROM public.time_members a JOIN public.time_team_members tm ON tm.member_id = a.id
      WHERE a.id = v_agent_id AND a.status = 'active' AND a.sponsor_member_id = v_sponsor.id
        AND a.agent_client_id = v_client.client_id AND tm.team_id = v_team_id) THEN
    RAISE insufficient_privilege USING MESSAGE = 'Time consent is unavailable';
  END IF;

  INSERT INTO public.mcp_oauth_grants(client_id,auth_user_id,user_email,scope,access_token_hash,
    access_token_expires_at,refresh_token_hash,refresh_token_expires_at,rotated_from)
  VALUES (v_grant.client_id,v_grant.auth_user_id,v_grant.user_email,v_grant.scope,p_access_hash,
    statement_timestamp() + interval '30 days',p_refresh_hash,statement_timestamp() + interval '180 days',p_rotated_from)
  RETURNING * INTO v_grant;
  INSERT INTO public.time_agent_grants(grant_id,workspace_id,agent_member_id,sponsor_member_id,scopes,
    registered_by_member_id,consented_team_id)
  VALUES (v_grant.id,v_workspace_id,v_agent_id,v_sponsor.id,v_scopes,v_sponsor.id,v_team_id);

  IF p_code_id IS NOT NULL THEN
    UPDATE public.mcp_oauth_authorization_codes SET issued_grant_id = v_grant.id WHERE id = p_code_id;
    PERFORM public.time_access_event(v_workspace_id,v_sponsor.id,'agent.oauth_granted','agent',v_agent_id,
      NULL,jsonb_build_object('grant_id',v_grant.id,'team_id',v_team_id,'scopes',v_scopes));
  ELSE
    UPDATE public.mcp_oauth_grants SET revoked_at = statement_timestamp() WHERE id = p_rotated_from;
    UPDATE public.time_agent_grants g SET revoked_at = statement_timestamp(),revoke_reason = 'rotated'
    WHERE g.grant_id = p_rotated_from;
    -- The operation list and its provenance remain intact. Rotate the
    -- credential link of undecided drafts only, invalidating prior previews.
    UPDATE public.time_drafts d SET grant_id = v_grant.id,revision = d.revision + 1
    WHERE d.grant_id = p_rotated_from AND d.status IN ('proposed','stale');
  END IF;
  RETURN QUERY SELECT v_grant.id,v_grant.scope;
END;
$$;

CREATE OR REPLACE FUNCTION public.time_mcp_revoke_grant_chain(p_grant_id uuid)
RETURNS void LANGUAGE plpgsql SECURITY DEFINER SET search_path = '' AS $$
DECLARE
  v_workspace_id uuid;
  v_chain uuid[];
BEGIN
  SELECT workspace_id INTO v_workspace_id FROM public.time_agent_grants WHERE grant_id = p_grant_id;
  IF NOT FOUND THEN RETURN; END IF;
  PERFORM FROM public.time_workspaces WHERE id = v_workspace_id FOR NO KEY UPDATE;
  WITH RECURSIVE chain(id) AS (
    SELECT p_grant_id
    UNION
    SELECT g.id FROM public.mcp_oauth_grants g JOIN chain c ON c.id = g.rotated_from
  )
  SELECT array_agg(id) INTO v_chain FROM chain;
  UPDATE public.mcp_oauth_grants SET revoked_at = coalesce(revoked_at,statement_timestamp()) WHERE id = ANY(v_chain);
  UPDATE public.time_agent_grants SET revoked_at = coalesce(revoked_at,statement_timestamp()),revoke_reason = 'oauth_revoked'
  WHERE grant_id = ANY(v_chain);
  UPDATE public.time_drafts SET status = 'rejected',status_reason = 'scope_revoked',decided_at = statement_timestamp(),
    revision = revision + 1
  WHERE grant_id = ANY(v_chain) AND status IN ('proposed','stale');
END;
$$;

REVOKE ALL ON FUNCTION public.time_mcp_consent_teams(),public.time_mcp_resolve_grant(uuid,uuid,text),
  public.time_mcp_issue_grant(text,text,uuid,uuid),public.time_mcp_revoke_grant_chain(uuid)
  FROM PUBLIC,anon,authenticated,service_role;
GRANT EXECUTE ON FUNCTION public.time_mcp_consent_teams() TO authenticated;
GRANT EXECUTE ON FUNCTION public.time_mcp_resolve_grant(uuid,uuid,text),
  public.time_mcp_issue_grant(text,text,uuid,uuid),public.time_mcp_revoke_grant_chain(uuid) TO service_role;
