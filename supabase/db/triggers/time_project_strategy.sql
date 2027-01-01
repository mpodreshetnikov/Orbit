CREATE OR REPLACE FUNCTION public.time_seed_workspace_strategy()
RETURNS trigger LANGUAGE plpgsql SET search_path = '' AS $$
BEGIN
  INSERT INTO public.time_strategy_settings (workspace_id) VALUES (NEW.id);
  INSERT INTO public.time_strategy_counters (workspace_id) VALUES (NEW.id);
  RETURN NEW;
END;
$$;

CREATE OR REPLACE FUNCTION public.time_prepare_project_strategy()
RETURNS trigger LANGUAGE plpgsql SET search_path = '' AS $$
DECLARE
  v_previous_status text;
  v_previous_started_at timestamptz;
  v_previous_completed_at timestamptz;
  v_previous_canceled_at timestamptz;
  v_status_changed_at timestamptz := clock_timestamp();
BEGIN
  IF TG_OP = 'INSERT' THEN
    INSERT INTO public.time_strategy_counters (workspace_id, next_project_number) VALUES (NEW.workspace_id, 2)
    ON CONFLICT (workspace_id) DO UPDATE SET next_project_number = time_strategy_counters.next_project_number + 1
    RETURNING next_project_number - 1 INTO NEW.number;
    v_status_changed_at := coalesce(NEW.closed_at, NEW.created_at);
    IF NEW.closed_at IS NOT NULL AND NEW.status NOT IN ('completed','canceled') THEN NEW.status := 'completed'; END IF;
    IF NEW.progress_basis IS NULL THEN
      NEW.progress_basis := coalesce((SELECT s.default_progress_basis FROM public.time_strategy_settings s
        WHERE s.workspace_id = NEW.workspace_id), 'count');
    END IF;
  ELSE
    IF NEW.workspace_id IS DISTINCT FROM OLD.workspace_id OR NEW.number IS DISTINCT FROM OLD.number THEN
      RAISE check_violation USING MESSAGE = 'Project number and workspace are immutable';
    END IF;
    v_previous_status := OLD.status;
    v_previous_started_at := OLD.started_at;
    v_previous_completed_at := OLD.completed_at;
    v_previous_canceled_at := OLD.canceled_at;
    IF NEW.status = OLD.status AND NEW.closed_at IS DISTINCT FROM OLD.closed_at THEN
      NEW.status := CASE WHEN NEW.closed_at IS NULL THEN 'started' ELSE 'completed' END;
      v_status_changed_at := coalesce(NEW.closed_at, v_status_changed_at);
    END IF;
  END IF;

  NEW.started_at := coalesce(v_previous_started_at, CASE WHEN NEW.status = 'started' THEN v_status_changed_at END);
  NEW.completed_at := CASE WHEN NEW.status = 'completed' THEN
    CASE WHEN v_previous_status = 'completed' THEN v_previous_completed_at ELSE v_status_changed_at END END;
  NEW.canceled_at := CASE WHEN NEW.status = 'canceled' THEN
    CASE WHEN v_previous_status = 'canceled' THEN v_previous_canceled_at ELSE v_status_changed_at END END;
  NEW.closed_at := coalesce(NEW.completed_at, NEW.canceled_at);

  IF NEW.lead_member_id IS NOT NULL AND (TG_OP = 'INSERT' OR NEW.lead_member_id IS DISTINCT FROM OLD.lead_member_id)
    AND NOT public.time_project_lead_is_eligible(NEW.workspace_id, NEW.id, NEW.lead_member_id) THEN
    RAISE check_violation USING MESSAGE = 'Project lead must be an active person from a project team';
  END IF;
  RETURN NEW;
END;
$$;

CREATE OR REPLACE FUNCTION public.time_link_project_leading_team()
RETURNS trigger LANGUAGE plpgsql SET search_path = '' AS $$
BEGIN
  INSERT INTO public.time_project_teams (workspace_id, project_id, team_id, created_by)
  VALUES (NEW.workspace_id, NEW.id, NEW.lead_team_id, NEW.updated_by)
  ON CONFLICT (project_id, team_id) DO NOTHING;
  RETURN NEW;
END;
$$;

CREATE OR REPLACE FUNCTION public.time_clear_unavailable_project_leads()
RETURNS trigger LANGUAGE plpgsql SET search_path = '' AS $$
DECLARE
  v_project_id uuid;
  v_member_id uuid;
  v_previous jsonb := to_jsonb(OLD);
  v_changed record;
  v_actor uuid := public.time_current_member(OLD.workspace_id);
  v_changes jsonb;
  v_context jsonb;
