CREATE TABLE public.time_plans (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  workspace_id uuid NOT NULL,
  team_id uuid NOT NULL,
  member_id uuid NOT NULL,
  task_id uuid,
  kind text NOT NULL CHECK (kind IN ('task','meeting')),
  title text CHECK (title ~ '[^[:space:]]' AND char_length(title) <= 500),
  plan_date date NOT NULL CHECK (isfinite(plan_date)),
  time_zone text NOT NULL,
  time_mode text NOT NULL CHECK (time_mode IN ('timed','date_only','all_day')),
  starts_at timestamptz CHECK (isfinite(starts_at)),
  duration_minutes integer CHECK (duration_minutes BETWEEN 1 AND 1440),
  estimate_minutes integer CHECK (estimate_minutes BETWEEN 1 AND 14400),
  priority_override smallint CHECK (priority_override BETWEEN 1 AND 4),
  location text CHECK (char_length(location) <= 2000),
  notes text CHECK (char_length(notes) <= 10000),
  completed_at timestamptz,
  canceled_at timestamptz,
  closed_by_event_id uuid,
  source text NOT NULL DEFAULT 'native' CHECK (source = 'native'),
  is_read_only boolean NOT NULL DEFAULT false CHECK (NOT is_read_only),
  visibility text NOT NULL DEFAULT 'full' CHECK (visibility = 'full'),
  span_days smallint NOT NULL DEFAULT 1 CHECK (span_days = 1),
  sort_order numeric NOT NULL,
  deleted_at timestamptz,
  revision integer NOT NULL DEFAULT 1 CHECK (revision > 0),
  created_at timestamptz NOT NULL DEFAULT now(),
  updated_at timestamptz NOT NULL DEFAULT now(),
  created_by uuid,
  updated_by uuid,
  CHECK (CASE kind WHEN 'task' THEN task_id IS NOT NULL ELSE task_id IS NULL AND title IS NOT NULL END),
  CHECK (CASE time_mode WHEN 'timed' THEN starts_at IS NOT NULL AND duration_minutes IS NOT NULL
    ELSE starts_at IS NULL AND duration_minutes IS NULL END),
  CHECK (time_mode = 'date_only' OR estimate_minutes IS NULL),
  CHECK (completed_at IS NULL OR canceled_at IS NULL),
  CHECK (closed_by_event_id IS NULL OR (completed_at IS NOT NULL OR canceled_at IS NOT NULL)),
  UNIQUE (member_id,plan_date,sort_order) DEFERRABLE INITIALLY IMMEDIATE,
  FOREIGN KEY (workspace_id,team_id) REFERENCES public.time_teams(workspace_id,id),
  FOREIGN KEY (workspace_id,task_id) REFERENCES public.time_tasks(workspace_id,id) ON DELETE CASCADE,
  FOREIGN KEY (workspace_id,member_id) REFERENCES public.time_members(workspace_id,id),
  FOREIGN KEY (workspace_id,created_by) REFERENCES public.time_members(workspace_id,id),
  FOREIGN KEY (workspace_id,updated_by) REFERENCES public.time_members(workspace_id,id),
  FOREIGN KEY (workspace_id,closed_by_event_id) REFERENCES public.time_activity(workspace_id,id)
);
CREATE INDEX time_plans_by_task ON public.time_plans(task_id) WHERE task_id IS NOT NULL;

CREATE TABLE public.time_planner_preferences (
  member_id uuid PRIMARY KEY,
  workspace_id uuid NOT NULL,
  goal_minutes integer NOT NULL DEFAULT 240 CHECK (goal_minutes BETWEEN 60 AND 960),
  work_weekdays smallint[] NOT NULL DEFAULT '{1,2,3,4,5}' CHECK (
    coalesce(array_ndims(work_weekdays),1) = 1 AND cardinality(work_weekdays) <= 7
    AND work_weekdays <@ '{1,2,3,4,5,6,7}'::smallint[]
    AND array_position(work_weekdays,NULL) IS NULL
  ),
  planner_sort text NOT NULL DEFAULT 'manual' CHECK (planner_sort IN ('manual','project','priority','time')),
  planner_agenda text NOT NULL DEFAULT 'week_grid' CHECK (planner_agenda IN ('week_grid','by_day')),
  default_slot_minutes integer NOT NULL DEFAULT 30 CHECK (default_slot_minutes BETWEEN 1 AND 1440),
  goals_grouping text NOT NULL DEFAULT 'project' CHECK (goals_grouping IN ('project','manual')),
  today_goals_collapsed boolean NOT NULL DEFAULT false,
  revision integer NOT NULL DEFAULT 1 CHECK (revision > 0),
  created_at timestamptz NOT NULL DEFAULT now(),
  updated_at timestamptz NOT NULL DEFAULT now(),
  created_by uuid NOT NULL,
  updated_by uuid NOT NULL,
  FOREIGN KEY (workspace_id,member_id) REFERENCES public.time_members(workspace_id,id),
  FOREIGN KEY (workspace_id,created_by) REFERENCES public.time_members(workspace_id,id),
  FOREIGN KEY (workspace_id,updated_by) REFERENCES public.time_members(workspace_id,id)
);

-- Keep completed requests after slot/task purge, so retries cannot recreate them.
CREATE TABLE public.time_plan_create_requests (
  workspace_id uuid NOT NULL,
  actor_member_id uuid NOT NULL,
  request_id uuid NOT NULL,
  plan_id uuid NOT NULL,
  payload_digest bytea NOT NULL,
  PRIMARY KEY (workspace_id,actor_member_id,request_id),
  FOREIGN KEY (workspace_id,actor_member_id) REFERENCES public.time_members(workspace_id,id)
);

ALTER TABLE public.time_plans ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.time_planner_preferences ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.time_plan_create_requests ENABLE ROW LEVEL SECURITY;
REVOKE ALL ON public.time_plans,public.time_planner_preferences,public.time_plan_create_requests
  FROM PUBLIC,anon,authenticated,service_role;

INSERT INTO public.time_event_types
  (code,entity_type,owner_section,category,i18n_key,template_ru,template_en,aliases)
SELECT 'plan.' || code,'plan','S4',category,'time.activity.plan' || initcap(code),template_ru,template_en,aliases
FROM (VALUES
  ('created','create','Запланировано «{title}»','Scheduled “{title}”','{}'::text[]),
  ('updated','update','Изменён слот «{title}»','Updated plan slot “{title}”','{}'),
  ('moved','move','Перемещён слот «{title}»','Moved plan slot “{title}”','{}'),
  ('completed','state','Завершён слот «{title}»','Completed plan slot “{title}”','{}'),
  ('canceled','state','Отменён слот «{title}»','Canceled plan slot “{title}”','{}'),
  ('trashed','trash','Слот «{title}» в корзине','Moved plan slot “{title}” to trash',ARRAY['plan.deleted']),
  ('restored','trash','Слот «{title}» восстановлен','Restored plan slot “{title}”','{}'),
  ('purged','trash','Слот «{title}» удалён навсегда','Permanently deleted plan slot “{title}”','{}')
) AS events(code,category,template_ru,template_en,aliases);
