-- Service-side visibility mirrors the planner's live scope without relying
-- on request claims. It also checks that the account still belongs to Time.
CREATE OR REPLACE FUNCTION public.time_notification_recipient_active(p_workspace_id uuid,p_member_id uuid)
RETURNS boolean LANGUAGE sql STABLE SET search_path = '' AS $$
  SELECT EXISTS (
    SELECT FROM public.time_members m JOIN public.time_workspaces w ON w.id = m.workspace_id
    WHERE m.id = p_member_id AND w.id = p_workspace_id AND w.deleted_at IS NULL
      AND m.auth_user_id IS NOT NULL AND m.kind = 'human' AND m.status = 'active'
      AND EXISTS (SELECT FROM public.allowed_users a WHERE a.auth_user_id = m.auth_user_id OR a.email = m.email)
      AND (m.role <> 'guest' OR (w.guest_access_enabled AND EXISTS (
        SELECT FROM public.time_team_members tm WHERE tm.member_id = m.id
      )))
  );
$$;

CREATE OR REPLACE FUNCTION public.time_notification_plan_visible(p_plan public.time_plans,p_member_id uuid)
RETURNS boolean LANGUAGE sql STABLE SET search_path = '' AS $$
  SELECT p_plan.deleted_at IS NULL AND NOT coalesce((to_jsonb(p_plan)->>'hidden_by_series')::boolean,false)
    AND (p_plan.source <> 'calendar' OR (p_plan.member_id = p_member_id AND NOT EXISTS (
      SELECT FROM public.time_calendar_links l JOIN public.time_calendar_calendars c ON c.id = l.calendar_id
      WHERE l.plan_id = p_plan.id AND NOT c.remind_for_imported
    )))
    AND EXISTS (
    SELECT FROM public.time_team_members tm WHERE tm.team_id = p_plan.team_id AND tm.member_id = p_member_id
  ) AND (p_plan.task_id IS NULL OR EXISTS (
    SELECT FROM public.time_tasks t WHERE t.id = p_plan.task_id AND t.team_id = p_plan.team_id
      AND t.deleted_at IS NULL AND t.archived_at IS NULL
  ));
$$;

CREATE OR REPLACE FUNCTION public.time_notification_subject_visible(
  p_workspace_id uuid,p_member_id uuid,p_entity_type text,p_entity_id uuid
) RETURNS boolean LANGUAGE sql STABLE SET search_path = '' AS $$
  SELECT public.time_notification_recipient_active(p_workspace_id,p_member_id) AND CASE p_entity_type
    WHEN 'member' THEN p_entity_id = p_member_id
    WHEN 'plan' THEN EXISTS (
      SELECT FROM public.time_plans p WHERE p.id = p_entity_id AND p.workspace_id = p_workspace_id
        AND p.member_id = p_member_id AND public.time_notification_plan_visible(p,p_member_id)
    )
    ELSE false END;
$$;

CREATE OR REPLACE FUNCTION public.time_can_read_notification(p_notification_id uuid)
RETURNS boolean LANGUAGE sql STABLE SECURITY DEFINER SET search_path = '' AS $$
  SELECT EXISTS (
    SELECT FROM public.time_notifications n
    WHERE n.id = p_notification_id AND n.deleted_at IS NULL
      AND (n.expires_at IS NULL OR n.expires_at > statement_timestamp())
      AND public.time_is_human_actor() AND n.recipient_member_id = public.time_current_member(n.workspace_id)
      AND public.time_notification_subject_visible(n.workspace_id,n.recipient_member_id,n.entity_type,n.entity_id)
  );
$$;

CREATE OR REPLACE FUNCTION public.time_notification_push_enabled(p_notice public.time_notifications)
RETURNS boolean LANGUAGE sql STABLE SET search_path = '' AS $$
  SELECT coalesce((s.prefs->'notifications'->>'push_enabled')::boolean,true)
    AND coalesce(pref.web_push,typ.web_push_default)
  FROM public.time_notification_types typ
  LEFT JOIN public.time_member_settings s ON s.member_id = p_notice.recipient_member_id
  LEFT JOIN public.time_notification_prefs pref ON pref.member_id = p_notice.recipient_member_id AND pref.category = typ.category
  WHERE typ.type = p_notice.type;
$$;

