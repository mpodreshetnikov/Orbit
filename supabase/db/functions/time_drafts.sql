CREATE OR REPLACE FUNCTION public.time_draft_live_grant(p_workspace_id uuid,p_grant_id uuid,p_agent_id uuid,p_sponsor_id uuid)
RETURNS boolean LANGUAGE sql STABLE SET search_path = '' AS $$
  SELECT EXISTS (SELECT FROM public.time_agent_grants g
    JOIN public.time_members a ON a.id = g.agent_member_id AND a.kind = 'agent' AND a.status = 'active'
    JOIN public.time_members s ON s.id = g.sponsor_member_id AND s.kind = 'human' AND s.status = 'active'
    JOIN public.mcp_oauth_grants o ON o.id = g.grant_id AND o.auth_user_id = s.auth_user_id
    JOIN public.mcp_oauth_clients c ON c.client_id = o.client_id AND c.client_id = a.agent_client_id
    WHERE g.workspace_id = p_workspace_id AND g.grant_id = p_grant_id AND g.agent_member_id = p_agent_id
      AND g.sponsor_member_id = p_sponsor_id AND a.sponsor_member_id = p_sponsor_id AND g.revoked_at IS NULL
      AND s.role IN ('owner','admin','member')
      AND o.revoked_at IS NULL AND c.disabled_at IS NULL AND ARRAY['time:read','time:draft'] <@ g.scopes
      AND ARRAY['time:read','time:draft'] <@ string_to_array(o.scope,' ')
      AND greatest(o.access_token_expires_at,o.refresh_token_expires_at) > statement_timestamp()
      AND public.time_agent_consent_is_live(p_workspace_id,g.consented_team_id,p_agent_id,p_sponsor_id)
      AND public.time_notification_recipient_active(p_workspace_id,p_sponsor_id));
$$;

CREATE OR REPLACE FUNCTION public.time_require_draft_agent(p_workspace_id uuid)
RETURNS public.time_agent_grants LANGUAGE plpgsql SET search_path = '' AS $$
DECLARE
  v_actor uuid := public.time_current_member(p_workspace_id);
  v_grant public.time_agent_grants;
BEGIN
  IF v_actor IS NULL OR public.time_is_human_actor() OR jsonb_typeof(auth.jwt()->'time_scopes') IS DISTINCT FROM 'array'
    OR NOT (auth.jwt()->'time_scopes') ?& ARRAY['time:read','time:draft'] THEN
    RAISE insufficient_privilege USING MESSAGE = 'forbidden_scope';
  END IF;
  PERFORM FROM public.time_workspaces WHERE id = p_workspace_id AND deleted_at IS NULL FOR NO KEY UPDATE;
  SELECT * INTO v_grant FROM public.time_agent_grants WHERE grant_id::text = auth.jwt()->>'time_grant'
    AND workspace_id = p_workspace_id AND agent_member_id = v_actor FOR NO KEY UPDATE;
  IF NOT FOUND OR NOT public.time_draft_live_grant(p_workspace_id,v_grant.grant_id,v_actor,v_grant.sponsor_member_id) THEN
    RAISE insufficient_privilege USING MESSAGE = 'agent_not_registered';
  END IF;
  RETURN v_grant;
END;
$$;

CREATE OR REPLACE FUNCTION public.time_draft_team_visible(p_workspace_id uuid,p_team_id uuid,p_agent_id uuid,p_sponsor_id uuid,p_grant_id uuid)
RETURNS boolean LANGUAGE sql STABLE SET search_path = '' AS $$
  SELECT p_team_id IS NULL OR EXISTS (SELECT FROM public.time_teams t
    JOIN public.time_team_members a ON a.team_id = t.id AND a.member_id = p_agent_id
    JOIN public.time_team_members s ON s.team_id = t.id AND s.member_id = p_sponsor_id
    JOIN public.time_agent_grants g ON g.grant_id = p_grant_id AND g.workspace_id = t.workspace_id
    WHERE t.id = p_team_id AND t.workspace_id = p_workspace_id AND t.archived_at IS NULL
      AND (g.consented_team_id IS NULL OR g.consented_team_id = p_team_id));
$$;

CREATE OR REPLACE FUNCTION public.time_can_read_draft(p_draft_id uuid)
RETURNS boolean LANGUAGE sql STABLE SECURITY DEFINER SET search_path = '' AS $$
  SELECT EXISTS (SELECT FROM public.time_drafts d WHERE d.id = p_draft_id
    AND public.time_current_member(d.workspace_id) = CASE WHEN public.time_is_human_actor()
      THEN d.sponsor_member_id ELSE d.agent_member_id END
    AND (public.time_is_human_actor() OR EXISTS (SELECT FROM public.time_agent_grants source
      JOIN public.time_agent_grants caller ON caller.grant_id::text = auth.jwt()->>'time_grant'
      WHERE source.grant_id = d.grant_id AND caller.workspace_id = d.workspace_id AND caller.agent_member_id = d.agent_member_id
        AND source.consented_team_id IS NOT DISTINCT FROM caller.consented_team_id))
    AND NOT EXISTS (SELECT FROM public.time_draft_ops op WHERE op.draft_id = d.id
      AND op.team_id IS NOT NULL AND NOT public.time_is_team_member(op.team_id))
    AND (public.time_is_human_actor() OR NOT EXISTS (SELECT FROM public.time_draft_ops op
      WHERE op.draft_id = d.id AND op.base_snapshot->>'source' = 'calendar'
        AND NOT EXISTS (SELECT FROM public.time_plans p WHERE p.id = op.target_id AND p.workspace_id = d.workspace_id
          AND p.deleted_at IS NULL AND public.time_calendar_read_level(p) = 'full')))
    AND (public.time_is_human_actor() OR NOT EXISTS (SELECT FROM public.time_draft_ops op
      JOIN public.time_workspaces w ON w.id = op.workspace_id WHERE op.draft_id = d.id AND op.target_id IS NOT NULL
        AND (op.op_type LIKE 'interval.%' OR op.op_type = 'session.reassign')
        AND (op.team_id IS NULL OR w.member_time_visibility <> 'everyone' OR op.op_type = 'interval.restore'))));
$$;

