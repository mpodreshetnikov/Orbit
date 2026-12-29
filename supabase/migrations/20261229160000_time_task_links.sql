CREATE TABLE IF NOT EXISTS public.time_labels (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  workspace_id uuid NOT NULL REFERENCES public.time_workspaces(id) ON DELETE CASCADE,
  team_id uuid,
  parent_label_id uuid,
  name text NOT NULL CHECK (name ~ '[^[:space:]]' AND char_length(name) <= 200),
  color text NOT NULL CHECK (color ~ '^#[0-9A-Fa-f]{6}$'),
  is_group boolean NOT NULL DEFAULT false,
  archived_at timestamptz,
  revision integer NOT NULL DEFAULT 1 CHECK (revision > 0),
  created_at timestamptz NOT NULL DEFAULT now(),
  updated_at timestamptz NOT NULL DEFAULT now(),
  created_by uuid,
  updated_by uuid,
  UNIQUE (workspace_id,id),
  FOREIGN KEY (workspace_id,team_id) REFERENCES public.time_teams(workspace_id,id),
  FOREIGN KEY (workspace_id,parent_label_id) REFERENCES public.time_labels(workspace_id,id) ON DELETE CASCADE,
  FOREIGN KEY (workspace_id,created_by) REFERENCES public.time_members(workspace_id,id),
  FOREIGN KEY (workspace_id,updated_by) REFERENCES public.time_members(workspace_id,id),
  CHECK (NOT is_group OR parent_label_id IS NULL)
);
CREATE UNIQUE INDEX IF NOT EXISTS time_labels_scope_name
  ON public.time_labels(workspace_id,team_id,parent_label_id,lower(btrim(name))) NULLS NOT DISTINCT;
CREATE INDEX IF NOT EXISTS time_labels_parent ON public.time_labels(parent_label_id);

CREATE TABLE IF NOT EXISTS public.time_task_labels (
  workspace_id uuid NOT NULL,
  task_id uuid NOT NULL,
  label_id uuid NOT NULL,
  parent_label_id uuid,
  created_at timestamptz NOT NULL DEFAULT now(),
  created_by uuid,
  PRIMARY KEY (task_id,label_id),
  UNIQUE (task_id,parent_label_id),
  FOREIGN KEY (workspace_id,task_id) REFERENCES public.time_tasks(workspace_id,id) ON DELETE CASCADE,
  FOREIGN KEY (workspace_id,label_id) REFERENCES public.time_labels(workspace_id,id) ON DELETE CASCADE,
  FOREIGN KEY (workspace_id,created_by) REFERENCES public.time_members(workspace_id,id)
);
CREATE INDEX IF NOT EXISTS time_task_labels_by_label ON public.time_task_labels(label_id);

CREATE TABLE IF NOT EXISTS public.time_task_relations (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  workspace_id uuid NOT NULL,
  task_id uuid NOT NULL,
  related_task_id uuid NOT NULL,
  type text NOT NULL CHECK (type IN ('blocks','related','duplicate')),
  created_at timestamptz NOT NULL DEFAULT now(),
  updated_at timestamptz NOT NULL DEFAULT now(),
  created_by uuid,
  updated_by uuid,
  UNIQUE (task_id,related_task_id,type),
  FOREIGN KEY (workspace_id,task_id) REFERENCES public.time_tasks(workspace_id,id) ON DELETE CASCADE,
  FOREIGN KEY (workspace_id,related_task_id) REFERENCES public.time_tasks(workspace_id,id) ON DELETE CASCADE,
  FOREIGN KEY (workspace_id,created_by) REFERENCES public.time_members(workspace_id,id),
  FOREIGN KEY (workspace_id,updated_by) REFERENCES public.time_members(workspace_id,id),
  CHECK (task_id <> related_task_id),
  CHECK (type <> 'related' OR task_id < related_task_id)
);
CREATE UNIQUE INDEX IF NOT EXISTS time_task_one_duplicate ON public.time_task_relations(task_id) WHERE type = 'duplicate';
CREATE INDEX IF NOT EXISTS time_task_relations_incoming ON public.time_task_relations(related_task_id,type);

