/**
 * Database row types — mirror the Supabase schema (playlisting-backend/supabase/schema.sql).
 * Keep these in sync with the tables; they are our single source of truth for the
 * shapes that flow from Postgres into React.
 */

export interface Playlist {
  id: string;
  user_id: string;
  name: string;
  description: string;
  cover_url: string | null;
  follower_count: number;
  snapshot_id: string | null;
  last_synced_at: string;
}

export interface Track {
  id: string;
  title: string;
  artist_name: string;
  album_art_url: string | null;
}

/** A playlist plus its current track count — the shape the sidebar renders. */
export interface PlaylistSummary {
  id: string;
  name: string;
  cover_url: string | null;
  follower_count: number;
  trackCount: number;
}

/** One row of a playlist's tracklist: the track plus its playlist-specific info. */
export interface PlaylistTrack {
  position: number;
  added_at: string;
  track: Track;
}

/** A single playlist's header metadata + ordered tracklist — the tracklist view. */
export interface PlaylistDetail {
  id: string;
  name: string;
  follower_count: number;
  last_synced_at: string;
  tracks: PlaylistTrack[];
}

// ── Enums (mirror the Postgres enum types) ──
export type TrackActionType = "added" | "removed";
export type ScheduledActionType = "add" | "remove";
export type TaskStatus = "pending" | "completed" | "failed";

/** One churn-log entry — a track added to or removed from a playlist. */
export interface HistoryEntry {
  id: string;
  action: TrackActionType;
  acted_at: string;
  track: Pick<Track, "title" | "artist_name">;
}

/** One daily follower snapshot (from playlist_stats). */
export interface FollowerStat {
  captured_on: string; // YYYY-MM-DD
  follower_count: number;
}

/** A point in a derived time-series (e.g. track count over time). */
export interface CountPoint {
  date: string; // YYYY-MM-DD
  count: number;
}

/** One bucket of the track-age distribution (how long tracks have been on the playlist). */
export interface AgeBucket {
  bucket: string;
  count: number;
}

/** Adds vs removes in a period, plus the running total at the end of it. */
export interface ChurnPoint {
  period: string;
  added: number;
  removed: number;
  total: number;
}

/** An artist and how many of the playlist's tracks they appear on. */
export interface ArtistCount {
  artist: string;
  count: number;
}

/** A Spotify search result (candidate track to add). */
export interface SearchTrack {
  id: string;
  title: string;
  artist_name: string;
  album_art_url: string | null;
  uri: string;
}

/** A pending/complete future operation (e.g. "remove this track on Aug 3"). */
export interface ScheduledTask {
  id: string;
  action_type: ScheduledActionType;
  scheduled_for: string;
  status: TaskStatus;
  track: Pick<Track, "title" | "artist_name">;
}
