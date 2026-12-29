DO $fields$
DECLARE
  v_constraint record;
BEGIN
  ALTER TABLE public.time_tasks
    ADD COLUMN IF NOT EXISTS description text CHECK (char_length(description) <= 65536),
    ADD COLUMN IF NOT EXISTS priority smallint NOT NULL DEFAULT 0 CHECK (priority BETWEEN 0 AND 4),
    ADD COLUMN IF NOT EXISTS estimate integer CHECK (estimate > 0),
    ADD COLUMN IF NOT EXISTS due_date date CHECK (isfinite(due_date)),
    ADD COLUMN IF NOT EXISTS assignee_member_id uuid,
    ADD COLUMN IF NOT EXISTS delegate_member_id uuid,
    ADD COLUMN IF NOT EXISTS parent_task_id uuid,
    ADD COLUMN IF NOT EXISTS archived_at timestamptz,
    ADD COLUMN IF NOT EXISTS color_index smallint CHECK (color_index BETWEEN 0 AND 4),
    ADD COLUMN IF NOT EXISTS is_unplanned boolean NOT NULL DEFAULT false,
    ADD COLUMN IF NOT EXISTS unplanned_on date,
    ADD COLUMN IF NOT EXISTS source_series_id uuid;

  FOR v_constraint IN SELECT * FROM (VALUES
    ('time_tasks_assignee_fk', 'FOREIGN KEY (workspace_id,assignee_member_id) REFERENCES public.time_members(workspace_id,id)'),
    ('time_tasks_delegate_fk', 'FOREIGN KEY (workspace_id,delegate_member_id) REFERENCES public.time_members(workspace_id,id)'),
    ('time_tasks_parent_fk', 'FOREIGN KEY (workspace_id,team_id,parent_task_id)
      REFERENCES public.time_tasks(workspace_id,team_id,id) DEFERRABLE INITIALLY DEFERRED'),
    ('time_tasks_parent_not_self', 'CHECK (parent_task_id IS DISTINCT FROM id)'),
    ('time_tasks_finite_order', 'CHECK (sort_order NOT IN (''NaN''::numeric,''Infinity''::numeric,''-Infinity''::numeric))')
  ) AS definitions(name, definition)
  LOOP
    IF NOT EXISTS (SELECT FROM pg_constraint WHERE conrelid = 'public.time_tasks'::regclass AND conname = v_constraint.name) THEN
      EXECUTE format('ALTER TABLE public.time_tasks ADD CONSTRAINT %I %s', v_constraint.name, v_constraint.definition);
    END IF;
  END LOOP;

  CREATE INDEX IF NOT EXISTS time_tasks_parent ON public.time_tasks(parent_task_id);
  CREATE INDEX IF NOT EXISTS time_tasks_assignee ON public.time_tasks(assignee_member_id) WHERE assignee_member_id IS NOT NULL;

  -- Keep the receipt on purge so a late retry never recreates a deleted task.
  CREATE TABLE IF NOT EXISTS public.time_task_create_requests (
    workspace_id uuid NOT NULL REFERENCES public.time_workspaces(id) ON DELETE CASCADE,
    creator_member_id uuid NOT NULL,
    request_id uuid NOT NULL,
    task_id uuid NOT NULL,
    payload_digest bytea NOT NULL CHECK (octet_length(payload_digest) = 32),
    PRIMARY KEY (workspace_id,creator_member_id,request_id),
    FOREIGN KEY (workspace_id,creator_member_id) REFERENCES public.time_members(workspace_id,id)
  );
  ALTER TABLE public.time_task_create_requests ENABLE ROW LEVEL SECURITY;
  REVOKE ALL ON public.time_task_create_requests FROM PUBLIC, anon, authenticated, service_role;
END;
$fields$;
