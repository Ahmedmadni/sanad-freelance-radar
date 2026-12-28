-- Follow-up to the 28 Dec duplicate morning incident. Draft-only: applying
-- this migration and activating a cutover require separate operator review.
ALTER TABLE public.radar_digest_runs
  ADD COLUMN publisher_path text NOT NULL DEFAULT 'unknown'
    CHECK (publisher_path IN ('github-primary','github-watchdog','github-other','managed','owner-manual','unknown')),
  ADD COLUMN publisher_run_id text CHECK (publisher_run_id ~ '^[0-9]{1,20}$');

-- A database-generated identity proves that read-only publisher probes are
-- reaching the same claim ledger (not merely similarly named tables).
CREATE TABLE public.radar_channel_ledger_identity (
  singleton boolean PRIMARY KEY DEFAULT true CHECK (singleton),
  ledger_id uuid NOT NULL DEFAULT gen_random_uuid()
);
INSERT INTO public.radar_channel_ledger_identity(singleton) VALUES (true);
ALTER TABLE public.radar_channel_ledger_identity ENABLE ROW LEVEL SECURITY;
REVOKE ALL ON public.radar_channel_ledger_identity FROM PUBLIC, anon, authenticated, service_role;
GRANT SELECT ON public.radar_channel_ledger_identity TO service_role;

-- The existing claim trigger prevents overlapping active claims. Add a
-- channel-wide fence at the actual dispatch boundary as well: an expired
-- worker must not publish after a different owner acquires the same slot.
-- The application separately fences same-row updates by exact started_at.
CREATE OR REPLACE FUNCTION public.guard_radar_dispatch_intent()
RETURNS trigger LANGUAGE plpgsql SECURITY DEFINER SET search_path = pg_catalog, public AS $$
BEGIN
  IF NOT NEW.dispatch_started OR OLD.dispatch_started THEN RETURN NEW; END IF;
  IF NEW.status <> 'sending' THEN
    RAISE EXCEPTION 'Radar dispatch requires an active claim' USING ERRCODE='23505';
  END IF;
  INSERT INTO public.radar_channel_slot_locks(slot_key) VALUES (NEW.slot_key)
    ON CONFLICT (slot_key) DO UPDATE SET slot_key = EXCLUDED.slot_key;
  IF EXISTS (
    SELECT 1 FROM public.radar_digest_runs r
    WHERE r.slot_key = NEW.slot_key AND r.id <> NEW.id
      AND (r.status IN ('sent','empty','observed') OR r.dispatch_started OR r.message_count > 0
        OR (r.status = 'sending' AND r.started_at >= NEW.started_at))
  ) THEN
    RAISE EXCEPTION 'Radar delivery lease superseded before dispatch' USING ERRCODE='23505';
  END IF;
  RETURN NEW;
END;
$$;
REVOKE ALL ON FUNCTION public.guard_radar_dispatch_intent() FROM PUBLIC, anon, authenticated;
CREATE TRIGGER radar_dispatch_intent_guard
  BEFORE UPDATE OF dispatch_started ON public.radar_digest_runs
  FOR EACH ROW EXECUTE FUNCTION public.guard_radar_dispatch_intent();
