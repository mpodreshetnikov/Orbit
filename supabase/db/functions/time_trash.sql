-- The physical scope includes older descendants when checking whether a
-- hard delete can be carried out without destroying a different bundle.
CREATE OR REPLACE FUNCTION public.time_trash_scope(
  p_workspace_id uuid, p_kind text, p_id uuid, p_deleted_at timestamptz, p_include_all boolean
) RETURNS TABLE(kind text, id uuid, depth integer)
LANGUAGE sql STABLE SET search_path = '' AS $$
  SELECT item_kind, item_id, c.depth
  FROM public.time_catalog_batch(p_workspace_id, p_kind, p_id, p_deleted_at, p_include_all) c
  WHERE p_kind <> 'task'
  UNION ALL
  SELECT 'task', t.id, f.depth
  FROM public.time_task_descendants(p_workspace_id,p_id) f JOIN public.time_tasks t ON t.id = f.id
  WHERE p_kind = 'task' AND (p_include_all OR t.deleted_at IS NOT DISTINCT FROM p_deleted_at);
$$;

CREATE OR REPLACE FUNCTION public.time_kept_trash_moves(
  p_workspace_id uuid, p_kind text, p_id uuid, p_group_id uuid
) RETURNS SETOF public.time_activity LANGUAGE sql STABLE SET search_path = '' AS $$
  SELECT e.* FROM public.time_activity e WHERE e.workspace_id=p_workspace_id AND e.group_id=p_group_id
    AND e.event_type='task.moved' AND CASE p_kind
      WHEN 'task' THEN e.changes @> jsonb_build_array(jsonb_build_object('field','parent_task_id','from',p_id,'to',NULL))
      WHEN 'project' THEN e.group_kind='cascade'
        AND e.changes @> jsonb_build_array(jsonb_build_object('field','project_id','from',p_id,'to',NULL))
      WHEN 'direction' THEN e.group_kind='cascade' AND EXISTS (
        SELECT FROM public.time_catalog_subtree(p_workspace_id,p_id) f
        WHERE e.changes @> jsonb_build_array(jsonb_build_object('field','direction_id','from',f.id,'to',NULL))
      )
      ELSE false END;
$$;

-- Consult the deletion actor when available. Later bookkeeping can change
-- updated_by on an already deleted row, including moving a deleted branch.
CREATE OR REPLACE FUNCTION public.time_can_read_deleted_catalog(p_kind text, p_id uuid)
RETURNS boolean LANGUAGE plpgsql STABLE SECURITY DEFINER SET search_path = '' AS $$
DECLARE
  v_item jsonb;
  v_workspace_id uuid;
  v_actor uuid;
BEGIN
  IF p_kind IS NULL OR p_kind NOT IN ('project','direction','goal') THEN RETURN false; END IF;
  EXECUTE format('SELECT to_jsonb(t) FROM %s t WHERE t.id=$1 AND t.deleted_at IS NOT NULL',
    public.time_catalog_table(p_kind)) INTO v_item USING p_id;
  IF v_item IS NULL OR NOT public.time_can_read_project(coalesce((v_item->>'project_id')::uuid,p_id)) THEN
    RETURN false;
  END IF;
  v_workspace_id := (v_item->>'workspace_id')::uuid;
  v_actor := public.time_current_member(v_workspace_id);
  RETURN v_actor IS NOT NULL AND coalesce((
    SELECT (a.actor_member_id=v_actor) IS TRUE FROM public.time_activity a
    WHERE a.workspace_id=v_workspace_id AND a.entity_type=p_kind AND a.entity_id=p_id
      AND a.event_type=p_kind || '.trashed'
    ORDER BY a.seq DESC LIMIT 1
  ),(v_item->>'updated_by')::uuid=v_actor,false);
END;
$$;

