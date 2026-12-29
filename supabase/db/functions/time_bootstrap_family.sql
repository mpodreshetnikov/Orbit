-- Internal helpers run as the database operator or the team-creation RPC.
-- A NULL team covers pre-existing teams. Never replace a customized workflow.
CREATE OR REPLACE FUNCTION public.time_seed_workflow_states(p_team_id uuid)
RETURNS void LANGUAGE sql SET search_path = '' AS $$
  INSERT INTO public.time_workflow_states
    (workspace_id, team_id, name, type, color, position, is_type_default, is_duplicate_state)
  SELECT t.workspace_id, t.id, s.name, s.type, s.color, s.position, NOT s.duplicate, s.duplicate
    FROM public.time_teams t
    CROSS JOIN (VALUES
      ('Backlog',     'backlog',   '#94A3B8', 0, false),
      ('Todo',        'unstarted', '#64748B', 1, false),
      ('In Progress', 'started',   '#EAB308', 2, false),
      ('Done',        'completed', '#16A34A', 3, false),
      ('Canceled',    'canceled',  '#64748B', 4, false),
      ('Duplicate',   'canceled',  '#A855F7', 5, true)
    ) AS s(name, type, color, position, duplicate)
   WHERE (p_team_id IS NULL OR t.id = p_team_id)
     AND NOT EXISTS (SELECT FROM public.time_workflow_states ws WHERE ws.team_id = t.id);
$$;

CREATE OR REPLACE FUNCTION public.time_team_workflow_defaults()
RETURNS trigger LANGUAGE plpgsql SET search_path = '' AS $$
BEGIN
  PERFORM public.time_seed_workflow_states(NEW.id);
  RETURN NEW;
END;
$$;

-- An unscoped prototype can exist on a developer's database. Read its UUID
-- ownership columns only, never infer an owner from the name of a project.
-- Catalog migrations will assign 1..N to unnumbered tasks including trash.
CREATE OR REPLACE FUNCTION public.time_legacy_catalog_seed(
  OUT owner_ids uuid[], OUT next_task_number integer
) LANGUAGE plpgsql SET search_path = '' AS $$
DECLARE
  v_table text;
  v_relation regclass;
  v_field text;
BEGIN
  owner_ids := '{}'::uuid[];
  next_task_number := 1;
  FOR v_table, v_relation IN
    SELECT c.relname, c.oid::regclass
      FROM pg_class c
     WHERE c.relnamespace = 'public'::regnamespace AND c.relkind IN ('r', 'p')
       AND c.relname IN ('time_projects', 'time_directions', 'time_tasks', 'time_weekly_goals')
     ORDER BY c.relname
  LOOP
    IF EXISTS (
      SELECT FROM pg_attribute WHERE attrelid = v_relation AND NOT attisdropped
        AND attname IN ('workspace_id', 'team_id')
    ) THEN
      CONTINUE;
    END IF;
    EXECUTE format('LOCK TABLE public.%I IN SHARE MODE', v_table);

    FOR v_field IN SELECT attname FROM pg_attribute
      WHERE attrelid = v_relation AND NOT attisdropped AND atttypid = 'uuid'::regtype
        AND attname IN ('created_by', 'owner_id', 'owner_user_id', 'owner_auth_user_id')
    LOOP
      EXECUTE format(
        'SELECT $1 || ARRAY(SELECT DISTINCT %1$I FROM public.%2$I WHERE %1$I IS NOT NULL)',
        v_field, v_table) INTO owner_ids USING owner_ids;
    END LOOP;

    IF v_table = 'time_tasks' THEN
      IF EXISTS (SELECT FROM pg_attribute WHERE attrelid = v_relation
                   AND attname = 'number' AND NOT attisdropped) THEN
        EXECUTE format('SELECT greatest(count(*), max(number)) + 1 FROM public.%I', v_table)
          INTO next_task_number;
      ELSE
        EXECUTE format('SELECT count(*) + 1 FROM public.%I', v_table) INTO next_task_number;
      END IF;
    END IF;
  END LOOP;
END;
$$;

-- Operator operation after deploy, never a login/allowlist trigger. Bind the
-- TIME_OWNER_EMAIL value as a text parameter. With no override, deliberately
-- call time_bootstrap_family() to use the earliest signed-in OAuth account.
-- On a fresh instance with no eligible login it returns NULL: retry after sign-in.
CREATE OR REPLACE FUNCTION public.time_bootstrap_family(p_owner_email text DEFAULT NULL)
RETURNS uuid LANGUAGE plpgsql SET search_path = '' AS $$
DECLARE
  v_workspace uuid;
  v_team uuid;
  v_member uuid;
  v_request uuid := gen_random_uuid();
  v_email text := lower(btrim(p_owner_email));
  v_legacy record;
  v_user record;
  v_role text;
