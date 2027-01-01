-- Catalog RPCs share the workspace lock with membership changes. Internal
-- helpers use a fixed table vocabulary and run only in authorized RPCs.
CREATE OR REPLACE FUNCTION public.time_catalog_table(p_kind text)
RETURNS regclass LANGUAGE plpgsql STABLE SET search_path = '' AS $$
BEGIN
  CASE p_kind
    WHEN 'project' THEN RETURN 'public.time_projects'::regclass;
    WHEN 'direction' THEN RETURN 'public.time_directions'::regclass;
    WHEN 'goal' THEN RETURN 'public.time_weekly_goals'::regclass;
    WHEN 'task' THEN RETURN to_regclass('public.time_tasks');
    ELSE RAISE invalid_parameter_value USING MESSAGE = 'Invalid catalog item type';
  END CASE;
END;
$$;

CREATE OR REPLACE FUNCTION public.time_catalog_patch(p_patch jsonb, p_keys text[])
RETURNS void LANGUAGE plpgsql IMMUTABLE SET search_path = '' AS $$
BEGIN
  IF jsonb_typeof(p_patch) IS DISTINCT FROM 'object' OR p_patch - p_keys <> '{}'
    OR EXISTS (
      SELECT FROM jsonb_each(p_patch) AS field(key, value)
      WHERE CASE key
        WHEN 'color_index' THEN jsonb_typeof(value) <> 'number'
        WHEN 'closed' THEN jsonb_typeof(value) <> 'boolean'
        WHEN 'completed' THEN jsonb_typeof(value) <> 'boolean'
        WHEN 'icon' THEN jsonb_typeof(value) NOT IN ('string', 'null')
        WHEN 'success_criterion' THEN jsonb_typeof(value) NOT IN ('string', 'null')
        WHEN 'outcome_note' THEN jsonb_typeof(value) NOT IN ('string', 'null')
        ELSE jsonb_typeof(value) <> 'string'
      END
    ) THEN
    RAISE invalid_parameter_value USING MESSAGE = 'Invalid catalog fields';
  END IF;
END;
$$;

CREATE OR REPLACE FUNCTION public.time_catalog_item(
  p_workspace_id uuid, p_kind text, p_id uuid, p_expected_revision integer, p_in_trash boolean
) RETURNS jsonb LANGUAGE plpgsql SET search_path = '' AS $$
DECLARE
  v_item jsonb;
BEGIN
  IF p_kind IS NULL OR p_kind NOT IN ('project', 'direction', 'goal') THEN
    RAISE invalid_parameter_value USING MESSAGE = 'Invalid catalog item type';
  END IF;
  EXECUTE format('SELECT to_jsonb(t) FROM %s t WHERE t.workspace_id = $1 AND t.id = $2 FOR UPDATE',
    public.time_catalog_table(p_kind)) INTO v_item USING p_workspace_id, p_id;
  IF v_item IS NULL OR NOT public.time_can_edit_project(
    CASE WHEN p_kind = 'project' THEN p_id ELSE (v_item->>'project_id')::uuid END
  ) THEN
    RAISE insufficient_privilege USING MESSAGE = 'Forbidden';
  END IF;
  IF (v_item->>'revision')::integer IS DISTINCT FROM p_expected_revision THEN
    RAISE SQLSTATE 'PT409' USING MESSAGE = 'stale_revision';
  END IF;
  IF (v_item->>'deleted_at' IS NOT NULL) IS DISTINCT FROM p_in_trash THEN
    RAISE check_violation USING MESSAGE = 'Catalog item is not in the requested state';
  END IF;
  RETURN v_item;
END;
$$;

CREATE OR REPLACE FUNCTION public.time_catalog_open_project(
  p_workspace_id uuid, p_project_id uuid, p_allow_closed boolean
) RETURNS void LANGUAGE plpgsql SET search_path = '' AS $$
DECLARE
  v_project public.time_projects;
BEGIN
  SELECT * INTO v_project FROM public.time_projects WHERE workspace_id = p_workspace_id AND id = p_project_id;
  IF NOT FOUND OR NOT public.time_can_edit_project(p_project_id) THEN
    RAISE insufficient_privilege USING MESSAGE = 'Forbidden';
  END IF;
  IF v_project.deleted_at IS NOT NULL OR (v_project.closed_at IS NOT NULL AND NOT p_allow_closed) THEN
    RAISE check_violation USING MESSAGE = 'Project is closed or in the trash';
  END IF;
END;
$$;

