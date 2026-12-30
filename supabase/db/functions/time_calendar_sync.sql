CREATE OR REPLACE FUNCTION public.time_calendar_worker_account(p_worker_id uuid,p_account_id uuid)
RETURNS public.time_calendar_accounts LANGUAGE plpgsql SET search_path = '' AS $$
DECLARE
  v_account public.time_calendar_accounts;
BEGIN
  SELECT * INTO v_account FROM public.time_calendar_accounts WHERE id = p_account_id
    AND worker_id = p_worker_id AND lease_expires_at > clock_timestamp()
    AND status IN ('active','delayed','error') FOR UPDATE;
  IF NOT FOUND THEN RAISE SQLSTATE 'PT409' USING MESSAGE = 'calendar_worker_lease_lost'; END IF;
  UPDATE public.time_calendar_accounts SET lease_expires_at = clock_timestamp() + interval '10 minutes'
    WHERE id = v_account.id;
  RETURN v_account;
END;
$$;

CREATE OR REPLACE FUNCTION public.time_calendar_member_zone(p_workspace_id uuid,p_member_id uuid)
RETURNS text LANGUAGE sql STABLE SET search_path = '' AS $$
  SELECT coalesce(s.time_zone,w.time_zone) FROM public.time_workspaces w
  LEFT JOIN public.time_member_settings s ON s.workspace_id = w.id AND s.member_id = p_member_id
  WHERE w.id = p_workspace_id;
$$;

CREATE OR REPLACE FUNCTION public.time_calendar_worker_claim(p_worker_id uuid,p_limit int DEFAULT 5)
RETURNS jsonb LANGUAGE plpgsql SECURITY DEFINER SET search_path = '' AS $$
DECLARE
  v_claimed jsonb;
BEGIN
  IF p_worker_id IS NULL OR p_limit IS NULL OR p_limit NOT BETWEEN 1 AND 20 THEN
    RAISE invalid_parameter_value USING MESSAGE = 'Invalid calendar claim';
  END IF;
  WITH due AS (
      SELECT a.id FROM public.time_calendar_accounts a
      JOIN public.time_members m ON m.id = a.member_id AND m.status = 'active'
      JOIN public.time_workspaces w ON w.id = a.workspace_id AND w.deleted_at IS NULL
      JOIN public.time_calendar_credentials k ON k.account_id = a.id
      WHERE EXISTS (SELECT FROM public.allowed_users au WHERE au.auth_user_id = m.auth_user_id OR au.email = m.email)
        AND a.status IN ('active','delayed','error') AND a.next_attempt_at <= clock_timestamp()
        AND (a.worker_id IS NULL OR a.lease_expires_at <= clock_timestamp())
      ORDER BY a.next_attempt_at,a.id LIMIT p_limit FOR UPDATE OF a SKIP LOCKED
    ), claimed AS (
      UPDATE public.time_calendar_accounts a SET worker_id = p_worker_id,
        lease_expires_at = clock_timestamp() + interval '10 minutes',last_attempt_at = clock_timestamp()
      FROM due WHERE a.id = due.id RETURNING a.*
    )
    SELECT coalesce(jsonb_agg(jsonb_build_object(
      'account_id',a.id,'provider_account_id',a.provider_account_id,'access_mode',a.access_mode,
      'granted_scopes',a.granted_scopes,'settings',a.settings,'consecutive_failures',a.consecutive_failures,
      'member_time_zone',public.time_calendar_member_zone(a.workspace_id,a.member_id),
      'last_calendar_list_at',a.last_calendar_list_at,'calendar_list_sync_token',a.calendar_list_sync_token,
      'credentials',to_jsonb(k) - ARRAY['account_id','issued_at'],
      'calendars',(SELECT coalesce(jsonb_agg((to_jsonb(c) - ARRAY['workspace_id','member_id','summary']) ||
        jsonb_build_object('loaded_ranges',public.time_calendar_loaded_ranges(c.id)) ORDER BY c.id),'[]')
        FROM public.time_calendar_calendars c WHERE c.account_id = a.id AND c.read_enabled AND c.state = 'active')
    ) ORDER BY a.next_attempt_at,a.id),'[]')
    INTO v_claimed
    FROM claimed a JOIN public.time_calendar_credentials k ON k.account_id = a.id;
  RETURN v_claimed;
END;
$$;

CREATE OR REPLACE FUNCTION public.time_calendar_worker_update_calendars(p_worker_id uuid,p_account_id uuid,p_calendars jsonb)
RETURNS jsonb LANGUAGE plpgsql SECURITY DEFINER SET search_path = '' AS $$
DECLARE
  v_account public.time_calendar_accounts := public.time_calendar_worker_account(p_worker_id,p_account_id);
  v_team uuid;
  v_initial boolean;
