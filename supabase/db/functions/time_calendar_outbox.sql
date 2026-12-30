CREATE OR REPLACE FUNCTION public.time_calendar_patch(p_baseline jsonb,p_local jsonb,p_excluded text[] DEFAULT '{}')
RETURNS jsonb LANGUAGE plpgsql STABLE SET search_path = '' AS $$
DECLARE
  v_group text;
  v_patch jsonb := '{}'::jsonb;
BEGIN
  FOREACH v_group IN ARRAY ARRAY['time','title','notes','location'] LOOP
    IF NOT v_group = ANY(p_excluded) AND NOT public.time_calendar_groups_equal(p_baseline,p_local,v_group) THEN
      v_patch := v_patch || public.time_calendar_snapshot_group(p_local,v_group);
    END IF;
  END LOOP;
  RETURN v_patch;
END;
$$;

CREATE OR REPLACE FUNCTION public.time_calendar_queue(
  p_link public.time_calendar_links,p_op text,p_payload jsonb,p_revision integer,p_send_updates text DEFAULT 'none'
) RETURNS void LANGUAGE plpgsql SET search_path = '' AS $$
DECLARE
  v_account uuid;
BEGIN
  SELECT account_id INTO v_account FROM public.time_calendar_calendars WHERE id = p_link.calendar_id;
  IF NOT EXISTS (SELECT FROM public.time_calendar_outbox WHERE link_id = p_link.id AND status IN ('pending','failed'))
    AND (SELECT count(*) FROM public.time_calendar_outbox WHERE account_id = v_account
      AND status IN ('pending','failed','in_flight')) >= 5000 THEN
    UPDATE public.time_calendar_links SET error_code = 'queue_full',state = CASE WHEN state = 'conflict' THEN state ELSE 'error' END
      WHERE id = p_link.id;
    RETURN;
  END IF;
  IF p_op = 'patch' AND p_payload = '{}' THEN
    DELETE FROM public.time_calendar_outbox WHERE link_id = p_link.id AND op = 'patch' AND status IN ('pending','failed');
    RETURN;
  END IF;
  INSERT INTO public.time_calendar_outbox AS q (account_id,link_id,op,payload,local_revision,send_updates,delete_etag)
  VALUES (v_account,p_link.id,p_op,p_payload,p_revision,p_send_updates,
    CASE WHEN p_op = 'delete' THEN p_link.remote_etag END)
  ON CONFLICT (link_id) WHERE status IN ('pending','failed') DO UPDATE SET
    op = EXCLUDED.op,payload = EXCLUDED.payload,local_revision = EXCLUDED.local_revision,delete_etag = EXCLUDED.delete_etag,
    send_updates = EXCLUDED.send_updates,status = 'pending',next_attempt_at = now(),last_error_code = NULL,
    attempts = CASE WHEN q.op = EXCLUDED.op THEN q.attempts ELSE 0 END
  WHERE q.op <> 'delete' OR EXCLUDED.op = 'delete';
END;
$$;

CREATE OR REPLACE FUNCTION public.time_calendar_attach_plan(
  p_plan public.time_plans,p_calendar public.time_calendar_calendars,p_settings jsonb
) RETURNS uuid LANGUAGE plpgsql SET search_path = '' AS $$
DECLARE
  v_link_id uuid := gen_random_uuid();
  v_link public.time_calendar_links;
BEGIN
  INSERT INTO public.time_calendar_links (id,workspace_id,member_id,plan_id,calendar_id,provider_event_id,origin,
    state,can_write,local_revision)
  VALUES (v_link_id,p_plan.workspace_id,p_plan.member_id,p_plan.id,p_calendar.id,
    'orbit' || replace(p_plan.id::text,'-','') || replace(v_link_id::text,'-',''),'orbit','pending_export',true,p_plan.revision)
  RETURNING * INTO v_link;
  PERFORM public.time_calendar_queue(v_link,'insert',public.time_calendar_plan_snapshot(p_plan,p_settings),p_plan.revision);
  RETURN v_link.id;
END;
$$;

CREATE OR REPLACE FUNCTION public.time_calendar_detach_link(p_link_id uuid,p_reason text)
RETURNS void LANGUAGE plpgsql SET search_path = '' AS $$
DECLARE
  v_link public.time_calendar_links;
BEGIN
  SELECT * INTO v_link FROM public.time_calendar_links WHERE id = p_link_id;
  IF p_reason <> 'purged' AND v_link.plan_id IS NOT NULL AND v_link.origin = 'google' THEN
    UPDATE public.time_plans SET is_read_only = false,updated_by = NULL WHERE id = v_link.plan_id AND is_read_only;
  END IF;
  UPDATE public.time_calendar_links SET plan_id = NULL,state = 'detached',baseline = '{}',conflict = NULL,error_code = NULL,
    detached_at = clock_timestamp(),detached_reason = p_reason WHERE id = p_link_id AND state <> 'detached';
  DELETE FROM public.time_calendar_outbox WHERE link_id = p_link_id AND status IN ('pending','failed','dead');
