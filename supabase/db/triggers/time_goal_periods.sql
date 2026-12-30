CREATE OR REPLACE FUNCTION public.time_guard_goal_period()
RETURNS trigger LANGUAGE plpgsql SET search_path = '' AS $$
DECLARE
  v_parent_removed boolean := false;
BEGIN
  IF TG_OP = 'UPDATE' THEN
    IF (NEW.id,NEW.workspace_id,NEW.project_id) IS DISTINCT FROM (OLD.id,OLD.workspace_id,OLD.project_id) THEN
      RAISE check_violation USING MESSAGE = 'Goal identity is immutable';
    END IF;
    -- The FK may detach a continuation when its predecessor is purged.
    v_parent_removed := OLD.continued_from_goal_id IS NOT NULL AND NEW.continued_from_goal_id IS NULL
      AND NOT EXISTS (SELECT FROM public.time_weekly_goals WHERE id = OLD.continued_from_goal_id);
    IF OLD.continued_from_goal_id IS NOT NULL AND NOT v_parent_removed
      AND (NEW.continued_from_goal_id,NEW.week_start) IS DISTINCT FROM (OLD.continued_from_goal_id,OLD.week_start) THEN
      RAISE check_violation USING MESSAGE = 'Goal continuation is immutable';
    END IF;
    IF OLD.period_closed_at IS NOT NULL AND (
      (NEW.week_start,NEW.title,NEW.period_review,NEW.period_closed_at) IS DISTINCT FROM
        (OLD.week_start,OLD.title,OLD.period_review,OLD.period_closed_at)
      OR (NEW.continued_from_goal_id IS DISTINCT FROM OLD.continued_from_goal_id AND NOT v_parent_removed)
      OR (OLD.completed_at IS NOT NULL AND NEW.completed_at IS DISTINCT FROM OLD.completed_at)
      OR (OLD.completed_at IS NULL AND NEW.completed_at < OLD.period_closed_at)
    ) THEN
      RAISE check_violation USING MESSAGE = 'Goal period is closed';
    END IF;
    IF v_parent_removed THEN
      NEW.revision := OLD.revision + 1;
      NEW.updated_at := clock_timestamp();
    END IF;
  END IF;

  -- Strictly increasing weeks prevent a loop and make a chain project-local.
  IF NEW.continued_from_goal_id IS NOT NULL
    AND (TG_OP = 'INSERT' OR OLD.continued_from_goal_id IS DISTINCT FROM NEW.continued_from_goal_id)
    AND NOT EXISTS (
      SELECT FROM public.time_weekly_goals parent
      WHERE parent.id = NEW.continued_from_goal_id AND parent.project_id = NEW.project_id
        AND parent.week_start + 7 = NEW.week_start AND parent.period_closed_at IS NOT NULL
    ) THEN
    RAISE check_violation USING MESSAGE = 'Invalid goal predecessor';
  END IF;
  RETURN NEW;
END;
$$;

CREATE OR REPLACE FUNCTION public.time_guard_goal_binding()
RETURNS trigger LANGUAGE plpgsql SET search_path = '' AS $$
DECLARE
  v_goal_id uuid := CASE WHEN TG_OP = 'DELETE' THEN OLD.goal_id ELSE NEW.goal_id END;
  v_target_id uuid := ((CASE WHEN TG_OP = 'DELETE' THEN to_jsonb(OLD) ELSE to_jsonb(NEW) END)->>TG_ARGV[0])::uuid;
  v_goal public.time_weekly_goals;
  v_workspace_id uuid;
  v_project_id uuid;
  v_is_task boolean := TG_ARGV[0] = 'task_id';
  v_historical_unbind boolean;
  v_inherited boolean;
BEGIN
  SELECT * INTO v_goal FROM public.time_weekly_goals WHERE id = v_goal_id;
  IF v_is_task THEN
    SELECT workspace_id,project_id INTO v_workspace_id,v_project_id FROM public.time_tasks WHERE id = v_target_id;
  ELSE
    SELECT workspace_id,project_id INTO v_workspace_id,v_project_id FROM public.time_directions WHERE id = v_target_id;
  END IF;

  IF TG_OP = 'DELETE' THEN
    IF v_goal.period_closed_at IS NOT NULL AND v_workspace_id IS NOT NULL THEN
      RAISE check_violation USING MESSAGE = 'Goal period is closed';
    END IF;
    RETURN OLD;
  END IF;
  IF TG_OP = 'UPDATE' AND (OLD.goal_id <> NEW.goal_id OR to_jsonb(OLD)->>TG_ARGV[0] <> v_target_id::text) THEN
    RAISE check_violation USING MESSAGE = 'Goal binding identity is immutable';
  END IF;

  v_historical_unbind := v_goal.period_closed_at IS NOT NULL AND v_is_task AND NEW.mode = 'exclude'
    AND (v_goal.period_review->'task_ids') ? v_target_id::text;
  IF v_goal.period_closed_at IS NOT NULL AND NOT v_historical_unbind THEN
    RAISE check_violation USING MESSAGE = 'Goal period is closed';
  END IF;
  IF v_workspace_id IS DISTINCT FROM v_goal.workspace_id THEN
    RAISE check_violation USING MESSAGE = 'Goal binding must belong to the same workspace';
  END IF;
  IF v_project_id IS DISTINCT FROM v_goal.project_id AND NOT v_historical_unbind THEN
    -- Moving a target leaves its binding dormant. Carry can inherit that
    -- binding so returning to the project makes it live again.
    IF v_is_task THEN
      SELECT EXISTS (
        SELECT FROM public.time_goal_tasks b WHERE b.goal_id = v_goal.continued_from_goal_id
          AND b.task_id = v_target_id AND b.mode = NEW.mode
      ) INTO v_inherited;
    ELSE
      SELECT EXISTS (
        SELECT FROM public.time_goal_directions b WHERE b.goal_id = v_goal.continued_from_goal_id
          AND b.direction_id = v_target_id AND b.mode = NEW.mode
      ) INTO v_inherited;
    END IF;
    IF NOT v_inherited THEN
      RAISE check_violation USING MESSAGE = 'Goal binding must belong to the same project';
    END IF;
  END IF;
  RETURN NEW;
