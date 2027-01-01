-- Private helpers run under the calling RPC. A workspace lock serializes rare
-- membership/role changes, including the last-owner and auto-join decisions.
CREATE OR REPLACE FUNCTION public.time_lock_actor(p_workspace_id uuid, p_min_role text)
RETURNS uuid LANGUAGE plpgsql SET search_path = '' AS $$
DECLARE
  v_actor uuid;
BEGIN
  IF NOT coalesce(public.time_is_human_actor() AND public.time_has_role(p_workspace_id, p_min_role), false) THEN
    RAISE insufficient_privilege USING MESSAGE = 'Forbidden';
  END IF;
  PERFORM 1 FROM public.time_workspaces WHERE id = p_workspace_id AND deleted_at IS NULL FOR NO KEY UPDATE;
  v_actor := public.time_current_member(p_workspace_id);
  IF v_actor IS NULL OR NOT coalesce(public.time_has_role(p_workspace_id, p_min_role), false) THEN
    RAISE insufficient_privilege USING MESSAGE = 'Forbidden';
  END IF;
  RETURN v_actor;
END;
$$;

CREATE OR REPLACE FUNCTION public.time_access_event(
  p_workspace_id uuid, p_actor uuid, p_action text, p_type text, p_target uuid, p_before jsonb, p_after jsonb
) RETURNS void LANGUAGE sql SET search_path = '' AS $$
  INSERT INTO public.time_audit_events
    (workspace_id, actor_member_id, actor_kind, via, action, target_type, target_id, before, after)
  VALUES (p_workspace_id, p_actor, CASE WHEN p_actor IS NULL THEN 'system' ELSE 'human' END,
    CASE WHEN p_actor IS NULL THEN 'allowlist_sync' ELSE 'web' END,
    p_action, p_type, p_target, p_before, p_after);
$$;

-- The email (including the local part) never becomes the public name or handle.
CREATE OR REPLACE FUNCTION public.time_new_identity(p_member_id uuid, p_auth_user_id uuid)
RETURNS TABLE(display_name text, handle text) LANGUAGE sql STABLE SET search_path = '' AS $$
  WITH profile AS (
    SELECT left(nullif(btrim(coalesce(u.raw_user_meta_data->>'full_name',
      u.raw_user_meta_data->>'name')), ''), 100) AS name
    FROM auth.users u WHERE u.id = p_auth_user_id
  ), identity AS (
    SELECT coalesce((SELECT name FROM profile WHERE name NOT LIKE '%@%'), 'Member') AS name,
      left(p_member_id::text, 8) AS suffix
  )
  SELECT CASE WHEN name = 'Member' THEN name || ' ' || suffix ELSE name END,
    coalesce(nullif(left(regexp_replace(lower(name), '[^a-z0-9._-]', '', 'g'), 23), ''), 'member')
      || '-' || suffix
  FROM identity;
$$;

-- Only the allowlist supplies candidates. Support accounts created before the email
-- was listed as well as pre-approved emails whose first sign-in has yet to happen.
CREATE OR REPLACE FUNCTION public.time_candidate(p_email text)
RETURNS uuid LANGUAGE sql STABLE SET search_path = '' AS $$
  SELECT coalesce(a.auth_user_id, (
    SELECT u.id FROM auth.users u
    WHERE lower(btrim(u.email)) = p_email AND u.email_confirmed_at IS NOT NULL
    ORDER BY u.created_at, u.id LIMIT 1
  ))
  FROM public.allowed_users a WHERE lower(btrim(a.email)) = p_email
  ORDER BY a.auth_user_id NULLS LAST, a.id LIMIT 1;
$$;

