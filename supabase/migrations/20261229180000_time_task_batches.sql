CREATE TABLE IF NOT EXISTS public.time_task_batches (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  workspace_id uuid NOT NULL REFERENCES public.time_workspaces(id) ON DELETE CASCADE,
  actor_member_id uuid NOT NULL,
  phase text NOT NULL DEFAULT 'applying' CHECK (phase IN ('applying','applied','undoing','undone')),
  created_at timestamptz NOT NULL DEFAULT clock_timestamp(),
  undo_group_id uuid UNIQUE,
  reorder_scope jsonb,
  sibling_ids uuid[],
  FOREIGN KEY (workspace_id,actor_member_id) REFERENCES public.time_members(workspace_id,id)
);
CREATE UNIQUE INDEX IF NOT EXISTS time_task_batch_active
  ON public.time_task_batches(workspace_id) WHERE phase = 'applying';

-- Keep only mutable fields affected by D5. IDs are snapshots without live
-- foreign keys so that later purge can be detected without retaining titles.
CREATE TABLE IF NOT EXISTS public.time_task_batch_entries (
  batch_id uuid NOT NULL REFERENCES public.time_task_batches(id) ON DELETE CASCADE,
  task_id uuid NOT NULL,
  before_revision integer NOT NULL,
  before_fields jsonb NOT NULL,
  before_labels uuid[] NOT NULL,
  expected_revision integer,
  PRIMARY KEY (batch_id,task_id)
);
CREATE TABLE IF NOT EXISTS public.time_task_batch_families (
  batch_id uuid NOT NULL REFERENCES public.time_task_batches(id) ON DELETE CASCADE,
  root_task_id uuid NOT NULL,
  expected_members uuid[],
  PRIMARY KEY (batch_id,root_task_id)
);
CREATE TABLE IF NOT EXISTS public.time_task_batch_labels (
  batch_id uuid NOT NULL REFERENCES public.time_task_batches(id) ON DELETE CASCADE,
  label_id uuid NOT NULL,
  expected_revision integer NOT NULL,
  PRIMARY KEY (batch_id,label_id)
);
CREATE TABLE IF NOT EXISTS public.time_task_batch_project_links (
  batch_id uuid NOT NULL REFERENCES public.time_task_batches(id) ON DELETE CASCADE,
  project_id uuid NOT NULL,
  team_id uuid NOT NULL,
  event_id uuid NOT NULL,
  expected_revision integer,
  PRIMARY KEY (batch_id,project_id,team_id)
);
CREATE INDEX IF NOT EXISTS time_task_batch_undoing
  ON public.time_task_batches(workspace_id) WHERE phase = 'undoing';

ALTER TABLE public.time_task_batches ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.time_task_batch_entries ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.time_task_batch_families ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.time_task_batch_labels ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.time_task_batch_project_links ENABLE ROW LEVEL SECURITY;
REVOKE ALL ON public.time_task_batches,public.time_task_batch_entries,public.time_task_batch_families,
  public.time_task_batch_labels,public.time_task_batch_project_links FROM PUBLIC,anon,authenticated,service_role;

-- These event types can now be linked as the original event of grouped undo.
UPDATE public.time_event_types SET undoable = true,undo_handler = 'time_undo_task_batch'
WHERE code IN ('task.updated','task.moved','task.trashed','task.restored','project.updated') AND NOT undoable;