BEGIN
  IF jsonb_typeof(p_calendars) IS DISTINCT FROM 'array' OR jsonb_array_length(p_calendars) > 5000 THEN
    RAISE invalid_parameter_value USING MESSAGE = 'Invalid calendar roster';
  END IF;
  SELECT t.id INTO v_team FROM public.time_workspaces w
    JOIN public.time_team_members tm ON tm.workspace_id = w.id AND tm.member_id = v_account.member_id
    JOIN public.time_teams t ON t.id = tm.team_id AND t.archived_at IS NULL
    LEFT JOIN public.time_member_settings s ON s.member_id = tm.member_id
    WHERE w.id = v_account.workspace_id ORDER BY (t.id IS DISTINCT FROM s.default_team_id),
      (t.id IS DISTINCT FROM w.default_team_id),t.id LIMIT 1;
  IF v_team IS NULL THEN RETURN '[]'::jsonb; END IF;
  v_initial := NOT EXISTS (SELECT FROM public.time_calendar_calendars WHERE account_id = v_account.id);

  INSERT INTO public.time_calendar_calendars AS c (account_id,workspace_id,member_id,provider_calendar_id,summary,color_index,
    time_zone,access_role,is_primary,is_reference,read_enabled,is_destination,team_id)
  SELECT v_account.id,v_account.workspace_id,v_account.member_id,x.provider_calendar_id,
    left(coalesce(nullif(btrim(x.summary),''),'Google Calendar'),500),coalesce(x.color_index,0),x.time_zone,x.access_role,
    coalesce(x.is_primary,false),coalesce(x.is_reference,false),
    v_initial AND coalesce(x.is_primary,false) AND NOT coalesce(x.is_reference,false) AND x.access_role <> 'free_busy_reader',
    false,
    v_team
  FROM jsonb_to_recordset(p_calendars) x(provider_calendar_id text,summary text,color_index smallint,time_zone text,
    access_role text,is_primary boolean,is_reference boolean)
  ON CONFLICT (account_id,provider_calendar_id) DO UPDATE SET summary = EXCLUDED.summary,time_zone = EXCLUDED.time_zone,
    access_role = EXCLUDED.access_role,is_primary = EXCLUDED.is_primary,is_reference = EXCLUDED.is_reference,state = 'active',
    is_destination = c.is_destination AND EXCLUDED.access_role IN ('owner','writer') AND v_account.access_mode = 'read_write',
    read_enabled = c.read_enabled AND EXCLUDED.access_role <> 'free_busy_reader',
    sync_token = CASE WHEN c.state = 'active' AND c.access_role = EXCLUDED.access_role THEN c.sync_token END,
    page_token = CASE WHEN c.state = 'active' AND c.access_role = EXCLUDED.access_role THEN c.page_token END;

  UPDATE public.time_calendar_calendars c SET state = 'unavailable',is_destination = false
  WHERE c.account_id = v_account.id AND NOT EXISTS (
    SELECT FROM jsonb_array_elements(p_calendars) item WHERE item->>'provider_calendar_id' = c.provider_calendar_id
  );
  UPDATE public.time_plans p SET is_read_only = true,updated_by = NULL
  FROM public.time_calendar_links l JOIN public.time_calendar_calendars c ON c.id = l.calendar_id
  WHERE l.plan_id = p.id AND c.account_id = v_account.id AND p.source = 'calendar' AND NOT p.is_read_only
    AND (c.state <> 'active' OR c.access_role NOT IN ('owner','writer') OR v_account.access_mode = 'read_only');
  UPDATE public.time_calendar_accounts SET last_calendar_list_at = clock_timestamp() WHERE id = v_account.id;
  RETURN (SELECT coalesce(jsonb_agg((to_jsonb(c) - ARRAY['workspace_id','member_id','summary']) ||
    jsonb_build_object('loaded_ranges',public.time_calendar_loaded_ranges(c.id)) ORDER BY c.id),'[]')
    FROM public.time_calendar_calendars c WHERE c.account_id = v_account.id AND c.read_enabled AND c.state = 'active');
END;
$$;

CREATE OR REPLACE FUNCTION public.time_calendar_worker_reset_cursor(p_worker_id uuid,p_calendar_id uuid)
RETURNS void LANGUAGE plpgsql SECURITY DEFINER SET search_path = '' AS $$
BEGIN
  PERFORM public.time_calendar_worker_account(p_worker_id,
    (SELECT account_id FROM public.time_calendar_calendars WHERE id = p_calendar_id));
  DELETE FROM public.time_calendar_pending_deletions WHERE calendar_id = p_calendar_id AND NOT held;
  UPDATE public.time_calendar_calendars SET sync_token = NULL,page_token = NULL,full_sync_time_min = NULL
    WHERE id = p_calendar_id;
  UPDATE public.time_calendar_range_requests SET completed_at = NULL,page_token = NULL
    WHERE calendar_id = p_calendar_id;
END;
$$;

CREATE OR REPLACE FUNCTION public.time_calendar_worker_finish(
  p_worker_id uuid,p_account_id uuid,p_status text DEFAULT 'active',p_error_code text DEFAULT NULL,
  p_retry_at timestamptz DEFAULT NULL
) RETURNS void LANGUAGE plpgsql SECURITY DEFINER SET search_path = '' AS $$
DECLARE
  v_account public.time_calendar_accounts := public.time_calendar_worker_account(p_worker_id,p_account_id);
BEGIN
  IF p_status IS NULL OR p_status NOT IN ('active','delayed','error','needs_reauth','insufficient_scope','blocked_by_admin') THEN
    RAISE invalid_parameter_value USING MESSAGE = 'Invalid calendar worker status';
  END IF;
  UPDATE public.time_calendar_accounts SET status = p_status,status_detail = p_error_code,
    next_attempt_at = coalesce(p_retry_at,clock_timestamp() + interval '1 minute'),
    last_success_at = CASE WHEN p_status = 'active' THEN clock_timestamp() ELSE v_account.last_success_at END,
    consecutive_failures = CASE WHEN p_status = 'active' THEN 0 ELSE v_account.consecutive_failures + 1 END,
    worker_id = NULL,lease_expires_at = NULL WHERE id = v_account.id;
  INSERT INTO public.time_calendar_sync_log(account_id,result,error_code)
  VALUES (v_account.id,CASE WHEN p_status = 'active' THEN 'ok' ELSE 'error' END,p_error_code);
  DELETE FROM public.time_calendar_sync_log WHERE account_id = v_account.id AND id <= (
    SELECT id FROM public.time_calendar_sync_log WHERE account_id = v_account.id ORDER BY id DESC OFFSET 200 LIMIT 1
  );
END;
$$;

CREATE OR REPLACE FUNCTION public.time_calendar_visibility(p_share_mode text,p_google_visibility text)
RETURNS text LANGUAGE sql IMMUTABLE SET search_path = '' AS $$
  SELECT CASE WHEN p_share_mode = 'private' THEN 'private'
    WHEN p_share_mode = 'busy' OR p_google_visibility IN ('private','confidential') THEN 'busy' ELSE 'full' END;
$$;

CREATE OR REPLACE FUNCTION public.time_calendar_remove_imports(p_calendar_id uuid,p_keep_imported boolean,p_reason text)
RETURNS void LANGUAGE plpgsql SET search_path = '' AS $$
BEGIN
  UPDATE public.time_plans p SET is_read_only = false,updated_by = NULL,
    visibility = CASE WHEN p_reason = 'disconnected' THEN 'private' ELSE p.visibility END,
    deleted_at = CASE WHEN p_keep_imported THEN p.deleted_at ELSE coalesce(p.deleted_at,clock_timestamp()) END
  FROM public.time_calendar_links l WHERE l.calendar_id = p_calendar_id AND l.plan_id = p.id AND p.source = 'calendar';

  DELETE FROM public.time_calendar_outbox q USING public.time_calendar_links l
  WHERE q.link_id = l.id AND l.calendar_id = p_calendar_id;
  IF p_reason = 'disconnected' AND NOT p_keep_imported THEN
    DELETE FROM public.time_calendar_links WHERE calendar_id = p_calendar_id AND origin = 'google' AND plan_id IS NOT NULL;
  END IF;
  -- Tombstones keep a fresh import from duplicating retained local meetings or old Orbit exports.
  UPDATE public.time_calendar_links SET plan_id = NULL,state = 'detached',
    detached_at = coalesce(detached_at,clock_timestamp()),detached_reason = coalesce(detached_reason,p_reason),
    can_write = false,baseline = '{}',conflict = NULL,remote_etag = NULL,local_revision = NULL,
    last_pulled_at = NULL,last_pushed_at = NULL,error_code = NULL
  WHERE calendar_id = p_calendar_id AND (state = 'detached' OR origin = 'orbit' OR p_keep_imported OR p_reason = 'disconnected');
  UPDATE public.time_calendar_links SET state = 'paused',can_write = false,baseline = '{}',
    conflict = NULL,remote_etag = NULL,error_code = NULL
  WHERE calendar_id = p_calendar_id AND origin = 'google' AND plan_id IS NOT NULL;
  DELETE FROM public.time_calendar_channels WHERE calendar_id = p_calendar_id;
  DELETE FROM public.time_calendar_pending_deletions WHERE calendar_id = p_calendar_id;
