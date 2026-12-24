/**
 * Edge Function: placements
 *
 * Everything a signed-in user can do with scheduled jobs. Creating a job never
 * changes a playlist here; the run-placement-jobs worker does that when it is
 * due. The one exception is Cancel on a track that is already in the playlist,
 * which removes it straight away.
 *
 * The caller is identified by their JWT. Every job and playlist they mention is
 * then checked to be theirs (this function's database key bypasses RLS).
 *
 * Body: { action, ... }
 *   resolve_track       { input }                      link or URI → track details
 *   create              { track_id, placements: [{ playlist_id, position, stay_minutes, add_at }] }
 *                         position: "top" or 1, 2, 3...   add_at: "now" or ISO date with time zone
 *   create_removal      { track_id, playlist_id, remove_at }   track is already in the playlist
 *   undo                { job_id }
 *   cancel              { job_id }
 *   mark_removed        { job_id }
 *   set_remove_at       { job_id, remove_at }
 *   clear_finished      { playlist_id?, statuses? }    all finished jobs, or a part of them
 *                       { job_id }                     dismiss just this one
 *   set_spike_settings  { multiplier, min_followers }
 *
 * Errors: { error } with 400 bad input, 401 not signed in, 403 not yours,
 *         404 no such job, 409 the job's status doesn't allow it, 502 Spotify.
 */

import { createAdminClient, json, requireUser } from "../_shared/auth.ts";
import { type PlacementJob, runRemoval } from "../_shared/jobs.ts";
import {
  cancelMode,
  canMarkRemoved,
  canUndo,
  type Checked,
  FINISHED_STATUSES,
  isSpotifyId,
  type JobStatus,
  parseFutureDate,
  parseStayMinutes,
  parseTrackInput,
  validatePlacement,
} from "../_shared/placement-logic.ts";
import { getUserSpotifyToken, spotifyRequest } from "../_shared/spotify.ts";

type Db = ReturnType<typeof createAdminClient>;
type Body = Record<string, unknown>;

/** Thrown anywhere below to answer with a status code and a message for the user. */
class HttpError extends Error {
  constructor(public status: number, message: string, public extra: Body = {}) {
    super(message);
  }
}

const TRACK_NOT_FOUND = "Couldn't find that track — check the link";
const MOVED_ON = "This job has just changed. Refresh the list and try again.";

/** Return the clean value, or answer 400 with the reason. */
function check<T>(result: Checked<T>): T {
  if (!result.ok) throw new HttpError(400, result.error);
  return result.value;
}

Deno.serve(async (req) => {
  try {
    const supabase = createAdminClient();
    const auth = await requireUser(req, supabase);
    if (auth instanceof Response) return auth;

    const body = await req.json().catch(() => null);
    if (!body || typeof body !== "object") throw new HttpError(400, "Invalid body");

    // Object.hasOwn: "constructor" and friends must not count as actions.
    const action = String(body.action);
    if (!Object.hasOwn(ACTIONS, action)) throw new HttpError(400, `Unsupported action: ${action}`);
    return json(await ACTIONS[action](supabase, auth.userId, body));
  } catch (err) {
    if (err instanceof HttpError) return json({ error: err.message, ...err.extra }, err.status);
    console.error("placements error:", err);
    return json({ error: "Internal error" }, 500);
  }
});

const ACTIONS: Record<string, (sb: Db, userId: string, body: Body) => Promise<Body>> = {
  resolve_track: resolveTrack,
  create,
  create_removal: createRemoval,
  undo,
  cancel,
  mark_removed: markRemoved,
  set_remove_at: setRemoveAt,
  clear_finished: clearFinished,
  set_spike_settings: setSpikeSettings,
};

// ────────────────────────────────────────────────────────────
// Lookups that double as permission checks
// ────────────────────────────────────────────────────────────

const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;

async function loadOwnJob(sb: Db, userId: string, jobId: unknown): Promise<PlacementJob> {
  if (typeof jobId !== "string" || !UUID.test(jobId)) throw new HttpError(400, "Missing or invalid job_id");
  const { data, error } = await sb.from("placement_jobs").select().eq("id", jobId).maybeSingle();
  if (error) throw error;
  if (!data) throw new HttpError(404, "Job not found");
  if (data.user_id !== userId) throw new HttpError(403, "Not your job");
  return data as PlacementJob;
}

