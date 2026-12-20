-- Only the movement-aware writer assigns an ID. Leave historical receipts
-- unclassified: neither their amount nor today's settings prove stock moved.
ALTER TABLE public.med_dose_events ADD COLUMN inventory_intake_id uuid;
ALTER TABLE public.med_inventory_transactions ADD COLUMN inventory_intake_id uuid;
