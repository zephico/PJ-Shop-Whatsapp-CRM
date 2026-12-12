-- ============================================================
-- Schedule the app's cron endpoints from Supabase (pg_cron + pg_net).
--
-- Run ONCE in the Supabase SQL editor of the project the app uses,
-- after replacing the two placeholders. Not a migration on purpose:
-- it holds the app URL and the cron secret, which differ per
-- environment and must not be committed.
--
--   <APP_URL>      e.g. https://main.xxxxx.amplifyapp.com (no trailing /)
--   <CRON_SECRET>  same value as the CRON_SECRET env var in Amplify
--
-- Re-running replaces the jobs (cron.schedule upserts by job name).
-- ============================================================

CREATE EXTENSION IF NOT EXISTS pg_cron;
CREATE EXTENSION IF NOT EXISTS pg_net;

-- Gold / silver rate alerts — every 15 minutes.
SELECT cron.schedule(
  'gold-rate-alerts',
  '*/15 * * * *',
  $$
  SELECT net.http_get(
    url := '<APP_URL>/api/gold-rates/alerts/cron',
    headers := jsonb_build_object('x-cron-secret', '<CRON_SECRET>'),
    timeout_milliseconds := 55000
  );
  $$
);

-- Automation "wait" steps — every 5 minutes. The automations route
-- reads AUTOMATION_CRON_SECRET; set it to the same value as CRON_SECRET.
SELECT cron.schedule(
  'automation-pending',
  '*/5 * * * *',
  $$
  SELECT net.http_get(
    url := '<APP_URL>/api/automations/cron',
    headers := jsonb_build_object('x-cron-secret', '<CRON_SECRET>'),
    timeout_milliseconds := 55000
  );
  $$
);

-- Check: SELECT jobname, schedule, active FROM cron.job;
-- Last calls: SELECT * FROM net._http_response ORDER BY created DESC LIMIT 10;
-- Remove:    SELECT cron.unschedule('gold-rate-alerts');
