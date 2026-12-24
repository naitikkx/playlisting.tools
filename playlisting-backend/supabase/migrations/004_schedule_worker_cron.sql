-- ============================================================
-- M2 Slice 4: pg_cron — run the scheduled-tasks worker
-- Run in Supabase SQL Editor AFTER deploying the run-scheduled-tasks Edge Function.
--
-- SUPERSEDED BY 010_cron_with_vault.sql. Do not run this file on its own.
-- A real service_role key used to be pasted below. It has been replaced with a
-- placeholder because a key in a committed file is a leaked key (this one is
-- still in git history, so it must be rotated). Migration 010 schedules the
-- jobs with no key in the SQL at all: the secret is read from Supabase Vault.
-- ============================================================

-- Run the scheduled-tasks worker every 5 minutes so due removals fire promptly.
SELECT cron.schedule(
  'run-scheduled-tasks-every-5-min',
  '*/5 * * * *',
  $$
  SELECT net.http_post(
    url    := 'https://jqnemicgsjjuvgtackbr.supabase.co/functions/v1/run-scheduled-tasks',
    headers := jsonb_build_object(
      'Content-Type', 'application/json',
      'Authorization', 'Bearer <REDACTED-SERVICE-ROLE-KEY>'
    ),
    body   := '{}'::jsonb
  ) AS request_id;
  $$
);

-- ============================================================
-- Management:
--   SELECT * FROM cron.job;                          -- list jobs
--   SELECT cron.unschedule('run-scheduled-tasks-every-5-min');
-- ============================================================