-- Only the RPC projects trash metadata to the caller. Resolve team and guest
-- visibility before following links, choosing roots, or counting descendants.
CREATE OR REPLACE FUNCTION public.time_list_trash(p_workspace_id uuid)
RETURNS TABLE (
  kind text, id uuid, revision integer, team_id uuid, title text, identifier text,
  project_title text, direction_title text, parent_title text, deleted_at timestamptz,
  actor_id uuid, actor_name text, actor_kind text, confirmed_by_name text,
  group_id uuid, bundle_kind text, bundle_id uuid, blocker_kind text, blocker_title text,
  can_restore boolean, can_purge boolean, purge_count integer, kept_count integer
)
LANGUAGE sql STABLE SECURITY DEFINER SET search_path = '' AS $$
  WITH RECURSIVE actor AS MATERIALIZED (
    SELECT m.id, m.role FROM public.time_members m
    WHERE m.id = public.time_current_member(p_workspace_id)
  ), teams AS MATERIALIZED (
    SELECT t.id, t.key, t.archived_at FROM public.time_teams t
    WHERE t.workspace_id = p_workspace_id AND public.time_is_team_member(t.id)
  ), projects AS MATERIALIZED (
    SELECT p.*, t.archived_at AS team_archived FROM public.time_projects p JOIN teams t ON t.id = p.lead_team_id
    WHERE p.workspace_id = p_workspace_id
  ), items AS (
    SELECT 'project'::text AS kind, p.id, p.revision, p.lead_team_id AS team_id, p.name AS title,
      'PRJ-' || p.number AS identifier, NULL::uuid AS project_id, NULL::uuid AS direction_id,
      NULL::uuid AS parent_id, p.deleted_at, p.updated_by, p.team_archived
    FROM projects p WHERE p.deleted_at IS NOT NULL
    UNION ALL
    SELECT 'direction', d.id, d.revision, p.lead_team_id, d.name, d.id::text, d.project_id, d.parent_id,
      NULL, d.deleted_at, d.updated_by, p.team_archived
    FROM public.time_directions d JOIN projects p ON p.id = d.project_id WHERE d.deleted_at IS NOT NULL
    UNION ALL
    SELECT 'goal', g.id, g.revision, p.lead_team_id, g.title, g.id::text, g.project_id, NULL,
      NULL, g.deleted_at, g.updated_by, p.team_archived
    FROM public.time_weekly_goals g JOIN projects p ON p.id = g.project_id WHERE g.deleted_at IS NOT NULL
    UNION ALL
    SELECT 'task', t.id, t.revision, t.team_id, t.title, team.key || '-' || t.number,
      t.project_id, t.direction_id, t.parent_task_id, t.deleted_at, t.updated_by, team.archived_at
    FROM public.time_tasks t JOIN teams team ON team.id = t.team_id
    WHERE t.workspace_id = p_workspace_id AND t.deleted_at IS NOT NULL
  ), visible AS MATERIALIZED (
    SELECT i.*, e.group_id, e.group_kind, e.actor_kind, e.confirmed_by_member_id,
      coalesce(e.actor_member_id, CASE WHEN e.id IS NULL THEN i.updated_by END) AS deleted_by,
      coalesce(e.context->>'title', i.title) AS snapshot_title,
      coalesce(e.context->>'identifier', i.identifier) AS snapshot_identifier,
      a.role AS reader_role
    FROM items i CROSS JOIN actor a
    LEFT JOIN LATERAL (
      SELECT e.id, e.group_id, e.group_kind, e.context, e.actor_kind, e.actor_member_id, e.confirmed_by_member_id
      FROM public.time_activity e WHERE e.workspace_id = p_workspace_id
        AND e.entity_type = i.kind AND e.entity_id = i.id AND e.event_type = i.kind || '.trashed'
      ORDER BY e.seq DESC LIMIT 1
    ) e ON true
    WHERE a.role <> 'guest' OR coalesce(e.actor_member_id, CASE WHEN e.id IS NULL THEN i.updated_by END) = a.id
  ), links AS MATERIALIZED (
    SELECT v.kind, v.id, parent.kind AS parent_kind, parent.id AS parent_id
    FROM visible v LEFT JOIN visible parent ON parent.deleted_at = v.deleted_at
      AND parent.id = coalesce(v.parent_id, v.direction_id, v.project_id)
      AND parent.kind = CASE WHEN v.parent_id IS NOT NULL THEN 'task'
        WHEN v.direction_id IS NOT NULL THEN 'direction' ELSE 'project' END
      AND (parent.group_id = v.group_id OR parent.group_id IS NULL OR v.group_id IS NULL
        OR (parent.group_kind = 'single' AND v.group_kind = 'single'))
  ), bundles(kind, id, root_kind, root_id) AS (
    SELECT kind, id, kind, id FROM links WHERE parent_id IS NULL
    UNION ALL
    SELECT l.kind, l.id, b.root_kind, b.root_id
    FROM links l JOIN bundles b ON b.kind = l.parent_kind AND b.id = l.parent_id
  )
  SELECT v.kind, v.id, v.revision, v.team_id, v.snapshot_title, v.snapshot_identifier,
    p.name, d.name, parent.title, v.deleted_at, v.deleted_by, m.display_name,
    coalesce(v.actor_kind, CASE WHEN m.id IS NOT NULL THEN m.kind END), confirmer.display_name,
    v.group_id, b.root_kind, b.root_id,
    CASE WHEN blocked.project THEN 'project'
      WHEN blocked.direction THEN 'direction' WHEN blocked.parent THEN 'task' END,
    CASE WHEN blocked.project THEN CASE WHEN raw_project.deleted_at IS NOT NULL THEN p.name END
      WHEN blocked.direction THEN d.name WHEN blocked.parent THEN parent.title END,
    v.reader_role IN ('member','admin','owner') AND v.team_archived IS NULL,
    v.reader_role IN ('admin','owner') AND v.team_archived IS NULL,
    CASE WHEN v.reader_role IN ('admin','owner') THEN (
      SELECT count(*)::integer FROM public.time_trash_scope(p_workspace_id,v.kind,v.id,v.deleted_at,false) s
      JOIN visible child ON child.kind = s.kind AND child.id = s.id
    ) ELSE 0 END,
    CASE WHEN v.reader_role IN ('member','admin','owner') THEN (
      SELECT count(*)::integer FROM public.time_kept_trash_moves(p_workspace_id,v.kind,v.id,v.group_id) e
      JOIN public.time_tasks t ON t.id = e.entity_id JOIN teams team ON team.id = t.team_id AND team.id = e.team_id
      WHERE t.deleted_at IS NULL AND e.revision_after = t.revision
    ) ELSE 0 END
  FROM visible v JOIN bundles b USING (kind,id)
  LEFT JOIN public.time_members m ON m.id = v.deleted_by
  LEFT JOIN public.time_members confirmer ON confirmer.id = v.confirmed_by_member_id
  LEFT JOIN public.time_projects raw_project ON raw_project.id = v.project_id
  LEFT JOIN projects p ON p.id = v.project_id AND (
    v.reader_role <> 'guest' OR p.deleted_at IS NULL OR public.time_can_read_deleted_catalog('project',p.id))
  LEFT JOIN public.time_directions raw_direction ON raw_direction.id = v.direction_id
  LEFT JOIN public.time_directions d ON d.id = raw_direction.id AND p.id IS NOT NULL AND (
    v.reader_role <> 'guest' OR d.deleted_at IS NULL OR public.time_can_read_deleted_catalog('direction',d.id))
  LEFT JOIN public.time_tasks raw_parent ON raw_parent.id = v.parent_id
  LEFT JOIN public.time_tasks parent ON parent.id = raw_parent.id AND public.time_can_read_task(raw_parent.id)
  CROSS JOIN LATERAL (
    SELECT raw_project.deleted_at IS NOT NULL OR (v.kind = 'task' AND v.project_id IS NOT NULL AND NOT EXISTS (
      SELECT FROM public.time_project_teams t WHERE t.project_id = v.project_id AND t.team_id = v.team_id
    )) AS project, raw_direction.deleted_at IS NOT NULL AS direction,
      raw_parent.deleted_at IS NOT NULL OR (raw_parent.id IS NOT NULL AND raw_parent.team_id <> v.team_id) AS parent
  ) blocked
  ORDER BY v.deleted_at DESC, v.kind, v.id;
