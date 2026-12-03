CREATE TABLE IF NOT EXISTS public.radar_delay_alerts (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  user_id uuid NOT NULL,
  slot_key text NOT NULL,
  status text NOT NULL DEFAULT 'sending' CHECK (status IN ('sending', 'sent', 'failed')),
  delay_minutes integer NOT NULL DEFAULT 0 CHECK (delay_minutes >= 0),
  run_status text NOT NULL DEFAULT 'not_started' CHECK (run_status IN ('not_started', 'failed', 'stalled')),
  started_at timestamptz NOT NULL DEFAULT now(),
  sent_at timestamptz,
  error text,
  UNIQUE (user_id, slot_key)
);

GRANT SELECT ON public.radar_delay_alerts TO authenticated;
GRANT ALL ON public.radar_delay_alerts TO service_role;

ALTER TABLE public.radar_delay_alerts ENABLE ROW LEVEL SECURITY;

DROP POLICY IF EXISTS radar_delay_alerts_owner_select ON public.radar_delay_alerts;
CREATE POLICY radar_delay_alerts_owner_select ON public.radar_delay_alerts
  FOR SELECT TO authenticated
  USING ((select auth.uid()) = user_id);