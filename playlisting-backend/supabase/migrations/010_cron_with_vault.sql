-- ============================================================
-- Scheduler Phase 1: cron jobs without keys in the SQL
--
-- Migrations 003 and 004 had the service_role key written into them, so
-- committing them published it. Here the job reads what it needs from Supabase
-- Vault (encrypted storage inside Postgres) at the moment it runs.
--
-- It also needs far less power: the cron job used to send a key that opens the
-- whole database. Now it sends a password (x-cron-secret) that is good for one
-- thing only, "start the worker".
--
-- BEFORE RUNNING
--   1. The new functions are deployed and the CRON_SECRET function secret is set.
--   2. Two Vault entries exist. Create them in the SQL editor, NOT in this file:
--        select vault.create_secret('https://<project-ref>.supabase.co', 'project_url');
--        select vault.create_secret('<same value as CRON_SECRET>', 'cron_secret');
--
-- Safe to run more than once.
-- ============================================================

BEGIN;

CREATE EXTENSION IF NOT EXISTS pg_cron;
CREATE EXTENSION IF NOT EXISTS pg_net WITH SCHEMA extensions;

-- Stop here with a clear message if the Vault entries are missing. Otherwise the
-- jobs would be created happily and then fail every minute where nobody looks.
DO $$
DECLARE
  missing TEXT;
BEGIN
  SELECT string_agg(needed, ', ') INTO missing
  FROM unnest(ARRAY['project_url', 'cron_secret']) AS needed
  WHERE NOT EXISTS (
    SELECT 1 FROM vault.decrypted_secrets s
    WHERE s.name = needed AND s.decrypted_secret <> ''
  );
  IF missing IS NOT NULL THEN
    RAISE EXCEPTION 'Missing Vault secret(s): %. See BEFORE RUNNING at the top of this file.', missing;
  END IF;
END $$;

-- Remove old versions. Selecting from cron.job means "if present"; calling
-- cron.unschedule('name') directly raises an error when there is no such job.
SELECT cron.unschedule(jobid)
FROM cron.job
WHERE jobname IN (
  'sync-playlists-every-15-min',
  'run-scheduled-tasks-every-5-min',
  'run-placement-jobs-every-minute'
);

-- Between $$ and $$ is stored as text and only executed on schedule, so Vault is
-- read afresh on every run. Changing the secret later needs no new migration:
--   select vault.update_secret(
--     (select id from vault.secrets where name = 'cron_secret'), '<new value>');
SELECT cron.schedule(
  'sync-playlists-every-15-min',
  '*/15 * * * *',
  $$
  SELECT net.http_post(
    url     := (SELECT decrypted_secret FROM vault.decrypted_secrets WHERE name = 'project_url')
               || '/functions/v1/sync-playlists',
    headers := jsonb_build_object(
      'Content-Type', 'application/json',
      'x-cron-secret', (SELECT decrypted_secret FROM vault.decrypted_secrets WHERE name = 'cron_secret')
    ),
    body    := '{}'::jsonb
  ) AS request_id;
  $$
);

SELECT cron.schedule(
  'run-placement-jobs-every-minute',
  '* * * * *',
  $$
  SELECT net.http_post(
    url     := (SELECT decrypted_secret FROM vault.decrypted_secrets WHERE name = 'project_url')
               || '/functions/v1/run-placement-jobs',
    headers := jsonb_build_object(
      'Content-Type', 'application/json',
      'x-cron-secret', (SELECT decrypted_secret FROM vault.decrypted_secrets WHERE name = 'cron_secret')
    ),
    body    := '{}'::jsonb
  ) AS request_id;
  $$
);

COMMIT;

-- ============================================================
-- Checking on it:
--   SELECT jobname, schedule, active FROM cron.job;
--   SELECT * FROM cron.job_run_details ORDER BY start_time DESC LIMIT 20;
--
-- cron only records that the request was SENT. What the function answered is in:
--   SELECT created, status_code, timed_out, content
--   FROM net._http_response ORDER BY created DESC LIMIT 20;
-- "timed_out" is normal for a busy run: pg_net stops listening after 2 seconds,
-- the function carries on working. A 401 means the two secrets don't match.
-- ============================================================
