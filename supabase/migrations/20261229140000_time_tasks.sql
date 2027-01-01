-- M5. M3 has already assigned any prototype tasks to Family/TIME. Keep
-- their IDs, order, references and timestamps while installing the task model.
DO $tasks$
DECLARE
  v_legacy boolean;
  v_trigger record;
  v_restore text[] := '{}';
  v_sql text;
  v_constraint record;
BEGIN
  CREATE TABLE IF NOT EXISTS public.time_tasks (
    id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
    workspace_id uuid NOT NULL,
    team_id uuid NOT NULL,
    title text NOT NULL,
    project_id uuid,
    direction_id uuid,
    sort_order numeric NOT NULL DEFAULT 0,
    revision integer NOT NULL DEFAULT 1,
    created_at timestamptz NOT NULL DEFAULT now(),
    updated_at timestamptz NOT NULL DEFAULT now(),
    deleted_at timestamptz,
    completed_at timestamptz,
    created_by uuid,
    updated_by uuid
  );
  LOCK TABLE public.time_tasks IN ACCESS EXCLUSIVE MODE;

  SELECT EXISTS (SELECT FROM pg_attribute WHERE attrelid = 'public.time_tasks'::regclass
    AND attname = 'name' AND NOT attisdropped) INTO v_legacy;
  IF v_legacy THEN
    IF NOT EXISTS (SELECT FROM pg_attribute WHERE attrelid = 'public.time_tasks'::regclass
      AND attname = 'workspace_id' AND NOT attisdropped) THEN
      RAISE check_violation USING MESSAGE = 'Transfer the local task catalog through M3 before M5';
    END IF;
    IF EXISTS (SELECT FROM public.time_tasks WHERE char_length(name) > 500) THEN
      RAISE check_violation USING MESSAGE = 'Legacy task titles exceed 500 characters',
        DETAIL = (SELECT string_agg(id::text, ', ' ORDER BY id) FROM public.time_tasks WHERE char_length(name) > 500);
    END IF;
    ALTER TABLE public.time_tasks RENAME COLUMN name TO title;
  END IF;
  ALTER TABLE public.time_tasks
    ALTER title SET NOT NULL,
    ALTER project_id DROP NOT NULL,
    ADD COLUMN IF NOT EXISTS number integer,
    ADD COLUMN IF NOT EXISTS state_id uuid,
    ADD COLUMN IF NOT EXISTS milestone_id uuid,
    ADD COLUMN IF NOT EXISTS cycle_id uuid,
    ADD COLUMN IF NOT EXISTS created_by uuid,
    ADD COLUMN IF NOT EXISTS updated_by uuid,
    ADD COLUMN IF NOT EXISTS creator_member_id uuid,
    ADD COLUMN IF NOT EXISTS origin_draft_id uuid,
    ADD COLUMN IF NOT EXISTS completed_at timestamptz,
    ADD COLUMN IF NOT EXISTS started_at timestamptz,
    ADD COLUMN IF NOT EXISTS canceled_at timestamptz;

  IF v_legacy THEN
    FOR v_trigger IN SELECT tgname, tgenabled FROM pg_trigger
      WHERE tgrelid = 'public.time_tasks'::regclass AND NOT tgisinternal AND tgenabled <> 'D'
    LOOP
      EXECUTE format('ALTER TABLE public.time_tasks DISABLE TRIGGER %I', v_trigger.tgname);
      v_restore := array_append(v_restore, format('ALTER TABLE public.time_tasks ENABLE%s TRIGGER %I',
        CASE v_trigger.tgenabled WHEN 'A' THEN ' ALWAYS' WHEN 'R' THEN ' REPLICA' ELSE '' END, v_trigger.tgname));
    END LOOP;
    WITH numbered AS (
      SELECT t.id, row_number() OVER (PARTITION BY t.team_id ORDER BY t.created_at, t.id) AS number,
        s.id AS state_id
      FROM public.time_tasks t
      LEFT JOIN public.time_workflow_states s ON s.workspace_id = t.workspace_id AND s.team_id = t.team_id
        AND s.is_type_default AND s.type = CASE WHEN t.completed_at IS NULL THEN 'unstarted' ELSE 'completed' END
    )
    UPDATE public.time_tasks t SET number = n.number, state_id = n.state_id,
      created_by = NULL, updated_by = NULL, creator_member_id = NULL, started_at = NULL, canceled_at = NULL, revision = 1
    FROM numbered n WHERE t.id = n.id;
    FOREACH v_sql IN ARRAY v_restore LOOP EXECUTE v_sql; END LOOP;
  END IF;

  IF EXISTS (SELECT FROM public.time_tasks WHERE state_id IS NULL OR number IS NULL) THEN
    RAISE check_violation USING MESSAGE = 'Seed the default workflow states before migrating existing tasks';
  END IF;
  ALTER TABLE public.time_tasks ALTER number SET NOT NULL, ALTER state_id SET NOT NULL;
  FOR v_constraint IN SELECT * FROM (VALUES
    ('time_tasks_workspace_key', 'UNIQUE (workspace_id, id)'),
    ('time_tasks_team_key', 'UNIQUE (workspace_id, team_id, id)'),
    ('time_tasks_team_number_key', 'UNIQUE (team_id, number)'),
    ('time_tasks_scope_fk', 'FOREIGN KEY (workspace_id, team_id) REFERENCES public.time_teams(workspace_id,id)'),
    ('time_tasks_state_fk', 'FOREIGN KEY (workspace_id,team_id,state_id) REFERENCES public.time_workflow_states(workspace_id,team_id,id)'),
    ('time_tasks_project_fk', 'FOREIGN KEY (workspace_id,project_id) REFERENCES public.time_projects(workspace_id,id) ON DELETE RESTRICT'),
    ('time_tasks_direction_fk', 'FOREIGN KEY (workspace_id,project_id,direction_id)
      REFERENCES public.time_directions(workspace_id,project_id,id) ON DELETE RESTRICT DEFERRABLE INITIALLY IMMEDIATE'),
    ('time_tasks_creator_fk', 'FOREIGN KEY (workspace_id,creator_member_id) REFERENCES public.time_members(workspace_id,id)'),
    ('time_tasks_author_fk', 'FOREIGN KEY (workspace_id,created_by) REFERENCES public.time_members(workspace_id,id)'),
    ('time_tasks_editor_fk', 'FOREIGN KEY (workspace_id,updated_by) REFERENCES public.time_members(workspace_id,id)'),
    ('time_tasks_title_valid', 'CHECK (title ~ ''[^[:space:]]'' AND char_length(title) <= 500)'),
    ('time_tasks_number_valid', 'CHECK (number > 0)'),
    ('time_tasks_revision_valid', 'CHECK (revision > 0)'),
    ('time_tasks_direction_requires_project', 'CHECK (direction_id IS NULL OR project_id IS NOT NULL)'),
    ('time_tasks_terminal_timestamps', 'CHECK (completed_at IS NULL OR canceled_at IS NULL)')
  ) AS definitions(name, definition)
  LOOP
    IF NOT EXISTS (SELECT FROM pg_constraint WHERE conrelid = 'public.time_tasks'::regclass AND conname = v_constraint.name) THEN
      EXECUTE format('ALTER TABLE public.time_tasks ADD CONSTRAINT %I %s', v_constraint.name, v_constraint.definition);
    END IF;
  END LOOP;

  CREATE TABLE IF NOT EXISTS public.time_task_identifiers (
    workspace_id uuid NOT NULL,
    team_id uuid NOT NULL,
    number integer NOT NULL CHECK (number > 0),
    task_id uuid NOT NULL,
    identifier text NOT NULL CHECK (identifier ~ '^[A-Z]{2,5}-[1-9][0-9]*$'),
    is_current boolean NOT NULL DEFAULT true,
    created_at timestamptz NOT NULL DEFAULT now(),
    PRIMARY KEY (team_id,number),
    UNIQUE (workspace_id,identifier),
    FOREIGN KEY (workspace_id,team_id) REFERENCES public.time_teams(workspace_id,id),
    FOREIGN KEY (workspace_id,task_id) REFERENCES public.time_tasks(workspace_id,id) ON DELETE CASCADE
  );
  CREATE UNIQUE INDEX IF NOT EXISTS time_task_one_current_identifier ON public.time_task_identifiers(task_id) WHERE is_current;
  CREATE INDEX IF NOT EXISTS time_task_identifiers_by_task ON public.time_task_identifiers(task_id);
  CREATE INDEX IF NOT EXISTS time_tasks_project_order ON public.time_tasks(project_id,direction_id,sort_order,id);
  CREATE INDEX IF NOT EXISTS time_tasks_state ON public.time_tasks(state_id);
  CREATE INDEX IF NOT EXISTS time_tasks_trash ON public.time_tasks(workspace_id,team_id,deleted_at) WHERE deleted_at IS NOT NULL;

  INSERT INTO public.time_task_identifiers (workspace_id,team_id,number,task_id,identifier,created_at)
  SELECT t.workspace_id,t.team_id,t.number,t.id,g.key || '-' || t.number,t.created_at
  FROM public.time_tasks t JOIN public.time_teams g ON g.id = t.team_id
  ON CONFLICT (team_id,number) DO NOTHING;
  UPDATE public.time_teams g SET next_task_number = n.next_number
  FROM (SELECT team_id,max(number) + 1 AS next_number FROM public.time_task_identifiers GROUP BY team_id) n
  WHERE g.id = n.team_id AND g.next_task_number < n.next_number;

  ALTER TABLE public.time_tasks ENABLE ROW LEVEL SECURITY;
  ALTER TABLE public.time_task_identifiers ENABLE ROW LEVEL SECURITY;
  -- The M3 scoped read policy, column grants and C1 catalog guard survive
  -- until deploy replaces the policies and guard in their normal phases.
  REVOKE ALL ON public.time_tasks, public.time_task_identifiers FROM PUBLIC, anon, service_role;
  REVOKE INSERT, UPDATE, DELETE, TRUNCATE, REFERENCES, TRIGGER, MAINTAIN
    ON public.time_tasks, public.time_task_identifiers FROM authenticated;

  INSERT INTO public.time_event_types
    (code,entity_type,owner_section,category,i18n_key,template_ru,template_en)
  SELECT code,'task','S3',category,i18n_key,template_ru,template_en FROM (VALUES
    ('task.created','create','time.activity.taskCreated','Создана задача «{title}»','Created task “{title}”'),
    ('task.updated','update','time.activity.taskUpdated','Обновлена задача «{title}»','Updated task “{title}”'),
    ('task.state_type_changed','state','time.activity.taskStateChanged','Изменён статус задачи «{title}»','Changed status of task “{title}”'),
    ('task.moved','move','time.activity.taskMoved','Перемещена задача «{title}»','Moved task “{title}”'),
    ('task.trashed','trash','time.activity.taskTrashed','Задача «{title}» в корзине','Moved task “{title}” to trash'),
    ('task.restored','trash','time.activity.taskRestored','Задача «{title}» восстановлена','Restored task “{title}”')
  ) AS events(code,category,i18n_key,template_ru,template_en)
  WHERE NOT EXISTS (SELECT FROM public.time_event_types t WHERE t.code = events.code);
END;
$tasks$;
