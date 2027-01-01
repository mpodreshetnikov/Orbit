CREATE OR REPLACE FUNCTION public.time_work_ranges(p_member_ids uuid[],p_from timestamptz,p_to timestamptz,p_filter jsonb)
RETURNS TABLE (
  interval_id uuid,session_id uuid,member_id uuid,workspace_id uuid,start_at timestamptz,end_at timestamptz,source text,tz text,
  title text,note text,is_parallel boolean,is_edited boolean,needs_review boolean,is_unplanned boolean,is_time_approximate boolean,
  is_running boolean,revision integer,session_revision integer,plan_id uuid,task_id uuid,team_id_snapshot uuid,team_name_snapshot text,
  project_id_snapshot uuid,project_name_snapshot text,direction_id_snapshot uuid,direction_name_snapshot text,
  task_id_snapshot uuid,task_title_snapshot text,task_identifier_snapshot text
) LANGUAGE sql STABLE SET search_path = '' AS $$
  SELECT i.id,i.session_id,i.member_id,i.workspace_id,greatest(i.start_at,p_from),least(coalesce(i.end_at,statement_timestamp()),p_to),
    s.source,i.tz,coalesce(i.task_title_snapshot,s.title),s.note,i.parallel_group_id IS NOT NULL,i.is_edited,i.needs_review,
    s.is_unplanned,i.is_time_approximate,i.end_at IS NULL,i.revision,s.revision,s.plan_id,s.task_id,
    i.team_id_snapshot,i.team_name_snapshot,i.project_id_snapshot,i.project_name_snapshot,i.direction_id_snapshot,
    i.direction_name_snapshot,i.task_id_snapshot,i.task_title_snapshot,i.task_identifier_snapshot
  FROM public.time_work_intervals i JOIN public.time_work_sessions s ON s.id = i.session_id
  WHERE p_from < p_to AND i.start_at < p_to AND coalesce(i.end_at,statement_timestamp()) > greatest(i.start_at,p_from)
    AND i.deleted_at IS NULL AND s.deleted_at IS NULL AND public.time_can_read_work(i.workspace_id,i.member_id,i.team_id_snapshot)
    AND (coalesce(cardinality(p_member_ids),0) = 0 OR i.member_id = ANY(p_member_ids))
    AND (NOT p_filter ? 'workspace_id' OR i.workspace_id = (p_filter->>'workspace_id')::uuid)
    AND (NOT p_filter ? 'team_ids' OR (p_filter->'team_ids') ? i.team_id_snapshot::text)
    AND (NOT p_filter ? 'direction_ids' OR (p_filter->'direction_ids') ? i.direction_id_snapshot::text)
    AND (NOT p_filter ? 'task_ids' OR (p_filter->'task_ids') ? i.task_id_snapshot::text)
    AND (NOT p_filter ? 'plan_ids' OR (p_filter->'plan_ids') ? coalesce(s.plan_id::text,s.plan_snapshot->>'id'))
    AND (NOT p_filter ? 'sources' OR (p_filter->'sources') ? s.source)
    AND (NOT p_filter ? 'label_ids' OR EXISTS (SELECT FROM public.time_task_labels l
      WHERE l.task_id = i.task_id_snapshot AND (p_filter->'label_ids') ? l.label_id::text))
    AND (NOT coalesce((p_filter->>'unplanned_only')::boolean,false) OR s.is_unplanned)
    AND (NOT coalesce((p_filter->>'needs_review_only')::boolean,false) OR i.needs_review)
    AND CASE WHEN i.project_id_snapshot IS NULL THEN coalesce((p_filter->>'include_no_project')::boolean,true)
      ELSE (NOT p_filter ? 'project_ids' OR (p_filter->'project_ids') ? i.project_id_snapshot::text)
        AND NOT coalesce((p_filter->'exclude_project_ids') ? i.project_id_snapshot::text,false) END;
$$;

