-- A direct choice wins over any direction. Among directions, an exclusion
-- removes its whole subtree. Use the earliest matching inclusion so a
-- redundant inclusion does not remove a task already counted as done.
CREATE OR REPLACE FUNCTION public.time_goal_live_tasks(p_goal public.time_weekly_goals)
RETURNS TABLE(task_id uuid, team_id uuid, completed boolean)
LANGUAGE sql STABLE SET search_path = '' AS $$
  WITH RECURSIVE tree(id, mode, bound_at) AS (
    SELECT d.id,b.mode,b.bound_at
    FROM public.time_goal_directions b JOIN public.time_directions d ON d.id = b.direction_id
    WHERE b.goal_id = p_goal.id AND d.project_id = p_goal.project_id AND d.deleted_at IS NULL
    UNION
    SELECT d.id,tree.mode,tree.bound_at FROM tree
    JOIN public.time_directions d ON d.parent_id = tree.id
    WHERE d.project_id = p_goal.project_id AND d.deleted_at IS NULL
  ), direction_choices AS (
    SELECT id, bool_or(mode = 'exclude') AS excluded,
      min(bound_at) FILTER (WHERE mode = 'include') AS included_at
    FROM tree GROUP BY id
  )
  SELECT t.id,t.team_id,t.completed_at IS NOT NULL
  FROM public.time_tasks t
  LEFT JOIN public.time_goal_tasks b ON b.goal_id = p_goal.id AND b.task_id = t.id
  LEFT JOIN direction_choices d ON d.id = t.direction_id
  CROSS JOIN LATERAL (
    SELECT CASE WHEN b.mode = 'include' THEN b.bound_at
      WHEN b.mode IS NULL AND NOT d.excluded THEN d.included_at END AS since
  ) choice
  WHERE t.project_id = p_goal.project_id AND t.deleted_at IS NULL AND t.canceled_at IS NULL
    AND choice.since IS NOT NULL AND (t.completed_at IS NULL OR t.completed_at >= choice.since);
$$;

CREATE OR REPLACE FUNCTION public.time_read_goal_periods(
  p_workspace_id uuid, p_week_start date DEFAULT NULL, p_goal_id uuid DEFAULT NULL, p_task_id uuid DEFAULT NULL
) RETURNS TABLE(
  goal_id uuid, status text, task_ids uuid[], completed_task_ids uuid[], work_seconds bigint, captured_at timestamptz
) LANGUAGE sql STABLE SECURITY DEFINER SET search_path = '' AS $$
  SELECT g.id,
    CASE WHEN g.completed_at IS NOT NULL THEN
      CASE WHEN g.completed_at < boundary.week_end THEN 'achieved' ELSE 'achieved_late' END
      WHEN statement_timestamp() >= boundary.week_end THEN 'missed' ELSE 'in_progress' END,
    progress.task_ids, progress.completed_task_ids,
    public.time_goal_work_seconds(g.workspace_id,g.id,progress.task_ids,boundary.week_start,boundary.week_end,g.period_closed_at IS NOT NULL),
    g.period_closed_at
  FROM public.time_weekly_goals g
  JOIN public.time_workspaces w ON w.id = g.workspace_id
  CROSS JOIN LATERAL (
    SELECT g.week_start::timestamp AT TIME ZONE w.time_zone AS week_start,
      (g.week_start + 7)::timestamp AT TIME ZONE w.time_zone AS week_end
  ) boundary
  CROSS JOIN LATERAL (
    SELECT coalesce(array_agg(m.task_id ORDER BY m.task_id), '{}') AS task_ids,
      coalesce(array_agg(m.task_id ORDER BY m.task_id) FILTER (WHERE m.completed), '{}') AS completed_task_ids
    FROM (
      SELECT live.task_id,live.completed FROM public.time_goal_live_tasks(g) live WHERE g.period_closed_at IS NULL
      UNION ALL
      SELECT saved.id::uuid, (g.period_review->'completed_task_ids') ? saved.id
      FROM jsonb_array_elements_text(g.period_review->'task_ids') saved(id)
      WHERE public.time_is_team_member((g.period_review->'task_team_ids'->>saved.id)::uuid)
    ) m WHERE public.time_can_read_task(m.task_id)
  ) progress
  WHERE g.workspace_id = p_workspace_id AND g.deleted_at IS NULL AND public.time_can_read_project(g.project_id)
    AND (p_week_start IS NULL OR g.week_start = p_week_start)
    AND (p_goal_id IS NULL OR g.id = p_goal_id)
    AND (p_task_id IS NULL OR (p_task_id = ANY(progress.task_ids) AND NOT EXISTS (
      SELECT FROM public.time_goal_tasks b WHERE b.goal_id = g.id AND b.task_id = p_task_id AND b.mode = 'exclude'
    )))
  ORDER BY g.week_start DESC,g.sort_order,g.id;