CREATE OR REPLACE FUNCTION public.time_catalog_subtree(p_workspace_id uuid, p_direction_id uuid)
RETURNS TABLE(id uuid, depth integer) LANGUAGE sql STABLE SET search_path = '' AS $$
  WITH RECURSIVE tree(id, depth) AS (
    SELECT d.id, 0 FROM public.time_directions d
      WHERE d.workspace_id = p_workspace_id AND d.id = p_direction_id
    UNION ALL
    SELECT d.id, tree.depth + 1 FROM public.time_directions d JOIN tree ON d.parent_id = tree.id
      WHERE d.workspace_id = p_workspace_id
  )
  SELECT * FROM tree;
$$;

CREATE OR REPLACE FUNCTION public.time_catalog_parent(
  p_workspace_id uuid, p_project_id uuid, p_parent_id uuid, p_moving_id uuid, p_allow_closed boolean DEFAULT false
) RETURNS void LANGUAGE plpgsql SET search_path = '' AS $$
BEGIN
  IF p_parent_id IS NULL THEN RETURN; END IF;
  IF NOT EXISTS (SELECT FROM public.time_directions
    WHERE workspace_id = p_workspace_id AND project_id = p_project_id AND id = p_parent_id) THEN
    RAISE invalid_parameter_value USING MESSAGE = 'Invalid parent direction';
  END IF;
  IF EXISTS (SELECT FROM public.time_catalog_subtree(p_workspace_id, p_moving_id) WHERE id = p_parent_id) THEN
    RAISE check_violation USING MESSAGE = 'A direction cannot contain itself';
  END IF;
  IF EXISTS (
    WITH RECURSIVE ancestors AS (
      SELECT d.id, d.parent_id, d.closed_at, d.deleted_at FROM public.time_directions d
        WHERE d.workspace_id = p_workspace_id AND d.id = p_parent_id
      UNION ALL
      SELECT d.id, d.parent_id, d.closed_at, d.deleted_at FROM public.time_directions d
        JOIN ancestors a ON a.parent_id = d.id WHERE d.workspace_id = p_workspace_id
    ) SELECT FROM ancestors WHERE deleted_at IS NOT NULL OR (closed_at IS NOT NULL AND NOT p_allow_closed)
  ) THEN
    RAISE check_violation USING MESSAGE = 'Parent direction is closed or in the trash';
  END IF;
END;
$$;

CREATE OR REPLACE FUNCTION public.time_catalog_lane(
  p_workspace_id uuid, p_kind text, p_project_id uuid, p_parent_id uuid, p_week_start date
) RETURNS TABLE(id uuid, sort_order numeric) LANGUAGE sql STABLE SET search_path = '' AS $$
  SELECT p.id, p.sort_order FROM public.time_projects p
    WHERE p_kind = 'project' AND p.workspace_id = p_workspace_id AND p.deleted_at IS NULL
      AND public.time_can_edit_project(p.id)
  UNION ALL
  SELECT d.id, d.sort_order FROM public.time_directions d
    WHERE p_kind = 'direction' AND d.workspace_id = p_workspace_id AND d.project_id = p_project_id
      AND d.parent_id IS NOT DISTINCT FROM p_parent_id AND d.deleted_at IS NULL
  UNION ALL
  SELECT g.id, g.sort_order FROM public.time_weekly_goals g
    WHERE p_kind = 'goal' AND g.workspace_id = p_workspace_id AND g.project_id = p_project_id
      AND g.week_start = p_week_start AND g.deleted_at IS NULL;
$$;

-- Keep space between siblings. Legacy ties and exhausted ranks are compacted
-- only when a moved item cannot fit in the requested position.
CREATE OR REPLACE FUNCTION public.time_catalog_position(
  p_workspace_id uuid, p_kind text, p_project_id uuid, p_parent_id uuid, p_week_start date,
  p_moving_id uuid, p_before_id uuid, p_actor uuid
) RETURNS numeric LANGUAGE plpgsql SET search_path = '' AS $$
DECLARE
  v_before numeric;
  v_previous numeric;
  v_current numeric;
  v_position numeric;
