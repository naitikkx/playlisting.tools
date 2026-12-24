/**
 * The rules of scheduling, with no I/O: no network, no database, no Deno.
 *
 * Everything here is a plain function of its inputs (the current time is passed
 * in rather than read), so the frontend's Vitest run can import this file and
 * test each rule directly. The edge functions do the talking to Spotify and
 * Postgres and ask this file what to do.
 *
 * Keep it free of imports; that is what lets both Deno and Vitest load it.
 */

// ────────────────────────────────────────────────────────────
// Limits
// ────────────────────────────────────────────────────────────

const MINUTE_MS = 60_000;

/** "Now" really means "in 30 seconds": that gap is the user's undo window. */
export const NOW_DELAY_MS = 30_000;
/** A job due within this long of being created counts as a "now" job (undoable). */
export const UNDO_WINDOW_MS = MINUTE_MS;
/** Longest stay: 3,650 days, in minutes. */
export const MAX_STAY_MINUTES = 3650 * 24 * 60;
/** Same ceiling on how far ahead a date may be, so absurd years are refused. */
export const MAX_AHEAD_MS = MAX_STAY_MINUTES * MINUTE_MS;

// ────────────────────────────────────────────────────────────
// Job model
// ────────────────────────────────────────────────────────────

export type JobKind = "placement" | "removal";

export type JobStatus =
  | "scheduled"
  | "adding"
  | "in_playlist"
  | "removing"
  | "removed"
  | "cancelled"
  | "failed"
  | "not_found"
  | "removal_blocked"
  | "duplicate_found";

/** Statuses the worker never touches again, so "Clear finished" may delete them. */
export const FINISHED_STATUSES: JobStatus[] = [
  "removed",
  "cancelled",
  "failed",
  "not_found",
  "removal_blocked",
  "duplicate_found",
];

/** The rest: the worker still has something to do for these jobs. */
export const ACTIVE_STATUSES: JobStatus[] = ["scheduled", "adding", "in_playlist", "removing"];

/** Result of checking user input: the clean value, or a message to show them. */
export type Checked<T> = { ok: true; value: T } | { ok: false; error: string };

const good = <T>(value: T): { ok: true; value: T } => ({ ok: true, value });
const bad = (error: string): { ok: false; error: string } => ({ ok: false, error });

// ────────────────────────────────────────────────────────────
// Track links
// ────────────────────────────────────────────────────────────

/** Spotify ids are always 22 letters and digits. */
const SPOTIFY_ID = /^[A-Za-z0-9]{22}$/;

export function isSpotifyId(value: unknown): value is string {
  return typeof value === "string" && SPOTIFY_ID.test(value);
}

/**
 * Pull the track id out of what the user pasted, or null if it is not a track.
 *
 * Accepts:
 *   spotify:track:ID
 *   https://open.spotify.com/track/ID?si=...        (share links carry a query)
 *   https://open.spotify.com/intl-de/track/ID       (localised links)
 *   open.spotify.com/track/ID                       (no https://)
 * Album, playlist and episode links return null: they have ids of the same
 * shape, so accepting "any id" would add the wrong thing or fail confusingly.
 */
