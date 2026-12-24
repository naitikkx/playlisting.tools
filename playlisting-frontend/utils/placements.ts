/**
 * Scheduled placements — the client side of the `placements` Edge Function.
 *
 * One file holds the three things every scheduling screen needs:
 *   1. the job shape and its statuses,
 *   2. the rules for which button is available when (mirrors the server),
 *   3. the calls: reads go straight to Postgres under RLS, writes go through
 *      /api/placements (the browser has no write access to placement_jobs).
 *
 * The server is the authority on every rule here. These copies only decide which
 * buttons to SHOW; the Edge Function re-checks each one and answers 409 if the
 * job has moved on. Source of truth:
 *   playlisting-backend/supabase/functions/_shared/placement-logic.ts
 *   playlisting-backend/supabase/functions/placements/index.ts
 */

import { createClient } from "@/utils/supabase/client";
import type { SearchTrack, Track } from "@/types/db";

// ────────────────────────────────────────────────────────────
// Job model
// ────────────────────────────────────────────────────────────

/** "placement" = add, then remove. "removal" = already in the playlist, only remove. */
export type JobKind = "placement" | "removal";

export type JobStatus =
  | "scheduled"
  | "adding"
  | "in_playlist"
  | "removing"
  | "removed"
  | "cancelled"
  | "failed"
  | "not_found"
  | "removal_blocked"
  | "duplicate_found";

/** One row of placement_jobs, plus the track and playlist names for display. */
export interface PlacementJob {
  id: string;
  playlist_id: string;
  track_id: string;
  kind: JobKind;
  /** 0-based (0 = top). null for removal-only jobs. Show it as position + 1. */
  position: number | null;
  add_at: string;
  stay_minutes: number | null;
  /** Expected removal time until the track is added, exact afterwards. */
  remove_at: string | null;
  status: JobStatus;
  error: string | null;
  added_at: string | null;
  removed_at: string | null;
  created_at: string;
  updated_at: string;
  track: Pick<Track, "title" | "artist_name" | "album_art_url">;
  playlist: { name: string };
}

/** Statuses the worker will never touch again. "Clear finished" deletes exactly these. */
export const FINISHED_STATUSES: JobStatus[] = [
  "removed",
  "cancelled",
  "failed",
  "not_found",
  "removal_blocked",
  "duplicate_found",
];

/** Finished, but the user should look: something did not go as planned. */
export const ATTENTION_STATUSES: JobStatus[] = [
  "failed",
  "not_found",
  "removal_blocked",
  "duplicate_found",
];

/** Still in flight: the worker has more to do. */
export const ACTIVE_STATUSES: JobStatus[] = [
  "scheduled",
  "adding",
  "in_playlist",
  "removing",
];

/** "Now" jobs are due this long after pressing Schedule; it is the undo window. */
export const NOW_DELAY_MS = 30_000;
/** Longest stay the server accepts: 3,650 days, in minutes. */
export const MAX_STAY_MINUTES = 3650 * 24 * 60;

// ────────────────────────────────────────────────────────────
// Which button works when (spec section 7)
// ────────────────────────────────────────────────────────────

type JobState = Pick<PlacementJob, "kind" | "status" | "add_at" | "created_at">;

/** Undo: a job that was due within a minute of being created and has not started. */
export function canUndo(job: JobState): boolean {
  const delay =
    new Date(job.add_at).getTime() - new Date(job.created_at).getTime();
  return job.status === "scheduled" && delay >= 0 && delay <= 60_000;
}

/**
 * What Cancel does for this job:
 *   "cancel"      drops the job; the playlist is not touched
 *   "remove_now"  runs the safe removal check immediately
 *   null          Cancel is not available
 * A removal-only job is always just dropped: that track was in the playlist
 * before the job existed, so cancelling "remove this later" must not remove it.
 */
export function cancelMode(job: JobState): "cancel" | "remove_now" | null {
  if (job.status === "scheduled") return "cancel";
  if (
    job.status === "in_playlist" ||
    job.status === "duplicate_found" ||
    job.status === "removal_blocked"
  ) {
    return job.kind === "removal" ? "cancel" : "remove_now";
  }
  return null;
}