BEGIN
  IF p_before_id IS NOT NULL AND p_before_id = p_moving_id THEN
    RAISE invalid_parameter_value USING MESSAGE = 'Invalid order position';
  END IF;
  WITH lane AS MATERIALIZED (
    SELECT * FROM public.time_catalog_lane(p_workspace_id, p_kind, p_project_id, p_parent_id, p_week_start)
  ), neighbors AS (
    SELECT id, sort_order, lead(id) OVER (ORDER BY sort_order, id) AS next_id FROM lane
  )
  SELECT sort_order INTO v_current FROM neighbors WHERE id = p_moving_id AND next_id IS NOT DISTINCT FROM p_before_id;
  IF FOUND THEN RETURN v_current; END IF;

  FOR v_attempt IN 1..2 LOOP
    WITH lane AS MATERIALIZED (
      SELECT * FROM public.time_catalog_lane(p_workspace_id, p_kind, p_project_id, p_parent_id, p_week_start)
      WHERE id IS DISTINCT FROM p_moving_id
    )
    SELECT (SELECT sort_order FROM lane WHERE id = p_before_id), (
      SELECT l.sort_order FROM lane l WHERE p_before_id IS NULL OR (l.sort_order, l.id) < (
        SELECT sort_order, id FROM lane WHERE id = p_before_id
      ) ORDER BY l.sort_order DESC, l.id DESC LIMIT 1
    ) INTO v_before, v_previous;
    IF p_before_id IS NOT NULL AND v_before IS NULL THEN
      RAISE invalid_parameter_value USING MESSAGE = 'Invalid order position';
    END IF;
    v_position := CASE
      WHEN v_before IS NULL THEN coalesce(v_previous, 0) + 1024
      WHEN v_previous IS NULL THEN v_before - 1024
      ELSE (v_before + v_previous) / 2
    END;
    IF (v_before IS NULL OR v_position < v_before) AND (v_previous IS NULL OR v_position > v_previous) THEN
      RETURN v_position;
    END IF;
    EXIT WHEN v_attempt = 2;

    EXECUTE format($rebalance$
      WITH positions AS (
        SELECT id, row_number() OVER (ORDER BY sort_order, id) * 1024 AS rank
        FROM public.time_catalog_lane($1, $2, $3, $4, $5) WHERE id IS DISTINCT FROM $6
      )
      UPDATE %s AS item SET sort_order = p.rank, updated_at = clock_timestamp(),
        updated_by = $7, revision = item.revision + 1
      FROM positions p WHERE item.id = p.id AND item.workspace_id = $1 AND item.sort_order <> p.rank
    $rebalance$, public.time_catalog_table(p_kind))
    USING p_workspace_id, p_kind, p_project_id, p_parent_id, p_week_start, p_moving_id, p_actor;
  END LOOP;
  RAISE check_violation USING MESSAGE = 'Cannot allocate catalog order position';
END;
$$;

CREATE OR REPLACE FUNCTION public.time_create_project(
  p_workspace_id uuid, p_name text, p_team_id uuid DEFAULT NULL, p_details jsonb DEFAULT '{}'
) RETURNS uuid LANGUAGE plpgsql SECURITY DEFINER SET search_path = '' AS $$
DECLARE
  v_actor uuid := public.time_lock_actor(p_workspace_id, 'member');
  v_team_id uuid;
  v_id uuid;
BEGIN
  PERFORM public.time_catalog_patch(p_details, ARRAY['icon', 'color_index']);
  SELECT t.id INTO v_team_id FROM public.time_teams t
    LEFT JOIN public.time_member_settings s ON s.workspace_id = t.workspace_id AND s.member_id = v_actor
    WHERE t.workspace_id = p_workspace_id AND t.archived_at IS NULL AND public.time_is_team_member(t.id)
      AND (p_team_id IS NULL OR t.id = p_team_id)
    ORDER BY (t.id = s.default_team_id) DESC NULLS LAST, t.sort_order, t.id LIMIT 1;
  IF NOT FOUND THEN RAISE insufficient_privilege USING MESSAGE = 'Forbidden'; END IF;
  INSERT INTO public.time_projects (workspace_id, lead_team_id, name, icon, color_index, sort_order, created_by, updated_by)
  VALUES (p_workspace_id, v_team_id, btrim(p_name), p_details->>'icon',
    coalesce((p_details->>'color_index')::smallint, 0),
    public.time_catalog_position(p_workspace_id, 'project', NULL, NULL, NULL, NULL, NULL, v_actor), v_actor, v_actor)
  RETURNING id INTO v_id;
  RETURN v_id;
END;
$$;

CREATE OR REPLACE FUNCTION public.time_create_direction(
  p_workspace_id uuid, p_project_id uuid, p_name text, p_parent_id uuid DEFAULT NULL, p_details jsonb DEFAULT '{}'
) RETURNS uuid LANGUAGE plpgsql SECURITY DEFINER SET search_path = '' AS $$
DECLARE
  v_actor uuid := public.time_lock_actor(p_workspace_id, 'member');
  v_id uuid;
