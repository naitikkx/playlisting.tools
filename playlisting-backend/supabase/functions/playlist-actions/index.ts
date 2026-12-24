/**
 * Edge Function: playlist-actions
 *
 * Spotify operations that need the user's token: search, add, remove
 * (reorder/shuffle to come). These are the deterministic primitives that both
 * the UI and (later) the AI agent call.
 *
 * Writes are Spotify-first: we change Spotify (source of truth), then reconcile
 * our DB. If the DB step misses, sync-playlists fixes it later via snapshot diff.
 *
 * The caller is identified by the JWT in the Authorization header (requireUser).
 * A user_id in the body is ignored.
 *
 * Body: { action, ... }
 *   search: { action: "search", query, offset? }
 *           → { results, next_offset, total }. Spotify gives at most 10 tracks
 *           per request; pass next_offset back as offset to get the next 10.
 *           next_offset is null once a batch comes back with fewer than 10.
 *           `total` is Spotify's own estimate and is not reliable.
 *   add:    { action: "add", playlist_id, track_id, position?, title?, artist_name?, album_art_url? }
 *   remove: { action: "remove", playlist_id, track_id }
 */

import type { SupabaseClient } from "https://esm.sh/@supabase/supabase-js@2";
import { createAdminClient, json, requireUser } from "../_shared/auth.ts";
import { recordAdd, recordRemove } from "../_shared/reconcile.ts";
import { entryTrack, SPOTIFY_API, refreshSpotifyToken } from "../_shared/spotify.ts";

/** The parts of a `/items` page that shuffle reads. */
interface ItemsPage {
  items?: Array<{
    is_local?: boolean;
    item?: { uri?: string } | null;
    track?: { uri?: string } | null;
  } | null>;
  next: string | null;
  total?: number;
}

/** Most tracks Spotify returns for one search request. */
const SEARCH_PAGE_SIZE = 10;
/** Spotify refuses offset + limit above this. */
const SEARCH_MAX_RESULTS = 1000;

interface ActionBody {
  action: "search" | "add" | "remove" | "shuffle";
  playlist_id?: string;
  track_id?: string;
  position?: number;
  query?: string;
  /** search only: how many results to skip (0, 10, 20, ...). */
  offset?: number;
  // Track metadata for the DB reconcile on add (the caller has it from search).
  title?: string;
  artist_name?: string;
  album_art_url?: string | null;
}

/** Confirm the playlist exists and belongs to this user (only owned = editable). */
async function assertOwnership(
  supabase: SupabaseClient,
  playlistId: string,
  userId: string
): Promise<boolean> {
  const { data, error } = await supabase
    .from("playlists")
    .select("id, user_id")
    .eq("id", playlistId)
    .single();
  return !error && !!data && data.user_id === userId;
}