CREATE OR REPLACE FUNCTION public.time_work_seconds(p_work tstzmultirange)
RETURNS bigint LANGUAGE sql IMMUTABLE SET search_path = '' AS $$
  SELECT coalesce(floor(sum(extract(epoch FROM upper(t.period) - lower(t.period)))),0)::bigint FROM unnest(p_work) t(period);
$$;

CREATE OR REPLACE FUNCTION public.time_union_seconds(p_member_ids uuid[],p_from timestamptz,p_to timestamptz,p_filter jsonb DEFAULT '{}')
RETURNS bigint LANGUAGE sql STABLE SET search_path = '' AS $$
  SELECT coalesce(sum(public.time_work_seconds(a.work)),0)::bigint FROM (
    SELECT range_agg(tstzrange(r.start_at,r.end_at,'[)')) AS work
    FROM public.time_work_ranges(p_member_ids,p_from,p_to,p_filter) r GROUP BY r.member_id
  ) a;
$$;

CREATE OR REPLACE FUNCTION public.time_overlap_seconds(p_member_ids uuid[],p_from timestamptz,p_to timestamptz,p_filter jsonb DEFAULT '{}')
RETURNS bigint LANGUAGE sql STABLE SET search_path = '' AS $$
  WITH work AS MATERIALIZED (SELECT * FROM public.time_work_ranges(p_member_ids,p_from,p_to,p_filter)), points AS (
    SELECT member_id,start_at AS at,1 AS delta FROM work UNION ALL SELECT member_id,end_at,-1 FROM work
  ), counted AS (
    SELECT member_id,at,sum(sum(delta)) OVER (PARTITION BY member_id ORDER BY at) AS active,
      lead(at) OVER (PARTITION BY member_id ORDER BY at) AS next_at FROM points GROUP BY member_id,at
  )
  SELECT coalesce(floor(sum(extract(epoch FROM next_at - at)) FILTER (WHERE active > 1)),0)::bigint FROM counted;
$$;

CREATE OR REPLACE FUNCTION public.time_interval_slices(p_member_ids uuid[],p_from timestamptz,p_to timestamptz,p_filter jsonb DEFAULT '{}')
RETURNS TABLE (
  interval_id uuid,session_id uuid,member_id uuid,day date,start_at timestamptz,end_at timestamptz,duration_seconds bigint,
  source text,tz text,title text,note text,is_parallel boolean,is_edited boolean,needs_review boolean,is_unplanned boolean,
  is_time_approximate boolean,is_running boolean,revision integer,session_revision integer,plan_id uuid,task_id uuid,
  team_id_snapshot uuid,team_name_snapshot text,project_id_snapshot uuid,project_name_snapshot text,
  direction_id_snapshot uuid,direction_name_snapshot text,task_id_snapshot uuid,task_title_snapshot text,task_identifier_snapshot text
) LANGUAGE sql STABLE SET search_path = '' AS $$
  SELECT r.interval_id,r.session_id,r.member_id,d.day,seg.lo,seg.hi,floor(extract(epoch FROM seg.hi - seg.lo))::bigint,
    r.source,r.tz,r.title,r.note,r.is_parallel,r.is_edited,r.needs_review,r.is_unplanned,r.is_time_approximate,r.is_running,
    r.revision,r.session_revision,r.plan_id,r.task_id,r.team_id_snapshot,r.team_name_snapshot,r.project_id_snapshot,
    r.project_name_snapshot,r.direction_id_snapshot,r.direction_name_snapshot,r.task_id_snapshot,r.task_title_snapshot,r.task_identifier_snapshot
  FROM public.time_work_ranges(p_member_ids,p_from,p_to,p_filter) r
  -- The reporting day can differ from the recording zone used to display the timestamps.
  CROSS JOIN LATERAL (SELECT coalesce(p_filter->>'time_zone',r.tz) AS name) slice_zone
  CROSS JOIN LATERAL (SELECT (r.start_at AT TIME ZONE slice_zone.name)::date AS first_day,
    (r.end_at AT TIME ZONE slice_zone.name)::date AS last_day) bounds
  CROSS JOIN LATERAL generate_series(0,bounds.last_day - bounds.first_day) offset_day(n)
  CROSS JOIN LATERAL (SELECT bounds.first_day + offset_day.n AS day) d
  CROSS JOIN LATERAL (SELECT greatest(r.start_at,d.day::timestamp AT TIME ZONE slice_zone.name) AS lo,
    least(r.end_at,(d.day + 1)::timestamp AT TIME ZONE slice_zone.name) AS hi) seg
  WHERE seg.lo < seg.hi ORDER BY d.day DESC,seg.lo DESC,r.interval_id;