BEGIN
  PERFORM public.time_catalog_open_project(p_workspace_id, p_project_id, false);
  PERFORM public.time_catalog_parent(p_workspace_id, p_project_id, p_parent_id, NULL);
  PERFORM public.time_catalog_patch(p_details, ARRAY['color_index']);
  INSERT INTO public.time_directions (workspace_id, project_id, parent_id, name, color_index, sort_order, created_by, updated_by)
  VALUES (p_workspace_id, p_project_id, p_parent_id, btrim(p_name), coalesce((p_details->>'color_index')::smallint, 0),
    public.time_catalog_position(p_workspace_id, 'direction', p_project_id, p_parent_id, NULL, NULL, NULL, v_actor), v_actor, v_actor)
  RETURNING id INTO v_id;
  RETURN v_id;
END;
$$;

CREATE OR REPLACE FUNCTION public.time_create_weekly_goal(
  p_workspace_id uuid, p_project_id uuid, p_week_start date, p_title text
) RETURNS uuid LANGUAGE plpgsql SECURITY DEFINER SET search_path = '' AS $$
DECLARE
  v_actor uuid := public.time_lock_actor(p_workspace_id, 'member');
  v_id uuid;
BEGIN
  PERFORM public.time_catalog_open_project(p_workspace_id, p_project_id, false);
  INSERT INTO public.time_weekly_goals (workspace_id, project_id, week_start, title, sort_order, created_by, updated_by)
  VALUES (p_workspace_id, p_project_id, p_week_start, btrim(p_title),
    public.time_catalog_position(p_workspace_id, 'goal', p_project_id, NULL, p_week_start, NULL, NULL, v_actor), v_actor, v_actor)
  RETURNING id INTO v_id;
  RETURN v_id;
END;
$$;

CREATE OR REPLACE FUNCTION public.time_update_project(
  p_workspace_id uuid, p_project_id uuid, p_expected_revision integer, p_patch jsonb
) RETURNS void LANGUAGE plpgsql SECURITY DEFINER SET search_path = '' AS $$
DECLARE
  v_actor uuid := public.time_lock_actor(p_workspace_id, 'member');
  v_before public.time_projects := jsonb_populate_record(NULL::public.time_projects,
    public.time_catalog_item(p_workspace_id, 'project', p_project_id, p_expected_revision, false));
  v_after public.time_projects;
BEGIN
  PERFORM public.time_catalog_patch(p_patch, ARRAY['name', 'icon', 'color_index', 'closed']);
  v_after := jsonb_populate_record(v_before, p_patch - 'closed');
  v_after.name := btrim(v_after.name);
  IF p_patch ? 'closed' THEN
    v_after.closed_at := CASE WHEN (p_patch->>'closed')::boolean THEN coalesce(v_before.closed_at, clock_timestamp()) END;
  END IF;
  IF v_after IS NOT DISTINCT FROM v_before THEN RETURN; END IF;
  UPDATE public.time_projects SET name = v_after.name, icon = v_after.icon, color_index = v_after.color_index,
    closed_at = v_after.closed_at, updated_by = v_actor, updated_at = clock_timestamp(), revision = revision + 1
  WHERE workspace_id = p_workspace_id AND id = p_project_id;
END;
$$;

CREATE OR REPLACE FUNCTION public.time_update_direction(
  p_workspace_id uuid, p_direction_id uuid, p_expected_revision integer, p_patch jsonb
) RETURNS void LANGUAGE plpgsql SECURITY DEFINER SET search_path = '' AS $$
DECLARE
  v_actor uuid := public.time_lock_actor(p_workspace_id, 'member');
  v_before public.time_directions := jsonb_populate_record(NULL::public.time_directions,
    public.time_catalog_item(p_workspace_id, 'direction', p_direction_id, p_expected_revision, false));
  v_after public.time_directions;
BEGIN
  PERFORM public.time_catalog_patch(p_patch, ARRAY['name', 'color_index', 'closed']);
  v_after := jsonb_populate_record(v_before, p_patch - 'closed');
  v_after.name := btrim(v_after.name);
  IF p_patch ? 'closed' THEN
    v_after.closed_at := CASE WHEN (p_patch->>'closed')::boolean THEN coalesce(v_before.closed_at, clock_timestamp()) END;
  END IF;
  IF v_after IS NOT DISTINCT FROM v_before THEN RETURN; END IF;
  UPDATE public.time_directions SET name = v_after.name, color_index = v_after.color_index, closed_at = v_after.closed_at,
    updated_by = v_actor, updated_at = clock_timestamp(), revision = revision + 1
  WHERE workspace_id = p_workspace_id AND id = p_direction_id;