CREATE OR REPLACE FUNCTION public.time_list_addable_people(p_workspace_id uuid)
RETURNS TABLE (email text, auth_user_id uuid)
LANGUAGE plpgsql STABLE SECURITY DEFINER SET search_path = '' AS $$
BEGIN
  IF NOT coalesce(public.time_is_human_actor() AND public.time_has_role(p_workspace_id, 'admin'), false) THEN
    RAISE insufficient_privilege USING MESSAGE = 'Forbidden';
  END IF;
  RETURN QUERY
    WITH candidates AS MATERIALIZED (
      SELECT DISTINCT lower(btrim(a.email)) AS candidate,
        public.time_candidate(lower(btrim(a.email))) AS uid
      FROM public.allowed_users a WHERE btrim(a.email) <> ''
    )
    SELECT c.candidate, c.uid FROM candidates c
    WHERE NOT EXISTS (SELECT FROM public.time_members m
      WHERE m.workspace_id = p_workspace_id AND (m.email = c.candidate OR m.auth_user_id = c.uid))
    ORDER BY c.candidate;
END;
$$;

CREATE OR REPLACE FUNCTION public.time_add_member(
  p_workspace_id uuid, p_email text, p_role text DEFAULT 'member', p_team_ids uuid[] DEFAULT '{}'
) RETURNS uuid LANGUAGE plpgsql SECURITY DEFINER SET search_path = '' AS $$
DECLARE
  v_actor uuid;
  v_email text := lower(btrim(p_email));
  v_uid uuid;
  v_existing public.time_members;
  v_id uuid := gen_random_uuid();
  v_team uuid;
BEGIN
  IF NOT coalesce(public.time_is_human_actor() AND public.time_has_role(p_workspace_id, 'admin'), false) THEN
    RAISE insufficient_privilege USING MESSAGE = 'Forbidden';
  END IF;
  -- Lock in the same order as allowlist maintenance: allowlist then workspace.
  PERFORM 1 FROM public.allowed_users WHERE lower(btrim(email)) = v_email AND v_email <> '' FOR SHARE;
  IF NOT FOUND THEN
    RAISE invalid_parameter_value USING MESSAGE = 'Person is unavailable';
  END IF;
  v_actor := public.time_lock_actor(p_workspace_id, 'admin');
  IF p_role IS NULL OR p_role NOT IN ('owner', 'admin', 'member') THEN
    RAISE invalid_parameter_value USING MESSAGE = 'Invalid role';
  END IF;
  IF p_role <> 'member' AND NOT public.time_has_role(p_workspace_id, 'owner') THEN
    RAISE insufficient_privilege USING MESSAGE = 'Only owners can grant this role';
  END IF;
  v_uid := public.time_candidate(v_email);
  SELECT * INTO v_existing FROM public.time_members
    WHERE workspace_id = p_workspace_id AND (auth_user_id = v_uid OR email = v_email)
    ORDER BY auth_user_id = v_uid DESC NULLS LAST LIMIT 1;
  IF FOUND THEN
    IF v_existing.status <> 'active' OR v_existing.auth_user_id IS DISTINCT FROM v_uid THEN
      RAISE invalid_parameter_value USING MESSAGE = 'Resolve existing membership first';
    END IF;
    RETURN v_existing.id;
  END IF;
  IF EXISTS (SELECT FROM unnest(p_team_ids) AS t(id) WHERE NOT EXISTS (
    SELECT FROM public.time_teams WHERE workspace_id = p_workspace_id AND id = t.id AND archived_at IS NULL
  )) THEN
    RAISE invalid_parameter_value USING MESSAGE = 'Invalid team';
  END IF;
  INSERT INTO public.time_members
    (id, workspace_id, role, email, auth_user_id, display_name, handle, created_by, updated_by)
  SELECT v_id, p_workspace_id, p_role, v_email, v_uid, n.display_name, n.handle, v_actor, v_actor
    FROM public.time_new_identity(v_id, v_uid) n;
  INSERT INTO public.time_member_settings(workspace_id, member_id, created_by, updated_by)
    VALUES (p_workspace_id, v_id, v_actor, v_actor);
  PERFORM public.time_access_event(p_workspace_id, v_actor, 'member.added', 'member', v_id, NULL,
    jsonb_build_object('role', p_role, 'origin', 'manual'));
  FOR v_team IN
    INSERT INTO public.time_team_members(workspace_id, team_id, member_id, joined_via, created_by, updated_by)
    SELECT p_workspace_id, t.id, v_id,
      CASE WHEN w.auto_join_all_teams AND NOT t.is_private THEN 'auto' ELSE 'added' END, v_actor, v_actor
      FROM public.time_teams t JOIN public.time_workspaces w ON w.id = t.workspace_id
      WHERE w.id = p_workspace_id AND t.archived_at IS NULL
        AND ((w.auto_join_all_teams AND NOT t.is_private) OR t.id = ANY(p_team_ids))
    RETURNING team_id
  LOOP
    PERFORM public.time_access_event(p_workspace_id, v_actor, 'team.member_added', 'team', v_team,
      NULL, jsonb_build_object('member_id', v_id));
  END LOOP;
  RETURN v_id;
