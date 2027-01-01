CREATE OR REPLACE FUNCTION public.time_check_task_fields()
RETURNS trigger LANGUAGE plpgsql SET search_path = '' AS $$
DECLARE
  v_unit text;
BEGIN
  IF NEW.estimate IS NOT NULL AND (TG_OP = 'INSERT' OR NEW.estimate IS DISTINCT FROM OLD.estimate OR NEW.team_id <> OLD.team_id) THEN
    SELECT estimate_unit INTO v_unit FROM public.time_teams WHERE workspace_id = NEW.workspace_id AND id = NEW.team_id;
    IF NOT (CASE v_unit
      WHEN 'minutes' THEN NEW.estimate BETWEEN 1 AND 14400
      WHEN 'points_linear' THEN NEW.estimate BETWEEN 1 AND 5
      WHEN 'points_fibonacci' THEN NEW.estimate IN (1,2,3,5,8,13,21)
      WHEN 'points_tshirt' THEN NEW.estimate IN (1,2,3,5,8,13,21)
      ELSE false END) THEN
      RAISE check_violation USING MESSAGE = 'Estimate is outside the team scale';
    END IF;
  END IF;
  IF NEW.assignee_member_id IS NOT NULL AND (TG_OP = 'INSERT' OR NEW.team_id <> OLD.team_id
    OR NEW.assignee_member_id IS DISTINCT FROM OLD.assignee_member_id) AND NOT public.time_task_member_is_eligible(
      NEW.workspace_id,NEW.team_id,NEW.assignee_member_id,'human') THEN
    RAISE check_violation USING MESSAGE = 'Assignee must be an active person in the task team';
  END IF;
  IF NEW.delegate_member_id IS NOT NULL AND (TG_OP = 'INSERT' OR NEW.team_id <> OLD.team_id
    OR NEW.delegate_member_id IS DISTINCT FROM OLD.delegate_member_id) AND NOT public.time_task_member_is_eligible(
      NEW.workspace_id,NEW.team_id,NEW.delegate_member_id,'agent') THEN
    RAISE check_violation USING MESSAGE = 'Delegate must be an active agent in the task team';
  END IF;
  IF TG_OP = 'INSERT' OR NEW.parent_task_id IS DISTINCT FROM OLD.parent_task_id OR NEW.team_id <> OLD.team_id
    OR NEW.project_id IS DISTINCT FROM OLD.project_id OR NEW.direction_id IS DISTINCT FROM OLD.direction_id THEN
    PERFORM FROM public.time_teams WHERE workspace_id = NEW.workspace_id AND id = NEW.team_id FOR NO KEY UPDATE;
  END IF;
  RETURN NEW;
END;
$$;

CREATE OR REPLACE FUNCTION public.time_check_task_tree()
RETURNS trigger LANGUAGE plpgsql SET search_path = '' AS $$
DECLARE
  v_task public.time_tasks;
  v_height integer;
  v_depth integer;
  v_limit integer;
  v_cycle boolean;
BEGIN
  -- Constraint triggers see the final contents of all rows updated by a
  -- subtree move. Re-read the task if constraints were explicitly deferred.
  SELECT * INTO v_task FROM public.time_tasks WHERE id = NEW.id;
  IF NOT FOUND THEN RETURN NULL; END IF;
  IF EXISTS (SELECT FROM public.time_tasks t
    WHERE (t.id = v_task.parent_task_id OR t.parent_task_id = v_task.id)
      AND (t.workspace_id <> v_task.workspace_id OR t.team_id <> v_task.team_id OR (
        -- A deleted child retains its old placement until its own restore
        -- even when the parent is kept or restored to a different placement.
        (CASE WHEN t.id = v_task.parent_task_id THEN v_task.deleted_at ELSE t.deleted_at END) IS NULL
        AND (t.project_id IS DISTINCT FROM v_task.project_id OR t.direction_id IS DISTINCT FROM v_task.direction_id)
      ))
  ) THEN
    RAISE check_violation USING MESSAGE = 'Subtasks must share the placement of the parent';
  END IF;
  IF v_task.parent_task_id IS NULL THEN RETURN NULL; END IF;
  WITH RECURSIVE ancestors(id,parent_task_id,depth) AS (
    SELECT v_task.id,v_task.parent_task_id,0
    UNION ALL
    SELECT parent.id,parent.parent_task_id,a.depth + 1 FROM ancestors a JOIN public.time_tasks parent ON parent.id = a.parent_task_id
  ) CYCLE id SET is_cycle USING path
  SELECT max(depth),bool_or(is_cycle) INTO v_depth,v_cycle FROM ancestors;
  IF v_cycle THEN RAISE check_violation USING MESSAGE = 'Subtasks cannot form a cycle'; END IF;
  SELECT coalesce(max(depth),0) INTO v_height FROM public.time_task_descendants(v_task.workspace_id,v_task.id);
  SELECT subtask_max_depth INTO v_limit FROM public.time_teams WHERE id = v_task.team_id;
  IF v_depth + v_height > v_limit THEN
    RAISE check_violation USING MESSAGE = 'Subtask depth exceeds the team limit';
  END IF;
  RETURN NULL;
END;
$$;

REVOKE ALL ON FUNCTION public.time_check_task_fields(),public.time_check_task_tree()
  FROM PUBLIC,anon,authenticated,service_role;

CREATE OR REPLACE TRIGGER time_task_validate_fields BEFORE INSERT OR UPDATE ON public.time_tasks
  FOR EACH ROW EXECUTE FUNCTION public.time_check_task_fields();
DROP TRIGGER IF EXISTS time_task_tree_insert ON public.time_tasks;
CREATE CONSTRAINT TRIGGER time_task_tree_insert AFTER INSERT ON public.time_tasks
  DEFERRABLE INITIALLY IMMEDIATE FOR EACH ROW EXECUTE FUNCTION public.time_check_task_tree();
DROP TRIGGER IF EXISTS time_task_tree_update ON public.time_tasks;
CREATE CONSTRAINT TRIGGER time_task_tree_update AFTER UPDATE ON public.time_tasks
  DEFERRABLE INITIALLY IMMEDIATE FOR EACH ROW WHEN (OLD.parent_task_id IS DISTINCT FROM NEW.parent_task_id
    OR OLD.team_id <> NEW.team_id OR OLD.project_id IS DISTINCT FROM NEW.project_id
    OR OLD.direction_id IS DISTINCT FROM NEW.direction_id
    OR (OLD.deleted_at IS NOT NULL AND NEW.deleted_at IS NULL)) EXECUTE FUNCTION public.time_check_task_tree();
