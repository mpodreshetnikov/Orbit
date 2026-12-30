ALTER TABLE public.time_weekly_goals
  ADD COLUMN success_criterion text,
  ADD COLUMN outcome_note text,
  ADD COLUMN period_closed_at timestamptz,
  ADD COLUMN period_review jsonb,
  ADD COLUMN continued_from_goal_id uuid UNIQUE REFERENCES public.time_weekly_goals(id) ON DELETE SET NULL,
  ADD CONSTRAINT time_goal_period_review_shape CHECK (
    (period_closed_at IS NULL AND period_review IS NULL) OR (
      period_closed_at IS NOT NULL AND jsonb_typeof(period_review) IS NOT DISTINCT FROM 'object'
      AND period_review ?& ARRAY['captured_at','task_ids','completed_task_ids','work_seconds','task_team_ids']
      AND jsonb_typeof(period_review->'captured_at') = 'string'
      AND jsonb_typeof(period_review->'task_ids') = 'array'
      AND jsonb_typeof(period_review->'completed_task_ids') = 'array'
      AND jsonb_typeof(period_review->'work_seconds') = 'number'
      AND jsonb_typeof(period_review->'task_team_ids') = 'object'
    )
  );

CREATE TABLE public.time_goal_tasks (
  goal_id uuid NOT NULL REFERENCES public.time_weekly_goals(id) ON DELETE CASCADE,
  task_id uuid NOT NULL REFERENCES public.time_tasks(id) ON DELETE CASCADE,
  mode text NOT NULL CHECK (mode IN ('include','exclude')),
  bound_at timestamptz NOT NULL DEFAULT clock_timestamp(),
  PRIMARY KEY (goal_id,task_id)
);
CREATE INDEX time_goal_tasks_by_task ON public.time_goal_tasks(task_id);

CREATE TABLE public.time_goal_directions (
  goal_id uuid NOT NULL REFERENCES public.time_weekly_goals(id) ON DELETE CASCADE,
  direction_id uuid NOT NULL REFERENCES public.time_directions(id) ON DELETE CASCADE,
  mode text NOT NULL CHECK (mode IN ('include','exclude')),
  bound_at timestamptz NOT NULL DEFAULT clock_timestamp(),
  PRIMARY KEY (goal_id,direction_id)
);
CREATE INDEX time_goal_directions_by_direction ON public.time_goal_directions(direction_id);

ALTER TABLE public.time_goal_tasks ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.time_goal_directions ENABLE ROW LEVEL SECURITY;
REVOKE ALL ON public.time_goal_tasks,public.time_goal_directions FROM PUBLIC, anon, authenticated, service_role;

INSERT INTO public.time_event_types
  (code,entity_type,owner_section,category,i18n_key,template_ru,template_en)
VALUES
  ('goal.created','goal','S4','create','time.activity.goalCreated',
    'Создана недельная цель «{title}»','Created weekly goal “{title}”'),
  ('goal.updated','goal','S4','update','time.activity.goalUpdated',
    'Обновлена недельная цель «{title}»','Updated weekly goal “{title}”'),
  ('goal.period_closed','goal','S4','state','time.activity.goalPeriodClosed',
    'Период цели «{title}» закрыт','Closed the period for goal “{title}”'),
  ('goal.achieved','goal','S4','state','time.activity.goalAchieved',
    'Недельная цель «{title}» достигнута','Achieved weekly goal “{title}”');