CREATE OR REPLACE FUNCTION public.time_draft_work_target_visible(p_draft public.time_drafts,p_type text,p_id uuid)
RETURNS boolean LANGUAGE sql STABLE SET search_path = '' AS $$
  SELECT EXISTS (SELECT FROM public.time_workspaces w WHERE w.id = p_draft.workspace_id AND w.member_time_visibility = 'everyone')
    AND CASE WHEN p_type = 'session.reassign' THEN EXISTS (
      SELECT FROM public.time_work_sessions s WHERE s.id = p_id AND s.workspace_id = p_draft.workspace_id
        AND s.member_id = p_draft.sponsor_member_id AND s.deleted_at IS NULL
        AND EXISTS (SELECT FROM public.time_work_intervals i WHERE i.session_id = s.id AND i.deleted_at IS NULL)
        -- Reassignment replaces the snapshots of every interval in the session.
        AND NOT EXISTS (SELECT FROM public.time_work_intervals i WHERE i.session_id = s.id AND (
          i.team_id_snapshot IS NULL OR NOT public.time_draft_team_visible(p_draft.workspace_id,i.team_id_snapshot,
            p_draft.agent_member_id,p_draft.sponsor_member_id,p_draft.grant_id)))
    ) ELSE EXISTS (
      SELECT FROM public.time_work_intervals i WHERE i.id = p_id AND i.workspace_id = p_draft.workspace_id
        AND i.member_id = p_draft.sponsor_member_id AND i.deleted_at IS NULL AND i.team_id_snapshot IS NOT NULL
        AND public.time_draft_team_visible(p_draft.workspace_id,i.team_id_snapshot,
          p_draft.agent_member_id,p_draft.sponsor_member_id,p_draft.grant_id)
    ) END;
$$;

CREATE OR REPLACE FUNCTION public.time_draft_target_snapshot(p_workspace_id uuid,p_owner uuid,p_domain text,p_id uuid)
RETURNS jsonb LANGUAGE plpgsql STABLE SET search_path = '' AS $$
DECLARE
  v_current jsonb;
BEGIN
  CASE p_domain
    WHEN 'task' THEN
      SELECT jsonb_build_object('id',t.id,'revision',t.revision,'team_id',t.team_id,'title',t.title,
        'identifier',g.key || '-' || t.number,'state_id',t.state_id,'priority',t.priority,'estimate',t.estimate,'due_date',t.due_date,
        'description',left(t.description,4000),'assignee_member_id',t.assignee_member_id,'archived_at',t.archived_at)
      INTO v_current FROM public.time_tasks t JOIN public.time_teams g ON g.id = t.team_id
      WHERE t.workspace_id = p_workspace_id AND t.id = p_id AND t.deleted_at IS NULL AND t.archived_at IS NULL;
    WHEN 'plan' THEN
      SELECT to_jsonb(p) - ARRAY['created_by','updated_by','created_at','updated_at','closed_by_event_id','reminder_schedule_changed_at']
      INTO v_current FROM public.time_plans p WHERE p.workspace_id = p_workspace_id AND p.id = p_id AND p.member_id = p_owner
        AND (p.source = 'native' OR public.time_calendar_read_level(p) = 'full')
        AND p.deleted_at IS NULL AND (p.task_id IS NULL OR EXISTS (SELECT FROM public.time_tasks t
          WHERE t.id = p.task_id AND t.deleted_at IS NULL AND t.archived_at IS NULL));
    WHEN 'interval' THEN
      SELECT jsonb_build_object('id',i.id,'revision',i.revision,'team_id',i.team_id_snapshot,'start_at',i.start_at,
        'end_at',i.end_at,'tz',i.tz,'title',coalesce(i.task_title_snapshot,s.title),'deleted_at',i.deleted_at)
      INTO v_current FROM public.time_work_intervals i JOIN public.time_work_sessions s ON s.id = i.session_id
      WHERE i.workspace_id = p_workspace_id AND i.id = p_id AND i.member_id = p_owner AND i.end_at IS NOT NULL AND s.deleted_at IS NULL;
    WHEN 'session' THEN
      SELECT jsonb_build_object('id',s.id,'revision',s.revision,'team_id',(SELECT i.team_id_snapshot FROM public.time_work_intervals i
        WHERE i.session_id = s.id ORDER BY i.start_at,i.id LIMIT 1),'task_id',s.task_id,'title',s.title,'note',s.note)
      INTO v_current FROM public.time_work_sessions s WHERE s.workspace_id = p_workspace_id AND s.id = p_id
        AND s.member_id = p_owner AND s.finished_at IS NOT NULL AND s.deleted_at IS NULL;
  END CASE;
  RETURN v_current;
END;
$$;

CREATE OR REPLACE FUNCTION public.time_validate_draft_args(p_type text,p_args jsonb)
RETURNS void LANGUAGE plpgsql SET search_path = '' AS $$
DECLARE
  v_allowed text[];
  v_fields jsonb := coalesce(p_args->'fields','{}');
BEGIN
  IF jsonb_typeof(p_args) IS DISTINCT FROM 'object' OR octet_length(p_args::text) > 32768 THEN
    RAISE invalid_parameter_value USING MESSAGE = 'invalid_args';
  END IF;
  CASE p_type
    WHEN 'task.create' THEN
      IF p_args - ARRAY['team_id','title','fields'] <> '{}' OR jsonb_typeof(p_args->'team_id') IS DISTINCT FROM 'string'
        OR jsonb_typeof(p_args->'title') IS DISTINCT FROM 'string' OR p_args->>'title' !~ '[^[:space:]]'
        OR char_length(p_args->>'title') > 500 OR v_fields - ARRAY['description','priority','estimate','due_date',
          'state_id','assignee_member_id','project_id','direction_id','parent_task_id'] <> '{}' THEN
        RAISE invalid_parameter_value USING MESSAGE = 'invalid_args';
      END IF;
      PERFORM public.time_validate_task_patch(v_fields,true);
      RETURN;
    WHEN 'task.update' THEN
      IF p_args = '{}' OR p_args - ARRAY['title','description','priority','estimate','due_date','assignee_member_id'] <> '{}' THEN
        RAISE invalid_parameter_value USING MESSAGE = 'invalid_args';
      END IF;
      PERFORM public.time_validate_task_patch(p_args,false);
      RETURN;
    WHEN 'plan.create','plan.update','plan.move' THEN
      PERFORM public.time_validate_plan_fields(p_args,split_part(p_type,'.',2));
      IF p_args ?| ARRAY['new_task','member_id'] OR (p_type = 'plan.create' AND NOT (
        (p_args->>'kind' = 'task' AND p_args ? 'task_id') OR
        (p_args->>'kind' = 'meeting' AND p_args ?& ARRAY['team_id','title'] AND NOT p_args ? 'task_id')
      )) THEN RAISE invalid_parameter_value USING MESSAGE = 'invalid_args'; END IF;
      RETURN;
    WHEN 'task.set_state' THEN v_allowed := ARRAY['state_id'];
    WHEN 'interval.create' THEN v_allowed := ARRAY['start_at','end_at','task_id','plan_id','title','note'];
    WHEN 'interval.update' THEN v_allowed := ARRAY['start_at','end_at'];
    WHEN 'session.reassign' THEN v_allowed := ARRAY['task_id','title','note'];
    ELSE v_allowed := '{}';
  END CASE;
  IF p_args - v_allowed <> '{}' OR EXISTS (SELECT FROM jsonb_each(p_args) f(key,value)
    WHERE jsonb_typeof(value) NOT IN ('string','null')) OR (p_type = 'task.set_state' AND p_args->>'state_id' IS NULL)
    OR (p_type = 'session.reassign' AND NOT p_args ? 'task_id') THEN
    RAISE invalid_parameter_value USING MESSAGE = 'invalid_args';
  END IF;
  IF p_type IN ('interval.create','interval.update') THEN
    PERFORM public.time_require_work_bounds((p_args->>'start_at')::timestamptz,(p_args->>'end_at')::timestamptz);
  END IF;
