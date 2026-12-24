/**
 * Supabase Edge Function: sync-playlists
 *
 * Background sync engine that keeps our database in sync with Spotify.
 * Called every 15 minutes by pg_cron via pg_net.
 *
 * Algorithm:
 * 1. Fetch playlists ordered by oldest last_synced_at (adaptive polling).
 * 2. Group by user → refresh each user's Spotify access token once.
 * 3. For each playlist, compare snapshot_id against Spotify's current value.
 * 4. If snapshot_id changed → fetch full tracklist, diff, update DB.
 * 5. Log all additions/removals in track_history for analytics.
 *
 * Two callers, told apart by how they prove who they are:
 *   pg_cron  `x-cron-secret` header → sweep the stalest playlists of all users
 *   a user   JWT in Authorization   → sync that user's playlists
 *
 * Required secrets (set via `supabase secrets set`):
 *   - CRON_SECRET
 *   - SPOTIFY_CLIENT_ID
 *   - SPOTIFY_CLIENT_SECRET
 *
 * Auto-injected by Supabase:
 *   - SUPABASE_URL
 *   - SUPABASE_SERVICE_ROLE_KEY
 */

import type { SupabaseClient } from "https://esm.sh/@supabase/supabase-js@2";
import { createAdminClient, requireCron, requireUser } from "../_shared/auth.ts";
import { entryTrack } from "../_shared/spotify.ts";

// ────────────────────────────────────────────────────────────
// Types
// ────────────────────────────────────────────────────────────

interface SpotifyPlaylistResponse {
  id: string;
  name: string;
  snapshot_id: string;
  description: string;
  followers?: { total?: number } | null; // not guaranteed, see syncPlaylist
  images: Array<{ url: string }>;
}

interface SpotifyTrack {
  id: string | null;
  name: string;
  // Optional: a podcast episode in a playlist has neither.
  artists?: Array<{ name: string }>;
  album?: { images?: Array<{ url: string; height: number }> };
}

/** One playlist entry as Spotify sends it (two names for one field, see entryTrack). */
interface SpotifyPlaylistEntry {
  added_at: string;
  is_local: boolean;
  item?: SpotifyTrack | null;
  track?: SpotifyTrack | null;
}

/** One playlist entry as the sync logic uses it: always `track`. */
interface SpotifyTrackObject {
  added_at: string;
  track: SpotifyTrack | null;
}

interface SpotifyPaginatedResponse {
  items: SpotifyPlaylistEntry[];
  next: string | null;
  total: number;
}

interface PlaylistRow {
  id: string;
  user_id: string;
  snapshot_id: string | null;
  profiles: {
    spotify_refresh_token: string | null;
  };
}

interface SyncResult {
  playlist_id: string;
  playlist_name: string;
  status: "skipped" | "synced" | "error";
  added: number;
  removed: number;
  error?: string;
}

// ────────────────────────────────────────────────────────────
// Configuration
// ────────────────────────────────────────────────────────────

/** Max playlists to process per invocation to stay within Edge Function time limits. */
const BATCH_SIZE = 20;

/** Spotify API base URL. */
const SPOTIFY_API = "https://api.spotify.com/v1";

/** Max items per Spotify API page. */
const SPOTIFY_PAGE_LIMIT = 100;

// ────────────────────────────────────────────────────────────
// Spotify API Helpers
// ────────────────────────────────────────────────────────────

/**
 * Exchange a Spotify refresh token for a fresh access token.
 * Access tokens expire in 1 hour; refresh tokens are long-lived.
 */
async function refreshSpotifyToken(
  refreshToken: string,
  clientId: string,
  clientSecret: string
): Promise<string | null> {
  const response = await fetch("https://accounts.spotify.com/api/token", {
    method: "POST",
    headers: {
      "Content-Type": "application/x-www-form-urlencoded",
      Authorization: `Basic ${btoa(`${clientId}:${clientSecret}`)}`,
    },
    body: new URLSearchParams({
      grant_type: "refresh_token",
      refresh_token: refreshToken,
    }),
  });

  if (!response.ok) {
    console.error(
      `Spotify token refresh failed: ${response.status} ${await response.text()}`
    );
    return null;
  }

  const data = await response.json();
  return data.access_token;
}

/**
 * Fetch playlist metadata from Spotify.
 * We only need snapshot_id, follower count, and cover image here.
 */
