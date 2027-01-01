CREATE OR REPLACE FUNCTION public.time_require_task_completion_choice()
RETURNS trigger LANGUAGE plpgsql SET search_path = '' AS $$
DECLARE v_type text;
BEGIN
  IF EXISTS (SELECT FROM public.time_task_activity_group(NEW.id)) THEN RETURN NEW; END IF;
  SELECT s.type INTO v_type FROM public.time_workflow_states s
  WHERE s.id = NEW.state_id AND s.type IN ('completed','canceled') AND NOT s.is_duplicate_state;
  IF NOT FOUND OR EXISTS (SELECT FROM public.time_workflow_states WHERE id = OLD.state_id AND type = v_type) THEN RETURN NEW; END IF;
  IF EXISTS (SELECT FROM public.time_teams WHERE id = NEW.team_id AND subtask_close_policy <> 'none') AND EXISTS (
    SELECT FROM public.time_task_descendants(OLD.workspace_id,OLD.id) f
    JOIN public.time_tasks t ON t.id = f.id JOIN public.time_workflow_states s ON s.id = t.state_id
    WHERE f.depth > 0 AND t.deleted_at IS NULL AND t.archived_at IS NULL AND s.type NOT IN ('completed','canceled')
  ) THEN
    RAISE SQLSTATE 'PT422' USING MESSAGE = 'subtask_completion_choice_required';
  END IF;
  RETURN NEW;
END;
$$;

CREATE OR REPLACE FUNCTION public.time_restore_task_completion_dates()
RETURNS trigger LANGUAGE plpgsql SET search_path = '' AS $$
DECLARE v_entry public.time_task_completion_entries;
BEGIN
  SELECT e.* INTO v_entry FROM public.time_task_completion_entries e
  JOIN public.time_task_completions c ON c.id = e.completion_id
  WHERE e.task_id = NEW.id AND e.target_state_id IS NOT NULL AND c.phase = 'undoing';
  IF FOUND THEN
    NEW.started_at := v_entry.before_started_at;
    NEW.completed_at := v_entry.before_completed_at;
    NEW.canceled_at := v_entry.before_canceled_at;
  END IF;
  RETURN NEW;
END;
$$;

CREATE OR REPLACE FUNCTION public.time_auto_complete_task_parent()
RETURNS trigger LANGUAGE plpgsql SET search_path = '' AS $$
BEGIN
  IF NEW.parent_task_id IS NULL OR NEW.archived_at IS NOT NULL OR NEW.deleted_at IS NOT NULL
    OR EXISTS (SELECT FROM public.time_task_activity_group(NEW.id))
    OR NOT EXISTS (SELECT FROM public.time_teams WHERE id = NEW.team_id AND auto_complete_parent)
    OR NOT EXISTS (SELECT FROM public.time_workflow_states WHERE id = NEW.state_id AND type = 'completed') THEN
    RETURN NULL;
  END IF;
  IF NOT EXISTS (SELECT FROM public.time_tasks t JOIN public.time_workflow_states s ON s.id = t.state_id
    WHERE t.parent_task_id = NEW.parent_task_id AND t.deleted_at IS NULL AND t.archived_at IS NULL AND s.type <> 'completed') THEN
    UPDATE public.time_tasks t SET state_id = public.time_task_default_state(NEW.workspace_id,NEW.team_id,'completed'),
      updated_by = NEW.updated_by
    FROM public.time_workflow_states s WHERE t.id = NEW.parent_task_id AND t.state_id = s.id
      AND t.deleted_at IS NULL AND t.archived_at IS NULL AND s.type NOT IN ('completed','canceled');
  END IF;
  RETURN NULL;
END;
$$;

CREATE OR REPLACE FUNCTION public.time_check_reduced_subtask_depth()
RETURNS trigger LANGUAGE plpgsql SET search_path = '' AS $$
BEGIN
  IF EXISTS (
    WITH RECURSIVE tree(id,depth) AS (
      SELECT t.id,0 FROM public.time_tasks t WHERE t.team_id = OLD.id AND t.parent_task_id IS NULL
      UNION ALL
      SELECT t.id,p.depth + 1 FROM tree p JOIN public.time_tasks t ON t.parent_task_id = p.id
    )
    SELECT FROM tree WHERE depth > NEW.subtask_max_depth
  ) THEN
    RAISE check_violation USING MESSAGE = 'Reduce existing subtask nesting before lowering the team limit';
  END IF;
  RETURN NEW;
END;
$$;

REVOKE ALL ON FUNCTION public.time_require_task_completion_choice(),public.time_restore_task_completion_dates(),
  public.time_auto_complete_task_parent(),public.time_check_reduced_subtask_depth() FROM PUBLIC,anon,authenticated,service_role;

CREATE OR REPLACE TRIGGER time_task_family_require_choice BEFORE UPDATE OF state_id ON public.time_tasks
  FOR EACH ROW WHEN (OLD.state_id IS DISTINCT FROM NEW.state_id) EXECUTE FUNCTION public.time_require_task_completion_choice();
CREATE OR REPLACE TRIGGER time_task_restore_completion_dates BEFORE UPDATE OF state_id ON public.time_tasks
  FOR EACH ROW WHEN (OLD.state_id IS DISTINCT FROM NEW.state_id) EXECUTE FUNCTION public.time_restore_task_completion_dates();
CREATE OR REPLACE TRIGGER time_task_auto_complete_parent AFTER UPDATE OF state_id ON public.time_tasks
  FOR EACH ROW WHEN (OLD.state_id IS DISTINCT FROM NEW.state_id) EXECUTE FUNCTION public.time_auto_complete_task_parent();
CREATE OR REPLACE TRIGGER time_team_check_subtask_depth BEFORE UPDATE OF subtask_max_depth ON public.time_teams
  FOR EACH ROW WHEN (OLD.subtask_max_depth > NEW.subtask_max_depth) EXECUTE FUNCTION public.time_check_reduced_subtask_depth();
