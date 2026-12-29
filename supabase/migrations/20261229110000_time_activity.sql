-- Global, migration-owned vocabulary. Producers register their codes and
-- localized templates before emitting them, with a real undo handler if needed.
CREATE TABLE public.time_event_types (
  code text PRIMARY KEY CHECK (code ~ '^[a-z][a-z_]*[.][a-z][a-z_]*$'),
  entity_type text NOT NULL CHECK (entity_type ~ '^[a-z][a-z_]*$'),
  owner_section text NOT NULL CHECK (owner_section ~ '^S[1-8]$'),
  category text NOT NULL CHECK (category IN
    ('create','update','state','move','trash','collab','time','system','access')),
  undoable boolean NOT NULL DEFAULT false,
  undo_handler text CHECK (btrim(undo_handler) <> ''),
  quiet_in_grace boolean NOT NULL DEFAULT false,
  visibility_class text NOT NULL DEFAULT 'entity'
    CHECK (visibility_class IN ('entity','subject','actor_admin')),
  notify_types text[] NOT NULL DEFAULT '{}',
  i18n_key text NOT NULL UNIQUE CHECK (btrim(i18n_key) <> ''),
  template_ru text NOT NULL CHECK (btrim(template_ru) <> ''),
  template_en text NOT NULL CHECK (btrim(template_en) <> ''),
  aliases text[] NOT NULL DEFAULT '{}',
  CHECK (undoable = (undo_handler IS NOT NULL)),
  UNIQUE (code, entity_type)
);

-- These records have no inverse. An actual catalog transfer is one event
-- for the original TIME team. Bootstrapping an empty family emits nothing.
INSERT INTO public.time_event_types
  (code, entity_type, owner_section, category, i18n_key, template_ru, template_en)
VALUES
  ('system.migrated','team','S7','system','time.activity.migrated','Данные перенесены','Data migrated'),
  ('project.purged','project','S2','trash','time.activity.projectPurged',
    'Проект «{title}» удалён навсегда','Permanently deleted project “{title}”'),
  ('direction.purged','direction','S3','trash','time.activity.directionPurged',
    'Направление «{title}» удалено навсегда','Permanently deleted direction “{title}”'),
  ('task.purged','task','S3','trash','time.activity.taskPurged',
    'Задача «{title}» удалена навсегда','Permanently deleted task “{title}”');

CREATE TABLE public.time_activity (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  seq bigint GENERATED ALWAYS AS IDENTITY UNIQUE,
  workspace_id uuid NOT NULL REFERENCES public.time_workspaces(id),
  team_id uuid,
  occurred_at timestamptz NOT NULL DEFAULT statement_timestamp(),
  entity_type text NOT NULL,
  entity_id uuid NOT NULL,
  event_type text NOT NULL,
  actor_kind text NOT NULL CHECK (actor_kind IN ('human','agent','system')),
  actor_member_id uuid,
  confirmed_by_member_id uuid,
  system_reason text CHECK (btrim(system_reason) <> ''),
  via text NOT NULL CHECK (via IN ('web','mcp','system','calendar_sync','migration','allowlist_sync','db')),
  draft_id uuid,
  agent_session_id uuid,
  group_id uuid NOT NULL DEFAULT gen_random_uuid(),
  group_kind text NOT NULL DEFAULT 'single'
    CHECK (group_kind IN ('single','bulk','cascade','draft_apply','system_run','undo')),
  changes jsonb NOT NULL DEFAULT '[]' CHECK (jsonb_typeof(changes) = 'array'),
  context jsonb NOT NULL DEFAULT '{}' CHECK (jsonb_typeof(context) = 'object'),
  revision_after integer CHECK (revision_after > 0),
  quiet boolean NOT NULL DEFAULT false,
  is_undo boolean NOT NULL DEFAULT false,
  undo_of_id uuid UNIQUE,
  redacted_at timestamptz,
  UNIQUE (workspace_id, id),
  FOREIGN KEY (workspace_id, team_id) REFERENCES public.time_teams(workspace_id, id),
  FOREIGN KEY (workspace_id, actor_member_id) REFERENCES public.time_members(workspace_id, id),
  FOREIGN KEY (workspace_id, confirmed_by_member_id) REFERENCES public.time_members(workspace_id, id),
  FOREIGN KEY (workspace_id, undo_of_id) REFERENCES public.time_activity(workspace_id, id),
  FOREIGN KEY (event_type, entity_type) REFERENCES public.time_event_types(code, entity_type),
  CHECK (is_undo = (undo_of_id IS NOT NULL) AND is_undo = (group_kind = 'undo')),
  CHECK (CASE actor_kind
    WHEN 'human' THEN actor_member_id IS NOT NULL AND confirmed_by_member_id IS NULL
      AND draft_id IS NULL AND agent_session_id IS NULL AND system_reason IS NULL AND via = 'web'
    WHEN 'agent' THEN actor_member_id IS NOT NULL AND confirmed_by_member_id IS NOT NULL
      AND draft_id IS NOT NULL AND system_reason IS NULL AND via IN ('web','mcp')
    WHEN 'system' THEN actor_member_id IS NULL AND confirmed_by_member_id IS NULL
      AND draft_id IS NULL AND agent_session_id IS NULL AND system_reason IS NOT NULL
      AND via IN ('system','calendar_sync','migration','allowlist_sync','db')
  END),
  CHECK (event_type <> 'system.migrated' OR (
    team_id IS NOT NULL AND team_id = entity_id AND entity_type = 'team'
    AND actor_kind = 'system' AND via = 'migration' AND system_reason = 'migration'
    AND group_kind = 'system_run' AND context = '{}' AND changes = '[]'
  ))
);
CREATE UNIQUE INDEX time_one_catalog_migration ON public.time_activity(workspace_id)
  WHERE event_type = 'system.migrated';
CREATE INDEX time_entity_feed ON public.time_activity(entity_type, entity_id, seq DESC);
CREATE INDEX time_workspace_feed ON public.time_activity(workspace_id, seq DESC);
CREATE INDEX time_actor_feed ON public.time_activity(actor_member_id, seq DESC);
CREATE INDEX time_activity_group ON public.time_activity(group_id);
CREATE INDEX time_agent_feed ON public.time_activity(actor_kind, seq DESC) WHERE actor_kind = 'agent';

-- A reader processes pending rows with FOR UPDATE SKIP LOCKED. A cursor
-- over seq would skip late commits. The queue contains no copies of content.
CREATE TABLE public.time_activity_outbox (
  activity_id uuid PRIMARY KEY,
  workspace_id uuid NOT NULL,
  enqueued_at timestamptz NOT NULL DEFAULT statement_timestamp(),
  processed_at timestamptz,
  attempts integer NOT NULL DEFAULT 0 CHECK (attempts >= 0),
  last_error text,
  FOREIGN KEY (workspace_id, activity_id) REFERENCES public.time_activity(workspace_id, id)
);
CREATE INDEX time_activity_pending ON public.time_activity_outbox(enqueued_at, activity_id)
  WHERE processed_at IS NULL;

ALTER TABLE public.time_event_types ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.time_activity ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.time_activity_outbox ENABLE ROW LEVEL SECURITY;
REVOKE ALL ON public.time_event_types, public.time_activity, public.time_activity_outbox
  FROM PUBLIC, anon, authenticated, service_role;
REVOKE ALL ON SEQUENCE public.time_activity_seq_seq FROM PUBLIC, anon, authenticated, service_role;