$$;

CREATE OR REPLACE FUNCTION public.time_preview_catalog_trash(
  p_workspace_id uuid, p_kind text, p_id uuid, p_expected_revision integer
) RETURNS jsonb LANGUAGE plpgsql SECURITY DEFINER SET search_path = '' AS $$
BEGIN
  PERFORM public.time_lock_actor(p_workspace_id,'member');
  PERFORM public.time_catalog_item(p_workspace_id,p_kind,p_id,p_expected_revision,false);
  RETURN (
    SELECT jsonb_build_object(
      'directions',count(*) FILTER (WHERE s.kind = 'direction'),
      'goals',count(*) FILTER (WHERE s.kind = 'goal'),
      'tasks',count(t.id),
      'openTasks',count(t.id) FILTER (WHERE state.type NOT IN ('completed','canceled'))
    )
    FROM public.time_trash_scope(p_workspace_id,p_kind,p_id,NULL,false) s
    LEFT JOIN public.time_tasks t ON s.kind = 'task' AND s.id = t.id AND public.time_is_team_member(t.team_id)
    LEFT JOIN public.time_workflow_states state ON state.id = t.state_id
    WHERE s.id <> p_id OR s.kind <> p_kind
  );
END;
$$;

CREATE OR REPLACE FUNCTION public.time_apply_catalog_trash(
  p_workspace_id uuid, p_kind text, p_id uuid, p_expected_revision integer,
  p_restore boolean, p_bundle boolean, p_keep_tasks boolean
) RETURNS void LANGUAGE plpgsql SET search_path = '' AS $$
DECLARE
  v_actor uuid := public.time_lock_actor(p_workspace_id,'member');
  v_item jsonb := public.time_catalog_item(p_workspace_id,p_kind,p_id,p_expected_revision,p_restore);
  v_project_id uuid := coalesce((v_item->>'project_id')::uuid,p_id);
  v_before timestamptz := (v_item->>'deleted_at')::timestamptz;
  v_at timestamptz := clock_timestamp();
  v_after timestamptz := CASE WHEN NOT p_restore THEN v_at END;
  v_group uuid := gen_random_uuid();
  v_group_kind text := CASE WHEN p_bundle AND p_kind <> 'goal' THEN 'cascade' ELSE 'single' END;
  v_task_ids uuid[];
  v_team_id uuid;
  v_affected_team uuid;
  v_set record;
  v_row jsonb;
