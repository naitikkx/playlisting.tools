/**
 * Edge Function: run-placement-jobs
 *
 * The scheduler's worker. pg_cron calls it every minute (migration 010) with the
 * `x-cron-secret` header. Each run:
 *   1. Tidies up jobs that a crashed run left half-done.
 *   2. Adds the tracks that are due.
 *   3. Removes the tracks whose time is up, through safe-remove.ts.
 *
 * Adding and removing treat failure differently, on purpose:
 *   Add fails     → `failed`, never retried. If Spotify did add the track but the
 *                   answer got lost, trying again would add a second copy.
 *   Remove fails  → tried again next run. Safe, because every attempt starts by
 *                   counting the copies that are really there.
 *
 * Secrets: CRON_SECRET, SPOTIFY_CLIENT_ID, SPOTIFY_CLIENT_SECRET
 */

import { createAdminClient, json, requireCron } from "../_shared/auth.ts";
import { type PlacementJob, runRemoval, settleJob } from "../_shared/jobs.ts";
import { clampPosition, removalTime } from "../_shared/placement-logic.ts";
import { recordAdd } from "../_shared/reconcile.ts";
import { getUserSpotifyToken, spotifyRequest, type TokenResult } from "../_shared/spotify.ts";

// Provided by Supabase's runtime, not by Deno itself.
declare const EdgeRuntime: { waitUntil(work: Promise<unknown>): void } | undefined;

type Db = ReturnType<typeof createAdminClient>;

/**
 * Stop starting new work after this long. The platform ends a function at 150s
 * (free plan), and being cut off mid-job is worse than leaving it a minute.
 * Adds stop sooner so that a big batch of them can't crowd out the removals.
 */
const ADDS_UNTIL_MS = 50_000;
const REMOVALS_UNTIL_MS = 95_000;

/** A job claimed this long ago belongs to a run that died. */
const STUCK_AFTER_MS = 10 * 60_000;

Deno.serve(async (req) => {
  const denied = await requireCron(req);
  if (denied) return denied;

  // pg_net hangs up after 2 seconds. waitUntil tells the platform to let the work
  // finish anyway; we also await it so a caller who does wait gets a summary.
  const work = run(createAdminClient());
  if (typeof EdgeRuntime !== "undefined") EdgeRuntime.waitUntil(work.catch(() => {}));
  try {
    return json(await work);
  } catch (err) {
    console.error("run-placement-jobs error:", err);
    return json({ error: "Internal error", details: String(err) }, 500);
  }
});

async function run(supabase: Db) {
  const startedAt = Date.now();
  const results: Array<{ id: string; status: string; error: string | null }> = [];

  /** Ask Spotify for each user's token once per run, not once per job. */
  const tokens = new Map<string, TokenResult>();
  const tokenFor = async (userId: string) => {
    const known = tokens.get(userId);
    if (known) return known;
    const fresh = await getUserSpotifyToken(supabase, userId);
    tokens.set(userId, fresh);
    return fresh;
  };

  /**
   * Claim and process jobs one at a time until none are due or time runs out.
   * One at a time, because a claimed job is locked away from every other run: if
   * we claimed ten and died on the first, nine would be stuck for no reason.
   */
  const drain = async (
    rpc: "claim_due_adds" | "claim_due_removals",
    untilMs: number,
    process: (job: PlacementJob, token: TokenResult) => Promise<PlacementJob | null>
  ) => {
    while (Date.now() - startedAt < untilMs) {
      const { data, error } = await supabase.rpc(rpc, { p_limit: 1 });
      if (error) throw new Error(`${rpc} failed: ${error.message}`);
      const job = (data as PlacementJob[] | null)?.[0];
      if (!job) return;
      const after = await process(job, await tokenFor(job.user_id));
      results.push({
        id: job.id,
        status: after?.status ?? "changed_meanwhile",
        error: after?.error ?? null,
      });
    }
  };

  await recoverStuckJobs(supabase);
  await drain("claim_due_adds", ADDS_UNTIL_MS, (job, token) => addTrack(supabase, job, token));
  await drain("claim_due_removals", REMOVALS_UNTIL_MS, (job, token) =>
    runRemoval(supabase, job, token)
  );

  if (results.length > 0) console.log(`Processed ${results.length} placement job(s)`);
  return { processed: results.length, results };
}

/**
 * A run that crashed leaves its job in `adding` or `removing`, where no claim
 * would ever pick it up again.
 */
async function recoverStuckJobs(supabase: Db) {
  const cutoff = new Date(Date.now() - STUCK_AFTER_MS).toISOString();

  // We can't know whether the track went in, and adding again could double it.
  const adds = await supabase
    .from("placement_jobs")
    .update({
      status: "failed",
      error: "The scheduler was interrupted while adding. Check the playlist: the track may have been added.",
    })
    .eq("status", "adding")
    .lt("claimed_at", cutoff);
  if (adds.error) console.error("Recovering stuck adds failed:", adds.error.message);

  // Removal counts copies first, so starting over is safe.
  const removals = await supabase
    .from("placement_jobs")
    .update({ status: "in_playlist", error: "The scheduler was interrupted while removing. Trying again." })
    .eq("status", "removing")
    .lt("claimed_at", cutoff);
  if (removals.error) console.error("Recovering stuck removals failed:", removals.error.message);
}

/** Add one claimed track to its playlist and start its stay. */
async function addTrack(
  supabase: Db,
  job: PlacementJob,
  token: TokenResult
): Promise<PlacementJob | null> {
  const fail = (error: string) => settleJob(supabase, job, { status: "failed", error });

  if (!token.ok) return fail(token.error);

  // How long is the playlist right now? (Local files and episodes count too.)
  const length = await spotifyRequest<{ total: number }>(
    token.token,
    "GET",
    `/playlists/${job.playlist_id}/items?limit=1&fields=total`
  );
  if (!length.ok) return fail(length.error);
  if (typeof length.data.total !== "number") return fail("Spotify didn't report the playlist length");
  const position = clampPosition(job.position ?? 0, length.data.total);

  const added = await spotifyRequest(token.token, "POST", `/playlists/${job.playlist_id}/items`, {
    uris: [`spotify:track:${job.track_id}`],
    position,
  });
  if (!added.ok) {
    // Status 0 = no answer: the request may still have gone through.
    return fail(
      added.status === 0 ? `${added.error}. Check the playlist: the track may have been added.` : added.error
    );
  }

  // The stay counts from the real add time. If the worker ran late, the track
  // still gets its full duration.
  const addedAt = new Date();
  const saved = await settleJob(supabase, job, {
    status: "in_playlist",
    position, // where it actually landed
    added_at: addedAt.toISOString(),
    remove_at: removalTime(addedAt, job.stay_minutes!).toISOString(),
    error: null,
    claimed_at: null,
  });

  // No metadata: `placements` stored the track's details when the job was made.
  await recordAdd(supabase, {
    userId: job.user_id,
    playlistId: job.playlist_id,
    trackId: job.track_id,
    position,
  });
  return saved;
}