END;
$$;

CREATE OR REPLACE FUNCTION public.time_calendar_owner_link(p_workspace_id uuid,p_link_id uuid)
RETURNS public.time_calendar_links LANGUAGE plpgsql SET search_path = '' AS $$
DECLARE
  v_member uuid := public.time_calendar_human(p_workspace_id);
  v_link public.time_calendar_links;
BEGIN
  SELECT * INTO v_link FROM public.time_calendar_links WHERE id = p_link_id AND workspace_id = p_workspace_id
    AND member_id = v_member AND state <> 'detached';
  IF NOT FOUND THEN RAISE insufficient_privilege USING MESSAGE = 'Forbidden'; END IF;
  PERFORM public.time_calendar_owner_account(p_workspace_id,
    (SELECT account_id FROM public.time_calendar_calendars WHERE id = v_link.calendar_id));
  PERFORM 1 FROM public.time_plans WHERE id = v_link.plan_id FOR UPDATE;
  SELECT * INTO v_link FROM public.time_calendar_links WHERE id = p_link_id AND state <> 'detached' FOR UPDATE;
  IF NOT FOUND THEN RAISE insufficient_privilege USING MESSAGE = 'Forbidden'; END IF;
  RETURN v_link;
END;
$$;

CREATE OR REPLACE FUNCTION public.time_calendar_set_export(
  p_workspace_id uuid,p_plan_id uuid,p_enabled boolean,p_calendar_id uuid DEFAULT NULL
) RETURNS uuid LANGUAGE plpgsql SECURITY DEFINER SET search_path = '' AS $$
DECLARE
  v_member uuid := public.time_calendar_human(p_workspace_id);
  v_calendar public.time_calendar_calendars;
  v_account public.time_calendar_accounts;
  v_plan public.time_plans;
  v_link public.time_calendar_links;
BEGIN
  IF p_enabled IS NULL THEN RAISE invalid_parameter_value USING MESSAGE = 'Invalid export choice'; END IF;
  IF p_enabled THEN
    SELECT c.* INTO v_calendar FROM public.time_calendar_calendars c
    JOIN public.time_calendar_accounts a ON a.id = c.account_id
    WHERE c.workspace_id = p_workspace_id AND c.member_id = v_member AND c.state = 'active' AND c.read_enabled
      AND c.access_role IN ('writer','owner') AND a.access_mode = 'read_write' AND a.status IN ('active','delayed','error','paused')
      AND (c.id = p_calendar_id OR p_calendar_id IS NULL AND c.is_destination)
    ORDER BY a.connected_at,c.id LIMIT 1;
    IF NOT FOUND THEN RAISE insufficient_privilege USING MESSAGE = 'Writable calendar unavailable'; END IF;
    v_account := public.time_calendar_owner_account(p_workspace_id,v_calendar.account_id);
  END IF;
  SELECT * INTO v_plan FROM public.time_plans WHERE id = p_plan_id AND workspace_id = p_workspace_id
    AND member_id = v_member AND deleted_at IS NULL FOR UPDATE;
  IF NOT FOUND OR NOT public.time_is_team_member(v_plan.team_id) THEN RAISE insufficient_privilege USING MESSAGE = 'Forbidden'; END IF;
  SELECT * INTO v_link FROM public.time_calendar_links WHERE plan_id = v_plan.id FOR UPDATE;
  IF NOT p_enabled THEN
    IF v_link.id IS NOT NULL THEN PERFORM public.time_calendar_detach_link(v_link.id,'only_in_orbit'); END IF;
    RETURN NULL;
  END IF;
  IF v_plan.time_mode = 'date_only' OR v_plan.source <> 'native' THEN
    RAISE invalid_parameter_value USING MESSAGE = 'Expected a scheduled Orbit slot';
  END IF;
  IF v_link.id IS NOT NULL THEN
    IF v_link.calendar_id = v_calendar.id THEN RETURN v_link.id; END IF;
    RAISE SQLSTATE 'PT409' USING MESSAGE = 'detach_before_changing_calendar';
  END IF;
  RETURN public.time_calendar_attach_plan(v_plan,v_calendar,v_account.settings);
END;
$$;

CREATE OR REPLACE FUNCTION public.time_calendar_detach(p_workspace_id uuid,p_link_id uuid)
RETURNS void LANGUAGE plpgsql SECURITY DEFINER SET search_path = '' AS $$
DECLARE
  v_link public.time_calendar_links := public.time_calendar_owner_link(p_workspace_id,p_link_id);
BEGIN
  PERFORM public.time_calendar_detach_link(v_link.id,'only_in_orbit');
END;
$$;

