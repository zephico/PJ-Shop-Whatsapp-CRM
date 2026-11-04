-- ============================================================
-- 036_conversation_human_mode.sql — per-conversation "human mode".
--
-- While human_mode_until is in the future, the WhatsApp webhook skips
-- every automated responder (Phase 1 menu, flows, content-triggered
-- automations) for that conversation so an agent can chat without the
-- bot talking over them. It is a timestamp, not a boolean, so expiry
-- needs no cron job: the webhook just compares it with now().
-- ============================================================

ALTER TABLE conversations
  ADD COLUMN IF NOT EXISTS human_mode_until TIMESTAMPTZ;