/** Mark removed: only edits the job row. For jobs that broke or hang. */
export function canMarkRemoved(job: JobState): boolean {
  return job.status === "failed" || job.status === "removing";
}

/** The removal time can change until removal starts. */
export function canChangeRemoveAt(job: JobState): boolean {
  return job.status === "scheduled" || job.status === "in_playlist";
}

// ────────────────────────────────────────────────────────────
// Reads (browser client; RLS returns only the caller's rows)
// ────────────────────────────────────────────────────────────

const JOB_COLUMNS = `id, playlist_id, track_id, kind, position, add_at, stay_minutes,
  remove_at, status, error, added_at, removed_at, created_at, updated_at,
  tracks ( title, artist_name, album_art_url ),
  playlists ( name )`;

/** How many finished jobs the list keeps. Jobs still in flight are always kept. */
export const JOB_LIST_LIMIT = 200;

type JobRow = Omit<PlacementJob, "track" | "playlist"> & {
  tracks: PlacementJob["track"] | null;
  playlists: PlacementJob["playlist"] | null;
};

function toJob(row: unknown): PlacementJob {
  const { tracks, playlists, ...job } = row as JobRow;
  return {
    ...job,
    track: tracks ?? {
      title: "Unknown track",
      artist_name: "",
      album_art_url: null,
    },
    playlist: playlists ?? { name: "Unknown playlist" },
  };
}

/**
 * The job list, newest first. Pass a playlist id to see one playlist only.
 *
 * Two reads, merged: the latest JOB_LIST_LIMIT jobs of any status, plus EVERY
 * job that is still in flight. Without the second read, a track scheduled months
 * ago and still sitting in its playlist would fall off the end of a "latest 200"
 * list, and with it the only place the user can cancel it.
 */
export async function fetchJobs(playlistId?: string): Promise<PlacementJob[]> {
  const supabase = createClient();
  const base = () => {
    const query = supabase
      .from("placement_jobs")
      .select(JOB_COLUMNS)
      .order("created_at", { ascending: false });
    return playlistId ? query.eq("playlist_id", playlistId) : query;
  };

  const [latest, active] = await Promise.all([
    base().limit(JOB_LIST_LIMIT),
    // 1,000 is the most rows one request returns; far more active jobs than
    // anyone will have at once.
    base().in("status", ACTIVE_STATUSES).limit(1000),
  ]);
  if (latest.error) throw latest.error;
  if (active.error) throw active.error;

  const byId = new Map<string, PlacementJob>();
  for (const row of [...(latest.data ?? []), ...(active.data ?? [])]) {
    const job = toJob(row);
    byId.set(job.id, job);
  }
  return [...byId.values()].sort((a, b) =>
    b.created_at.localeCompare(a.created_at)
  );
}

/**
 * Which of the user's playlists already contain this track. Powers the
 * "Already here — scheduling adds another copy" warning. Reads our synced copy
 * of the tracklists (instant), so it can lag Spotify by up to one sync.
 */
export async function fetchPlaylistIdsContainingTrack(
  trackId: string
): Promise<Set<string>> {
  const supabase = createClient();
  const { data, error } = await supabase
    .from("playlist_tracks")
    .select("playlist_id")
    .eq("track_id", trackId);
  if (error) throw error;
  return new Set((data ?? []).map((r) => r.playlist_id as string));
}

/**
 * The pending removal for one track in one playlist, if any. Lets the
 * "Remove later" dialog offer "change the time" instead of a second job.
 */
export async function fetchPendingRemoval(
  playlistId: string,
  trackId: string
): Promise<PlacementJob | null> {
  const jobs = await fetchJobs(playlistId);
  return (
    jobs.find((j) => j.track_id === trackId && j.status === "in_playlist") ??
    null
  );
}

// ────────────────────────────────────────────────────────────
// Writes (through /api/placements → the `placements` Edge Function)
// ────────────────────────────────────────────────────────────

/**
 * A refused request. `status` tells the cases apart: 400 bad input, 403 not
 * yours, 404 no such job or track, 409 the job has moved on, 502 Spotify.
 * `job` is set when the server hands back the job that is in the way.
 */
export class PlacementError extends Error {
  constructor(
    message: string,
    public status: number,
    public job?: PlacementJob
  ) {
    super(message);
    this.name = "PlacementError";
  }
}

