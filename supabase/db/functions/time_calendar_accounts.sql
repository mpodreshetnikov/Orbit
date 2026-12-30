CREATE OR REPLACE FUNCTION public.time_calendar_human(p_workspace_id uuid)
RETURNS uuid LANGUAGE plpgsql STABLE SET search_path = '' AS $$
DECLARE
  v_member uuid := public.time_current_member(p_workspace_id);
BEGIN
  IF v_member IS NULL OR NOT public.time_is_human_actor() OR NOT public.time_has_role(p_workspace_id,'member') THEN
    RAISE insufficient_privilege USING MESSAGE = 'Forbidden';
  END IF;
  RETURN v_member;
END;
$$;

CREATE OR REPLACE FUNCTION public.time_calendar_owner_account(p_workspace_id uuid,p_account_id uuid)
RETURNS public.time_calendar_accounts LANGUAGE plpgsql SET search_path = '' AS $$
DECLARE
  v_member uuid := public.time_calendar_human(p_workspace_id);
  v_account public.time_calendar_accounts;
BEGIN
  SELECT * INTO v_account FROM public.time_calendar_accounts
    WHERE id = p_account_id AND workspace_id = p_workspace_id AND member_id = v_member FOR UPDATE;
  IF NOT FOUND THEN RAISE insufficient_privilege USING MESSAGE = 'Forbidden'; END IF;
  RETURN v_account;
END;
$$;

CREATE OR REPLACE FUNCTION public.time_calendar_connect_start(
  p_workspace_id uuid,p_access_mode text,p_state_hash text,p_pkce_verifier text,p_account_id uuid DEFAULT NULL
) RETURNS uuid LANGUAGE plpgsql SECURITY DEFINER SET search_path = '' AS $$
DECLARE
  v_member uuid := public.time_calendar_human(p_workspace_id);
  v_session uuid := (auth.jwt()->>'session_id')::uuid;
  v_account public.time_calendar_accounts;
  v_id uuid;
BEGIN
  IF v_session IS NULL OR p_pkce_verifier IS NULL THEN
    RAISE insufficient_privilege USING MESSAGE = 'A signed-in session is required';
  END IF;
  IF p_account_id IS NOT NULL THEN
    v_account := public.time_calendar_owner_account(p_workspace_id,p_account_id);
    IF v_account.access_mode = 'read_write' AND p_access_mode = 'read_only' AND v_account.status <> 'disconnected' THEN
      RAISE invalid_parameter_value USING MESSAGE = 'Disconnect before choosing a narrower mode';
    END IF;
  END IF;
  DELETE FROM public.time_calendar_oauth_states WHERE member_id = v_member AND expires_at <= clock_timestamp();
  INSERT INTO public.time_calendar_oauth_states
    (state_hash,workspace_id,member_id,auth_user_id,session_id,access_mode,pkce_verifier,account_id)
  VALUES (p_state_hash,p_workspace_id,v_member,auth.uid(),v_session,p_access_mode,p_pkce_verifier,p_account_id)
  RETURNING id INTO v_id;
  RETURN v_id;
END;
$$;

CREATE OR REPLACE FUNCTION public.time_calendar_connect_consume(p_state_hash text)
RETURNS jsonb LANGUAGE plpgsql SECURITY DEFINER SET search_path = '' AS $$
DECLARE
  v_state public.time_calendar_oauth_states;
BEGIN
  IF NOT public.time_is_human_actor() THEN
    RAISE insufficient_privilege USING MESSAGE = 'Forbidden';
  END IF;
  SELECT * INTO v_state FROM public.time_calendar_oauth_states
    WHERE state_hash = p_state_hash AND auth_user_id = auth.uid() AND session_id::text = auth.jwt()->>'session_id'
      AND consumed_at IS NULL AND expires_at > clock_timestamp() FOR UPDATE;
  IF NOT FOUND THEN RAISE insufficient_privilege USING MESSAGE = 'Calendar consent expired'; END IF;
  IF public.time_calendar_human(v_state.workspace_id) <> v_state.member_id THEN
    RAISE insufficient_privilege USING MESSAGE = 'Calendar consent expired';
  END IF;
  UPDATE public.time_calendar_oauth_states SET consumed_at = clock_timestamp(),pkce_verifier = NULL WHERE id = v_state.id;
  RETURN jsonb_build_object('consent_id',v_state.id,'pkce_verifier',v_state.pkce_verifier,'access_mode',v_state.access_mode);