CREATE OR REPLACE FUNCTION public.time_queue_notification_delivery(p_notice public.time_notifications,p_due timestamptz)
RETURNS void LANGUAGE plpgsql SET search_path = '' AS $$
DECLARE
  v_can_push boolean := public.time_notification_push_enabled(p_notice);
BEGIN
  -- Pending Time deliveries belong to this queue. Earlier versions of the
  -- shared worker fetch every unsent digest, including types they do not know.
  INSERT INTO public.time_notification_deliveries(notification_id,scheduled_at,next_attempt_at,finished_at,suppressed_reason)
  VALUES (p_notice.id,p_due,p_due,CASE WHEN NOT v_can_push THEN p_due END,
    CASE WHEN NOT v_can_push THEN 'settings' END)
  ON CONFLICT (notification_id,scheduled_at) DO NOTHING;
END;
$$;

CREATE OR REPLACE FUNCTION public.time_emit_notification(
  p_type text,p_recipient_member_id uuid,p_entity_type text,p_entity_id uuid,p_payload jsonb,p_dedupe_key text,
  p_class text,p_expires_at timestamptz DEFAULT NULL,p_now timestamptz DEFAULT clock_timestamp(),
  p_delivery_at timestamptz DEFAULT NULL
) RETURNS uuid LANGUAGE plpgsql SET search_path = '' AS $$
DECLARE
  v_type public.time_notification_types;
  v_workspace_id uuid;
  v_notice public.time_notifications;
BEGIN
  SELECT * INTO v_type FROM public.time_notification_types WHERE type = p_type;
  IF NOT FOUND OR (v_type.entity_type,v_type.class) IS DISTINCT FROM (p_entity_type,p_class)
    OR jsonb_typeof(p_payload) IS DISTINCT FROM 'object' OR nullif(p_dedupe_key,'') IS NULL
    OR (p_class = 'transient' AND (p_expires_at IS NULL OR p_expires_at <= p_now)) THEN
    RAISE invalid_parameter_value USING MESSAGE = 'Invalid Time notification';
  END IF;
  SELECT workspace_id INTO v_workspace_id FROM public.time_members WHERE id = p_recipient_member_id;
  IF NOT public.time_notification_subject_visible(v_workspace_id,p_recipient_member_id,p_entity_type,p_entity_id) THEN
    RETURN NULL;
  END IF;
  INSERT INTO public.time_notifications(workspace_id,recipient_member_id,type,category,entity_type,entity_id,
    payload,dedupe_key,priority,class,expires_at,created_at,updated_at)
  VALUES (v_workspace_id,p_recipient_member_id,p_type,v_type.category,p_entity_type,p_entity_id,
    p_payload,p_dedupe_key,v_type.priority,p_class,p_expires_at,p_now,p_now)
  ON CONFLICT (recipient_member_id,dedupe_key) DO NOTHING RETURNING * INTO v_notice;
  IF FOUND THEN
    PERFORM public.time_queue_notification_delivery(v_notice,coalesce(p_delivery_at,p_now));
  ELSE
    SELECT id INTO v_notice.id FROM public.time_notifications
    WHERE recipient_member_id = p_recipient_member_id AND dedupe_key = p_dedupe_key;
  END IF;
  RETURN v_notice.id;
END;
$$;

CREATE OR REPLACE FUNCTION public.time_apply_notification_action(
  p_workspace_id uuid,p_notification_ids uuid[],p_action text,p_snoozed_until timestamptz DEFAULT NULL
) RETURNS void LANGUAGE plpgsql SECURITY DEFINER SET search_path = '' AS $$
DECLARE
  v_actor uuid := public.time_lock_actor(p_workspace_id,'guest');
  v_now timestamptz := clock_timestamp();
  v_count integer;
