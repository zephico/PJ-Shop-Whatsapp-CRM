-- ============================================================
-- 038_gold_rate_alerts_and_segments.sql
--
-- WhatsApp requirements doc #08 (live gold / silver rate alerts) and
-- the broadcast segment filter (#05).
--
--   gold_rate_alert_settings  one row per account: on/off, template,
--                             big-move threshold, send hour, weekday.
--   gold_rate_subscriptions   one row per contact: daily | weekly |
--                             big_move. last_alert_rate_22k is the
--                             baseline a big move is measured from.
--   gold_rate_alert_runs      audit of every cron / test run.
--
-- Rate alerts are opt-in per contact (subscribing also records
-- marketing consent) and do NOT count toward the monthly marketing
-- cap (decided 2026-12-11). The cron endpoint is
-- /api/gold-rates/alerts/cron — see scripts/schedule-cron.sql.
--
-- Idempotent — safe to run multiple times.
-- ============================================================

CREATE TABLE IF NOT EXISTS gold_rate_alert_settings (
  account_id UUID PRIMARY KEY REFERENCES accounts(id) ON DELETE CASCADE,
  enabled BOOLEAN NOT NULL DEFAULT FALSE,
  template_name TEXT,
  template_language TEXT NOT NULL DEFAULT 'en',
  -- Alert big_move subscribers when 22K moves at least this much per
  -- gram (INR) from the rate they were last alerted at.
  big_move_threshold NUMERIC(10,2) NOT NULL DEFAULT 100
    CHECK (big_move_threshold > 0),
  -- Hour of day (Asia/Kolkata) from which daily / weekly alerts go out.
  send_hour_ist INTEGER NOT NULL DEFAULT 10
    CHECK (send_hour_ist BETWEEN 6 AND 21),
  -- 0 = Sunday ... 6 = Saturday (Asia/Kolkata).
  weekly_day INTEGER NOT NULL DEFAULT 1 CHECK (weekly_day BETWEEN 0 AND 6),
  updated_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
);

ALTER TABLE gold_rate_alert_settings ENABLE ROW LEVEL SECURITY;

DROP POLICY IF EXISTS gold_rate_alert_settings_select ON gold_rate_alert_settings;
DROP POLICY IF EXISTS gold_rate_alert_settings_modify ON gold_rate_alert_settings;

CREATE POLICY gold_rate_alert_settings_select ON gold_rate_alert_settings
  FOR SELECT USING (is_account_member(account_id));
CREATE POLICY gold_rate_alert_settings_modify ON gold_rate_alert_settings
  FOR ALL USING (is_account_member(account_id, 'admin'))
  WITH CHECK (is_account_member(account_id, 'admin'));

CREATE TABLE IF NOT EXISTS gold_rate_subscriptions (
  id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  account_id UUID NOT NULL REFERENCES accounts(id) ON DELETE CASCADE,
  contact_id UUID NOT NULL REFERENCES contacts(id) ON DELETE CASCADE,
  frequency TEXT NOT NULL CHECK (frequency IN ('daily', 'weekly', 'big_move')),
  active BOOLEAN NOT NULL DEFAULT TRUE,
  source TEXT NOT NULL DEFAULT 'whatsapp_bot',
  subscribed_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  unsubscribed_at TIMESTAMPTZ,
  last_alert_at TIMESTAMPTZ,
  last_alert_rate_22k NUMERIC(12,2),
  created_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  updated_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  UNIQUE (contact_id)
);

CREATE INDEX IF NOT EXISTS idx_gold_rate_subscriptions_account_active
  ON gold_rate_subscriptions(account_id, active, frequency);

ALTER TABLE gold_rate_subscriptions ENABLE ROW LEVEL SECURITY;

DROP POLICY IF EXISTS gold_rate_subscriptions_select ON gold_rate_subscriptions;
DROP POLICY IF EXISTS gold_rate_subscriptions_modify ON gold_rate_subscriptions;

CREATE POLICY gold_rate_subscriptions_select ON gold_rate_subscriptions
  FOR SELECT USING (is_account_member(account_id));
CREATE POLICY gold_rate_subscriptions_modify ON gold_rate_subscriptions
  FOR ALL USING (is_account_member(account_id, 'agent'))
  WITH CHECK (is_account_member(account_id, 'agent'));

CREATE TABLE IF NOT EXISTS gold_rate_alert_runs (
  id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  account_id UUID NOT NULL REFERENCES accounts(id) ON DELETE CASCADE,
  kind TEXT NOT NULL CHECK (kind IN ('daily', 'weekly', 'big_move', 'test')),
  rate_22k NUMERIC(12,2),
  rate_24k NUMERIC(12,2),
  rate_silver NUMERIC(12,2),
  recipients INTEGER NOT NULL DEFAULT 0,
  sent INTEGER NOT NULL DEFAULT 0,
  failed INTEGER NOT NULL DEFAULT 0,
  error TEXT,
  created_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
);

CREATE INDEX IF NOT EXISTS idx_gold_rate_alert_runs_account_created
  ON gold_rate_alert_runs(account_id, created_at DESC);

ALTER TABLE gold_rate_alert_runs ENABLE ROW LEVEL SECURITY;

DROP POLICY IF EXISTS gold_rate_alert_runs_select ON gold_rate_alert_runs;
CREATE POLICY gold_rate_alert_runs_select ON gold_rate_alert_runs
  FOR SELECT USING (is_account_member(account_id));
-- Written by the cron route with the service role only.

-- ---- broadcast segment filter ------------------------------
-- p_filters keys (all optional; omitted = no constraint):
--   opted_in_only            boolean
--   min_total_spent          number
--   max_total_spent          number
--   has_purchased            boolean
--   lapsed_months            integer  no purchase in the last N months
--                                     (but bought before)
--   purchased_within_months  integer
--   birthday_this_month      boolean
--   anniversary_this_month   boolean
--   loyalty_tier             text
--   city                     text (case-insensitive exact)
--   preferred_metal          text (case-insensitive contains)
--   gold_alert_subscribers   boolean
-- Returns SETOF contacts so PostgREST paging (.range) works.
CREATE OR REPLACE FUNCTION public.filter_contacts_by_segment(p_filters JSONB)
RETURNS SETOF contacts
LANGUAGE sql
STABLE
SECURITY INVOKER
SET search_path = public
AS $$
  SELECT c.*
  FROM contacts c
  LEFT JOIN purchase_summary ps ON ps.contact_id = c.id
  LEFT JOIN contact_preferences cp ON cp.contact_id = c.id
  WHERE
    (NOT COALESCE((p_filters->>'opted_in_only')::BOOLEAN, FALSE)
      OR c.marketing_opt_in)
    AND (p_filters->>'min_total_spent' IS NULL
      OR COALESCE(ps.total_spent, 0) >= (p_filters->>'min_total_spent')::NUMERIC)
    AND (p_filters->>'max_total_spent' IS NULL
      OR COALESCE(ps.total_spent, 0) <= (p_filters->>'max_total_spent')::NUMERIC)
    AND (NOT COALESCE((p_filters->>'has_purchased')::BOOLEAN, FALSE)
      OR COALESCE(ps.total_orders, 0) > 0)
    AND (p_filters->>'lapsed_months' IS NULL
      OR (ps.last_purchase_date IS NOT NULL
          AND ps.last_purchase_date
            < (CURRENT_DATE - make_interval(months => (p_filters->>'lapsed_months')::INT))))
    AND (p_filters->>'purchased_within_months' IS NULL
      OR ps.last_purchase_date
        >= (CURRENT_DATE - make_interval(months => (p_filters->>'purchased_within_months')::INT)))
    AND (NOT COALESCE((p_filters->>'birthday_this_month')::BOOLEAN, FALSE)
      OR COALESCE(c.birth_month, EXTRACT(MONTH FROM c.birth_date)::INT)
        = EXTRACT(MONTH FROM CURRENT_DATE)::INT)
    AND (NOT COALESCE((p_filters->>'anniversary_this_month')::BOOLEAN, FALSE)
      OR EXTRACT(MONTH FROM c.anniversary_date)::INT
        = EXTRACT(MONTH FROM CURRENT_DATE)::INT)
    AND (NULLIF(p_filters->>'loyalty_tier', '') IS NULL
      OR ps.loyalty_tier = p_filters->>'loyalty_tier')
    AND (NULLIF(p_filters->>'city', '') IS NULL
      OR lower(c.city) = lower(p_filters->>'city'))
    AND (NULLIF(p_filters->>'preferred_metal', '') IS NULL
      OR cp.preferred_metal ILIKE '%' || (p_filters->>'preferred_metal') || '%')
    -- Bought in a category, e.g. 'bridal' or 'coin, diamond' (any term
    -- matches the purchase category or items).
    AND (NULLIF(trim(p_filters->>'purchase_category'), '') IS NULL
      OR EXISTS (
        SELECT 1
        FROM purchases p
        CROSS JOIN LATERAL unnest(string_to_array(p_filters->>'purchase_category', ',')) AS t(term)
        WHERE p.contact_id = c.id
          AND trim(t.term) <> ''
          AND (p.category ILIKE '%' || trim(t.term) || '%'
            OR p.items ILIKE '%' || trim(t.term) || '%')
      ))
    AND (NOT COALESCE((p_filters->>'gold_alert_subscribers')::BOOLEAN, FALSE)
      OR EXISTS (
        SELECT 1 FROM gold_rate_subscriptions g
        WHERE g.contact_id = c.id AND g.active
      ))
  ORDER BY c.created_at DESC, c.id
$$;

GRANT EXECUTE ON FUNCTION public.filter_contacts_by_segment(JSONB)
  TO authenticated, service_role;