$$;

CREATE OR REPLACE FUNCTION public.time_task_fact(p_task_ids uuid[],p_include_subtasks boolean DEFAULT false)
RETURNS TABLE(task_id uuid,own_seconds bigint,work_seconds bigint) LANGUAGE sql STABLE SET search_path = '' AS $$
  WITH RECURSIVE tree(root_id,id) AS (
    SELECT t.id,t.id FROM public.time_tasks t WHERE t.id = ANY(p_task_ids)
    UNION
    SELECT tree.root_id,t.id FROM tree JOIN public.time_tasks t ON t.parent_task_id = tree.id
    WHERE p_include_subtasks AND t.deleted_at IS NULL
  ), merged AS (
    SELECT tree.root_id,i.member_id,
      range_agg(tstzrange(i.start_at,coalesce(i.end_at,statement_timestamp()),'[)')) AS work,
      range_agg(tstzrange(i.start_at,coalesce(i.end_at,statement_timestamp()),'[)')) FILTER (WHERE tree.root_id = tree.id) AS own
    FROM tree JOIN public.time_work_intervals i ON i.task_id_snapshot = tree.id AND i.deleted_at IS NULL
    WHERE coalesce(i.end_at,statement_timestamp()) > i.start_at GROUP BY tree.root_id,i.member_id
  )
  SELECT t.id,coalesce(sum(public.time_work_seconds(m.own)),0)::bigint,coalesce(sum(public.time_work_seconds(m.work)),0)::bigint
  FROM public.time_tasks t LEFT JOIN merged m ON m.root_id = t.id WHERE t.id = ANY(p_task_ids) GROUP BY t.id ORDER BY t.id;
$$;

CREATE OR REPLACE FUNCTION public.time_report(p_member_ids uuid[],p_from timestamptz,p_to timestamptz,
  p_filter jsonb DEFAULT '{}',p_group_by text DEFAULT 'project')
RETURNS jsonb LANGUAGE plpgsql STABLE SET search_path = '' AS $$
DECLARE
  v_zone text := coalesce(p_filter->>'time_zone','UTC');
  v_first date := (p_from AT TIME ZONE v_zone)::date;
  v_last date := ((p_to - interval '1 microsecond') AT TIME ZONE v_zone)::date;
  v_report jsonb;