BEGIN
  IF p_action IS NULL OR p_action NOT IN ('read','unread','delete','snooze')
    OR coalesce(cardinality(p_notification_ids),0) = 0
    OR EXISTS (SELECT FROM unnest(p_notification_ids) id WHERE id IS NULL)
    OR (p_action = 'snooze' AND (p_snoozed_until IS NULL OR NOT isfinite(p_snoozed_until) OR p_snoozed_until <= v_now))
    OR (p_action <> 'snooze' AND p_snoozed_until IS NOT NULL) THEN
    RAISE invalid_parameter_value USING MESSAGE = 'Invalid notification action';
  END IF;
  UPDATE public.time_notifications n SET
    read_at = CASE p_action WHEN 'read' THEN coalesce(n.read_at,v_now) WHEN 'unread' THEN NULL ELSE n.read_at END,
    snoozed_until = CASE WHEN p_action = 'snooze' THEN p_snoozed_until ELSE n.snoozed_until END,
    deleted_at = CASE WHEN p_action = 'delete' THEN v_now ELSE n.deleted_at END,
    updated_at = v_now
  WHERE n.id = ANY(p_notification_ids) AND n.workspace_id = p_workspace_id AND n.recipient_member_id = v_actor
    AND public.time_can_read_notification(n.id)
    AND (p_action <> 'snooze' OR (n.resolved_at IS NULL AND (n.expires_at IS NULL OR p_snoozed_until < n.expires_at)));
  GET DIAGNOSTICS v_count = ROW_COUNT;
  IF v_count <> (SELECT count(DISTINCT id) FROM unnest(p_notification_ids) id) THEN
    RAISE insufficient_privilege USING MESSAGE = 'Notification is unavailable for this action';
  END IF;
  IF p_action = 'snooze' THEN
    UPDATE public.time_notification_deliveries SET finished_at = v_now,suppressed_reason = 'snoozed'
    WHERE notification_id = ANY(p_notification_ids) AND finished_at IS NULL;
  END IF;
END;
$$;

CREATE OR REPLACE FUNCTION public.time_save_notification_preferences(p_workspace_id uuid,p_patch jsonb)
RETURNS void LANGUAGE plpgsql SECURITY DEFINER SET search_path = '' AS $$
DECLARE
  v_actor uuid := public.time_lock_actor(p_workspace_id,'guest');
  v_globals jsonb;
  v_categories jsonb := coalesce(p_patch->'categories','{}');
  v_category record;
  v_offsets smallint[];
  v_changed timestamptz := clock_timestamp();