async function assertOwnPlaylists(sb: Db, userId: string, ids: string[]) {
  const { data, error } = await sb.from("playlists").select("id").eq("user_id", userId).in("id", ids);
  if (error) throw error;
  if ((data ?? []).length !== ids.length) throw new HttpError(403, "Playlist not found or not yours");
}

/**
 * Change a job, but only if it still has the status we based the decision on.
 * The worker may have picked it up a millisecond ago; then nothing is changed
 * and the user is told, instead of one of us overwriting the other.
 */
async function updateIfUnchanged(
  sb: Db,
  job: PlacementJob,
  patch: Partial<PlacementJob>
): Promise<PlacementJob> {
  const { data, error } = await sb
    .from("placement_jobs")
    .update(patch)
    .eq("id", job.id)
    .eq("status", job.status)
    .select()
    .maybeSingle();
  if (error) throw error;
  if (!data) throw new HttpError(409, MOVED_ON);
  return data as PlacementJob;
}

/** Fetch a track from Spotify's catalogue, in the shape the UI's search uses. */
async function fetchTrack(sb: Db, userId: string, trackId: string) {
  const token = await getUserSpotifyToken(sb, userId);
  if (!token.ok) throw new HttpError(502, token.error);
  const res = await spotifyRequest<{
    id: string;
    name: string;
    artists?: Array<{ name: string }>;
    album?: { images?: Array<{ url: string }> };
  }>(token.token, "GET", `/tracks/${trackId}`);
  if (!res.ok) {
    if (res.status === 400 || res.status === 404) throw new HttpError(404, TRACK_NOT_FOUND);
    throw new HttpError(502, res.error);
  }
  return {
    id: trackId,
    title: res.data.name,
    artist_name: (res.data.artists ?? []).map((a) => a.name).join(", "),
    album_art_url: res.data.album?.images?.[0]?.url ?? null,
    uri: `spotify:track:${trackId}`,
  };
}

// ────────────────────────────────────────────────────────────
// Actions
// ────────────────────────────────────────────────────────────

async function resolveTrack(sb: Db, userId: string, body: Body) {
  const trackId = parseTrackInput(body.input);
  if (!trackId) throw new HttpError(400, TRACK_NOT_FOUND);
  return { track: await fetchTrack(sb, userId, trackId) };
}

/** One job per playlist, all saved together: either every one exists or none. */
async function create(sb: Db, userId: string, body: Body) {
  const { track_id: trackId, placements } = body;
  if (!isSpotifyId(trackId)) throw new HttpError(400, "Missing or invalid track_id");
  if (!Array.isArray(placements) || placements.length === 0) {
    throw new HttpError(400, "Choose at least one playlist");
  }
  if (placements.length > 200) throw new HttpError(400, "Choose 200 playlists at most");

  // One "now" for the whole request, so all its jobs are due at the same moment.
  const now = new Date();
  const rows = placements.map((p) => {
    if (!p || !isSpotifyId(p.playlist_id)) throw new HttpError(400, "Missing or invalid playlist_id");
    const clean = check(validatePlacement(p, now));
    return {
      user_id: userId,
      playlist_id: p.playlist_id as string,
      track_id: trackId,
      kind: "placement",
      position: clean.position,
      stay_minutes: clean.stay_minutes,
      add_at: clean.add_at.toISOString(),
      remove_at: clean.remove_at.toISOString(),
      status: "scheduled",
      created_at: now.toISOString(),
    };
  });

  const ids = [...new Set(rows.map((r) => r.playlist_id))];
  if (ids.length !== rows.length) throw new HttpError(400, "Each playlist can be chosen once");
  await assertOwnPlaylists(sb, userId, ids);

  // Details come from Spotify, never from the browser: `tracks` is shared by all
  // users, so nobody gets to choose what a track is called. This also proves the
  // track exists before anything is scheduled.
  const { uri: _uri, ...trackRow } = await fetchTrack(sb, userId, trackId);
  const saved = await sb.from("tracks").upsert(trackRow, { onConflict: "id" });
  if (saved.error) throw saved.error;

  const { data, error } = await sb.from("placement_jobs").insert(rows).select();
  if (error) throw error;
  return { ok: true, jobs: data };
}