END;
$$;

CREATE OR REPLACE FUNCTION public.time_draft_operation_scope(p_draft public.time_drafts,p_type text,p_current jsonb,p_args jsonb)
RETURNS uuid LANGUAGE plpgsql STABLE SET search_path = '' AS $$
DECLARE
  v_team uuid := coalesce((p_current->>'team_id')::uuid,(p_args->>'team_id')::uuid);
  v_task text := coalesce(p_args->>'task_id',p_args->'fields'->>'parent_task_id');
  v_plan text := p_args->>'plan_id';
  v_fields jsonb := coalesce(p_args->'fields',p_args);
  v_link jsonb;
  v_project uuid := (v_fields->>'project_id')::uuid;
  v_direction uuid := (v_fields->>'direction_id')::uuid;
  v_assignee uuid := (v_fields->>'assignee_member_id')::uuid;
  v_state uuid := (v_fields->>'state_id')::uuid;
BEGIN
  IF p_type IN ('interval.update','interval.delete','interval.restore','session.reassign') AND p_current IS NOT NULL
    AND NOT public.time_draft_work_target_visible(p_draft,p_type,(p_current->>'id')::uuid) THEN
    RAISE insufficient_privilege USING MESSAGE = 'forbidden_subject';
  END IF;
  IF v_task IS NOT NULL AND v_task NOT LIKE '$%' THEN
    v_link := public.time_draft_target_snapshot(p_draft.workspace_id,p_draft.sponsor_member_id,'task',v_task::uuid);
    IF v_link IS NULL OR NOT public.time_draft_team_visible(p_draft.workspace_id,(v_link->>'team_id')::uuid,
      p_draft.agent_member_id,p_draft.sponsor_member_id,p_draft.grant_id) THEN RAISE insufficient_privilege USING MESSAGE = 'forbidden_subject'; END IF;
    IF p_type IN ('task.create','plan.create') AND v_team IS NOT NULL AND v_team <> (v_link->>'team_id')::uuid THEN
      RAISE check_violation USING MESSAGE = 'invalid_scope'; END IF;
    v_team := coalesce(v_team,(v_link->>'team_id')::uuid);
  END IF;
  IF v_plan IS NOT NULL AND v_plan NOT LIKE '$%' THEN
    v_link := public.time_draft_target_snapshot(p_draft.workspace_id,p_draft.sponsor_member_id,'plan',v_plan::uuid);
    IF v_link IS NULL OR NOT public.time_draft_team_visible(p_draft.workspace_id,(v_link->>'team_id')::uuid,
      p_draft.agent_member_id,p_draft.sponsor_member_id,p_draft.grant_id) THEN RAISE insufficient_privilege USING MESSAGE = 'forbidden_subject'; END IF;
    v_team := coalesce(v_team,(v_link->>'team_id')::uuid);
  END IF;
  IF NOT public.time_draft_team_visible(p_draft.workspace_id,v_team,p_draft.agent_member_id,p_draft.sponsor_member_id,p_draft.grant_id)
    OR (v_project IS NOT NULL AND NOT EXISTS (SELECT FROM public.time_projects p JOIN public.time_project_teams t ON t.project_id = p.id
      WHERE p.id = v_project AND p.workspace_id = p_draft.workspace_id AND p.deleted_at IS NULL
        AND public.time_draft_team_visible(p_draft.workspace_id,t.team_id,p_draft.agent_member_id,p_draft.sponsor_member_id,p_draft.grant_id)))
    OR (v_direction IS NOT NULL AND NOT EXISTS (SELECT FROM public.time_directions d WHERE d.id = v_direction
      AND d.project_id = v_project AND d.workspace_id = p_draft.workspace_id AND d.deleted_at IS NULL))
    OR (v_assignee IS NOT NULL AND NOT public.time_task_member_is_eligible(p_draft.workspace_id,v_team,v_assignee,'human'))
    OR (v_state IS NOT NULL AND NOT EXISTS (SELECT FROM public.time_workflow_states s WHERE s.id = v_state AND s.team_id = v_team
      AND s.workspace_id = p_draft.workspace_id)) THEN
    RAISE insufficient_privilege USING MESSAGE = 'forbidden_subject';
  END IF;
  RETURN v_team;
END;
$$;

CREATE OR REPLACE FUNCTION public.time_agent_create_draft(p_workspace_id uuid,p_title text,p_ops jsonb,
  p_rationale text DEFAULT NULL,p_client_token text DEFAULT NULL,p_supersedes_draft_id uuid DEFAULT NULL)
RETURNS public.time_drafts LANGUAGE plpgsql SECURITY DEFINER SET search_path = '' AS $$
DECLARE
  v_grant public.time_agent_grants := public.time_require_draft_agent(p_workspace_id);
  v_draft public.time_drafts;
  v_type public.time_draft_op_types;
  v_hash bytea := sha256(convert_to(jsonb_build_array(btrim(p_title),p_rationale,p_ops,p_supersedes_draft_id)::text,'UTF8'));
  v_op record;
  v_args jsonb;
  v_key text;
  v_target uuid;
  v_revision integer;
  v_team uuid;
  v_snapshot jsonb;
  v_dependencies text[];
  v_reference record;