END;
$$;

CREATE OR REPLACE FUNCTION public.time_set_member_role(p_workspace_id uuid, p_member_id uuid, p_role text)
RETURNS void LANGUAGE plpgsql SECURITY DEFINER SET search_path = '' AS $$
DECLARE
  v_actor uuid := public.time_lock_actor(p_workspace_id, 'admin');
  v_previous text;
BEGIN
  SELECT role INTO v_previous FROM public.time_members
    WHERE id = p_member_id AND workspace_id = p_workspace_id AND kind = 'human' AND status = 'active';
  IF NOT FOUND OR p_role IS NULL OR p_role NOT IN ('owner', 'admin', 'member', 'guest') THEN
    RAISE invalid_parameter_value USING MESSAGE = 'Invalid member or role';
  END IF;
  IF (v_previous IN ('owner', 'admin') OR p_role IN ('owner', 'admin'))
    AND NOT public.time_has_role(p_workspace_id, 'owner') THEN
    RAISE insufficient_privilege USING MESSAGE = 'Only owners can change this role';
  END IF;
  IF p_role = 'guest' AND NOT EXISTS (
    SELECT FROM public.time_workspaces w JOIN public.time_team_members t ON w.id = t.workspace_id
    WHERE w.id = p_workspace_id AND w.guest_access_enabled AND t.member_id = p_member_id
  ) THEN
    RAISE invalid_parameter_value USING MESSAGE = 'Guest access unavailable';
  END IF;
  IF v_previous = p_role THEN RETURN; END IF;
  UPDATE public.time_members SET role = p_role, updated_by = v_actor WHERE id = p_member_id;
  PERFORM public.time_access_event(p_workspace_id, v_actor, 'member.role_changed', 'member', p_member_id,
    jsonb_build_object('role', v_previous), jsonb_build_object('role', p_role));
END;
$$;

-- Also suspend agents. Reinstating a sponsor must not revive old delegated access.
CREATE OR REPLACE FUNCTION public.time_disable_member(
  p_workspace_id uuid, p_actor uuid, p_member_id uuid, p_reason text
) RETURNS void LANGUAGE plpgsql SET search_path = '' AS $$
DECLARE
  v_row record;
  v_timer public.time_timer_state;
  v_at timestamptz := date_trunc('second',statement_timestamp());