BEGIN
  IF p_restore AND p_kind <> 'project' THEN
    PERFORM public.time_catalog_open_project(p_workspace_id,v_project_id,true);
    IF p_kind = 'direction' THEN
      PERFORM public.time_catalog_parent(p_workspace_id,v_project_id,(v_item->>'parent_id')::uuid,NULL,true);
    END IF;
  END IF;
  SELECT lead_team_id INTO STRICT v_team_id FROM public.time_projects WHERE id = v_project_id;

  -- Save the scope before restoring any of its ancestors. Direction trees
  -- can contain separately deleted branches that must stay in the trash.
  SELECT coalesce(array_agg(id),'{}') INTO v_task_ids FROM public.time_trash_scope(
    p_workspace_id,p_kind,p_id,v_before,false) WHERE kind = 'task' AND p_bundle;
  FOR v_affected_team IN SELECT DISTINCT team_id FROM public.time_tasks WHERE id=ANY(v_task_ids)
  LOOP
    PERFORM public.time_require_task_team(p_workspace_id,v_affected_team);
  END LOOP;
  INSERT INTO public.time_task_activity_contexts (task_id,group_id,group_kind)
  SELECT id,v_group,v_group_kind FROM unnest(v_task_ids) id;
  IF NOT p_restore AND p_keep_tasks THEN
    UPDATE public.time_tasks SET
      project_id = CASE WHEN p_kind <> 'project' THEN project_id END, direction_id = NULL,
      milestone_id = CASE WHEN p_kind <> 'project' THEN milestone_id END, updated_by = v_actor
    WHERE id = ANY(v_task_ids);
  ELSE
    UPDATE public.time_tasks t SET deleted_at = v_after, updated_by = v_actor, parent_task_id = CASE
      WHEN NOT p_restore OR EXISTS (
        SELECT FROM public.time_tasks parent WHERE parent.id=t.parent_task_id
          AND (parent.deleted_at IS NULL OR parent.id=ANY(v_task_ids))
          AND parent.project_id IS NOT DISTINCT FROM t.project_id AND parent.direction_id IS NOT DISTINCT FROM t.direction_id
      ) THEN t.parent_task_id END
    WHERE t.id = ANY(v_task_ids);
  END IF;
  DELETE FROM public.time_task_activity_contexts WHERE task_id = ANY(v_task_ids);

  FOR v_set IN
    SELECT kind,array_agg(id) AS ids FROM public.time_trash_scope(p_workspace_id,p_kind,p_id,v_before,false)
    WHERE kind <> 'task' AND (p_bundle OR (kind,id) = (p_kind,p_id))
    GROUP BY kind ORDER BY CASE kind WHEN 'project' THEN 0 WHEN 'direction' THEN 1 ELSE 2 END
  LOOP
    FOR v_row IN EXECUTE format('UPDATE %s AS item SET deleted_at = $1, updated_by = $2, updated_at = $3,
      revision = revision + 1 WHERE workspace_id = $4 AND id = ANY($5) RETURNING to_jsonb(item)',
      public.time_catalog_table(v_set.kind)) USING v_after,v_actor,v_at,p_workspace_id,v_set.ids
    LOOP
      PERFORM public.time_append_activity(p_workspace_id,v_team_id,
        v_set.kind || CASE WHEN p_restore THEN '.restored' ELSE '.trashed' END,(v_row->>'id')::uuid,
        jsonb_build_array(jsonb_build_object('field','deleted_at','from',v_before,'to',v_after)),
        jsonb_build_object('title',coalesce(v_row->>'title',v_row->>'name'),'identifier',
          CASE WHEN v_set.kind = 'project' THEN 'PRJ-' || (v_row->>'number') ELSE v_row->>'id' END),
        (v_row->>'revision')::integer,v_group,v_group_kind);
    END LOOP;
  END LOOP;