BEGIN
  IF jsonb_typeof(p_ops) IS DISTINCT FROM 'array' OR jsonb_array_length(p_ops) NOT BETWEEN 1 AND 100
    OR octet_length(p_ops::text) > 262144 OR char_length(p_client_token) > 64 THEN
    RAISE invalid_parameter_value USING MESSAGE = 'draft_too_large';
  END IF;
  IF p_client_token IS NOT NULL AND p_client_token <> '' THEN
    SELECT d.* INTO v_draft FROM public.time_draft_client_requests r JOIN public.time_drafts d ON d.id = r.draft_id
    WHERE r.agent_member_id = v_grant.agent_member_id AND r.consented_team_id IS NOT DISTINCT FROM v_grant.consented_team_id
      AND r.client_token = p_client_token;
    IF FOUND THEN
      IF NOT public.time_can_read_draft(v_draft.id) THEN RAISE insufficient_privilege USING MESSAGE = 'forbidden_subject'; END IF;
      IF v_draft.payload_hash <> v_hash THEN RAISE invalid_parameter_value USING MESSAGE = 'idempotency_conflict'; END IF;
      RETURN v_draft;
    END IF;
  END IF;
  IF (SELECT count(*) FROM public.time_drafts WHERE workspace_id = p_workspace_id AND status IN ('proposed','stale')
      AND expires_at > statement_timestamp()) >= 100 OR
    (SELECT count(*) FROM public.time_drafts WHERE agent_member_id = v_grant.agent_member_id AND status IN ('proposed','stale')
      AND expires_at > statement_timestamp()) >= 20 OR
    (SELECT count(*) FROM public.time_drafts WHERE agent_member_id = v_grant.agent_member_id
      AND created_at >= statement_timestamp() - interval '1 hour') >= 20 OR
    (SELECT count(*) FROM public.time_drafts WHERE agent_member_id = v_grant.agent_member_id
      AND created_at >= statement_timestamp() - interval '1 day') >= 100 THEN
    RAISE SQLSTATE 'PT429' USING MESSAGE = 'too_many_pending_drafts';
  END IF;
  IF p_supersedes_draft_id IS NOT NULL THEN
    UPDATE public.time_drafts SET status = 'withdrawn',status_reason = 'superseded',decided_at = statement_timestamp(),revision = revision + 1
    WHERE id = p_supersedes_draft_id AND agent_member_id = v_grant.agent_member_id AND status IN ('proposed','stale')
      AND public.time_can_read_draft(id);
    IF NOT FOUND THEN RAISE check_violation USING MESSAGE = 'draft_not_pending'; END IF;
  END IF;
  INSERT INTO public.time_drafts (workspace_id,agent_member_id,sponsor_member_id,grant_id,supersedes_draft_id,
    title,rationale,ops_total,client_token,payload_hash)
  VALUES (p_workspace_id,v_grant.agent_member_id,v_grant.sponsor_member_id,v_grant.grant_id,p_supersedes_draft_id,
    btrim(p_title),p_rationale,jsonb_array_length(p_ops),nullif(p_client_token,''),v_hash) RETURNING * INTO v_draft;
  FOR v_op IN SELECT value,ordinality AS seq FROM jsonb_array_elements(p_ops) WITH ORDINALITY LOOP
    IF jsonb_typeof(v_op.value) <> 'object' OR v_op.value - ARRAY['op_key','type','target','args','expected_revision'] <> '{}'
      OR jsonb_typeof(v_op.value->'op_key') IS DISTINCT FROM 'string' OR jsonb_typeof(v_op.value->'type') IS DISTINCT FROM 'string' THEN
      RAISE invalid_parameter_value USING MESSAGE = 'invalid_args';
    END IF;
    v_key := v_op.value->>'op_key';
    SELECT * INTO v_type FROM public.time_draft_op_types WHERE op_type = v_op.value->>'type' AND enabled;
    IF NOT FOUND THEN RAISE insufficient_privilege USING MESSAGE = 'forbidden_operation',DETAIL = v_key; END IF;
    IF EXISTS (SELECT FROM public.time_draft_ops WHERE draft_id = v_draft.id AND op_key = v_key) THEN
      RAISE invalid_parameter_value USING MESSAGE = 'duplicate_op_key',DETAIL = v_key;
    END IF;
    v_args := coalesce(v_op.value->'args','{}');
    PERFORM public.time_validate_draft_args(v_type.op_type,v_args);
    v_target := NULL; v_revision := NULL; v_snapshot := NULL;
    IF v_type.needs_expected_revision THEN
      IF jsonb_typeof(v_op.value->'target') IS DISTINCT FROM 'string' OR
        jsonb_typeof(v_op.value->'expected_revision') IS DISTINCT FROM 'number' OR v_op.value->>'expected_revision' !~ '^[1-9][0-9]*$' THEN
        RAISE invalid_parameter_value USING MESSAGE = 'invalid_args',DETAIL = v_key;
      END IF;
      v_target := CASE WHEN v_type.domain = 'task' THEN public.time_find_task(p_workspace_id,v_op.value->>'target')
        ELSE (v_op.value->>'target')::uuid END;
      v_revision := (v_op.value->>'expected_revision')::integer;
      v_snapshot := public.time_draft_target_snapshot(p_workspace_id,v_draft.sponsor_member_id,v_type.domain,v_target);
      IF v_snapshot IS NULL THEN RAISE insufficient_privilege USING MESSAGE = 'not_found',DETAIL = v_key; END IF;
      IF EXISTS (SELECT FROM public.time_draft_ops WHERE draft_id = v_draft.id AND target_id = v_target) THEN
        RAISE invalid_parameter_value USING MESSAGE = 'duplicate_target',DETAIL = v_key;
      END IF;
    ELSIF v_op.value ?| ARRAY['target','expected_revision'] THEN
      RAISE invalid_parameter_value USING MESSAGE = 'invalid_args',DETAIL = v_key;
    END IF;
    v_team := public.time_draft_operation_scope(v_draft,v_type.op_type,v_snapshot,v_args);
    IF v_type.needs_expected_revision AND v_revision IS DISTINCT FROM (v_snapshot->>'revision')::integer THEN
      RAISE SQLSTATE 'PT409' USING MESSAGE = 'stale_revision',DETAIL = v_key;
    END IF;
    IF v_type.domain = 'interval' AND v_target IS NOT NULL AND ((v_snapshot->>'deleted_at' IS NOT NULL) <> (v_type.op_type = 'interval.restore')) THEN
      RAISE check_violation USING MESSAGE = 'invalid_transition',DETAIL = v_key;
    END IF;
    v_dependencies := '{}';
    FOR v_reference IN SELECT token,ref_type FROM (VALUES (v_args->>'task_id','task.create'),
      (v_args->'fields'->>'parent_task_id','task.create'),(v_args->>'plan_id','plan.create')) refs(token,ref_type)
      WHERE token LIKE '$%' LOOP
      SELECT coalesce(v_team,op.team_id) INTO v_team FROM public.time_draft_ops op WHERE op.draft_id = v_draft.id
        AND op.op_key = substr(v_reference.token,2) AND op.op_type = v_reference.ref_type
        AND (v_team IS NULL OR op.team_id IS NULL OR v_team = op.team_id);
      IF NOT FOUND THEN RAISE invalid_parameter_value USING MESSAGE = 'unknown_ref',DETAIL = v_key; END IF;
      v_dependencies := array_append(v_dependencies,substr(v_reference.token,2));
    END LOOP;
    IF v_type.attention = 'attention' THEN v_draft.attention := 'attention'; END IF;
    INSERT INTO public.time_draft_ops (workspace_id,draft_id,seq,op_key,op_type,team_id,target_id,args,
      expected_revision,base_snapshot,depends_on)
    VALUES (p_workspace_id,v_draft.id,v_op.seq,v_key,v_type.op_type,v_team,v_target,v_args,v_revision,coalesce(v_snapshot,'{}'),v_dependencies);
  END LOOP;
  IF (SELECT count(*) FROM public.time_draft_ops WHERE draft_id = v_draft.id AND op_type LIKE 'interval.%') > 50
    OR (SELECT coalesce(sum((args->>'end_at')::timestamptz - (args->>'start_at')::timestamptz),interval '0')
      FROM public.time_draft_ops WHERE draft_id = v_draft.id AND op_type IN ('interval.create','interval.update')) > interval '7 days' THEN
    RAISE invalid_parameter_value USING MESSAGE = 'draft_too_large';
  END IF;
  UPDATE public.time_drafts SET attention = v_draft.attention WHERE id = v_draft.id RETURNING * INTO v_draft;
  IF v_draft.client_token IS NOT NULL THEN
    INSERT INTO public.time_draft_client_requests (draft_id,workspace_id,agent_member_id,consented_team_id,client_token)
    VALUES (v_draft.id,p_workspace_id,v_grant.agent_member_id,v_grant.consented_team_id,v_draft.client_token);
  END IF;
  RETURN v_draft;
