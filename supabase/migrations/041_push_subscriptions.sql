-- ============================================================
-- 041_push_subscriptions.sql
--
-- Phone / browser addresses for web push notifications. One row per
-- device a team member enabled notifications on. When a customer
-- message arrives, the webhook sends a push to every device of the
-- account's members.
--
-- Rows are written by /api/push/subscribe with the service role after
-- the caller is authenticated; members can read and delete their own
-- rows directly. Expired addresses are removed by the sender.
--
-- Idempotent — safe to run multiple times.
-- ============================================================

CREATE TABLE IF NOT EXISTS push_subscriptions (
  id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  account_id UUID NOT NULL REFERENCES accounts(id) ON DELETE CASCADE,
  user_id UUID NOT NULL REFERENCES auth.users(id) ON DELETE CASCADE,
  endpoint TEXT NOT NULL UNIQUE,
  p256dh TEXT NOT NULL,
  auth TEXT NOT NULL,
  user_agent TEXT,
  created_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
);

CREATE INDEX IF NOT EXISTS idx_push_subscriptions_account
  ON push_subscriptions(account_id);
CREATE INDEX IF NOT EXISTS idx_push_subscriptions_user
  ON push_subscriptions(user_id);

ALTER TABLE push_subscriptions ENABLE ROW LEVEL SECURITY;

DROP POLICY IF EXISTS push_subscriptions_select ON push_subscriptions;
DROP POLICY IF EXISTS push_subscriptions_delete ON push_subscriptions;

CREATE POLICY push_subscriptions_select ON push_subscriptions
  FOR SELECT USING (user_id = auth.uid() AND is_account_member(account_id));
CREATE POLICY push_subscriptions_delete ON push_subscriptions
  FOR DELETE USING (user_id = auth.uid());
-- No INSERT / UPDATE policy on purpose: only the service role writes.
