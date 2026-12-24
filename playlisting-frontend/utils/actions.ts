/**
 * Client helpers for playlist actions, routed through /api/playlist-actions
 * (which handles auth + identity server-side). These are the same deterministic
 * primitives the AI agent will call later — parameterized, not tied to UI state.
 */

import type { SearchTrack } from "@/types/db";

async function postAction(body: Record<string, unknown>) {
  const res = await fetch("/api/playlist-actions", {
    method: "POST",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify(body),
  });
  // null = the body was not JSON (see the same check in utils/placements.ts).
  const data = await res.json().catch(() => null);
  if (!res.ok || data === null) {
    const msg = data?.error ?? "Action failed";
    // Surface Spotify's own message so we can see *why* a request was rejected.
    throw new Error(data?.details ? `${msg} — ${data.details}` : msg);
  }
  return data;
}

/** One batch of search results, and where the next batch starts. */
export interface SearchPage {
  results: SearchTrack[];
  /** Pass this as `offset` to get the next batch. null = there are no more. */
  nextOffset: number | null;
}

/**
 * Search Spotify's catalog for tracks, one batch at a time.
 *
 * Spotify returns at most 10 tracks per request, so a long result list is built
 * by asking again: start with offset 0, then keep passing `nextOffset` back in
 * until it is null. The search box does this as the user scrolls.
 */
export async function searchTracksPage(
  query: string,
  offset = 0
): Promise<SearchPage> {
  const data = await postAction({ action: "search", query, offset });
  return {
    results: (data?.results ?? []) as SearchTrack[],
    nextOffset: typeof data?.next_offset === "number" ? data.next_offset : null,
  };
}

/** The first batch only. Use searchTracksPage when the list should keep going. */
export async function searchTracks(query: string): Promise<SearchTrack[]> {
  return (await searchTracksPage(query)).results;
}

/**
 * Add a track to a playlist (Spotify + our DB).
 * @param position - optional zero-based insert index; omitted = append to end.
 */
export async function addTrack(
  playlistId: string,
  track: SearchTrack,
  position?: number
) {
  return postAction({
    action: "add",
    playlist_id: playlistId,
    track_id: track.id,
    position,
    // Metadata for the DB reconcile so the track shows immediately.
    title: track.title,
    artist_name: track.artist_name,
    album_art_url: track.album_art_url,
  });
}

/** Remove a track from a playlist (Spotify + our DB). */
export async function removeTrack(playlistId: string, trackId: string) {
  return postAction({
    action: "remove",
    playlist_id: playlistId,
    track_id: trackId,
  });
}

/** Shuffle a whole playlist's order (Spotify + our DB positions). */
export async function shufflePlaylist(playlistId: string) {
  return postAction({ action: "shuffle", playlist_id: playlistId });
}
