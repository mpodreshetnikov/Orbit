CREATE OR REPLACE FUNCTION public.time_touch_live_update(p_workspace_id uuid,p_scope_id uuid,p_feature text)
RETURNS void LANGUAGE sql SET search_path = '' AS $$
  INSERT INTO public.time_live_updates AS updates(workspace_id,scope_id,feature,changed_at)
  SELECT w.id,p_scope_id,p_feature,statement_timestamp()
  FROM public.time_workspaces w WHERE w.id = p_workspace_id
  ON CONFLICT (workspace_id,scope_id,feature) DO UPDATE SET changed_at = EXCLUDED.changed_at
  WHERE updates.changed_at IS DISTINCT FROM EXCLUDED.changed_at;
$$;

CREATE OR REPLACE FUNCTION public.time_publish_live_update()
RETURNS trigger LANGUAGE plpgsql SECURITY DEFINER SET search_path = '' AS $$
DECLARE
  v_old_scope uuid;
  v_new_scope uuid;
BEGIN
  IF TG_OP <> 'DELETE' THEN
    v_new_scope := (to_jsonb(NEW)->>TG_ARGV[1])::uuid;
    PERFORM public.time_touch_live_update(NEW.workspace_id,v_new_scope,TG_ARGV[0]);
  END IF;
  IF TG_OP = 'DELETE' OR (TG_OP = 'UPDATE' AND (OLD.workspace_id IS DISTINCT FROM NEW.workspace_id
      OR (to_jsonb(OLD)->>TG_ARGV[1])::uuid IS DISTINCT FROM v_new_scope)) THEN
    v_old_scope := (to_jsonb(OLD)->>TG_ARGV[1])::uuid;
    PERFORM public.time_touch_live_update(OLD.workspace_id,v_old_scope,TG_ARGV[0]);
  END IF;
  RETURN NULL;
END;
$$;

REVOKE ALL ON FUNCTION public.time_touch_live_update(uuid,uuid,text), public.time_publish_live_update()
  FROM PUBLIC,anon,authenticated,service_role;