async function fetchPlaylistMeta(
  playlistId: string,
  accessToken: string
): Promise<SpotifyPlaylistResponse | null> {
  const response = await fetch(
    `${SPOTIFY_API}/playlists/${playlistId}?fields=id,name,snapshot_id,description,followers(total),images`,
    {
      headers: { Authorization: `Bearer ${accessToken}` },
    }
  );

  if (!response.ok) {
    console.error(
      `Spotify GET /playlists/${playlistId} failed: ${response.status}`
    );
    return null;
  }

  return response.json();
}

/**
 * Fetch ALL tracks from a playlist, handling Spotify's pagination.
 * Uses the 2026-standard `/playlists/{id}/items` endpoint.
 * Filters out local files and null tracks (deleted/unavailable).
 *
 * The caller compares this list with our database and DELETES what is missing
 * from it, so "we couldn't read it" must never look like "it is empty". Hence it
 * throws when:
 *   - any page fails (Spotify may, for example, refuse to show us the tracks of a
 *     collaborative playlist somebody else owns), or
 *   - Spotify says there are entries but we recognised none of them, which is
 *     what a renamed field would look like. (A playlist of only local files lands
 *     here too. It reports an error each sync, which costs nothing.)
 */
async function fetchAllPlaylistItems(
  playlistId: string,
  accessToken: string
): Promise<SpotifyTrackObject[]> {
  const allItems: SpotifyTrackObject[] = [];
  const trackFields = "id,name,artists(name),album(images)";
  let reported = 0; // how many entries Spotify says or shows there are
  let url: string | null =
    `${SPOTIFY_API}/playlists/${playlistId}/items?limit=${SPOTIFY_PAGE_LIMIT}&fields=items(added_at,is_local,item(${trackFields}),track(${trackFields})),next,total`;

  while (url) {
    const response: Response = await fetch(url, {
      headers: { Authorization: `Bearer ${accessToken}` },
    });

    if (!response.ok) {
      throw new Error(
        `Spotify GET items failed for ${playlistId}: ${response.status}`
      );
    }

    const data: SpotifyPaginatedResponse = await response.json();

    if (!Array.isArray(data.items)) {
      throw new Error(`Spotify sent no item list for ${playlistId}`);
    }
    reported = Math.max(reported, data.total ?? 0, data.items.length);

    // Filter out local files and tracks with null/missing IDs.
    for (const entry of data.items) {
      const track = entryTrack(entry);
      if (!entry?.is_local && track?.id) {
        allItems.push({ added_at: entry.added_at, track });
      }
    }

    url = data.next;
  }

  if (reported > 0 && allItems.length === 0) {
    throw new Error(
      `Spotify reports ${reported} items for ${playlistId}, but none were readable tracks`
    );
  }

  return allItems;
}

interface SpotifyMePlaylistItem {
  id: string;
  name: string;
  description: string | null;
  images: Array<{ url: string }>;
  owner: { id: string };
  collaborative: boolean;
}

interface SpotifyMePlaylistsResponse {
  items: SpotifyMePlaylistItem[];
  next: string | null;
}

/**
 * Import a user's playlists via GET /me/playlists into the `playlists` table:
 * the ones they own, plus collaborative ones they can edit. Playlists they
 * merely follow are skipped, since we couldn't change those.
 *
 * A collaborative playlist can appear in the lists of several of our users, but
 * our table has room for one owner per playlist. First come, first served: a
 * playlist that is already in the table never changes hands.
 *
 * snapshot_id is left alone, so brand-new imports (snapshot NULL) are still seen
 * as "changed" by the sync step that follows. Returns how many of the user's
 * playlists were found and are theirs in our table.
 */
