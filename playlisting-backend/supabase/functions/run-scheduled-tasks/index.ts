/**
 * Edge Function: run-scheduled-tasks
 *
 * RETIRED: replaced by run-placement-jobs. Migration 009 stops its cron job and
 * copies its tasks to placement_jobs. The code stays until scheduled_tasks is
 * dropped. Two guards make an accidental call harmless, because this worker
 * deletes every copy of a track without checking: it needs the cron secret, and
 * it skips tasks that were copied (migrated_at is set).
 *
 * The worker for the scheduled_tasks queue. pg_cron calls this periodically.
 * It finds pending tasks whose scheduled_for has passed and executes them
 * (currently: "remove"), then marks each completed or failed.
 *
 * Same consistency model as playlist-actions: Spotify first, then our DB.
 *
 * Auto-injected: SUPABASE_URL, SUPABASE_SERVICE_ROLE_KEY
 * Secrets: SPOTIFY_CLIENT_ID, SPOTIFY_CLIENT_SECRET
 */

import { createAdminClient, json, requireCron } from "../_shared/auth.ts";
import { SPOTIFY_API, refreshSpotifyToken } from "../_shared/spotify.ts";

Deno.serve(async (req) => {
  try {
    const denied = await requireCron(req);
    if (denied) return denied;

    const clientId = Deno.env.get("SPOTIFY_CLIENT_ID")!;
    const clientSecret = Deno.env.get("SPOTIFY_CLIENT_SECRET")!;
    const supabase = createAdminClient();

    const nowIso = new Date().toISOString();

    // Due, pending tasks (uses the partial index idx_scheduled_tasks_pending).
    const { data: tasks, error } = await supabase
      .from("scheduled_tasks")
      .select("id, user_id, playlist_id, track_id, action_type")
      .eq("status", "pending")
      .is("migrated_at", null)
      .lte("scheduled_for", nowIso)
      .order("scheduled_for", { ascending: true })
      .limit(50);

    if (error) {
      return json({ error: "Failed to load tasks", details: error.message }, 500);
    }
    if (!tasks || tasks.length === 0) {
      return json({ processed: 0, results: [] });
    }

    // Refresh each user's Spotify token at most once per run.
    const tokenCache = new Map<string, string>();
    const results: Array<{ id: string; status: string; error?: string }> = [];

    for (const task of tasks) {
      try {
        let accessToken = tokenCache.get(task.user_id);
        if (!accessToken) {
          const { data: profile } = await supabase
            .from("profiles")
            .select("spotify_refresh_token")
            .eq("id", task.user_id)
            .single();
          if (!profile?.spotify_refresh_token) {
            throw new Error("User has no Spotify refresh token");
          }
          const fresh = await refreshSpotifyToken(
            profile.spotify_refresh_token,
            clientId,
            clientSecret
          );
          if (!fresh) throw new Error("Spotify token refresh failed");
          accessToken = fresh;
          tokenCache.set(task.user_id, accessToken);
        }

        if (task.action_type === "remove") {
          const res = await fetch(
            `${SPOTIFY_API}/playlists/${task.playlist_id}/items`,
            {
              method: "DELETE",
              headers: {
                Authorization: `Bearer ${accessToken}`,
                "Content-Type": "application/json",
              },
              body: JSON.stringify({
                items: [{ uri: `spotify:track:${task.track_id}` }],
              }),
            }
          );
          if (!res.ok) {
            throw new Error(`Spotify remove ${res.status}: ${await res.text()}`);
          }
          const { snapshot_id } = await res.json().catch(() => ({}));

          await supabase
            .from("playlist_tracks")
            .delete()
            .eq("playlist_id", task.playlist_id)
            .eq("track_id", task.track_id);

          await supabase.from("track_history").insert({
            user_id: task.user_id,
            playlist_id: task.playlist_id,
            track_id: task.track_id,
            action: "removed",
            acted_at: new Date().toISOString(),
          });

          if (snapshot_id) {
            await supabase
              .from("playlists")
              .update({ snapshot_id })
              .eq("id", task.playlist_id);
          }
        } else {
          throw new Error(`Unsupported action_type: ${task.action_type}`);
        }

        await supabase
          .from("scheduled_tasks")
          .update({ status: "completed" })
          .eq("id", task.id);
        results.push({ id: task.id, status: "completed" });
      } catch (err) {
        await supabase
          .from("scheduled_tasks")
          .update({ status: "failed" })
          .eq("id", task.id);
        results.push({
          id: task.id,
          status: "failed",
          error: err instanceof Error ? err.message : String(err),
        });
      }
    }

    console.log(`Processed ${results.length} scheduled task(s)`);
    return json({ processed: results.length, results });
  } catch (err) {
    console.error("run-scheduled-tasks error:", err);
    return json(
      { error: "Internal error", details: err instanceof Error ? err.message : String(err) },
      500
    );
  }
});
