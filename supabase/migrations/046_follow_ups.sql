-- ============================================================
-- 046_follow_ups.sql
--
-- Sales follow-ups: "call this customer on Friday at 4 PM", with an
-- owner, a due time and a status. A reminder is pushed to the owner
-- when a follow-up falls due.
--
--   follow_ups          one row per follow-up task
--   follow_up_settings  per-account switch for the automatic rule
--                       (customers tagged "Interested but not
--                       purchased" get a follow-up on their own)
--
-- Idempotent — safe to run multiple times.
-- ============================================================

CREATE TABLE IF NOT EXISTS follow_ups (
  id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  account_id UUID NOT NULL REFERENCES accounts(id) ON DELETE CASCADE,
  contact_id UUID NOT NULL REFERENCES contacts(id) ON DELETE CASCADE,
  conversation_id UUID REFERENCES conversations(id) ON DELETE SET NULL,
  -- The executive who must follow up. NULL = nobody yet.
  assigned_to UUID REFERENCES auth.users(id) ON DELETE SET NULL,
  created_by UUID REFERENCES auth.users(id) ON DELETE SET NULL,
  note TEXT,
  due_at TIMESTAMPTZ NOT NULL,
  status TEXT NOT NULL DEFAULT 'open' CHECK (status IN ('open', 'done')),
  -- 'manual' (created by staff) or 'auto_interested' (created by the rule).
  source TEXT NOT NULL DEFAULT 'manual',
  -- Set when the "it is due" push went out, so it is sent once per due time.
  reminded_at TIMESTAMPTZ,
  completed_at TIMESTAMPTZ,
  completed_by UUID REFERENCES auth.users(id) ON DELETE SET NULL,
  created_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  updated_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
);

CREATE INDEX IF NOT EXISTS idx_follow_ups_account_status_due
  ON follow_ups(account_id, status, due_at);
CREATE INDEX IF NOT EXISTS idx_follow_ups_assignee
  ON follow_ups(assigned_to, status, due_at);
CREATE INDEX IF NOT EXISTS idx_follow_ups_contact
  ON follow_ups(contact_id);
-- The automatic rule fires once per customer, ever (even after it is done).
CREATE UNIQUE INDEX IF NOT EXISTS uq_follow_ups_auto
  ON follow_ups(contact_id)
  WHERE source = 'auto_interested';

ALTER TABLE follow_ups ENABLE ROW LEVEL SECURITY;

DROP POLICY IF EXISTS follow_ups_select ON follow_ups;
DROP POLICY IF EXISTS follow_ups_insert ON follow_ups;
DROP POLICY IF EXISTS follow_ups_update ON follow_ups;
DROP POLICY IF EXISTS follow_ups_delete ON follow_ups;

CREATE POLICY follow_ups_select ON follow_ups
  FOR SELECT USING (is_account_member(account_id));
CREATE POLICY follow_ups_insert ON follow_ups
  FOR INSERT WITH CHECK (is_account_member(account_id, 'agent'));
CREATE POLICY follow_ups_update ON follow_ups
  FOR UPDATE USING (is_account_member(account_id, 'agent'))
  WITH CHECK (is_account_member(account_id, 'agent'));
CREATE POLICY follow_ups_delete ON follow_ups
  FOR DELETE USING (is_account_member(account_id, 'agent'));

-- ---- follow_up_settings ---------------------------------------
CREATE TABLE IF NOT EXISTS follow_up_settings (
  account_id UUID PRIMARY KEY REFERENCES accounts(id) ON DELETE CASCADE,
  -- Create a follow-up for customers tagged "Interested but not purchased".
  auto_interested_enabled BOOLEAN NOT NULL DEFAULT FALSE,
  -- How long after the tag appears the follow-up falls due.
  auto_due_hours INTEGER NOT NULL DEFAULT 24
    CHECK (auto_due_hours BETWEEN 1 AND 720),
  updated_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
);

ALTER TABLE follow_up_settings ENABLE ROW LEVEL SECURITY;

DROP POLICY IF EXISTS follow_up_settings_select ON follow_up_settings;
DROP POLICY IF EXISTS follow_up_settings_insert ON follow_up_settings;
DROP POLICY IF EXISTS follow_up_settings_update ON follow_up_settings;

CREATE POLICY follow_up_settings_select ON follow_up_settings
  FOR SELECT USING (is_account_member(account_id));
CREATE POLICY follow_up_settings_insert ON follow_up_settings
  FOR INSERT WITH CHECK (is_account_member(account_id, 'admin'));
CREATE POLICY follow_up_settings_update ON follow_up_settings
  FOR UPDATE USING (is_account_member(account_id, 'admin'))
  WITH CHECK (is_account_member(account_id, 'admin'));
