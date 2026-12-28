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

-- Gold / silver rate alerts — 10:30 AM IST, and once more at 11:00 AM IST.
-- pg_cron runs in UTC: 05:00 UTC = 10:30 IST, 05:30 UTC = 11:00 IST. Keep
-- the first time in step with the send time in Settings > Marketing &
-- alerts (10:30). The app only sends at or after that time, so a later
-- cron time still works but an earlier one sends nothing.
-- The 11:00 run is the retry. A customer is marked as sent only after
-- their message goes out, and every run skips customers already sent
-- today. So if 10:30 reached everyone, 11:00 sends nothing; if some or all
-- sends failed or ran out of time (a run sends for about 40 seconds, 8 at
-- a time), 11:00 sends to just those customers. It also reaches anyone who
-- subscribed between 10:30 and 11:00. There is no third try: to resend
-- by hand, call the cron URL below with the x-cron-secret header.
SELECT cron.schedule(
  'gold-rate-alerts',
  '0,30 5 * * *',
  $$
  SELECT net.http_get(
    url := '<APP_URL>/api/gold-rates/alerts/cron',
    headers := jsonb_build_object('x-cron-secret', '<CRON_SECRET>'),
    timeout_milliseconds := 55000
  );
  $$
);

-- Follow-ups — every 5 minutes: creates the automatic "Interested but not
-- purchased" follow-ups (when switched on in Follow-ups) and pushes a
-- reminder for every follow-up that has fallen due.
SELECT cron.schedule(
  'follow-ups',
  '*/5 * * * *',
  $$
  SELECT net.http_get(
    url := '<APP_URL>/api/follow-ups/cron',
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

-- Birthday wishes — 10:00 AM IST, and once more at 10:30 AM IST.
-- 04:30 UTC = 10:00 IST, 05:00 UTC = 10:30 IST. Keep the first time in
-- step with the send time in Settings > Marketing & alerts > Birthday
-- wishes (the app only sends at or after that time). The second run only
-- retries customers not yet wished this year, so nobody gets two messages.
SELECT cron.schedule(
  'birthday-wishes',
  '30 4,5 * * *',
  $$
  SELECT net.http_get(
    url := '<APP_URL>/api/birthday-wishes/cron',
    headers := jsonb_build_object('x-cron-secret', '<CRON_SECRET>'),
    timeout_milliseconds := 55000
  );
  $$
);

-- Audience tags — "New customer" and "Interested but not purchased" are set
-- automatically from chat history and purchases (migration 042). Runs at
-- 5 minutes past every hour; it is plain SQL, so it needs no app URL or secret.
SELECT cron.schedule(
  'audience-tags',
  '5 * * * *',
  $$ SELECT public.refresh_audience_tags(); $$
);

-- Check: SELECT jobname, schedule, active FROM cron.job;
-- Last calls: SELECT * FROM net._http_response ORDER BY created DESC LIMIT 10;
-- Remove:    SELECT cron.unschedule('gold-rate-alerts');
