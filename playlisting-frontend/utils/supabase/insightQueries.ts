/**
 * Reads behind the Insights tab and the spike flags.
 *
 * Same rules as queries.ts: browser client, the user's own session, and RLS
 * limits every query to their playlists.
 */

import type { TrackEvent } from "@/utils/chartData";
import { fetchAllRows } from "@/utils/paging";
import { createClient } from "@/utils/supabase/client";
import {
  DEFAULT_THRESHOLDS,
  type Reading,
  type SpikeThresholds,
} from "@/utils/insights";

/** A few days more than the 30-day window, in case the newest reading is old. */
const LOOKBACK_DAYS = 40;

export interface PlaylistReadings {
  id: string;
  name: string;
  /** Tracks on the playlist right now. */
  trackCount: number;
  /** Readings that exist in total, including those older than the lookback. */
  totalDays: number;
  /** Recent readings, oldest first. */
  readings: Reading[];
  /** Exact time of the newest reading; null when there is none. */
  lastReadAt: string | null;
}

interface StatRow {
  playlist_id: string;
  captured_on: string;
  follower_count: number;
  captured_at: string;
}

async function fetchRecentStats(): Promise<StatRow[]> {
  const supabase = createClient();
  const since = new Date(Date.now() - LOOKBACK_DAYS * 86_400_000)
    .toISOString()
    .slice(0, 10);

  // One query for all playlists instead of one per playlist.
  return fetchAllRows<StatRow>((from, to) =>
    supabase
      .from("playlist_stats")
      .select("playlist_id, captured_on, follower_count, captured_at")
      .gte("captured_on", since)
      .order("captured_on", { ascending: true })
      .order("playlist_id", { ascending: true })
      .range(from, to)
  );
}

/** Every playlist with its recent readings. */
export async function fetchPlaylistReadings(): Promise<PlaylistReadings[]> {
  const [playlists, stats] = await Promise.all([
    createClient()
      .from("playlists")
      .select("id, name, playlist_stats(count), playlist_tracks(count)")
      .order("name", { ascending: true }),
    fetchRecentStats(),
  ]);
  if (playlists.error) throw playlists.error;

  const byPlaylist = new Map<string, StatRow[]>();
  for (const row of stats) {
    const list = byPlaylist.get(row.playlist_id);
    if (list) list.push(row);
    else byPlaylist.set(row.playlist_id, [row]);
  }

  return playlists.data.map((p) => {
    const rows = byPlaylist.get(p.id) ?? [];
    const days = p.playlist_stats as unknown as { count: number }[];
    const tracks = p.playlist_tracks as unknown as { count: number }[];
    return {
      id: p.id,
      name: p.name,
      trackCount: tracks[0]?.count ?? 0,
      totalDays: days[0]?.count ?? rows.length,
      readings: rows.map((r) => ({
        date: r.captured_on,
        followers: r.follower_count,
      })),
      lastReadAt: rows.at(-1)?.captured_at ?? null,
    };
  });
}

/**
 * The user's spike thresholds. Any problem (including a database that does not
 * have these columns yet) gives the defaults: a missing preference should never
 * take the whole tab down.
 */
export async function fetchSpikeThresholds(): Promise<SpikeThresholds> {
  try {
    const { data, error } = await createClient()
      .from("profiles")
      .select("spike_multiplier, spike_min_followers")
      .maybeSingle();
    if (error || !data) return DEFAULT_THRESHOLDS;
    return {
      multiplier: data.spike_multiplier ?? DEFAULT_THRESHOLDS.multiplier,
      minFollowers: data.spike_min_followers ?? DEFAULT_THRESHOLDS.minFollowers,
    };
  } catch {
    return DEFAULT_THRESHOLDS;
  }
}

/** Raw rows behind one playlist's charts. utils/chartData.ts does the maths. */
export interface ChartRows {
  /** UTC day these rows were read. */
  today: string;
  /** Every reading, oldest first. */
  readings: Reading[];
  /** Adds and removes since the first reading. */
  events: TrackEvent[];
  /** Current tracks: when each was added, and its artist credit. */
  tracks: { addedAt: string; artists: string | null }[];
}

async function fetchReadings(playlistId: string): Promise<Reading[]> {
  const supabase = createClient();
  const rows = await fetchAllRows<Pick<StatRow, "captured_on" | "follower_count">>(
    (from, to) =>
      supabase
        .from("playlist_stats")
        .select("captured_on, follower_count")
        .eq("playlist_id", playlistId)
        .order("captured_on", { ascending: true })
        .range(from, to)
  );
  return rows.map((r) => ({ date: r.captured_on, followers: r.follower_count }));
}

async function fetchTrackEvents(playlistId: string, since: string) {
  const supabase = createClient();
  return fetchAllRows<TrackEvent>((from, to) =>
    supabase
      .from("track_history")
      .select("action, acted_at")
      .eq("playlist_id", playlistId)
      .gte("acted_at", `${since}T00:00:00Z`)
      .order("acted_at", { ascending: true })
      .order("id", { ascending: true })
      .range(from, to)
  );
}

async function fetchCurrentTracks(playlistId: string): Promise<ChartRows["tracks"]> {
  const supabase = createClient();
  const rows = await fetchAllRows<{
    added_at: string;
    tracks: { artist_name: string | null } | null;
  }>((from, to) =>
    supabase
      .from("playlist_tracks")
      .select("added_at, tracks ( artist_name )")
      .eq("playlist_id", playlistId)
      .order("track_id", { ascending: true })
      .range(from, to)
  );
  return rows.map((r) => ({
    addedAt: r.added_at,
    artists: r.tracks?.artist_name ?? null,
  }));
}

export async function fetchChartRows(playlistId: string): Promise<ChartRows> {
  const [{ readings, events }, tracks] = await Promise.all([
    // Events are only meaningful from the first reading on, so that comes first.
    fetchReadings(playlistId).then(async (readings) => ({
      readings,
      events: readings.length
        ? await fetchTrackEvents(playlistId, readings[0].date)
        : [],
    })),
    fetchCurrentTracks(playlistId),
  ]);
  return { today: new Date().toISOString().slice(0, 10), readings, events, tracks };
}