END;
$$;

CREATE OR REPLACE FUNCTION public.time_trash_catalog_with_options(
  p_workspace_id uuid, p_kind text, p_id uuid, p_expected_revision integer, p_keep_tasks boolean
) RETURNS void LANGUAGE sql SECURITY DEFINER SET search_path = '' AS $$
  SELECT public.time_apply_catalog_trash(p_workspace_id,p_kind,p_id,p_expected_revision,false,true,coalesce(p_keep_tasks,false));
$$;

CREATE OR REPLACE FUNCTION public.time_restore_trash_item(
  p_workspace_id uuid, p_kind text, p_id uuid, p_expected_revision integer, p_mode text
) RETURNS void LANGUAGE plpgsql SECURITY DEFINER SET search_path = '' AS $$
DECLARE
  v_actor uuid := public.time_lock_actor(p_workspace_id,'member');
  v_item record;
  v_row public.time_tasks;
  v_project public.time_projects;
  v_direction public.time_directions;
  v_parent public.time_tasks;
  v_binding_id uuid;
  v_binding_revision integer;
  v_kept record;
  v_bundle boolean := p_mode IN ('bundle','undo');
BEGIN
  IF p_mode IS NULL OR p_mode NOT IN ('bundle','single','bindings','undo','kept_children') THEN
    RAISE invalid_parameter_value USING MESSAGE = 'Invalid restore mode';
  END IF;
  SELECT * INTO v_item FROM public.time_list_trash(p_workspace_id) WHERE kind=p_kind AND id=p_id;
  IF NOT FOUND OR NOT v_item.can_restore THEN RAISE insufficient_privilege USING MESSAGE = 'Forbidden'; END IF;
  IF v_item.revision IS DISTINCT FROM p_expected_revision THEN RAISE SQLSTATE 'PT409' USING MESSAGE = 'stale_revision'; END IF;
  IF v_bundle AND (v_item.bundle_kind,v_item.bundle_id) <> (p_kind,p_id) THEN
    SELECT revision INTO p_expected_revision FROM public.time_list_trash(p_workspace_id)
    WHERE kind=v_item.bundle_kind AND id=v_item.bundle_id;
    PERFORM public.time_restore_trash_item(p_workspace_id,v_item.bundle_kind,v_item.bundle_id,p_expected_revision,p_mode);
    RETURN;
  END IF;

  IF p_kind <> 'task' THEN
    PERFORM public.time_apply_catalog_trash(p_workspace_id,p_kind,p_id,p_expected_revision,true,v_bundle,false);
  ELSIF v_bundle THEN
    PERFORM public.time_set_task_trash(p_workspace_id,p_id,p_expected_revision,true,false);
  ELSE
    v_row := public.time_get_task_for_update(p_workspace_id,p_id,p_expected_revision,true);
    SELECT * INTO v_project FROM public.time_projects WHERE id = v_row.project_id;
    SELECT * INTO v_direction FROM public.time_directions WHERE id = v_row.direction_id;
    SELECT * INTO v_parent FROM public.time_tasks WHERE id = v_row.parent_task_id;
    IF p_mode = 'bindings' THEN
      -- Restore outer bindings first. Each step retains its own team check
      -- and may have already restored this task as part of its bundle.
      IF v_project.deleted_at IS NOT NULL THEN
        IF NOT public.time_can_edit_project(v_project.id) THEN RAISE insufficient_privilege USING MESSAGE = 'Forbidden'; END IF;
        PERFORM public.time_restore_trash_item(p_workspace_id,'project',v_project.id,v_project.revision,'bundle');
      END IF;
      FOR v_binding_id IN
        WITH RECURSIVE ancestors AS (
          SELECT id,parent_id,0 AS depth FROM public.time_directions WHERE id=v_direction.id
          UNION ALL
          SELECT d.id,d.parent_id,a.depth+1 FROM ancestors a JOIN public.time_directions d ON d.id=a.parent_id
        ) SELECT id FROM ancestors ORDER BY depth DESC
      LOOP
        SELECT revision INTO v_binding_revision FROM public.time_directions WHERE id=v_binding_id AND deleted_at IS NOT NULL;
        IF FOUND THEN
          PERFORM public.time_restore_trash_item(p_workspace_id,'direction',v_binding_id,v_binding_revision,'bundle');
        END IF;
      END LOOP;
      FOR v_binding_id IN
        WITH RECURSIVE ancestors AS (
          SELECT id,parent_task_id,0 AS depth FROM public.time_tasks WHERE id=v_parent.id
          UNION ALL
          SELECT t.id,t.parent_task_id,a.depth+1 FROM ancestors a JOIN public.time_tasks t ON t.id=a.parent_task_id
        ) SELECT id FROM ancestors ORDER BY depth DESC
      LOOP
        SELECT revision INTO v_binding_revision FROM public.time_tasks
        WHERE id=v_binding_id AND deleted_at IS NOT NULL AND team_id=v_row.team_id;
        IF FOUND THEN
          PERFORM public.time_restore_trash_item(p_workspace_id,'task',v_binding_id,v_binding_revision,'bundle');
        END IF;
      END LOOP;
    END IF;
    IF v_project.id IS NOT NULL AND NOT EXISTS (
      SELECT FROM public.time_projects p JOIN public.time_project_teams t ON t.project_id = p.id
      WHERE p.id = v_project.id AND p.deleted_at IS NULL AND t.team_id = v_row.team_id
    ) THEN
      v_row.project_id := NULL;
      v_row.direction_id := NULL;
      v_row.milestone_id := NULL;
    ELSIF v_direction.id IS NOT NULL AND NOT EXISTS (
      SELECT FROM public.time_directions WHERE id = v_direction.id AND deleted_at IS NULL
    ) THEN
      v_row.direction_id := NULL;
    END IF;
    IF v_parent.id IS NOT NULL AND NOT EXISTS (
      SELECT FROM public.time_tasks
      WHERE id = v_parent.id AND deleted_at IS NULL AND team_id = v_row.team_id AND project_id IS NOT DISTINCT FROM v_row.project_id
        AND direction_id IS NOT DISTINCT FROM v_row.direction_id
    ) THEN
      v_row.parent_task_id := NULL;
    END IF;
    UPDATE public.time_tasks SET project_id = v_row.project_id, direction_id = v_row.direction_id,
      milestone_id = v_row.milestone_id, parent_task_id = v_row.parent_task_id, deleted_at = NULL, updated_by = v_actor
    WHERE id = p_id AND deleted_at IS NOT NULL;
  END IF;

  IF p_mode IN ('undo','kept_children') AND v_item.group_id IS NOT NULL THEN
    FOR v_kept IN
      SELECT e.team_id,t.team_id AS current_team_id,e.revision_after,t.revision
      FROM public.time_kept_trash_moves(p_workspace_id,p_kind,p_id,v_item.group_id) e
      LEFT JOIN public.time_tasks t ON t.id = e.entity_id
    LOOP
      PERFORM public.time_require_task_team(p_workspace_id,v_kept.team_id);
      IF v_kept.revision IS DISTINCT FROM v_kept.revision_after OR v_kept.current_team_id IS DISTINCT FROM v_kept.team_id THEN
        RAISE SQLSTATE 'PT409' USING MESSAGE = 'stale_revision';
      END IF;
    END LOOP;

    -- Apply all former placements together so tree constraints see the
    -- restored parent and children in the same statement.
    WITH moves AS (
      SELECT e.entity_id,e.changes,
        (SELECT (c->>'from')::uuid FROM jsonb_array_elements(e.changes) c WHERE c->>'field'='project_id') AS project_id,
        (SELECT (c->>'from')::uuid FROM jsonb_array_elements(e.changes) c WHERE c->>'field'='direction_id') AS direction_id,
        (SELECT (c->>'from')::uuid FROM jsonb_array_elements(e.changes) c WHERE c->>'field'='milestone_id') AS milestone_id,
        (SELECT (c->>'from')::uuid FROM jsonb_array_elements(e.changes) c WHERE c->>'field'='parent_task_id') AS parent_id
      FROM public.time_kept_trash_moves(p_workspace_id,p_kind,p_id,v_item.group_id) e
    )
    UPDATE public.time_tasks t SET
      project_id = CASE WHEN m.changes @> '[{"field":"project_id"}]' THEN m.project_id ELSE t.project_id END,
      direction_id = CASE WHEN m.changes @> '[{"field":"direction_id"}]' THEN m.direction_id ELSE t.direction_id END,
      milestone_id = CASE WHEN m.changes @> '[{"field":"milestone_id"}]' THEN m.milestone_id ELSE t.milestone_id END,
      parent_task_id = CASE WHEN m.changes @> '[{"field":"parent_task_id"}]' THEN m.parent_id ELSE t.parent_task_id END,
      updated_by = v_actor
    FROM moves m WHERE t.id=m.entity_id;
  END IF;
