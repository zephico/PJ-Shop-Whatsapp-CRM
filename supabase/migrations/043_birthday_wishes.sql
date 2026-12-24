-- ============================================================
-- Automatic birthday wishes.
--
-- Every day a cron job (scripts/schedule-cron.sql) calls
-- /api/birthday-wishes/cron, which sends the approved birthday template
-- to customers whose birthday is today, at the time set in
-- Settings > Marketing & alerts.
--
--   birthday_wish_settings  one row per account: on/off, template, time
--   birthday_wish_sent      one row per customer per year, so nobody is
--                           wished twice in a year (and a retry run only
--                           sends to people not yet wished)
--   birthday_wish_runs      small log of each run, shown in Settings
--
-- Birthday wishes are Marketing messages, so only customers with
-- marketing consent are sent one. They are logged in
-- marketing_message_log (kind 'birthday') but, like gold alerts, do not
-- count toward the monthly marketing cap.
-- ============================================================

CREATE TABLE IF NOT EXISTS birthday_wish_settings (
  account_id UUID PRIMARY KEY REFERENCES accounts(id) ON DELETE CASCADE,
  enabled BOOLEAN NOT NULL DEFAULT FALSE,
  template_name TEXT,
  template_language TEXT NOT NULL DEFAULT 'en',
  send_hour_ist INTEGER NOT NULL DEFAULT 10 CHECK (send_hour_ist BETWEEN 6 AND 21),
  send_minute_ist INTEGER NOT NULL DEFAULT 0 CHECK (send_minute_ist BETWEEN 0 AND 59),
  updated_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
);

ALTER TABLE birthday_wish_settings ENABLE ROW LEVEL SECURITY;

DROP POLICY IF EXISTS birthday_wish_settings_select ON birthday_wish_settings;
DROP POLICY IF EXISTS birthday_wish_settings_modify ON birthday_wish_settings;
CREATE POLICY birthday_wish_settings_select ON birthday_wish_settings
  FOR SELECT USING (is_account_member(account_id));
CREATE POLICY birthday_wish_settings_modify ON birthday_wish_settings
  FOR ALL USING (is_account_member(account_id, 'admin'))
  WITH CHECK (is_account_member(account_id, 'admin'));

CREATE TABLE IF NOT EXISTS birthday_wish_sent (
  id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  account_id UUID NOT NULL REFERENCES accounts(id) ON DELETE CASCADE,
  contact_id UUID NOT NULL REFERENCES contacts(id) ON DELETE CASCADE,
  -- The (Indian) calendar year the wish was for.
  wish_year INTEGER NOT NULL,
  template_name TEXT,
  whatsapp_message_id TEXT,
  sent_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  UNIQUE (contact_id, wish_year)
);

CREATE INDEX IF NOT EXISTS idx_birthday_wish_sent_account_year
  ON birthday_wish_sent(account_id, wish_year);

ALTER TABLE birthday_wish_sent ENABLE ROW LEVEL SECURITY;

DROP POLICY IF EXISTS birthday_wish_sent_select ON birthday_wish_sent;
CREATE POLICY birthday_wish_sent_select ON birthday_wish_sent
  FOR SELECT USING (is_account_member(account_id));
-- Written by the cron route with the service role only.

CREATE TABLE IF NOT EXISTS birthday_wish_runs (
  id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  account_id UUID NOT NULL REFERENCES accounts(id) ON DELETE CASCADE,
  recipients INTEGER NOT NULL DEFAULT 0,
  sent INTEGER NOT NULL DEFAULT 0,
  failed INTEGER NOT NULL DEFAULT 0,
  error TEXT,
  created_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
);

CREATE INDEX IF NOT EXISTS idx_birthday_wish_runs_account_created
  ON birthday_wish_runs(account_id, created_at DESC);

ALTER TABLE birthday_wish_runs ENABLE ROW LEVEL SECURITY;

DROP POLICY IF EXISTS birthday_wish_runs_select ON birthday_wish_runs;
CREATE POLICY birthday_wish_runs_select ON birthday_wish_runs
  FOR SELECT USING (is_account_member(account_id));
-- Written by the cron route with the service role only.

-- The marketing log accepts the new kind.
ALTER TABLE marketing_message_log DROP CONSTRAINT IF EXISTS marketing_message_log_kind_check;
ALTER TABLE marketing_message_log
  ADD CONSTRAINT marketing_message_log_kind_check
  CHECK (kind IN ('broadcast', 'gold_alert', 'birthday'));