BEGIN
  FOR v_row IN
    UPDATE public.time_members SET
      status = 'deactivated', deactivated_by = p_actor, deactivated_at = v_at, updated_by = p_actor,
      deactivation_reason = CASE WHEN id = p_member_id THEN p_reason ELSE 'sponsor_deactivated' END
    WHERE workspace_id = p_workspace_id AND status = 'active'
      AND (id = p_member_id OR sponsor_member_id = p_member_id)
    RETURNING id, deactivation_reason
  LOOP
    UPDATE public.time_agent_grants SET revoked_at = now(), revoked_by_member_id = p_actor,
      revoke_reason = v_row.deactivation_reason
      WHERE agent_member_id = v_row.id AND revoked_at IS NULL;
    PERFORM public.time_access_event(p_workspace_id, p_actor, 'member.deactivated', 'member', v_row.id,
      '{"status":"active"}', jsonb_build_object('status', 'deactivated', 'reason', v_row.deactivation_reason));
  END LOOP;

  -- The membership and timer commands share the workspace lock. End the group
  -- in the same transaction so the member cannot resume it after losing access.
  SELECT * INTO v_timer FROM public.time_timer_state
    WHERE workspace_id = p_workspace_id AND member_id = p_member_id FOR UPDATE;
  IF FOUND THEN
    PERFORM public.time_timer_close_sessions(v_timer,NULL,v_at,'stop',true,NULL);
    PERFORM public.time_timer_log(v_timer,v_timer.primary_session_id,'auto_stop',v_at,NULL);
    PERFORM public.time_timer_resolve_notices(v_timer,v_at);
    DELETE FROM public.time_timer_state WHERE member_id = v_timer.member_id;
  END IF;
END;
$$;

CREATE OR REPLACE FUNCTION public.time_set_member_active(
  p_workspace_id uuid, p_member_id uuid, p_active boolean
) RETURNS void LANGUAGE plpgsql SECURITY DEFINER SET search_path = '' AS $$
DECLARE
  v_actor uuid;
  v_member public.time_members;
  v_uid uuid;
BEGIN
  IF p_active THEN
    IF NOT coalesce(public.time_is_human_actor() AND public.time_has_role(p_workspace_id, 'admin'), false) THEN
      RAISE insufficient_privilege USING MESSAGE = 'Forbidden';
    END IF;
    PERFORM 1 FROM public.allowed_users a JOIN public.time_members m ON lower(btrim(a.email)) = m.email
      WHERE m.workspace_id = p_workspace_id AND m.id = p_member_id FOR SHARE OF a;
  END IF;
  v_actor := public.time_lock_actor(p_workspace_id, 'admin');
  SELECT * INTO v_member FROM public.time_members WHERE id = p_member_id AND workspace_id = p_workspace_id;
  IF NOT FOUND OR p_active IS NULL THEN
    RAISE invalid_parameter_value USING MESSAGE = 'Invalid member or status';
  END IF;
  IF v_member.role IN ('owner', 'admin') AND NOT public.time_has_role(p_workspace_id, 'owner') THEN
    RAISE insufficient_privilege USING MESSAGE = 'Only owners can change this membership';
  END IF;
  IF p_active = (v_member.status = 'active') THEN RETURN; END IF;
  IF NOT p_active THEN
    PERFORM public.time_disable_member(p_workspace_id, v_actor, p_member_id, 'manual');
    RETURN;
  END IF;
  IF v_member.kind <> 'human' OR NOT EXISTS (
    SELECT FROM public.allowed_users WHERE lower(btrim(email)) = v_member.email
  ) THEN
    RAISE invalid_parameter_value USING MESSAGE = 'Person is unavailable';
  END IF;
  v_uid := public.time_candidate(v_member.email);
  IF v_member.auth_user_id IS NOT NULL AND v_member.auth_user_id IS DISTINCT FROM v_uid THEN
    RAISE invalid_parameter_value USING MESSAGE = 'Account mismatch';
  END IF;
  UPDATE public.time_members SET status = 'active', auth_user_id = v_uid, updated_by = v_actor,
    deactivated_at = NULL, deactivated_by = NULL, deactivation_reason = NULL WHERE id = p_member_id;
  PERFORM public.time_access_event(p_workspace_id, v_actor, 'member.reactivated', 'member', p_member_id,
    '{"status":"deactivated"}', '{"status":"active"}');
END;
$$;

