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
  ScheduledTask,
  FollowerStat,
  CountPoint,
  AgeBucket,
  ChurnPoint,
  ArtistCount,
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

/**
 * Schedule a future removal by inserting a pending `scheduled_tasks` row.
 * No Spotify call now — the worker executes it when `scheduled_for` arrives.
 * RLS (WITH CHECK auth.uid() = user_id) guarantees you can only schedule your own.
 */
export async function scheduleRemoval(
  playlistId: string,
  trackId: string,
  scheduledFor: string
): Promise<void> {
  const supabase = createClient();
  const {
    data: { user },
  } = await supabase.auth.getUser();
  if (!user) throw new Error("Not authenticated");

  const { error } = await supabase.from("scheduled_tasks").insert({
    user_id: user.id,
    playlist_id: playlistId,
    track_id: trackId,
    action_type: "remove",
    scheduled_for: scheduledFor,
    status: "pending",
  });
  if (error) throw error;
}

/** Find an existing PENDING removal for this track, if any (for dup detection). */
export async function findPendingRemoval(
  playlistId: string,
  trackId: string
): Promise<{ id: string; scheduled_for: string } | null> {
  const supabase = createClient();
  const { data, error } = await supabase
    .from("scheduled_tasks")
    .select("id, scheduled_for")
    .eq("playlist_id", playlistId)
    .eq("track_id", trackId)
    .eq("action_type", "remove")
    .eq("status", "pending")
    .order("scheduled_for", { ascending: true })
    .limit(1);
  if (error) throw error;
  return data?.[0] ?? null;
}

/** Overwrite an existing scheduled task's time. */
export async function updateScheduledRemoval(
  taskId: string,
  scheduledFor: string
): Promise<void> {
  const supabase = createClient();
  const { error } = await supabase
    .from("scheduled_tasks")
    .update({ scheduled_for: scheduledFor })
    .eq("id", taskId);
  if (error) throw error;
}

/** Cancel (delete) a scheduled task. */
export async function cancelScheduledTask(taskId: string): Promise<void> {
  const supabase = createClient();
  const { error } = await supabase
    .from("scheduled_tasks")
    .delete()
    .eq("id", taskId);
  if (error) throw error;
}

/** Daily follower snapshots for a playlist, oldest first (for the growth chart). */
export async function fetchFollowerStats(
  playlistId: string
): Promise<FollowerStat[]> {
  const supabase = createClient();
  const { data, error } = await supabase
    .from("playlist_stats")
    .select("captured_on, follower_count")
    .eq("playlist_id", playlistId)
    .order("captured_on", { ascending: true });
  if (error) throw error;
  return (data ?? []) as FollowerStat[];
}

/**
 * Track-count-over-time, DERIVED from track_history (no snapshot needed).
 * Walks every add/remove in time order (+1 / -1) and returns the running count
 * at the end of each day that had activity.
 */
export async function fetchTrackCountTimeline(
  playlistId: string
): Promise<CountPoint[]> {
  const supabase = createClient();
  const { data, error } = await supabase
    .from("track_history")
    .select("action, acted_at")
    .eq("playlist_id", playlistId)
    .order("acted_at", { ascending: true });
  if (error) throw error;

  const events = (data ?? []) as { action: string; acted_at: string }[];
  let count = 0;
  const lastPerDay = new Map<string, number>();
  for (const e of events) {
    count += e.action === "added" ? 1 : -1;
    lastPerDay.set(e.acted_at.slice(0, 10), count);
  }
  return [...lastPerDay.entries()].map(([date, c]) => ({ date, count: c }));
}

/**
 * Distribution of how OLD the current tracks are (age in whole months since
 * added, from playlist_tracks.added_at). Powers the "Track Age" bar chart, e.g.
 * "18 tracks are 18 mo old". Returned oldest-age-ascending.
 */