END;
$$;

CREATE OR REPLACE FUNCTION public.time_calendar_connect_complete(
  p_consent_id uuid,p_provider_account_id text,p_label text,p_granted_scopes text[],
  p_refresh_token_enc text,p_key_version integer,p_enc_nonce text
) RETURNS jsonb LANGUAGE plpgsql SECURITY DEFINER SET search_path = '' AS $$
DECLARE
  v_workspace uuid;
  v_state public.time_calendar_oauth_states;
  v_account public.time_calendar_accounts;
  v_status text;
  v_account_id uuid;
BEGIN
  SELECT workspace_id INTO v_workspace FROM public.time_calendar_oauth_states WHERE id = p_consent_id;
  -- Serialize the duplicate-account and per-member limit checks.
  PERFORM 1 FROM public.time_workspaces WHERE id = v_workspace AND deleted_at IS NULL FOR NO KEY UPDATE;
  IF NOT FOUND THEN RAISE insufficient_privilege USING MESSAGE = 'Calendar consent expired'; END IF;

  DELETE FROM public.time_calendar_oauth_states s WHERE s.id = p_consent_id AND s.consumed_at IS NOT NULL
    AND s.expires_at > clock_timestamp()
    AND EXISTS (SELECT FROM public.time_members m JOIN public.allowed_users a
      ON a.auth_user_id = m.auth_user_id OR a.email = m.email
      WHERE m.id = s.member_id AND m.auth_user_id = s.auth_user_id AND m.status = 'active'
        AND m.kind = 'human' AND m.role IN ('owner','admin','member'))
  RETURNING s.* INTO v_state;
  IF NOT FOUND THEN RAISE insufficient_privilege USING MESSAGE = 'Calendar consent expired'; END IF;

  SELECT * INTO v_account FROM public.time_calendar_accounts WHERE workspace_id = v_workspace
    AND provider = 'google' AND provider_account_id = p_provider_account_id FOR UPDATE;
  IF (v_account.id IS NOT NULL AND v_account.member_id <> v_state.member_id)
    OR (v_state.account_id IS NOT NULL AND v_state.account_id IS DISTINCT FROM v_account.id) THEN
    RAISE SQLSTATE 'PT409' USING MESSAGE = 'calendar_account_unavailable';
  END IF;
  IF (v_account.id IS NULL OR v_account.status = 'disconnected') AND
    (SELECT count(*) FROM public.time_calendar_accounts
      WHERE workspace_id = v_workspace AND member_id = v_state.member_id AND status <> 'disconnected') >= 3 THEN
    RAISE SQLSTATE 'PT409' USING MESSAGE = 'calendar_account_limit';
  END IF;
  IF v_account.access_mode = 'read_write' AND v_state.access_mode = 'read_only' AND v_account.status <> 'disconnected' THEN
    RAISE invalid_parameter_value USING MESSAGE = 'Disconnect before choosing a narrower mode';
  END IF;
  IF num_nonnulls(p_refresh_token_enc,p_key_version,p_enc_nonce) NOT IN (0,3) THEN
    RAISE invalid_parameter_value USING MESSAGE = 'Invalid calendar credential';
  END IF;
  v_status := CASE
    WHEN NOT coalesce('https://www.googleapis.com/auth/calendar.calendarlist.readonly' = ANY(p_granted_scopes) AND
      ('https://www.googleapis.com/auth/calendar.events' = ANY(p_granted_scopes) OR
       (v_state.access_mode = 'read_only' AND
        'https://www.googleapis.com/auth/calendar.events.readonly' = ANY(p_granted_scopes))),false)
    THEN 'insufficient_scope'
    WHEN p_refresh_token_enc IS NULL AND NOT EXISTS (
      SELECT FROM public.time_calendar_credentials WHERE account_id = v_account.id
    ) THEN 'needs_reauth'
    ELSE 'active'
  END;

  INSERT INTO public.time_calendar_accounts (workspace_id,member_id,provider_account_id,label,access_mode,granted_scopes,status)
  VALUES (v_workspace,v_state.member_id,p_provider_account_id,p_label,v_state.access_mode,coalesce(p_granted_scopes,'{}'),v_status)
  ON CONFLICT (workspace_id,provider,provider_account_id) DO UPDATE SET
    label = EXCLUDED.label,access_mode = EXCLUDED.access_mode,granted_scopes = EXCLUDED.granted_scopes,
    status = EXCLUDED.status,status_detail = NULL,paused_at = NULL,next_attempt_at = clock_timestamp(),
    worker_id = NULL,lease_expires_at = NULL,consecutive_failures = 0,last_calendar_list_at = NULL
  RETURNING id INTO v_account_id;
  IF p_refresh_token_enc IS NOT NULL THEN
    INSERT INTO public.time_calendar_credentials (account_id,refresh_token_enc,key_version,enc_nonce)
    VALUES (v_account_id,p_refresh_token_enc,p_key_version,p_enc_nonce)
    ON CONFLICT (account_id) DO UPDATE SET refresh_token_enc = EXCLUDED.refresh_token_enc,
      key_version = EXCLUDED.key_version,enc_nonce = EXCLUDED.enc_nonce,issued_at = now();
  END IF;
  IF v_status = 'active' THEN
    UPDATE public.time_calendar_calendars SET sync_token = NULL,page_token = NULL,full_sync_time_min = NULL
    WHERE account_id = v_account_id;
    UPDATE public.time_calendar_range_requests r SET completed_at = NULL,page_token = NULL
    FROM public.time_calendar_calendars c WHERE c.id = r.calendar_id AND c.account_id = v_account_id;
  END IF;
  RETURN jsonb_build_object('id',v_account_id,'status',v_status);