END;
$$;

CREATE OR REPLACE FUNCTION public.time_calendar_update_calendar(p_workspace_id uuid,p_calendar_id uuid,p_patch jsonb)
RETURNS void LANGUAGE plpgsql SECURITY DEFINER SET search_path = '' AS $$
DECLARE
  v_account public.time_calendar_accounts := public.time_calendar_owner_account(p_workspace_id,
    (SELECT account_id FROM public.time_calendar_calendars WHERE id = p_calendar_id));
  v_old public.time_calendar_calendars;
  v_new public.time_calendar_calendars;
BEGIN
  IF jsonb_typeof(p_patch) IS DISTINCT FROM 'object' OR p_patch - ARRAY[
    'read_enabled','is_destination','team_id','share_mode','remind_for_imported','visible_in_view','color_index','keep_imported'
  ] <> '{}' THEN RAISE invalid_parameter_value USING MESSAGE = 'Invalid calendar settings'; END IF;
  SELECT * INTO STRICT v_old FROM public.time_calendar_calendars WHERE id = p_calendar_id FOR UPDATE;
  v_new := jsonb_populate_record(v_old,p_patch);
  IF v_new.read_enabled AND (v_new.state <> 'active' OR v_new.access_role = 'free_busy_reader')
    OR v_new.is_destination AND v_account.access_mode <> 'read_write' THEN
    RAISE invalid_parameter_value USING MESSAGE = 'Calendar permissions do not allow this setting';
  END IF;
  IF NOT EXISTS (SELECT FROM public.time_teams t JOIN public.time_team_members m ON m.team_id = t.id
    WHERE t.id = v_new.team_id AND t.workspace_id = p_workspace_id AND t.archived_at IS NULL
      AND m.member_id = v_account.member_id) THEN RAISE insufficient_privilege USING MESSAGE = 'Forbidden'; END IF;

  IF NOT v_new.read_enabled THEN v_new.is_destination := false; END IF;
  IF v_new.is_destination THEN
    UPDATE public.time_calendar_calendars SET is_destination = false WHERE account_id = v_account.id
      AND is_destination AND id <> p_calendar_id;
  END IF;
  UPDATE public.time_calendar_calendars SET
    read_enabled = v_new.read_enabled,is_destination = v_new.is_destination,team_id = v_new.team_id,
    share_mode = v_new.share_mode,remind_for_imported = v_new.remind_for_imported,visible_in_view = v_new.visible_in_view,
    color_index = v_new.color_index,
    sync_token = CASE WHEN v_new.read_enabled = v_old.read_enabled THEN sync_token END,
    page_token = CASE WHEN v_new.read_enabled = v_old.read_enabled THEN page_token END,
    full_sync_time_min = CASE WHEN v_new.read_enabled = v_old.read_enabled THEN full_sync_time_min END
  WHERE id = p_calendar_id;

  IF v_old.team_id <> v_new.team_id OR v_old.share_mode <> v_new.share_mode THEN
    UPDATE public.time_plans p SET team_id = v_new.team_id,
      visibility = public.time_calendar_visibility(v_new.share_mode,
        coalesce(e.payload->>'visibility',CASE WHEN e.id IS NULL OR e.status = 'cancelled' THEN 'private' END)),
      updated_by = NULL
    FROM public.time_calendar_links l
    LEFT JOIN public.time_calendar_events e ON e.calendar_id = l.calendar_id AND e.provider_event_id = l.provider_event_id
    WHERE p.id = l.plan_id AND l.calendar_id = p_calendar_id AND l.origin = 'google';
  END IF;
  IF v_old.read_enabled AND NOT v_new.read_enabled THEN
    PERFORM public.time_calendar_remove_imports(p_calendar_id,coalesce((p_patch->>'keep_imported')::boolean,false),'calendar_removed');
  END IF;
  UPDATE public.time_calendar_accounts SET next_attempt_at = now() WHERE id = v_account.id;
END;
$$;

CREATE OR REPLACE FUNCTION public.time_calendar_disconnect(p_workspace_id uuid,p_account_id uuid,p_keep_imported boolean DEFAULT false)
RETURNS void LANGUAGE plpgsql SECURITY DEFINER SET search_path = '' AS $$
DECLARE
  v_account public.time_calendar_accounts := public.time_calendar_owner_account(p_workspace_id,p_account_id);
  v_calendar uuid;
BEGIN
  FOR v_calendar IN SELECT id FROM public.time_calendar_calendars WHERE account_id = v_account.id LOOP
    PERFORM public.time_calendar_remove_imports(v_calendar,coalesce(p_keep_imported,false),'disconnected');
  END LOOP;
  DELETE FROM public.time_calendar_oauth_states WHERE member_id = v_account.member_id;
  DELETE FROM public.time_calendar_credentials WHERE account_id = v_account.id;
  DELETE FROM public.time_calendar_channels WHERE account_id = v_account.id;
  DELETE FROM public.time_calendar_sync_log WHERE account_id = v_account.id;
  DELETE FROM public.time_calendar_events e USING public.time_calendar_calendars c
    WHERE e.calendar_id = c.id AND c.account_id = v_account.id;
  DELETE FROM public.time_calendar_ignored i USING public.time_calendar_calendars c
    WHERE i.calendar_id = c.id AND c.account_id = v_account.id;
  UPDATE public.time_calendar_calendars SET summary = 'Google Calendar',color_index = 0,time_zone = NULL,
    access_role = 'free_busy_reader',is_primary = false,is_reference = false,read_enabled = false,is_destination = false,
    share_mode = 'private',remind_for_imported = true,visible_in_view = true,sync_token = NULL,page_token = NULL,
    full_sync_time_min = NULL,window_from = NULL,window_to = NULL,last_full_sync_at = NULL,last_incremental_at = NULL,state = 'removed'
  WHERE account_id = v_account.id;
  UPDATE public.time_calendar_accounts SET status = 'disconnected',status_detail = NULL,granted_scopes = '{}',
    worker_id = NULL,lease_expires_at = NULL,paused_at = NULL,last_calendar_list_at = NULL,calendar_list_sync_token = NULL,
    last_attempt_at = NULL,last_success_at = NULL,consecutive_failures = 0,next_attempt_at = 'infinity'
  WHERE id = v_account.id;
