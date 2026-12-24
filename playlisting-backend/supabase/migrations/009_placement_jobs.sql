-- ============================================================
-- Scheduler Phase 1: placement_jobs — "add this track, keep it, remove it"
--
-- Replaces scheduled_tasks, which could only say "remove at time X". One row
-- here follows a track through its whole life in a playlist:
--
--   scheduled → adding → in_playlist → removing → removed
--
-- plus the ways it can end early: cancelled, failed, not_found,
-- removal_blocked, duplicate_found.
--
-- This migration also moves ALL writes to the server: browsers keep reading
-- through RLS, but only edge functions may insert, update or delete.
--
-- Safe to run more than once. Runs as one transaction: all of it or none.
-- Run BEFORE deploying the `placements` and `run-placement-jobs` functions.
-- ============================================================

BEGIN;

-- ────────────────────────────────────────────────────────────
-- 1. The jobs table
-- ────────────────────────────────────────────────────────────

CREATE TABLE IF NOT EXISTS public.placement_jobs (
  id              UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  user_id         UUID NOT NULL REFERENCES public.profiles (id) ON DELETE CASCADE,
  playlist_id     TEXT NOT NULL REFERENCES public.playlists (id) ON DELETE CASCADE,
  track_id        TEXT NOT NULL REFERENCES public.tracks (id) ON DELETE CASCADE,

  -- 'placement' = add, then remove. 'removal' = the track is already in the
  -- playlist and only needs removing, so it starts life as in_playlist.
  kind            TEXT NOT NULL CHECK (kind IN ('placement', 'removal')),

  position        INTEGER CHECK (position >= 0),      -- 0-based, 0 = top (Spotify's way)
  add_at          TIMESTAMPTZ NOT NULL,               -- when to add (removal: when created)
  stay_minutes    INTEGER CHECK (stay_minutes >= 1),
  remove_at       TIMESTAMPTZ,                        -- expected time until added, then exact

  -- TEXT + CHECK rather than an enum: adding a status later is a plain ALTER,
  -- and enum values can never be dropped.
  status          TEXT NOT NULL DEFAULT 'scheduled' CHECK (status IN (
                    'scheduled', 'adding', 'in_playlist', 'removing', 'removed',
                    'cancelled', 'failed', 'not_found', 'removal_blocked', 'duplicate_found'
                  )),
  error           TEXT,
  added_at        TIMESTAMPTZ,                        -- when Spotify accepted the add
  removed_at      TIMESTAMPTZ,
  claimed_at      TIMESTAMPTZ,                        -- when a worker last picked it up
  -- Spotify accepted our DELETE but we could not confirm it yet. Lets the next
  -- run read "zero copies" as "removed" instead of "not found".
  delete_accepted BOOLEAN NOT NULL DEFAULT false,
  created_at      TIMESTAMPTZ NOT NULL DEFAULT now(),
  updated_at      TIMESTAMPTZ NOT NULL DEFAULT now(),

  -- A placement needs to know where to go and for how long; a removal has neither.
  CONSTRAINT placement_needs_position_and_stay
    CHECK (kind = 'removal' OR (position IS NOT NULL AND stay_minutes IS NOT NULL))
);

-- The worker asks "what is due?" every minute. Partial indexes hold only the
-- waiting rows, so they stay tiny however long the history grows.
CREATE INDEX IF NOT EXISTS idx_placement_jobs_due_adds
  ON public.placement_jobs (add_at) WHERE status = 'scheduled';
CREATE INDEX IF NOT EXISTS idx_placement_jobs_due_removals
  ON public.placement_jobs (remove_at) WHERE status = 'in_playlist';
-- The Schedules tab asks for "my latest 200".
CREATE INDEX IF NOT EXISTS idx_placement_jobs_user
  ON public.placement_jobs (user_id, created_at DESC);

-- Keep updated_at honest without every query having to remember it.
CREATE OR REPLACE FUNCTION public.set_updated_at()
RETURNS TRIGGER
LANGUAGE plpgsql
SET search_path = ''
AS $$
BEGIN
  NEW.updated_at := now();
  RETURN NEW;
END;
$$;

DROP TRIGGER IF EXISTS placement_jobs_updated_at ON public.placement_jobs;
CREATE TRIGGER placement_jobs_updated_at
  BEFORE UPDATE ON public.placement_jobs
  FOR EACH ROW EXECUTE FUNCTION public.set_updated_at();

-- ────────────────────────────────────────────────────────────
-- 2. Who may touch it
-- Two separate locks: GRANT decides which role may use the table at all, RLS
-- decides which rows. Browsers get SELECT and nothing else, on their own rows.
-- ────────────────────────────────────────────────────────────

ALTER TABLE public.placement_jobs ENABLE ROW LEVEL SECURITY;

REVOKE ALL ON public.placement_jobs FROM anon, authenticated;
GRANT SELECT ON public.placement_jobs TO authenticated;
GRANT ALL ON public.placement_jobs TO service_role;

DROP POLICY IF EXISTS "Users can view their own placement jobs" ON public.placement_jobs;
CREATE POLICY "Users can view their own placement jobs"
  ON public.placement_jobs FOR SELECT
  USING (auth.uid() = user_id);

-- ────────────────────────────────────────────────────────────
-- 3. Claiming due jobs
--
-- Two worker runs can overlap (a slow one is still busy when the next minute
-- starts). If both simply SELECTed due jobs, both would add the same track.
-- Instead, "find" and "mark as mine" happen in one statement:
--   FOR UPDATE   locks the row it picked
--   SKIP LOCKED  makes the other run pass over locked rows instead of waiting
-- so every job is handed to exactly one run.
-- ────────────────────────────────────────────────────────────

CREATE OR REPLACE FUNCTION public.claim_due_adds(p_limit INTEGER)
RETURNS SETOF public.placement_jobs
LANGUAGE sql
SET search_path = ''
AS $$
  UPDATE public.placement_jobs
  SET status = 'adding', claimed_at = now(), error = NULL
  WHERE id IN (
    SELECT id FROM public.placement_jobs
    WHERE status = 'scheduled' AND add_at <= now()
    ORDER BY add_at
    LIMIT p_limit
    FOR UPDATE SKIP LOCKED
  )
  RETURNING *;
$$;

CREATE OR REPLACE FUNCTION public.claim_due_removals(p_limit INTEGER)
RETURNS SETOF public.placement_jobs
LANGUAGE sql
SET search_path = ''
AS $$
  UPDATE public.placement_jobs
  SET status = 'removing', claimed_at = now()
  WHERE id IN (
    SELECT id FROM public.placement_jobs
    WHERE status = 'in_playlist'
      AND remove_at <= now()
      -- A job that just hit a Spotify error goes back to in_playlist, still due.
      -- Without this pause the same run would grab it again and again; with it,
      -- the retry waits for the next run.
      AND (claimed_at IS NULL OR claimed_at < now() - interval '45 seconds')
    ORDER BY remove_at
    LIMIT p_limit
    FOR UPDATE SKIP LOCKED
  )
  RETURNING *;
$$;

-- Postgres lets everybody execute a new function by default. These are for the
-- worker only.
REVOKE ALL ON FUNCTION public.claim_due_adds(INTEGER) FROM PUBLIC, anon, authenticated;
REVOKE ALL ON FUNCTION public.claim_due_removals(INTEGER) FROM PUBLIC, anon, authenticated;
GRANT EXECUTE ON FUNCTION public.claim_due_adds(INTEGER) TO service_role;
GRANT EXECUTE ON FUNCTION public.claim_due_removals(INTEGER) TO service_role;

-- ────────────────────────────────────────────────────────────
-- 4. New columns
-- ────────────────────────────────────────────────────────────

-- True when others can edit it. A collaborative playlist owned by someone else
-- is imported too.
ALTER TABLE public.playlists
  ADD COLUMN IF NOT EXISTS is_collaborative BOOLEAN NOT NULL DEFAULT false;

-- Follower-spike alert thresholds (used by the Insights phase): a day counts as
-- a spike at 5x the usual daily gain AND at least 100 new followers.
ALTER TABLE public.profiles
  ADD COLUMN IF NOT EXISTS spike_multiplier NUMERIC NOT NULL DEFAULT 5,
  ADD COLUMN IF NOT EXISTS spike_min_followers INTEGER NOT NULL DEFAULT 100;

-- ────────────────────────────────────────────────────────────
-- 5. Retire scheduled_tasks
-- ────────────────────────────────────────────────────────────

-- Stop the old worker FIRST. From here on its pending rows also exist as
-- placement_jobs, and it deletes every copy of a track without checking.
-- Removals pause until migration 010 starts the new worker.
DO $$
BEGIN
  IF to_regclass('cron.job') IS NOT NULL THEN
    PERFORM cron.unschedule(jobid)
    FROM cron.job WHERE jobname = 'run-scheduled-tasks-every-5-min';
  END IF;
END $$;

-- Copy each old row exactly once. migrated_at is what makes a re-run harmless:
-- without it, a job the user has since cleared would come back from the old table
-- and remove the track a second time.
ALTER TABLE public.scheduled_tasks ADD COLUMN IF NOT EXISTS migrated_at TIMESTAMPTZ;

WITH moved AS (
  UPDATE public.scheduled_tasks
  SET migrated_at = now()
  WHERE migrated_at IS NULL
    AND action_type = 'remove'   -- 'add' was never offered by the app or the worker
  RETURNING *
)
INSERT INTO public.placement_jobs
  (user_id, playlist_id, track_id, kind, add_at, remove_at, status, error, removed_at, created_at)
SELECT
  user_id, playlist_id, track_id, 'removal', created_at, scheduled_for,
  CASE status WHEN 'pending' THEN 'in_playlist' WHEN 'completed' THEN 'removed' ELSE 'failed' END,
  CASE status WHEN 'failed' THEN 'Failed in the previous scheduler, which did not record why.' END,
  CASE status WHEN 'completed' THEN scheduled_for END,
  created_at
FROM moved;

-- ────────────────────────────────────────────────────────────
-- 6. Browser writes off, everywhere the browser doesn't need them
--
-- The app never used most of these policies, but they were open doors: any
-- signed-in user could call the Data API directly and, for example, rename
-- tracks in the shared `tracks` table for everybody.
--
-- Kept on purpose: "Users can update their own profile". The login callback
-- saves the Spotify refresh token with the user's own session.
-- ────────────────────────────────────────────────────────────

DROP POLICY IF EXISTS "Users can insert their own scheduled tasks" ON public.scheduled_tasks;
DROP POLICY IF EXISTS "Users can update their own scheduled tasks" ON public.scheduled_tasks;
DROP POLICY IF EXISTS "Users can delete their own scheduled tasks" ON public.scheduled_tasks;

DROP POLICY IF EXISTS "Users can insert their own playlists" ON public.playlists;
DROP POLICY IF EXISTS "Users can update their own playlists" ON public.playlists;
DROP POLICY IF EXISTS "Users can delete their own playlists" ON public.playlists;

DROP POLICY IF EXISTS "Authenticated users can insert tracks" ON public.tracks;
DROP POLICY IF EXISTS "Authenticated users can update tracks" ON public.tracks;

DROP POLICY IF EXISTS "Users can insert tracks into their own playlists" ON public.playlist_tracks;
DROP POLICY IF EXISTS "Users can update tracks in their own playlists" ON public.playlist_tracks;
DROP POLICY IF EXISTS "Users can delete tracks from their own playlists" ON public.playlist_tracks;

DROP POLICY IF EXISTS "Users can insert their own track history" ON public.track_history;

-- Tell the Data API about the new table and functions right away.
NOTIFY pgrst, 'reload schema';

COMMIT;
