-- ============================================================
-- Phase 1.2: Database Schema — Spotify Curator Command Center
-- Run this entire file in the Supabase SQL Editor (Dashboard → SQL Editor → New Query)
-- ============================================================


-- ────────────────────────────────────────────────────────────
-- 1. CUSTOM ENUM TYPES
-- ────────────────────────────────────────────────────────────

-- Tracks whether a song was added to or removed from a playlist (for history logs).
CREATE TYPE track_action AS ENUM ('added', 'removed');

-- The type of scheduled future operation.
CREATE TYPE scheduled_action_type AS ENUM ('add', 'remove');

-- The execution status of a scheduled task.
CREATE TYPE task_status AS ENUM ('pending', 'completed', 'failed');


-- ────────────────────────────────────────────────────────────
-- 2. TABLES
-- ────────────────────────────────────────────────────────────

-- 2a. profiles
-- Extends Supabase auth.users with curator-specific metadata.
-- A trigger (defined below) auto-inserts a row here on signup.
CREATE TABLE profiles (
  id           UUID PRIMARY KEY REFERENCES auth.users (id) ON DELETE CASCADE,
  email        TEXT,
  display_name TEXT,
  spotify_user_id TEXT,
  instagram_handle TEXT,          -- nullable, optional social link
  avatar_url   TEXT,
  created_at   TIMESTAMPTZ DEFAULT now() NOT NULL
);

-- 2b. playlists
-- Cached copy of the curator's Spotify playlists.
-- PK is the Spotify playlist ID (a string like "37i9dQZF1DXcBWIGoYBM5M").
CREATE TABLE playlists (
  id             TEXT PRIMARY KEY,                                 -- Spotify Playlist ID
  user_id        UUID NOT NULL REFERENCES profiles (id) ON DELETE CASCADE,
  name           TEXT NOT NULL,
  description    TEXT DEFAULT '',
  cover_url      TEXT,
  follower_count INTEGER DEFAULT 0,
  last_synced_at TIMESTAMPTZ DEFAULT now() NOT NULL
);

-- 2c. tracks
-- Global cache of Spotify track metadata. Shared across all users —
-- if two curators have the same song, we only store its metadata once.
CREATE TABLE tracks (
  id            TEXT PRIMARY KEY,                                   -- Spotify Track ID
  title         TEXT NOT NULL,
  artist_name   TEXT NOT NULL,
  album_art_url TEXT
);

-- 2d. playlist_tracks
-- Junction table: the *current* active tracklist of each playlist.
-- Composite PK ensures a track can only appear once per playlist.
CREATE TABLE playlist_tracks (
  playlist_id TEXT NOT NULL REFERENCES playlists (id) ON DELETE CASCADE,
  track_id    TEXT NOT NULL REFERENCES tracks (id) ON DELETE CASCADE,
  added_at    TIMESTAMPTZ DEFAULT now() NOT NULL,
  position    INTEGER NOT NULL DEFAULT 0,

  PRIMARY KEY (playlist_id, track_id)
);

-- 2e. track_history
-- Immutable audit log of all playlist churn (adds & removes).
CREATE TABLE track_history (
  id          UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  user_id     UUID NOT NULL REFERENCES profiles (id) ON DELETE CASCADE,
  playlist_id TEXT NOT NULL REFERENCES playlists (id) ON DELETE CASCADE,
  track_id    TEXT NOT NULL REFERENCES tracks (id) ON DELETE CASCADE,
  action      track_action NOT NULL,
  acted_at    TIMESTAMPTZ DEFAULT now() NOT NULL
);