BEGIN
  IF jsonb_typeof(p_patch) IS DISTINCT FROM 'object' OR p_patch - ARRAY[
    'categories','push_enabled','badge','show_content_on_lock_screen','reminders_enabled','reminder_offsets_minutes',
    'morning_digest_enabled','morning_digest_time'
  ] <> '{}' OR EXISTS (
    SELECT FROM jsonb_each(p_patch) f(key,value) WHERE CASE key
      WHEN 'categories' THEN jsonb_typeof(value) <> 'object'
      WHEN 'badge' THEN jsonb_typeof(value) <> 'string' OR value#>>'{}' NOT IN ('important','all','off')
      WHEN 'morning_digest_time' THEN jsonb_typeof(value) <> 'string' OR value#>>'{}' !~ '^([01][0-9]|2[0-3]):[0-5][0-9]$'
      WHEN 'reminder_offsets_minutes' THEN jsonb_typeof(value) <> 'array'
      ELSE jsonb_typeof(value) <> 'boolean' END
  ) THEN RAISE invalid_parameter_value USING MESSAGE = 'Invalid notification preferences'; END IF;

  FOR v_category IN SELECT * FROM jsonb_each(v_categories) LOOP
    IF NOT EXISTS (SELECT FROM public.time_notification_types t WHERE t.category = v_category.key)
      OR jsonb_typeof(v_category.value) <> 'object' OR v_category.value - ARRAY['web_push','email'] <> '{}'
      OR (v_category.value ? 'web_push' AND jsonb_typeof(v_category.value->'web_push') <> 'boolean')
      OR (v_category.value ? 'email' AND (jsonb_typeof(v_category.value->'email') <> 'string'
        OR v_category.value->>'email' NOT IN ('off','digest','instant'))) THEN
      RAISE invalid_parameter_value USING MESSAGE = 'Invalid notification category preferences';
    END IF;
    INSERT INTO public.time_notification_prefs AS pref(workspace_id,member_id,category,web_push,email)
    VALUES (p_workspace_id,v_actor,v_category.key,coalesce((v_category.value->>'web_push')::boolean,true),
      coalesce(v_category.value->>'email','off'))
    ON CONFLICT (member_id,category) DO UPDATE SET
      web_push = coalesce((v_category.value->>'web_push')::boolean,pref.web_push),
      email = coalesce(v_category.value->>'email',pref.email);
  END LOOP;

  SELECT coalesce(jsonb_object_agg(f.key,f.value),'{}') INTO v_globals
  FROM jsonb_each(p_patch) f(key,value) WHERE f.key IN ('push_enabled','badge','show_content_on_lock_screen');
  IF v_globals <> '{}' THEN
    INSERT INTO public.time_member_settings AS s(workspace_id,member_id,prefs,created_by,updated_by)
    VALUES (p_workspace_id,v_actor,jsonb_build_object('notifications',v_globals),v_actor,v_actor)
    ON CONFLICT (member_id) DO UPDATE SET prefs = jsonb_set(s.prefs,'{notifications}',
      CASE WHEN jsonb_typeof(s.prefs->'notifications') = 'object' THEN s.prefs->'notifications' ELSE '{}' END || v_globals),
      updated_by = v_actor;
  END IF;

  IF p_patch ? 'reminder_offsets_minutes' THEN
    IF jsonb_array_length(p_patch->'reminder_offsets_minutes') > 4 OR EXISTS (
      SELECT FROM jsonb_array_elements(p_patch->'reminder_offsets_minutes') AS item(value)
      WHERE CASE WHEN value::text ~ '^[0-9]{1,4}$' THEN value::text::integer > 1440 ELSE true END
    ) THEN RAISE invalid_parameter_value USING MESSAGE = 'Invalid reminder offsets'; END IF;
    SELECT ARRAY(SELECT DISTINCT value::smallint FROM jsonb_array_elements_text(p_patch->'reminder_offsets_minutes') AS item(value)
      ORDER BY value::smallint DESC) INTO v_offsets;
  END IF;

  IF p_patch ?| ARRAY['reminders_enabled','reminder_offsets_minutes','morning_digest_enabled','morning_digest_time'] THEN
    INSERT INTO public.time_planner_preferences(workspace_id,member_id,created_by,updated_by)
    VALUES (p_workspace_id,v_actor,v_actor,v_actor) ON CONFLICT (member_id) DO NOTHING;
    UPDATE public.time_planner_preferences pref SET
      reminders_enabled = coalesce((p_patch->>'reminders_enabled')::boolean,pref.reminders_enabled),
      reminder_offsets_minutes = coalesce(v_offsets,pref.reminder_offsets_minutes),
      reminders_updated_at = CASE WHEN (coalesce(v_offsets,pref.reminder_offsets_minutes),
        coalesce((p_patch->>'reminders_enabled')::boolean,pref.reminders_enabled))
        IS DISTINCT FROM (pref.reminder_offsets_minutes,pref.reminders_enabled) THEN v_changed ELSE pref.reminders_updated_at END,
      morning_digest_enabled = coalesce((p_patch->>'morning_digest_enabled')::boolean,pref.morning_digest_enabled),
      morning_digest_time = coalesce((p_patch->>'morning_digest_time')::time,pref.morning_digest_time),
      revision = pref.revision + 1,updated_at = v_changed,updated_by = v_actor
    WHERE pref.member_id = v_actor;
  END IF;
END;
$$;

CREATE OR REPLACE FUNCTION public.time_send_test_notification(p_workspace_id uuid)
RETURNS uuid LANGUAGE plpgsql SECURITY DEFINER SET search_path = '' AS $$
DECLARE
  v_actor uuid := public.time_lock_actor(p_workspace_id,'guest');
  v_now timestamptz := clock_timestamp();
BEGIN
  RETURN public.time_emit_notification('system.test_notification',v_actor,'member',v_actor,'{}',
    'test:' || extract(epoch FROM date_trunc('minute',v_now))::bigint,'transient',v_now + interval '10 minutes',v_now);
END;
$$;

CREATE OR REPLACE FUNCTION public.time_dispatch_plan_reminders(p_now timestamptz DEFAULT clock_timestamp())
RETURNS void LANGUAGE plpgsql SET search_path = '' AS $$
DECLARE
  v_due record;
  v_notice public.time_notifications;
  v_today integer;
  v_overdue integer;