END;
$$;

CREATE OR REPLACE FUNCTION public.time_agent_withdraw_draft(p_workspace_id uuid,p_draft_id uuid,p_expected_revision integer)
RETURNS public.time_drafts LANGUAGE plpgsql SECURITY DEFINER SET search_path = '' AS $$
DECLARE
  v_grant public.time_agent_grants := public.time_require_draft_agent(p_workspace_id);
  v_draft public.time_drafts;
BEGIN
  SELECT * INTO v_draft FROM public.time_drafts WHERE id = p_draft_id AND workspace_id = p_workspace_id
    AND agent_member_id = v_grant.agent_member_id FOR UPDATE;
  IF NOT FOUND OR NOT public.time_can_read_draft(p_draft_id) THEN RAISE insufficient_privilege USING MESSAGE = 'not_found'; END IF;
  IF v_draft.revision IS DISTINCT FROM p_expected_revision THEN RAISE SQLSTATE 'PT409' USING MESSAGE = 'stale_revision'; END IF;
  IF v_draft.status NOT IN ('proposed','stale') OR v_draft.expires_at <= statement_timestamp() THEN
    RAISE check_violation USING MESSAGE = 'draft_not_pending'; END IF;
  UPDATE public.time_drafts SET status = 'withdrawn',status_reason = 'agent_withdrew',decided_at = statement_timestamp(),revision = revision + 1
  WHERE id = p_draft_id RETURNING * INTO v_draft;
  RETURN v_draft;
END;
$$;

CREATE OR REPLACE FUNCTION public.time_draft_selection(p_draft_id uuid,p_op_keys text[])
RETURNS text[] LANGUAGE plpgsql STABLE SET search_path = '' AS $$
DECLARE
  v_selection text[];
BEGIN
  IF p_op_keys IS NOT NULL AND (cardinality(p_op_keys) NOT BETWEEN 1 AND 100 OR EXISTS (
    SELECT FROM unnest(p_op_keys) k(key) WHERE NOT EXISTS (SELECT FROM public.time_draft_ops op
      WHERE op.draft_id = p_draft_id AND op.op_key = k.key))) THEN
    RAISE invalid_parameter_value USING MESSAGE = 'invalid_selection';
  END IF;
  WITH RECURSIVE selected(op_key) AS (
    SELECT op.op_key FROM public.time_draft_ops op WHERE op.draft_id = p_draft_id
      AND (p_op_keys IS NULL OR op.op_key = ANY(p_op_keys))
    UNION
    SELECT k.key FROM selected s JOIN public.time_draft_ops op ON op.draft_id = p_draft_id AND op.op_key = s.op_key
    CROSS JOIN LATERAL unnest(op.depends_on) k(key)
  ) SELECT array_agg(op.op_key ORDER BY op.seq) INTO v_selection FROM public.time_draft_ops op JOIN selected s USING (op_key)
    WHERE op.draft_id = p_draft_id;
  RETURN v_selection;
END;
$$;

CREATE OR REPLACE FUNCTION public.time_build_draft_preview(p_draft public.time_drafts,p_op_keys text[])
RETURNS jsonb LANGUAGE plpgsql STABLE SET search_path = '' AS $$
DECLARE
  v_keys text[] := public.time_draft_selection(p_draft.id,p_op_keys);
  v_ops jsonb := '[]'::jsonb;
  v_op public.time_draft_ops;
  v_current jsonb;
  v_team uuid;
  v_status text;
  v_error text;
  v_ineligible text[] := '{}'::text[];
BEGIN
  FOR v_op IN SELECT * FROM public.time_draft_ops WHERE draft_id = p_draft.id AND op_key = ANY(v_keys) ORDER BY seq LOOP
    v_current := NULL;
    v_status := v_op.status;
    v_error := v_op.error_code;
    IF p_draft.status IN ('proposed','stale') THEN
      v_status := 'pending'; v_error := NULL;
      BEGIN
        IF v_op.target_id IS NOT NULL THEN
          v_current := public.time_draft_target_snapshot(p_draft.workspace_id,p_draft.sponsor_member_id,
            split_part(v_op.op_type,'.',1),v_op.target_id);
        END IF;
        v_team := public.time_draft_operation_scope(p_draft,v_op.op_type,v_current,v_op.args);
        IF v_team IS NOT NULL AND v_team IS DISTINCT FROM v_op.team_id THEN
          v_current := NULL;
          v_status := 'stale'; v_error := 'scope_changed';
        ELSIF v_op.target_id IS NOT NULL AND v_current IS NULL THEN
          v_status := 'stale'; v_error := 'not_found';
        ELSIF v_op.expected_revision IS DISTINCT FROM (v_current->>'revision')::integer THEN
          v_status := 'stale'; v_error := 'stale_revision';
        ELSIF v_op.depends_on && v_ineligible THEN
          v_status := 'invalid'; v_error := 'dependency_unavailable';
        END IF;
      EXCEPTION WHEN insufficient_privilege OR check_violation OR invalid_parameter_value OR invalid_text_representation THEN
        v_current := NULL;
        v_status := 'invalid'; v_error := 'forbidden_subject';
      END;
    END IF;
    IF v_status <> 'pending' THEN v_ineligible := array_append(v_ineligible,v_op.op_key); END IF;
    v_ops := v_ops || jsonb_build_array(jsonb_build_object('op_key',v_op.op_key,'op_type',v_op.op_type,'status',v_status,
      'error_code',v_error,'depends_on',v_op.depends_on,'base_snapshot',v_op.base_snapshot,'current',coalesce(v_current,'{}'),
      'args',v_op.args,'result',v_op.result));
  END LOOP;
  RETURN jsonb_build_object('draft_id',p_draft.id,'revision',p_draft.revision,'op_keys',v_keys,'operations',v_ops,
    'preview_hash',encode(sha256(convert_to(jsonb_build_array(p_draft.id,p_draft.revision,p_draft.grant_id,v_keys,v_ops)::text,'UTF8')),'hex'));
