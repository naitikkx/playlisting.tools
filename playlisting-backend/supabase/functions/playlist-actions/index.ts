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
 * Identity (user_id) is supplied by our trusted /api/playlist-actions route,
 * which derives it from the verified session — never from the raw client.
 *
 * Body: { user_id, action, ... }
 *   search: { action: "search", query }
 *   add:    { action: "add", playlist_id, track_id, position?, title?, artist_name?, album_art_url? }
 *   remove: { action: "remove", playlist_id, track_id }
 */

import { createClient, SupabaseClient } from "https://esm.sh/@supabase/supabase-js@2";
import { SPOTIFY_API, refreshSpotifyToken } from "../_shared/spotify.ts";

interface ActionBody {
  user_id: string;
  action: "search" | "add" | "remove" | "shuffle";
  playlist_id?: string;
  track_id?: string;
  position?: number;
  query?: string;
  // Track metadata for the DB reconcile on add (the caller has it from search).
  title?: string;
  artist_name?: string;
  album_art_url?: string | null;
}

function json(body: unknown, status = 200): Response {
  return new Response(JSON.stringify(body), {
    status,
    headers: { "Content-Type": "application/json" },
  });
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
    const authHeader = req.headers.get("Authorization");
    if (!authHeader?.startsWith("Bearer ")) {
      return json({ error: "Missing authorization" }, 401);
    }

    const supabaseUrl = Deno.env.get("SUPABASE_URL")!;
    const serviceKey = Deno.env.get("SUPABASE_SERVICE_ROLE_KEY")!;
    const clientId = Deno.env.get("SPOTIFY_CLIENT_ID")!;
    const clientSecret = Deno.env.get("SPOTIFY_CLIENT_SECRET")!;
    const supabase = createClient(supabaseUrl, serviceKey);

    const body = (await req.json()) as ActionBody;
    const { user_id, action } = body;
    if (!user_id || !action) {
      return json({ error: "Missing user_id or action" }, 400);
    }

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
      const query = body.query?.trim();
      if (!query) return json({ error: "Missing query" }, 400);

      const url = `${SPOTIFY_API}/search?q=${encodeURIComponent(
        query
      )}&type=track&limit=10`;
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
      const results = (data.tracks?.items ?? []).map((t: any) => ({
        id: t.id,
        title: t.name,
        artist_name: (t.artists ?? []).map((a: { name: string }) => a.name).join(", "),
        album_art_url: t.album?.images?.[0]?.url ?? null,
        uri: t.uri,
      }));
      return json({ results });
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
      await supabase.from("tracks").upsert(
        {
          id: track_id,
          title: body.title ?? "Unknown track",
          artist_name: body.artist_name ?? "",
          album_art_url: body.album_art_url ?? null,
        },
        { onConflict: "id" }
      );

      // Position for our row: use the requested one, else append to the end.
      let pos = body.position;
      if (typeof pos !== "number") {
        const { data: last } = await supabase
          .from("playlist_tracks")
          .select("position")
          .eq("playlist_id", playlist_id)
          .order("position", { ascending: false })
          .limit(1);
        pos = (last?.[0]?.position ?? -1) + 1;
      }

      await supabase.from("playlist_tracks").upsert(
        {
          playlist_id,
          track_id,
          position: pos,
          added_at: new Date().toISOString(),
        },
        { onConflict: "playlist_id,track_id" }
      );

      await supabase.from("track_history").insert({
        user_id,
        playlist_id,
        track_id,
        action: "added",
        acted_at: new Date().toISOString(),
      });

      if (snapshot_id) {
        await supabase
          .from("playlists")
          .update({ snapshot_id })
          .eq("id", playlist_id);
      }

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

      await supabase
        .from("playlist_tracks")
        .delete()
        .eq("playlist_id", playlist_id)
        .eq("track_id", track_id);

      await supabase.from("track_history").insert({
        user_id,
        playlist_id,
        track_id,
        action: "removed",
        acted_at: new Date().toISOString(),
      });

      if (snapshot_id) {
        await supabase
          .from("playlists")
          .update({ snapshot_id })
          .eq("id", playlist_id);
      }

      return json({ ok: true, action: "remove", track_id, snapshot_id });
    }

    // ── shuffle ── (reorder the whole playlist for freshness)
    if (action === "shuffle") {
      // 1. Fetch the CURRENT tracklist from Spotify (authoritative — so a
      //    destructive replace never drops tracks added elsewhere).
      const currentUris: string[] = [];
      let url: string | null =
        `${SPOTIFY_API}/playlists/${playlist_id}/items?limit=100&fields=items(is_local,track(id,uri)),next`;
      while (url) {
        const r = await fetch(url, {
          headers: { Authorization: `Bearer ${accessToken}` },
        });
        if (!r.ok) {
          return json(
            { error: `Spotify fetch items failed: ${r.status}`, details: await r.text() },
            502
          );
        }
        const d = await r.json();
        for (const it of d.items ?? []) {
          if (!it?.is_local && it.track?.uri) currentUris.push(it.track.uri);
        }
        url = d.next;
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