async function discoverPlaylists(
  supabase: SupabaseClient,
  userId: string,
  spotifyUserId: string | null,
  accessToken: string
): Promise<number> {
  // Keyed by playlist id → dedupes automatically. Spotify's /me/playlists can
  // return the same playlist across pages, and a batch upsert cannot touch the
  // same conflict target (id) twice in one statement.
  const found = new Map<
    string,
    {
      id: string;
      user_id: string;
      name: string;
      description: string;
      cover_url: string | null;
      is_collaborative: boolean;
    }
  >();
  let url: string | null = `${SPOTIFY_API}/me/playlists?limit=50`;

  while (url) {
    const response: Response = await fetch(url, {
      headers: { Authorization: `Bearer ${accessToken}` },
    });
    if (!response.ok) {
      console.error(`Spotify GET /me/playlists failed: ${response.status}`);
      break;
    }
    const data: SpotifyMePlaylistsResponse = await response.json();
    for (const pl of data.items) {
      if (!pl?.id) continue;
      const isOwner = !spotifyUserId || pl.owner?.id === spotifyUserId;
      if (!isOwner && !pl.collaborative) continue; // followed only
      found.set(pl.id, {
        id: pl.id,
        user_id: userId,
        name: pl.name,
        description: pl.description ?? "",
        cover_url: pl.images?.[0]?.url ?? null,
        is_collaborative: pl.collaborative === true,
      });
    }
    url = data.next;
  }

  const rows = [...found.values()];
  if (rows.length === 0) return 0;

  // Step 1: insert the new ones. ignoreDuplicates = ON CONFLICT DO NOTHING, so a
  // playlist another user imported earlier stays theirs.
  const { error: insertErr } = await supabase
    .from("playlists")
    .upsert(rows, { onConflict: "id", ignoreDuplicates: true });
  if (insertErr) {
    console.error(`Playlist insert failed: ${insertErr.message}`);
    return 0; // write failed — report 0 imported, not the fetched count
  }

  // Step 2: refresh name, cover etc. on the ones that are ours.
  const { data: mine, error: mineErr } = await supabase
    .from("playlists")
    .select("id")
    .eq("user_id", userId);
  if (mineErr) {
    console.error(`Loading own playlists failed: ${mineErr.message}`);
    return 0;
  }
  const mineIds = new Set((mine ?? []).map((p) => p.id));
  const ownRows = rows.filter((r) => mineIds.has(r.id));
  if (ownRows.length > 0) {
    const { error } = await supabase
      .from("playlists")
      .upsert(ownRows, { onConflict: "id" });
    if (error) {
      console.error(`Playlist upsert failed: ${error.message}`);
      return 0;
    }
  }

  console.log(`Discovered ${ownRows.length} playlists for user ${userId}`);
  return ownRows.length;
}

// ────────────────────────────────────────────────────────────
// Sync Logic
// ────────────────────────────────────────────────────────────

/**
 * Sync a single playlist:
 * 1. Check snapshot_id for changes.
 * 2. If changed, diff tracks and update the database.
 */
