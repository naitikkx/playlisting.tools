/**
 * placement_jobs plumbing shared by the two functions that touch the table:
 * `placements` (user clicks) and `run-placement-jobs` (the minute worker).
 *
 * Removal lives here because both of them do it: the worker when time is up, and
 * `placements` when the user presses Cancel on a track already in the playlist.
 */

import type { SupabaseClient } from "https://esm.sh/@supabase/supabase-js@2";
import type { JobKind, JobStatus } from "./placement-logic.ts";
import { recordRemove } from "./reconcile.ts";
import { safeRemove } from "./safe-remove.ts";
import type { TokenResult } from "./spotify.ts";

/** One row of placement_jobs (see migration 009 for what each column means). */
export interface PlacementJob {
  id: string;
  user_id: string;
  playlist_id: string;
  track_id: string;
  kind: JobKind;
  position: number | null; // 0-based; null for removal-only jobs
  add_at: string;
  stay_minutes: number | null;
  remove_at: string | null;
  status: JobStatus;
  error: string | null;
  added_at: string | null;
  removed_at: string | null;
  claimed_at: string | null;
  delete_accepted: boolean;
  created_at: string;
  updated_at: string;
}

/**
 * Write a job's result, but only if the job is still ours.
 *
 * Between claiming a job and finishing it the row may have moved on (the user
 * pressed "Mark removed", or a later run took over a stuck job). Matching on the
 * status and claim time we hold means a late writer changes nothing.
 *
 * Tried three times: the Spotify change has already happened, so losing this one
 * write would leave a track in the playlist that nobody remembers to remove.
 *
 * Returns the saved row, or null if the job had moved on or saving failed.
 */
export async function settleJob(
  supabase: SupabaseClient,
  job: PlacementJob,
  patch: Partial<PlacementJob>
): Promise<PlacementJob | null> {
  for (let attempt = 1; ; attempt++) {
    const { data, error } = await supabase
      .from("placement_jobs")
      .update(patch)
      .eq("id", job.id)
      .eq("status", job.status)
      .eq("claimed_at", job.claimed_at)
      .select()
      .maybeSingle();
    if (!error) return data as PlacementJob | null;
    console.error(`Saving job ${job.id} failed (try ${attempt}): ${error.message}`);
    if (attempt === 3) return null;
    await new Promise((r) => setTimeout(r, 500 * attempt));
  }
}

/**
 * Run safe removal for a job that was just claimed (status `removing`) and save
 * what happened. Returns the job as it now stands (see settleJob for null).
 */
export async function runRemoval(
  supabase: SupabaseClient,
  job: PlacementJob,
  token: TokenResult
): Promise<PlacementJob | null> {
  // No usable token: same choice as for any Spotify error, wait or give up.
  if (!token.ok) {
    return settleJob(supabase, job, {
      status: token.blocked ? "removal_blocked" : "in_playlist",
      error: token.error,
    });
  }

  const outcome = await safeRemove(token.token, job.playlist_id, job.track_id);

  // An earlier run deleted the track but couldn't confirm it. Finding no copies
  // now IS that confirmation, so report "removed", not a puzzling "not found".
  const confirmed = outcome.status === "not_found" && job.delete_accepted;

  if (outcome.status === "removed" || confirmed) {
    const saved = await settleJob(supabase, job, {
      status: "removed",
      removed_at: new Date().toISOString(),
      error: null,
    });
    await recordRemove(supabase, {
      userId: job.user_id,
      playlistId: job.playlist_id,
      trackId: job.track_id,
    });
    return saved;
  }

  return settleJob(supabase, job, {
    // Back to in_playlist with remove_at already past = due again next run.
    status: outcome.status === "retry" ? "in_playlist" : outcome.status,
    error: outcome.error,
    delete_accepted: job.delete_accepted || outcome.deleteAccepted,
  });
}