-- Patch the caller's row, never a supplied member ID. Only view state can
-- be stored in prefs here. Domain-specific options have their own validators.
CREATE OR REPLACE FUNCTION public.time_update_preferences(p_workspace_id uuid, p_patch jsonb)
RETURNS void LANGUAGE plpgsql SECURITY DEFINER SET search_path = '' AS $$
DECLARE
  v_actor uuid := public.time_lock_actor(p_workspace_id, 'guest');
  v_settings public.time_member_settings;
BEGIN
  IF jsonb_typeof(p_patch) IS DISTINCT FROM 'object' OR p_patch - ARRAY[
    'time_zone', 'closed_on_top', 'show_time_tracking', 'default_team_id', 'prefs'
  ] <> '{}' OR (p_patch ? 'prefs' AND (
    jsonb_typeof(p_patch->'prefs') <> 'object' OR (p_patch->'prefs') - 'views' <> '{}'
    OR jsonb_typeof(p_patch#>'{prefs,views}') IS DISTINCT FROM 'object'
    OR octet_length((p_patch->'prefs')::text) > 8192
  )) THEN
    RAISE invalid_parameter_value USING MESSAGE = 'Invalid preferences';
  END IF;
  SELECT * INTO STRICT v_settings FROM public.time_member_settings WHERE member_id = v_actor;
  v_settings := jsonb_populate_record(v_settings, p_patch - 'prefs');
  IF v_settings.default_team_id IS NOT NULL AND NOT EXISTS (
    SELECT FROM public.time_teams WHERE workspace_id = p_workspace_id AND id = v_settings.default_team_id
    AND archived_at IS NULL AND public.time_is_team_member(id)
  ) THEN
    RAISE invalid_parameter_value USING MESSAGE = 'Invalid default team';
  END IF;
  IF p_patch ? 'prefs' THEN
    v_settings.prefs := jsonb_set(v_settings.prefs, '{views}',
      coalesce(v_settings.prefs->'views', '{}') || (p_patch#>'{prefs,views}'));
    IF octet_length((v_settings.prefs->'views')::text) > 8192 THEN
      RAISE invalid_parameter_value USING MESSAGE = 'View state too large';
    END IF;
  END IF;
  UPDATE public.time_member_settings SET time_zone = v_settings.time_zone,
    closed_on_top = v_settings.closed_on_top, show_time_tracking = v_settings.show_time_tracking,
    default_team_id = v_settings.default_team_id, prefs = v_settings.prefs, updated_by = v_actor
    WHERE member_id = v_actor;
END;
$$;

CREATE OR REPLACE FUNCTION public.time_update_profile(
  p_workspace_id uuid, p_member_id uuid, p_patch jsonb
) RETURNS void LANGUAGE plpgsql SECURITY DEFINER SET search_path = '' AS $$
DECLARE
  v_actor uuid := public.time_lock_actor(p_workspace_id, 'guest');
  v_before public.time_members;
  v_after public.time_members;
BEGIN
  SELECT * INTO v_before FROM public.time_members
    WHERE workspace_id = p_workspace_id AND id = p_member_id AND kind = 'human' AND status = 'active';
  IF NOT FOUND OR (v_actor <> p_member_id AND NOT public.time_has_role(p_workspace_id,
    CASE WHEN v_before.role IN ('admin','owner') THEN 'owner' ELSE 'admin' END)) THEN
    RAISE insufficient_privilege USING MESSAGE = 'Forbidden';
  END IF;
  IF jsonb_typeof(p_patch) IS DISTINCT FROM 'object' OR p_patch - ARRAY['display_name','handle'] <> '{}'
    OR EXISTS (SELECT FROM jsonb_each(p_patch) WHERE jsonb_typeof(value) <> 'string')
    OR length(p_patch->>'display_name') > 100 OR p_patch->>'display_name' LIKE '%@%' THEN
    RAISE invalid_parameter_value USING MESSAGE = 'Invalid display name or handle';
  END IF;
  v_after := jsonb_populate_record(v_before, p_patch);
  IF v_after IS NOT DISTINCT FROM v_before THEN RETURN; END IF;
  UPDATE public.time_members SET display_name = btrim(v_after.display_name),
    handle = v_after.handle, updated_by = v_actor WHERE id = p_member_id RETURNING * INTO v_after;
  PERFORM public.time_access_event(p_workspace_id, v_actor, 'member.profile_updated', 'member', p_member_id,
    jsonb_build_object('display_name', v_before.display_name, 'handle', v_before.handle),
    jsonb_build_object('display_name', v_after.display_name, 'handle', v_after.handle));
END;
$$;

-- A policy change needs an owner and the exact revision the owner confirmed.
-- Invitation, guest and external-access flags cannot be enabled by this RPC.
CREATE OR REPLACE FUNCTION public.time_update_workspace(
  p_workspace_id uuid, p_patch jsonb, p_expected_revision integer DEFAULT NULL
) RETURNS void LANGUAGE plpgsql SECURITY DEFINER SET search_path = '' AS $$
DECLARE
  v_actor uuid := public.time_lock_actor(p_workspace_id, 'admin');
  v_before public.time_workspaces;
  v_after public.time_workspaces;
BEGIN
  SELECT * INTO STRICT v_before FROM public.time_workspaces WHERE id = p_workspace_id;
  IF jsonb_typeof(p_patch) IS DISTINCT FROM 'object' OR p_patch - ARRAY[
    'name','description','icon','color_index','time_zone','default_locale','default_team_id','member_time_visibility'
  ] <> '{}' THEN
    RAISE invalid_parameter_value USING MESSAGE = 'Invalid workspace settings';
  END IF;
  IF p_patch ? 'member_time_visibility' AND NOT public.time_has_role(p_workspace_id, 'owner') THEN
    RAISE insufficient_privilege USING MESSAGE = 'Only owners can change time visibility';
  END IF;
  IF (p_patch ? 'member_time_visibility' OR p_expected_revision IS NOT NULL)
     AND p_expected_revision IS DISTINCT FROM v_before.revision THEN
    RAISE serialization_failure USING MESSAGE = 'Refresh and confirm the workspace settings';
  END IF;
  v_after := jsonb_populate_record(v_before, p_patch);
  IF v_after IS NOT DISTINCT FROM v_before THEN RETURN; END IF;
  IF v_after.default_team_id IS NOT NULL AND NOT EXISTS (
    SELECT FROM public.time_teams WHERE workspace_id = p_workspace_id AND id = v_after.default_team_id
      AND archived_at IS NULL AND NOT is_private
  ) THEN
    RAISE invalid_parameter_value USING MESSAGE = 'Invalid default team';
  END IF;
  UPDATE public.time_workspaces SET name = btrim(v_after.name), description = v_after.description,
    icon = v_after.icon, color_index = v_after.color_index, time_zone = v_after.time_zone,
    default_locale = v_after.default_locale, default_team_id = v_after.default_team_id,
    member_time_visibility = v_after.member_time_visibility, updated_by = v_actor
    WHERE id = p_workspace_id RETURNING * INTO v_after;
  PERFORM public.time_access_event(p_workspace_id, v_actor, 'workspace.updated', 'workspace', p_workspace_id,
    to_jsonb(v_before), to_jsonb(v_after));
END;
$$;

CREATE OR REPLACE FUNCTION public.time_allowlist_changed()
RETURNS trigger LANGUAGE plpgsql SECURITY DEFINER SET search_path = '' AS $$
DECLARE
  v_email text := lower(btrim(OLD.email));
  v_member record;
BEGIN
  IF TG_OP = 'UPDATE' AND v_email = lower(btrim(NEW.email)) THEN
    IF NEW.auth_user_id IS NOT DISTINCT FROM OLD.auth_user_id THEN RETURN NEW; END IF;
    IF OLD.auth_user_id IS NULL THEN
      -- link_allowed_user runs at first sign-in. Link only an existing manual addition.
      FOR v_member IN
        UPDATE public.time_members SET auth_user_id = NEW.auth_user_id, updated_by = NULL
          WHERE email = v_email AND auth_user_id IS NULL AND status = 'active' AND origin = 'manual'
        RETURNING workspace_id, id
      LOOP
        PERFORM public.time_access_event(v_member.workspace_id, NULL, 'member.linked', 'member',
          v_member.id, '{"linked":false}', '{"linked":true}');
      END LOOP;
      RETURN NEW;
    END IF;
  END IF;
  IF TG_OP = 'UPDATE' AND OLD.auth_user_id IS NOT NULL AND NEW.auth_user_id = OLD.auth_user_id THEN
    -- Same linked account, updated email. Keep the identity, not a stale address.
    FOR v_member IN
      UPDATE public.time_members SET email = lower(btrim(NEW.email)), updated_by = NULL
        WHERE auth_user_id = OLD.auth_user_id
      RETURNING workspace_id, id
    LOOP
      PERFORM public.time_access_event(v_member.workspace_id, NULL, 'member.email_changed', 'member',
        v_member.id, jsonb_build_object('email', v_email), jsonb_build_object('email', lower(btrim(NEW.email))));
    END LOOP;
    RETURN NEW;
  END IF;
  -- Revocation wins over a cached JWT. The membership and its team rows
  -- remain available for explicit reactivation, never automatic re-addition.
  FOR v_member IN
    SELECT m.id, m.workspace_id FROM public.time_members m
    JOIN public.time_workspaces w ON w.id = m.workspace_id
    WHERE m.status = 'active' AND (m.auth_user_id = OLD.auth_user_id
      OR (m.email = v_email AND (m.auth_user_id IS NULL OR OLD.auth_user_id IS NULL)))
    ORDER BY m.workspace_id FOR NO KEY UPDATE OF w
  LOOP
    PERFORM public.time_disable_member(v_member.workspace_id, NULL, v_member.id, 'allowlist_removed');
  END LOOP;
  RETURN NULL;
END;
$$;

-- An email-only allowlist row can outlive an account. When ON DELETE SET NULL
-- detaches an existing account it is no longer a pending manual addition.
CREATE OR REPLACE FUNCTION public.time_account_unlinked()
RETURNS trigger LANGUAGE plpgsql SECURITY DEFINER SET search_path = '' AS $$
BEGIN
  PERFORM 1 FROM public.time_workspaces WHERE id = NEW.workspace_id FOR NO KEY UPDATE;
  PERFORM public.time_disable_member(NEW.workspace_id, NULL, NEW.id, 'allowlist_removed');
  RETURN NEW;
END;
$$;

REVOKE ALL ON FUNCTION public.time_lock_actor(uuid,text),
  public.time_access_event(uuid,uuid,text,text,uuid,jsonb,jsonb),
  public.time_new_identity(uuid,uuid), public.time_candidate(text),
  public.time_disable_member(uuid,uuid,uuid,text), public.time_allowlist_changed(), public.time_account_unlinked(),
  public.time_list_addable_people(uuid), public.time_add_member(uuid,text,text,uuid[]),
  public.time_set_member_role(uuid,uuid,text), public.time_set_member_active(uuid,uuid,boolean),
  public.time_update_preferences(uuid,jsonb), public.time_update_profile(uuid,uuid,jsonb),
  public.time_update_workspace(uuid,jsonb,integer)
  FROM PUBLIC, anon, authenticated, service_role;
GRANT EXECUTE ON FUNCTION public.time_list_addable_people(uuid), public.time_add_member(uuid,text,text,uuid[]),
  public.time_set_member_role(uuid,uuid,text), public.time_set_member_active(uuid,uuid,boolean),
  public.time_update_preferences(uuid,jsonb), public.time_update_profile(uuid,uuid,jsonb),
  public.time_update_workspace(uuid,jsonb,integer)
  TO authenticated;