END;
$$;

CREATE OR REPLACE FUNCTION public.time_calendar_group_keys(p_group text)
RETURNS text[] LANGUAGE sql IMMUTABLE SET search_path = '' AS $$
  SELECT CASE WHEN p_group = 'time' THEN ARRAY['start','end','all_day','time_zone'] ELSE ARRAY[p_group] END;
$$;

CREATE OR REPLACE FUNCTION public.time_calendar_snapshot_group(p_snapshot jsonb,p_group text)
RETURNS jsonb LANGUAGE sql IMMUTABLE SET search_path = '' AS $$
  SELECT coalesce(jsonb_object_agg(key,value),'{}') FROM jsonb_each(p_snapshot)
  WHERE key = ANY(public.time_calendar_group_keys(p_group));
$$;

CREATE OR REPLACE FUNCTION public.time_calendar_groups_equal(p_left jsonb,p_right jsonb,p_group text)
RETURNS boolean LANGUAGE sql STABLE SET search_path = '' AS $$
  SELECT CASE WHEN p_group <> 'time' THEN p_left->>p_group IS NOT DISTINCT FROM p_right->>p_group
    WHEN (p_left->>'all_day')::boolean IS DISTINCT FROM (p_right->>'all_day')::boolean THEN false
    WHEN (p_left->>'all_day')::boolean THEN (p_left->>'start',p_left->>'end') IS NOT DISTINCT FROM
      (p_right->>'start',p_right->>'end')
    ELSE ((p_left->>'start')::timestamptz,(p_left->>'end')::timestamptz) IS NOT DISTINCT FROM
      ((p_right->>'start')::timestamptz,(p_right->>'end')::timestamptz) END;
$$;

CREATE OR REPLACE FUNCTION public.time_calendar_plan_snapshot(p_plan public.time_plans,p_settings jsonb)
RETURNS jsonb LANGUAGE sql STABLE SET search_path = '' AS $$
  SELECT jsonb_build_object(
    'title',CASE WHEN p_plan.kind = 'task' AND p_settings->>'export_title_mode' = 'generic' THEN 'Busy'
      ELSE coalesce(p_plan.title,(SELECT title FROM public.time_tasks WHERE id = p_plan.task_id),'Time slot') END,
    'start',CASE WHEN p_plan.time_mode = 'all_day' THEN p_plan.plan_date::text
      ELSE to_char(p_plan.starts_at AT TIME ZONE 'UTC','YYYY-MM-DD"T"HH24:MI:SS"Z"') END,
    'end',CASE WHEN p_plan.time_mode = 'all_day' THEN (p_plan.plan_date + p_plan.span_days)::text
      ELSE to_char((p_plan.starts_at + make_interval(mins => p_plan.duration_minutes)) AT TIME ZONE 'UTC',
        'YYYY-MM-DD"T"HH24:MI:SS"Z"') END,
    'all_day',p_plan.time_mode = 'all_day','time_zone',p_plan.time_zone,'notes',p_plan.notes,'location',p_plan.location);
$$;

CREATE OR REPLACE FUNCTION public.time_calendar_write_plan(
  p_plan public.time_plans,p_calendar public.time_calendar_calendars,p_event public.time_calendar_events,p_fields jsonb,
  p_read_only boolean,p_restore boolean
) RETURNS public.time_plans LANGUAGE plpgsql SET search_path = '' AS $$
DECLARE
  v_plan public.time_plans := p_plan;
  v_original_date date := p_plan.plan_date;
  v_start timestamptz;
  v_end timestamptz;
BEGIN
  IF p_fields ? 'title' THEN v_plan.title := p_fields->>'title'; END IF;
  IF p_fields ? 'notes' THEN v_plan.notes := p_fields->>'notes'; END IF;
  IF p_fields ? 'location' THEN v_plan.location := p_fields->>'location'; END IF;
  IF p_fields ? 'all_day' THEN
    v_plan.time_zone := public.time_calendar_member_zone(p_calendar.workspace_id,p_calendar.member_id);
    IF (p_fields->>'all_day')::boolean THEN
      v_plan.plan_date := (p_fields->>'start')::date;
      v_plan.starts_at := NULL;
      v_plan.duration_minutes := NULL;
      v_plan.span_days := greatest(1,least(366,(p_fields->>'end')::date - v_plan.plan_date));
      v_plan.time_mode := 'all_day';
    ELSE
      v_start := (p_fields->>'start')::timestamptz;
      v_end := (p_fields->>'end')::timestamptz;
      v_plan.starts_at := v_start;
      v_plan.plan_date := (v_start AT TIME ZONE v_plan.time_zone)::date;
      v_plan.duration_minutes := greatest(1,least(CASE v_plan.source WHEN 'native' THEN 1440 ELSE 527040 END,
        round(extract(epoch FROM v_end - v_start)/60)));
      v_plan.span_days := 1;
      v_plan.time_mode := 'timed';
    END IF;
    v_plan.estimate_minutes := NULL;
  END IF;
  IF v_plan.source = 'calendar' THEN
    v_plan.visibility := public.time_calendar_visibility(p_calendar.share_mode,p_event.payload->>'visibility');
    v_plan.is_read_only := p_read_only;
  END IF;
  IF p_restore THEN v_plan.deleted_at := NULL; END IF;
  IF v_original_date IS DISTINCT FROM v_plan.plan_date OR v_plan.id IS NULL THEN
    v_plan.sort_order := public.time_plan_append_order(p_calendar.member_id,v_plan.plan_date);
  END IF;
  IF v_plan.id IS NULL THEN
    INSERT INTO public.time_plans (workspace_id,team_id,member_id,kind,title,plan_date,time_zone,time_mode,starts_at,
      duration_minutes,location,notes,span_days,source,is_read_only,visibility,sort_order)
    VALUES (p_calendar.workspace_id,p_calendar.team_id,p_calendar.member_id,'meeting',v_plan.title,v_plan.plan_date,
      v_plan.time_zone,v_plan.time_mode,v_plan.starts_at,v_plan.duration_minutes,v_plan.location,v_plan.notes,
      v_plan.span_days,'calendar',v_plan.is_read_only,v_plan.visibility,v_plan.sort_order)
    RETURNING * INTO v_plan;
  ELSIF v_plan IS DISTINCT FROM p_plan THEN
    UPDATE public.time_plans SET title = v_plan.title,plan_date = v_plan.plan_date,time_zone = v_plan.time_zone,
      time_mode = v_plan.time_mode,starts_at = v_plan.starts_at,duration_minutes = v_plan.duration_minutes,
      location = v_plan.location,notes = v_plan.notes,estimate_minutes = v_plan.estimate_minutes,
      span_days = v_plan.span_days,is_read_only = v_plan.is_read_only,visibility = v_plan.visibility,
      sort_order = v_plan.sort_order,deleted_at = v_plan.deleted_at,updated_by = NULL
    WHERE id = v_plan.id RETURNING * INTO v_plan;
  END IF;
  RETURN v_plan;
