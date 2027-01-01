-- Fresh installs create the catalog directly. On a database with the local
-- prototype, deploy B1–B3 SQL and explicitly bootstrap Family before running
-- this migration. Keep the scope backfill, policy switch and audit atomic.
DO $catalog$
DECLARE
  v_catalog_tables text[] := ARRAY['time_projects', 'time_directions', 'time_weekly_goals'];
  v_fresh_tables text[] := '{}';
  v_legacy_tables text[] := '{}';
  v_tables text[];
  v_table text;
  v_relation regclass;
  v_workspace_id uuid;
  v_team_id uuid;
  v_scope text;
  v_columns text;
  v_read_columns text[];
  v_rows bigint;
  v_total bigint := 0;
  v_constraint record;
  v_index record;
  v_trigger record;
  v_restore text[];
  v_statement text;
BEGIN
  PERFORM pg_advisory_xact_lock(hashtextextended('public.time_bootstrap_family', 0));
  FOREACH v_table IN ARRAY v_catalog_tables || ARRAY['time_tasks'] LOOP
    v_relation := to_regclass(format('public.%I', v_table));
    IF v_relation IS NULL AND v_table = ANY(v_catalog_tables) THEN
      v_fresh_tables := array_append(v_fresh_tables, v_table);
    ELSIF v_relation IS NOT NULL AND NOT EXISTS (
      SELECT FROM pg_attribute WHERE attrelid = v_relation AND attname = 'workspace_id' AND NOT attisdropped
    ) THEN
      v_legacy_tables := array_append(v_legacy_tables, v_table);
      EXECUTE format('LOCK TABLE public.%I IN ACCESS EXCLUSIVE MODE', v_table);
    END IF;
  END LOOP;

  IF cardinality(v_legacy_tables) <> 0 THEN
    SELECT w.id, h.team_id INTO v_workspace_id, v_team_id
    FROM public.time_workspaces w
    JOIN public.time_team_key_history h ON h.workspace_id = w.id AND h.key = 'TIME'
    WHERE w.slug = 'family' AND w.mode = 'family' AND w.deleted_at IS NULL;
    IF v_workspace_id IS NULL
      OR to_regprocedure('public.time_record_catalog_migration(uuid,uuid,bigint)') IS NULL
      OR to_regprocedure('public.time_is_team_member(uuid)') IS NULL THEN
      RAISE check_violation USING MESSAGE = 'Deploy Time access and activity SQL and bootstrap Family before transferring the catalog';
    END IF;
  END IF;

  CREATE TABLE IF NOT EXISTS public.time_projects (
    id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
    name text NOT NULL
  );
  CREATE TABLE IF NOT EXISTS public.time_directions (
    id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
    project_id uuid NOT NULL,
    parent_id uuid,
    name text NOT NULL
  );
  CREATE TABLE IF NOT EXISTS public.time_weekly_goals (
    id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
    project_id uuid NOT NULL,
    week_start date NOT NULL,
    title text NOT NULL,
    completed_at timestamptz
  );

  ALTER TABLE public.time_projects
    ADD COLUMN IF NOT EXISTS lead_team_id uuid,
    ADD COLUMN IF NOT EXISTS color_index smallint NOT NULL DEFAULT 0,
    ADD COLUMN IF NOT EXISTS icon text,
    ADD COLUMN IF NOT EXISTS closed_at timestamptz;
  ALTER TABLE public.time_directions
    ADD COLUMN IF NOT EXISTS color_index smallint NOT NULL DEFAULT 0,
    ADD COLUMN IF NOT EXISTS closed_at timestamptz;

  IF 'time_weekly_goals' = ANY(v_legacy_tables) THEN
    ALTER TABLE public.time_weekly_goals
      ALTER title SET NOT NULL,
      ALTER week_start SET NOT NULL,
      ALTER completed_at DROP NOT NULL;

    -- Older catalogs could store only one weekly goal per project. Remove
    -- that rule without touching the rows or unrelated uniqueness rules.
    FOR v_index IN
      SELECT i.indexrelid::regclass AS relation, c.conname
      FROM pg_index i
      JOIN pg_attribute first_key ON first_key.attrelid = i.indrelid AND first_key.attnum = i.indkey[0]
      JOIN pg_attribute second_key ON second_key.attrelid = i.indrelid AND second_key.attnum = i.indkey[1]
      LEFT JOIN pg_constraint c ON c.conindid = i.indexrelid AND c.conrelid = i.indrelid AND c.contype = 'u'
      WHERE i.indrelid = 'public.time_weekly_goals'::regclass
        AND i.indisunique AND NOT i.indisprimary AND i.indnkeyatts = 2
        AND ARRAY[first_key.attname::text, second_key.attname::text] @> ARRAY['project_id', 'week_start']
    LOOP
      IF v_index.conname IS NOT NULL THEN
        EXECUTE format('ALTER TABLE public.time_weekly_goals DROP CONSTRAINT %I', v_index.conname);
      ELSE
        EXECUTE format('DROP INDEX %s', v_index.relation);
      END IF;
    END LOOP;
  END IF;

  v_tables := v_catalog_tables;
  IF 'time_tasks' = ANY(v_legacy_tables) THEN
    v_tables := array_append(v_tables, 'time_tasks');
    ALTER TABLE public.time_tasks ADD COLUMN IF NOT EXISTS team_id uuid;
  END IF;

  FOREACH v_table IN ARRAY v_tables LOOP
    v_relation := to_regclass(format('public.%I', v_table));
    EXECUTE format(
      'ALTER TABLE public.%I
        ADD COLUMN IF NOT EXISTS workspace_id uuid,
        ADD COLUMN IF NOT EXISTS sort_order numeric NOT NULL DEFAULT 0,
        ADD COLUMN IF NOT EXISTS deleted_at timestamptz,
        ADD COLUMN IF NOT EXISTS revision integer NOT NULL DEFAULT 1,
        ADD COLUMN IF NOT EXISTS created_at timestamptz NOT NULL DEFAULT now(),
        ADD COLUMN IF NOT EXISTS updated_at timestamptz NOT NULL DEFAULT now(),
        ADD COLUMN IF NOT EXISTS created_by uuid,
        ADD COLUMN IF NOT EXISTS updated_by uuid',
      v_table
    );

    IF v_table = ANY(v_legacy_tables) THEN
      -- Prototype authors held auth UUIDs. B2 uses those for membership
      -- before M3 clears the legacy audit authors and switches to member IDs.
      FOR v_constraint IN
        SELECT c.conname FROM pg_constraint c
        JOIN pg_attribute a ON a.attrelid = c.conrelid AND a.attnum = ANY(c.conkey)
        WHERE c.conrelid = v_relation AND c.contype = 'f'
          AND a.attname IN ('created_by', 'updated_by')
        GROUP BY c.conname
      LOOP
        EXECUTE format('ALTER TABLE public.%I DROP CONSTRAINT %I', v_table, v_constraint.conname);
      END LOOP;
      EXECUTE format(
        'ALTER TABLE public.%I ALTER created_by DROP NOT NULL, ALTER created_by DROP DEFAULT,
         ALTER updated_by DROP NOT NULL, ALTER updated_by DROP DEFAULT,
         ALTER sort_order TYPE numeric USING sort_order::numeric,
         ALTER sort_order SET NOT NULL, ALTER sort_order SET DEFAULT 0,
         ALTER created_at SET NOT NULL, ALTER created_at SET DEFAULT now(),
         ALTER updated_at SET NOT NULL, ALTER updated_at SET DEFAULT now(),
         ALTER revision SET NOT NULL, ALTER revision SET DEFAULT 1',
        v_table
      );

      -- Do not let old audit/trash hooks rewrite the records merely because
      -- their scope changed. Keep each trigger's original enable mode.
      v_restore := '{}';
      FOR v_trigger IN
        SELECT tgname, tgenabled FROM pg_trigger
        WHERE tgrelid = v_relation AND NOT tgisinternal AND tgenabled <> 'D'
      LOOP
        EXECUTE format('ALTER TABLE public.%I DISABLE TRIGGER %I', v_table, v_trigger.tgname);
        v_restore := array_append(v_restore, format('ALTER TABLE public.%I ENABLE%s TRIGGER %I',
          v_table, CASE v_trigger.tgenabled WHEN 'A' THEN ' ALWAYS' WHEN 'R' THEN ' REPLICA' ELSE '' END,
          v_trigger.tgname));
      END LOOP;

      v_scope := CASE v_table
        WHEN 'time_projects' THEN ', lead_team_id = $2'
        WHEN 'time_tasks' THEN ', team_id = $2'
        ELSE '' END;
      EXECUTE format('UPDATE public.%I SET workspace_id = $1%s,
        created_by = NULL, updated_by = NULL, revision = 1 WHERE workspace_id IS NULL', v_table, v_scope)
        USING v_workspace_id, v_team_id;
      GET DIAGNOSTICS v_rows = ROW_COUNT;
      v_total := v_total + v_rows;

      FOREACH v_statement IN ARRAY v_restore LOOP
        EXECUTE v_statement;
      END LOOP;

      FOR v_constraint IN SELECT polname FROM pg_policy WHERE polrelid = v_relation LOOP
        EXECUTE format('DROP POLICY %I ON public.%I', v_constraint.polname, v_table);
      END LOOP;
      SELECT string_agg(quote_ident(attname), ', ' ORDER BY attnum) INTO v_columns
      FROM pg_attribute WHERE attrelid = v_relation AND attnum > 0 AND NOT attisdropped;
      EXECUTE format('REVOKE ALL (%s) ON public.%I FROM PUBLIC, anon, authenticated, service_role',
        v_columns, v_table);
    END IF;

    EXECUTE format('ALTER TABLE public.%I ALTER workspace_id SET NOT NULL, ENABLE ROW LEVEL SECURITY', v_table);
    IF v_table = ANY(v_fresh_tables) OR v_table = ANY(v_legacy_tables) THEN
      EXECUTE format('REVOKE ALL ON public.%I FROM PUBLIC, anon, authenticated, service_role', v_table);
    END IF;
  END LOOP;

  ALTER TABLE public.time_projects ALTER lead_team_id SET NOT NULL, ALTER name SET NOT NULL;
  ALTER TABLE public.time_directions ALTER project_id SET NOT NULL, ALTER name SET NOT NULL;
  ALTER TABLE public.time_weekly_goals ALTER project_id SET NOT NULL;
  IF 'time_tasks' = ANY(v_legacy_tables) THEN
    ALTER TABLE public.time_tasks ALTER team_id SET NOT NULL;
  END IF;

  FOR v_constraint IN
    SELECT relation, name, definition FROM (VALUES
      ('time_projects', 'time_catalog_projects_workspace_key', 'UNIQUE (workspace_id, id)'),
      ('time_projects', 'time_catalog_projects_workspace_fk',
        'FOREIGN KEY (workspace_id) REFERENCES public.time_workspaces (id) ON DELETE RESTRICT'),
      ('time_projects', 'time_catalog_projects_lead_team_fk',
        'FOREIGN KEY (workspace_id, lead_team_id) REFERENCES public.time_teams (workspace_id, id) ON DELETE RESTRICT'),
      ('time_projects', 'time_catalog_projects_name_check', 'CHECK (name ~ ''[^[:space:]]'' AND char_length(name) <= 200)'),
      ('time_projects', 'time_catalog_projects_color_check', 'CHECK (color_index BETWEEN 0 AND 4)'),
      ('time_directions', 'time_catalog_directions_workspace_key', 'UNIQUE (workspace_id, id)'),
      ('time_directions', 'time_catalog_directions_project_key', 'UNIQUE (workspace_id, project_id, id)'),
      ('time_directions', 'time_catalog_directions_project_fk',
        'FOREIGN KEY (workspace_id, project_id) REFERENCES public.time_projects (workspace_id, id) ON DELETE RESTRICT'),
      ('time_directions', 'time_catalog_directions_parent_fk',
        'FOREIGN KEY (workspace_id, project_id, parent_id)
          REFERENCES public.time_directions (workspace_id, project_id, id)
          ON DELETE RESTRICT DEFERRABLE INITIALLY IMMEDIATE'),
      ('time_directions', 'time_catalog_directions_name_check', 'CHECK (name ~ ''[^[:space:]]'')'),
      ('time_directions', 'time_catalog_directions_color_check', 'CHECK (color_index BETWEEN 0 AND 4)'),
      ('time_directions', 'time_catalog_directions_parent_check', 'CHECK (id <> parent_id)'),
      ('time_weekly_goals', 'time_catalog_weekly_goals_workspace_key', 'UNIQUE (workspace_id, id)'),
      ('time_weekly_goals', 'time_catalog_weekly_goals_project_fk',
        'FOREIGN KEY (workspace_id, project_id) REFERENCES public.time_projects (workspace_id, id) ON DELETE RESTRICT'),
      ('time_weekly_goals', 'time_catalog_weekly_goals_title_check', 'CHECK (title ~ ''[^[:space:]]'')'),
      ('time_weekly_goals', 'time_catalog_weekly_goals_week_check',
        'CHECK (isfinite(week_start) AND extract(isodow FROM week_start) = 1)'),
      ('time_tasks', 'time_catalog_legacy_tasks_team_fk',
        'FOREIGN KEY (workspace_id, team_id) REFERENCES public.time_teams (workspace_id, id) ON DELETE RESTRICT'),
      ('time_tasks', 'time_catalog_legacy_tasks_project_fk',
        'FOREIGN KEY (workspace_id, project_id) REFERENCES public.time_projects (workspace_id, id) ON DELETE RESTRICT'),
      ('time_tasks', 'time_catalog_legacy_tasks_direction_fk',
        'FOREIGN KEY (workspace_id, project_id, direction_id)
          REFERENCES public.time_directions (workspace_id, project_id, id)
          ON DELETE RESTRICT DEFERRABLE INITIALLY IMMEDIATE'),
      ('time_tasks', 'time_catalog_legacy_tasks_direction_check', 'CHECK (direction_id IS NULL OR project_id IS NOT NULL)')
    ) AS definitions(relation, name, definition)
    WHERE relation = ANY(v_tables)
  LOOP
    v_relation := to_regclass(format('public.%I', v_constraint.relation));
    IF NOT EXISTS (SELECT FROM pg_constraint WHERE conrelid = v_relation AND conname = v_constraint.name) THEN
      EXECUTE format('ALTER TABLE public.%I ADD CONSTRAINT %I %s',
        v_constraint.relation, v_constraint.name, v_constraint.definition);
    END IF;
  END LOOP;

  FOREACH v_table IN ARRAY v_tables LOOP
    v_relation := to_regclass(format('public.%I', v_table));
    FOR v_constraint IN
      SELECT * FROM (VALUES
        ('created_by', 'FOREIGN KEY (workspace_id, created_by) REFERENCES public.time_members (workspace_id, id)'),
        ('updated_by', 'FOREIGN KEY (workspace_id, updated_by) REFERENCES public.time_members (workspace_id, id)'),
        ('revision', 'CHECK (revision > 0)')
      ) AS definitions(suffix, definition)
    LOOP
      IF NOT EXISTS (SELECT FROM pg_constraint
        WHERE conrelid = v_relation AND conname = v_table || '_' || v_constraint.suffix || '_catalog') THEN
        EXECUTE format('ALTER TABLE public.%I ADD CONSTRAINT %I %s',
          v_table, v_table || '_' || v_constraint.suffix || '_catalog', v_constraint.definition);
      END IF;
    END LOOP;
  END LOOP;

  IF 'time_directions' = ANY(v_legacy_tables) AND EXISTS (
    WITH RECURSIVE ancestry(id, parent_id) AS (
      SELECT id, parent_id FROM public.time_directions WHERE parent_id IS NOT NULL
      UNION ALL
      SELECT d.id, d.parent_id FROM ancestry a JOIN public.time_directions d ON d.id = a.parent_id
    ) CYCLE id SET is_cycle USING path
    SELECT FROM ancestry WHERE is_cycle
  ) THEN
    RAISE check_violation USING MESSAGE = 'The legacy direction tree contains a cycle';
  END IF;

  CREATE INDEX IF NOT EXISTS time_projects_visible_order
    ON public.time_projects (workspace_id, sort_order, id) WHERE deleted_at IS NULL;
  CREATE INDEX IF NOT EXISTS time_projects_lead_team
    ON public.time_projects (workspace_id, lead_team_id);
  CREATE INDEX IF NOT EXISTS time_directions_sibling_order
    ON public.time_directions (workspace_id, project_id, parent_id, sort_order, id);
  CREATE INDEX IF NOT EXISTS time_weekly_goals_project_week_order
    ON public.time_weekly_goals (workspace_id, project_id, week_start, sort_order, id);

  -- The prototype was already in use before the cutover. Replace its read
  -- policies here so the next deploy only has to install the permanent ones.
  FOREACH v_table IN ARRAY v_legacy_tables LOOP
    v_read_columns := ARRAY['id','workspace_id','sort_order','deleted_at','revision',
                           'created_at','updated_at','created_by','updated_by'] || CASE v_table
      WHEN 'time_projects' THEN ARRAY['lead_team_id','name','color_index','icon','closed_at']
      WHEN 'time_directions' THEN ARRAY['project_id','parent_id','name','color_index','closed_at']
      WHEN 'time_weekly_goals' THEN ARRAY['project_id','title','week_start','completed_at']
      ELSE ARRAY['team_id','project_id','direction_id','name','completed_at'] END;
    v_relation := to_regclass(format('public.%I', v_table));
    SELECT string_agg(quote_ident(attname), ', ' ORDER BY attnum) INTO v_columns
    FROM pg_attribute WHERE attrelid = v_relation AND NOT attisdropped AND attname = ANY(v_read_columns);
    EXECUTE format('GRANT SELECT (%s) ON public.%I TO authenticated', v_columns, v_table);
    v_scope := CASE v_table
      WHEN 'time_projects' THEN '(SELECT public.time_is_team_member(lead_team_id))'
      WHEN 'time_tasks' THEN '(SELECT public.time_is_team_member(team_id))'
      ELSE format('EXISTS (SELECT FROM public.time_projects p WHERE p.id = %I.project_id)', v_table) END;
    EXECUTE format('CREATE POLICY %I ON public.%I FOR SELECT TO authenticated USING (%s)',
      v_table || '_read', v_table, v_scope);
  END LOOP;

  IF v_total > 0 THEN
    PERFORM public.time_record_catalog_migration(v_workspace_id, v_team_id, v_total);
  END IF;

  INSERT INTO public.time_event_types
    (code, entity_type, owner_section, category, i18n_key, template_ru, template_en)
  SELECT 'goal.purged', 'goal', 'S4', 'trash', 'time.activity.goalPurged',
    'Недельная цель «{title}» удалена навсегда', 'Permanently deleted weekly goal “{title}”'
  WHERE NOT EXISTS (SELECT FROM public.time_event_types WHERE code = 'goal.purged');
END;
$catalog$;