END;
$$;

CREATE OR REPLACE FUNCTION public.time_purge_trash_item(
  p_workspace_id uuid, p_kind text, p_id uuid, p_expected_revision integer, p_confirm_count integer
) RETURNS void LANGUAGE plpgsql SECURITY DEFINER SET search_path = '' AS $$
DECLARE
  v_item record;
BEGIN
  PERFORM public.time_lock_actor(p_workspace_id,'admin');
  SELECT * INTO v_item FROM public.time_list_trash(p_workspace_id) WHERE kind=p_kind AND id=p_id;
  IF NOT FOUND OR NOT v_item.can_purge THEN RAISE insufficient_privilege USING MESSAGE = 'Forbidden'; END IF;
  IF v_item.revision IS DISTINCT FROM p_expected_revision THEN RAISE SQLSTATE 'PT409' USING MESSAGE = 'stale_revision'; END IF;
  IF v_item.purge_count IS DISTINCT FROM p_confirm_count OR NOT EXISTS (
    SELECT FROM public.time_trash_scope(p_workspace_id,p_kind,p_id,NULL,true)
    HAVING count(*) = p_confirm_count
  ) THEN
    RAISE check_violation USING MESSAGE = 'Trash scope changed or contains items outside this bundle';
  END IF;
  IF p_kind = 'task' THEN
    PERFORM public.time_purge_task(p_workspace_id,p_id,p_expected_revision);
  ELSE
    PERFORM public.time_purge_catalog_item(p_workspace_id,p_kind,p_id,p_expected_revision);
  END IF;
END;
$$;

REVOKE ALL ON FUNCTION public.time_trash_scope(uuid,text,uuid,timestamptz,boolean),
  public.time_kept_trash_moves(uuid,text,uuid,uuid),public.time_can_read_deleted_catalog(text,uuid),
  public.time_apply_catalog_trash(uuid,text,uuid,integer,boolean,boolean,boolean),
  public.time_list_trash(uuid),public.time_preview_catalog_trash(uuid,text,uuid,integer),
  public.time_trash_catalog_with_options(uuid,text,uuid,integer,boolean),
  public.time_restore_trash_item(uuid,text,uuid,integer,text),
  public.time_purge_trash_item(uuid,text,uuid,integer,integer) FROM PUBLIC,anon,authenticated,service_role;
GRANT EXECUTE ON FUNCTION public.time_can_read_deleted_catalog(text,uuid),public.time_list_trash(uuid),public.time_preview_catalog_trash(uuid,text,uuid,integer),
  public.time_trash_catalog_with_options(uuid,text,uuid,integer,boolean),
  public.time_restore_trash_item(uuid,text,uuid,integer,text),
  public.time_purge_trash_item(uuid,text,uuid,integer,integer) TO authenticated;
