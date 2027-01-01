CREATE OR REPLACE FUNCTION public.time_check_direction_ancestry()
RETURNS trigger LANGUAGE plpgsql SET search_path = '' AS $$
DECLARE
  v_ancestor_id uuid;
BEGIN
  IF NEW.parent_id IS NULL THEN
    RETURN NEW;
  END IF;
  IF NEW.parent_id = NEW.id THEN
    RAISE check_violation USING MESSAGE = 'A direction cannot contain itself';
  END IF;

  -- Serialize tree edits in one project. Lock the ancestors read by the
  -- walk as well, so a transaction using an older snapshot cannot create
  -- a cycle through a direction that a concurrent transaction moved.
  PERFORM FROM public.time_projects p
    WHERE p.workspace_id = NEW.workspace_id AND p.id = NEW.project_id
    FOR NO KEY UPDATE;
  FOR v_ancestor_id IN
    WITH RECURSIVE ancestry(id) AS (
      SELECT NEW.parent_id
      UNION
      SELECT d.parent_id FROM ancestry a
      JOIN public.time_directions d ON d.id = a.id
      WHERE d.workspace_id = NEW.workspace_id AND d.project_id = NEW.project_id
        AND d.parent_id IS NOT NULL
    )
    SELECT d.id FROM ancestry a JOIN public.time_directions d ON d.id = a.id
    WHERE d.workspace_id = NEW.workspace_id AND d.project_id = NEW.project_id
    ORDER BY d.id FOR NO KEY UPDATE OF d
  LOOP
    IF v_ancestor_id = NEW.id THEN
      RAISE check_violation USING MESSAGE = 'A direction cannot contain itself';
    END IF;
  END LOOP;
  RETURN NEW;
END;
$$;

REVOKE ALL ON FUNCTION public.time_check_direction_ancestry()
  FROM PUBLIC, anon, authenticated, service_role;

CREATE OR REPLACE TRIGGER time_direction_check_ancestry
  BEFORE INSERT OR UPDATE OF workspace_id, project_id, parent_id ON public.time_directions
  FOR EACH ROW EXECUTE FUNCTION public.time_check_direction_ancestry();