CREATE OR REPLACE FUNCTION public.time_calendar_delete_event(
  p_workspace_id uuid,p_link_id uuid,p_send_updates text DEFAULT 'none'
) RETURNS void LANGUAGE plpgsql SECURITY DEFINER SET search_path = '' AS $$
DECLARE
  v_link public.time_calendar_links := public.time_calendar_owner_link(p_workspace_id,p_link_id);
  v_calendar public.time_calendar_calendars;
BEGIN
  SELECT * INTO STRICT v_calendar FROM public.time_calendar_calendars WHERE id = v_link.calendar_id;
  IF NOT v_link.can_write OR v_calendar.access_role NOT IN ('writer','owner') OR NOT v_calendar.read_enabled OR NOT EXISTS (
    SELECT FROM public.time_calendar_accounts WHERE id = v_calendar.account_id AND access_mode = 'read_write'
  ) THEN
    RAISE insufficient_privilege USING MESSAGE = 'Calendar event is read only';
  END IF;
  IF v_link.state = 'pending_export' AND NOT EXISTS (
    SELECT FROM public.time_calendar_outbox WHERE link_id = v_link.id AND op = 'insert' AND attempts > 0
  ) THEN
    PERFORM public.time_calendar_detach_link(v_link.id,'only_in_orbit');
  ELSE
    PERFORM public.time_calendar_queue(v_link,'delete','{}',v_link.local_revision,p_send_updates);
  END IF;
END;
$$;

CREATE OR REPLACE FUNCTION public.time_calendar_recreate_event(p_workspace_id uuid,p_link_id uuid)
RETURNS uuid LANGUAGE plpgsql SECURITY DEFINER SET search_path = '' AS $$
DECLARE
  v_link public.time_calendar_links := public.time_calendar_owner_link(p_workspace_id,p_link_id);
  v_calendar public.time_calendar_calendars;
  v_account public.time_calendar_accounts;
  v_plan public.time_plans;
BEGIN
  SELECT * INTO STRICT v_calendar FROM public.time_calendar_calendars WHERE id = v_link.calendar_id;
  SELECT * INTO STRICT v_account FROM public.time_calendar_accounts WHERE id = v_calendar.account_id;
  SELECT * INTO STRICT v_plan FROM public.time_plans WHERE id = v_link.plan_id;
  IF v_account.access_mode <> 'read_write' OR v_calendar.access_role NOT IN ('writer','owner') OR NOT v_calendar.read_enabled
    OR v_link.state <> 'remote_deleted' OR v_link.recurring_event_id IS NOT NULL OR v_plan.deleted_at IS NOT NULL THEN
    RAISE invalid_parameter_value USING MESSAGE = 'This event cannot be recreated';
  END IF;
  PERFORM public.time_calendar_detach_link(v_link.id,'only_in_orbit');
  RETURN public.time_calendar_attach_plan(v_plan,v_calendar,v_account.settings);
END;
$$;

CREATE OR REPLACE FUNCTION public.time_calendar_worker_operation(p_outbox_id uuid)
RETURNS jsonb LANGUAGE sql STABLE SET search_path = '' AS $$
  SELECT jsonb_build_object('id',q.id,'op',q.op,'payload',q.payload,'send_updates',q.send_updates,
    'attempts',q.attempts,'created_at',q.created_at,'local_revision',q.local_revision,
    'calendar_id',c.id,'provider_calendar_id',c.provider_calendar_id,'provider_event_id',l.provider_event_id,
    'time_zone',c.time_zone,'access_role',c.access_role,'baseline',l.baseline,
    'remote_etag',CASE WHEN q.op = 'delete' THEN q.delete_etag ELSE l.remote_etag END,
    'plan_id',l.plan_id,'plan_date',p.plan_date,'series_id',p.series_id)
  FROM public.time_calendar_outbox q JOIN public.time_calendar_links l ON l.id = q.link_id
  JOIN public.time_calendar_calendars c ON c.id = l.calendar_id
  LEFT JOIN public.time_plans p ON p.id = l.plan_id WHERE q.id = p_outbox_id;
$$;

CREATE OR REPLACE FUNCTION public.time_calendar_worker_claim_outbox(p_worker_id uuid,p_account_id uuid)
RETURNS jsonb LANGUAGE plpgsql SECURITY DEFINER SET search_path = '' AS $$
DECLARE
  v_account public.time_calendar_accounts := public.time_calendar_worker_account(p_worker_id,p_account_id);
  v_op uuid;