BEGIN
  CASE TG_TABLE_NAME
    WHEN 'time_members' THEN v_member_id := (v_previous->>'id')::uuid;
    WHEN 'time_team_members' THEN v_member_id := (v_previous->>'member_id')::uuid;
    WHEN 'time_project_teams' THEN v_project_id := (v_previous->>'project_id')::uuid;
  END CASE;
  FOR v_changed IN
    WITH unavailable AS (
      SELECT p.id, p.lead_member_id FROM public.time_projects p
      WHERE p.workspace_id = OLD.workspace_id AND p.lead_member_id IS NOT NULL
        AND (v_project_id IS NULL OR p.id = v_project_id)
        AND (v_member_id IS NULL OR p.lead_member_id = v_member_id)
        AND NOT public.time_project_lead_is_eligible(p.workspace_id, p.id, p.lead_member_id)
    )
    UPDATE public.time_projects p SET lead_member_id = NULL, updated_by = v_actor,
      updated_at = clock_timestamp(), revision = p.revision + 1
    FROM unavailable u WHERE p.id = u.id AND p.lead_member_id = u.lead_member_id
    RETURNING p.id, p.name, p.number, p.revision, u.lead_member_id
  LOOP
    v_changes := jsonb_build_array(jsonb_build_object('field', 'lead_member_id', 'from', v_changed.lead_member_id, 'to', NULL));
    IF TG_TABLE_NAME = 'time_project_teams' AND TG_OP = 'DELETE' THEN
      v_changes := v_changes || jsonb_build_array(jsonb_build_object('field', 'team_ids', 'add', '[]'::jsonb,
        'remove', jsonb_build_array(v_previous->'team_id')));
    END IF;
    v_context := jsonb_build_object('title', v_changed.name, 'identifier', 'PRJ-' || v_changed.number);
    IF v_actor IS NOT NULL AND public.time_is_human_actor() THEN
      PERFORM public.time_append_activity(OLD.workspace_id, NULL, 'project.updated', v_changed.id,
        v_changes, v_context, v_changed.revision);
    ELSE
      INSERT INTO public.time_activity (workspace_id, event_type, entity_id, actor_kind, via,
        system_reason, group_kind, changes, context, revision_after)
      VALUES (OLD.workspace_id, 'project.updated', v_changed.id, 'system', 'db', 'project_lead_unavailable',
        'system_run', v_changes, v_context, v_changed.revision);
    END IF;
  END LOOP;
  RETURN NULL;
END;
$$;

CREATE OR REPLACE FUNCTION public.time_publish_project_strategy()
RETURNS trigger LANGUAGE plpgsql SET search_path = '' AS $$
DECLARE
  v_actor uuid := public.time_current_member(NEW.workspace_id);
  v_code text;
  v_context jsonb := jsonb_build_object('title', NEW.name, 'identifier', 'PRJ-' || NEW.number);
  v_changes jsonb := '[]';
  v_previous jsonb;
BEGIN
  IF TG_OP = 'INSERT' THEN
    v_code := 'project.created';
  ELSE
    -- A membership-related trigger logs the automatic lead removal at its
    -- source, together with the team removal when they happen together.
    IF pg_trigger_depth() > 1 AND OLD.lead_member_id IS NOT NULL AND NEW.lead_member_id IS NULL THEN
      RETURN NULL;
    END IF;
    v_previous := to_jsonb(OLD);
    SELECT coalesce(jsonb_agg(jsonb_build_object('field', field.key, 'from', v_previous->field.key, 'to', field.value)
      ORDER BY field.key), '[]'::jsonb) INTO v_changes
    FROM jsonb_each(to_jsonb(NEW)) AS field(key, value)
    WHERE field.key = ANY(ARRAY['name','icon','color_index','kind','status','summary','description','priority',
      'lead_member_id','lead_team_id','start_date','start_precision','target_date','target_precision',
      'progress_basis','update_schedule','update_schedule_rule'])
      AND (v_previous->field.key) IS DISTINCT FROM field.value;
    IF v_changes = '[]' THEN RETURN NULL; END IF;
    v_code := CASE WHEN NEW.status <> OLD.status THEN 'project.status_changed' ELSE 'project.updated' END;
  END IF;

  IF v_actor IS NOT NULL AND public.time_is_human_actor() THEN
    PERFORM public.time_append_activity(NEW.workspace_id, NULL, v_code, NEW.id, v_changes, v_context, NEW.revision);
  ELSIF TG_OP = 'UPDATE' AND NEW.lead_member_id IS NULL AND OLD.lead_member_id IS NOT NULL THEN
    INSERT INTO public.time_activity (workspace_id, event_type, entity_id, actor_kind, via,
      system_reason, group_kind, changes, context, revision_after)
    VALUES (NEW.workspace_id, v_code, NEW.id, 'system', 'db', 'project_lead_unavailable',
      'system_run', v_changes, v_context, NEW.revision);
  END IF;
  RETURN NULL;