async function syncPlaylist(
  supabase: SupabaseClient,
  playlist: PlaylistRow,
  accessToken: string
): Promise<SyncResult> {
  const result: SyncResult = {
    playlist_id: playlist.id,
    playlist_name: "",
    status: "skipped",
    added: 0,
    removed: 0,
  };

  try {
    // ── Step 1: Fetch playlist metadata from Spotify ──
    const meta = await fetchPlaylistMeta(playlist.id, accessToken);
    if (!meta) {
      result.status = "error";
      result.error = "Failed to fetch playlist metadata from Spotify";
      return result;
    }
    result.playlist_name = meta.name;

    // ── Daily follower snapshot (for M3 growth charts) ──
    // One row per playlist per day; a later sync the same day just updates it.
    // Runs on every sync path (even when the tracklist is unchanged) because
    // followers move independently of track churn.
    //
    // No number from Spotify means no reading, NOT zero followers. Saving a 0
    // would show up as everybody leaving, and the next real reading as a huge
    // follower spike. A gap in the chart is the honest result.
    const followers =
      typeof meta.followers?.total === "number" ? meta.followers.total : null;
    if (followers === null) {
      console.warn(`Spotify sent no follower count for ${playlist.id}; keeping the old one`);
    } else {
      await supabase.from("playlist_stats").upsert(
        {
          playlist_id: playlist.id,
          captured_on: new Date().toISOString().slice(0, 10), // YYYY-MM-DD (UTC)
          follower_count: followers,
          captured_at: new Date().toISOString(), // exact time of THIS reading
        },
        { onConflict: "playlist_id,captured_on" }
      );
    }

    // ── Step 2: Compare snapshot_id ──
    if (meta.snapshot_id === playlist.snapshot_id) {
      // Same tracks. Still save the follower count, which changes on its own, so
      // the sidebar shows the same number as the reading stored above. And bump
      // last_synced_at so we deprioritize this playlist.
      await supabase
        .from("playlists")
        .update({
          last_synced_at: new Date().toISOString(),
          ...(followers === null ? {} : { follower_count: followers }),
        })
        .eq("id", playlist.id);
      return result; // status: "skipped"
    }

    // ── Step 3: Snapshot changed — fetch the full tracklist ──
    console.log(
      `Playlist "${meta.name}" (${playlist.id}): snapshot changed, syncing...`
    );
    const spotifyItems = await fetchAllPlaylistItems(playlist.id, accessToken);

    // Build a map of Spotify's current tracks: trackId → { position, added_at, metadata }
    const spotifyTrackMap = new Map<
      string,
      { position: number; added_at: string; track: SpotifyTrackObject["track"] }
    >();
    spotifyItems.forEach((item, index) => {
      if (item.track?.id) {
        spotifyTrackMap.set(item.track.id, {
          position: index,
          added_at: item.added_at,
          track: item.track,
        });
      }
    });

    // ── Step 4: Get current tracks from our database ──
    const { data: dbTracks, error: dbError } = await supabase
      .from("playlist_tracks")
      .select("track_id, position")
      .eq("playlist_id", playlist.id);

    if (dbError) {
      result.status = "error";
      result.error = `DB read failed: ${dbError.message}`;
      return result;
    }

    const dbTrackIds = new Set((dbTracks || []).map((t) => t.track_id));
    const spotifyTrackIds = new Set(spotifyTrackMap.keys());

    // ── Step 5: Compute the diff ──
    const addedIds = [...spotifyTrackIds].filter((id) => !dbTrackIds.has(id));
    const removedIds = [...dbTrackIds].filter((id) => !spotifyTrackIds.has(id));

    // IDs that exist in both — we update their position.
    const keptIds = [...spotifyTrackIds].filter((id) => dbTrackIds.has(id));

    // ── Step 6: Upsert track metadata for newly added tracks ──
    if (addedIds.length > 0) {
      const trackRows = addedIds.map((id) => {
        const item = spotifyTrackMap.get(id)!;
        const track = item.track!;
        return {
          id,
          title: track.name,
          artist_name: (track.artists ?? []).map((a) => a.name).join(", "),
          album_art_url: track.album?.images?.[0]?.url ?? null,
        };
      });

      const { error: upsertErr } = await supabase
        .from("tracks")
        .upsert(trackRows, { onConflict: "id" });

      if (upsertErr) {
        console.error(`Track upsert failed: ${upsertErr.message}`);
      }
    }

    // ── Step 7: Insert new playlist_tracks ──
    if (addedIds.length > 0) {
      const newPlaylistTracks = addedIds.map((id) => {
        const item = spotifyTrackMap.get(id)!;
        return {
          playlist_id: playlist.id,
          track_id: id,
          added_at: item.added_at,
          position: item.position,
        };
      });

      await supabase.from("playlist_tracks").insert(newPlaylistTracks);
    }

    // ── Step 8: Remove deleted playlist_tracks ──
    if (removedIds.length > 0) {
      await supabase
        .from("playlist_tracks")
        .delete()
        .eq("playlist_id", playlist.id)
        .in("track_id", removedIds);
    }

    // ── Step 9: Update positions for kept tracks ──
    // Batch update: we update each track's position individually.
    // For large playlists, this could be optimized with a bulk upsert.
    for (const id of keptIds) {
      const item = spotifyTrackMap.get(id)!;
      await supabase
        .from("playlist_tracks")
        .update({ position: item.position })
        .eq("playlist_id", playlist.id)
        .eq("track_id", id);
    }

    // ── Step 10: Log churn in track_history ──
    const historyRows = [
      ...addedIds.map((track_id) => ({
        user_id: playlist.user_id,
        playlist_id: playlist.id,
        track_id,
        action: "added" as const,
        // Spotify's REAL added_at, so history reflects when the track was truly
        // added (not when we happened to first sync it). Falls back to now.
        acted_at:
          spotifyTrackMap.get(track_id)?.added_at ?? new Date().toISOString(),
      })),
      ...removedIds.map((track_id) => ({
        user_id: playlist.user_id,
        playlist_id: playlist.id,
        track_id,
        action: "removed" as const,
        // Spotify doesn't report removal time, so "now" (detection time) is best.
        acted_at: new Date().toISOString(),
      })),
    ];

    if (historyRows.length > 0) {
      await supabase.from("track_history").insert(historyRows);
    }

    // ── Step 11: Update the playlist record ──
    await supabase
      .from("playlists")
      .update({
        snapshot_id: meta.snapshot_id,
        name: meta.name,
        description: meta.description ?? "",
        cover_url: meta.images?.[0]?.url ?? null,
        // Left out when unknown, so the stored count stays as it is.
        ...(followers === null ? {} : { follower_count: followers }),
        last_synced_at: new Date().toISOString(),
      })
      .eq("id", playlist.id);

    result.status = "synced";
    result.added = addedIds.length;
    result.removed = removedIds.length;
    console.log(
      `✓ "${meta.name}": +${addedIds.length} added, -${removedIds.length} removed`
    );
  } catch (err) {
    result.status = "error";
    result.error = err instanceof Error ? err.message : String(err);
    console.error(`Sync error for ${playlist.id}:`, err);
    // Move it to the back of the queue. Cron takes the stalest playlists first,
    // so ones that always fail would otherwise block everyone else's forever.
    // snapshot_id is not saved, so the next attempt still sees the change.
    await supabase
      .from("playlists")
      .update({ last_synced_at: new Date().toISOString() })
      .eq("id", playlist.id);
  }

  return result;
}