END;
$$;

CREATE OR REPLACE FUNCTION public.time_calendar_mark_remote_deleted(p_link_id uuid)
RETURNS void LANGUAGE plpgsql SET search_path = '' AS $$
DECLARE
  v_plan uuid;
  v_origin text;
BEGIN
  SELECT plan_id,origin INTO v_plan,v_origin FROM public.time_calendar_links WHERE id = p_link_id AND state <> 'detached';
  IF v_plan IS NOT NULL THEN
    PERFORM 1 FROM public.time_plans WHERE id = v_plan FOR UPDATE;
    IF v_origin = 'google' AND EXISTS (SELECT FROM public.time_work_sessions WHERE plan_id = v_plan)
      IS NOT TRUE AND NOT EXISTS (SELECT FROM public.time_plans WHERE id = v_plan AND completed_at IS NOT NULL) THEN
      UPDATE public.time_plans SET deleted_at = clock_timestamp(),updated_by = NULL
      WHERE id = v_plan AND deleted_at IS NULL;
    END IF;
  END IF;
  UPDATE public.time_calendar_links SET state = 'remote_deleted',conflict = NULL,last_pulled_at = clock_timestamp()
    WHERE id = p_link_id AND state NOT IN ('detached','pending_export');
  DELETE FROM public.time_calendar_outbox WHERE link_id = p_link_id AND status IN ('pending','failed');
END;
$$;

CREATE OR REPLACE FUNCTION public.time_calendar_merge_event(
  p_worker_id uuid,p_calendar public.time_calendar_calendars,p_event jsonb
) RETURNS text LANGUAGE plpgsql SET search_path = '' AS $$
DECLARE
  v_account public.time_calendar_accounts;
  v_event public.time_calendar_events;
  v_remote jsonb := coalesce(p_event->'snapshot','{}');
  v_payload jsonb := coalesce(p_event->'payload','{}');
  v_link public.time_calendar_links;
  v_plan public.time_plans;
  v_local jsonb;
  v_changes jsonb := '{}'::jsonb;
  v_baseline jsonb;
  v_groups text[] := '{}'::text[];
  v_group text;
  v_remote_changed boolean;
  v_local_changed boolean;
  v_pending boolean := false;
  v_is_queued boolean;
  v_can_write boolean;