BEGIN
  IF v_account.access_mode <> 'read_write' THEN RETURN NULL; END IF;
  -- When a worker dies mid-request, the new lease may safely retry the same Google ID.
  UPDATE public.time_calendar_outbox q SET status = CASE WHEN EXISTS (
    SELECT FROM public.time_calendar_outbox pending WHERE pending.link_id = q.link_id AND pending.status IN ('pending','failed')
  ) THEN 'done' ELSE 'pending' END,worker_id = NULL,next_attempt_at = now(),done_at = now()
  WHERE account_id = v_account.id AND status = 'in_flight' AND worker_id <> p_worker_id;
  SELECT q.id INTO v_op FROM public.time_calendar_outbox q
    JOIN public.time_calendar_links l ON l.id = q.link_id
    JOIN public.time_calendar_calendars c ON c.id = l.calendar_id
    WHERE q.account_id = v_account.id AND q.status IN ('pending','failed') AND q.next_attempt_at <= clock_timestamp()
      AND l.state NOT IN ('detached','remote_deleted') AND l.can_write
      AND c.state = 'active' AND c.read_enabled AND c.access_role IN ('writer','owner')
      AND EXISTS (SELECT FROM public.time_team_members tm JOIN public.time_teams t ON t.id = tm.team_id
        WHERE tm.team_id = c.team_id AND tm.member_id = c.member_id AND t.archived_at IS NULL)
      AND NOT EXISTS (SELECT FROM public.time_calendar_outbox busy WHERE busy.link_id = q.link_id AND busy.status = 'in_flight')
    ORDER BY q.next_attempt_at,q.created_at,q.id LIMIT 1 FOR UPDATE OF l,q SKIP LOCKED;
  IF NOT FOUND THEN RETURN NULL; END IF;
  -- Preserve the first attempted insert separately from the mutable queued edits.
  -- Retrying the preassigned Google ID cannot replace an event already inserted.
  UPDATE public.time_calendar_links l SET baseline = q.payload
  FROM public.time_calendar_outbox q WHERE q.id = v_op AND l.id = q.link_id
    AND q.op = 'insert' AND l.remote_etag IS NULL AND l.baseline = '{}';
  UPDATE public.time_calendar_outbox q SET status = 'in_flight',worker_id = p_worker_id,attempts = attempts + 1,
    op = CASE WHEN q.op = 'insert' AND l.remote_etag IS NOT NULL THEN 'patch' ELSE q.op END
  FROM public.time_calendar_links l WHERE q.id = v_op AND l.id = q.link_id;
  RETURN public.time_calendar_worker_operation(v_op);
END;
$$;

CREATE OR REPLACE FUNCTION public.time_calendar_worker_prepare_patch(p_worker_id uuid,p_outbox_id uuid,p_event jsonb)
RETURNS jsonb LANGUAGE plpgsql SECURITY DEFINER SET search_path = '' AS $$
DECLARE
  v_op public.time_calendar_outbox;
  v_account public.time_calendar_accounts;
  v_link public.time_calendar_links;
  v_calendar public.time_calendar_calendars;
  v_plan public.time_plans;
  v_payload jsonb;
BEGIN
  v_account := public.time_calendar_worker_account(p_worker_id,
    (SELECT account_id FROM public.time_calendar_outbox WHERE id = p_outbox_id));
  SELECT * INTO v_op FROM public.time_calendar_outbox WHERE id = p_outbox_id AND status = 'in_flight' AND worker_id = p_worker_id;
  IF NOT FOUND THEN RAISE SQLSTATE 'PT409' USING MESSAGE = 'calendar_worker_lease_lost'; END IF;
  SELECT * INTO STRICT v_link FROM public.time_calendar_links WHERE id = v_op.link_id;
  SELECT * INTO STRICT v_calendar FROM public.time_calendar_calendars WHERE id = v_link.calendar_id;
  IF p_event->>'provider_event_id' IS DISTINCT FROM v_link.provider_event_id THEN
    RAISE invalid_parameter_value USING MESSAGE = 'Calendar event identity mismatch';
  END IF;
  PERFORM public.time_calendar_merge_event(p_worker_id,v_calendar,p_event);
  SELECT * INTO STRICT v_link FROM public.time_calendar_links WHERE id = v_op.link_id;
  SELECT * INTO v_plan FROM public.time_plans WHERE id = v_link.plan_id;
  v_payload := public.time_calendar_patch(v_link.baseline,public.time_calendar_plan_snapshot(v_plan,v_account.settings),
    ARRAY(SELECT jsonb_array_elements_text(v_link.conflict->'groups')));
  IF v_plan.id IS NULL OR v_link.state = 'remote_deleted' OR NOT v_link.can_write OR v_payload = '{}' THEN
    UPDATE public.time_calendar_outbox SET status = 'done',worker_id = NULL,done_at = now() WHERE id = v_op.id;
    RETURN NULL;
  END IF;
  UPDATE public.time_calendar_outbox SET payload = v_payload,local_revision = v_plan.revision WHERE id = v_op.id;
  RETURN public.time_calendar_worker_operation(v_op.id);
END;
$$;

