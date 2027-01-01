CREATE TABLE public.time_calendar_range_requests (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  calendar_id uuid NOT NULL REFERENCES public.time_calendar_calendars(id) ON DELETE CASCADE,
  days daterange NOT NULL CHECK (NOT isempty(days) AND isfinite(lower(days)) AND isfinite(upper(days))
    AND NOT lower_inf(days) AND NOT upper_inf(days)),
  member_time_zone text NOT NULL,
  requested_at timestamptz NOT NULL DEFAULT clock_timestamp(),
  completed_at timestamptz,
  page_token text CHECK (char_length(page_token) BETWEEN 1 AND 8192),
  CHECK (completed_at IS NULL OR page_token IS NULL)
);
CREATE INDEX time_calendar_range_requests_by_calendar ON public.time_calendar_range_requests(calendar_id);

ALTER TABLE public.time_calendar_range_requests ENABLE ROW LEVEL SECURITY;
REVOKE ALL ON public.time_calendar_range_requests FROM PUBLIC,anon,authenticated,service_role;
