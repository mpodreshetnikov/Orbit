CREATE TABLE public.time_recurrence_series (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  workspace_id uuid NOT NULL,
  team_id uuid NOT NULL,
  member_id uuid NOT NULL,
  kind text NOT NULL CHECK (kind IN ('task','meeting')),
  title text NOT NULL CHECK (title ~ '[^[:space:]]' AND char_length(title) <= 500),
  project_id uuid,
  direction_id uuid,
  time_mode text NOT NULL CHECK (time_mode IN ('timed','date_only','all_day')),
  start_time time,
  duration_minutes integer CHECK (duration_minutes BETWEEN 1 AND 1440),
  estimate_minutes integer CHECK (estimate_minutes BETWEEN 1 AND 14400),
  task_priority smallint NOT NULL DEFAULT 0 CHECK (task_priority BETWEEN 0 AND 4),
  priority_override smallint CHECK (priority_override BETWEEN 1 AND 4),
  location text CHECK (char_length(location) <= 2000),
  notes text CHECK (char_length(notes) <= 10000),
  task_defaults jsonb NOT NULL DEFAULT '{}' CHECK (jsonb_typeof(task_defaults) = 'object'),
  preset text NOT NULL CHECK (preset IN ('daily','weekdays','weekly','monthly','yearly','custom')),
  frequency text NOT NULL CHECK (frequency IN ('day','week','month','year')),
  interval integer NOT NULL CHECK (interval BETWEEN 1 AND 99),
  weekdays smallint[] NOT NULL CHECK (weekdays <@ '{1,2,3,4,5,6,7}'::smallint[]),
  monthly_pattern text CHECK (monthly_pattern IN ('day_of_month','weekday_ordinal')),
  month_ordinal smallint CHECK (month_ordinal BETWEEN 1 AND 5),
  end_kind text NOT NULL CHECK (end_kind IN ('never','on','after')),
  end_date date CHECK (isfinite(end_date)),
  end_count integer CHECK (end_count BETWEEN 1 AND 1000000),
  anchor_date date NOT NULL CHECK (isfinite(anchor_date)),
  time_zone text NOT NULL,
  enabled boolean NOT NULL DEFAULT true,
  materialized_through date,
  split_from_series_id uuid,
  deleted_at timestamptz,
  revision integer NOT NULL DEFAULT 1 CHECK (revision > 0),
  created_at timestamptz NOT NULL DEFAULT now(),
  updated_at timestamptz NOT NULL DEFAULT now(),
  created_by uuid NOT NULL,
  updated_by uuid NOT NULL,
  UNIQUE (workspace_id,id),
  FOREIGN KEY (workspace_id,team_id) REFERENCES public.time_teams(workspace_id,id),
  FOREIGN KEY (workspace_id,member_id) REFERENCES public.time_members(workspace_id,id),
  FOREIGN KEY (workspace_id,project_id) REFERENCES public.time_projects(workspace_id,id) ON DELETE SET NULL (project_id),
  FOREIGN KEY (workspace_id,project_id,direction_id) REFERENCES public.time_directions(workspace_id,project_id,id) ON DELETE SET NULL (direction_id),
  FOREIGN KEY (workspace_id,split_from_series_id) REFERENCES public.time_recurrence_series(workspace_id,id),
  FOREIGN KEY (workspace_id,created_by) REFERENCES public.time_members(workspace_id,id),
  FOREIGN KEY (workspace_id,updated_by) REFERENCES public.time_members(workspace_id,id),
  CHECK (direction_id IS NULL OR project_id IS NOT NULL),
  CHECK (kind = 'task' OR (project_id IS NULL AND direction_id IS NULL AND task_priority = 0 AND task_defaults = '{}')),
  CHECK (CASE time_mode WHEN 'timed' THEN start_time < '24:00' AND start_time IS NOT NULL AND duration_minutes IS NOT NULL
    ELSE start_time IS NULL AND duration_minutes IS NULL END),
  CHECK (time_mode = 'date_only' OR estimate_minutes IS NULL),
  CHECK ((end_kind = 'on') = (end_date IS NOT NULL) AND (end_kind = 'after') = (end_count IS NOT NULL)),
  CHECK (CASE WHEN frequency = 'week' THEN cardinality(weekdays) > 0 WHEN monthly_pattern = 'weekday_ordinal'
    THEN cardinality(weekdays) = 1 ELSE cardinality(weekdays) = 0 END),
  CHECK ((frequency = 'month') = (monthly_pattern IS NOT NULL)),
  CHECK ((month_ordinal IS NOT NULL) = (monthly_pattern IS NOT DISTINCT FROM 'weekday_ordinal'))
);
CREATE INDEX time_recurrences_owner ON public.time_recurrence_series(workspace_id,member_id,anchor_date,id);