CREATE OR REPLACE FUNCTION public.time_calendar_worker_complete_outbox(
  p_worker_id uuid,p_outbox_id uuid,p_event jsonb DEFAULT NULL,p_error_code text DEFAULT NULL,p_retry_at timestamptz DEFAULT NULL
) RETURNS void LANGUAGE plpgsql SECURITY DEFINER SET search_path = '' AS $$
DECLARE
  v_account public.time_calendar_accounts := public.time_calendar_worker_account(p_worker_id,
    (SELECT account_id FROM public.time_calendar_outbox WHERE id = p_outbox_id));
  v_op public.time_calendar_outbox;
  v_link public.time_calendar_links;
  v_calendar public.time_calendar_calendars;
  v_plan public.time_plans;
  v_baseline jsonb;
  v_payload jsonb;
  v_pending boolean;
BEGIN
  SELECT * INTO v_op FROM public.time_calendar_outbox WHERE id = p_outbox_id AND status = 'in_flight' AND worker_id = p_worker_id;
  IF NOT FOUND THEN RAISE SQLSTATE 'PT409' USING MESSAGE = 'calendar_worker_lease_lost'; END IF;
  SELECT * INTO STRICT v_link FROM public.time_calendar_links WHERE id = v_op.link_id;
  SELECT * INTO v_plan FROM public.time_plans WHERE id = v_link.plan_id FOR UPDATE;
  SELECT * INTO STRICT v_link FROM public.time_calendar_links WHERE id = v_op.link_id FOR UPDATE;
  -- The account may have excluded this projection while a request was in flight.
  -- A stale success must not restore it or enqueue more remote writes.
  IF v_link.state IN ('detached','paused','remote_deleted') OR NOT v_link.can_write THEN
    UPDATE public.time_calendar_outbox SET status = 'done',worker_id = NULL,done_at = now() WHERE id = v_op.id;
    RETURN;
  END IF;
  v_pending := EXISTS (SELECT FROM public.time_calendar_outbox WHERE link_id = v_link.id AND status IN ('pending','failed'));
  IF p_error_code IS NOT NULL THEN
    UPDATE public.time_calendar_outbox SET
      status = CASE WHEN v_pending THEN 'done' WHEN p_retry_at IS NULL THEN 'dead' ELSE 'failed' END,
      worker_id = NULL,next_attempt_at = coalesce(p_retry_at,now()),done_at = now(),last_error_code = p_error_code
    WHERE id = v_op.id;
    IF NOT v_pending AND p_retry_at IS NULL THEN
      UPDATE public.time_calendar_links SET state = CASE WHEN conflict IS NULL THEN 'error' ELSE 'conflict' END,
        error_code = p_error_code WHERE id = v_link.id;
    END IF;
    RETURN;
  END IF;
  UPDATE public.time_calendar_outbox SET status = 'done',worker_id = NULL,done_at = now() WHERE id = v_op.id;
  IF v_op.op = 'delete' THEN
    PERFORM public.time_calendar_detach_link(v_link.id,'only_in_orbit');
    RETURN;
  END IF;
  IF p_event->>'provider_event_id' IS DISTINCT FROM v_link.provider_event_id OR p_event->>'status' = 'cancelled'
    OR jsonb_typeof(p_event->'snapshot') IS DISTINCT FROM 'object' THEN
    RAISE invalid_parameter_value USING MESSAGE = 'Invalid calendar response';
  END IF;
  SELECT * INTO STRICT v_calendar FROM public.time_calendar_calendars WHERE id = v_link.calendar_id;
  -- A retry may have a newer queued payload than the insert Google accepted.
  -- The saved first attempt is the merge base even for a 409 followed by GET.
  v_baseline := CASE WHEN v_op.op = 'insert' THEN
    coalesce(nullif(v_link.baseline,'{}'::jsonb),p_event->'snapshot')
    ELSE v_link.baseline || v_op.payload END;
  UPDATE public.time_calendar_links SET baseline = v_baseline,remote_etag = p_event->>'etag',last_pushed_at = now(),
    error_code = NULL,state = CASE WHEN conflict IS NOT NULL THEN 'conflict'
      WHEN v_op.op = 'insert' THEN 'pending_push' ELSE 'synced' END WHERE id = v_link.id;
  PERFORM public.time_calendar_merge_event(p_worker_id,v_calendar,p_event);
  SELECT * INTO STRICT v_link FROM public.time_calendar_links WHERE id = v_op.link_id;
  IF v_link.state IN ('detached','paused','remote_deleted') OR NOT v_link.can_write OR v_link.plan_id IS NULL THEN
    RETURN;
  END IF;
  SELECT * INTO STRICT v_plan FROM public.time_plans WHERE id = v_link.plan_id;
  v_payload := public.time_calendar_patch(v_link.baseline,public.time_calendar_plan_snapshot(v_plan,v_account.settings),
    ARRAY(SELECT jsonb_array_elements_text(v_link.conflict->'groups')));
  PERFORM public.time_calendar_queue(v_link,'patch',v_payload,v_plan.revision);
  UPDATE public.time_calendar_links SET state = 'pending_push' WHERE id = v_link.id AND state = 'synced'
    AND v_payload <> '{}';