BEGIN
  -- Probe the starts_at index once per configured offset. The nominal due
  -- time must follow the latest scheduling edit and preference change.
  FOR v_due IN
    WITH offsets AS (
      SELECT unnest(reminder_offsets_minutes) AS minutes FROM public.time_planner_preferences WHERE reminders_enabled
      UNION SELECT 30
      UNION SELECT 10
    )
    SELECT p.id,p.member_id,p.starts_at,p.plan_date,o.minutes,coalesce(p.title,t.title) AS title,project.name AS project_name
    FROM offsets o
    JOIN public.time_plans p ON p.starts_at > p_now + make_interval(mins => o.minutes - 1)
      AND p.starts_at <= p_now + make_interval(mins => o.minutes)
    LEFT JOIN public.time_planner_preferences pref ON pref.member_id = p.member_id
    LEFT JOIN public.time_tasks t ON t.id = p.task_id
    LEFT JOIN public.time_projects project ON project.id = t.project_id AND project.deleted_at IS NULL
    WHERE p.time_mode = 'timed' AND p.completed_at IS NULL AND p.canceled_at IS NULL AND p.deleted_at IS NULL
      AND o.minutes = ANY(coalesce(pref.reminder_offsets_minutes,'{30,10}'))
      AND coalesce(pref.reminders_enabled,true)
      AND (o.minutes = 0 OR p.starts_at > p_now)
      AND p.starts_at - make_interval(mins => o.minutes) >= greatest(p.created_at,p.reminder_schedule_changed_at,pref.reminders_updated_at)
      AND public.time_notification_plan_visible(p,p.member_id)
      AND public.time_notification_recipient_active(p.workspace_id,p.member_id)
    FOR UPDATE OF p SKIP LOCKED
  LOOP
    PERFORM public.time_emit_notification('plan.reminder',v_due.member_id,'plan',v_due.id,
      jsonb_build_object('title',v_due.title,'project',v_due.project_name,'starts_at',v_due.starts_at,
        'plan_date',v_due.plan_date,'offset_minutes',v_due.minutes),
      'plan.reminder:' || v_due.id || ':' || v_due.minutes || ':' || extract(epoch FROM v_due.starts_at),
      'transient',v_due.starts_at + CASE WHEN v_due.minutes = 0 THEN interval '1 minute' ELSE interval '0' END,p_now,
      v_due.starts_at - make_interval(mins => v_due.minutes));
  END LOOP;

  FOR v_due IN
    SELECT pref.member_id,member_day.today
    FROM public.time_planner_preferences pref
    JOIN public.time_workspaces w ON w.id = pref.workspace_id
    LEFT JOIN public.time_member_settings s ON s.member_id = pref.member_id
    CROSS JOIN LATERAL (SELECT coalesce(s.time_zone,w.time_zone) AS zone) tz
    CROSS JOIN LATERAL (SELECT (p_now AT TIME ZONE tz.zone)::date AS today) member_day
    CROSS JOIN LATERAL (SELECT (member_day.today + pref.morning_digest_time) AT TIME ZONE tz.zone AS due_at) due
    WHERE pref.morning_digest_enabled AND due.due_at <= p_now AND due.due_at > p_now - interval '1 minute'
      AND public.time_notification_recipient_active(pref.workspace_id,pref.member_id)
  LOOP
    SELECT count(*) FILTER (WHERE p.plan_date = v_due.today),
      count(*) FILTER (WHERE p.plan_date < v_due.today AND p.kind = 'task' AND p.completed_at IS NULL)
    INTO v_today,v_overdue
    FROM public.time_plans p WHERE p.member_id = v_due.member_id AND p.plan_date <= v_due.today
      AND p.canceled_at IS NULL AND p.deleted_at IS NULL AND public.time_notification_plan_visible(p,p.member_id);

    PERFORM public.time_emit_notification('plan.morning_digest',v_due.member_id,'member',v_due.member_id,
      jsonb_build_object('date',v_due.today,'planned',v_today,'overdue',v_overdue),
      'plan.morning_digest:' || v_due.today,'persistent',NULL,p_now);
  END LOOP;

  FOR v_notice IN
    UPDATE public.time_notifications n SET snoozed_until = NULL,read_at = NULL,updated_at = p_now
    WHERE n.snoozed_until <= p_now AND n.deleted_at IS NULL AND n.resolved_at IS NULL
      AND (n.expires_at IS NULL OR n.expires_at > p_now)
      AND public.time_notification_subject_visible(n.workspace_id,n.recipient_member_id,n.entity_type,n.entity_id)
    RETURNING *
  LOOP
    PERFORM public.time_queue_notification_delivery(v_notice,p_now);
  END LOOP;

  -- Leave only a tombstone for a retained dedupe key. The inbox and
  -- transport never return private content from an expired row.
  WITH inbox AS (
    SELECT n.id,row_number() OVER (PARTITION BY n.recipient_member_id ORDER BY n.updated_at DESC,n.id) AS position
    FROM public.time_notifications n WHERE n.deleted_at IS NULL
  )
  UPDATE public.time_notifications n SET deleted_at = p_now,payload = '{}',updated_at = p_now
  FROM inbox WHERE n.id = inbox.id
    AND (n.expires_at <= p_now OR (n.read_at IS NOT NULL AND n.snoozed_until IS NULL
      AND (inbox.position > 2000 OR n.read_at < p_now - interval '90 days')));
