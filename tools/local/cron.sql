-- LOCAL ONLY: same jobs as scripts/schedule-cron.sql, pointed at the app on this machine.
CREATE EXTENSION IF NOT EXISTS pg_cron;
CREATE EXTENSION IF NOT EXISTS pg_net;

-- Gold / silver rate alerts — every 15 minutes here so local tests can send
-- soon after changing the time. Production runs once a day at 10:30 AM IST
-- (scripts/schedule-cron.sql).
SELECT cron.schedule(
  'gold-rate-alerts',
  '*/15 * * * *',
  $$
  SELECT net.http_get(
    url := 'http://host.docker.internal:3000/api/gold-rates/alerts/cron',
    headers := jsonb_build_object('x-cron-secret', 'local-cron-secret'),
    timeout_milliseconds := 55000
  );
  $$
);

-- Follow-up reminders and automatic follow-ups — every 5 minutes.
SELECT cron.schedule(
  'follow-ups',
  '*/5 * * * *',
  $$
  SELECT net.http_get(
    url := 'http://host.docker.internal:3000/api/follow-ups/cron',
    headers := jsonb_build_object('x-cron-secret', 'local-cron-secret'),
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
    url := 'http://host.docker.internal:3000/api/automations/cron',
    headers := jsonb_build_object('x-cron-secret', 'local-cron-secret'),
    timeout_milliseconds := 55000
  );
  $$
);

-- Birthday wishes — every 15 minutes here so local tests can send soon after
-- changing the time. Production runs at 10:00 and 10:30 AM IST
-- (scripts/schedule-cron.sql).
SELECT cron.schedule(
  'birthday-wishes',
  '*/15 * * * *',
  $$
  SELECT net.http_get(
    url := 'http://host.docker.internal:3000/api/birthday-wishes/cron',
    headers := jsonb_build_object('x-cron-secret', 'local-cron-secret'),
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

-- Turn rate alerts on for the test shop, sending at 10:30 AM IST.
INSERT INTO gold_rate_alert_settings (account_id, enabled, template_name, send_hour_ist, send_minute_ist)
SELECT p.account_id, TRUE, 'gold_rate_alert', 10, 30
FROM profiles p JOIN auth.users u ON u.id = p.user_id
WHERE u.email = 'owner@pj.local'
ON CONFLICT (account_id) DO UPDATE
  SET enabled = TRUE, template_name = 'gold_rate_alert', send_hour_ist = 10, send_minute_ist = 30;