END;
$$;

CREATE OR REPLACE FUNCTION public.time_publish_goal_change()
RETURNS trigger LANGUAGE plpgsql SET search_path = '' AS $$
DECLARE
  v_before jsonb;
  v_changes jsonb;
  v_context jsonb := jsonb_build_object('title',NEW.title,'identifier',NEW.id);
  v_code text;
  v_achieved boolean;
  v_closed boolean;
BEGIN
  IF NOT public.time_is_human_actor() OR public.time_current_member(NEW.workspace_id) IS NULL THEN RETURN NULL; END IF;
  IF TG_OP = 'INSERT' THEN
    PERFORM public.time_append_activity(NEW.workspace_id,NULL,'goal.created',NEW.id,
      p_context => v_context,p_revision_after => NEW.revision);
    RETURN NULL;
  END IF;

  -- Trash RPCs already publish lifecycle events. FK detachment only purges
  -- a reference, so it must not copy the purged identifier into new history.
  IF NEW.deleted_at IS DISTINCT FROM OLD.deleted_at OR
    (OLD.continued_from_goal_id IS NOT NULL AND NEW.continued_from_goal_id IS NULL) THEN RETURN NULL; END IF;

  v_achieved := NEW.completed_at IS NOT NULL AND NEW.completed_at IS DISTINCT FROM OLD.completed_at;
  v_closed := NEW.period_closed_at IS NOT NULL AND OLD.period_closed_at IS NULL;
  v_before := to_jsonb(OLD);
  SELECT coalesce(jsonb_agg(jsonb_build_object('field',f.key,'from',v_before->f.key,'to',f.value)
    ORDER BY f.key),'[]') INTO v_changes
  FROM jsonb_each(to_jsonb(NEW)) f(key,value)
  WHERE f.key = ANY(ARRAY['title','week_start','success_criterion','outcome_note','sort_order',
    'continued_from_goal_id','completed_at','period_closed_at'])
    AND f.value IS DISTINCT FROM v_before->f.key;

  IF v_changes <> '[]' OR NEW.revision <> OLD.revision THEN
    v_code := CASE WHEN v_closed THEN 'goal.period_closed' WHEN v_achieved THEN 'goal.achieved' ELSE 'goal.updated' END;
    PERFORM public.time_append_activity(NEW.workspace_id,NULL,v_code,NEW.id,v_changes,v_context,NEW.revision);
  END IF;
  IF v_closed AND v_achieved THEN
    PERFORM public.time_append_activity(NEW.workspace_id,NULL,'goal.achieved',NEW.id,
      jsonb_build_array(jsonb_build_object('field','completed_at','from',OLD.completed_at,'to',NEW.completed_at)),
      v_context,NEW.revision);
  END IF;
  RETURN NULL;
END;
$$;

REVOKE ALL ON FUNCTION public.time_guard_goal_period(),public.time_guard_goal_binding(),public.time_publish_goal_change()
  FROM PUBLIC, anon, authenticated, service_role;

CREATE OR REPLACE TRIGGER time_weekly_goal_guard_period
  BEFORE INSERT OR UPDATE ON public.time_weekly_goals
  FOR EACH ROW EXECUTE FUNCTION public.time_guard_goal_period();
CREATE OR REPLACE TRIGGER time_goal_task_guard_binding
  BEFORE INSERT OR UPDATE OR DELETE ON public.time_goal_tasks
  FOR EACH ROW EXECUTE FUNCTION public.time_guard_goal_binding('task_id');
CREATE OR REPLACE TRIGGER time_goal_direction_guard_binding
  BEFORE INSERT OR UPDATE OR DELETE ON public.time_goal_directions
  FOR EACH ROW EXECUTE FUNCTION public.time_guard_goal_binding('direction_id');
CREATE OR REPLACE TRIGGER time_weekly_goal_publish_change
  AFTER INSERT OR UPDATE ON public.time_weekly_goals
  FOR EACH ROW EXECUTE FUNCTION public.time_publish_goal_change();