-- Updating this private row serializes graph writes even under repeatable
-- read, where a plain row lock would still leave the old graph snapshot.
CREATE TABLE IF NOT EXISTS public.time_task_relation_locks (
  workspace_id uuid PRIMARY KEY REFERENCES public.time_workspaces(id) ON DELETE CASCADE
);

-- Transactional permission for the one system state reset caused when an
-- original task is purged. Client and service roles cannot forge the row.
CREATE TABLE IF NOT EXISTS public.time_task_duplicate_resets (
  task_id uuid PRIMARY KEY,
  workspace_id uuid NOT NULL,
  state_id uuid NOT NULL
);

CREATE TABLE IF NOT EXISTS public.time_task_label_detachments (
  task_id uuid PRIMARY KEY,
  workspace_id uuid NOT NULL
);

CREATE TABLE IF NOT EXISTS public.time_task_activity_contexts (
  task_id uuid PRIMARY KEY,
  group_id uuid NOT NULL,
  group_kind text NOT NULL CHECK (group_kind IN ('single','bulk','undo')),
  undo_of_id uuid,
  CHECK ((group_kind = 'undo') = (undo_of_id IS NOT NULL))
);
ALTER TABLE public.time_task_activity_contexts DROP CONSTRAINT IF EXISTS time_task_activity_contexts_undo_of_id_fkey;

ALTER TABLE public.time_labels ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.time_task_labels ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.time_task_relations ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.time_task_relation_locks ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.time_task_duplicate_resets ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.time_task_label_detachments ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.time_task_activity_contexts ENABLE ROW LEVEL SECURITY;
REVOKE ALL ON public.time_task_relation_locks,public.time_task_duplicate_resets,public.time_task_label_detachments
  FROM PUBLIC,anon,authenticated,service_role;
REVOKE ALL ON public.time_task_activity_contexts FROM PUBLIC,anon,authenticated,service_role;
REVOKE ALL ON public.time_labels,public.time_task_labels,public.time_task_relations FROM PUBLIC,anon,service_role;
REVOKE INSERT,UPDATE,DELETE,TRUNCATE,REFERENCES,TRIGGER,MAINTAIN
  ON public.time_labels,public.time_task_labels,public.time_task_relations FROM authenticated;

-- Protect relation activity before the function/trigger deploy starts on
-- an already live D1 database. A fresh database gets this policy on deploy.
DO $activity$
BEGIN
  IF EXISTS (SELECT FROM pg_policy WHERE polrelid = 'public.time_activity'::regclass AND polname = 'time_activity_task_read') THEN
    ALTER POLICY time_activity_task_read ON public.time_activity
      USING (entity_type = 'task' AND (SELECT public.time_is_team_member(team_id))
        AND (SELECT public.time_can_read_task(entity_id)) AND (
          NOT context ? 'related_task_id' OR (
            EXISTS (SELECT FROM public.time_tasks t WHERE t.id = entity_id AND t.deleted_at IS NULL)
            AND EXISTS (SELECT FROM public.time_tasks t WHERE t.deleted_at IS NULL AND t.id = CASE
              WHEN context->>'related_task_id' ~* '^[0-9a-f]{8}(-[0-9a-f]{4}){3}-[0-9a-f]{12}$'
              THEN (context->>'related_task_id')::uuid END))));
  END IF;
END;
$activity$;

INSERT INTO public.time_event_types
  (code,entity_type,owner_section,category,i18n_key,template_ru,template_en)
SELECT code,'label','S3',category,i18n_key,template_ru,template_en FROM (VALUES
  ('label.created','create','time.activity.labelCreated','Создана метка «{title}»','Created label “{title}”'),
  ('label.updated','update','time.activity.labelUpdated','Обновлена метка «{title}»','Updated label “{title}”'),
  ('label.archived','trash','time.activity.labelArchived','Метка «{title}» в архиве','Archived label “{title}”')
) AS events(code,category,i18n_key,template_ru,template_en)
WHERE NOT EXISTS (SELECT FROM public.time_event_types t WHERE t.code = events.code);