export function parseTrackInput(input: unknown): string | null {
  if (typeof input !== "string") return null;
  const text = input.trim();

  const uri = text.match(/^spotify:track:([A-Za-z0-9]{22})$/);
  if (uri) return uri[1];

  let url: URL;
  try {
    url = new URL(/^https?:\/\//i.test(text) ? text : `https://${text}`);
  } catch {
    return null;
  }
  // Compare the parsed host. A substring check would accept
  // "https://evil.example/open.spotify.com/track/...".
  if (url.hostname !== "open.spotify.com") return null;

  const path = url.pathname.match(
    /^(?:\/intl-[A-Za-z]{2,3}(?:-[A-Za-z]{2})?)?\/track\/([A-Za-z0-9]{22})\/?$/
  );
  return path ? path[1] : null;
}

// ────────────────────────────────────────────────────────────
// Input validation
// ────────────────────────────────────────────────────────────

/**
 * People count from 1, Spotify counts from 0. The API of our function speaks
 * the human version ("top", or 1 and up); the database stores Spotify's.
 */
export function parsePosition(value: unknown): Checked<number> {
  if (value === "top") return good(0);
  if (typeof value !== "number" || !Number.isInteger(value) || value < 1) {
    return bad('Position must be "top" or a whole number from 1');
  }
  // Cap it so it fits a Postgres INTEGER; the real clamp happens at add time.
  return good(Math.min(value, 1_000_000) - 1);
}

export function parseStayMinutes(value: unknown): Checked<number> {
  if (typeof value !== "number" || !Number.isInteger(value) || value < 1) {
    return bad("Stay must be a whole number of minutes, at least 1");
  }
  if (value > MAX_STAY_MINUTES) return bad("Stay can be 3,650 days at most");
  return good(value);
}

/**
 * Parse a date that must lie in the future.
 *
 * The time zone (Z or +05:30) is mandatory. Without one, this server would read
 * "14:30" as UTC and the job would run hours away from what the user meant.
 */
export function parseFutureDate(value: unknown, now: Date, label: string): Checked<Date> {
  if (
    typeof value !== "string" ||
    !/^\d{4}-\d{2}-\d{2}T\d{2}:\d{2}(:\d{2}(\.\d+)?)?(Z|[+-]\d{2}:\d{2})$/.test(value)
  ) {
    return bad(`${label} must be a date and time with a time zone`);
  }
  const date = new Date(value);
  if (Number.isNaN(date.getTime())) return bad(`${label} is not a valid date`);
  if (date.getTime() <= now.getTime()) return bad(`${label} must be in the future`);
  if (date.getTime() - now.getTime() > MAX_AHEAD_MS) {
    return bad(`${label} can be 3,650 days ahead at most`);
  }
  return good(date);
}

/** "now" becomes 30 seconds from now; anything else must be a future date. */
export function parseAddAt(value: unknown, now: Date): Checked<Date> {
  if (value === "now") return good(new Date(now.getTime() + NOW_DELAY_MS));
  return parseFutureDate(value, now, "Add time");
}

export interface PlacementInput {
  position: number; // 0-based
  stay_minutes: number;
  add_at: Date;
  /** Expected removal time. Recalculated from the real add time once added. */
  remove_at: Date;
}

/** Validate one playlist's settings, reporting the first problem found. */
export function validatePlacement(
  raw: { position?: unknown; stay_minutes?: unknown; add_at?: unknown },
  now: Date
): Checked<PlacementInput> {
  const position = parsePosition(raw.position);
  if (!position.ok) return position;
  const stay = parseStayMinutes(raw.stay_minutes);
  if (!stay.ok) return stay;
  const addAt = parseAddAt(raw.add_at, now);
  if (!addAt.ok) return addAt;
  return good({
    position: position.value,
    stay_minutes: stay.value,
    add_at: addAt.value,
    remove_at: removalTime(addAt.value, stay.value),
  });
}

export function removalTime(addedAt: Date, stayMinutes: number): Date {
  return new Date(addedAt.getTime() + stayMinutes * MINUTE_MS);
}

// ────────────────────────────────────────────────────────────
// Decisions made while a job runs
// ────────────────────────────────────────────────────────────

/** A position past the end means "at the end". */
export function clampPosition(position: number, playlistLength: number): number {
  return Math.max(0, Math.min(position, playlistLength));
}

/**
 * The heart of safe removal. Spotify's delete takes EVERY copy of a track, so
 * it is only safe when there is exactly one: with two, one of them may be a copy
 * the user added on purpose.
 */
export function decideRemoval(copies: number): "not_found" | "remove" | "duplicate_found" {
  if (copies === 0) return "not_found";
  return copies === 1 ? "remove" : "duplicate_found";
}

/**
 * After a failed Spotify call during removal: is trying again worthwhile?
 *   401/403/404  no: permission is gone or the playlist is. Only the user can fix it.
 *   the rest     yes: rate limit, outage, dropped connection (status 0).
 */
export function classifyRemovalError(status: number): "blocked" | "retry" {
  return status === 401 || status === 403 || status === 404 ? "blocked" : "retry";
}

// ────────────────────────────────────────────────────────────
// Which button works when (spec section 7)
// ────────────────────────────────────────────────────────────

/** Undo: not started yet, and it was due within a minute of being created. */
export function canUndo(job: { status: JobStatus; add_at: string; created_at: string }): boolean {
  const delay = new Date(job.add_at).getTime() - new Date(job.created_at).getTime();
  return job.status === "scheduled" && delay >= 0 && delay <= UNDO_WINDOW_MS;
}

/**
 * What Cancel does:
 *   "cancel"      just drop the job, the playlist is not touched
 *   "remove_now"  run the safe removal check immediately
 *   null          not available
 *
 * A removal-only job is always just dropped. That track was in the playlist
 * before the job existed, so cancelling "remove this later" must not remove it.
 *
 * `removal_blocked` is included so the user can try again after fixing the cause
 * (for example, signing in again).
 */
export function cancelMode(job: {
  kind: JobKind;
  status: JobStatus;
}): "cancel" | "remove_now" | null {
  if (job.status === "scheduled") return "cancel";
  if (
    job.status === "in_playlist" ||
    job.status === "duplicate_found" ||
    job.status === "removal_blocked"
  ) {
    return job.kind === "removal" ? "cancel" : "remove_now";
  }
  return null;
}

/** Mark removed: for jobs that broke or hang. It only edits the job row. */
export function canMarkRemoved(status: JobStatus): boolean {
  return status === "failed" || status === "removing";
}
