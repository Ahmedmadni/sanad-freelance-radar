-- One channel, one delivery slot, independent of which enabled account or
-- scheduler invoked the sender. Preserve all historical rows and RLS.
ALTER TABLE public.radar_digest_runs
  DROP CONSTRAINT radar_digest_runs_status_check,
  ADD CONSTRAINT radar_digest_runs_status_check
    CHECK (status IN ('sending','sent','failed','empty','observed')),
  ADD COLUMN dispatch_started boolean NOT NULL DEFAULT false,
  ADD COLUMN observed_message_id bigint CHECK (observed_message_id > 0);

-- A per-slot row lock serializes claims, including older server builds that
-- still insert/update radar_digest_runs directly. No historical dedup deletion.
CREATE TABLE public.radar_channel_slot_locks (
  slot_key text PRIMARY KEY
);
ALTER TABLE public.radar_channel_slot_locks ENABLE ROW LEVEL SECURITY;
REVOKE ALL ON public.radar_channel_slot_locks FROM PUBLIC, anon, authenticated;
GRANT SELECT ON public.radar_channel_slot_locks TO service_role;

CREATE OR REPLACE FUNCTION public.guard_radar_channel_slot()
RETURNS trigger LANGUAGE plpgsql SECURITY DEFINER SET search_path = pg_catalog, public AS $$
BEGIN
  IF NEW.status <> 'sending' THEN RETURN NEW; END IF;
  -- Progress updates to the same claim are not a new claim.
  IF TG_OP = 'UPDATE' THEN
    IF OLD.status = 'sending' AND NEW.started_at = OLD.started_at THEN RETURN NEW; END IF;
    IF OLD.status IN ('sent','empty','observed') OR OLD.dispatch_started OR OLD.message_count > 0 THEN
      RAISE EXCEPTION 'Radar slot has delivery evidence or requires reconciliation' USING ERRCODE='23505';
    END IF;
  END IF;
  INSERT INTO public.radar_channel_slot_locks(slot_key) VALUES (NEW.slot_key)
    ON CONFLICT (slot_key) DO UPDATE SET slot_key = EXCLUDED.slot_key;
  IF EXISTS (
    SELECT 1 FROM public.radar_digest_runs r
    WHERE r.slot_key = NEW.slot_key AND r.id <> NEW.id
      AND (r.status IN ('sent','empty','observed') OR r.dispatch_started OR r.message_count > 0
        OR (r.status = 'sending' AND r.started_at > clock_timestamp() - interval '30 minutes'))
  ) THEN
    RAISE EXCEPTION 'Radar channel slot already claimed or handled' USING ERRCODE='23505';
  END IF;
  RETURN NEW;
END;
$$;
REVOKE ALL ON FUNCTION public.guard_radar_channel_slot() FROM PUBLIC, anon, authenticated;
CREATE TRIGGER radar_channel_slot_guard
  BEFORE INSERT OR UPDATE OF status, started_at ON public.radar_digest_runs
  FOR EACH ROW EXECUTE FUNCTION public.guard_radar_channel_slot();
