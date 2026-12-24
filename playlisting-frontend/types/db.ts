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

/** One churn-log entry — a track added to or removed from a playlist. */
export interface HistoryEntry {
  id: string;
  action: TrackActionType;
  acted_at: string;
  track: Pick<Track, "title" | "artist_name">;
}

/** A Spotify search result (candidate track to add). */
export interface SearchTrack {
  id: string;
  title: string;
  artist_name: string;
  album_art_url: string | null;
  uri: string;
}