BEGIN
  -- Concurrent operator calls must agree on one owner, one team and one log.
  PERFORM pg_advisory_xact_lock(hashtextextended('public.time_bootstrap_family', 0));
  SELECT id INTO v_workspace FROM public.time_workspaces WHERE mode = 'family' AND deleted_at IS NULL;
  IF FOUND THEN
    RETURN v_workspace;
  END IF;

  SELECT * INTO v_legacy FROM public.time_legacy_catalog_seed();
  -- OAuth account creation records the initial sign-in. last_sign_in_at
  -- changes on every login, so it only proves that a login has happened.
  FOR v_user IN
    WITH eligible AS MATERIALIZED (
      SELECT u.id, lower(btrim(u.email)) AS email, u.created_at
        FROM public.allowed_users a JOIN auth.users u
          ON lower(btrim(a.email)) = lower(btrim(u.email))
         AND (a.auth_user_id IS NULL OR a.auth_user_id = u.id)
       WHERE btrim(a.email) <> '' AND u.email_confirmed_at IS NOT NULL
         AND u.last_sign_in_at IS NOT NULL AND u.deleted_at IS NULL
         AND u.is_anonymous IS NOT TRUE AND (u.banned_until IS NULL OR u.banned_until <= now())
       FOR SHARE OF a
    ), owner_account AS (
      SELECT id FROM eligible WHERE v_email IS NULL OR email = v_email
      ORDER BY created_at, id LIMIT 1
    )
    SELECT DISTINCT e.id, e.email, p.id AS person_id, e.id = o.id AS is_owner
      FROM eligible e CROSS JOIN owner_account o
      LEFT JOIN public.persons p ON p.auth_user_id = e.id AND p.kind = 'human'
     WHERE e.id = o.id OR e.id = ANY(v_legacy.owner_ids)
     ORDER BY is_owner DESC, e.id
  LOOP
    IF v_user.is_owner THEN
      INSERT INTO public.time_workspaces (slug, name, mode)
        VALUES ('family', 'Семья', 'family') RETURNING id INTO v_workspace;
      INSERT INTO public.time_teams (workspace_id, key, name, next_task_number)
        VALUES (v_workspace, 'TIME', 'Время', v_legacy.next_task_number) RETURNING id INTO v_team;
      INSERT INTO public.time_team_key_history (workspace_id, team_id, key)
        VALUES (v_workspace, v_team, 'TIME');
      UPDATE public.time_workspaces SET default_team_id = v_team WHERE id = v_workspace;
      INSERT INTO public.time_audit_events
        (workspace_id, actor_kind, via, action, target_type, target_id, after, request_id)
      VALUES (v_workspace, 'system', 'migration', 'team.created', 'team', v_team,
        jsonb_build_object('key', 'TIME'), v_request);
    END IF;

    v_member := gen_random_uuid();
    v_role := CASE WHEN v_user.is_owner THEN 'owner' ELSE 'member' END;
    INSERT INTO public.time_members
      (id, workspace_id, role, email, auth_user_id, person_id, display_name, handle, origin)
    SELECT v_member, v_workspace, v_role, v_user.email, v_user.id, v_user.person_id,
      n.display_name, n.handle, 'migration'
      FROM public.time_new_identity(v_member, v_user.id) n;
    INSERT INTO public.time_team_members (workspace_id, team_id, member_id, team_role, joined_via)
      VALUES (v_workspace, v_team, v_member,
        CASE WHEN v_user.is_owner THEN 'team_admin' ELSE 'member' END, 'auto');
    INSERT INTO public.time_member_settings (workspace_id, member_id, default_team_id)
      VALUES (v_workspace, v_member, v_team);
    INSERT INTO public.time_audit_events
      (workspace_id, actor_kind, via, action, target_type, target_id, after, request_id)
    VALUES
      (v_workspace, 'system', 'migration', 'member.added', 'member', v_member,
        jsonb_build_object('role', v_role, 'origin', 'migration'), v_request),
      (v_workspace, 'system', 'migration', 'team.member_added', 'team', v_team,
        jsonb_build_object('member_id', v_member), v_request);
  END LOOP;

  IF v_workspace IS NULL AND p_owner_email IS NOT NULL THEN
    RAISE invalid_parameter_value USING MESSAGE = 'No eligible Time owner for the specified email';
  END IF;
  RETURN v_workspace;
END;
$$;

REVOKE ALL ON FUNCTION public.time_seed_workflow_states(uuid), public.time_team_workflow_defaults(),
  public.time_legacy_catalog_seed(), public.time_bootstrap_family(text)
  FROM PUBLIC, anon, authenticated, service_role;
