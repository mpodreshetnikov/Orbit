ALTER TABLE public.time_planner_preferences
  ADD COLUMN reminders_enabled boolean NOT NULL DEFAULT true,
  ADD COLUMN reminder_offsets_minutes smallint[] NOT NULL DEFAULT '{30,10}' CHECK (
    coalesce(array_ndims(reminder_offsets_minutes),1) = 1 AND cardinality(reminder_offsets_minutes) <= 4
    AND array_position(reminder_offsets_minutes,NULL) IS NULL
    AND 0 <= ALL(reminder_offsets_minutes) AND 1440 >= ALL(reminder_offsets_minutes)),
  ADD COLUMN reminders_updated_at timestamptz NOT NULL DEFAULT '-infinity',
  ADD COLUMN morning_digest_enabled boolean NOT NULL DEFAULT false,
  ADD COLUMN morning_digest_time time NOT NULL DEFAULT '08:00' CHECK (morning_digest_time < '24:00');

-- Distinguish changes that invalidate reminder timing from edits to sort
-- order, notes or other fields that leave the same reminder due.
ALTER TABLE public.time_plans ADD COLUMN reminder_schedule_changed_at timestamptz NOT NULL DEFAULT '-infinity';
ALTER TABLE public.time_plans
  ALTER COLUMN reminder_schedule_changed_at SET DEFAULT clock_timestamp();
CREATE INDEX time_plans_pending_reminder_start ON public.time_plans(starts_at)
  WHERE time_mode = 'timed' AND completed_at IS NULL AND canceled_at IS NULL AND deleted_at IS NULL;

CREATE TABLE public.time_notification_types (
  type text PRIMARY KEY CHECK (type ~ '^[a-z][a-z_]*[.][a-z][a-z_]*$'),
  category text NOT NULL,
  entity_type text NOT NULL,
  class text NOT NULL CHECK (class IN ('persistent','transient')),
  priority text NOT NULL CHECK (priority IN ('important','other')),
  web_push_default boolean NOT NULL,
  UNIQUE (type,category,entity_type,class,priority)
);
INSERT INTO public.time_notification_types(type,category,entity_type,class,priority,web_push_default)
VALUES
  ('plan.reminder','planning','plan','transient','important',true),
  ('plan.morning_digest','planning','member','persistent','other',true),
  ('system.test_notification','system','member','transient','important',true);

CREATE TABLE public.time_notifications (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  workspace_id uuid NOT NULL,
  recipient_member_id uuid NOT NULL,
  type text NOT NULL,
  category text NOT NULL,
  entity_type text NOT NULL,
  entity_id uuid NOT NULL,
  payload jsonb NOT NULL CHECK (jsonb_typeof(payload) = 'object'),
  count integer NOT NULL DEFAULT 1 CHECK (count > 0),
  dedupe_key text NOT NULL CHECK (dedupe_key <> ''),
  priority text NOT NULL,
  class text NOT NULL,
  expires_at timestamptz,
  resolved_at timestamptz,
  read_at timestamptz,
  snoozed_until timestamptz,
  deleted_at timestamptz,
  created_at timestamptz NOT NULL DEFAULT clock_timestamp(),
  updated_at timestamptz NOT NULL DEFAULT clock_timestamp(),
  CHECK (class <> 'transient' OR expires_at IS NOT NULL),
  UNIQUE (recipient_member_id,dedupe_key),
  FOREIGN KEY (workspace_id,recipient_member_id) REFERENCES public.time_members(workspace_id,id),
  FOREIGN KEY (type,category,entity_type,class,priority)
    REFERENCES public.time_notification_types(type,category,entity_type,class,priority)
);
CREATE INDEX time_notifications_inbox ON public.time_notifications(recipient_member_id,updated_at DESC,id)
  WHERE deleted_at IS NULL;
CREATE INDEX time_notifications_snoozed ON public.time_notifications(snoozed_until) WHERE deleted_at IS NULL;
CREATE INDEX time_notifications_plan ON public.time_notifications(entity_id)
  WHERE entity_type = 'plan' AND resolved_at IS NULL AND deleted_at IS NULL;

CREATE TABLE public.time_notification_prefs (
  member_id uuid NOT NULL,
  workspace_id uuid NOT NULL,
  category text NOT NULL CHECK (category ~ '^[a-z][a-z_]*$'),
  web_push boolean NOT NULL,
  email text NOT NULL DEFAULT 'off' CHECK (email IN ('off','digest','instant')),
  PRIMARY KEY (member_id,category),
  FOREIGN KEY (workspace_id,member_id) REFERENCES public.time_members(workspace_id,id)
);

CREATE TABLE public.time_notification_deliveries (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  notification_id uuid NOT NULL REFERENCES public.time_notifications(id) ON DELETE CASCADE,
  digest_id uuid UNIQUE REFERENCES public.notification_digests(id) ON DELETE SET NULL,
  scheduled_at timestamptz NOT NULL,
  next_attempt_at timestamptz NOT NULL,
  lease_until timestamptz,
  attempt_count integer NOT NULL DEFAULT 0 CHECK (attempt_count BETWEEN 0 AND 3),
  attempt_log jsonb NOT NULL DEFAULT '[]' CHECK (jsonb_typeof(attempt_log) = 'array'),
  finished_at timestamptz,
  suppressed_reason text,
  UNIQUE (notification_id,scheduled_at)
);
CREATE INDEX time_notification_deliveries_due ON public.time_notification_deliveries(next_attempt_at)
  WHERE finished_at IS NULL;

ALTER TABLE public.time_notification_types ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.time_notifications ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.time_notification_prefs ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.time_notification_deliveries ENABLE ROW LEVEL SECURITY;
REVOKE ALL ON public.time_notification_types,public.time_notifications,public.time_notification_prefs,
  public.time_notification_deliveries FROM PUBLIC,anon,authenticated,service_role;