END;
$$;

CREATE OR REPLACE FUNCTION public.time_preview_draft(p_workspace_id uuid,p_draft_id uuid,p_op_keys text[] DEFAULT NULL)
RETURNS jsonb LANGUAGE plpgsql STABLE SECURITY DEFINER SET search_path = '' AS $$
DECLARE
  v_draft public.time_drafts;
BEGIN
  SELECT * INTO v_draft FROM public.time_drafts WHERE id = p_draft_id AND workspace_id = p_workspace_id
    AND sponsor_member_id = public.time_current_member(p_workspace_id);
  IF NOT FOUND OR NOT public.time_is_human_actor() OR NOT public.time_can_read_draft(p_draft_id) THEN
    RAISE insufficient_privilege USING MESSAGE = 'not_found';
  END IF;
  RETURN public.time_build_draft_preview(v_draft,p_op_keys);
END;
$$;

CREATE OR REPLACE FUNCTION public.time_resolve_draft_args(p_op public.time_draft_ops)
RETURNS jsonb LANGUAGE plpgsql SET search_path = '' AS $$
DECLARE
  v_args jsonb := p_op.args;
  v_ref record;
  v_id text;
BEGIN
  FOR v_ref IN SELECT path,v_args #>> path AS token FROM (VALUES (ARRAY['task_id']),
    (ARRAY['plan_id']),(ARRAY['fields','parent_task_id'])) refs(path) WHERE v_args #>> path LIKE '$%' LOOP
    SELECT result->>'id' INTO v_id FROM public.time_draft_ops WHERE draft_id = p_op.draft_id
      AND op_key = substr(v_ref.token,2) AND status = 'applied' AND seq < p_op.seq;
    IF v_id IS NULL THEN RAISE check_violation USING MESSAGE = 'unknown_ref'; END IF;
    v_args := jsonb_set(v_args,v_ref.path,to_jsonb(v_id));
  END LOOP;
  RETURN v_args;
END;
$$;

CREATE OR REPLACE FUNCTION public.time_execute_draft_op(p_draft public.time_drafts,p_op public.time_draft_ops)
RETURNS jsonb LANGUAGE plpgsql SET search_path = '' AS $$
DECLARE
  v_args jsonb := public.time_resolve_draft_args(p_op);
  v_workspace uuid := p_draft.workspace_id;
  v_id uuid := p_op.target_id;
  v_revision integer := p_op.expected_revision;
  v_current jsonb;
  v_state text;
  v_result jsonb;
  v_plan public.time_plans;
  v_session public.time_work_sessions;
BEGIN
  IF NOT EXISTS (SELECT FROM public.time_draft_op_types WHERE op_type = p_op.op_type AND enabled) THEN
    RAISE insufficient_privilege USING MESSAGE = 'forbidden_operation';
  END IF;
  PERFORM public.time_validate_draft_args(p_op.op_type,v_args);
  IF v_id IS NOT NULL THEN
    v_current := public.time_draft_target_snapshot(v_workspace,p_draft.sponsor_member_id,split_part(p_op.op_type,'.',1),v_id);
    IF v_current IS NULL OR v_revision IS DISTINCT FROM (v_current->>'revision')::integer THEN
      RAISE SQLSTATE 'PT409' USING MESSAGE = 'stale_revision';
    END IF;
  END IF;
  IF public.time_draft_operation_scope(p_draft,p_op.op_type,v_current,v_args) IS DISTINCT FROM p_op.team_id THEN
    RAISE insufficient_privilege USING MESSAGE = 'forbidden_subject';
  END IF;
  CASE p_op.op_type
    WHEN 'task.create' THEN
      v_id := public.time_create_task(v_workspace,(v_args->>'team_id')::uuid,v_args->>'title',p_op.id,coalesce(v_args->'fields','{}'));
    WHEN 'task.update' THEN PERFORM public.time_update_task(v_workspace,v_id,v_revision,v_args);
    WHEN 'task.set_state' THEN
      SELECT type INTO v_state FROM public.time_workflow_states WHERE id = (v_args->>'state_id')::uuid;
      IF v_state IN ('completed','canceled') THEN
        PERFORM public.time_complete_task(v_workspace,v_id,v_revision,NULL,(v_args->>'state_id')::uuid);
      ELSE PERFORM public.time_update_task(v_workspace,v_id,v_revision,v_args); END IF;
    WHEN 'task.trash' THEN
      IF EXISTS (SELECT FROM public.time_tasks WHERE parent_task_id = v_id AND deleted_at IS NULL) THEN
        RAISE check_violation USING MESSAGE = 'subtask_review_required';
      END IF;
      PERFORM public.time_trash_task(v_workspace,v_id,v_revision);
    WHEN 'plan.create' THEN
      v_plan := public.time_create_plan(v_workspace,p_op.id,v_args || jsonb_build_object('member_id',p_draft.sponsor_member_id));
      RETURN jsonb_build_object('id',v_plan.id,'revision',v_plan.revision);
    WHEN 'plan.update','plan.move','plan.complete','plan.cancel','plan.delete' THEN
      v_plan := public.time_apply_plan_action(v_workspace,v_id,v_revision,v_args || jsonb_build_object('type',
        CASE WHEN p_op.op_type = 'plan.delete' THEN 'trash' ELSE split_part(p_op.op_type,'.',2) END));
      RETURN jsonb_build_object('id',v_plan.id,'revision',v_plan.revision);
    WHEN 'interval.create' THEN
      v_session := public.time_create_work_entry(v_workspace,p_op.id,v_args);
      SELECT jsonb_build_object('id',i.id,'session_id',v_session.id,'revision',i.revision) INTO v_result
      FROM public.time_work_intervals i WHERE i.session_id = v_session.id ORDER BY i.start_at,i.id LIMIT 1;
      RETURN v_result;
    WHEN 'interval.update','interval.delete','interval.restore','session.reassign' THEN
      v_result := public.time_apply_work_action(v_workspace,v_id,v_revision,v_args || jsonb_build_object('type',CASE p_op.op_type
        WHEN 'interval.update' THEN 'edit_interval' WHEN 'interval.delete' THEN 'trash_interval'
        WHEN 'interval.restore' THEN 'restore_interval' ELSE 'update_session' END));
      RETURN jsonb_build_object('id',v_result->'id','revision',v_result->'revision');
    ELSE RAISE insufficient_privilege USING MESSAGE = 'forbidden_operation';
  END CASE;
  SELECT jsonb_build_object('id',t.id,'revision',t.revision,'identifier',g.key || '-' || t.number) INTO v_result
  FROM public.time_tasks t JOIN public.time_teams g ON g.id = t.team_id WHERE t.id = v_id;
  RETURN v_result;
END;
$$;

