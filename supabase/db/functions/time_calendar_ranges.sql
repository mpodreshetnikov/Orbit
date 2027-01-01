CREATE OR REPLACE FUNCTION public.time_calendar_range_eligible(p_calendar public.time_calendar_calendars)
RETURNS boolean LANGUAGE sql STABLE SET search_path = '' AS $$
  SELECT p_calendar.read_enabled AND p_calendar.visible_in_view AND p_calendar.state = 'active'
    AND p_calendar.access_role <> 'free_busy_reader' AND EXISTS (
      SELECT FROM public.time_team_members tm JOIN public.time_teams t ON t.id = tm.team_id
      WHERE tm.team_id = p_calendar.team_id AND tm.member_id = p_calendar.member_id AND t.archived_at IS NULL
    );
$$;

CREATE OR REPLACE FUNCTION public.time_calendar_range_horizon(p_zone text)
RETURNS daterange LANGUAGE sql STABLE SET search_path = '' AS $$
  SELECT daterange(today - 365,today + 367)
  FROM (SELECT (statement_timestamp() AT TIME ZONE p_zone)::date AS today) d;
$$;

CREATE OR REPLACE FUNCTION public.time_calendar_loaded_ranges(p_calendar_id uuid)
RETURNS jsonb LANGUAGE sql STABLE SET search_path = '' AS $$
  WITH scope AS (
    SELECT public.time_calendar_member_zone(c.workspace_id,c.member_id) AS zone
    FROM public.time_calendar_calendars c WHERE c.id = p_calendar_id
  ), loaded AS (
    SELECT unnest(range_agg(r.days * public.time_calendar_range_horizon(s.zone))) AS days
    FROM scope s JOIN public.time_calendar_range_requests r ON r.member_time_zone = s.zone
    WHERE r.calendar_id = p_calendar_id AND r.completed_at IS NOT NULL
      AND r.days && public.time_calendar_range_horizon(s.zone)
  )
  SELECT coalesce(jsonb_agg(jsonb_build_object('window_from',lower(days),'window_to',upper(days))
    ORDER BY lower(days)),'[]') FROM loaded;
$$;

CREATE OR REPLACE FUNCTION public.time_calendar_request_range(p_workspace_id uuid,p_from date,p_to date)
RETURNS jsonb LANGUAGE plpgsql SECURITY DEFINER SET search_path = '' AS $$
DECLARE
  v_member uuid := public.time_calendar_human(p_workspace_id);
  v_zone text := public.time_calendar_member_zone(p_workspace_id,v_member);
  v_horizon daterange := public.time_calendar_range_horizon(v_zone);
  v_days daterange;
  v_clipped boolean;
  v_account public.time_calendar_accounts;
  v_calendar public.time_calendar_calendars;
  v_regular datemultirange;
  v_done datemultirange;
  v_pending datemultirange;
  v_missing datemultirange;
  v_can_sync boolean;
  v_has_calendar boolean := false;
  v_in_progress boolean := false;
  v_blocked boolean := false;
  v_enqueued boolean;