END;
$$;

CREATE OR REPLACE FUNCTION public.time_update_weekly_goal(
  p_workspace_id uuid, p_goal_id uuid, p_expected_revision integer, p_patch jsonb
) RETURNS void LANGUAGE plpgsql SECURITY DEFINER SET search_path = '' AS $$
DECLARE
  v_actor uuid := public.time_lock_actor(p_workspace_id, 'member');
  v_before public.time_weekly_goals := jsonb_populate_record(NULL::public.time_weekly_goals,
    public.time_catalog_item(p_workspace_id, 'goal', p_goal_id, p_expected_revision, false));
  v_after public.time_weekly_goals;
BEGIN
  PERFORM public.time_catalog_patch(p_patch, ARRAY['title', 'week_start', 'completed', 'success_criterion', 'outcome_note']);
  v_after := jsonb_populate_record(v_before, p_patch - 'completed');
  v_after.title := btrim(v_after.title);
  v_after.success_criterion := nullif(btrim(v_after.success_criterion), '');
  v_after.outcome_note := nullif(btrim(v_after.outcome_note), '');
  IF p_patch ? 'completed' THEN
    v_after.completed_at := CASE WHEN (p_patch->>'completed')::boolean THEN coalesce(v_before.completed_at, clock_timestamp()) END;
  END IF;
  IF v_after IS NOT DISTINCT FROM v_before THEN RETURN; END IF;
  IF v_after.week_start IS DISTINCT FROM v_before.week_start THEN
    v_after.sort_order := public.time_catalog_position(p_workspace_id, 'goal', v_after.project_id,
      NULL, v_after.week_start, p_goal_id, NULL, v_actor);
  END IF;
  UPDATE public.time_weekly_goals SET title = v_after.title, week_start = v_after.week_start,
    completed_at = v_after.completed_at, success_criterion = v_after.success_criterion, outcome_note = v_after.outcome_note,
    sort_order = v_after.sort_order, updated_by = v_actor,
    updated_at = clock_timestamp(), revision = revision + 1
  WHERE workspace_id = p_workspace_id AND id = p_goal_id;
END;
$$;

CREATE OR REPLACE FUNCTION public.time_reorder_project(
  p_workspace_id uuid, p_project_id uuid, p_expected_revision integer, p_before_id uuid DEFAULT NULL
) RETURNS void LANGUAGE plpgsql SECURITY DEFINER SET search_path = '' AS $$
DECLARE
  v_actor uuid := public.time_lock_actor(p_workspace_id, 'member');
  v_position numeric;
BEGIN
  PERFORM public.time_catalog_item(p_workspace_id, 'project', p_project_id, p_expected_revision, false);
  v_position := public.time_catalog_position(p_workspace_id, 'project', NULL, NULL, NULL, p_project_id, p_before_id, v_actor);
  UPDATE public.time_projects SET sort_order = v_position, updated_by = v_actor,
    updated_at = clock_timestamp(), revision = revision + 1
  WHERE workspace_id = p_workspace_id AND id = p_project_id AND sort_order <> v_position;
END;
$$;

CREATE OR REPLACE FUNCTION public.time_move_direction(
  p_workspace_id uuid, p_direction_id uuid, p_expected_revision integer, p_project_id uuid,
  p_parent_id uuid DEFAULT NULL, p_before_id uuid DEFAULT NULL
) RETURNS void LANGUAGE plpgsql SECURITY DEFINER SET search_path = '' AS $$
DECLARE
  v_actor uuid := public.time_lock_actor(p_workspace_id, 'member');
  v_before public.time_directions := jsonb_populate_record(NULL::public.time_directions,
    public.time_catalog_item(p_workspace_id, 'direction', p_direction_id, p_expected_revision, false));
  v_position numeric;
  v_has_tasks boolean;
  v_tasks regclass := public.time_catalog_table('task');
  v_move_sql text := $move$
    UPDATE public.time_directions AS d SET project_id = $3,
      parent_id = CASE WHEN d.id = $2 THEN $4 ELSE d.parent_id END,
      sort_order = CASE WHEN d.id = $2 THEN $5 ELSE d.sort_order END,
      updated_by = $6, updated_at = clock_timestamp(), revision = d.revision + 1
    FROM public.time_catalog_subtree($1, $2) AS subtree
    WHERE d.workspace_id = $1 AND d.id = subtree.id AND (d.id = $2 OR d.project_id <> $3)
  $move$;
