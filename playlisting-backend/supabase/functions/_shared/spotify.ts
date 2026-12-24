/**
 * Shared Spotify helpers for Edge Functions.
 * (sync-playlists has its own inline copy; new functions import from here.)
 */

import type { SupabaseClient } from "https://esm.sh/@supabase/supabase-js@2";

export const SPOTIFY_API = "https://api.spotify.com/v1";

/**
 * The track inside one entry of a playlist's `/items` list.
 *
 * Spotify renamed this field in February 2026: `item` is current, `track` is its
 * deprecated twin. Reading both means nothing breaks on the day the old one goes
 * away. Any request that uses `fields` must ask for both as well.
 */
export function entryTrack<T>(
  entry: { item?: T | null; track?: T | null } | null | undefined
): T | null {
  return entry?.item ?? entry?.track ?? null;
}

/** Give up on a Spotify call after this long, so one hung request can't eat a run. */
const TIMEOUT_MS = 20_000;

/**
 * Outcome of asking for an access token. `blocked` separates "the user must sign
 * in again" from "Spotify had a bad moment", because a job should wait out the
 * second but not the first.
 */
export type TokenResult =
  | { ok: true; token: string }
  | { ok: false; blocked: boolean; error: string };

/** Exchange a long-lived refresh token for a fresh 1-hour access token. */
export async function requestSpotifyToken(
  refreshToken: string,
  clientId: string,
  clientSecret: string
): Promise<TokenResult> {
  try {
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
      signal: AbortSignal.timeout(TIMEOUT_MS),
    });
    const text = await response.text();
    if (response.ok) return { ok: true, token: JSON.parse(text).access_token };

    console.error(`Spotify token refresh failed: ${response.status} ${text}`);
    // invalid_grant = this refresh token is dead (revoked or expired).
    if (text.includes("invalid_grant")) {
      return {
        ok: false,
        blocked: true,
        error: "Spotify access has expired. Log out and sign in again.",
      };
    }
    return { ok: false, blocked: false, error: `Spotify sign-in failed: ${response.status} ${text}` };
  } catch (err) {
    console.error("Spotify token refresh failed:", err);
    return { ok: false, blocked: false, error: `Could not reach Spotify: ${String(err)}` };
  }
}

/** Same exchange for callers that only need the token. Null on any failure. */
export async function refreshSpotifyToken(
  refreshToken: string,
  clientId: string,
  clientSecret: string
): Promise<string | null> {
  const result = await requestSpotifyToken(refreshToken, clientId, clientSecret);
  return result.ok ? result.token : null;
}

/** Look up a user's stored refresh token and exchange it. */
export async function getUserSpotifyToken(
  supabase: SupabaseClient,
  userId: string
): Promise<TokenResult> {
  const { data: profile, error } = await supabase
    .from("profiles")
    .select("spotify_refresh_token")
    .eq("id", userId)
    .maybeSingle();
  // A database hiccup is temporary; a missing token needs the user.
  if (error) return { ok: false, blocked: false, error: `Database error: ${error.message}` };
  if (!profile?.spotify_refresh_token) {
    return { ok: false, blocked: true, error: "No Spotify access stored. Log out and sign in again." };
  }
  return requestSpotifyToken(
    profile.spotify_refresh_token,
    Deno.env.get("SPOTIFY_CLIENT_ID")!,
    Deno.env.get("SPOTIFY_CLIENT_SECRET")!
  );
}

/** Result of a Web API call. `status` is 0 when no usable answer arrived. */
export type SpotifyResult<T> =
  | { ok: true; status: number; data: T; text: string }
  | { ok: false; status: number; error: string };

/**
 * One Spotify Web API call that never throws: network failures come back as a
 * value like any other error, so callers have a single path to handle.
 * `pathOrUrl` may be a path, or the full `next` URL Spotify returns for paging.
 */
export async function spotifyRequest<T>(
  token: string,
  method: "GET" | "POST" | "PUT" | "DELETE",
  pathOrUrl: string,
  body?: unknown
): Promise<SpotifyResult<T>> {
  const url = pathOrUrl.startsWith("https://") ? pathOrUrl : `${SPOTIFY_API}${pathOrUrl}`;
  try {
    const res = await fetch(url, {
      method,
      headers: {
        Authorization: `Bearer ${token}`,
        ...(body === undefined ? {} : { "Content-Type": "application/json" }),
      },
      body: body === undefined ? undefined : JSON.stringify(body),
      signal: AbortSignal.timeout(TIMEOUT_MS),
    });
    const text = await res.text();
    if (!res.ok) return { ok: false, status: res.status, error: `Spotify ${res.status}: ${text}` };
    let data = {} as T;
    try {
      data = JSON.parse(text);
    } catch {
      // For a write, success without a JSON body is still success. For a read it
      // means we know nothing, and that must not look like "empty playlist".
      if (method === "GET") {
        return { ok: false, status: 0, error: "Spotify sent an unreadable reply" };
      }
    }
    return { ok: true, status: res.status, data, text };
  } catch (err) {
    return { ok: false, status: 0, error: `Could not reach Spotify: ${String(err)}` };
  }
}
