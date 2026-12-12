-- ============================================================
-- 037_marketing_consent_purchases.sql
--
-- WhatsApp requirements doc #03 / #05:
--
--   1. Marketing consent. Meta only allows marketing templates to
--      customers who opted in. `contacts.marketing_opt_in` (032) was
--      never read; this adds when / where consent was given or
--      withdrawn plus an append-only audit log. Existing contacts stay
--      NOT opted in (strict default, decided 2026-12-11).
--   2. A per-contact log of marketing sends so broadcasts can enforce
--      a rolling 30-day frequency cap (accounts.marketing_monthly_cap).
--   3. Purchases imported from the billing system's CSV export, rolled
--      up into purchase_summary (032) by refresh_purchase_summary().
--   (The broadcast segment filter lives in 038, after the gold alert
--      tables it references.)
--
-- Idempotent — safe to run multiple times.
-- ============================================================

-- ---- 1. consent columns -------------------------------------
ALTER TABLE contacts
  ADD COLUMN IF NOT EXISTS marketing_opt_in_at TIMESTAMPTZ,
  ADD COLUMN IF NOT EXISTS marketing_opt_in_source TEXT,
  ADD COLUMN IF NOT EXISTS marketing_opt_out_at TIMESTAMPTZ,
  -- Set the first time the bot asks "get offers on WhatsApp?" so it
  -- asks only once.
  ADD COLUMN IF NOT EXISTS marketing_prompted_at TIMESTAMPTZ,
  -- Set when the bot last offered gold rate alerts (re-offered at
  -- most every 30 days).
  ADD COLUMN IF NOT EXISTS gold_alert_prompted_at TIMESTAMPTZ;

CREATE INDEX IF NOT EXISTS idx_contacts_account_marketing_opt_in
  ON contacts(account_id, marketing_opt_in);

ALTER TABLE accounts
  ADD COLUMN IF NOT EXISTS marketing_monthly_cap INTEGER NOT NULL DEFAULT 4;

ALTER TABLE accounts DROP CONSTRAINT IF EXISTS accounts_marketing_monthly_cap_range;
ALTER TABLE accounts
  ADD CONSTRAINT accounts_marketing_monthly_cap_range
  CHECK (marketing_monthly_cap BETWEEN 0 AND 60);

CREATE TABLE IF NOT EXISTS contact_consent_events (
  id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  account_id UUID NOT NULL REFERENCES accounts(id) ON DELETE CASCADE,
  contact_id UUID NOT NULL REFERENCES contacts(id) ON DELETE CASCADE,
  -- 'marketing' = offers / broadcasts, 'gold_alerts' = rate alerts.
  topic TEXT NOT NULL CHECK (topic IN ('marketing', 'gold_alerts')),
  action TEXT NOT NULL CHECK (action IN ('opt_in', 'opt_out')),
  -- whatsapp_bot | whatsapp_keyword | gold_alert_signup | staff | ...
  source TEXT NOT NULL,
  detail TEXT,
  actor_user_id UUID REFERENCES auth.users(id) ON DELETE SET NULL,
  created_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
);

CREATE INDEX IF NOT EXISTS idx_contact_consent_events_contact
  ON contact_consent_events(contact_id, created_at DESC);

ALTER TABLE contact_consent_events ENABLE ROW LEVEL SECURITY;

DROP POLICY IF EXISTS contact_consent_events_select ON contact_consent_events;
DROP POLICY IF EXISTS contact_consent_events_insert ON contact_consent_events;

CREATE POLICY contact_consent_events_select ON contact_consent_events
  FOR SELECT USING (is_account_member(account_id));
-- Append-only: agents may insert (manual opt-in/out); no update/delete.
CREATE POLICY contact_consent_events_insert ON contact_consent_events
  FOR INSERT WITH CHECK (is_account_member(account_id, 'agent'));