async function post<T>(body: Record<string, unknown>): Promise<T> {
  const res = await fetch("/api/placements", {
    method: "POST",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify(body),
  });
  // null = the body was not JSON. From this API that only happens when
  // something in between answered instead (a redirect to the login page, a
  // proxy error page), so it is never treated as success.
  const data = await res.json().catch(() => null);
  if (!res.ok || data === null) {
    throw new PlacementError(
      data?.error ?? "Something went wrong. Try again.",
      res.ok ? 502 : res.status,
      data?.job
    );
  }
  return data as T;
}

/** A pasted Spotify track link or `spotify:track:` URI → the track's details. */
export async function resolveTrack(input: string): Promise<SearchTrack> {
  const data = await post<{ track: SearchTrack }>({
    action: "resolve_track",
    input,
  });
  return data.track;
}

/** One playlist's settings in a "Schedule a track" request. */
export interface PlacementInput {
  playlist_id: string;
  /** "top", or a 1-based position (1 is also the top). */
  position: "top" | number;
  /** Whole minutes, 1 to MAX_STAY_MINUTES. */
  stay_minutes: number;
  /** "now" (due in 30 seconds), or an ISO date-time with a time zone. */
  add_at: "now" | string;
}

/** Schedule one track into several playlists: one job each, all or none. */
export async function createPlacements(
  trackId: string,
  placements: PlacementInput[]
): Promise<{ id: string; playlist_id: string }[]> {
  const data = await post<{ jobs: { id: string; playlist_id: string }[] }>({
    action: "create",
    track_id: trackId,
    placements,
  });
  return data.jobs;
}

/**
 * Schedule the removal of a track that is already in a playlist. Throws a
 * PlacementError with status 409 and `.job` when one is already scheduled.
 */
export async function createRemoval(
  playlistId: string,
  trackId: string,
  removeAt: string
): Promise<void> {
  await post({
    action: "create_removal",
    playlist_id: playlistId,
    track_id: trackId,
    remove_at: removeAt,
  });
}

/** Cancel a "now" job before the track is added. Returns the job's new status. */
export async function undoJob(jobId: string): Promise<JobStatus> {
  const data = await post<{ job: { status: JobStatus } }>({
    action: "undo",
    job_id: jobId,
  });
  return data.job.status;
}

/**
 * Cancel a job. If the track is in the playlist it is safely removed now.
 *
 * Returns the status the job ended in, which is NOT always "cancelled" or
 * "removed": a "Remove now" can come back as duplicate_found, not_found or
 * removal_blocked, or as in_playlist when Spotify was unreachable and the worker
 * will try again. Tell the user what actually happened.
 */
export async function cancelJob(jobId: string): Promise<JobStatus> {
  const data = await post<{ job: { status: JobStatus } }>({
    action: "cancel",
    job_id: jobId,
  });
  return data.job.status;
}

/** Mark a failed or stuck job as removed. Spotify is not changed. */
export async function markJobRemoved(jobId: string): Promise<JobStatus> {
  const data = await post<{ job: { status: JobStatus } }>({
    action: "mark_removed",
    job_id: jobId,
  });
  return data.job.status;
}

/** Change when a job's track will be removed (ISO date-time with a time zone). */
export async function setJobRemoveAt(
  jobId: string,
  removeAt: string
): Promise<void> {
  await post({ action: "set_remove_at", job_id: jobId, remove_at: removeAt });
}

/**
 * Delete finished jobs from the list; playlists are not changed. Narrow it with
 * a playlist and/or a subset of FINISHED_STATUSES. Returns how many were cleared.
 */
export async function clearFinishedJobs(options?: {
  playlistId?: string;
  statuses?: JobStatus[];
}): Promise<number> {
  const data = await post<{ cleared: number }>({
    action: "clear_finished",
    ...(options?.playlistId ? { playlist_id: options.playlistId } : {}),
    ...(options?.statuses ? { statuses: options.statuses } : {}),
  });
  return data.cleared;
}

/**
 * Take ONE finished job off the list ("Dismiss"). Only jobs in
 * FINISHED_STATUSES can be dismissed; the playlist is not changed.
 */
export async function dismissJob(jobId: string): Promise<void> {
  await post({ action: "clear_finished", job_id: jobId });
}