/** Schedule the removal of a track that is in the playlist already. */
async function createRemoval(sb: Db, userId: string, body: Body) {
  const { track_id: trackId, playlist_id: playlistId } = body;
  if (!isSpotifyId(trackId)) throw new HttpError(400, "Missing or invalid track_id");
  if (!isSpotifyId(playlistId)) throw new HttpError(400, "Missing or invalid playlist_id");
  const now = new Date();
  const removeAt = check(parseFutureDate(body.remove_at, now, "Removal time"));
  await assertOwnPlaylists(sb, userId, [playlistId]);

  const present = await sb
    .from("playlist_tracks")
    .select("track_id")
    .eq("playlist_id", playlistId)
    .eq("track_id", trackId)
    .maybeSingle();
  if (present.error) throw present.error;
  if (!present.data) throw new HttpError(400, "That track isn't in this playlist");

  // Two removals for one track would leave the second reporting "Not found".
  // Hand back the existing job so the UI can offer to change its time instead.
  const existing = await sb
    .from("placement_jobs")
    .select()
    .eq("user_id", userId)
    .eq("playlist_id", playlistId)
    .eq("track_id", trackId)
    .in("status", ["in_playlist", "removing"])
    .limit(1);
  if (existing.error) throw existing.error;
  if (existing.data?.[0]) {
    throw new HttpError(409, "This track already has a removal scheduled", { job: existing.data[0] });
  }

  const { data, error } = await sb
    .from("placement_jobs")
    .insert({
      user_id: userId,
      playlist_id: playlistId,
      track_id: trackId,
      kind: "removal",
      add_at: now.toISOString(),
      remove_at: removeAt.toISOString(),
      status: "in_playlist",
      created_at: now.toISOString(),
    })
    .select()
    .single();
  if (error) throw error;
  return { ok: true, job: data };
}

async function undo(sb: Db, userId: string, body: Body) {
  const job = await loadOwnJob(sb, userId, body.job_id);
  if (!canUndo(job)) throw new HttpError(409, "It's too late to undo this");
  return { ok: true, job: await updateIfUnchanged(sb, job, { status: "cancelled" }) };
}

async function cancel(sb: Db, userId: string, body: Body) {
  const job = await loadOwnJob(sb, userId, body.job_id);
  const mode = cancelMode(job);
  if (!mode) throw new HttpError(409, "This job can't be cancelled any more");

  if (mode === "cancel") {
    return { ok: true, job: await updateIfUnchanged(sb, job, { status: "cancelled", error: null }) };
  }

  // The track is in the playlist: take it out now, by the same safe route the
  // worker uses. Claiming it first (status `removing`) keeps the worker away.
  // remove_at becomes now, so that if Spotify is down the worker tries again on
  // its next run rather than on the original date.
  const now = new Date().toISOString();
  const claimed = await updateIfUnchanged(sb, job, {
    status: "removing",
    claimed_at: now,
    remove_at: now,
  });
  const token = await getUserSpotifyToken(sb, userId);
  const settled = await runRemoval(sb, claimed, token);
  // null = someone changed the job while we worked; report it as it is now.
  return { ok: true, job: settled ?? (await loadOwnJob(sb, userId, job.id)) };
}

async function markRemoved(sb: Db, userId: string, body: Body) {
  const job = await loadOwnJob(sb, userId, body.job_id);
  if (!canMarkRemoved(job.status)) {
    throw new HttpError(409, "Only failed or removing jobs can be marked removed");
  }
  const updated = await updateIfUnchanged(sb, job, {
    status: "removed",
    removed_at: new Date().toISOString(),
    // Say so on the job: this "Removed" is the user's word, not Spotify's.
    error: "Marked removed by you. Spotify was not checked.",
  });
  return { ok: true, job: updated };
}

