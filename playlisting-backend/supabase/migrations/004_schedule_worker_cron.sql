-- ============================================================
-- M2 Slice 4: pg_cron — run the scheduled-tasks worker
-- Run in Supabase SQL Editor AFTER deploying the run-scheduled-tasks Edge Function.
--
-- BEFORE RUNNING: Replace <YOUR_SERVICE_ROLE_KEY> with your actual
-- Supabase service role key (Dashboard → Settings → API).
-- (pg_cron + pg_net were already enabled by migration 003.)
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
      'Authorization', 'Bearer eyJhbGciOiJIUzI1NiIsInR5cCI6IkpXVCJ9.eyJpc3MiOiJzdXBhYmFzZSIsInJlZiI6ImpxbmVtaWNnc2pqdXZndGFja2JyIiwicm9sZSI6InNlcnZpY2Vfcm9sZSIsImlhdCI6MTc4MzczMjY3OCwiZXhwIjoyMDk5MzA4Njc4fQ.XHG8xbLW-0DeGnENZiSi6GJFAU7ZWGY9HB0ahYSXyJw'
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
