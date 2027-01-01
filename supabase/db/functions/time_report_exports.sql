CREATE OR REPLACE FUNCTION public.time_audit_report_export(p_workspace_id uuid,p_from timestamptz,p_to timestamptz,
  p_filter jsonb,p_format text,p_row_count integer)
RETURNS uuid LANGUAGE plpgsql SECURITY DEFINER SET search_path = '' AS $$
DECLARE
  v_actor uuid := public.time_lock_actor(p_workspace_id,'member');
BEGIN
  IF p_format IS NULL OR p_format NOT IN ('csv','pdf') OR p_row_count IS NULL OR p_row_count NOT BETWEEN 0 AND 50000
    OR p_from IS NULL OR p_to IS NULL OR NOT isfinite(p_from) OR NOT isfinite(p_to) OR p_from >= p_to
    OR p_to - p_from > interval '3661 days' OR jsonb_typeof(p_filter) IS DISTINCT FROM 'object'
    OR octet_length(p_filter::text) > 16000 OR EXISTS (SELECT FROM jsonb_each(p_filter) f(key,value) WHERE CASE
      WHEN key IN ('team_ids','project_ids','exclude_project_ids','direction_ids','task_ids','plan_ids','label_ids','member_ids') THEN
        jsonb_typeof(value) <> 'array' OR EXISTS (SELECT FROM jsonb_array_elements_text(
          CASE WHEN jsonb_typeof(value) = 'array' THEN value ELSE '[]' END) AS identifiers(id)
          WHERE id IS NULL OR id !~* '^[0-9a-f]{8}(-[0-9a-f]{4}){3}-[0-9a-f]{12}$')
      WHEN key = 'sources' THEN jsonb_typeof(value) <> 'array' OR value - ARRAY['timer','manual','from_plan'] <> '[]'
      WHEN key IN ('unplanned_only','needs_review_only','include_no_project') THEN jsonb_typeof(value) <> 'boolean'
      WHEN key = 'workspace_id' THEN value #>> '{}' <> p_workspace_id::text OR jsonb_typeof(value) <> 'string'
      WHEN key = 'time_zone' THEN NOT EXISTS (SELECT FROM pg_timezone_names WHERE name = value #>> '{}')
      ELSE true END) THEN
    RAISE invalid_parameter_value USING MESSAGE = 'Invalid report export details';
  END IF;
  RETURN public.time_append_activity(p_workspace_id,NULL,'report.exported',v_actor,'[]',jsonb_build_object(
    'format',p_format,'from',p_from,'to',p_to,'filter',p_filter,'row_count',p_row_count));
END;
$$;

REVOKE ALL ON FUNCTION public.time_audit_report_export(uuid,timestamptz,timestamptz,jsonb,text,integer)
  FROM PUBLIC,anon,authenticated,service_role;
GRANT EXECUTE ON FUNCTION public.time_audit_report_export(uuid,timestamptz,timestamptz,jsonb,text,integer) TO authenticated;