CREATE TABLE public.time_recurrence_exceptions (
  workspace_id uuid NOT NULL,
  series_id uuid NOT NULL,
  occurrence_date date NOT NULL CHECK (isfinite(occurrence_date)),
  kind text NOT NULL CHECK (kind IN ('skip','replace')),
  replacement jsonb CHECK (jsonb_typeof(replacement) = 'object'),
  permanent boolean NOT NULL DEFAULT false,
  updated_at timestamptz NOT NULL DEFAULT now(),
  PRIMARY KEY (series_id,occurrence_date),
  FOREIGN KEY (workspace_id,series_id) REFERENCES public.time_recurrence_series(workspace_id,id)
);

CREATE TABLE public.time_recurrence_requests (
  workspace_id uuid NOT NULL,
  member_id uuid NOT NULL,
  request_id uuid NOT NULL,
  series_id uuid NOT NULL,
  payload_digest bytea NOT NULL,
  PRIMARY KEY (workspace_id,member_id,request_id),
  FOREIGN KEY (workspace_id,member_id) REFERENCES public.time_members(workspace_id,id),
  FOREIGN KEY (workspace_id,series_id) REFERENCES public.time_recurrence_series(workspace_id,id)
);

ALTER TABLE public.time_plans
  ADD COLUMN series_id uuid,
  ADD COLUMN occurrence_date date CHECK (isfinite(occurrence_date)),
  ADD COLUMN is_exception boolean NOT NULL DEFAULT false,
  ADD COLUMN hidden_by_series boolean NOT NULL DEFAULT false,
  ADD CONSTRAINT time_plans_series_fk FOREIGN KEY (workspace_id,series_id) REFERENCES public.time_recurrence_series(workspace_id,id),
  ADD CONSTRAINT time_plans_series_date UNIQUE (series_id,occurrence_date),
  ADD CONSTRAINT time_plans_series_binding CHECK ((series_id IS NULL) = (occurrence_date IS NULL)
    AND (series_id IS NOT NULL OR (NOT is_exception AND NOT hidden_by_series))),
  DROP CONSTRAINT time_plans_check,
  ADD CONSTRAINT time_plans_kind_binding CHECK (CASE kind
    WHEN 'task' THEN task_id IS NOT NULL OR (series_id IS NOT NULL AND title IS NOT NULL)
    ELSE task_id IS NULL AND title IS NOT NULL END);
CREATE INDEX time_plans_recurrence_tasks ON public.time_plans (series_id,plan_date)
  WHERE kind = 'task' AND task_id IS NULL AND deleted_at IS NULL AND completed_at IS NULL AND canceled_at IS NULL;

ALTER TABLE public.time_tasks
  ADD FOREIGN KEY (workspace_id,source_series_id) REFERENCES public.time_recurrence_series(workspace_id,id);

ALTER TABLE public.time_recurrence_series ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.time_recurrence_exceptions ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.time_recurrence_requests ENABLE ROW LEVEL SECURITY;
REVOKE ALL ON public.time_recurrence_series,public.time_recurrence_exceptions,public.time_recurrence_requests
  FROM PUBLIC,anon,authenticated,service_role;

INSERT INTO public.time_event_types
  (code,entity_type,owner_section,category,i18n_key,template_ru,template_en)
SELECT 'series.' || code,'series','S4',category,'time.activity.series' || initcap(code),template_ru,template_en
FROM (VALUES
  ('created','create','Создана серия «{title}»','Created series “{title}”'),
  ('updated','update','Изменена серия «{title}»','Updated series “{title}”'),
  ('paused','state','Серия «{title}» приостановлена','Paused series “{title}”'),
  ('trashed','trash','Серия «{title}» перемещена в корзину','Moved series “{title}” to trash'),
  ('restored','trash','Серия «{title}» восстановлена','Restored series “{title}”'),
  ('materialized','system','Созданы слоты серии «{title}»','Created slots for series “{title}”')
) AS events(code,category,template_ru,template_en);
