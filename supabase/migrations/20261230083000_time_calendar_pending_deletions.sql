CREATE TABLE public.time_calendar_pending_deletions (
  calendar_id uuid NOT NULL REFERENCES public.time_calendar_calendars(id) ON DELETE CASCADE,
  provider_event_id text NOT NULL,
  event jsonb NOT NULL,
  held boolean NOT NULL DEFAULT false,
  PRIMARY KEY (calendar_id,provider_event_id)
);
ALTER TABLE public.time_calendar_pending_deletions ENABLE ROW LEVEL SECURITY;
REVOKE ALL ON public.time_calendar_pending_deletions FROM PUBLIC,anon,authenticated,service_role;