Deno.serve(async (req) => {
  try {
    const clientId = Deno.env.get("SPOTIFY_CLIENT_ID")!;
    const clientSecret = Deno.env.get("SPOTIFY_CLIENT_SECRET")!;
    const supabase = createAdminClient();

    const auth = await requireUser(req, supabase);
    if (auth instanceof Response) return auth;
    const user_id = auth.userId;

    const body = (await req.json()) as ActionBody;
    const { action } = body;
    if (!action) return json({ error: "Missing action" }, 400);

    // Every action needs a Spotify access token for this user.
    const { data: profile, error: profErr } = await supabase
      .from("profiles")
      .select("spotify_refresh_token")
      .eq("id", user_id)
      .single();
    if (profErr || !profile?.spotify_refresh_token) {
      return json({ error: "User has no Spotify refresh token" }, 400);
    }
    const accessToken = await refreshSpotifyToken(
      profile.spotify_refresh_token,
      clientId,
      clientSecret
    );
    if (!accessToken) {
      return json({ error: "Spotify token refresh failed" }, 502);
    }

    // ── search ── (read-only; no playlist needed)
    if (action === "search") {
      // typeof first: a number or an object has no .trim() and would crash.
      const query = typeof body.query === "string" ? body.query.trim() : "";
      if (!query) return json({ error: "Missing query" }, 400);

      // Spotify's limits (Feb 2026 spec): at most 10 results per request, and
      // offset + limit may not go past 1000. So "all the results" means asking
      // again with a higher offset, which the search box does as you scroll.
      const offset = body.offset ?? 0;
      if (!Number.isInteger(offset) || offset < 0 || offset > SEARCH_MAX_RESULTS - SEARCH_PAGE_SIZE) {
        return json({ error: "Invalid offset" }, 400);
      }

      const url = `${SPOTIFY_API}/search?q=${encodeURIComponent(
        query
      )}&type=track&limit=${SEARCH_PAGE_SIZE}&offset=${offset}`;
      const res = await fetch(url, {
        headers: { Authorization: `Bearer ${accessToken}` },
      });
      if (!res.ok) {
        return json(
          { error: `Spotify search failed: ${res.status}`, details: await res.text() },
          502
        );
      }
      const data = await res.json();
      // eslint-disable-next-line @typescript-eslint/no-explicit-any
      const items: any[] = data.tracks?.items ?? [];
      const results = items
        // Spotify can return null for a track it can't show in this market.
        .filter((t) => t && t.id)
        .map((t) => ({
          id: t.id,
          title: t.name,
          artist_name: (t.artists ?? []).map((a: { name: string }) => a.name).join(", "),
          album_art_url: t.album?.images?.[0]?.url ?? null,
          uri: t.uri,
        }));

      // Where the next request should start, or null when this was the last one.
      // The only honest signal is a FULL batch: seen on the live API (2026-12-25),
      // Spotify's `total` grows as you page (16, 20, 25, 28 for "love") and its
      // `next` is null while later offsets still return ten tracks each. So we
      // keep going until a batch comes back short, or we reach Spotify's cap.
      const total: number | null =
        typeof data.tracks?.total === "number" ? data.tracks.total : null;
      const reached = offset + SEARCH_PAGE_SIZE;
      const hasMore = items.length >= SEARCH_PAGE_SIZE && reached < SEARCH_MAX_RESULTS;
      return json({ results, next_offset: hasMore ? reached : null, total });
    }

    // ── writes below need a playlist the user owns ──
    const { playlist_id, track_id } = body;
    if (!playlist_id) return json({ error: "Missing playlist_id" }, 400);
    if (!(await assertOwnership(supabase, playlist_id, user_id))) {
      return json({ error: "Playlist not found or not yours" }, 403);
    }

    // ── add ──
    if (action === "add") {
      if (!track_id) return json({ error: "Missing track_id" }, 400);

      // 1. Spotify first. POST /items with { uris, position? } (2026 spec).
      const addBody: Record<string, unknown> = {
        uris: [`spotify:track:${track_id}`],
      };
      if (typeof body.position === "number") addBody.position = body.position;

      const res = await fetch(
        `${SPOTIFY_API}/playlists/${playlist_id}/items`,
        {
          method: "POST",
          headers: {
            Authorization: `Bearer ${accessToken}`,
            "Content-Type": "application/json",
          },
          body: JSON.stringify(addBody),
        }
      );
      if (!res.ok) {
        return json(
          { error: `Spotify add failed: ${res.status}`, details: await res.text() },
          502
        );
      }
      const { snapshot_id } = await res.json().catch(() => ({}));

      // 2. Reconcile our DB (cache the track + link it + log history).
      await recordAdd(supabase, {
        userId: user_id,
        playlistId: playlist_id,
        trackId: track_id,
        position: body.position,
        snapshotId: snapshot_id,
        metadata: {
          title: body.title ?? "Unknown track",
          artist_name: body.artist_name ?? "",
          album_art_url: body.album_art_url ?? null,
        },
      });

      return json({ ok: true, action: "add", track_id, snapshot_id });
    }

    // ── remove ──
    if (action === "remove") {
      if (!track_id) return json({ error: "Missing track_id" }, 400);

      const res = await fetch(
        `${SPOTIFY_API}/playlists/${playlist_id}/items`,
        {
          method: "DELETE",
          headers: {
            Authorization: `Bearer ${accessToken}`,
            "Content-Type": "application/json",
          },
          // 2026 spec: DELETE /items expects { items: [{ uri }] } (not "tracks").
          body: JSON.stringify({
            items: [{ uri: `spotify:track:${track_id}` }],
          }),
        }
      );
      if (!res.ok) {
        return json(
          { error: `Spotify remove failed: ${res.status}`, details: await res.text() },
          502
        );
      }
      const { snapshot_id } = await res.json().catch(() => ({}));

      await recordRemove(supabase, {
        userId: user_id,
        playlistId: playlist_id,
        trackId: track_id,
        snapshotId: snapshot_id,
      });

      return json({ ok: true, action: "remove", track_id, snapshot_id });
    }

    // ── shuffle ── (reorder the whole playlist for freshness)
    if (action === "shuffle") {
      // 1. Fetch the CURRENT tracklist from Spotify (authoritative — so a
      //    destructive replace never drops tracks added elsewhere).
      //    The replace below rebuilds the playlist from THIS list, so whatever is
      //    missing from it is gone for good. That is why we count everything and
      //    refuse unless every single entry is a track we can put back.
      const currentUris: string[] = [];
      let entriesSeen = 0;
      let unreadable = 0; // no uri at all: unavailable, or a format we don't know
      let notTracks = 0; // local files and episodes
      let total: number | undefined;
      let url: string | null =
        `${SPOTIFY_API}/playlists/${playlist_id}/items?limit=100&fields=items(is_local,item(uri),track(uri)),next,total`;
      while (url) {
        const r: Response = await fetch(url, {
          headers: { Authorization: `Bearer ${accessToken}` },
        });
        if (!r.ok) {
          return json(
            { error: `Spotify fetch items failed: ${r.status}`, details: await r.text() },
            502
          );
        }
        const d: ItemsPage = await r.json();
        for (const it of d.items ?? []) {
          entriesSeen++;
          const uri = entryTrack(it)?.uri;
          if (!uri) unreadable++;
          else if (it?.is_local || !uri.startsWith("spotify:track:")) notTracks++;
          else currentUris.push(uri);
        }
        total = d.total;
        url = d.next;
      }

      // Nothing recognisable at all points at Spotify's answer, not the playlist.
      if (entriesSeen > 0 && unreadable === entriesSeen) {
        return json({ error: "Couldn't read this playlist's tracks from Spotify" }, 502);
      }
      if (notTracks > 0) {
        return json(
          {
            error:
              "This playlist contains local files or podcast episodes, which shuffling would remove. Shuffle it in Spotify instead.",
          },
          409
        );
      }
      if (unreadable > 0) {
        return json(
          {
            error:
              "This playlist contains unavailable items, which shuffling would remove. Shuffle it in Spotify instead.",
          },
          409
        );
      }
      if (entriesSeen !== total) {
        return json(
          { error: "Couldn't read the whole playlist, so nothing was shuffled. Try again in a moment." },
          409
        );
      }

      if (currentUris.length < 2) {
        return json({ ok: true, action: "shuffle", count: currentUris.length });
      }

      // 2. Fisher-Yates shuffle.
      const shuffled = [...currentUris];
      for (let i = shuffled.length - 1; i > 0; i--) {
        const j = Math.floor(Math.random() * (i + 1));
        [shuffled[i], shuffled[j]] = [shuffled[j], shuffled[i]];
      }

      // 3. Replace on Spotify. PUT sets the first ≤100; POST appends the rest.
      const putRes = await fetch(
        `${SPOTIFY_API}/playlists/${playlist_id}/items`,
        {
          method: "PUT",
          headers: {
            Authorization: `Bearer ${accessToken}`,
            "Content-Type": "application/json",
          },
          body: JSON.stringify({ uris: shuffled.slice(0, 100) }),
        }
      );
      if (!putRes.ok) {
        return json(
          { error: `Spotify shuffle failed: ${putRes.status}`, details: await putRes.text() },
          502
        );
      }
      let snapshot_id = (await putRes.json().catch(() => ({}))).snapshot_id;

      for (let i = 100; i < shuffled.length; i += 100) {
        const postRes = await fetch(
          `${SPOTIFY_API}/playlists/${playlist_id}/items`,
          {
            method: "POST",
            headers: {
              Authorization: `Bearer ${accessToken}`,
              "Content-Type": "application/json",
            },
            body: JSON.stringify({ uris: shuffled.slice(i, i + 100) }),
          }
        );
        if (!postRes.ok) {
          return json(
            { error: `Spotify shuffle append failed: ${postRes.status}`, details: await postRes.text() },
            502
          );
        }
        snapshot_id =
          (await postRes.json().catch(() => ({}))).snapshot_id ?? snapshot_id;
      }

      // 4. Reconcile our DB positions (only rows we already have; NEVER touch
      //    added_at, so the "date added" shown in the UI stays intact).
      const shuffledIds = shuffled.map((uri) => uri.split(":").pop()!);
      const { data: existing } = await supabase
        .from("playlist_tracks")
        .select("track_id")
        .eq("playlist_id", playlist_id);
      const existingSet = new Set((existing ?? []).map((r) => r.track_id));
      const updates = shuffledIds
        .map((track_id, position) => ({ playlist_id, track_id, position }))
        .filter((u) => existingSet.has(u.track_id));
      if (updates.length > 0) {
        await supabase
          .from("playlist_tracks")
          .upsert(updates, { onConflict: "playlist_id,track_id" });
      }

      if (snapshot_id) {
        await supabase
          .from("playlists")
          .update({ snapshot_id })
          .eq("id", playlist_id);
      }

      return json({ ok: true, action: "shuffle", count: shuffled.length, snapshot_id });
    }

    return json({ error: `Unsupported action: ${action}` }, 400);
  } catch (err) {
    console.error("playlist-actions error:", err);
    return json(
      {
        error: "Internal error",
        details: err instanceof Error ? err.message : String(err),
      },
      500
    );
  }
});