$$;

-- An exact next-week candidate describes the same outcome. Matching is
-- independent of any task binding the caller cannot see.
CREATE OR REPLACE FUNCTION public.time_goal_continuation_candidate(p_goal public.time_weekly_goals)
RETURNS TABLE(continuation_goal_id uuid, continuation_revision integer, kind text)
LANGUAGE sql STABLE SET search_path = '' AS $$
  WITH existing AS (
    SELECT g.id,g.revision FROM public.time_weekly_goals g WHERE g.continued_from_goal_id = p_goal.id
  ), candidates AS (
    SELECT g.id,g.revision,count(*) OVER () AS matches FROM public.time_weekly_goals g
    WHERE g.project_id = p_goal.project_id AND g.week_start = p_goal.week_start + 7
      AND g.title = p_goal.title AND g.success_criterion IS NOT DISTINCT FROM p_goal.success_criterion
      AND g.deleted_at IS NULL AND g.period_closed_at IS NULL AND g.completed_at IS NULL
      AND g.continued_from_goal_id IS NULL AND NOT EXISTS (SELECT FROM existing)
  )
  SELECT id,revision,'existing' FROM existing
  UNION ALL
  SELECT id,revision,'link' FROM candidates WHERE matches = 1
  UNION ALL
  SELECT NULL,NULL,'create' WHERE NOT EXISTS (SELECT FROM existing)
    AND NOT EXISTS (SELECT FROM candidates WHERE matches = 1);
$$;

CREATE OR REPLACE FUNCTION public.time_preview_goal_carry(p_workspace_id uuid, p_goal_id uuid)
RETURNS TABLE(
  revision integer, next_week_start date, continuation_goal_id uuid, continuation_revision integer, kind text
) LANGUAGE plpgsql STABLE SECURITY DEFINER SET search_path = '' AS $$
DECLARE
  v_goal public.time_weekly_goals;
  v_candidate record;
BEGIN
  SELECT * INTO v_goal FROM public.time_weekly_goals g
  WHERE g.workspace_id = p_workspace_id AND g.id = p_goal_id AND g.deleted_at IS NULL
    AND public.time_can_edit_project(g.project_id);
  IF NOT FOUND THEN RAISE insufficient_privilege USING MESSAGE = 'Forbidden'; END IF;
  SELECT * INTO STRICT v_candidate FROM public.time_goal_continuation_candidate(v_goal);
  IF v_goal.period_closed_at IS NOT NULL AND v_candidate.kind <> 'existing' THEN
    RAISE check_violation USING MESSAGE = 'Goal period is closed';
  END IF;
  RETURN QUERY SELECT v_goal.revision,v_goal.week_start + 7,v_candidate.continuation_goal_id,
    v_candidate.continuation_revision,v_candidate.kind;
END;
$$;

-- The caller holds the workspace mutation lock. Validate the entire selection
-- before changing any binding, with the same error for out-of-scope targets.
CREATE OR REPLACE FUNCTION public.time_change_goal_bindings(
  p_goal public.time_weekly_goals, p_action text, p_task_ids uuid[], p_direction_ids uuid[], p_at timestamptz
) RETURNS boolean LANGUAGE plpgsql SET search_path = '' AS $$
DECLARE
  v_task_count integer;
  v_direction_count integer;
