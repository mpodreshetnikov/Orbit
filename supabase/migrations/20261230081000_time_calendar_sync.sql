ALTER TABLE public.time_plans
  DROP CONSTRAINT time_plans_source_check,
  DROP CONSTRAINT time_plans_is_read_only_check,
  DROP CONSTRAINT time_plans_visibility_check,
  DROP CONSTRAINT time_plans_span_days_check,
  DROP CONSTRAINT time_plans_duration_minutes_check,
  ADD CONSTRAINT time_plans_calendar_source CHECK (source IN ('native','calendar')
    AND (source = 'native' OR (kind = 'meeting' AND task_id IS NULL AND series_id IS NULL))),
  ADD CONSTRAINT time_plans_calendar_privacy CHECK (visibility IN ('full','busy','private')
    AND (source = 'calendar' OR (visibility = 'full' AND NOT is_read_only))),
  ADD CONSTRAINT time_plans_calendar_span CHECK (span_days BETWEEN 1 AND 366
    AND ((source = 'calendar' AND time_mode = 'all_day') OR span_days = 1)),
  ADD CONSTRAINT time_plans_calendar_duration CHECK (duration_minutes BETWEEN 1 AND
    CASE source WHEN 'calendar' THEN 527040 ELSE 1440 END);
CREATE INDEX time_plans_range_by_workspace ON public.time_plans(workspace_id,plan_date) WHERE deleted_at IS NULL;

CREATE TABLE public.time_calendar_events (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  calendar_id uuid NOT NULL REFERENCES public.time_calendar_calendars(id) ON DELETE CASCADE,
  provider_event_id text NOT NULL CHECK (char_length(provider_event_id) BETWEEN 1 AND 1024),
  recurring_event_id text,
  original_start text,
  ical_uid text,
  etag text,
  remote_updated_at timestamptz,
  status text NOT NULL CHECK (status IN ('confirmed','tentative','cancelled')),
  kind text NOT NULL CHECK (kind IN ('single','master','instance','exception')),
  snapshot jsonb NOT NULL DEFAULT '{}' CHECK (jsonb_typeof(snapshot) = 'object'
    AND snapshot - ARRAY['title','start','end','all_day','time_zone','notes','location'] = '{}'),
  payload jsonb NOT NULL DEFAULT '{}' CHECK (jsonb_typeof(payload) = 'object' AND payload - ARRAY[
    'description_has_markup','recurrence','event_type','transparency','visibility','html_link','conference_url',
    'has_guests','guest_count','self_response','organizer_is_self','guests_can_modify','orbit_plan_id'] = '{}'),
  can_write boolean NOT NULL DEFAULT false,
  UNIQUE (calendar_id,provider_event_id)
);

CREATE TABLE public.time_calendar_links (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  workspace_id uuid NOT NULL,
  member_id uuid NOT NULL,
  plan_id uuid UNIQUE REFERENCES public.time_plans(id) ON DELETE SET NULL,
  calendar_id uuid NOT NULL,
  provider_event_id text NOT NULL,
  recurring_event_id text,
  original_start text,
  origin text NOT NULL CHECK (origin IN ('orbit','google')),
  state text NOT NULL CHECK (state IN ('pending_export','synced','pending_push','conflict','remote_deleted',
    'read_only','paused','error','detached')),
  can_write boolean NOT NULL,
  baseline jsonb NOT NULL DEFAULT '{}' CHECK (jsonb_typeof(baseline) = 'object'
    AND baseline - ARRAY['title','start','end','all_day','time_zone','notes','location'] = '{}'),
  remote_etag text,
  local_revision integer,
  conflict jsonb,
  last_pulled_at timestamptz,
  last_pushed_at timestamptz,
  error_code text CHECK (error_code ~ '^[a-zA-Z0-9_]{1,80}$'),
  detached_at timestamptz,
  detached_reason text CHECK (detached_reason IN ('only_in_orbit','purged','calendar_removed','disconnected','canceled')),
  UNIQUE (calendar_id,provider_event_id),
  FOREIGN KEY (workspace_id,member_id,calendar_id) REFERENCES public.time_calendar_calendars(workspace_id,member_id,id)
    ON DELETE CASCADE,
  CHECK ((state = 'conflict') = (conflict IS NOT NULL)),
  CHECK ((state = 'detached') = (detached_at IS NOT NULL)),
  CHECK (state <> 'detached' OR plan_id IS NULL)
);
CREATE INDEX time_calendar_recurring_links ON public.time_calendar_links(calendar_id,recurring_event_id,original_start)
  WHERE recurring_event_id IS NOT NULL;

CREATE TABLE public.time_calendar_ignored (
  calendar_id uuid NOT NULL REFERENCES public.time_calendar_calendars(id) ON DELETE CASCADE,
  scope text NOT NULL CHECK (scope IN ('event','series')),
  provider_event_id text NOT NULL,
  created_at timestamptz NOT NULL DEFAULT now(),
  PRIMARY KEY (calendar_id,scope,provider_event_id)
);

CREATE TABLE public.time_calendar_sync_log (
  id bigint GENERATED ALWAYS AS IDENTITY PRIMARY KEY,
  account_id uuid NOT NULL REFERENCES public.time_calendar_accounts(id) ON DELETE CASCADE,
  at timestamptz NOT NULL DEFAULT now(),
  result text NOT NULL CHECK (result IN ('ok','error','held')),
  error_code text CHECK (error_code ~ '^[a-zA-Z0-9_]{1,80}$')
);
CREATE INDEX time_calendar_log_recent ON public.time_calendar_sync_log(account_id,id DESC);

ALTER TABLE public.time_calendar_events ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.time_calendar_links ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.time_calendar_ignored ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.time_calendar_sync_log ENABLE ROW LEVEL SECURITY;
REVOKE ALL ON public.time_calendar_events,public.time_calendar_links,public.time_calendar_ignored,
  public.time_calendar_sync_log FROM PUBLIC,anon,authenticated,service_role;
