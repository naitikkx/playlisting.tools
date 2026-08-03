/**
 * Shared Spotify helpers for Edge Functions.
 * (sync-playlists has its own inline copy; new functions import from here.)
 */

export const SPOTIFY_API = "https://api.spotify.com/v1";

/**
 * Exchange a long-lived Spotify refresh token for a fresh 1-hour access token.
 * Returns null on failure (caller decides how to surface it).
 */
export async function refreshSpotifyToken(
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
