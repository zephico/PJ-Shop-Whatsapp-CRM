-- ============================================================
-- 047_product_enquiries.sql
--
-- Product enquiries: when a customer asks about a particular product
-- (the app's "Enquire" message, or a typed SKU) the bot records it, the
-- chat is handed to the next staff member in round-robin, and the
-- Catalogue shows how often each product was asked about.
--
--   product_enquiries          one row per enquiry (written by the app
--                              with the service role)
--   enquiry_settings           per-account switch for auto-assignment and
--                              the round-robin pointer
--   assign_next_enquiry_agent  picks the next agent, race-free
--   product_enquiry_summary    per-product counts for the Catalogue
--
-- Products live in the storefront's own database, so a product is
-- referenced by its storefront id (text) plus SKU and name copied at the
-- time of the enquiry; counts keep working if a product is later removed.
--
-- Idempotent — safe to run multiple times.
-- ============================================================

CREATE TABLE IF NOT EXISTS product_enquiries (
  id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  account_id UUID NOT NULL REFERENCES accounts(id) ON DELETE CASCADE,
  contact_id UUID NOT NULL REFERENCES contacts(id) ON DELETE CASCADE,
  conversation_id UUID REFERENCES conversations(id) ON DELETE SET NULL,
  -- NULL when the message named a product we could not find.
  storefront_product_id TEXT,
  sku TEXT,
  product_name TEXT,
  -- 'app_message' (the app's pre-filled Enquire text), 'typed_sku' or 'typed_name'.
  source TEXT NOT NULL DEFAULT 'app_message',
  message_text TEXT,
  assigned_to UUID REFERENCES auth.users(id) ON DELETE SET NULL,
  follow_up_id UUID REFERENCES follow_ups(id) ON DELETE SET NULL,
  created_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
);

CREATE INDEX IF NOT EXISTS idx_product_enquiries_account_product
  ON product_enquiries(account_id, storefront_product_id);
CREATE INDEX IF NOT EXISTS idx_product_enquiries_account_created
  ON product_enquiries(account_id, created_at DESC);
CREATE INDEX IF NOT EXISTS idx_product_enquiries_contact
  ON product_enquiries(contact_id, created_at DESC);

ALTER TABLE product_enquiries ENABLE ROW LEVEL SECURITY;

DROP POLICY IF EXISTS product_enquiries_select ON product_enquiries;
CREATE POLICY product_enquiries_select ON product_enquiries
  FOR SELECT USING (is_account_member(account_id));
-- No INSERT / UPDATE / DELETE policy on purpose: only the service role writes.

-- ---- enquiry_settings ------------------------------------------
CREATE TABLE IF NOT EXISTS enquiry_settings (
  account_id UUID PRIMARY KEY REFERENCES accounts(id) ON DELETE CASCADE,
  -- Hand new product enquiries to the next agent, round-robin.
  auto_assign_enabled BOOLEAN NOT NULL DEFAULT TRUE,
  -- Round-robin pointer: who got the previous enquiry.
  last_assigned_to UUID REFERENCES auth.users(id) ON DELETE SET NULL,
  updated_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
);

ALTER TABLE enquiry_settings ENABLE ROW LEVEL SECURITY;

DROP POLICY IF EXISTS enquiry_settings_select ON enquiry_settings;
DROP POLICY IF EXISTS enquiry_settings_insert ON enquiry_settings;
DROP POLICY IF EXISTS enquiry_settings_update ON enquiry_settings;

CREATE POLICY enquiry_settings_select ON enquiry_settings
  FOR SELECT USING (is_account_member(account_id));
CREATE POLICY enquiry_settings_insert ON enquiry_settings
  FOR INSERT WITH CHECK (is_account_member(account_id, 'admin'));
CREATE POLICY enquiry_settings_update ON enquiry_settings
  FOR UPDATE USING (is_account_member(account_id, 'admin'))
  WITH CHECK (is_account_member(account_id, 'admin'));

-- ---- round-robin -----------------------------------------------
-- Pool = agents and admins of the account (owners only when there is
-- nobody else; viewers never). Returns the next person after the one who
-- got the previous enquiry, wrapping around, or NULL when auto-assignment
-- is off or the account has nobody to assign to.
CREATE OR REPLACE FUNCTION assign_next_enquiry_agent(p_account UUID)
RETURNS UUID
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public
AS $$
DECLARE
  v_enabled BOOLEAN;
  v_last UUID;
  v_pool UUID[];
  v_next UUID;
BEGIN
  -- One assignment at a time per account, so two enquiries never get the same person by a race.
  PERFORM pg_advisory_xact_lock(hashtext('enquiry-assign:' || p_account::text));

  SELECT auto_assign_enabled, last_assigned_to INTO v_enabled, v_last
  FROM enquiry_settings WHERE account_id = p_account;
  IF v_enabled IS FALSE THEN RETURN NULL; END IF;

  SELECT array_agg(user_id ORDER BY user_id) INTO v_pool
  FROM profiles WHERE account_id = p_account AND account_role IN ('agent', 'admin');
  IF v_pool IS NULL THEN
    SELECT array_agg(user_id ORDER BY user_id) INTO v_pool
    FROM profiles WHERE account_id = p_account AND account_role = 'owner';
  END IF;
  IF v_pool IS NULL THEN RETURN NULL; END IF;

  SELECT u INTO v_next FROM unnest(v_pool) AS u
  WHERE v_last IS NULL OR u > v_last
  ORDER BY u LIMIT 1;
  IF v_next IS NULL THEN v_next := v_pool[1]; END IF;

  INSERT INTO enquiry_settings(account_id, last_assigned_to)
  VALUES (p_account, v_next)
  ON CONFLICT (account_id) DO UPDATE
    SET last_assigned_to = EXCLUDED.last_assigned_to, updated_at = NOW();
  RETURN v_next;
END;
$$;

ALTER FUNCTION assign_next_enquiry_agent(UUID) OWNER TO postgres;
REVOKE ALL ON FUNCTION assign_next_enquiry_agent(UUID) FROM PUBLIC, anon, authenticated;
GRANT EXECUTE ON FUNCTION assign_next_enquiry_agent(UUID) TO service_role;

-- ---- per-product counts for the Catalogue -----------------------
CREATE OR REPLACE VIEW product_enquiry_summary WITH (security_invoker = true) AS
SELECT
  e.account_id,
  e.storefront_product_id,
  COUNT(*)::INT AS total,
  MAX(e.created_at) AS last_at,
  COUNT(*) FILTER (WHERE e.created_at > NOW() - INTERVAL '7 days')::INT AS week,
  COUNT(*) FILTER (WHERE e.created_at > NOW() - INTERVAL '30 days')::INT AS month,
  -- Enquiries whose follow-up has not been completed yet.
  COUNT(*) FILTER (WHERE f.status = 'open')::INT AS open
FROM product_enquiries e
LEFT JOIN follow_ups f ON f.id = e.follow_up_id
WHERE e.storefront_product_id IS NOT NULL
GROUP BY e.account_id, e.storefront_product_id;