END;
$$;

CREATE OR REPLACE FUNCTION public.time_calendar_list_accounts(p_workspace_id uuid)
RETURNS jsonb LANGUAGE sql STABLE SECURITY DEFINER SET search_path = '' AS $$
  SELECT coalesce(jsonb_agg(to_jsonb(a) - ARRAY['provider_account_id','granted_scopes','worker_id',
    'lease_expires_at','calendar_list_sync_token','last_calendar_list_at'] ORDER BY a.connected_at,a.id),'[]')
  FROM public.time_calendar_accounts a
  WHERE a.workspace_id = p_workspace_id AND a.member_id = public.time_calendar_human(p_workspace_id)
    AND a.status <> 'disconnected';
$$;

CREATE OR REPLACE FUNCTION public.time_calendar_list_calendars(p_workspace_id uuid)
RETURNS jsonb LANGUAGE sql STABLE SECURITY DEFINER SET search_path = '' AS $$
  SELECT coalesce(jsonb_agg(to_jsonb(c) - ARRAY['provider_calendar_id','sync_token','page_token','full_sync_time_min']
    ORDER BY c.is_primary DESC,c.summary,c.id),'[]')
  FROM public.time_calendar_calendars c JOIN public.time_calendar_accounts a ON a.id = c.account_id
  WHERE c.workspace_id = p_workspace_id AND c.member_id = public.time_calendar_human(p_workspace_id)
    AND a.status <> 'disconnected';
$$;

CREATE OR REPLACE FUNCTION public.time_calendar_update_account(p_workspace_id uuid,p_account_id uuid,p_patch jsonb)
RETURNS jsonb LANGUAGE plpgsql SECURITY DEFINER SET search_path = '' AS $$
DECLARE
  v_account public.time_calendar_accounts := public.time_calendar_owner_account(p_workspace_id,p_account_id);
  v_settings jsonb := v_account.settings || p_patch;