END;
$$;

CREATE OR REPLACE FUNCTION public.time_claim_notification_deliveries(
  p_now timestamptz DEFAULT clock_timestamp(),p_limit integer DEFAULT 100
) RETURNS TABLE(
  delivery_id uuid,notification_id uuid,auth_user_id uuid,notification_type text,entity_id uuid,
  payload jsonb,locale text,time_zone text,hide_content boolean,attempt integer,expires_at timestamptz
) LANGUAGE plpgsql SECURITY DEFINER SET search_path = '' AS $$
DECLARE
  v_delivery public.time_notification_deliveries;
  v_notice public.time_notifications;
  v_recipient record;
  v_reason text;
BEGIN
  IF p_limit IS NULL OR p_limit NOT BETWEEN 1 AND 100 THEN
    RAISE invalid_parameter_value USING MESSAGE = 'Invalid delivery claim limit';
  END IF;
  FOR v_delivery IN
    SELECT d.* FROM public.time_notification_deliveries d
    WHERE d.finished_at IS NULL AND d.next_attempt_at <= p_now AND (d.lease_until IS NULL OR d.lease_until <= p_now)
    ORDER BY d.next_attempt_at,d.id LIMIT p_limit FOR UPDATE SKIP LOCKED
  LOOP
    SELECT * INTO STRICT v_notice FROM public.time_notifications n WHERE n.id = v_delivery.notification_id;
    SELECT m.auth_user_id,coalesce(s.time_zone,w.time_zone) AS zone,
      CASE WHEN s.prefs->>'locale' IN ('ru','en') THEN s.prefs->>'locale' ELSE w.default_locale END AS language,
      NOT coalesce((s.prefs->'notifications'->>'show_content_on_lock_screen')::boolean,true) AS hide
    INTO STRICT v_recipient
    FROM public.time_members m JOIN public.time_workspaces w ON w.id = m.workspace_id
    LEFT JOIN public.time_member_settings s ON s.member_id = m.id WHERE m.id = v_notice.recipient_member_id;

    v_reason := CASE
      WHEN NOT public.time_notification_push_enabled(v_notice) THEN 'settings'
      WHEN v_notice.read_at IS NOT NULL THEN 'read'
      WHEN v_notice.resolved_at IS NOT NULL THEN 'resolved'
      WHEN v_notice.snoozed_until > p_now THEN 'snoozed'
      WHEN v_notice.expires_at <= p_now THEN 'expired'
      WHEN v_notice.type = 'plan.reminder' AND v_delivery.attempt_count = 0
        AND p_now >= v_delivery.scheduled_at + interval '1 minute' THEN 'past_due'
      WHEN v_notice.deleted_at IS NOT NULL OR NOT public.time_notification_subject_visible(
        v_notice.workspace_id,v_notice.recipient_member_id,v_notice.entity_type,v_notice.entity_id) THEN 'unavailable'
      WHEN v_delivery.attempt_count >= 3 OR p_now >= v_delivery.scheduled_at + interval '10 minutes' THEN 'retry_limit'
      WHEN NOT EXISTS (SELECT FROM public.push_subscriptions s WHERE s.auth_user_id = v_recipient.auth_user_id) THEN 'no_subscription'
    END;
    IF v_reason IS NOT NULL THEN
      UPDATE public.time_notification_deliveries d SET finished_at = p_now,suppressed_reason = v_reason
      WHERE d.id = v_delivery.id;
    ELSE
      UPDATE public.time_notification_deliveries d SET lease_until = p_now + interval '2 minutes',
        attempt_count = d.attempt_count + 1
      WHERE d.id = v_delivery.id;
      RETURN QUERY SELECT v_delivery.id,v_notice.id,v_recipient.auth_user_id,v_notice.type,
        v_notice.entity_id,v_notice.payload,v_recipient.language,v_recipient.zone,v_recipient.hide,
        v_delivery.attempt_count + 1,v_notice.expires_at;
    END IF;
  END LOOP;