BEGIN
  PERFORM public.time_catalog_open_project(p_workspace_id, p_project_id, false);
  PERFORM public.time_catalog_parent(p_workspace_id, p_project_id, p_parent_id, p_direction_id);
  v_position := public.time_catalog_position(p_workspace_id, 'direction', p_project_id, p_parent_id, NULL,
    p_direction_id, p_before_id, v_actor);
  IF v_before.project_id = p_project_id AND v_before.parent_id IS NOT DISTINCT FROM p_parent_id
    AND v_before.sort_order = v_position THEN RETURN; END IF;
  IF v_before.project_id <> p_project_id AND v_tasks IS NOT NULL THEN
    EXECUTE format('SELECT EXISTS (SELECT FROM %s t
      JOIN public.time_catalog_subtree($1, $2) AS subtree ON subtree.id = t.direction_id
      WHERE t.workspace_id = $1)', v_tasks) INTO v_has_tasks USING p_workspace_id, p_direction_id;
    IF v_has_tasks THEN
      IF (SELECT lead_team_id FROM public.time_projects WHERE id = v_before.project_id) <>
        (SELECT lead_team_id FROM public.time_projects WHERE id = p_project_id) THEN
        RAISE check_violation USING MESSAGE = 'Cannot move a direction with tasks to a different team';
      END IF;
      -- Move both references in one statement so the composite key is never left split.
      v_move_sql := format('WITH moved AS (%s RETURNING d.id)
        UPDATE %s AS t SET project_id = $3, updated_by = $6,
          updated_at = clock_timestamp(), revision = t.revision + 1
        WHERE t.workspace_id = $1 AND t.direction_id IN (SELECT id FROM moved)', v_move_sql, v_tasks);
    END IF;
  END IF;
  EXECUTE v_move_sql USING p_workspace_id, p_direction_id, p_project_id, p_parent_id, v_position, v_actor;
END;
$$;

CREATE OR REPLACE FUNCTION public.time_reorder_weekly_goal(
  p_workspace_id uuid, p_goal_id uuid, p_expected_revision integer, p_before_id uuid DEFAULT NULL
) RETURNS void LANGUAGE plpgsql SECURITY DEFINER SET search_path = '' AS $$
DECLARE
  v_actor uuid := public.time_lock_actor(p_workspace_id, 'member');
  v_goal public.time_weekly_goals := jsonb_populate_record(NULL::public.time_weekly_goals,
    public.time_catalog_item(p_workspace_id, 'goal', p_goal_id, p_expected_revision, false));
  v_position numeric;
BEGIN
  v_position := public.time_catalog_position(p_workspace_id, 'goal', v_goal.project_id, NULL, v_goal.week_start,
    p_goal_id, p_before_id, v_actor);
  UPDATE public.time_weekly_goals SET sort_order = v_position, updated_by = v_actor,
    updated_at = clock_timestamp(), revision = revision + 1
  WHERE workspace_id = p_workspace_id AND id = p_goal_id AND sort_order <> v_position;
END;
$$;

-- Some local databases already have prototype tasks. Keep their tree and
-- trash behavior through the cutover while fresh databases await D1a.
CREATE OR REPLACE FUNCTION public.time_catalog_legacy_tasks(
  p_workspace_id uuid, p_kind text, p_id uuid, p_batch_at timestamptz, p_include_all boolean, p_directions uuid[]
) RETURNS SETOF uuid LANGUAGE plpgsql STABLE SET search_path = '' AS $$
DECLARE
  v_tasks regclass := public.time_catalog_table('task');
BEGIN
  IF v_tasks IS NULL OR p_kind = 'goal' THEN RETURN; END IF;
  RETURN QUERY EXECUTE format($tasks$
    SELECT t.id FROM %s t WHERE t.workspace_id = $1
      AND (($2 = 'project' AND t.project_id = $3 AND (t.direction_id IS NULL OR t.direction_id = ANY($6)))
        OR ($2 = 'direction' AND t.direction_id = ANY($6)))
      AND ($5 OR t.deleted_at IS NOT DISTINCT FROM $4)
  $tasks$, v_tasks) USING p_workspace_id, p_kind, p_id, p_batch_at, p_include_all, p_directions;
END;
$$;

CREATE OR REPLACE FUNCTION public.time_catalog_batch(
  p_workspace_id uuid, p_kind text, p_id uuid, p_batch_at timestamptz, p_include_all boolean
) RETURNS TABLE(item_kind text, item_id uuid, depth integer) LANGUAGE sql STABLE SET search_path = '' AS $$
  WITH RECURSIVE directions AS (
    SELECT d.id, d.deleted_at, 0 AS depth FROM public.time_directions d
      WHERE d.workspace_id = p_workspace_id AND (
        (p_kind = 'project' AND d.project_id = p_id AND d.parent_id IS NULL) OR
        (p_kind = 'direction' AND d.id = p_id)
      ) AND (p_include_all OR p_batch_at IS NULL OR d.deleted_at IS NULL OR d.deleted_at = p_batch_at)
    UNION ALL
    SELECT d.id, d.deleted_at, parent.depth + 1 FROM public.time_directions d
      JOIN directions parent ON d.parent_id = parent.id WHERE d.workspace_id = p_workspace_id
        AND (p_include_all OR p_batch_at IS NULL OR d.deleted_at IS NULL OR d.deleted_at = p_batch_at)
  )
  SELECT 'project', p.id, -1 FROM public.time_projects p
    WHERE p_kind = 'project' AND p.workspace_id = p_workspace_id AND p.id = p_id
  UNION ALL
  SELECT 'direction', d.id, d.depth FROM directions d
    WHERE p_include_all OR d.deleted_at IS NOT DISTINCT FROM p_batch_at
  UNION ALL
  SELECT 'goal', g.id, 0 FROM public.time_weekly_goals g WHERE g.workspace_id = p_workspace_id
    AND ((p_kind = 'project' AND g.project_id = p_id) OR (p_kind = 'goal' AND g.id = p_id))
    AND (p_include_all OR g.deleted_at IS NOT DISTINCT FROM p_batch_at)
  UNION ALL
  SELECT 'task', task.id, 2147483647 FROM public.time_catalog_legacy_tasks(
    p_workspace_id, p_kind, p_id, p_batch_at, p_include_all, ARRAY(SELECT d.id FROM directions d)
  ) AS task(id);
$$;

CREATE OR REPLACE FUNCTION public.time_set_catalog_trash(
  p_workspace_id uuid, p_kind text, p_id uuid, p_expected_revision integer, p_restore boolean
) RETURNS void LANGUAGE plpgsql SET search_path = '' AS $$
BEGIN
  PERFORM public.time_apply_catalog_trash(p_workspace_id,p_kind,p_id,p_expected_revision,p_restore,true,false);
END;
$$;

CREATE OR REPLACE FUNCTION public.time_trash_catalog_item(
  p_workspace_id uuid, p_kind text, p_id uuid, p_expected_revision integer
) RETURNS void LANGUAGE sql SECURITY DEFINER SET search_path = '' AS $$
  SELECT public.time_set_catalog_trash(p_workspace_id, p_kind, p_id, p_expected_revision, false);
$$;

CREATE OR REPLACE FUNCTION public.time_restore_catalog_item(
  p_workspace_id uuid, p_kind text, p_id uuid, p_expected_revision integer
) RETURNS void LANGUAGE sql SECURITY DEFINER SET search_path = '' AS $$
  SELECT public.time_set_catalog_trash(p_workspace_id, p_kind, p_id, p_expected_revision, true);
$$;

CREATE OR REPLACE FUNCTION public.time_purge_catalog_item(
  p_workspace_id uuid, p_kind text, p_id uuid, p_expected_revision integer
) RETURNS void LANGUAGE plpgsql SECURITY DEFINER SET search_path = '' AS $$
DECLARE
  v_item jsonb;
  v_project_id uuid;
  v_team_id uuid;
  v_group_id uuid := gen_random_uuid();
  v_target record;
  v_title text;
  v_identifier text;
  v_number text;
  v_task_team_id uuid;
BEGIN
  PERFORM public.time_lock_actor(p_workspace_id, 'admin');
  v_item := public.time_catalog_item(p_workspace_id, p_kind, p_id, p_expected_revision, true);
  v_project_id := CASE WHEN p_kind = 'project' THEN p_id ELSE (v_item->>'project_id')::uuid END;
  IF EXISTS (
    SELECT item_kind,item_id FROM public.time_catalog_batch(p_workspace_id,p_kind,p_id,NULL,true)
    EXCEPT
    SELECT item_kind,item_id FROM public.time_catalog_batch(
      p_workspace_id,p_kind,p_id,(v_item->>'deleted_at')::timestamptz,false)
  ) THEN
    RAISE check_violation USING MESSAGE = 'Trash scope contains items outside this bundle';
  END IF;
  SELECT lead_team_id INTO STRICT v_team_id FROM public.time_projects
    WHERE workspace_id = p_workspace_id AND id = v_project_id;
  IF NOT public.time_is_team_member(v_team_id) THEN v_team_id := NULL; END IF;
  FOR v_target IN SELECT * FROM public.time_catalog_batch(p_workspace_id, p_kind, p_id, NULL, true)
    ORDER BY depth DESC, item_kind, item_id
  LOOP
    EXECUTE format($purge$
      DELETE FROM %s AS item WHERE workspace_id = $1 AND id = $2 AND deleted_at IS NOT NULL
      RETURNING coalesce(to_jsonb(item)->>'title', to_jsonb(item)->>'name'),
        (to_jsonb(item)->>'team_id')::uuid, to_jsonb(item)->>'number'
    $purge$, public.time_catalog_table(v_target.item_kind))
    INTO v_title, v_task_team_id, v_number USING p_workspace_id, v_target.item_id;
    IF v_title IS NULL THEN
      RAISE check_violation USING MESSAGE = 'Move all catalog items to the trash before purging';
    END IF;
    v_identifier := CASE v_target.item_kind
      WHEN 'project' THEN 'PRJ-' || v_number
      WHEN 'task' THEN (SELECT key FROM public.time_teams WHERE id = v_task_team_id) || '-' || v_number
      ELSE v_target.item_id::text END;
    PERFORM public.time_append_activity(p_workspace_id,
      CASE WHEN v_target.item_kind = 'task' THEN v_task_team_id ELSE v_team_id END,
      v_target.item_kind || '.purged', v_target.item_id,
      p_context => jsonb_build_object('title', v_title, 'identifier', coalesce(v_identifier,v_target.item_id::text)),
      p_group_id => v_group_id,
      p_group_kind => CASE WHEN p_kind = 'goal' THEN 'single' ELSE 'cascade' END);
  END LOOP;
END;
$$;

REVOKE ALL ON FUNCTION public.time_catalog_table(text), public.time_catalog_patch(jsonb,text[]),
  public.time_catalog_item(uuid,text,uuid,integer,boolean), public.time_catalog_open_project(uuid,uuid,boolean),
  public.time_catalog_subtree(uuid,uuid), public.time_catalog_parent(uuid,uuid,uuid,uuid,boolean),
  public.time_catalog_lane(uuid,text,uuid,uuid,date), public.time_catalog_position(uuid,text,uuid,uuid,date,uuid,uuid,uuid),
  public.time_catalog_legacy_tasks(uuid,text,uuid,timestamptz,boolean,uuid[]),
  public.time_catalog_batch(uuid,text,uuid,timestamptz,boolean), public.time_set_catalog_trash(uuid,text,uuid,integer,boolean),
  public.time_create_project(uuid,text,uuid,jsonb), public.time_create_direction(uuid,uuid,text,uuid,jsonb),
  public.time_create_weekly_goal(uuid,uuid,date,text), public.time_update_project(uuid,uuid,integer,jsonb),
  public.time_update_direction(uuid,uuid,integer,jsonb), public.time_update_weekly_goal(uuid,uuid,integer,jsonb),
  public.time_reorder_project(uuid,uuid,integer,uuid), public.time_move_direction(uuid,uuid,integer,uuid,uuid,uuid),
  public.time_reorder_weekly_goal(uuid,uuid,integer,uuid), public.time_trash_catalog_item(uuid,text,uuid,integer),
  public.time_restore_catalog_item(uuid,text,uuid,integer), public.time_purge_catalog_item(uuid,text,uuid,integer)
  FROM PUBLIC, anon, authenticated, service_role;
GRANT EXECUTE ON FUNCTION public.time_create_project(uuid,text,uuid,jsonb), public.time_create_direction(uuid,uuid,text,uuid,jsonb),
  public.time_create_weekly_goal(uuid,uuid,date,text), public.time_update_project(uuid,uuid,integer,jsonb),
  public.time_update_direction(uuid,uuid,integer,jsonb), public.time_update_weekly_goal(uuid,uuid,integer,jsonb),
  public.time_reorder_project(uuid,uuid,integer,uuid), public.time_move_direction(uuid,uuid,integer,uuid,uuid,uuid),
  public.time_reorder_weekly_goal(uuid,uuid,integer,uuid), public.time_trash_catalog_item(uuid,text,uuid,integer),
  public.time_restore_catalog_item(uuid,text,uuid,integer), public.time_purge_catalog_item(uuid,text,uuid,integer)
  TO authenticated;