END;
$$;

CREATE OR REPLACE FUNCTION public.time_calendar_resolve_conflict(
  p_workspace_id uuid,p_link_id uuid,p_group text,p_choice text
) RETURNS void LANGUAGE plpgsql SECURITY DEFINER SET search_path = '' AS $$
DECLARE
  v_link public.time_calendar_links := public.time_calendar_owner_link(p_workspace_id,p_link_id);
  v_calendar public.time_calendar_calendars;
  v_account public.time_calendar_accounts;
  v_event public.time_calendar_events;
  v_plan public.time_plans;
  v_remote jsonb;
  v_patch jsonb;
  v_groups text[];
BEGIN
  IF p_choice IS NULL OR p_choice NOT IN ('orbit','google') OR p_group IS NULL OR
    NOT coalesce((v_link.conflict->'groups') ? p_group,false) THEN
    RAISE invalid_parameter_value USING MESSAGE = 'Expected an unresolved calendar field group';
  END IF;
  SELECT * INTO STRICT v_calendar FROM public.time_calendar_calendars WHERE id = v_link.calendar_id;
  SELECT * INTO STRICT v_account FROM public.time_calendar_accounts WHERE id = v_calendar.account_id;
  IF p_choice = 'orbit' AND (NOT v_link.can_write OR v_calendar.access_role NOT IN ('owner','writer')
    OR v_account.access_mode <> 'read_write') THEN
    RAISE insufficient_privilege USING MESSAGE = 'Calendar event is read only';
  END IF;
  SELECT * INTO STRICT v_plan FROM public.time_plans WHERE id = v_link.plan_id;
  SELECT * INTO STRICT v_event FROM public.time_calendar_events
    WHERE calendar_id = v_link.calendar_id AND provider_event_id = v_link.provider_event_id;
  v_remote := public.time_calendar_snapshot_group(v_link.conflict->'remote',p_group);
  IF p_choice = 'google' THEN
    v_plan := public.time_calendar_write_plan(v_plan,v_calendar,v_event,v_remote,NOT v_link.can_write,false);
  END IF;
  v_groups := ARRAY(SELECT value FROM jsonb_array_elements_text(v_link.conflict->'groups') WHERE value <> p_group);
  v_link.baseline := v_link.baseline || v_remote;
  v_patch := public.time_calendar_patch(v_link.baseline,public.time_calendar_plan_snapshot(v_plan,v_account.settings),v_groups);
  UPDATE public.time_calendar_links SET baseline = v_link.baseline,local_revision = v_plan.revision,
    conflict = CASE WHEN cardinality(v_groups) > 0 THEN jsonb_set(v_link.conflict,'{groups}',to_jsonb(v_groups)) END,
    state = CASE WHEN cardinality(v_groups) > 0 THEN 'conflict' WHEN NOT v_link.can_write THEN 'read_only'
      WHEN v_patch <> '{}' THEN 'pending_push' ELSE 'synced' END
  WHERE id = v_link.id;
  IF v_link.can_write THEN PERFORM public.time_calendar_queue(v_link,'patch',v_patch,v_plan.revision); END IF;
END;
$$;

CREATE OR REPLACE FUNCTION public.time_calendar_attention(p_workspace_id uuid)
RETURNS jsonb LANGUAGE sql STABLE SECURITY DEFINER SET search_path = '' AS $$
  WITH owner AS (SELECT public.time_calendar_human(p_workspace_id) AS member_id),
  attention AS (
    SELECT l.id,l.plan_id,l.calendar_id,l.state,l.error_code,l.conflict,p.title,NULL::bigint AS held_count
    FROM public.time_calendar_links l LEFT JOIN public.time_plans p ON p.id = l.plan_id
    JOIN owner o ON o.member_id = l.member_id
    WHERE l.workspace_id = p_workspace_id AND l.state IN ('conflict','remote_deleted','error')
    UNION ALL
    SELECT c.id,NULL,c.id,'held','mass_delete_held',NULL,c.summary,count(*)
    FROM public.time_calendar_pending_deletions d JOIN public.time_calendar_calendars c ON c.id = d.calendar_id
    JOIN owner o ON o.member_id = c.member_id
    WHERE c.workspace_id = p_workspace_id AND d.held GROUP BY c.id
  )
  SELECT coalesce(jsonb_agg(to_jsonb(a) ORDER BY a.state,a.id),'[]') FROM attention a;
$$;

