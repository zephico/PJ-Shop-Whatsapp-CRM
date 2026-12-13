-- ============================================================
-- 039_daily_rate_campaign.sql
--
-- Turns the daily gold rate alert into a daily campaign:
--
--   gold_rate_alert_settings.audience
--       'subscribers'   only contacts who subscribed to rate alerts
--                       (the behaviour of 038, the default)
--       'all_opted_in'  every contact with marketing consent gets the
--                       daily alert; a daily subscription row is
--                       created for them (source 'daily_campaign') so
--                       "Stop alerts" and the once-a-day guard work as
--                       for any subscriber. Contacts who stopped alerts
--                       keep their inactive row and are not re-added.
--   gold_rate_alert_settings.catalog_url
--       the "latest catalog" link. Filled into the template's URL
--       button when that button has a {{1}} suffix.
--   gold_rate_campaign_designs
--       the "new designs" shown as the template's image header, one
--       per day, least recently shown first.
--
-- Idempotent — safe to run multiple times.
-- ============================================================

ALTER TABLE gold_rate_alert_settings
  ADD COLUMN IF NOT EXISTS audience TEXT NOT NULL DEFAULT 'subscribers';
ALTER TABLE gold_rate_alert_settings
  ADD COLUMN IF NOT EXISTS catalog_url TEXT;

DO $$
BEGIN
  IF NOT EXISTS (
    SELECT 1 FROM pg_constraint
    WHERE conname = 'gold_rate_alert_settings_audience_check'
  ) THEN
    ALTER TABLE gold_rate_alert_settings
      ADD CONSTRAINT gold_rate_alert_settings_audience_check
      CHECK (audience IN ('subscribers', 'all_opted_in'));
  END IF;
END $$;

CREATE TABLE IF NOT EXISTS gold_rate_campaign_designs (
  id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  account_id UUID NOT NULL REFERENCES accounts(id) ON DELETE CASCADE,
  -- Public HTTPS JPEG/PNG (Meta fetches it at send time), max 5 MB.
  image_url TEXT NOT NULL,
  title TEXT,
  active BOOLEAN NOT NULL DEFAULT TRUE,
  last_shown_on DATE,
  times_shown INTEGER NOT NULL DEFAULT 0,
  created_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
);

CREATE INDEX IF NOT EXISTS idx_gold_rate_campaign_designs_rotation
  ON gold_rate_campaign_designs(account_id, active, last_shown_on NULLS FIRST, created_at);

ALTER TABLE gold_rate_campaign_designs ENABLE ROW LEVEL SECURITY;

DROP POLICY IF EXISTS gold_rate_campaign_designs_select ON gold_rate_campaign_designs;
DROP POLICY IF EXISTS gold_rate_campaign_designs_modify ON gold_rate_campaign_designs;

CREATE POLICY gold_rate_campaign_designs_select ON gold_rate_campaign_designs
  FOR SELECT USING (is_account_member(account_id));
CREATE POLICY gold_rate_campaign_designs_modify ON gold_rate_campaign_designs
  FOR ALL USING (is_account_member(account_id, 'admin'))
  WITH CHECK (is_account_member(account_id, 'admin'));