BEGIN
  IF p_from IS NULL OR p_to IS NULL OR NOT isfinite(p_from) OR NOT isfinite(p_to) OR p_from >= p_to OR v_last - v_first > 3660
    OR p_group_by NOT IN ('project','direction','team','task','member') THEN
    RAISE invalid_parameter_value USING MESSAGE = 'Expected a supported report grouping and finite period';
  END IF;
  WITH slices AS MATERIALIZED (
    SELECT d.*,CASE p_group_by WHEN 'task' THEN task_id_snapshot WHEN 'direction' THEN direction_id_snapshot
      WHEN 'project' THEN project_id_snapshot WHEN 'member' THEN member_id ELSE team_id_snapshot END AS group_id,
      CASE p_group_by WHEN 'task' THEN task_title_snapshot WHEN 'direction' THEN direction_name_snapshot
        WHEN 'project' THEN project_name_snapshot WHEN 'team' THEN team_name_snapshot END AS group_name
    FROM public.time_interval_slices(p_member_ids,p_from,p_to,p_filter || jsonb_build_object('time_zone',v_zone)) d
  ), member_workspaces AS MATERIALIZED (
    SELECT DISTINCT i.workspace_id FROM public.time_work_intervals i JOIN slices s ON s.interval_id = i.id
    WHERE p_group_by = 'member'
  ), visible_members AS MATERIALIZED (
    -- Use the same redacted directory as the UI, never raw identity-table access.
    -- Only workspaces already represented by readable intervals are considered.
    SELECT m.id,m.display_name FROM member_workspaces w
    CROSS JOIN LATERAL public.time_list_members(w.workspace_id) m
  ), named AS (
    SELECT group_id,CASE WHEN p_group_by = 'member' THEN
      (SELECT m.display_name FROM visible_members m WHERE m.id = s.group_id)
      ELSE (array_agg(group_name ORDER BY end_at DESC,interval_id))[1] END AS title
    FROM slices s GROUP BY group_id
  ), grouped AS (
    SELECT group_id,day,source,member_id,grouping(group_id,day,source,member_id) AS level,
      public.time_work_seconds(range_agg(tstzrange(start_at,end_at,'[)'))) AS seconds FROM slices
    GROUP BY GROUPING SETS ((group_id,member_id),(group_id,source,member_id),(source,member_id),(day,member_id),(member_id))
  ), group_totals AS (
    SELECT group_id,sum(seconds)::bigint AS seconds FROM grouped WHERE level = 6 GROUP BY group_id
  ), group_sources AS (
    SELECT group_id,source,sum(seconds)::bigint AS seconds FROM grouped WHERE level = 4 GROUP BY group_id,source
  ), source_totals AS (
    SELECT source,sum(seconds)::bigint AS seconds FROM grouped WHERE level = 12 GROUP BY source
  ), task_totals AS (
    SELECT public.time_work_seconds(range_agg(tstzrange(start_at,end_at,'[)'))) AS seconds
    FROM slices GROUP BY task_id_snapshot,member_id
  ), day_totals AS (
    SELECT day,sum(seconds)::bigint AS seconds FROM grouped WHERE level = 10 GROUP BY day
  ), days AS (
    SELECT v_first + d.n AS day FROM generate_series(0,v_last - v_first) d(n) UNION SELECT day FROM day_totals
  ), rows AS (
    SELECT g.group_id,n.title,g.seconds,jsonb_build_object('timer',0,'manual',0,'from_plan',0) || coalesce((
      SELECT jsonb_object_agg(s.source,s.seconds) FROM group_sources s WHERE s.group_id IS NOT DISTINCT FROM g.group_id
    ),'{}') AS source_seconds FROM group_totals g JOIN named n ON n.group_id IS NOT DISTINCT FROM g.group_id
  )
  SELECT jsonb_build_object('total_seconds',coalesce((SELECT sum(seconds) FROM grouped WHERE level = 14),0),
    'overlap_seconds',public.time_overlap_seconds(p_member_ids,p_from,p_to,p_filter),
    'sum_by_task_seconds',coalesce((SELECT sum(seconds) FROM task_totals),0),
    'active_days',(SELECT count(*) FROM day_totals),
    'task_count',(SELECT count(DISTINCT task_id_snapshot) FROM slices),
    'has_running',coalesce((SELECT bool_or(is_running) FROM slices),false),
    'source_seconds',jsonb_build_object('timer',0,'manual',0,'from_plan',0) || coalesce((SELECT jsonb_object_agg(source,seconds) FROM source_totals),'{}'),
    'rows',coalesce((SELECT jsonb_agg(to_jsonb(r) ORDER BY r.seconds DESC,r.title,r.group_id) FROM rows r),'[]'),
    'days',coalesce((SELECT jsonb_agg(jsonb_build_object('day',d.day,'seconds',coalesce(t.seconds,0)) ORDER BY d.day)
      FROM days d LEFT JOIN day_totals t USING (day)),'[]')) INTO v_report;
  RETURN v_report;
