/**
 * Data-access layer — centralized, typed Supabase queries for Client Components.
 *
 * Everything here runs in the browser with the USER'S session, so Row-Level
 * Security applies automatically: a query can only ever return the caller's own
 * rows (see the RLS policies in schema.sql). We never hand-filter by user_id —
 * the database enforces it. Keep all query logic here so components stay thin.
 */

import { createClient } from "@/utils/supabase/client";
import type {
  PlaylistSummary,
  PlaylistDetail,
  PlaylistTrack,
  HistoryEntry,
} from "@/types/db";

/** Fetch all of the current user's playlists, each with its track count. */
export async function fetchPlaylists(): Promise<PlaylistSummary[]> {
  const supabase = createClient();

  // `playlist_tracks(count)` is a Supabase aggregate embed: it returns the
  // number of related rows per playlist in a single round-trip, so we don't
  // need a second query just to count tracks.
  const { data, error } = await supabase
    .from("playlists")
    .select("id, name, cover_url, follower_count, playlist_tracks(count)")
    .order("name", { ascending: true });

  if (error) throw error;

  return (data ?? []).map((p) => ({
    id: p.id,
    name: p.name,
    cover_url: p.cover_url,
    follower_count: p.follower_count,
    trackCount:
      (p.playlist_tracks as unknown as Array<{ count: number }>)?.[0]?.count ??
      0,
  }));
}

/**
 * Fetch a single playlist's header metadata plus its ordered tracklist.
 * Uses nested embeds — playlist → playlist_tracks → tracks — so one query
 * returns everything the tracklist view needs. RLS still scopes to the user.
 */
export async function fetchPlaylistDetail(
  playlistId: string
): Promise<PlaylistDetail> {
  const supabase = createClient();

  const { data, error } = await supabase
    .from("playlists")
    .select(
      `id, name, follower_count, last_synced_at,
       playlist_tracks (
         position,
         added_at,
         tracks ( id, title, artist_name, album_art_url )
       )`
    )
    .eq("id", playlistId)
    .single();

  if (error) throw error;

  // Flatten the embed, drop any orphaned rows, and sort by playlist position.
  const rows = (data.playlist_tracks ??
    []) as unknown as Array<{
    position: number;
    added_at: string;
    tracks: PlaylistTrack["track"] | null;
  }>;

  const tracks: PlaylistTrack[] = rows
    .filter((r) => r.tracks != null)
    .map((r) => ({
      position: r.position,
      added_at: r.added_at,
      track: r.tracks as PlaylistTrack["track"],
    }))
    .sort((a, b) => a.position - b.position);

  return {
    id: data.id,
    name: data.name,
    follower_count: data.follower_count,
    last_synced_at: data.last_synced_at,
    tracks,
  };
}

/** Fetch the churn log (adds/removes) for a playlist, newest first. */
export async function fetchTrackHistory(
  playlistId: string
): Promise<HistoryEntry[]> {
  const supabase = createClient();

  const { data, error } = await supabase
    .from("track_history")
    .select("id, action, acted_at, tracks ( title, artist_name )")
    .eq("playlist_id", playlistId)
    .order("acted_at", { ascending: false })
    .limit(1000); // full add/remove log (scrollable); was 50, which hid old adds

  if (error) throw error;

  return (data ?? []).map((h) => ({
    id: h.id,
    action: h.action,
    acted_at: h.acted_at,
    track: (h.tracks as unknown as HistoryEntry["track"]) ?? {
      title: "Unknown track",
      artist_name: "",
    },
  }));
}