CREATE OR REPLACE FUNCTION public.time_calendar_resolve_deletions(p_workspace_id uuid,p_calendar_id uuid,p_apply boolean)
RETURNS void LANGUAGE plpgsql SECURITY DEFINER SET search_path = '' AS $$
DECLARE
  v_account public.time_calendar_accounts := public.time_calendar_owner_account(p_workspace_id,
    (SELECT account_id FROM public.time_calendar_calendars WHERE id = p_calendar_id));
  v_remote_id text;
  v_link uuid;
BEGIN
  FOR v_remote_id IN DELETE FROM public.time_calendar_pending_deletions
    WHERE calendar_id = p_calendar_id AND held RETURNING provider_event_id LOOP
    IF p_apply IS TRUE THEN
      FOR v_link IN SELECT id FROM public.time_calendar_links WHERE calendar_id = p_calendar_id
        AND v_remote_id IN (provider_event_id,recurring_event_id) AND member_id = v_account.member_id
        AND state NOT IN ('pending_export','remote_deleted','detached') ORDER BY plan_id,id LOOP
        PERFORM public.time_calendar_mark_remote_deleted(v_link);
      END LOOP;
    END IF;
  END LOOP;
END;
$$;

CREATE OR REPLACE FUNCTION public.time_calendar_plan_change()
RETURNS trigger LANGUAGE plpgsql SET search_path = '' AS $$
DECLARE
  v_link public.time_calendar_links;
  v_calendar public.time_calendar_calendars;
  v_settings jsonb;
  v_snapshot jsonb;
  v_patch jsonb;
BEGIN
  IF TG_OP = 'DELETE' THEN
    SELECT * INTO v_link FROM public.time_calendar_links WHERE plan_id = OLD.id FOR UPDATE;
    IF FOUND THEN PERFORM public.time_calendar_detach_link(v_link.id,'purged'); END IF;
    RETURN OLD;
  END IF;
  -- The generator has no updated_by. Only native series inserts are eligible
  -- in that case, never updates from remote projection or calendar settings.
  IF NEW.updated_by IS DISTINCT FROM NEW.member_id AND NOT (TG_OP = 'INSERT' AND NEW.updated_by IS NULL
    AND NEW.series_id IS NOT NULL
    AND NEW.kind IN ('meeting','task') AND NEW.source = 'native') THEN RETURN NEW; END IF;
  IF TG_OP = 'INSERT' THEN
    IF NEW.source <> 'native' OR NEW.time_mode = 'date_only' OR NEW.deleted_at IS NOT NULL THEN RETURN NEW; END IF;
    SELECT c.* INTO v_calendar FROM public.time_calendar_calendars c
    JOIN public.time_calendar_accounts a ON a.id = c.account_id
    WHERE c.member_id = NEW.member_id AND c.workspace_id = NEW.workspace_id AND c.is_destination
      AND c.read_enabled AND c.access_role IN ('writer','owner')
      AND c.state = 'active' AND a.status = 'active' AND a.access_mode = 'read_write'
      AND (a.settings->>'export_default' = 'all_timed' AND NEW.time_mode = 'timed'
        OR a.settings->>'export_default' = 'meetings' AND NEW.kind = 'meeting')
      AND (NEW.series_id IS NULL OR NEW.plan_date BETWEEN
        (statement_timestamp() AT TIME ZONE NEW.time_zone)::date AND
        (statement_timestamp() AT TIME ZONE NEW.time_zone)::date + (a.settings->>'export_horizon_days')::integer - 1)
    ORDER BY a.connected_at,c.id LIMIT 1;
    IF FOUND THEN
      SELECT settings INTO v_settings FROM public.time_calendar_accounts WHERE id = v_calendar.account_id;
      PERFORM public.time_calendar_attach_plan(NEW,v_calendar,v_settings);
    END IF;
    RETURN NEW;
  END IF;

  SELECT * INTO v_link FROM public.time_calendar_links WHERE plan_id = NEW.id FOR UPDATE;
  IF NOT FOUND OR v_link.state IN ('detached','remote_deleted') THEN RETURN NEW; END IF;
  IF NEW.deleted_at IS NOT NULL AND OLD.deleted_at IS NULL THEN
    IF NOT EXISTS (SELECT FROM public.time_calendar_outbox WHERE link_id = v_link.id AND op = 'delete'
      AND status IN ('pending','in_flight','failed')) THEN
      -- The general planner's trash action has no confirmation for deleting a Google event.
      PERFORM public.time_calendar_detach_link(v_link.id,'only_in_orbit');
    END IF;
    RETURN NEW;
  END IF;
  SELECT a.settings INTO STRICT v_settings FROM public.time_calendar_calendars c
  JOIN public.time_calendar_accounts a ON a.id = c.account_id WHERE c.id = v_link.calendar_id
    AND a.member_id = NEW.member_id;
  IF NOT v_link.can_write OR NEW.time_mode = 'date_only' OR NEW.deleted_at IS NOT NULL THEN RETURN NEW; END IF;
  v_snapshot := public.time_calendar_plan_snapshot(NEW,v_settings);
  IF v_snapshot = public.time_calendar_plan_snapshot(OLD,v_settings) THEN RETURN NEW; END IF;
  IF v_link.state = 'pending_export' THEN
    PERFORM public.time_calendar_queue(v_link,'insert',v_snapshot,NEW.revision);
  ELSE
    v_patch := public.time_calendar_patch(v_link.baseline,v_snapshot,
      ARRAY(SELECT jsonb_array_elements_text(v_link.conflict->'groups')));
    PERFORM public.time_calendar_queue(v_link,'patch',v_patch,NEW.revision);
    UPDATE public.time_calendar_links SET state = CASE WHEN v_patch = '{}' THEN 'synced' ELSE 'pending_push' END,
      error_code = NULL WHERE id = v_link.id AND conflict IS NULL AND state <> 'error';
  END IF;
  RETURN NEW;
