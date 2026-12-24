/**
 * Safe removal: take a track out of a playlist only when that is unambiguous.
 *
 * Why not just call DELETE? Spotify's delete-by-URI removes EVERY copy of the
 * track. If the user added the song again themselves, a plain delete would take
 * their copy too. So we look first, delete only when there is exactly one copy,
 * then look again to confirm.
 *
 *   read playlist → count copies → 0: not_found, 2+: duplicate_found (hands off)
 *                                → 1: DELETE → read again → removed | failed
 *
 * This file only talks to Spotify. Saving the outcome is the job of jobs.ts.
 */

import { classifyRemovalError, decideRemoval } from "./placement-logic.ts";
import { entryTrack, spotifyRequest } from "./spotify.ts";

export interface RemovalOutcome {
  /** "retry" is not a job status: it means "put it back for the next run". */
  status: "removed" | "not_found" | "duplicate_found" | "failed" | "removal_blocked" | "retry";
  error: string | null;
  /** True when Spotify accepted our DELETE, even if the check after it failed. */
  deleteAccepted: boolean;
}

interface ItemsPage {
  items: Array<{ item?: { uri?: string } | null; track?: { uri?: string } | null } | null>;
  next: string | null;
}

type SpotifyFailure = { ok: false; status: number; error: string };

const sleep = (ms: number) => new Promise((r) => setTimeout(r, ms));

/** Read every page of the playlist and count how often the track appears. */
async function countPages(
  token: string,
  playlistId: string,
  uri: string
): Promise<{ ok: true; copies: number } | SpotifyFailure> {
  let copies = 0;
  // Both names of the same field; see entryTrack().
  let url: string | null =
    `/playlists/${playlistId}/items?limit=100&fields=items(item(uri),track(uri)),next`;
  while (url) {
    const page: Awaited<ReturnType<typeof spotifyRequest<ItemsPage>>> =
      await spotifyRequest<ItemsPage>(token, "GET", url);
    if (!page.ok) return page; // never count a partial read
    if (!Array.isArray(page.data.items)) {
      return { ok: false, status: 0, error: "Spotify returned a tracklist we couldn't read" };
    }
    copies += page.data.items.filter((e) => entryTrack(e)?.uri === uri).length;
    url = page.data.next;
  }
  return { ok: true, copies };
}

/**
 * Count copies in ONE version of the playlist.
 *
 * The items endpoint doesn't say which version it read, and a long playlist
 * takes several requests during which someone may edit it (a track could slip
 * between pages uncounted). So we note the version before and after; if they
 * match, the count and the snapshot_id belong together.
 */
async function countCopies(
  token: string,
  playlistId: string,
  uri: string
): Promise<{ ok: true; copies: number; snapshotId: string } | SpotifyFailure> {
  const version = () =>
    spotifyRequest<{ snapshot_id: string }>(
      token,
      "GET",
      `/playlists/${playlistId}?fields=snapshot_id`
    );

  let before = await version();
  if (!before.ok) return before;
  for (let attempt = 0; attempt < 3; attempt++) {
    const counted = await countPages(token, playlistId, uri);
    if (!counted.ok) return counted;
    const after = await version();
    if (!after.ok) return after;
    if (after.data.snapshot_id === before.data.snapshot_id) {
      return { ok: true, copies: counted.copies, snapshotId: after.data.snapshot_id };
    }
    before = after;
  }
  return { ok: false, status: 0, error: "The playlist kept changing while we read it" };
}

export async function safeRemove(
  token: string,
  playlistId: string,
  trackId: string
): Promise<RemovalOutcome> {
  const uri = `spotify:track:${trackId}`;

  /** Turn a failed Spotify call into "try again" or "blocked". */
  const spotifyError = (r: SpotifyFailure): RemovalOutcome => ({
    status: classifyRemovalError(r.status) === "blocked" ? "removal_blocked" : "retry",
    error: r.error,
    deleteAccepted: false,
  });

  // 1. Look.
  const found = await countCopies(token, playlistId, uri);
  if (!found.ok) return spotifyError(found);

  // 2. Decide.
  const decision = decideRemoval(found.copies);
  if (decision === "not_found") {
    return {
      status: "not_found",
      error: "The track was no longer in the playlist. Nothing was changed.",
      deleteAccepted: false,
    };
  }
  if (decision === "duplicate_found") {
    return {
      status: "duplicate_found",
      error: `Found ${found.copies} copies of this track. Nothing was changed.`,
      deleteAccepted: false,
    };
  }

  // 3. Remove. The snapshot_id says "I mean the version I just read". Spotify
  //    does not refuse the request if the playlist has changed since: it applies
  //    the delete to THAT version and merges the result into the latest one.
  const deleted = await spotifyRequest<{ snapshot_id?: string }>(
    token,
    "DELETE",
    `/playlists/${playlistId}/items`,
    { items: [{ uri }], snapshot_id: found.snapshotId }
  );
  if (!deleted.ok) return spotifyError(deleted);

  // 4. Look again, because "200 OK" is Spotify's claim and the playlist is the
  //    truth. One short second chance covers a read that lags behind the write.
  let after = await countCopies(token, playlistId, uri);
  if (!after.ok || after.copies > 0) {
    await sleep(1500);
    after = await countCopies(token, playlistId, uri);
  }
  if (!after.ok) {
    return {
      status: "retry",
      error: `Spotify accepted the removal but the check afterwards failed: ${after.error}`,
      deleteAccepted: true,
    };
  }
  if (after.copies > 0) {
    return {
      status: "failed",
      error: `The track is still in the playlist after removal. Spotify answered ${deleted.status}: ${deleted.text}`,
      deleteAccepted: true,
    };
  }
  return { status: "removed", error: null, deleteAccepted: true };
}