BEGIN
  IF p_goal.period_closed_at IS NOT NULL AND (p_action <> 'exclude' OR cardinality(p_direction_ids) > 0) THEN
    RAISE check_violation USING MESSAGE = 'Goal period is closed';
  END IF;
  IF EXISTS (
    SELECT FROM unnest(p_task_ids) selected(id)
    WHERE NOT EXISTS (
      SELECT FROM public.time_tasks t WHERE t.id = selected.id AND t.workspace_id = p_goal.workspace_id
        AND public.time_can_read_task(t.id)
        AND CASE
          WHEN p_goal.period_closed_at IS NOT NULL THEN public.time_is_team_member(
            (p_goal.period_review->'task_team_ids'->>t.id::text)::uuid
          )
          WHEN p_action = 'clear' THEN EXISTS (
            SELECT FROM public.time_goal_tasks b WHERE b.goal_id = p_goal.id AND b.task_id = t.id
          ) OR t.project_id = p_goal.project_id
          ELSE t.project_id = p_goal.project_id AND t.deleted_at IS NULL
        END
    )
  ) OR EXISTS (
    SELECT FROM unnest(p_direction_ids) selected(id)
    WHERE NOT EXISTS (
      SELECT FROM public.time_directions d WHERE d.id = selected.id AND d.workspace_id = p_goal.workspace_id
        AND public.time_can_read_project(d.project_id)
        AND CASE WHEN p_action = 'clear' THEN EXISTS (
          SELECT FROM public.time_goal_directions b WHERE b.goal_id = p_goal.id AND b.direction_id = d.id
        ) OR d.project_id = p_goal.project_id
        ELSE d.project_id = p_goal.project_id AND d.deleted_at IS NULL END
    )
  ) THEN
    RAISE insufficient_privilege USING MESSAGE = 'Forbidden';
  END IF;

  IF p_action = 'clear' THEN
    DELETE FROM public.time_goal_tasks WHERE goal_id = p_goal.id AND task_id = ANY(p_task_ids);
    GET DIAGNOSTICS v_task_count = ROW_COUNT;
    DELETE FROM public.time_goal_directions WHERE goal_id = p_goal.id AND direction_id = ANY(p_direction_ids);
    GET DIAGNOSTICS v_direction_count = ROW_COUNT;
  ELSE
    INSERT INTO public.time_goal_tasks AS b(goal_id,task_id,mode,bound_at)
    SELECT p_goal.id,t.id,p_action,p_at FROM public.time_tasks t
    WHERE t.id = ANY(p_task_ids) AND (p_action <> 'include' OR (t.completed_at IS NULL AND t.canceled_at IS NULL))
    ON CONFLICT (goal_id,task_id) DO UPDATE SET mode = excluded.mode,bound_at = excluded.bound_at
    WHERE b.mode <> excluded.mode;
    GET DIAGNOSTICS v_task_count = ROW_COUNT;
    INSERT INTO public.time_goal_directions AS b(goal_id,direction_id,mode,bound_at)
    SELECT p_goal.id,d.id,p_action,p_at FROM public.time_directions d WHERE d.id = ANY(p_direction_ids)
    ON CONFLICT (goal_id,direction_id) DO UPDATE SET mode = excluded.mode,bound_at = excluded.bound_at
    WHERE b.mode <> excluded.mode;
    GET DIAGNOSTICS v_direction_count = ROW_COUNT;
  END IF;
  RETURN v_task_count + v_direction_count > 0;
END;
$$;