export async function fetchTrackAgeDistribution(
  playlistId: string
): Promise<AgeBucket[]> {
  const supabase = createClient();
  const { data, error } = await supabase
    .from("playlist_tracks")
    .select("added_at")
    .eq("playlist_id", playlistId);
  if (error) throw error;

  const MS_PER_MONTH = 30.44 * 86_400_000;
  const now = Date.now();
  const counts = new Map<number, number>(); // key: age in whole months
  for (const row of (data ?? []) as { added_at: string }[]) {
    const months = Math.floor(
      (now - new Date(row.added_at).getTime()) / MS_PER_MONTH
    );
    counts.set(months, (counts.get(months) ?? 0) + 1);
  }

  return [...counts.entries()]
    .sort(([a], [b]) => a - b)
    .map(([months, count]) => ({
      bucket: months <= 0 ? "<1 mo" : `${months} mo`,
      count,
    }));
}

/** Tracks added vs removed per calendar month (churn/turnover), from track_history. */
export async function fetchChurnByMonth(
  playlistId: string
): Promise<ChurnPoint[]> {
  const supabase = createClient();
  const { data, error } = await supabase
    .from("track_history")
    .select("action, acted_at")
    .eq("playlist_id", playlistId)
    .order("acted_at", { ascending: true });
  if (error) throw error;

  const map = new Map<string, { added: number; removed: number }>();
  for (const row of (data ?? []) as { action: string; acted_at: string }[]) {
    const key = row.acted_at.slice(0, 7); // YYYY-MM
    const e = map.get(key) ?? { added: 0, removed: 0 };
    if (row.action === "added") e.added++;
    else e.removed++;
    map.set(key, e);
  }

  // Walk months in order, accumulating a running total (net adds − removes),
  // which equals the track count at the end of each month.
  let running = 0;
  return [...map.entries()]
    .sort(([a], [b]) => a.localeCompare(b))
    .map(([key, e]) => {
      running += e.added - e.removed;
      const [y, m] = key.split("-");
      const period = new Date(Number(y), Number(m) - 1, 1).toLocaleDateString(
        undefined,
        { month: "short", year: "2-digit" }
      );
      return { period, added: e.added, removed: e.removed, total: running };
    });
}

/**
 * The most-represented artists in a playlist. Splits combined credits
 * ("A, B") so collaborators are counted individually. Returns the top N.
 */
export async function fetchTopArtists(
  playlistId: string,
  limit = 8
): Promise<ArtistCount[]> {
  const supabase = createClient();
  const { data, error } = await supabase
    .from("playlist_tracks")
    .select("tracks ( artist_name )")
    .eq("playlist_id", playlistId);
  if (error) throw error;

  const counts = new Map<string, number>();
  for (const row of (data ?? []) as unknown as {
    tracks: { artist_name: string | null } | null;
  }[]) {
    const name = row.tracks?.artist_name;
    if (!name) continue;
    for (const artist of name.split(",").map((s) => s.trim()).filter(Boolean)) {
      counts.set(artist, (counts.get(artist) ?? 0) + 1);
    }
  }

  return [...counts.entries()]
    .sort((a, b) => b[1] - a[1])
    .slice(0, limit)
    .map(([artist, count]) => ({ artist, count }));
}

/** Fetch scheduled future operations for a playlist, soonest first. */
export async function fetchScheduledTasks(
  playlistId: string
): Promise<ScheduledTask[]> {
  const supabase = createClient();

  const { data, error } = await supabase
    .from("scheduled_tasks")
    .select("id, action_type, scheduled_for, status, tracks ( title, artist_name )")
    .eq("playlist_id", playlistId)
    .order("scheduled_for", { ascending: true });

  if (error) throw error;

  return (data ?? []).map((t) => ({
    id: t.id,
    action_type: t.action_type,
    scheduled_for: t.scheduled_for,
    status: t.status,
    track: (t.tracks as unknown as ScheduledTask["track"]) ?? {
      title: "Unknown track",
      artist_name: "",
    },
  }));
}
