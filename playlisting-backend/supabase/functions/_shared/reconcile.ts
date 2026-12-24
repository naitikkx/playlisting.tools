/**
 * Second half of "Spotify first, database second": after Spotify has accepted a
 * change, mirror it in our tables so the UI shows it straight away.
 *
 * Used by playlist-actions (the user clicked something) and by the placement
 * jobs (a timer did). Failures are logged and not thrown: the change is already
 * real on Spotify, and sync-playlists repairs our copy on its next pass.
 */

import type { SupabaseClient } from "https://esm.sh/@supabase/supabase-js@2";

interface Change {
  userId: string;
  playlistId: string;
  trackId: string;
  /**
   * The playlist version after our change. Storing it tells sync "nothing new
   * here", which makes sync skip the playlist. The jobs leave it out: inserting
   * at the top shifts every other track down by one, and the sync that follows
   * is what corrects those positions.
   */
  snapshotId?: string;
}

function logError(what: string, error: { message: string } | null) {
  if (error) console.error(`reconcile: ${what} failed: ${error.message}`);
}

async function logHistory(supabase: SupabaseClient, c: Change, action: "added" | "removed") {
  const { error } = await supabase.from("track_history").insert({
    user_id: c.userId,
    playlist_id: c.playlistId,
    track_id: c.trackId,
    action,
    acted_at: new Date().toISOString(),
  });
  logError("history insert", error);
}

async function saveSnapshot(supabase: SupabaseClient, c: Change) {
  if (!c.snapshotId) return;
  const { error } = await supabase
    .from("playlists")
    .update({ snapshot_id: c.snapshotId })
    .eq("id", c.playlistId);
  logError("snapshot update", error);
}

/** A track was added on Spotify. No `position` means it went to the end. */
export async function recordAdd(
  supabase: SupabaseClient,
  c: Change & {
    position?: number;
    /** Track details to cache. Leave out when the `tracks` row already exists. */
    metadata?: { title: string; artist_name: string; album_art_url: string | null };
  }
) {
  // playlist_tracks points at tracks, so the track row has to exist first.
  if (c.metadata) {
    const { error } = await supabase
      .from("tracks")
      .upsert({ id: c.trackId, ...c.metadata }, { onConflict: "id" });
    logError("track upsert", error);
  }

  let position = c.position;
  if (typeof position !== "number") {
    const { data: last } = await supabase
      .from("playlist_tracks")
      .select("position")
      .eq("playlist_id", c.playlistId)
      .order("position", { ascending: false })
      .limit(1);
    position = (last?.[0]?.position ?? -1) + 1;
  }

  const { error } = await supabase.from("playlist_tracks").upsert(
    {
      playlist_id: c.playlistId,
      track_id: c.trackId,
      position,
      added_at: new Date().toISOString(),
    },
    { onConflict: "playlist_id,track_id" }
  );
  logError("playlist_tracks upsert", error);

  await logHistory(supabase, c, "added");
  await saveSnapshot(supabase, c);
}

/** A track was removed on Spotify (every copy of it). */
export async function recordRemove(supabase: SupabaseClient, c: Change) {
  const { error } = await supabase
    .from("playlist_tracks")
    .delete()
    .eq("playlist_id", c.playlistId)
    .eq("track_id", c.trackId);
  logError("playlist_tracks delete", error);

  await logHistory(supabase, c, "removed");
  await saveSnapshot(supabase, c);
}
