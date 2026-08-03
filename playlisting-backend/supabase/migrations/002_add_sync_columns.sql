-- ============================================================
-- Phase 1.3 Migration: Add columns needed by the Sync Engine
-- Run in Supabase SQL Editor AFTER schema.sql (Phase 1.2)
-- ============================================================

-- 1. Add snapshot_id to playlists
-- Spotify assigns a unique snapshot_id to each version of a playlist.
-- We compare this against the API response to detect changes without
-- fetching the full tracklist every time.
ALTER TABLE playlists ADD COLUMN IF NOT EXISTS snapshot_id TEXT;

-- 2. Add spotify_refresh_token to profiles
-- The background sync engine needs to call the Spotify API on behalf of each user.
-- Spotify access tokens expire in 1 hour, so we store the long-lived refresh token
-- and exchange it for a fresh access token on each sync run.
ALTER TABLE profiles ADD COLUMN IF NOT EXISTS spotify_refresh_token TEXT;