CREATE OR REPLACE FUNCTION public.time_draft_summary(p_draft public.time_drafts)
RETURNS jsonb LANGUAGE sql IMMUTABLE SET search_path = '' AS $$
  SELECT jsonb_build_object('id',p_draft.id,'status',p_draft.status,'revision',p_draft.revision,
    'apply_group_id',p_draft.apply_group_id,'ops_applied',p_draft.ops_applied,'ops_skipped',p_draft.ops_skipped);
$$;

CREATE OR REPLACE FUNCTION public.time_confirm_draft(p_workspace_id uuid,p_draft_id uuid,p_expected_revision integer,
  p_op_keys text[],p_preview_hash text,p_request_id uuid)
RETURNS jsonb LANGUAGE plpgsql SECURITY DEFINER SET search_path = '' AS $$
DECLARE
  v_actor uuid := public.time_lock_actor(p_workspace_id,'member');
  v_draft public.time_drafts;
  v_preview jsonb;
  v_problem jsonb;
  v_op public.time_draft_ops;
  v_selected text[];
  v_result jsonb;
  v_group uuid := gen_random_uuid();
  v_activity uuid;
  v_error text;
BEGIN
  IF p_request_id IS NULL OR p_preview_hash IS NULL OR p_preview_hash !~ '^[0-9a-f]{64}$' OR p_op_keys IS NULL THEN
    RAISE invalid_parameter_value USING MESSAGE = 'preview_required'; END IF;
  SELECT * INTO v_draft FROM public.time_drafts WHERE id = p_draft_id AND workspace_id = p_workspace_id
    AND sponsor_member_id = v_actor FOR UPDATE;
  IF NOT FOUND OR NOT public.time_can_read_draft(p_draft_id) THEN RAISE insufficient_privilege USING MESSAGE = 'not_found'; END IF;
  IF v_draft.status = 'confirmed' AND v_draft.confirm_request_id = p_request_id AND v_draft.confirm_preview_hash = p_preview_hash
    AND public.time_draft_selection(p_draft_id,p_op_keys) = ARRAY(SELECT op_key FROM public.time_draft_ops
      WHERE draft_id = p_draft_id AND status = 'applied' ORDER BY seq) THEN RETURN public.time_draft_summary(v_draft); END IF;
  IF v_draft.status NOT IN ('proposed','stale') THEN RAISE check_violation USING MESSAGE = 'draft_not_pending'; END IF;
  IF v_draft.expires_at <= statement_timestamp() THEN RAISE check_violation USING MESSAGE = 'draft_expired'; END IF;
  IF v_draft.revision IS DISTINCT FROM p_expected_revision THEN RAISE SQLSTATE 'PT409' USING MESSAGE = 'stale_revision'; END IF;
  -- Apply serializes with live grant revocation and workspace membership edits.
  PERFORM FROM public.time_agent_grants g JOIN public.mcp_oauth_grants o ON o.id = g.grant_id
  WHERE g.grant_id = v_draft.grant_id FOR NO KEY UPDATE OF g,o;
  IF NOT public.time_draft_live_grant(p_workspace_id,v_draft.grant_id,v_draft.agent_member_id,v_actor) THEN
    RAISE insufficient_privilege USING MESSAGE = 'forbidden_scope';
  END IF;
  v_preview := public.time_build_draft_preview(v_draft,p_op_keys);
  IF v_preview->>'preview_hash' IS DISTINCT FROM p_preview_hash THEN RAISE SQLSTATE 'PT409' USING MESSAGE = 'stale_revision'; END IF;
  SELECT value INTO v_problem FROM jsonb_array_elements(v_preview->'operations') j(value) WHERE value->>'status' <> 'pending' LIMIT 1;
  IF FOUND THEN RETURN public.time_draft_summary(v_draft) || jsonb_build_object('error_code',v_problem->>'error_code','op_key',v_problem->>'op_key'); END IF;
  SELECT ARRAY(SELECT jsonb_array_elements_text(v_preview->'op_keys')) INTO v_selected;

  BEGIN
    INSERT INTO public.time_draft_apply_contexts (transaction_id,workspace_id,draft_id,agent_member_id,confirmer_member_id,group_id)
    VALUES (pg_current_xact_id(),p_workspace_id,v_draft.id,v_draft.agent_member_id,v_actor,v_group);
    FOR v_op IN SELECT * FROM public.time_draft_ops WHERE draft_id = v_draft.id AND op_key = ANY(v_selected) ORDER BY seq LOOP
      v_result := public.time_execute_draft_op(v_draft,v_op);
      SELECT id INTO v_activity FROM public.time_activity WHERE group_id = v_group AND entity_id = (v_result->>'id')::uuid
        ORDER BY seq DESC LIMIT 1;
      UPDATE public.time_draft_ops SET status = 'applied',result = v_result,activity_id = v_activity,
        applied_at = statement_timestamp(),error_code = NULL WHERE id = v_op.id;
    END LOOP;
    DELETE FROM public.time_draft_apply_contexts WHERE transaction_id = pg_current_xact_id();
  EXCEPTION WHEN check_violation OR foreign_key_violation OR unique_violation OR exclusion_violation OR insufficient_privilege
    OR invalid_parameter_value OR data_exception OR SQLSTATE 'PT409' OR SQLSTATE 'PT422' THEN
    -- This subtransaction has rolled back every business change and request record.
    v_error := CASE SQLSTATE WHEN 'PT409' THEN 'stale_revision' WHEN '23P01' THEN 'overlap'
      WHEN '42501' THEN 'forbidden_subject' ELSE 'invalid_operation' END;
    UPDATE public.time_draft_ops SET status = CASE WHEN v_error = 'stale_revision' THEN 'stale' ELSE 'invalid' END,error_code = v_error
    WHERE id = v_op.id;
    UPDATE public.time_drafts SET revision = revision + 1 WHERE id = v_draft.id RETURNING * INTO v_draft;
    RETURN public.time_draft_summary(v_draft) || jsonb_build_object('error_code',v_error,'op_key',v_op.op_key);
  END;
  UPDATE public.time_draft_ops SET status = 'skipped',error_code = NULL WHERE draft_id = v_draft.id AND NOT op_key = ANY(v_selected);
  UPDATE public.time_drafts SET status = 'confirmed',decided_at = statement_timestamp(),decided_by_member_id = v_actor,
    ops_applied = cardinality(v_selected),ops_skipped = ops_total - cardinality(v_selected),revision = revision + 1,
    apply_group_id = v_group,confirm_request_id = p_request_id,confirm_preview_hash = p_preview_hash
  WHERE id = v_draft.id RETURNING * INTO v_draft;
  PERFORM public.time_access_event(p_workspace_id,v_actor,'draft.confirmed','draft',v_draft.id,NULL,
    jsonb_build_object('agent_member_id',v_draft.agent_member_id,'group_id',v_group,'op_keys',v_selected));
  RETURN public.time_draft_summary(v_draft);
END;
$$;