END;
$$;

CREATE OR REPLACE FUNCTION public.time_check_legacy_project_task_scope()
RETURNS trigger LANGUAGE plpgsql SET search_path = '' AS $$
BEGIN
  -- The prototype task table is operator-only, but catalog RPCs can move,
  -- trash and purge rows in batches. A project may now span private teams.
  IF public.time_is_human_actor() AND NOT public.time_is_team_member(OLD.team_id) THEN
    RAISE insufficient_privilege USING MESSAGE = 'Forbidden';
  END IF;
  IF TG_OP = 'DELETE' THEN RETURN OLD; END IF;
  IF NEW.project_id IS NOT NULL AND (NEW.project_id IS DISTINCT FROM OLD.project_id
    OR (OLD.deleted_at IS NOT NULL AND NEW.deleted_at IS NULL)) AND NOT EXISTS (
      SELECT FROM public.time_project_teams pt
      WHERE pt.workspace_id = NEW.workspace_id AND pt.project_id = NEW.project_id AND pt.team_id = NEW.team_id
    ) THEN
    RAISE check_violation USING MESSAGE = 'Task team must participate in the project';
  END IF;
  RETURN NEW;
END;
$$;

REVOKE ALL ON FUNCTION public.time_seed_workspace_strategy(), public.time_prepare_project_strategy(),
  public.time_link_project_leading_team(), public.time_clear_unavailable_project_leads(),
  public.time_publish_project_strategy(), public.time_check_legacy_project_task_scope() FROM PUBLIC, anon, authenticated, service_role;

CREATE OR REPLACE TRIGGER time_workspace_seed_strategy
  AFTER INSERT ON public.time_workspaces FOR EACH ROW EXECUTE FUNCTION public.time_seed_workspace_strategy();
CREATE OR REPLACE TRIGGER time_project_prepare_strategy
  BEFORE INSERT OR UPDATE ON public.time_projects FOR EACH ROW EXECUTE FUNCTION public.time_prepare_project_strategy();
CREATE OR REPLACE TRIGGER time_project_link_leading_team
  AFTER INSERT OR UPDATE OF lead_team_id ON public.time_projects FOR EACH ROW EXECUTE FUNCTION public.time_link_project_leading_team();
CREATE OR REPLACE TRIGGER time_project_publish_strategy
  AFTER INSERT OR UPDATE ON public.time_projects FOR EACH ROW EXECUTE FUNCTION public.time_publish_project_strategy();
CREATE OR REPLACE TRIGGER time_member_recheck_project_leads
  AFTER UPDATE OF kind, status, auth_user_id ON public.time_members FOR EACH ROW
  WHEN (OLD.kind IS DISTINCT FROM NEW.kind OR OLD.status IS DISTINCT FROM NEW.status OR OLD.auth_user_id IS DISTINCT FROM NEW.auth_user_id)
  EXECUTE FUNCTION public.time_clear_unavailable_project_leads();
CREATE OR REPLACE TRIGGER time_team_membership_recheck_project_leads
  AFTER UPDATE OF team_id, member_id OR DELETE ON public.time_team_members FOR EACH ROW
  EXECUTE FUNCTION public.time_clear_unavailable_project_leads();
CREATE OR REPLACE TRIGGER time_project_team_recheck_leads
  AFTER UPDATE OF team_id, project_id OR DELETE ON public.time_project_teams FOR EACH ROW
  EXECUTE FUNCTION public.time_clear_unavailable_project_leads();

DO $legacy$
DECLARE
  v_tasks regclass := public.time_catalog_table('task');
BEGIN
  IF v_tasks IS NOT NULL AND EXISTS (SELECT FROM pg_attribute
    WHERE attrelid = v_tasks AND attname = 'name' AND NOT attisdropped) THEN
    EXECUTE format('CREATE OR REPLACE TRIGGER time_guard_legacy_project_task_scope
      BEFORE UPDATE OR DELETE ON %s FOR EACH ROW EXECUTE FUNCTION public.time_check_legacy_project_task_scope()', v_tasks);
  END IF;
END;
$legacy$;