BEGIN
  SELECT * INTO STRICT v_account FROM public.time_calendar_accounts WHERE id = p_calendar.account_id AND worker_id = p_worker_id;
  IF p_event->>'status' <> 'cancelled' AND p_event->>'kind' <> 'master' THEN
    v_remote := jsonb_build_object(
      'title',left(coalesce(nullif(btrim(v_remote->>'title'),''),'Google Calendar event'),500),
      'start',v_remote->'start','end',v_remote->'end','all_day',v_remote->'all_day','time_zone',v_remote->'time_zone',
      'notes',left(v_remote->>'notes',10000),'location',left(v_remote->>'location',2000));
    IF v_remote->>'start' IS NULL OR v_remote->>'end' IS NULL OR v_remote->>'all_day' IS NULL THEN
      v_remote := '{}';
    END IF;
  END IF;
  INSERT INTO public.time_calendar_events AS e (calendar_id,provider_event_id,recurring_event_id,original_start,ical_uid,
    etag,remote_updated_at,status,kind,snapshot,payload,can_write)
  VALUES (p_calendar.id,p_event->>'provider_event_id',p_event->>'recurring_event_id',p_event->>'original_start',
    p_event->>'ical_uid',p_event->>'etag',(p_event->>'remote_updated_at')::timestamptz,p_event->>'status',p_event->>'kind',
    v_remote,v_payload,coalesce((p_event->>'can_write')::boolean,false))
  ON CONFLICT (calendar_id,provider_event_id) DO UPDATE SET recurring_event_id = coalesce(EXCLUDED.recurring_event_id,e.recurring_event_id),
    original_start = coalesce(EXCLUDED.original_start,e.original_start),ical_uid = coalesce(EXCLUDED.ical_uid,e.ical_uid),
    etag = EXCLUDED.etag,remote_updated_at = coalesce(EXCLUDED.remote_updated_at,e.remote_updated_at),status = EXCLUDED.status,
    kind = CASE WHEN EXCLUDED.status = 'cancelled' THEN e.kind ELSE EXCLUDED.kind END,snapshot = EXCLUDED.snapshot,
    payload = EXCLUDED.payload,can_write = EXCLUDED.can_write
  WHERE EXCLUDED.remote_updated_at IS NULL OR e.remote_updated_at IS NULL OR EXCLUDED.remote_updated_at >= e.remote_updated_at
  RETURNING * INTO v_event;
  IF NOT FOUND THEN RETURN NULL; END IF;

  IF v_event.status = 'cancelled' THEN
    FOR v_link IN SELECT l.* FROM public.time_calendar_links l WHERE l.calendar_id = p_calendar.id AND l.state NOT IN
      ('detached','pending_export','remote_deleted') AND (l.provider_event_id = v_event.provider_event_id
        OR l.recurring_event_id = v_event.provider_event_id) ORDER BY l.plan_id,l.id
    LOOP
      PERFORM public.time_calendar_mark_remote_deleted(v_link.id);
    END LOOP;
    RETURN 'removed';
  END IF;
  IF v_event.kind = 'master' OR v_remote = '{}' THEN RETURN NULL; END IF;

  SELECT * INTO v_link FROM public.time_calendar_links WHERE calendar_id = p_calendar.id
    AND provider_event_id = v_event.provider_event_id;
  IF v_link.id IS NULL AND v_event.original_start IS NOT NULL THEN
    SELECT * INTO v_link FROM public.time_calendar_links WHERE calendar_id = p_calendar.id
      AND recurring_event_id = v_event.recurring_event_id AND original_start = v_event.original_start
      ORDER BY (state = 'detached'),id LIMIT 1;
  END IF;
  v_can_write := v_event.can_write AND v_account.access_mode = 'read_write' AND p_calendar.access_role IN ('writer','owner');

  IF v_link.id IS NULL THEN
    IF NOT coalesce((p_event->>'importable')::boolean,false) OR EXISTS (
      SELECT FROM public.time_calendar_ignored i WHERE i.calendar_id = p_calendar.id AND
        (i.scope = 'event' AND i.provider_event_id = v_event.provider_event_id OR
         i.scope = 'series' AND i.provider_event_id = v_event.recurring_event_id)
    ) THEN RETURN NULL; END IF;
    v_plan.source := 'calendar';
    v_plan := public.time_calendar_write_plan(v_plan,p_calendar,v_event,v_remote,NOT v_can_write,false);
    INSERT INTO public.time_calendar_links (workspace_id,member_id,plan_id,calendar_id,provider_event_id,recurring_event_id,
      original_start,origin,state,can_write,baseline,remote_etag,local_revision,last_pulled_at)
    VALUES (p_calendar.workspace_id,p_calendar.member_id,v_plan.id,p_calendar.id,v_event.provider_event_id,
      v_event.recurring_event_id,v_event.original_start,'google',CASE WHEN v_can_write THEN 'synced' ELSE 'read_only' END,
      v_can_write,v_remote,v_event.etag,v_plan.revision,clock_timestamp());
    RETURN 'imported';
  END IF;

  IF v_link.plan_id IS NULL OR v_link.state = 'detached' THEN RETURN NULL; END IF;
  SELECT * INTO v_plan FROM public.time_plans WHERE id = v_link.plan_id FOR UPDATE;
  SELECT * INTO v_link FROM public.time_calendar_links WHERE id = v_link.id FOR UPDATE;
  IF v_plan.id IS NULL OR v_link.plan_id IS DISTINCT FROM v_plan.id THEN RETURN NULL; END IF;
  -- Exclusion is about the owner's declined response, not the import window:
  -- an existing projection can legitimately be outside this pull's window.
  IF v_link.origin = 'google' AND v_event.payload->>'self_response' = 'declined'
    AND NOT coalesce((v_account.settings->>'import_declined')::boolean,false) THEN
    UPDATE public.time_plans SET deleted_at = coalesce(deleted_at,clock_timestamp()),updated_by = NULL
      WHERE id = v_plan.id;
    UPDATE public.time_calendar_links SET state = 'paused',can_write = false,conflict = NULL,error_code = NULL,
      baseline = v_remote,remote_etag = v_event.etag,last_pulled_at = clock_timestamp() WHERE id = v_link.id;
    DELETE FROM public.time_calendar_outbox WHERE link_id = v_link.id AND status IN ('pending','failed');
    RETURN 'removed';
  END IF;
  -- An unstored insert response can be recovered using the preassigned Google ID.
  IF v_link.state = 'pending_export' THEN
    IF v_event.payload->>'orbit_plan_id' IS DISTINCT FROM v_plan.id::text THEN RETURN NULL; END IF;
    -- A failed insert's queued payload may already contain later local edits.
    -- Older uncertain inserts without a saved attempt conservatively retain those edits.
    v_link.baseline := coalesce(nullif(v_link.baseline,'{}'::jsonb),v_remote);
  END IF;
  v_is_queued := EXISTS (SELECT FROM public.time_calendar_outbox WHERE link_id = v_link.id
    AND status IN ('pending','in_flight','failed') AND op <> 'delete');
  v_local := public.time_calendar_plan_snapshot(v_plan,v_account.settings);
  v_baseline := v_link.baseline;
  FOREACH v_group IN ARRAY ARRAY['time','title','notes','location'] LOOP
    v_remote_changed := NOT public.time_calendar_groups_equal(v_link.baseline,v_remote,v_group);
    v_local_changed := NOT public.time_calendar_groups_equal(v_link.baseline,v_local,v_group) AND
      (v_is_queued OR v_link.state IN ('conflict','pending_push','error'));
    IF v_remote_changed AND v_local_changed AND NOT public.time_calendar_groups_equal(v_remote,v_local,v_group) THEN
      v_groups := array_append(v_groups,v_group);
    ELSIF v_remote_changed OR NOT v_local_changed THEN
      v_baseline := v_baseline || public.time_calendar_snapshot_group(v_remote,v_group);
      IF v_remote_changed AND (v_group <> 'title' OR v_plan.kind <> 'task' OR v_account.settings->>'export_title_mode' <> 'generic') THEN
        v_changes := v_changes || public.time_calendar_snapshot_group(v_remote,v_group);
      END IF;
    ELSE
      v_pending := true;
    END IF;
  END LOOP;
  v_plan := public.time_calendar_write_plan(v_plan,p_calendar,v_event,v_changes,NOT v_can_write,
    v_link.state IN ('remote_deleted','paused') AND v_link.origin = 'google');
  UPDATE public.time_calendar_links SET provider_event_id = v_event.provider_event_id,baseline = v_baseline,
    remote_etag = v_event.etag,local_revision = v_plan.revision,last_pulled_at = clock_timestamp(),can_write = v_can_write,
    state = CASE WHEN cardinality(v_groups) > 0 THEN 'conflict' WHEN NOT v_can_write THEN 'read_only'
      WHEN v_pending THEN 'pending_push' ELSE 'synced' END,
    conflict = CASE WHEN cardinality(v_groups) > 0 THEN jsonb_build_object('groups',v_groups,'remote',v_remote,
      'detected_at',coalesce(v_link.conflict->'detected_at',to_jsonb(clock_timestamp()))) END
  WHERE id = v_link.id;
  RETURN CASE WHEN cardinality(v_groups) > 0 THEN 'conflicts' ELSE 'updated' END;
END;
$$;

CREATE OR REPLACE FUNCTION public.time_calendar_worker_ingest(
  p_worker_id uuid,p_calendar_id uuid,p_events jsonb,p_next_page_token text,p_next_sync_token text,
  p_full_sync_time_min timestamptz,p_window_from date,p_window_to date,p_warning_count integer DEFAULT 0
) RETURNS jsonb LANGUAGE plpgsql SECURITY DEFINER SET search_path = '' AS $$
DECLARE
  v_account public.time_calendar_accounts := public.time_calendar_worker_account(p_worker_id,
    (SELECT account_id FROM public.time_calendar_calendars WHERE id = p_calendar_id));
  v_calendar public.time_calendar_calendars;
  v_event jsonb;
  v_result text;
  v_total bigint;
  v_vanished bigint;
  v_counts jsonb := jsonb_build_object('imported',0,'updated',0,'removed',0,'conflicts',0,'errors',p_warning_count);
