-- Preserve all historical checkpoints. A legacy sent row has no verified
-- Telegram receipt and must never be reconstructed or automatically replayed.
ALTER TABLE public.radar_digest_runs
  ADD COLUMN delivery_guard_version smallint NOT NULL DEFAULT 0 CHECK (delivery_guard_version IN (0,1)),
  ADD COLUMN telegram_chat_id text CHECK (telegram_chat_id ~ '^-100[0-9]{5,}$'),
  ADD COLUMN telegram_message_ids bigint[] NOT NULL DEFAULT '{}'::bigint[],
  ADD CONSTRAINT radar_telegram_receipt_shape CHECK (
    cardinality(telegram_message_ids) = 0 OR (
      telegram_chat_id IS NOT NULL AND
      cardinality(telegram_message_ids) = message_count AND
      0 < ALL(telegram_message_ids)
    )
  );

-- Explicit operator-only future-slot cutover. Migration deliberately inserts
-- no row. All writers must use this same database and claim, and the channel
-- must be verified with Telegram getChat before the cutover is approved.
CREATE TABLE public.radar_channel_delivery_cutover (
  singleton boolean PRIMARY KEY DEFAULT true CHECK (singleton),
  channel_chat_id text NOT NULL CHECK (channel_chat_id ~ '^-100[0-9]{5,}$'),
  starts_at timestamptz NOT NULL,
  confirmed_at timestamptz NOT NULL DEFAULT clock_timestamp(),
  all_publishers_share_claim boolean NOT NULL CHECK (all_publishers_share_claim),
  CHECK (starts_at > confirmed_at),
  CHECK ((starts_at AT TIME ZONE 'Asia/Riyadh')::time IN (time '08:00', time '20:00'))
);
ALTER TABLE public.radar_channel_delivery_cutover ENABLE ROW LEVEL SECURITY;
REVOKE ALL ON public.radar_channel_delivery_cutover FROM PUBLIC, anon, authenticated, service_role;
GRANT SELECT ON public.radar_channel_delivery_cutover TO service_role;

-- Confirmation time is set by the database, not backdated by the caller.
CREATE OR REPLACE FUNCTION public.guard_radar_cutover_time()
RETURNS trigger LANGUAGE plpgsql AS $$
BEGIN
  NEW.confirmed_at := clock_timestamp();
  IF NEW.starts_at <= NEW.confirmed_at THEN
    RAISE EXCEPTION 'Radar cutover must start at a future natural slot' USING ERRCODE='23514';
  END IF;
  RETURN NEW;
END;
$$;
REVOKE ALL ON FUNCTION public.guard_radar_cutover_time() FROM PUBLIC, anon, authenticated;
CREATE TRIGGER radar_cutover_future_guard BEFORE INSERT OR UPDATE
  ON public.radar_channel_delivery_cutover FOR EACH ROW EXECUTE FUNCTION public.guard_radar_cutover_time();

-- Once the explicit cutover starts, reject old same-DB writers at CLAIM,
-- not just after their external send. This cannot police a bypassing writer
-- connected to another database, hence the operator attestation above.
CREATE OR REPLACE FUNCTION public.guard_radar_receipt_cutover()
RETURNS trigger LANGUAGE plpgsql SECURITY DEFINER SET search_path = pg_catalog, public AS $$
DECLARE
  cutover public.radar_channel_delivery_cutover%ROWTYPE;
  slot_due_at timestamptz;
BEGIN
  SELECT * INTO cutover FROM public.radar_channel_delivery_cutover WHERE singleton;
  IF NOT FOUND OR NEW.slot_key !~ '^[0-9]{4}-[0-9]{2}-[0-9]{2}-(morning|evening|article)$' THEN
    RETURN NEW;
  END IF;
  slot_due_at := (substring(NEW.slot_key, 1, 10)::date::timestamp +
    CASE WHEN NEW.slot_key LIKE '%-evening' THEN interval '20 hours' ELSE interval '8 hours' END
  ) AT TIME ZONE 'Asia/Riyadh';
  IF slot_due_at < cutover.starts_at THEN RETURN NEW; END IF;
  IF NEW.status = 'sending' AND NEW.delivery_guard_version <> 1 THEN
    RAISE EXCEPTION 'Legacy radar publisher cannot claim cutover slot' USING ERRCODE='23514';
  END IF;
  IF NEW.status = 'sent' AND (
    NEW.delivery_guard_version <> 1 OR
    NEW.telegram_chat_id IS DISTINCT FROM cutover.channel_chat_id OR
    cardinality(NEW.telegram_message_ids) = 0 OR
    cardinality(NEW.telegram_message_ids) <> NEW.message_count OR
    cardinality(NEW.telegram_message_ids) <> cardinality(ARRAY(SELECT DISTINCT unnest(NEW.telegram_message_ids)))
  ) THEN
    RAISE EXCEPTION 'Cutover slot requires verified delivery receipt' USING ERRCODE='23514';
  END IF;
  RETURN NEW;
END;
$$;
REVOKE ALL ON FUNCTION public.guard_radar_receipt_cutover() FROM PUBLIC, anon, authenticated;
CREATE TRIGGER radar_receipt_cutover_guard
  BEFORE INSERT OR UPDATE OF status, started_at, delivery_guard_version, telegram_chat_id, telegram_message_ids, message_count
  ON public.radar_digest_runs FOR EACH ROW EXECUTE FUNCTION public.guard_radar_receipt_cutover();
