-- ============================================================
-- Phase 1.3: pg_cron — Schedule the Sync Engine
-- Run in Supabase SQL Editor AFTER deploying the Edge Function
--
-- BEFORE RUNNING: Replace <YOUR_SERVICE_ROLE_KEY> with your
-- actual Supabase service role key from Dashboard → Settings → API
-- ============================================================

-- 1. Enable required extensions
-- pg_cron: Cron-based job scheduler inside Postgres
-- pg_net:  HTTP client that can call external URLs from SQL
CREATE EXTENSION IF NOT EXISTS pg_cron;
CREATE EXTENSION IF NOT EXISTS pg_net WITH SCHEMA extensions;

-- 2. Schedule the sync-playlists Edge Function to run every 15 minutes
-- pg_cron fires → pg_net makes an HTTP POST → Edge Function syncs playlists
SELECT cron.schedule(
  'sync-playlists-every-15-min',       -- Job name (used to manage/delete later)
  '*/15 * * * *',                       -- Every 15 minutes
  $$
  SELECT net.http_post(
    url    := 'https://jqnemicgsjjuvgtackbr.supabase.co/functions/v1/sync-playlists',
    headers := jsonb_build_object(
      'Content-Type', 'application/json',
      'Authorization', 'Bearer eyJhbGciOiJIUzI1NiIsInR5cCI6IkpXVCJ9.eyJpc3MiOiJzdXBhYmFzZSIsInJlZiI6ImpxbmVtaWNnc2pqdXZndGFja2JyIiwicm9sZSI6InNlcnZpY2Vfcm9sZSIsImlhdCI6MTc4MzczMjY3OCwiZXhwIjoyMDk5MzA4Njc4fQ.XHG8xbLW-0DeGnENZiSi6GJFAU7ZWGY9HB0ahYSXyJw'
    ),
    body   := '{}'::jsonb
  ) AS request_id;
  $$
);

-- ============================================================
-- Useful management commands (run manually as needed):
--
-- View all scheduled jobs:
--   SELECT * FROM cron.job;
--
-- View recent job runs:
--   SELECT * FROM cron.job_run_details ORDER BY start_time DESC LIMIT 20;
--
-- Unschedule the sync job:
--   SELECT cron.unschedule('sync-playlists-every-15-min');
--
-- Change to every 5 minutes (more aggressive):
--   SELECT cron.schedule('sync-playlists-every-15-min', '*/5 * * * *', $$ ... $$);
-- ============================================================