BEGIN
  IF jsonb_typeof(p_patch) IS DISTINCT FROM 'object' OR p_patch - ARRAY[
    'export_default','export_title_mode','agent_read','backfill_days','export_horizon_days','import_declined'] <> '{}'
    OR (v_settings->>'export_default' IN ('none','meetings','all_timed')
      AND v_settings->>'export_title_mode' IN ('generic','full')
      AND v_settings->>'agent_read' IN ('off','busy','details')
      AND (NOT p_patch ? 'backfill_days' OR p_patch->'backfill_days' IN ('0'::jsonb,'30'::jsonb,'90'::jsonb,'365'::jsonb))
      AND (v_settings->>'export_horizon_days')::integer BETWEEN 1 AND 90
      AND jsonb_typeof(v_settings->'import_declined') = 'boolean') IS NOT TRUE THEN
    RAISE invalid_parameter_value USING MESSAGE = 'Invalid calendar settings';
  END IF;
  IF (v_settings->'backfill_days',v_settings->'import_declined') IS DISTINCT FROM
    (v_account.settings->'backfill_days',v_account.settings->'import_declined') THEN
    UPDATE public.time_calendar_calendars SET sync_token = NULL,page_token = NULL,full_sync_time_min = NULL
      WHERE account_id = v_account.id;
  END IF;
  IF v_settings->'import_declined' IS DISTINCT FROM v_account.settings->'import_declined' THEN
    DELETE FROM public.time_calendar_range_requests r USING public.time_calendar_calendars c
    WHERE c.id = r.calendar_id AND c.account_id = v_account.id;
  END IF;
  UPDATE public.time_calendar_accounts SET settings = v_settings,next_attempt_at = now() WHERE id = v_account.id;
  RETURN v_settings;
END;
$$;

CREATE OR REPLACE FUNCTION public.time_calendar_sync_now(p_workspace_id uuid,p_account_id uuid)
RETURNS void LANGUAGE plpgsql SECURITY DEFINER SET search_path = '' AS $$
DECLARE
  v_account public.time_calendar_accounts := public.time_calendar_owner_account(p_workspace_id,p_account_id);
BEGIN
  UPDATE public.time_calendar_accounts SET next_attempt_at = now()
    WHERE id = v_account.id AND status IN ('active','delayed','error');
END;
$$;

CREATE OR REPLACE FUNCTION public.time_calendar_pause(p_workspace_id uuid,p_account_id uuid)
RETURNS void LANGUAGE plpgsql SECURITY DEFINER SET search_path = '' AS $$
DECLARE
  v_account public.time_calendar_accounts := public.time_calendar_owner_account(p_workspace_id,p_account_id);
BEGIN
  UPDATE public.time_calendar_accounts SET paused_at = clock_timestamp(),status = 'paused',
    worker_id = NULL,lease_expires_at = NULL
    WHERE id = v_account.id AND status IN ('active','delayed','error');
END;
$$;

CREATE OR REPLACE FUNCTION public.time_calendar_resume(p_workspace_id uuid,p_account_id uuid)
RETURNS void LANGUAGE plpgsql SECURITY DEFINER SET search_path = '' AS $$
DECLARE
  v_account public.time_calendar_accounts := public.time_calendar_owner_account(p_workspace_id,p_account_id);
BEGIN
  UPDATE public.time_calendar_accounts SET paused_at = NULL,status = 'active',next_attempt_at = now()
    WHERE id = v_account.id AND status = 'paused';
END;
$$;

REVOKE ALL ON FUNCTION public.time_calendar_human(uuid),public.time_calendar_owner_account(uuid,uuid),
  public.time_calendar_connect_start(uuid,text,text,text,uuid),public.time_calendar_connect_consume(text),
  public.time_calendar_connect_complete(uuid,text,text,text[],text,integer,text),
  public.time_calendar_list_accounts(uuid),public.time_calendar_list_calendars(uuid),
  public.time_calendar_update_account(uuid,uuid,jsonb),public.time_calendar_sync_now(uuid,uuid),
  public.time_calendar_pause(uuid,uuid),public.time_calendar_resume(uuid,uuid)
FROM PUBLIC,anon,authenticated,service_role;

GRANT EXECUTE ON FUNCTION public.time_calendar_connect_start(uuid,text,text,text,uuid),public.time_calendar_connect_consume(text),
  public.time_calendar_list_accounts(uuid),public.time_calendar_list_calendars(uuid),
  public.time_calendar_update_account(uuid,uuid,jsonb),public.time_calendar_sync_now(uuid,uuid),
  public.time_calendar_pause(uuid,uuid),public.time_calendar_resume(uuid,uuid) TO authenticated;
GRANT EXECUTE ON FUNCTION public.time_calendar_connect_complete(uuid,text,text,text[],text,integer,text) TO service_role;