-- ---- 2. marketing send log ----------------------------------
CREATE TABLE IF NOT EXISTS marketing_message_log (
  id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  account_id UUID NOT NULL REFERENCES accounts(id) ON DELETE CASCADE,
  contact_id UUID NOT NULL REFERENCES contacts(id) ON DELETE CASCADE,
  -- Gold alerts are logged but do not count toward the monthly cap.
  kind TEXT NOT NULL CHECK (kind IN ('broadcast', 'gold_alert')),
  template_name TEXT,
  whatsapp_message_id TEXT,
  sent_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
);

CREATE INDEX IF NOT EXISTS idx_marketing_message_log_contact_sent
  ON marketing_message_log(contact_id, sent_at DESC);

ALTER TABLE marketing_message_log ENABLE ROW LEVEL SECURITY;

DROP POLICY IF EXISTS marketing_message_log_select ON marketing_message_log;
CREATE POLICY marketing_message_log_select ON marketing_message_log
  FOR SELECT USING (is_account_member(account_id));
-- Writes happen server-side with the service role only.

-- ---- 3. purchases -------------------------------------------
CREATE TABLE IF NOT EXISTS purchases (
  id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  account_id UUID NOT NULL REFERENCES accounts(id) ON DELETE CASCADE,
  contact_id UUID NOT NULL REFERENCES contacts(id) ON DELETE CASCADE,
  invoice_number TEXT NOT NULL,
  purchase_date DATE NOT NULL,
  amount NUMERIC(12,2) NOT NULL CHECK (amount >= 0),
  category TEXT,
  items TEXT,
  source TEXT NOT NULL DEFAULT 'csv_import',
  created_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  updated_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  -- Re-importing the same export must not double-count.
  UNIQUE (account_id, invoice_number)
);

CREATE INDEX IF NOT EXISTS idx_purchases_contact_date
  ON purchases(contact_id, purchase_date DESC);

ALTER TABLE purchases ENABLE ROW LEVEL SECURITY;

DROP POLICY IF EXISTS purchases_select ON purchases;
DROP POLICY IF EXISTS purchases_modify ON purchases;

CREATE POLICY purchases_select ON purchases
  FOR SELECT USING (is_account_member(account_id));
CREATE POLICY purchases_modify ON purchases
  FOR ALL USING (is_account_member(account_id, 'agent'))
  WITH CHECK (is_account_member(account_id, 'agent'));

-- Recompute purchase_summary for the given contacts from purchases.
-- SECURITY INVOKER: RLS on purchases / purchase_summary applies.
CREATE OR REPLACE FUNCTION public.refresh_purchase_summary(
  p_account_id UUID,
  p_contact_ids UUID[]
)
RETURNS INTEGER
LANGUAGE plpgsql
SECURITY INVOKER
SET search_path = public
AS $$
DECLARE
  v_count INTEGER;
BEGIN
  INSERT INTO purchase_summary AS ps (
    account_id, contact_id, total_orders, total_spent,
    average_order_value, first_purchase_date, last_purchase_date,
    favorite_category, updated_at
  )
  SELECT
    p_account_id,
    p.contact_id,
    COUNT(*)::INTEGER,
    COALESCE(SUM(p.amount), 0),
    COALESCE(ROUND(AVG(p.amount), 2), 0),
    MIN(p.purchase_date),
    MAX(p.purchase_date),
    MODE() WITHIN GROUP (ORDER BY p.category),
    NOW()
  FROM purchases p
  WHERE p.account_id = p_account_id
    AND p.contact_id = ANY(p_contact_ids)
  GROUP BY p.contact_id
  ON CONFLICT (contact_id) DO UPDATE SET
    total_orders = EXCLUDED.total_orders,
    total_spent = EXCLUDED.total_spent,
    average_order_value = EXCLUDED.average_order_value,
    first_purchase_date = EXCLUDED.first_purchase_date,
    last_purchase_date = EXCLUDED.last_purchase_date,
    favorite_category = EXCLUDED.favorite_category,
    updated_at = NOW();

  GET DIAGNOSTICS v_count = ROW_COUNT;
  RETURN v_count;
END;
$$;

GRANT EXECUTE ON FUNCTION public.refresh_purchase_summary(UUID, UUID[])
  TO authenticated, service_role;