END;
$$;

CREATE OR REPLACE FUNCTION public.time_capture_goal_work()
RETURNS trigger LANGUAGE plpgsql SET search_path = '' AS $$
DECLARE
  v_zone text := (SELECT time_zone FROM public.time_workspaces WHERE id = NEW.workspace_id);
  v_from timestamptz := NEW.week_start::timestamp AT TIME ZONE v_zone;
  v_to timestamptz := least((NEW.week_start + 7)::timestamp AT TIME ZONE v_zone,NEW.period_closed_at);
BEGIN
  INSERT INTO public.time_goal_work_snapshots (goal_id,member_id,team_id,task_id,work)
  SELECT NEW.id,i.member_id,i.team_id_snapshot,i.task_id_snapshot,
    range_agg(tstzrange(greatest(i.start_at,v_from),least(coalesce(i.end_at,NEW.period_closed_at),v_to),'[)'))
  FROM public.time_work_intervals i WHERE i.workspace_id = NEW.workspace_id AND i.deleted_at IS NULL
    AND NEW.period_review->'task_ids' ? i.task_id_snapshot::text AND i.start_at < v_to
    AND coalesce(i.end_at,NEW.period_closed_at) > greatest(v_from,i.start_at) AND v_from < v_to
  GROUP BY i.member_id,i.team_id_snapshot,i.task_id_snapshot;
  RETURN NULL;
END;
$$;

CREATE OR REPLACE FUNCTION public.time_goal_work_seconds(p_workspace_id uuid,p_goal_id uuid,p_task_ids uuid[],
  p_from timestamptz,p_to timestamptz,p_closed boolean)
RETURNS bigint LANGUAGE sql STABLE SET search_path = '' AS $$
  SELECT CASE WHEN p_closed THEN coalesce((
    SELECT sum(public.time_work_seconds(a.work)) FROM (
      SELECT range_agg(x.work) AS work FROM public.time_goal_work_snapshots x WHERE x.goal_id = p_goal_id
        AND x.task_id = ANY(p_task_ids) AND public.time_can_read_work(p_workspace_id,x.member_id,x.team_id)
      GROUP BY x.member_id
    ) a
  ),0)::bigint ELSE public.time_union_seconds(NULL,p_from,p_to,
    jsonb_build_object('workspace_id',p_workspace_id,'task_ids',p_task_ids)) END;
$$;

REVOKE ALL ON FUNCTION public.time_work_ranges(uuid[],timestamptz,timestamptz,jsonb),public.time_work_seconds(tstzmultirange),
  public.time_union_seconds(uuid[],timestamptz,timestamptz,jsonb),public.time_overlap_seconds(uuid[],timestamptz,timestamptz,jsonb),
  public.time_interval_slices(uuid[],timestamptz,timestamptz,jsonb),public.time_task_fact(uuid[],boolean),
  public.time_report(uuid[],timestamptz,timestamptz,jsonb,text),public.time_capture_goal_work(),
  public.time_goal_work_seconds(uuid,uuid,uuid[],timestamptz,timestamptz,boolean) FROM PUBLIC,anon,authenticated,service_role;
GRANT EXECUTE ON FUNCTION public.time_work_ranges(uuid[],timestamptz,timestamptz,jsonb),public.time_work_seconds(tstzmultirange),
  public.time_union_seconds(uuid[],timestamptz,timestamptz,jsonb),public.time_overlap_seconds(uuid[],timestamptz,timestamptz,jsonb),
  public.time_interval_slices(uuid[],timestamptz,timestamptz,jsonb),public.time_task_fact(uuid[],boolean),
  public.time_report(uuid[],timestamptz,timestamptz,jsonb,text) TO authenticated;
