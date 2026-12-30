-- A pull between a user's confirmation and the write may update the link.
-- Pin deletion to the version the owner saw. An old unversioned request must
-- be reviewed by its owner before any remote event can be removed.
ALTER TABLE public.time_calendar_outbox ADD COLUMN delete_etag text;

ALTER TABLE public.time_calendar_accounts ALTER COLUMN settings SET DEFAULT
  '{"export_default":"meetings","export_title_mode":"generic","agent_read":"busy","backfill_days":30,"export_horizon_days":90,"import_declined":false}'::jsonb;
