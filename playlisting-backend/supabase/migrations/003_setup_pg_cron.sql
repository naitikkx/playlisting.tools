-- ============================================================
-- Phase 1.3: pg_cron — Schedule the Sync Engine
-- Run in Supabase SQL Editor AFTER deploying the Edge Function
--
-- SUPERSEDED BY 010_cron_with_vault.sql. Do not run this file on its own.
-- A real service_role key used to be pasted below. It has been replaced with a
-- placeholder because a key in a committed file is a leaked key (this one is
-- still in git history, so it must be rotated). Migration 010 schedules the
-- jobs with no key in the SQL at all: the secret is read from Supabase Vault.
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
      'Authorization', 'Bearer <REDACTED-SERVICE-ROLE-KEY>'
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
