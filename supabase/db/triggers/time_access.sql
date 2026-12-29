-- Owner checks serialize on the workspace to avoid concurrent removals both
-- seeing the other owner. Removing Orbit access must still revoke Time access.
CREATE OR REPLACE FUNCTION public.time_check_member()
RETURNS trigger LANGUAGE plpgsql SECURITY DEFINER SET search_path = ''
AS $$
BEGIN
  IF TG_OP = 'UPDATE' AND (OLD.kind <> NEW.kind OR OLD.workspace_id <> NEW.workspace_id) THEN
    RAISE EXCEPTION 'Member kind and workspace are immutable' USING ERRCODE = '23514';
  END IF;
  IF TG_OP <> 'INSERT' AND OLD.role = 'owner' AND OLD.status = 'active'
     AND (TG_OP = 'DELETE' OR NEW.role <> 'owner' OR NEW.status <> 'active') THEN
    PERFORM 1 FROM public.time_workspaces WHERE id = OLD.workspace_id FOR UPDATE;
    IF NOT EXISTS (
      SELECT 1 FROM public.time_members m
       WHERE m.workspace_id = OLD.workspace_id AND m.id <> OLD.id
         AND m.role = 'owner' AND m.status = 'active'
         -- A pending email has no session capable of administering the workspace.
         AND m.auth_user_id IS NOT NULL
    ) AND NOT (
      TG_OP = 'UPDATE' AND NEW.role = 'owner' AND NEW.status = 'deactivated'
      AND NEW.deactivation_reason IS NOT DISTINCT FROM 'allowlist_removed'
      -- Only the nested allowlist trigger can revoke the last owner.
      -- Updating the reason in a direct statement is insufficient.
      AND pg_trigger_depth() > 1
    ) THEN
      RAISE EXCEPTION 'Cannot remove the last active owner' USING ERRCODE = '23514';
    END IF;
  END IF;
  IF TG_OP = 'DELETE' THEN
    RETURN OLD;
  END IF;
  IF NEW.role = 'guest' AND NEW.status = 'active' AND NOT EXISTS (
    SELECT 1 FROM public.time_workspaces WHERE id = NEW.workspace_id AND guest_access_enabled FOR SHARE
  ) THEN
    RAISE EXCEPTION 'Guest access is disabled' USING ERRCODE = '23514';
  END IF;
  IF NEW.person_id IS NOT NULL
     AND (TG_OP = 'INSERT' OR OLD.person_id IS DISTINCT FROM NEW.person_id OR NEW.status = 'active')
     AND NOT EXISTS (
    SELECT 1 FROM public.persons WHERE id = NEW.person_id AND kind = 'human'
  ) THEN
    RAISE EXCEPTION 'Only a person can be linked to a human member' USING ERRCODE = '23514';
  END IF;
  IF NEW.sponsor_member_id IS NOT NULL AND NOT EXISTS (
    SELECT 1 FROM public.time_members m
    WHERE m.id = NEW.sponsor_member_id AND m.workspace_id = NEW.workspace_id AND m.kind = 'human'
  ) THEN
    RAISE EXCEPTION 'A sponsor must be a human in the workspace' USING ERRCODE = '23514';
  END IF;
  RETURN NEW;
END;
$$;

CREATE OR REPLACE FUNCTION public.time_check_team()
RETURNS trigger LANGUAGE plpgsql SECURITY DEFINER SET search_path = ''
AS $$
BEGIN
  IF TG_OP = 'UPDATE' AND NEW.workspace_id <> OLD.workspace_id THEN
    RAISE EXCEPTION 'Team workspace is immutable' USING ERRCODE = '23514';
  END IF;
  IF NEW.is_private AND NOT EXISTS (
    SELECT 1 FROM public.time_workspaces WHERE id = NEW.workspace_id AND mode = 'organization' FOR SHARE
  ) THEN
    RAISE EXCEPTION 'Family teams must be open' USING ERRCODE = '23514';
  END IF;
  IF NEW.parent_team_id IS NOT NULL THEN
    PERFORM 1 FROM public.time_workspaces WHERE id = NEW.workspace_id FOR UPDATE;
    IF NEW.parent_team_id = NEW.id OR EXISTS (
      WITH RECURSIVE ancestors AS (
        SELECT t.id, t.parent_team_id FROM public.time_teams t WHERE t.id = NEW.parent_team_id
        UNION
        SELECT t.id, t.parent_team_id FROM public.time_teams t JOIN ancestors a ON t.id = a.parent_team_id
      )
      SELECT 1 FROM ancestors WHERE id = NEW.id
    ) THEN
      RAISE EXCEPTION 'Team hierarchy cannot contain a cycle' USING ERRCODE = '23514';
    END IF;
  END IF;
  RETURN NEW;
END;
$$;