BEGIN
  IF p_from IS NULL OR p_to IS NULL OR NOT isfinite(p_from) OR NOT isfinite(p_to) OR p_to < p_from THEN
    RAISE invalid_parameter_value USING MESSAGE = 'Invalid calendar range';
  END IF;
  IF p_from >= upper(v_horizon) OR p_to < lower(v_horizon) THEN
    RETURN jsonb_build_object('status',CASE WHEN EXISTS (
      SELECT FROM public.time_calendar_accounts a JOIN public.time_calendar_calendars c ON c.account_id = a.id
      WHERE a.workspace_id = p_workspace_id AND a.member_id = v_member
        AND a.status NOT IN ('disconnected','suspended','paused') AND public.time_calendar_range_eligible(c)
    ) THEN 'outside' ELSE 'idle' END,'clipped',true);
  END IF;
  v_clipped := p_from < lower(v_horizon) OR p_to >= upper(v_horizon);
  v_days := daterange(greatest(p_from,lower(v_horizon)),least(p_to,upper(v_horizon) - 1) + 1);

  -- The account lock serializes overlapping viewer requests, lease transitions and settings edits.
  FOR v_account IN SELECT a.* FROM public.time_calendar_accounts a
    WHERE a.workspace_id = p_workspace_id AND a.member_id = v_member
      AND a.status NOT IN ('disconnected','suspended','paused')
    ORDER BY a.id FOR UPDATE
  LOOP
    v_enqueued := false;
    v_can_sync := v_account.status IN ('active','delayed','error') AND EXISTS (
      SELECT FROM public.time_calendar_credentials k WHERE k.account_id = v_account.id
    );
    FOR v_calendar IN SELECT c.* FROM public.time_calendar_calendars c
      WHERE c.account_id = v_account.id AND public.time_calendar_range_eligible(c)
    LOOP
      v_has_calendar := true;
      v_regular := CASE WHEN v_calendar.sync_token IS NOT NULL AND v_calendar.window_from IS NOT NULL
          AND v_calendar.window_to IS NOT NULL THEN datemultirange(daterange(v_calendar.window_from,v_calendar.window_to))
        ELSE '{}'::datemultirange END;
      SELECT coalesce(range_agg(r.days) FILTER (WHERE r.completed_at >= statement_timestamp() - interval '1 day'),'{}'),
        coalesce(range_agg(r.days) FILTER (WHERE r.completed_at IS NULL),'{}')
      INTO v_done,v_pending FROM public.time_calendar_range_requests r
      WHERE r.calendar_id = v_calendar.id AND r.member_time_zone = v_zone AND r.days && v_days;
      v_missing := datemultirange(v_days) - v_regular - v_done;
      IF isempty(v_missing) THEN CONTINUE; END IF;
      IF NOT v_can_sync THEN
        v_blocked := true;
        CONTINUE;
      END IF;
      v_in_progress := true;
      v_missing := v_missing - v_pending;
      IF isempty(v_missing) THEN CONTINUE; END IF;

      -- Revisiting older dates refreshes them even when Google's regular cursor began later.
      WITH stale AS (
        DELETE FROM public.time_calendar_range_requests r WHERE r.calendar_id = v_calendar.id
          AND r.member_time_zone = v_zone AND r.completed_at < statement_timestamp() - interval '1 day'
          AND datemultirange(r.days) && v_missing
        RETURNING r.days,r.requested_at,r.completed_at
      )
      INSERT INTO public.time_calendar_range_requests(calendar_id,days,member_time_zone,requested_at,completed_at)
      SELECT v_calendar.id,remaining.days,v_zone,s.requested_at,s.completed_at
      FROM stale s CROSS JOIN LATERAL unnest(datemultirange(s.days) - v_missing) AS remaining(days);
      INSERT INTO public.time_calendar_range_requests(calendar_id,days,member_time_zone)
      SELECT v_calendar.id,days,v_zone FROM unnest(v_missing) AS missing(days);
      v_enqueued := true;
    END LOOP;
    IF v_enqueued AND v_account.status = 'active' THEN
      UPDATE public.time_calendar_accounts SET next_attempt_at = least(next_attempt_at,clock_timestamp())
      WHERE id = v_account.id;
    END IF;
  END LOOP;
  RETURN jsonb_build_object('status',CASE WHEN v_blocked THEN 'error' WHEN v_in_progress THEN 'pending'
    WHEN v_has_calendar THEN 'ready' ELSE 'idle' END,'clipped',v_clipped);
END;
$$;

CREATE OR REPLACE FUNCTION public.time_calendar_worker_ranges(p_worker_id uuid,p_account_id uuid)
RETURNS jsonb LANGUAGE plpgsql SECURITY DEFINER SET search_path = '' AS $$
DECLARE
  v_account public.time_calendar_accounts := public.time_calendar_worker_account(p_worker_id,p_account_id);
  v_zone text := public.time_calendar_member_zone(v_account.workspace_id,v_account.member_id);
  v_horizon daterange := public.time_calendar_range_horizon(v_zone);
BEGIN
  DELETE FROM public.time_calendar_range_requests r USING public.time_calendar_calendars c
  WHERE c.id = r.calendar_id AND c.account_id = v_account.id
    AND (NOT (r.days && v_horizon) OR r.member_time_zone <> v_zone
      OR (r.completed_at IS NULL AND c.sync_token IS NOT NULL AND c.window_from IS NOT NULL AND c.window_to IS NOT NULL
        AND r.days <@ daterange(c.window_from,c.window_to)));
  RETURN (
    SELECT coalesce(jsonb_agg(jsonb_build_object('id',r.id,'calendar_id',r.calendar_id,
      'window_from',lower(r.days),'window_to',upper(r.days),'page_token',r.page_token)
      ORDER BY r.requested_at,r.days,r.id),'[]')
    FROM public.time_calendar_range_requests r JOIN public.time_calendar_calendars c ON c.id = r.calendar_id
    WHERE c.account_id = v_account.id AND r.completed_at IS NULL AND public.time_calendar_range_eligible(c)
  );
END;
$$;

CREATE OR REPLACE FUNCTION public.time_calendar_worker_range_for_update(p_worker_id uuid,p_request_id uuid)
RETURNS public.time_calendar_range_requests LANGUAGE plpgsql SET search_path = '' AS $$
DECLARE
  v_account_id uuid;
  v_account public.time_calendar_accounts;
  v_request public.time_calendar_range_requests;
BEGIN
  SELECT c.account_id INTO v_account_id FROM public.time_calendar_range_requests r
  JOIN public.time_calendar_calendars c ON c.id = r.calendar_id WHERE r.id = p_request_id;
  IF NOT FOUND THEN RETURN NULL; END IF;
  v_account := public.time_calendar_worker_account(p_worker_id,v_account_id);
  SELECT r.* INTO v_request FROM public.time_calendar_range_requests r
  JOIN public.time_calendar_calendars c ON c.id = r.calendar_id
  JOIN public.time_members m ON m.id = c.member_id AND m.status = 'active'
  JOIN public.time_workspaces w ON w.id = c.workspace_id AND w.deleted_at IS NULL
  WHERE r.id = p_request_id AND c.account_id = v_account.id AND r.completed_at IS NULL
    AND public.time_calendar_range_eligible(c)
    AND r.member_time_zone = public.time_calendar_member_zone(c.workspace_id,c.member_id)
    AND EXISTS (SELECT FROM public.allowed_users au WHERE au.auth_user_id = m.auth_user_id OR au.email = m.email)
  FOR UPDATE OF c,r;
  RETURN v_request;
