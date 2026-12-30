CREATE EXTENSION IF NOT EXISTS btree_gist WITH SCHEMA extensions;

CREATE TABLE public.time_work_sessions (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  workspace_id uuid NOT NULL,
  member_id uuid NOT NULL,
  task_id uuid,
  plan_id uuid,
  plan_snapshot jsonb CHECK (jsonb_typeof(plan_snapshot) = 'object'),
  title text CHECK (char_length(title) <= 500),
  note text CHECK (char_length(note) <= 1000),
  source text NOT NULL CHECK (source IN ('timer','manual','from_plan')),
  parallel_group_id uuid,
  is_unplanned boolean NOT NULL,
  started_at timestamptz NOT NULL CHECK (isfinite(started_at)),
  finished_at timestamptz CHECK (isfinite(finished_at) AND finished_at >= started_at),
  origin_draft_id uuid,
  deleted_at timestamptz,
  revision integer NOT NULL DEFAULT 1 CHECK (revision > 0),
  created_at timestamptz NOT NULL DEFAULT now(),
  updated_at timestamptz NOT NULL DEFAULT now(),
  created_by uuid,
  updated_by uuid,
  UNIQUE (workspace_id,member_id,id),
  FOREIGN KEY (workspace_id,member_id) REFERENCES public.time_members(workspace_id,id),
  FOREIGN KEY (workspace_id,created_by) REFERENCES public.time_members(workspace_id,id),
  FOREIGN KEY (workspace_id,updated_by) REFERENCES public.time_members(workspace_id,id),
  FOREIGN KEY (workspace_id,task_id) REFERENCES public.time_tasks(workspace_id,id) ON DELETE SET NULL (task_id),
  FOREIGN KEY (plan_id) REFERENCES public.time_plans(id) ON DELETE SET NULL,
  CHECK (source = 'timer' OR finished_at IS NOT NULL),
  CHECK (source <> 'timer' OR parallel_group_id IS NOT NULL),
  CHECK (deleted_at IS NULL OR finished_at IS NOT NULL),
  CHECK (plan_id IS NULL OR plan_snapshot IS NOT NULL)
);
CREATE UNIQUE INDEX time_work_active_task ON public.time_work_sessions (member_id,task_id)
  WHERE task_id IS NOT NULL AND finished_at IS NULL AND deleted_at IS NULL;
CREATE UNIQUE INDEX time_work_actual_from_plan ON public.time_work_sessions (plan_id)
  WHERE source = 'from_plan' AND plan_id IS NOT NULL;
CREATE INDEX time_work_sessions_by_member ON public.time_work_sessions (member_id,started_at,id);
CREATE INDEX time_work_sessions_active_group ON public.time_work_sessions (member_id,parallel_group_id) WHERE finished_at IS NULL;
CREATE INDEX time_work_sessions_by_task ON public.time_work_sessions (task_id) WHERE task_id IS NOT NULL;

CREATE TABLE public.time_work_intervals (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  workspace_id uuid NOT NULL,
  member_id uuid NOT NULL,
  session_id uuid NOT NULL,
  source text NOT NULL CHECK (source IN ('timer','manual','from_plan')),
  parallel_group_id uuid,
  start_at timestamptz NOT NULL CHECK (isfinite(start_at) AND start_at = date_trunc('second',start_at)),
  end_at timestamptz CHECK (isfinite(end_at) AND end_at = date_trunc('second',end_at)
    AND end_at > start_at AND end_at <= start_at + interval '24 hours'),
  tz text NOT NULL,
  closed_reason text CHECK (closed_reason IN ('user','switch','pause','stop','task_closed','auto_cap')),
  needs_review boolean NOT NULL DEFAULT false,
  is_edited boolean NOT NULL DEFAULT false,
  is_time_approximate boolean NOT NULL DEFAULT false,
  team_id_snapshot uuid,
  team_name_snapshot text,
  project_id_snapshot uuid,
  project_name_snapshot text,
  direction_id_snapshot uuid,
  direction_name_snapshot text,
  task_id_snapshot uuid,
  task_title_snapshot text,
  task_identifier_snapshot text,
  deleted_at timestamptz,
  hidden_by_session boolean NOT NULL DEFAULT false,
  revision integer NOT NULL DEFAULT 1 CHECK (revision > 0),
  created_at timestamptz NOT NULL DEFAULT now(),
  updated_at timestamptz NOT NULL DEFAULT now(),
  created_by uuid,
  updated_by uuid,
  FOREIGN KEY (workspace_id,member_id,session_id) REFERENCES public.time_work_sessions(workspace_id,member_id,id) ON DELETE CASCADE,
  FOREIGN KEY (workspace_id,created_by) REFERENCES public.time_members(workspace_id,id),
  FOREIGN KEY (workspace_id,updated_by) REFERENCES public.time_members(workspace_id,id),
  CHECK (source = 'timer' OR end_at IS NOT NULL),
  CHECK (source <> 'manual' OR end_at >= start_at + interval '1 minute'),
  CHECK (source = 'from_plan' OR NOT is_time_approximate),
  CHECK ((end_at IS NULL) = (closed_reason IS NULL)),
  CHECK (NOT hidden_by_session OR deleted_at IS NOT NULL),
  CONSTRAINT time_work_no_overlap EXCLUDE USING gist (
    member_id extensions.gist_uuid_ops WITH =, tstzrange(start_at,end_at,'[)') WITH &&,
    (coalesce(parallel_group_id,id)) extensions.gist_uuid_ops WITH <>
  ) WHERE (deleted_at IS NULL AND source <> 'from_plan')
);
CREATE INDEX time_work_intervals_by_session ON public.time_work_intervals (session_id,start_at,id);
CREATE UNIQUE INDEX time_work_one_open_interval ON public.time_work_intervals (session_id) WHERE end_at IS NULL AND deleted_at IS NULL;
CREATE INDEX time_work_intervals_by_member ON public.time_work_intervals (member_id,start_at) WHERE deleted_at IS NULL;
CREATE INDEX time_work_intervals_by_team ON public.time_work_intervals (team_id_snapshot,start_at) WHERE deleted_at IS NULL;
CREATE INDEX time_work_intervals_by_project ON public.time_work_intervals (project_id_snapshot,start_at) WHERE deleted_at IS NULL;
CREATE INDEX time_work_intervals_by_task ON public.time_work_intervals (task_id_snapshot,start_at) WHERE deleted_at IS NULL;
CREATE INDEX time_work_review ON public.time_work_intervals (member_id,start_at) WHERE needs_review AND deleted_at IS NULL;