END;
$$;

CREATE OR REPLACE FUNCTION public.time_calendar_suspend_member()
RETURNS trigger LANGUAGE plpgsql SET search_path = '' AS $$
BEGIN
  UPDATE public.time_calendar_accounts SET status = 'suspended',worker_id = NULL,lease_expires_at = NULL
    WHERE member_id = NEW.id AND status <> 'disconnected';
  DELETE FROM public.time_calendar_credentials k USING public.time_calendar_accounts a
    WHERE k.account_id = a.id AND a.member_id = NEW.id;
  DELETE FROM public.time_calendar_oauth_states WHERE member_id = NEW.id;
  DELETE FROM public.time_calendar_events e USING public.time_calendar_calendars c
    WHERE e.calendar_id = c.id AND c.member_id = NEW.id;
  DELETE FROM public.time_calendar_pending_deletions d USING public.time_calendar_calendars c
    WHERE d.calendar_id = c.id AND c.member_id = NEW.id;
  DELETE FROM public.time_calendar_range_requests r USING public.time_calendar_calendars c
    WHERE r.calendar_id = c.id AND c.member_id = NEW.id;
  UPDATE public.time_calendar_links SET baseline = '{}',conflict = NULL,state = 'paused' WHERE member_id = NEW.id
    AND state <> 'detached';
  UPDATE public.time_calendar_outbox q SET status = 'dead',worker_id = NULL,payload = '{}',done_at = now()
    FROM public.time_calendar_accounts a WHERE a.id = q.account_id AND a.member_id = NEW.id;
  UPDATE public.time_plans SET visibility = 'private',is_read_only = true,updated_by = NULL
    WHERE member_id = NEW.id AND source = 'calendar';
  RETURN NEW;
END;
$$;

REVOKE ALL ON FUNCTION public.time_calendar_patch(jsonb,jsonb,text[]),
  public.time_calendar_queue(public.time_calendar_links,text,jsonb,integer,text),
  public.time_calendar_attach_plan(public.time_plans,public.time_calendar_calendars,jsonb),
  public.time_calendar_detach_link(uuid,text),public.time_calendar_owner_link(uuid,uuid),
  public.time_calendar_set_export(uuid,uuid,boolean,uuid),public.time_calendar_detach(uuid,uuid),
  public.time_calendar_delete_event(uuid,uuid,text),public.time_calendar_recreate_event(uuid,uuid),
  public.time_calendar_worker_operation(uuid),public.time_calendar_worker_claim_outbox(uuid,uuid),
  public.time_calendar_worker_prepare_patch(uuid,uuid,jsonb),public.time_calendar_worker_complete_outbox(uuid,uuid,jsonb,text,timestamptz),
  public.time_calendar_resolve_conflict(uuid,uuid,text,text),public.time_calendar_attention(uuid),
  public.time_calendar_resolve_deletions(uuid,uuid,boolean),public.time_calendar_plan_change(),public.time_calendar_suspend_member()
FROM PUBLIC,anon,authenticated,service_role;

GRANT EXECUTE ON FUNCTION public.time_calendar_set_export(uuid,uuid,boolean,uuid),public.time_calendar_detach(uuid,uuid),
  public.time_calendar_delete_event(uuid,uuid,text),public.time_calendar_recreate_event(uuid,uuid),
  public.time_calendar_resolve_conflict(uuid,uuid,text,text),public.time_calendar_attention(uuid),
  public.time_calendar_resolve_deletions(uuid,uuid,boolean) TO authenticated;
GRANT EXECUTE ON FUNCTION public.time_calendar_worker_claim_outbox(uuid,uuid),public.time_calendar_worker_prepare_patch(uuid,uuid,jsonb),
  public.time_calendar_worker_complete_outbox(uuid,uuid,jsonb,text,timestamptz) TO service_role;