CREATE OR REPLACE FUNCTION public.time_apply_goal_action(
  p_workspace_id uuid, p_goal_id uuid, p_expected_revision integer, p_action text,
  p_task_ids uuid[] DEFAULT '{}', p_direction_ids uuid[] DEFAULT '{}', p_note text DEFAULT NULL,
  p_expected_continuation_id uuid DEFAULT NULL, p_expected_continuation_revision integer DEFAULT NULL
) RETURNS TABLE(revision integer, continuation_goal_id uuid)
LANGUAGE plpgsql SECURITY DEFINER SET search_path = '' AS $$
DECLARE
  v_actor uuid := public.time_lock_actor(p_workspace_id,'member');
  v_at timestamptz := clock_timestamp();
  v_goal public.time_weekly_goals;
  v_candidate_id uuid;
  v_candidate_revision integer;
  v_carry_kind text;
  v_continuation uuid;
  v_binding_action boolean := p_action IN ('include','exclude','clear');
  v_close boolean := p_action IN ('close','carry','achieve_and_close');
  v_note text;
  v_completed_at timestamptz;
  v_review jsonb;
BEGIN
  IF p_action IS NULL OR p_action NOT IN ('include','exclude','clear','close','carry','achieve','achieve_and_close')
    OR p_task_ids IS NULL OR p_direction_ids IS NULL
    OR (NOT v_binding_action AND cardinality(p_task_ids) + cardinality(p_direction_ids) > 0)
    OR (v_binding_action AND p_note IS NOT NULL)
    OR (p_action <> 'carry' AND (p_expected_continuation_id IS NOT NULL OR p_expected_continuation_revision IS NOT NULL)) THEN
    RAISE invalid_parameter_value USING MESSAGE = 'Invalid goal action';
  END IF;

  SELECT * INTO v_goal FROM public.time_weekly_goals g
    WHERE g.workspace_id = p_workspace_id AND g.id = p_goal_id AND public.time_can_edit_project(g.project_id)
    FOR UPDATE;
  IF NOT FOUND THEN RAISE insufficient_privilege USING MESSAGE = 'Forbidden'; END IF;
  IF v_goal.deleted_at IS NOT NULL THEN RAISE check_violation USING MESSAGE = 'Goal is in the trash'; END IF;
  IF p_action = 'carry' THEN
    SELECT c.continuation_goal_id,c.continuation_revision,c.kind
    INTO STRICT v_candidate_id,v_candidate_revision,v_carry_kind
    FROM public.time_goal_continuation_candidate(v_goal) c;
    -- A network retry can still refer to the pre-close revision and preview.
    IF v_carry_kind = 'existing' THEN
      RETURN QUERY SELECT v_goal.revision,v_candidate_id;
      RETURN;
    END IF;
  END IF;
  IF v_goal.revision IS DISTINCT FROM p_expected_revision THEN
    RAISE SQLSTATE 'PT409' USING MESSAGE = 'stale_revision';
  END IF;

  IF v_binding_action THEN
    IF public.time_change_goal_bindings(v_goal,p_action,p_task_ids,p_direction_ids,v_at) THEN
      UPDATE public.time_weekly_goals g SET revision = g.revision + 1,updated_by = v_actor,updated_at = v_at
      WHERE g.id = p_goal_id RETURNING g.revision INTO v_goal.revision;
    END IF;
    RETURN QUERY SELECT v_goal.revision,NULL::uuid;
    RETURN;
  END IF;

  IF v_close AND v_goal.period_closed_at IS NOT NULL THEN
    RAISE check_violation USING MESSAGE = 'Goal period is closed';
  END IF;
  IF p_action = 'carry' AND (v_candidate_id IS DISTINCT FROM p_expected_continuation_id
    OR v_candidate_revision IS DISTINCT FROM p_expected_continuation_revision) THEN
    RAISE SQLSTATE 'PT409' USING MESSAGE = 'stale_continuation';
  END IF;
  v_note := CASE WHEN p_note IS NULL THEN v_goal.outcome_note ELSE nullif(btrim(p_note),'') END;
  v_completed_at := coalesce(v_goal.completed_at,
    CASE WHEN p_action IN ('achieve','achieve_and_close') THEN v_at END);

  IF v_close THEN
    -- Store the complete snapshot privately. Reads filter both the original
    -- team and current task access before returning IDs and progress.
    SELECT jsonb_build_object('captured_at',v_at,
      'task_ids',coalesce(jsonb_agg(m.task_id ORDER BY m.task_id),'[]'),
      'completed_task_ids',coalesce(jsonb_agg(m.task_id ORDER BY m.task_id) FILTER (WHERE m.completed),'[]'),
      'task_team_ids',coalesce(jsonb_object_agg(m.task_id,m.team_id),'{}'),
      'work_seconds',0)
    INTO v_review FROM public.time_goal_live_tasks(v_goal) m;
  END IF;
  IF v_close OR (v_completed_at,v_note) IS DISTINCT FROM (v_goal.completed_at,v_goal.outcome_note) THEN
    UPDATE public.time_weekly_goals g SET completed_at = v_completed_at,outcome_note = v_note,
      period_closed_at = CASE WHEN v_close THEN v_at ELSE g.period_closed_at END,
      period_review = CASE WHEN v_close THEN v_review ELSE g.period_review END,
      revision = g.revision + 1,updated_by = v_actor,updated_at = v_at
    WHERE g.id = p_goal_id RETURNING g.revision INTO v_goal.revision;
  END IF;

  IF p_action = 'carry' THEN
    IF v_carry_kind = 'link' THEN
      v_continuation := v_candidate_id;
      UPDATE public.time_weekly_goals g SET continued_from_goal_id = p_goal_id,revision = g.revision + 1,
        updated_by = v_actor,updated_at = v_at WHERE g.id = v_continuation;
    ELSE
      INSERT INTO public.time_weekly_goals(workspace_id,project_id,week_start,title,success_criterion,
        continued_from_goal_id,sort_order,created_by,updated_by)
      VALUES (v_goal.workspace_id,v_goal.project_id,v_goal.week_start + 7,v_goal.title,v_goal.success_criterion,p_goal_id,
        public.time_catalog_position(p_workspace_id,'goal',v_goal.project_id,NULL,v_goal.week_start + 7,NULL,NULL,v_actor),
        v_actor,v_actor) RETURNING id INTO v_continuation;
    END IF;

    -- Start a fresh completion cutoff for inherited includes. Existing
    -- bindings unrelated to the predecessor stay on a linked candidate.
    INSERT INTO public.time_goal_tasks(goal_id,task_id,mode,bound_at)
    SELECT v_continuation,b.task_id,b.mode,v_at FROM public.time_goal_tasks b WHERE b.goal_id = p_goal_id
    ON CONFLICT (goal_id,task_id) DO UPDATE SET mode = excluded.mode,bound_at = excluded.bound_at;
    INSERT INTO public.time_goal_directions(goal_id,direction_id,mode,bound_at)
    SELECT v_continuation,b.direction_id,b.mode,v_at FROM public.time_goal_directions b WHERE b.goal_id = p_goal_id
    ON CONFLICT (goal_id,direction_id) DO UPDATE SET mode = excluded.mode,bound_at = excluded.bound_at;
  END IF;
  RETURN QUERY SELECT v_goal.revision,v_continuation;
END;
$$;

REVOKE ALL ON FUNCTION public.time_goal_live_tasks(public.time_weekly_goals),
  public.time_read_goal_periods(uuid,date,uuid,uuid),
  public.time_goal_continuation_candidate(public.time_weekly_goals),public.time_preview_goal_carry(uuid,uuid),
  public.time_change_goal_bindings(public.time_weekly_goals,text,uuid[],uuid[],timestamptz),
  public.time_apply_goal_action(uuid,uuid,integer,text,uuid[],uuid[],text,uuid,integer)
  FROM PUBLIC, anon, authenticated, service_role;
GRANT EXECUTE ON FUNCTION public.time_read_goal_periods(uuid,date,uuid,uuid),
  public.time_preview_goal_carry(uuid,uuid),
  public.time_apply_goal_action(uuid,uuid,integer,text,uuid[],uuid[],text,uuid,integer) TO authenticated;
