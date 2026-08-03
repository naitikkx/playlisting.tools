-- ============================================================
-- M3 Slice 1: playlist_stats — daily follower snapshots
--
-- Spotify's API only returns a playlist's CURRENT follower count, not history.
-- To chart growth over time we snapshot it once per day. Track-count history is
-- derived from track_history instead (no snapshot needed).
--
-- Designed so a future historical backfill (e.g. Chartmetric) is just inserting
-- older-dated rows — no schema change required.
-- ============================================================

CREATE TABLE IF NOT EXISTS playlist_stats (
  id             BIGINT GENERATED ALWAYS AS IDENTITY PRIMARY KEY,
  playlist_id    TEXT NOT NULL REFERENCES playlists (id) ON DELETE CASCADE,
  captured_on    DATE NOT NULL DEFAULT (now() AT TIME ZONE 'utc')::date,
  follower_count INTEGER NOT NULL,
  created_at     TIMESTAMPTZ NOT NULL DEFAULT now(),

  -- One snapshot per playlist per day (a re-sync just updates the day's value).
  UNIQUE (playlist_id, captured_on)
);

-- Fast time-series reads: "all stats for this playlist, oldest first".
CREATE INDEX IF NOT EXISTS idx_playlist_stats_playlist
  ON playlist_stats (playlist_id, captured_on);

-- RLS: a user can read stats only for playlists they own. Writes come from the
-- sync engine via the service role (which bypasses RLS), so no insert policy.
ALTER TABLE playlist_stats ENABLE ROW LEVEL SECURITY;

CREATE POLICY "Users can view stats for their own playlists"
  ON playlist_stats FOR SELECT
  USING (
    EXISTS (
      SELECT 1 FROM playlists
      WHERE playlists.id = playlist_stats.playlist_id
        AND playlists.user_id = auth.uid()
    )
  );