BEGIN
  SELECT * INTO v_calendar FROM public.time_calendar_calendars WHERE id = p_calendar_id AND account_id = v_account.id
    AND state = 'active' AND read_enabled
    AND EXISTS (SELECT FROM public.time_team_members tm JOIN public.time_teams t ON t.id = tm.team_id
      WHERE tm.team_id = time_calendar_calendars.team_id AND tm.member_id = v_account.member_id AND t.archived_at IS NULL)
    FOR UPDATE;
  IF NOT FOUND THEN RAISE SQLSTATE 'PT409' USING MESSAGE = 'calendar_unavailable'; END IF;
  IF jsonb_typeof(p_events) IS DISTINCT FROM 'array' OR jsonb_array_length(p_events) > 5000
    OR (p_next_page_token IS NULL) = (p_next_sync_token IS NULL) THEN
    RAISE invalid_parameter_value USING MESSAGE = 'Invalid calendar page';
  END IF;
  FOR v_event IN SELECT value FROM jsonb_array_elements(p_events) LOOP
    IF v_event->>'status' = 'cancelled' THEN
      -- Across all pages, a vanished recurring master is counted by affected slots.
      INSERT INTO public.time_calendar_pending_deletions AS d (calendar_id,provider_event_id,event)
      VALUES (v_calendar.id,v_event->>'provider_event_id',v_event - ARRAY['snapshot','payload'])
      ON CONFLICT (calendar_id,provider_event_id) DO UPDATE SET event = EXCLUDED.event;
    ELSE
      DELETE FROM public.time_calendar_pending_deletions
      WHERE calendar_id = v_calendar.id AND provider_event_id = v_event->>'provider_event_id';
      v_result := public.time_calendar_merge_event(p_worker_id,v_calendar,v_event);
      IF v_result IS NOT NULL THEN
        v_counts := jsonb_set(v_counts,ARRAY[v_result],to_jsonb((v_counts->>v_result)::integer + 1));
      END IF;
    END IF;
  END LOOP;
  IF p_next_sync_token IS NOT NULL THEN
    SELECT count(*),count(*) FILTER (WHERE EXISTS (
      SELECT FROM public.time_calendar_pending_deletions d WHERE d.calendar_id = l.calendar_id AND NOT d.held
        AND d.provider_event_id IN (l.provider_event_id,l.recurring_event_id)
    )) INTO v_total,v_vanished
    FROM public.time_calendar_links l WHERE l.calendar_id = v_calendar.id AND l.origin = 'google'
      AND l.plan_id IS NOT NULL AND l.state NOT IN ('detached','remote_deleted');
    IF v_vanished > greatest(20,v_total * 0.25) THEN
      UPDATE public.time_calendar_pending_deletions SET held = true WHERE calendar_id = v_calendar.id AND NOT held;
      INSERT INTO public.time_calendar_sync_log(account_id,result,error_code) VALUES (v_account.id,'held','mass_delete_held');
      v_counts := v_counts || jsonb_build_object('held',v_vanished);
    ELSE
      FOR v_event IN DELETE FROM public.time_calendar_pending_deletions
        WHERE calendar_id = v_calendar.id AND NOT held RETURNING event LOOP
        PERFORM public.time_calendar_merge_event(p_worker_id,v_calendar,v_event);
      END LOOP;
      v_counts := jsonb_set(v_counts,'{removed}',to_jsonb((v_counts->>'removed')::bigint + v_vanished));
    END IF;
  END IF;
  UPDATE public.time_calendar_calendars SET page_token = p_next_page_token,
    sync_token = coalesce(p_next_sync_token,v_calendar.sync_token),
    full_sync_time_min = CASE WHEN p_next_page_token IS NOT NULL THEN p_full_sync_time_min END,
    window_from = CASE WHEN p_next_sync_token IS NOT NULL THEN coalesce(p_window_from,v_calendar.window_from)
      ELSE v_calendar.window_from END,
    window_to = CASE WHEN p_next_sync_token IS NOT NULL THEN coalesce(p_window_to,v_calendar.window_to)
      ELSE v_calendar.window_to END,
    last_full_sync_at = CASE WHEN v_calendar.sync_token IS NULL AND p_next_sync_token IS NOT NULL THEN clock_timestamp()
      ELSE v_calendar.last_full_sync_at END,
    last_incremental_at = CASE WHEN v_calendar.sync_token IS NOT NULL AND p_next_sync_token IS NOT NULL THEN clock_timestamp()
      ELSE v_calendar.last_incremental_at END
  WHERE id = v_calendar.id;
  RETURN v_counts;
END;
$$;

CREATE OR REPLACE FUNCTION public.time_calendar_worker_series(p_worker_id uuid,p_calendar_id uuid)
RETURNS jsonb LANGUAGE plpgsql SECURITY DEFINER SET search_path = '' AS $$
BEGIN
  PERFORM public.time_calendar_worker_account(p_worker_id,
    (SELECT account_id FROM public.time_calendar_calendars WHERE id = p_calendar_id));
  RETURN (SELECT coalesce(jsonb_agg(provider_event_id ORDER BY provider_event_id),'[]')
    FROM public.time_calendar_events WHERE calendar_id = p_calendar_id AND kind = 'master' AND status <> 'cancelled');
END;
$$;

CREATE OR REPLACE FUNCTION public.time_calendar_worker_calendar_error(p_worker_id uuid,p_calendar_id uuid,p_error_code text)
RETURNS void LANGUAGE plpgsql SECURITY DEFINER SET search_path = '' AS $$
DECLARE
  v_account public.time_calendar_accounts := public.time_calendar_worker_account(p_worker_id,
    (SELECT account_id FROM public.time_calendar_calendars WHERE id = p_calendar_id));
BEGIN
  UPDATE public.time_calendar_calendars SET state = 'unavailable',is_destination = false WHERE id = p_calendar_id;
  INSERT INTO public.time_calendar_sync_log(account_id,result,error_code) VALUES (v_account.id,'error',p_error_code);
END;
$$;

CREATE OR REPLACE FUNCTION public.time_calendar_read_level(p_plan public.time_plans)
RETURNS text LANGUAGE plpgsql STABLE SET search_path = '' AS $$
DECLARE
  v_actor uuid := public.time_current_member(p_plan.workspace_id);
  v_sponsor uuid;
  v_agent_read text;
BEGIN
  IF v_actor IS NULL OR NOT public.time_is_team_member(p_plan.team_id) THEN RETURN NULL; END IF;
  IF p_plan.source <> 'calendar' THEN RETURN 'full'; END IF;
  IF NOT EXISTS (SELECT FROM public.time_team_members tm JOIN public.time_members m ON m.id = tm.member_id
    JOIN public.time_teams t ON t.id = tm.team_id
    WHERE tm.team_id = p_plan.team_id AND tm.member_id = p_plan.member_id AND m.status = 'active'
      AND t.archived_at IS NULL) THEN RETURN NULL; END IF;
  IF v_actor = p_plan.member_id THEN RETURN 'full'; END IF;
  SELECT sponsor_member_id INTO v_sponsor FROM public.time_members WHERE id = v_actor;
  IF v_sponsor = p_plan.member_id THEN
    SELECT a.settings->>'agent_read' INTO v_agent_read FROM public.time_calendar_links l
    JOIN public.time_calendar_calendars c ON c.id = l.calendar_id
    JOIN public.time_calendar_accounts a ON a.id = c.account_id WHERE l.plan_id = p_plan.id;
    RETURN CASE v_agent_read WHEN 'details' THEN 'full' WHEN 'busy' THEN 'busy' END;
  END IF;
  RETURN NULLIF(p_plan.visibility,'private');