/**
 * Per-user sync path — powers the "Sync now" button and the on-login refresh.
 * Unlike the cron path (which sweeps a global stale batch), this refreshes
 * exactly one user's playlists immediately. With `discover`, it imports the
 * user's playlists from Spotify first, then syncs each.
 */
async function handleUserSync(
  supabase: SupabaseClient,
  userId: string,
  discover: boolean,
  clientId: string,
  clientSecret: string
): Promise<Response> {
  // Look up this user's Spotify credentials.
  const { data: profile, error: profErr } = await supabase
    .from("profiles")
    .select("spotify_refresh_token, spotify_user_id")
    .eq("id", userId)
    .single();

  if (profErr || !profile?.spotify_refresh_token) {
    return new Response(
      JSON.stringify({ error: "User has no Spotify refresh token" }),
      { status: 400, headers: { "Content-Type": "application/json" } }
    );
  }

  const accessToken = await refreshSpotifyToken(
    profile.spotify_refresh_token,
    clientId,
    clientSecret
  );
  if (!accessToken) {
    return new Response(
      JSON.stringify({ error: "Spotify token refresh failed" }),
      { status: 502, headers: { "Content-Type": "application/json" } }
    );
  }

  // Optionally import the user's own playlists first.
  let discovered = 0;
  if (discover) {
    discovered = await discoverPlaylists(
      supabase,
      userId,
      profile.spotify_user_id,
      accessToken
    );
  }

  // Sync every playlist belonging to this user.
  const { data: userPls, error: plErr } = await supabase
    .from("playlists")
    .select("id, user_id, snapshot_id")
    .eq("user_id", userId);

  if (plErr) {
    return new Response(
      JSON.stringify({ error: `Failed to load playlists: ${plErr.message}` }),
      { status: 500, headers: { "Content-Type": "application/json" } }
    );
  }

  const results: SyncResult[] = [];
  for (const p of userPls ?? []) {
    results.push(await syncPlaylist(supabase, p as unknown as PlaylistRow, accessToken));
  }

  const summary = {
    mode: discover ? "discover+sync" : "user-sync",
    discovered,
    synced: results.filter((r) => r.status === "synced").length,
    skipped: results.filter((r) => r.status === "skipped").length,
    errors: results.filter((r) => r.status === "error").length,
    total_added: results.reduce((s, r) => s + r.added, 0),
    total_removed: results.reduce((s, r) => s + r.removed, 0),
    results,
  };

  console.log(
    `User ${userId} sync (${summary.mode}): discovered ${discovered}, ` +
      `${summary.synced} synced, ${summary.skipped} skipped, ${summary.errors} errors`
  );

  return new Response(JSON.stringify(summary), {
    status: 200,
    headers: { "Content-Type": "application/json" },
  });
}

// ────────────────────────────────────────────────────────────
// Edge Function Handler
// ────────────────────────────────────────────────────────────