CREATE OR REPLACE FUNCTION public.time_reject_draft(p_workspace_id uuid,p_draft_id uuid,p_expected_revision integer,p_note text DEFAULT NULL)
RETURNS public.time_drafts LANGUAGE plpgsql SECURITY DEFINER SET search_path = '' AS $$
DECLARE
  v_actor uuid := public.time_lock_actor(p_workspace_id,'member');
  v_draft public.time_drafts;
BEGIN
  SELECT * INTO v_draft FROM public.time_drafts WHERE id = p_draft_id AND workspace_id = p_workspace_id
    AND sponsor_member_id = v_actor FOR UPDATE;
  IF NOT FOUND OR NOT public.time_can_read_draft(p_draft_id) THEN RAISE insufficient_privilege USING MESSAGE = 'not_found'; END IF;
  IF v_draft.revision IS DISTINCT FROM p_expected_revision THEN RAISE SQLSTATE 'PT409' USING MESSAGE = 'stale_revision'; END IF;
  IF v_draft.status NOT IN ('proposed','stale') OR v_draft.expires_at <= statement_timestamp() THEN
    RAISE check_violation USING MESSAGE = 'draft_not_pending'; END IF;
  UPDATE public.time_drafts SET status = 'rejected',status_reason = 'human_rejected',decided_at = statement_timestamp(),
    decided_by_member_id = v_actor,decision_note = p_note,revision = revision + 1 WHERE id = p_draft_id RETURNING * INTO v_draft;
  PERFORM public.time_access_event(p_workspace_id,v_actor,'draft.rejected','draft',p_draft_id,NULL,jsonb_build_object('reason','human_rejected'));
  RETURN v_draft;
END;
$$;

CREATE OR REPLACE FUNCTION public.time_expire_drafts(p_now timestamptz DEFAULT statement_timestamp())
RETURNS integer LANGUAGE plpgsql SET search_path = '' AS $$
DECLARE
  v_count integer;
BEGIN
  WITH candidates AS (
    SELECT d.id,d.expires_at <= p_now AS expired FROM public.time_drafts d WHERE d.status IN ('proposed','stale')
      AND (d.expires_at <= p_now OR NOT public.time_draft_live_grant(d.workspace_id,d.grant_id,d.agent_member_id,d.sponsor_member_id))
    ORDER BY d.expires_at,d.id FOR UPDATE SKIP LOCKED
  ), closed AS (
    UPDATE public.time_drafts d SET status = CASE WHEN c.expired THEN 'expired' ELSE 'rejected' END,
      status_reason = CASE WHEN c.expired THEN 'ttl' ELSE 'scope_revoked' END,decided_at = p_now,revision = revision + 1
    FROM candidates c WHERE d.id = c.id RETURNING d.workspace_id,d.id,d.status,d.status_reason
  )
  INSERT INTO public.time_audit_events (workspace_id,actor_kind,via,action,target_type,target_id,after)
  SELECT workspace_id,'system','system','draft.' || status,'draft',id,jsonb_build_object('reason',status_reason) FROM closed;
  GET DIAGNOSTICS v_count = ROW_COUNT;
  RETURN v_count;
END;
$$;

CREATE OR REPLACE FUNCTION public.time_guard_draft_record()
RETURNS trigger LANGUAGE plpgsql SET search_path = '' AS $$
DECLARE
  v_mutable text[];
BEGIN
  IF TG_OP = 'DELETE' THEN RAISE insufficient_privilege USING MESSAGE = 'Draft history is immutable'; END IF;
  IF TG_TABLE_NAME = 'time_drafts' THEN
    IF OLD.grant_id IS NOT NULL AND NEW.grant_id IS NULL AND to_jsonb(OLD) - 'grant_id' = to_jsonb(NEW) - 'grant_id' THEN RETURN NEW; END IF;
    IF OLD.status NOT IN ('proposed','stale') THEN RAISE check_violation USING MESSAGE = 'draft_not_pending'; END IF;
    v_mutable := ARRAY['status','status_reason','attention','ops_applied','ops_skipped','decision_note','decided_at',
      'decided_by_member_id','apply_group_id','confirm_request_id','confirm_preview_hash','revision','grant_id'];
  ELSE
    v_mutable := ARRAY['status','error_code','result','applied_at','activity_id'];
  END IF;
  IF to_jsonb(OLD) - v_mutable <> to_jsonb(NEW) - v_mutable THEN
    RAISE check_violation USING MESSAGE = 'Draft content is immutable';
  END IF;
  RETURN NEW;
END;
$$;

CREATE OR REPLACE FUNCTION public.time_mark_draft_origin()
RETURNS trigger LANGUAGE plpgsql SET search_path = '' AS $$
DECLARE
  v_draft uuid;
BEGIN
  SELECT draft_id INTO v_draft FROM public.time_draft_apply_contexts
  WHERE transaction_id = pg_current_xact_id_if_assigned() AND workspace_id = NEW.workspace_id
    AND confirmer_member_id = NEW.created_by;
  IF FOUND THEN NEW.origin_draft_id := v_draft; END IF;
  RETURN NEW;
END;
$$;

REVOKE ALL ON FUNCTION public.time_draft_live_grant(uuid,uuid,uuid,uuid),public.time_require_draft_agent(uuid),
  public.time_draft_team_visible(uuid,uuid,uuid,uuid,uuid),public.time_can_read_draft(uuid),public.time_draft_target_snapshot(uuid,uuid,text,uuid),
  public.time_draft_work_target_visible(public.time_drafts,text,uuid),
  public.time_validate_draft_args(text,jsonb),public.time_draft_operation_scope(public.time_drafts,text,jsonb,jsonb),
  public.time_agent_create_draft(uuid,text,jsonb,text,text,uuid),public.time_agent_withdraw_draft(uuid,uuid,integer),
  public.time_draft_selection(uuid,text[]),public.time_build_draft_preview(public.time_drafts,text[]),public.time_preview_draft(uuid,uuid,text[]),
  public.time_resolve_draft_args(public.time_draft_ops),public.time_execute_draft_op(public.time_drafts,public.time_draft_ops),
  public.time_draft_summary(public.time_drafts),public.time_confirm_draft(uuid,uuid,integer,text[],text,uuid),
  public.time_reject_draft(uuid,uuid,integer,text),public.time_expire_drafts(timestamptz),public.time_guard_draft_record(),public.time_mark_draft_origin()
  FROM PUBLIC,anon,authenticated,service_role;
GRANT EXECUTE ON FUNCTION public.time_can_read_draft(uuid),public.time_agent_create_draft(uuid,text,jsonb,text,text,uuid),
  public.time_agent_withdraw_draft(uuid,uuid,integer),public.time_preview_draft(uuid,uuid,text[]),
  public.time_confirm_draft(uuid,uuid,integer,text[],text,uuid),public.time_reject_draft(uuid,uuid,integer,text) TO authenticated;
