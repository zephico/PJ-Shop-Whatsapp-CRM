-- ============================================================
-- 040_gold_rate_send_minute.sql
--
-- Lets daily / weekly rate alerts go out at a time such as 10:30 IST,
-- not only on the hour.
--
-- Idempotent — safe to run multiple times.
-- ============================================================

ALTER TABLE gold_rate_alert_settings
  ADD COLUMN IF NOT EXISTS send_minute_ist INTEGER NOT NULL DEFAULT 0
    CHECK (send_minute_ist BETWEEN 0 AND 59);
