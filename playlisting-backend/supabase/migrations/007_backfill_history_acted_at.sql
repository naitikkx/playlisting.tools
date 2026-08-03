-- ============================================================
-- Fix: correct the acted_at of "added" churn events.
--
-- The initial import logged every existing track as an "added" event stamped
-- with the import time (~now), not the track's real added time. That made the
-- History pane show everything as "added 1 day ago" and skewed the Track
-- Turnover chart (a fake spike at the import month).
--
-- playlist_tracks.added_at holds the REAL Spotify add time, so we backfill from
-- it. Idempotent — re-running sets the same values. (Rows for tracks since
-- removed can't be matched and keep their import time; negligible.)
-- ============================================================

UPDATE track_history th
SET acted_at = pt.added_at
FROM playlist_tracks pt
WHERE th.action = 'added'
  AND th.playlist_id = pt.playlist_id
  AND th.track_id = pt.track_id;