async function setRemoveAt(sb: Db, userId: string, body: Body) {
  const job = await loadOwnJob(sb, userId, body.job_id);
  const removeAt = check(parseFutureDate(body.remove_at, new Date(), "Removal time"));

  if (job.status === "in_playlist") {
    return { ok: true, job: await updateIfUnchanged(sb, job, { remove_at: removeAt.toISOString() }) };
  }
  if (job.status === "scheduled") {
    // Not added yet, and the worker will compute remove_at from stay_minutes when
    // it is. So the stay is what has to change, or the new time would be lost.
    const minutes = Math.round((removeAt.getTime() - new Date(job.add_at).getTime()) / 60_000);
    if (minutes < 1) throw new HttpError(400, "Removal time must be after the add time");
    const updated = await updateIfUnchanged(sb, job, {
      stay_minutes: check(parseStayMinutes(minutes)),
      remove_at: removeAt.toISOString(),
    });
    return { ok: true, job: updated };
  }
  throw new HttpError(409, "The removal time can't be changed any more");
}

/** Delete finished jobs from the list. Playlists are not touched. */
async function clearFinished(sb: Db, userId: string, body: Body) {
  if (body.job_id !== undefined) return dismissJob(sb, userId, body);

  // `statuses` narrows it down ("only Removed and Cancelled"). It can never widen
  // it: an active job must not vanish with its track still in the playlist.
  let statuses: JobStatus[] = FINISHED_STATUSES;
  if (body.statuses !== undefined) {
    if (
      !Array.isArray(body.statuses) ||
      body.statuses.length === 0 ||
      !body.statuses.every((s) => FINISHED_STATUSES.includes(s))
    ) {
      throw new HttpError(400, "Only finished jobs can be cleared");
    }
    statuses = body.statuses;
  }
  if (body.playlist_id !== undefined && !isSpotifyId(body.playlist_id)) {
    throw new HttpError(400, "Invalid playlist_id");
  }

  let query = sb
    .from("placement_jobs")
    .delete({ count: "exact" })
    .eq("user_id", userId)
    .in("status", statuses);
  if (body.playlist_id) query = query.eq("playlist_id", body.playlist_id as string);
  const { count, error } = await query;
  if (error) throw error;
  return { ok: true, cleared: count ?? 0 };
}

/** clear_finished for a single job: the "Dismiss" button on one row. */
async function dismissJob(sb: Db, userId: string, body: Body) {
  // One job and a filter together is ambiguous, and guessing could delete more
  // than the user meant.
  if (body.playlist_id !== undefined || body.statuses !== undefined) {
    throw new HttpError(400, "Use job_id on its own, without playlist_id or statuses");
  }
  const job = await loadOwnJob(sb, userId, body.job_id);
  // The status is checked by the delete itself, so a job that becomes active
  // again in between is not deleted.
  const { count, error } = await sb
    .from("placement_jobs")
    .delete({ count: "exact" })
    .eq("id", job.id)
    .eq("user_id", userId)
    .in("status", FINISHED_STATUSES);
  if (error) throw error;
  if (!count) throw new HttpError(409, "Only finished jobs can be dismissed");
  return { ok: true, cleared: 1 };
}

async function setSpikeSettings(sb: Db, userId: string, body: Body) {
  const { multiplier, min_followers: minFollowers } = body;
  if (typeof multiplier !== "number" || !(multiplier >= 1 && multiplier <= 1000)) {
    throw new HttpError(400, "Multiplier must be between 1 and 1,000");
  }
  if (
    typeof minFollowers !== "number" ||
    !Number.isInteger(minFollowers) ||
    minFollowers < 0 ||
    minFollowers > 10_000_000
  ) {
    throw new HttpError(400, "Minimum followers must be a whole number from 0 to 10,000,000");
  }
  const { error } = await sb
    .from("profiles")
    .update({ spike_multiplier: multiplier, spike_min_followers: minFollowers })
    .eq("id", userId);
  if (error) throw error;
  return { ok: true, spike_multiplier: multiplier, spike_min_followers: minFollowers };
}