-- 2f. scheduled_tasks
-- Queue for future actions (e.g., "remove this song in 30 days").
-- A pg_cron job (Phase 4) will poll this table hourly for expired tasks.
CREATE TABLE scheduled_tasks (
  id            UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  user_id       UUID NOT NULL REFERENCES profiles (id) ON DELETE CASCADE,
  playlist_id   TEXT NOT NULL REFERENCES playlists (id) ON DELETE CASCADE,
  track_id      TEXT NOT NULL REFERENCES tracks (id) ON DELETE CASCADE,
  action_type   scheduled_action_type NOT NULL,
  scheduled_for TIMESTAMPTZ NOT NULL,
  status        task_status NOT NULL DEFAULT 'pending',
  created_at    TIMESTAMPTZ DEFAULT now() NOT NULL
);


-- ────────────────────────────────────────────────────────────
-- 3. AUTO-PROFILE TRIGGER
-- Automatically creates a `profiles` row whenever a new user
-- signs up via Supabase Auth (Spotify OAuth in our case).
-- ────────────────────────────────────────────────────────────

CREATE OR REPLACE FUNCTION public.handle_new_user()
RETURNS TRIGGER
LANGUAGE plpgsql
SECURITY DEFINER          -- runs with table-owner privileges so it can insert into profiles
SET search_path = ''      -- defensive: prevents search_path hijacking
AS $$
BEGIN
  INSERT INTO public.profiles (id, email, display_name, avatar_url)
  VALUES (
    NEW.id,
    NEW.email,
    COALESCE(NEW.raw_user_meta_data ->> 'full_name', NEW.raw_user_meta_data ->> 'name', ''),
    COALESCE(NEW.raw_user_meta_data ->> 'avatar_url', '')
  );
  RETURN NEW;
END;
$$;

-- Fire the function after every INSERT on auth.users.
CREATE TRIGGER on_auth_user_created
  AFTER INSERT ON auth.users
  FOR EACH ROW
  EXECUTE FUNCTION public.handle_new_user();


-- ────────────────────────────────────────────────────────────
-- 4. ROW LEVEL SECURITY (RLS)
-- Every table gets RLS enabled. Policies ensure authenticated
-- users can only touch rows tied to their own user_id.
-- ────────────────────────────────────────────────────────────

-- 4a. profiles ──────────────────────────────────────────────
ALTER TABLE profiles ENABLE ROW LEVEL SECURITY;

CREATE POLICY "Users can view their own profile"
  ON profiles FOR SELECT
  USING (auth.uid() = id);

CREATE POLICY "Users can update their own profile"
  ON profiles FOR UPDATE
  USING (auth.uid() = id)
  WITH CHECK (auth.uid() = id);

-- 4b. playlists ─────────────────────────────────────────────
ALTER TABLE playlists ENABLE ROW LEVEL SECURITY;

CREATE POLICY "Users can view their own playlists"
  ON playlists FOR SELECT
  USING (auth.uid() = user_id);

CREATE POLICY "Users can insert their own playlists"
  ON playlists FOR INSERT
  WITH CHECK (auth.uid() = user_id);

CREATE POLICY "Users can update their own playlists"
  ON playlists FOR UPDATE
  USING (auth.uid() = user_id)
  WITH CHECK (auth.uid() = user_id);

CREATE POLICY "Users can delete their own playlists"
  ON playlists FOR DELETE
  USING (auth.uid() = user_id);

-- 4c. tracks (shared metadata cache) ───────────────────────
-- Tracks are global metadata — any authenticated user can read or insert.
-- No user_id column exists because track info is shared across curators.
ALTER TABLE tracks ENABLE ROW LEVEL SECURITY;

CREATE POLICY "Authenticated users can view all tracks"
  ON tracks FOR SELECT
  USING (auth.role() = 'authenticated');

CREATE POLICY "Authenticated users can insert tracks"
  ON tracks FOR INSERT
  WITH CHECK (auth.role() = 'authenticated');

CREATE POLICY "Authenticated users can update tracks"
  ON tracks FOR UPDATE
  USING (auth.role() = 'authenticated')
  WITH CHECK (auth.role() = 'authenticated');

-- 4d. playlist_tracks ──────────────────────────────────────
-- Access is scoped by checking ownership of the parent playlist.
ALTER TABLE playlist_tracks ENABLE ROW LEVEL SECURITY;

