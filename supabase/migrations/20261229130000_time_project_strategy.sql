-- Project properties and the multi-team model. Existing projects keep their
-- C0 IDs and closing dates. Number the entire legacy catalog, including trash.
DO $strategy$
DECLARE
  v_constraint record;
  v_trigger record;
  v_restore text[] := '{}';
  v_statement text;
BEGIN
  LOCK TABLE public.time_projects IN ACCESS EXCLUSIVE MODE;

  CREATE TABLE IF NOT EXISTS public.time_strategy_settings (
    workspace_id uuid PRIMARY KEY REFERENCES public.time_workspaces(id) ON DELETE CASCADE,
    initiatives_enabled boolean NOT NULL DEFAULT false,
    initiative_max_depth smallint NOT NULL DEFAULT 3 CHECK (initiative_max_depth BETWEEN 1 AND 5),
    project_reminders jsonb NOT NULL DEFAULT '{"enabled":false,"interval_days":7,"weekday":1,"hour":10,"followups":[1,2]}'
      CHECK (jsonb_typeof(project_reminders) = 'object'),
    initiative_reminders jsonb NOT NULL DEFAULT '{"enabled":false,"interval_days":14,"weekday":1,"hour":10,"followups":[1,2]}'
      CHECK (jsonb_typeof(initiative_reminders) = 'object'),
    default_progress_basis text NOT NULL DEFAULT 'count' CHECK (default_progress_basis IN ('count', 'estimate')),
    revision integer NOT NULL DEFAULT 1 CHECK (revision > 0),
    created_at timestamptz NOT NULL DEFAULT now(),
    updated_at timestamptz NOT NULL DEFAULT now(),
    created_by uuid,
    updated_by uuid,
    FOREIGN KEY (workspace_id, created_by) REFERENCES public.time_members(workspace_id, id),
    FOREIGN KEY (workspace_id, updated_by) REFERENCES public.time_members(workspace_id, id)
  );

  CREATE TABLE IF NOT EXISTS public.time_strategy_counters (
    workspace_id uuid PRIMARY KEY REFERENCES public.time_workspaces(id) ON DELETE CASCADE,
    next_project_number integer NOT NULL DEFAULT 1 CHECK (next_project_number > 0),
    next_initiative_number integer NOT NULL DEFAULT 1 CHECK (next_initiative_number > 0)
  );

  CREATE TABLE IF NOT EXISTS public.time_project_teams (
    workspace_id uuid NOT NULL,
    project_id uuid NOT NULL,
    team_id uuid NOT NULL,
    added_via text NOT NULL DEFAULT 'manual' CHECK (added_via IN ('manual', 'task', 'migration')),
    created_at timestamptz NOT NULL DEFAULT now(),
    created_by uuid,
    PRIMARY KEY (project_id, team_id),
    UNIQUE (workspace_id, project_id, team_id),
    FOREIGN KEY (workspace_id, project_id) REFERENCES public.time_projects(workspace_id, id) ON DELETE CASCADE,
    FOREIGN KEY (workspace_id, team_id) REFERENCES public.time_teams(workspace_id, id) ON DELETE RESTRICT,
    FOREIGN KEY (workspace_id, created_by) REFERENCES public.time_members(workspace_id, id)
  );

  ALTER TABLE public.time_projects
    ADD COLUMN IF NOT EXISTS number integer,
    ADD COLUMN IF NOT EXISTS kind text NOT NULL DEFAULT 'area' CHECK (kind IN ('area', 'delivery')),
    ADD COLUMN IF NOT EXISTS status text NOT NULL DEFAULT 'started'
      CHECK (status IN ('backlog', 'planned', 'started', 'paused', 'completed', 'canceled')),
    ADD COLUMN IF NOT EXISTS summary text CHECK (char_length(summary) <= 255),
    ADD COLUMN IF NOT EXISTS description text CHECK (char_length(description) <= 65536),
    ADD COLUMN IF NOT EXISTS priority smallint NOT NULL DEFAULT 0 CHECK (priority BETWEEN 0 AND 4),
    ADD COLUMN IF NOT EXISTS lead_member_id uuid,
    ADD COLUMN IF NOT EXISTS start_date date,
    ADD COLUMN IF NOT EXISTS start_precision text,
    ADD COLUMN IF NOT EXISTS target_date date,
    ADD COLUMN IF NOT EXISTS target_precision text,
    ADD COLUMN IF NOT EXISTS progress_basis text NOT NULL DEFAULT 'count' CHECK (progress_basis IN ('count', 'estimate')),
    ADD COLUMN IF NOT EXISTS update_schedule text NOT NULL DEFAULT 'never'
      CHECK (update_schedule IN ('default', 'custom', 'never')),
    ADD COLUMN IF NOT EXISTS update_schedule_rule jsonb,
    ADD COLUMN IF NOT EXISTS started_at timestamptz,
    ADD COLUMN IF NOT EXISTS completed_at timestamptz,
    ADD COLUMN IF NOT EXISTS canceled_at timestamptz;

  INSERT INTO public.time_strategy_settings (workspace_id)
  SELECT w.id FROM public.time_workspaces w
  WHERE NOT EXISTS (SELECT FROM public.time_strategy_settings s WHERE s.workspace_id = w.id);

  -- The original TIME team is already the leading team from M3. Retain the
  -- existing team for any projects created after M3, even if TIME was renamed.
  INSERT INTO public.time_project_teams (workspace_id, project_id, team_id, added_via)
  SELECT p.workspace_id, p.id, p.lead_team_id, 'migration'
  FROM public.time_projects p
  WHERE NOT EXISTS (SELECT FROM public.time_project_teams t WHERE t.project_id = p.id AND t.team_id = p.lead_team_id);

  IF EXISTS (SELECT FROM public.time_projects WHERE number IS NULL) THEN
    -- Preserve the imported update timestamps even if the prototype still
    -- has a user trigger that sets updated_at for every row modification.
    FOR v_trigger IN SELECT tgname, tgenabled FROM pg_trigger
      WHERE tgrelid = 'public.time_projects'::regclass AND NOT tgisinternal AND tgenabled <> 'D'
    LOOP
      EXECUTE format('ALTER TABLE public.time_projects DISABLE TRIGGER %I', v_trigger.tgname);
      v_restore := array_append(v_restore, format('ALTER TABLE public.time_projects ENABLE%s TRIGGER %I',
        CASE v_trigger.tgenabled WHEN 'A' THEN ' ALWAYS' WHEN 'R' THEN ' REPLICA' ELSE '' END, v_trigger.tgname));
    END LOOP;
  END IF;

  WITH prior AS (
    SELECT workspace_id, max(number) AS last_number FROM public.time_projects GROUP BY workspace_id
  ), numbered AS (
    SELECT p.id, greatest(coalesce(prior.last_number, 0), coalesce(c.next_project_number, 1) - 1)
      + row_number() OVER (PARTITION BY p.workspace_id ORDER BY p.created_at, p.id) AS number
    FROM public.time_projects p JOIN prior USING (workspace_id)
    LEFT JOIN public.time_strategy_counters c ON c.workspace_id = p.workspace_id
    WHERE p.number IS NULL
  )
  UPDATE public.time_projects p SET number = n.number,
    status = CASE WHEN p.closed_at IS NULL THEN 'started' ELSE 'completed' END,
    started_at = CASE WHEN p.closed_at IS NULL THEN p.created_at END,
    completed_at = p.closed_at
  FROM numbered n WHERE p.id = n.id;

  FOREACH v_statement IN ARRAY v_restore LOOP
    EXECUTE v_statement;
  END LOOP;

  INSERT INTO public.time_strategy_counters (workspace_id, next_project_number)
  SELECT w.id, coalesce(max(p.number), 0) + 1
  FROM public.time_workspaces w LEFT JOIN public.time_projects p ON p.workspace_id = w.id
  GROUP BY w.id
  ON CONFLICT (workspace_id) DO UPDATE SET
    next_project_number = greatest(time_strategy_counters.next_project_number, excluded.next_project_number)
  WHERE time_strategy_counters.next_project_number < excluded.next_project_number;

  -- The insert trigger resolves the workspace's current setting for each
  -- new row. Existing projects keep their stored choice.
  ALTER TABLE public.time_projects ALTER number SET NOT NULL, ALTER progress_basis DROP DEFAULT;
  FOR v_constraint IN SELECT * FROM (VALUES
    ('time_project_positive_number', 'CHECK (number > 0)'),
    ('time_project_number_key', 'UNIQUE (workspace_id, number)'),
    ('time_project_leading_link', 'FOREIGN KEY (workspace_id, id, lead_team_id)
      REFERENCES public.time_project_teams(workspace_id, project_id, team_id) DEFERRABLE INITIALLY DEFERRED'),
    ('time_project_lead_member', 'FOREIGN KEY (workspace_id, lead_member_id)
      REFERENCES public.time_members(workspace_id, id)'),
    ('time_project_status_dates', 'CHECK (
      (status = ''completed'') = (completed_at IS NOT NULL) AND
      (status = ''canceled'') = (canceled_at IS NOT NULL) AND
      closed_at IS NOT DISTINCT FROM coalesce(completed_at, canceled_at))'),
    ('time_project_schedule_check', 'CHECK (
      (update_schedule = ''custom'') = (update_schedule_rule IS NOT NULL) AND
      (update_schedule_rule IS NULL OR jsonb_typeof(update_schedule_rule) = ''object''))'),
    ('time_project_date_order', 'CHECK (start_date <= target_date)'),
    ('time_project_start_boundary', 'CHECK (
      (start_date IS NULL AND start_precision IS NULL) OR
      (start_date IS NOT NULL AND start_precision IS NOT NULL AND isfinite(start_date) AND CASE start_precision
        WHEN ''day'' THEN true
        WHEN ''month'' THEN extract(day FROM start_date) = 1
        WHEN ''quarter'' THEN extract(day FROM start_date) = 1 AND extract(month FROM start_date) IN (1,4,7,10)
        WHEN ''half'' THEN extract(day FROM start_date) = 1 AND extract(month FROM start_date) IN (1,7)
        WHEN ''year'' THEN extract(day FROM start_date) = 1 AND extract(month FROM start_date) = 1
        ELSE false END))'),
    ('time_project_target_boundary', 'CHECK (
      (target_date IS NULL AND target_precision IS NULL) OR
      (target_date IS NOT NULL AND target_precision IS NOT NULL AND isfinite(target_date) AND CASE target_precision
        WHEN ''day'' THEN true
        WHEN ''month'' THEN extract(day FROM target_date + 1) = 1
        WHEN ''quarter'' THEN extract(day FROM target_date + 1) = 1 AND extract(month FROM target_date + 1) IN (1,4,7,10)
        WHEN ''half'' THEN extract(day FROM target_date + 1) = 1 AND extract(month FROM target_date + 1) IN (1,7)
        WHEN ''year'' THEN extract(day FROM target_date + 1) = 1 AND extract(month FROM target_date + 1) = 1
        ELSE false END))')
  ) AS definitions(name, definition)
  LOOP
    IF NOT EXISTS (SELECT FROM pg_constraint WHERE conrelid = 'public.time_projects'::regclass AND conname = v_constraint.name) THEN
      EXECUTE format('ALTER TABLE public.time_projects ADD CONSTRAINT %I %s', v_constraint.name, v_constraint.definition);
    END IF;
  END LOOP;

  CREATE INDEX IF NOT EXISTS time_projects_by_status ON public.time_projects (workspace_id, status) WHERE deleted_at IS NULL;
  CREATE INDEX IF NOT EXISTS time_projects_by_lead ON public.time_projects (workspace_id, lead_member_id) WHERE lead_member_id IS NOT NULL;
  CREATE INDEX IF NOT EXISTS time_project_teams_by_team ON public.time_project_teams (workspace_id, team_id, project_id);

  ALTER TABLE public.time_project_teams ENABLE ROW LEVEL SECURITY;
  ALTER TABLE public.time_strategy_settings ENABLE ROW LEVEL SECURITY;
  ALTER TABLE public.time_strategy_counters ENABLE ROW LEVEL SECURITY;
  REVOKE ALL ON public.time_project_teams, public.time_strategy_settings, public.time_strategy_counters
    FROM PUBLIC, anon, service_role;
  REVOKE INSERT, UPDATE, DELETE, TRUNCATE, REFERENCES, TRIGGER
    ON public.time_project_teams, public.time_strategy_settings, public.time_strategy_counters FROM authenticated;
  REVOKE SELECT ON public.time_strategy_counters FROM authenticated;

  INSERT INTO public.time_event_types
    (code, entity_type, owner_section, category, i18n_key, template_ru, template_en)
  SELECT code, 'project', 'S2', category, i18n_key, template_ru, template_en FROM (VALUES
    ('project.created', 'create', 'time.activity.projectCreated', 'Создан проект «{title}»', 'Created project “{title}”'),
    ('project.updated', 'update', 'time.activity.projectUpdated', 'Обновлён проект «{title}»', 'Updated project “{title}”'),
    ('project.status_changed', 'state', 'time.activity.projectStatusChanged', 'Изменён статус проекта «{title}»', 'Changed status of project “{title}”')
  ) AS events(code, category, i18n_key, template_ru, template_en)
  WHERE NOT EXISTS (SELECT FROM public.time_event_types t WHERE t.code = events.code);
END;
$strategy$;
