-- A stale revision must never become valid again after stopping and restarting.
CREATE SEQUENCE public.time_timer_revision_seq AS integer;
REVOKE ALL ON SEQUENCE public.time_timer_revision_seq FROM PUBLIC,anon,authenticated,service_role;

INSERT INTO public.time_notification_types(type,category,entity_type,class,priority,web_push_default)
VALUES ('timer.forgotten','tracking','member','transient','important',true),
  ('timer.midnight','tracking','member','transient','important',true),
  ('timer.auto_stopped','tracking','member','persistent','important',true);

DO $$
BEGIN
  IF EXISTS (SELECT FROM pg_publication WHERE pubname = 'supabase_realtime') AND NOT EXISTS (
    SELECT FROM pg_publication_tables WHERE pubname = 'supabase_realtime' AND schemaname = 'public' AND tablename = 'time_timer_state'
  ) THEN ALTER PUBLICATION supabase_realtime ADD TABLE public.time_timer_state; END IF;
END;
$$;