Deno.serve(async (req) => {
  try {
    // ── Initialize Supabase admin client (bypasses RLS) ──
    const spotifyClientId = Deno.env.get("SPOTIFY_CLIENT_ID")!;
    const spotifyClientSecret = Deno.env.get("SPOTIFY_CLIENT_SECRET")!;
    const supabase = createAdminClient();

    // ── Who is calling? ──
    // The credential picks the mode, never the body: sweeping everyone's
    // playlists needs the cron secret, and a user can only sync their own.
    if (!req.headers.has("x-cron-secret")) {
      const auth = await requireUser(req, supabase);
      if (auth instanceof Response) return auth;

      // { discover: true } → import this user's playlists first, then sync.
      const body = await req.json().catch(() => ({}));
      return await handleUserSync(
        supabase,
        auth.userId,
        body?.discover === true,
        spotifyClientId,
        spotifyClientSecret
      );
    }
    const denied = await requireCron(req);
    if (denied) return denied;

    // ── Fetch playlists that need syncing ──
    // Prioritize the stalest playlists (oldest last_synced_at first).
    // Join with profiles to get the user's Spotify refresh token.
    const { data: playlists, error: fetchErr } = await supabase
      .from("playlists")
      .select(
        `
        id,
        user_id,
        snapshot_id,
        profiles!inner ( spotify_refresh_token )
      `
      )
      .not("profiles.spotify_refresh_token", "is", null)
      .order("last_synced_at", { ascending: true })
      .limit(BATCH_SIZE);

    if (fetchErr) {
      console.error("Failed to fetch playlists:", fetchErr.message);
      return new Response(
        JSON.stringify({ error: "Failed to fetch playlists", details: fetchErr.message }),
        { status: 500, headers: { "Content-Type": "application/json" } }
      );
    }

    if (!playlists || playlists.length === 0) {
      return new Response(
        JSON.stringify({ message: "No playlists to sync", results: [] }),
        { status: 200, headers: { "Content-Type": "application/json" } }
      );
    }

    console.log(`Found ${playlists.length} playlists to sync`);

    // ── Group playlists by user so we only refresh each user's token once ──
    const userPlaylists = new Map<string, { refreshToken: string; playlists: PlaylistRow[] }>();

    for (const p of playlists) {
      // Type assertion: Supabase returns profiles as an object (inner join = single row).
      const profile = p.profiles as unknown as { spotify_refresh_token: string | null };
      const refreshToken = profile?.spotify_refresh_token;

      if (!refreshToken) continue;

      if (!userPlaylists.has(p.user_id)) {
        userPlaylists.set(p.user_id, { refreshToken, playlists: [] });
      }
      userPlaylists.get(p.user_id)!.playlists.push(p as unknown as PlaylistRow);
    }

    // ── Process each user's playlists ──
    const results: SyncResult[] = [];

    for (const [userId, { refreshToken, playlists: userPls }] of userPlaylists) {
      // Refresh the Spotify access token for this user.
      const accessToken = await refreshSpotifyToken(
        refreshToken,
        spotifyClientId,
        spotifyClientSecret
      );

      if (!accessToken) {
        console.error(`Token refresh failed for user ${userId}, skipping`);
        for (const p of userPls) {
          results.push({
            playlist_id: p.id,
            playlist_name: "",
            status: "error",
            added: 0,
            removed: 0,
            error: "Spotify token refresh failed",
          });
        }
        continue;
      }

      // Sync each of this user's playlists.
      for (const playlist of userPls) {
        const result = await syncPlaylist(supabase, playlist, accessToken);
        results.push(result);
      }
    }

    // ── Return summary ──
    const summary = {
      synced: results.filter((r) => r.status === "synced").length,
      skipped: results.filter((r) => r.status === "skipped").length,
      errors: results.filter((r) => r.status === "error").length,
      total_added: results.reduce((sum, r) => sum + r.added, 0),
      total_removed: results.reduce((sum, r) => sum + r.removed, 0),
      results,
    };

    console.log(
      `Sync complete: ${summary.synced} synced, ${summary.skipped} skipped, ${summary.errors} errors`
    );

    return new Response(JSON.stringify(summary), {
      status: 200,
      headers: { "Content-Type": "application/json" },
    });
  } catch (err) {
    console.error("Unhandled sync error:", err);
    return new Response(
      JSON.stringify({
        error: "Internal sync error",
        details: err instanceof Error ? err.message : String(err),
      }),
      { status: 500, headers: { "Content-Type": "application/json" } }
    );
  }
});
