CREATE TABLE public.time_calendar_outbox (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  account_id uuid NOT NULL REFERENCES public.time_calendar_accounts(id) ON DELETE CASCADE,
  link_id uuid NOT NULL REFERENCES public.time_calendar_links(id) ON DELETE CASCADE,
  op text NOT NULL CHECK (op IN ('insert','patch','delete')),
  payload jsonb NOT NULL DEFAULT '{}' CHECK (jsonb_typeof(payload) = 'object'
    AND payload - ARRAY['title','start','end','all_day','time_zone','notes','location'] = '{}'),
  send_updates text NOT NULL DEFAULT 'none' CHECK (send_updates IN ('none','all')),
  status text NOT NULL DEFAULT 'pending' CHECK (status IN ('pending','in_flight','done','failed','dead')),
  worker_id uuid,
  attempts integer NOT NULL DEFAULT 0 CHECK (attempts >= 0),
  local_revision integer,
  next_attempt_at timestamptz NOT NULL DEFAULT now(),
  last_error_code text CHECK (last_error_code ~ '^[a-zA-Z0-9_]{1,80}$'),
  created_at timestamptz NOT NULL DEFAULT now(),
  done_at timestamptz,
  CHECK ((status = 'in_flight') = (worker_id IS NOT NULL))
);
CREATE UNIQUE INDEX time_calendar_one_queued_operation ON public.time_calendar_outbox(link_id)
  WHERE status IN ('pending','failed');
CREATE UNIQUE INDEX time_calendar_one_in_flight_operation ON public.time_calendar_outbox(link_id)
  WHERE status = 'in_flight';
CREATE INDEX time_calendar_outbox_due ON public.time_calendar_outbox(account_id,next_attempt_at)
  WHERE status IN ('pending','failed');
ALTER TABLE public.time_calendar_outbox ENABLE ROW LEVEL SECURITY;
REVOKE ALL ON public.time_calendar_outbox FROM PUBLIC,anon,authenticated,service_role;