CREATE POLICY "Users can view tracks in their own playlists"
  ON playlist_tracks FOR SELECT
  USING (
    EXISTS (
      SELECT 1 FROM playlists
      WHERE playlists.id = playlist_tracks.playlist_id
        AND playlists.user_id = auth.uid()
    )
  );

CREATE POLICY "Users can insert tracks into their own playlists"
  ON playlist_tracks FOR INSERT
  WITH CHECK (
    EXISTS (
      SELECT 1 FROM playlists
      WHERE playlists.id = playlist_tracks.playlist_id
        AND playlists.user_id = auth.uid()
    )
  );

CREATE POLICY "Users can update tracks in their own playlists"
  ON playlist_tracks FOR UPDATE
  USING (
    EXISTS (
      SELECT 1 FROM playlists
      WHERE playlists.id = playlist_tracks.playlist_id
        AND playlists.user_id = auth.uid()
    )
  )
  WITH CHECK (
    EXISTS (
      SELECT 1 FROM playlists
      WHERE playlists.id = playlist_tracks.playlist_id
        AND playlists.user_id = auth.uid()
    )
  );

CREATE POLICY "Users can delete tracks from their own playlists"
  ON playlist_tracks FOR DELETE
  USING (
    EXISTS (
      SELECT 1 FROM playlists
      WHERE playlists.id = playlist_tracks.playlist_id
        AND playlists.user_id = auth.uid()
    )
  );

-- 4e. track_history ────────────────────────────────────────
ALTER TABLE track_history ENABLE ROW LEVEL SECURITY;

CREATE POLICY "Users can view their own track history"
  ON track_history FOR SELECT
  USING (auth.uid() = user_id);

CREATE POLICY "Users can insert their own track history"
  ON track_history FOR INSERT
  WITH CHECK (auth.uid() = user_id);

-- 4f. scheduled_tasks ──────────────────────────────────────
ALTER TABLE scheduled_tasks ENABLE ROW LEVEL SECURITY;

CREATE POLICY "Users can view their own scheduled tasks"
  ON scheduled_tasks FOR SELECT
  USING (auth.uid() = user_id);

CREATE POLICY "Users can insert their own scheduled tasks"
  ON scheduled_tasks FOR INSERT
  WITH CHECK (auth.uid() = user_id);

CREATE POLICY "Users can update their own scheduled tasks"
  ON scheduled_tasks FOR UPDATE
  USING (auth.uid() = user_id)
  WITH CHECK (auth.uid() = user_id);

CREATE POLICY "Users can delete their own scheduled tasks"
  ON scheduled_tasks FOR DELETE
  USING (auth.uid() = user_id);


-- ────────────────────────────────────────────────────────────
-- 5. PERFORMANCE INDEXES
-- ────────────────────────────────────────────────────────────

-- Fast lookup of playlists by owner.
CREATE INDEX idx_playlists_user_id ON playlists (user_id);

-- Fast lookup of tracks within a playlist, ordered by position.
CREATE INDEX idx_playlist_tracks_playlist_id ON playlist_tracks (playlist_id, position);

-- Fast history queries: "show me all churn for this playlist".
CREATE INDEX idx_track_history_playlist_id ON track_history (playlist_id, acted_at DESC);

-- Fast history queries: "show me all my actions".
CREATE INDEX idx_track_history_user_id ON track_history (user_id, acted_at DESC);

-- pg_cron will query this: "find all pending tasks whose time has come".
CREATE INDEX idx_scheduled_tasks_pending ON scheduled_tasks (scheduled_for)
  WHERE status = 'pending';


-- ============================================================
-- ✅ DONE — Schema is ready.
-- Next: Enable Realtime on the tables that need live updates
-- (playlists, playlist_tracks, scheduled_tasks) via the
-- Supabase Dashboard → Database → Replication.
-- ============================================================