END;
$$;

CREATE OR REPLACE FUNCTION public.time_finish_notification_delivery(
  p_delivery_id uuid,p_attempt integer,p_outcome text,p_now timestamptz DEFAULT clock_timestamp()
) RETURNS void LANGUAGE plpgsql SECURITY DEFINER SET search_path = '' AS $$
DECLARE
  v_delivery public.time_notification_deliveries;
  v_retry boolean;
BEGIN
  IF p_outcome IS NULL OR p_outcome NOT IN ('sent','failed','no_subscription','expired') THEN
    RAISE invalid_parameter_value USING MESSAGE = 'Invalid delivery outcome';
  END IF;
  IF p_now IS NULL THEN
    RAISE invalid_parameter_value USING MESSAGE = 'Invalid delivery completion time';
  END IF;
  SELECT * INTO v_delivery FROM public.time_notification_deliveries WHERE id = p_delivery_id
    AND finished_at IS NULL AND attempt_count = p_attempt AND lease_until IS NOT NULL FOR UPDATE;
  IF NOT FOUND THEN RETURN; END IF;
  v_retry := p_outcome = 'failed' AND p_attempt < 3
    AND p_now + make_interval(mins => p_attempt) < v_delivery.scheduled_at + interval '10 minutes';
  IF p_outcome = 'sent' THEN
    IF v_delivery.digest_id IS NULL THEN
      INSERT INTO public.notification_digests(auth_user_id,type,scheduled_at,payload_json,sent_at)
      SELECT m.auth_user_id,'time',v_delivery.scheduled_at,jsonb_build_object('notification_id',n.id),p_now
      FROM public.time_notifications n JOIN public.time_members m ON m.id = n.recipient_member_id
      WHERE n.id = v_delivery.notification_id AND m.auth_user_id IS NOT NULL
      RETURNING id INTO v_delivery.digest_id;
    ELSE
      UPDATE public.notification_digests SET sent_at = p_now WHERE id = v_delivery.digest_id;
    END IF;
  END IF;
  UPDATE public.time_notification_deliveries SET next_attempt_at = p_now + make_interval(mins => p_attempt),
    finished_at = CASE WHEN NOT v_retry THEN p_now END,lease_until = NULL,
    suppressed_reason = CASE WHEN NOT v_retry AND p_outcome <> 'sent' THEN p_outcome END,
    attempt_log = attempt_log || jsonb_build_array(jsonb_build_object('at',p_now,'outcome',p_outcome,'attempt',p_attempt)),
    digest_id = v_delivery.digest_id
  WHERE id = p_delivery_id;
END;
$$;

REVOKE ALL ON FUNCTION public.time_notification_recipient_active(uuid,uuid),
  public.time_notification_plan_visible(public.time_plans,uuid),public.time_notification_subject_visible(uuid,uuid,text,uuid),
  public.time_can_read_notification(uuid),public.time_notification_push_enabled(public.time_notifications),
  public.time_queue_notification_delivery(public.time_notifications,timestamptz),
  public.time_emit_notification(text,uuid,text,uuid,jsonb,text,text,timestamptz,timestamptz,timestamptz),
  public.time_apply_notification_action(uuid,uuid[],text,timestamptz),public.time_save_notification_preferences(uuid,jsonb),
  public.time_send_test_notification(uuid),public.time_dispatch_plan_reminders(timestamptz),
  public.time_claim_notification_deliveries(timestamptz,integer),
  public.time_finish_notification_delivery(uuid,integer,text,timestamptz)
  FROM PUBLIC,anon,authenticated,service_role;
GRANT EXECUTE ON FUNCTION public.time_can_read_notification(uuid),
  public.time_apply_notification_action(uuid,uuid[],text,timestamptz),public.time_save_notification_preferences(uuid,jsonb),
  public.time_send_test_notification(uuid) TO authenticated;
GRANT EXECUTE ON FUNCTION public.time_claim_notification_deliveries(timestamptz,integer),
  public.time_finish_notification_delivery(uuid,integer,text,timestamptz) TO service_role;