END;
$$;

CREATE OR REPLACE FUNCTION public.time_calendar_worker_reset_range(p_worker_id uuid,p_request_id uuid)
RETURNS void LANGUAGE plpgsql SECURITY DEFINER SET search_path = '' AS $$
DECLARE
  v_request public.time_calendar_range_requests := public.time_calendar_worker_range_for_update(p_worker_id,p_request_id);
BEGIN
  UPDATE public.time_calendar_range_requests SET page_token = NULL WHERE id = v_request.id;
END;
$$;

CREATE OR REPLACE FUNCTION public.time_calendar_worker_ingest_range(
  p_worker_id uuid,p_request_id uuid,p_events jsonb,p_next_page_token text,p_warning_count integer DEFAULT 0
) RETURNS void LANGUAGE plpgsql SECURITY DEFINER SET search_path = '' AS $$
DECLARE
  v_request public.time_calendar_range_requests := public.time_calendar_worker_range_for_update(p_worker_id,p_request_id);
  v_calendar public.time_calendar_calendars;
  v_days daterange;
  v_event jsonb;
  v_snapshot jsonb;
BEGIN
  IF v_request.id IS NULL THEN RETURN; END IF;
  IF (CASE WHEN jsonb_typeof(p_events) = 'array' THEN jsonb_array_length(p_events) > 400 ELSE true END)
    OR p_warning_count IS NULL OR p_warning_count < 0 OR char_length(p_next_page_token) NOT BETWEEN 1 AND 8192
    OR p_next_page_token IS NOT NULL AND p_next_page_token = v_request.page_token THEN
    RAISE invalid_parameter_value USING MESSAGE = 'Invalid calendar range page';
  END IF;
  v_days := v_request.days * public.time_calendar_range_horizon(v_request.member_time_zone);
  IF isempty(v_days) THEN RETURN; END IF;
  SELECT * INTO STRICT v_calendar FROM public.time_calendar_calendars WHERE id = v_request.calendar_id;
  FOR v_event IN SELECT value FROM jsonb_array_elements(p_events) LOOP
    -- The regular changes stream owns deletions and its mass-deletion guard.
    IF v_event->>'status' = 'cancelled' OR v_event->>'kind' = 'master' THEN CONTINUE; END IF;
    v_snapshot := v_event->'snapshot';
    IF (CASE WHEN (v_snapshot->>'all_day')::boolean THEN
        (v_snapshot->>'start')::date < upper(v_days) AND (v_snapshot->>'end')::date > lower(v_days)
      ELSE ((v_snapshot->>'start')::timestamptz AT TIME ZONE v_request.member_time_zone)::date < upper(v_days)
        AND (((v_snapshot->>'end')::timestamptz - interval '1 microsecond')
          AT TIME ZONE v_request.member_time_zone)::date >= lower(v_days) END)
    THEN
      PERFORM public.time_calendar_merge_event(p_worker_id,v_calendar,v_event);
    END IF;
  END LOOP;
  UPDATE public.time_calendar_range_requests SET page_token = p_next_page_token,
    completed_at = CASE WHEN p_next_page_token IS NULL THEN clock_timestamp() END
  WHERE id = v_request.id;
END;
$$;

CREATE OR REPLACE FUNCTION public.time_calendar_clear_range_requests()
RETURNS trigger LANGUAGE plpgsql SET search_path = '' AS $$
BEGIN
  DELETE FROM public.time_calendar_range_requests WHERE calendar_id = OLD.id;
  NEW.window_from := NULL;
  NEW.window_to := NULL;
  NEW.sync_token := NULL;
  NEW.page_token := NULL;
  NEW.full_sync_time_min := NULL;
  RETURN NEW;
END;
$$;

REVOKE ALL ON FUNCTION public.time_calendar_range_eligible(public.time_calendar_calendars),
  public.time_calendar_range_horizon(text),public.time_calendar_loaded_ranges(uuid),
  public.time_calendar_request_range(uuid,date,date),public.time_calendar_worker_ranges(uuid,uuid),
  public.time_calendar_worker_range_for_update(uuid,uuid),public.time_calendar_worker_reset_range(uuid,uuid),
  public.time_calendar_worker_ingest_range(uuid,uuid,jsonb,text,integer),public.time_calendar_clear_range_requests()
FROM PUBLIC,anon,authenticated,service_role;

GRANT EXECUTE ON FUNCTION public.time_calendar_request_range(uuid,date,date) TO authenticated;
GRANT EXECUTE ON FUNCTION public.time_calendar_worker_ranges(uuid,uuid),
  public.time_calendar_worker_reset_range(uuid,uuid),
  public.time_calendar_worker_ingest_range(uuid,uuid,jsonb,text,integer) TO service_role;