CREATE TABLE public.time_timer_state (
  member_id uuid PRIMARY KEY,
  workspace_id uuid NOT NULL,
  parallel_group_id uuid NOT NULL,
  primary_session_id uuid NOT NULL,
  status text NOT NULL CHECK (status IN ('running','paused')),
  status_changed_at timestamptz NOT NULL,
  revision integer NOT NULL DEFAULT 1 CHECK (revision > 0),
  last_device_id text CHECK (char_length(last_device_id) <= 200),
  updated_at timestamptz NOT NULL DEFAULT now(),
  FOREIGN KEY (workspace_id,member_id) REFERENCES public.time_members(workspace_id,id),
  FOREIGN KEY (workspace_id,member_id,primary_session_id) REFERENCES public.time_work_sessions(workspace_id,member_id,id)
);

CREATE TABLE public.time_focus_events (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  workspace_id uuid NOT NULL,
  member_id uuid NOT NULL,
  parallel_group_id uuid NOT NULL,
  session_id uuid REFERENCES public.time_work_sessions(id) ON DELETE SET NULL,
  task_id uuid,
  kind text NOT NULL CHECK (kind IN ('start','pause','resume','stop','switch','parallel_add','parallel_remove','auto_stop')),
  at timestamptz NOT NULL,
  device_id text CHECK (char_length(device_id) <= 200),
  FOREIGN KEY (workspace_id,member_id) REFERENCES public.time_members(workspace_id,id),
  FOREIGN KEY (workspace_id,task_id) REFERENCES public.time_tasks(workspace_id,id) ON DELETE SET NULL (task_id)
);
CREATE INDEX time_focus_events_by_member ON public.time_focus_events (member_id,at,id);

CREATE TABLE public.time_tracking_requests (
  workspace_id uuid NOT NULL,
  member_id uuid NOT NULL,
  domain text NOT NULL CHECK (domain IN ('manual','timer')),
  request_id uuid NOT NULL,
  payload_digest bytea NOT NULL,
  entity_id uuid,
  PRIMARY KEY (workspace_id,member_id,domain,request_id),
  FOREIGN KEY (workspace_id,member_id) REFERENCES public.time_members(workspace_id,id)
);

ALTER TABLE public.time_work_sessions ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.time_work_intervals ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.time_timer_state ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.time_focus_events ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.time_tracking_requests ENABLE ROW LEVEL SECURITY;
REVOKE ALL ON public.time_work_sessions,public.time_work_intervals,public.time_timer_state,
  public.time_focus_events,public.time_tracking_requests FROM PUBLIC,anon,authenticated,service_role;

INSERT INTO public.time_event_types
  (code,entity_type,owner_section,category,i18n_key,template_ru,template_en)
SELECT entity || '.' || event,entity,'S5',category,'time.activity.' || entity || initcap(event),template_ru,template_en
FROM (VALUES
  ('session','created','create','Записано время «{title}»','Recorded time “{title}”'),
  ('session','updated','update','Изменена запись «{title}»','Updated time entry “{title}”'),
  ('session','reassigned','update','Изменена задача записи «{title}»','Reassigned time entry “{title}”'),
  ('session','trashed','trash','Удалена запись «{title}»','Trashed time entry “{title}”'),
  ('session','restored','trash','Восстановлена запись «{title}»','Restored time entry “{title}”'),
  ('session','purged','trash','Запись «{title}» удалена навсегда','Permanently deleted time entry “{title}”'),
  ('interval','created','create','Добавлен интервал «{title}»','Added interval “{title}”'),
  ('interval','updated','update','Изменён интервал «{title}»','Updated interval “{title}”'),
  ('interval','trashed','trash','Удалён интервал «{title}»','Trashed interval “{title}”'),
  ('interval','restored','trash','Восстановлен интервал «{title}»','Restored interval “{title}”'),
  ('interval','purged','trash','Интервал «{title}» удалён навсегда','Permanently deleted interval “{title}”')
) AS events(entity,event,category,template_ru,template_en);
