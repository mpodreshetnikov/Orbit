-- Realtime listens for invalidations and refetches through the normal Time
-- reads. An opaque primary key keeps even a DELETE event free of scope data.
CREATE TABLE public.time_live_updates (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  workspace_id uuid NOT NULL REFERENCES public.time_workspaces(id) ON DELETE CASCADE,
  scope_id uuid NOT NULL,
  feature text NOT NULL CHECK (feature IN ('timer','inbox','drafts','plans','tasks','goals','preferences')),
  changed_at timestamptz NOT NULL,
  UNIQUE (workspace_id,scope_id,feature)
);

ALTER TABLE public.time_live_updates ENABLE ROW LEVEL SECURITY;
REVOKE ALL ON public.time_live_updates FROM PUBLIC,anon,authenticated,service_role;

DO $$
BEGIN
  IF EXISTS (SELECT FROM pg_publication WHERE pubname = 'supabase_realtime') THEN
    ALTER PUBLICATION supabase_realtime ADD TABLE public.time_live_updates;
    IF EXISTS (SELECT FROM pg_publication_tables WHERE pubname = 'supabase_realtime'
      AND schemaname = 'public' AND tablename = 'time_timer_state') THEN
      ALTER PUBLICATION supabase_realtime DROP TABLE public.time_timer_state;
    END IF;
  END IF;
END;
$$;