END;
$$;

CREATE OR REPLACE FUNCTION public.time_calendar_range(
  p_workspace_id uuid,p_from date,p_to date,p_member_id uuid DEFAULT NULL
) RETURNS jsonb LANGUAGE plpgsql STABLE SECURITY DEFINER SET search_path = '' AS $$
DECLARE
  v_actor uuid := public.time_current_member(p_workspace_id);
BEGIN
  IF v_actor IS NULL THEN RAISE insufficient_privilege USING MESSAGE = 'Forbidden'; END IF;
  IF p_from IS NULL OR p_to IS NULL OR NOT isfinite(p_from) OR NOT isfinite(p_to)
    OR p_to < p_from OR p_to - p_from > 366 THEN RAISE invalid_parameter_value USING MESSAGE = 'Invalid calendar range'; END IF;
  RETURN (
    WITH plans AS MATERIALIZED (
      SELECT p.*,public.time_calendar_read_level(p) AS read_level,
        to_jsonb(p) AS full_plan
      FROM public.time_plans p WHERE p.workspace_id = p_workspace_id AND p.deleted_at IS NULL
        AND (p_member_id IS NULL OR p.member_id = p_member_id)
        AND p.plan_date <= p_to AND (p.plan_date >= p_from OR
          p.span_days > 1 AND p.plan_date + p.span_days > p_from OR
          p.source = 'calendar' AND p.time_mode = 'timed'
            AND ((p.starts_at + make_interval(mins => p.duration_minutes)) AT TIME ZONE p.time_zone)::date >= p_from)
        AND (p.task_id IS NULL OR EXISTS (SELECT FROM public.time_tasks t
          WHERE t.id = p.task_id AND t.deleted_at IS NULL AND t.archived_at IS NULL))
    )
    SELECT coalesce(jsonb_agg(CASE WHEN p.read_level = 'busy' THEN jsonb_build_object(
        'id',md5(v_actor::text || p.id::text)::uuid,'workspace_id',p.workspace_id,'member_id',p.member_id,'team_id',p.team_id,
        'kind','meeting','title','Busy','plan_date',p.plan_date,'time_zone',p.time_zone,'time_mode',p.time_mode,
        'starts_at',p.starts_at,'duration_minutes',p.duration_minutes,'sort_order',p.sort_order,
        'visibility','busy','span_days',p.span_days)
      WHEN p.source = 'calendar' AND p.member_id <> v_actor THEN
        p.full_plan - ARRAY['created_by','updated_by','created_at','updated_at','is_read_only','source']
      WHEN l.id IS NOT NULL THEN p.full_plan || jsonb_build_object('calendar',jsonb_build_object(
        'link_id',l.id,'calendar_id',c.id,'can_write',l.can_write AND c.access_role IN ('writer','owner')
          AND a.access_mode = 'read_write','visible_in_view',c.visible_in_view,
        'state',CASE WHEN a.status NOT IN ('active','delayed','error') OR c.state <> 'active' OR NOT c.read_enabled THEN 'paused'
          WHEN c.access_role NOT IN ('writer','owner') OR a.access_mode = 'read_only' THEN 'read_only' ELSE l.state END))
      ELSE p.full_plan END ORDER BY p.plan_date,p.sort_order,p.id),'[]')
    FROM plans p LEFT JOIN public.time_calendar_links l ON l.plan_id = p.id AND p.member_id = v_actor
    LEFT JOIN public.time_calendar_calendars c ON c.id = l.calendar_id
    LEFT JOIN public.time_calendar_accounts a ON a.id = c.account_id
    WHERE p.read_level IS NOT NULL
  );
END;
$$;

REVOKE ALL ON FUNCTION public.time_calendar_worker_account(uuid,uuid),public.time_calendar_member_zone(uuid,uuid),
  public.time_calendar_worker_claim(uuid,int),public.time_calendar_worker_update_calendars(uuid,uuid,jsonb),
  public.time_calendar_worker_reset_cursor(uuid,uuid),public.time_calendar_worker_finish(uuid,uuid,text,text,timestamptz),
  public.time_calendar_visibility(text,text),public.time_calendar_remove_imports(uuid,boolean,text),
  public.time_calendar_update_calendar(uuid,uuid,jsonb),public.time_calendar_disconnect(uuid,uuid,boolean),
  public.time_calendar_group_keys(text),public.time_calendar_snapshot_group(jsonb,text),
  public.time_calendar_groups_equal(jsonb,jsonb,text),public.time_calendar_plan_snapshot(public.time_plans,jsonb),
  public.time_calendar_write_plan(public.time_plans,public.time_calendar_calendars,public.time_calendar_events,jsonb,boolean,boolean),
  public.time_calendar_mark_remote_deleted(uuid),public.time_calendar_merge_event(uuid,public.time_calendar_calendars,jsonb),
  public.time_calendar_worker_ingest(uuid,uuid,jsonb,text,text,timestamptz,date,date,integer),
  public.time_calendar_worker_series(uuid,uuid),public.time_calendar_worker_calendar_error(uuid,uuid,text),
  public.time_calendar_read_level(public.time_plans),public.time_calendar_range(uuid,date,date,uuid)
FROM PUBLIC,anon,authenticated,service_role;

GRANT EXECUTE ON FUNCTION public.time_calendar_update_calendar(uuid,uuid,jsonb),
  public.time_calendar_disconnect(uuid,uuid,boolean),public.time_calendar_range(uuid,date,date,uuid) TO authenticated;
GRANT EXECUTE ON FUNCTION public.time_calendar_worker_claim(uuid,int),public.time_calendar_worker_update_calendars(uuid,uuid,jsonb),
  public.time_calendar_worker_reset_cursor(uuid,uuid),public.time_calendar_worker_finish(uuid,uuid,text,text,timestamptz),
  public.time_calendar_worker_ingest(uuid,uuid,jsonb,text,text,timestamptz,date,date,integer),
  public.time_calendar_worker_series(uuid,uuid),public.time_calendar_worker_calendar_error(uuid,uuid,text) TO service_role;
