ALTER TABLE public.time_plans
  DROP CONSTRAINT time_plans_calendar_span,
  ADD CONSTRAINT time_plans_calendar_span CHECK (span_days BETWEEN 1 AND 366
    AND (time_mode = 'all_day' OR span_days = 1));