CREATE OR REPLACE FUNCTION public.time_check_workspace_mode()
RETURNS trigger LANGUAGE plpgsql SECURITY DEFINER SET search_path = ''
AS $$
BEGIN
  IF NEW.mode = 'family' AND EXISTS (
    SELECT 1 FROM public.time_teams WHERE workspace_id = NEW.id AND is_private
  ) THEN
    RAISE EXCEPTION 'Family teams must be open' USING ERRCODE = '23514';
  END IF;
  IF NOT NEW.guest_access_enabled AND EXISTS (
    SELECT 1 FROM public.time_members WHERE workspace_id = NEW.id AND role = 'guest' AND status = 'active'
  ) THEN
    RAISE EXCEPTION 'Deactivate guests before disabling guest access' USING ERRCODE = '23514';
  END IF;
  RETURN NEW;
END;
$$;

CREATE OR REPLACE FUNCTION public.time_check_zone()
RETURNS trigger LANGUAGE plpgsql SET search_path = ''
AS $$
BEGIN
  IF NEW.time_zone IS NOT NULL AND NOT EXISTS (
    SELECT 1 FROM pg_catalog.pg_timezone_names WHERE name = NEW.time_zone
  ) THEN
    RAISE EXCEPTION 'Invalid time zone' USING ERRCODE = '22023';
  END IF;
  RETURN NEW;
END;
$$;

CREATE OR REPLACE FUNCTION public.time_revision()
RETURNS trigger LANGUAGE plpgsql SET search_path = ''
AS $$
BEGIN
  NEW.revision := OLD.revision + 1;
  NEW.updated_at := now();
  RETURN NEW;
END;
$$;

CREATE OR REPLACE FUNCTION public.time_reject_audit_change()
RETURNS trigger LANGUAGE plpgsql SET search_path = ''
AS $$
BEGIN
  RAISE EXCEPTION 'Time access events are append-only' USING ERRCODE = '42501';
END;
$$;

REVOKE ALL ON FUNCTION public.time_check_member(), public.time_check_team(), public.time_check_zone(),
  public.time_revision(), public.time_reject_audit_change(), public.time_check_workspace_mode()
  FROM PUBLIC, anon, authenticated, service_role;

CREATE OR REPLACE TRIGGER time_check_member
  BEFORE INSERT OR UPDATE OR DELETE ON public.time_members
  FOR EACH ROW EXECUTE FUNCTION public.time_check_member();
CREATE OR REPLACE TRIGGER time_check_team
  BEFORE INSERT OR UPDATE OF parent_team_id, is_private, workspace_id ON public.time_teams
  FOR EACH ROW EXECUTE FUNCTION public.time_check_team();
CREATE OR REPLACE TRIGGER time_check_workspace_mode
  BEFORE UPDATE OF mode, guest_access_enabled ON public.time_workspaces
  FOR EACH ROW EXECUTE FUNCTION public.time_check_workspace_mode();
CREATE OR REPLACE TRIGGER time_audit_append_only
  BEFORE UPDATE OR DELETE OR TRUNCATE ON public.time_audit_events
  FOR EACH STATEMENT EXECUTE FUNCTION public.time_reject_audit_change();

CREATE OR REPLACE TRIGGER time_check_workspace_zone
  BEFORE INSERT OR UPDATE OF time_zone ON public.time_workspaces
  FOR EACH ROW EXECUTE FUNCTION public.time_check_zone();
CREATE OR REPLACE TRIGGER time_check_team_zone
  BEFORE INSERT OR UPDATE OF time_zone ON public.time_teams
  FOR EACH ROW EXECUTE FUNCTION public.time_check_zone();
CREATE OR REPLACE TRIGGER time_check_member_zone
  BEFORE INSERT OR UPDATE OF time_zone ON public.time_member_settings
  FOR EACH ROW EXECUTE FUNCTION public.time_check_zone();

CREATE OR REPLACE TRIGGER time_workspace_revision BEFORE UPDATE ON public.time_workspaces
  FOR EACH ROW EXECUTE FUNCTION public.time_revision();
CREATE OR REPLACE TRIGGER time_team_revision BEFORE UPDATE ON public.time_teams
  FOR EACH ROW EXECUTE FUNCTION public.time_revision();
CREATE OR REPLACE TRIGGER time_member_revision BEFORE UPDATE ON public.time_members
  FOR EACH ROW EXECUTE FUNCTION public.time_revision();
CREATE OR REPLACE TRIGGER time_team_member_revision BEFORE UPDATE ON public.time_team_members
  FOR EACH ROW EXECUTE FUNCTION public.time_revision();
CREATE OR REPLACE TRIGGER time_settings_revision BEFORE UPDATE ON public.time_member_settings
  FOR EACH ROW EXECUTE FUNCTION public.time_revision();
