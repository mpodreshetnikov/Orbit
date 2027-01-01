CREATE TABLE IF NOT EXISTS public.time_task_completions (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  workspace_id uuid NOT NULL REFERENCES public.time_workspaces(id) ON DELETE CASCADE,
  team_id uuid NOT NULL,
  actor_member_id uuid NOT NULL,
  root_task_id uuid NOT NULL,
  mode text NOT NULL CHECK (mode IN ('parent','all')),
  phase text NOT NULL DEFAULT 'applying' CHECK (phase IN ('applying','completed','undoing','undone')),
  undo_group_id uuid UNIQUE,
  created_at timestamptz NOT NULL DEFAULT now(),
  FOREIGN KEY (workspace_id,team_id) REFERENCES public.time_teams(workspace_id,id),
  FOREIGN KEY (workspace_id,actor_member_id) REFERENCES public.time_members(workspace_id,id)
);

-- Keep the receipt on a later purge so undo reports a stale action. Task
-- and state identities are snapshots, independent of subsequent changes.
CREATE TABLE IF NOT EXISTS public.time_task_completion_entries (
  completion_id uuid NOT NULL REFERENCES public.time_task_completions(id) ON DELETE CASCADE,
  task_id uuid NOT NULL,
  before_state_id uuid NOT NULL,
  target_state_id uuid,
  before_started_at timestamptz,
  before_completed_at timestamptz,
  before_canceled_at timestamptz,
  expected_revision integer NOT NULL CHECK (expected_revision > 0),
  event_id uuid,
  PRIMARY KEY (completion_id,task_id)
);
ALTER TABLE public.time_task_completion_entries DROP CONSTRAINT IF EXISTS time_task_completion_entries_event_id_fkey;
CREATE INDEX IF NOT EXISTS time_task_completion_entries_by_task ON public.time_task_completion_entries(task_id);
ALTER TABLE public.time_task_completion_entries ADD COLUMN IF NOT EXISTS in_root_family boolean NOT NULL DEFAULT true;

ALTER TABLE public.time_task_completions ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.time_task_completion_entries ENABLE ROW LEVEL SECURITY;
REVOKE ALL ON public.time_task_completions,public.time_task_completion_entries FROM PUBLIC,anon,authenticated,service_role;

UPDATE public.time_event_types SET undoable = true,undo_handler = 'time_undo_task_completion'
WHERE code = 'task.state_type_changed' AND NOT undoable;
