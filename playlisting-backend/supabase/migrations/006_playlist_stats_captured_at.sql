-- ============================================================
-- M3 hardening: record WHEN each follower snapshot was actually taken.
--
-- playlist_stats stores one row per (playlist, UTC date), whose follower_count
-- is the day's LATEST reading. Until now we didn't record when that reading
-- happened (created_at = the day's FIRST sync — a mismatch). captured_at fixes
-- that: the engine sets it on every upsert, so it always matches follower_count.
--
-- Lets us audit capture-time jitter and, if ever needed, normalize to a fixed
-- time — without any change to how snapshots are written today.
-- ============================================================

ALTER TABLE playlist_stats
  ADD COLUMN IF NOT EXISTS captured_at TIMESTAMPTZ NOT NULL DEFAULT now();
