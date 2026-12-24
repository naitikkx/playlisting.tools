/**
 * How a scheduled job is put into words: its badge, its group, its times and,
 * when something went wrong, what happened and what to do about it.
 *
 * Pure functions only (no React, no network), so the wording for all ten
 * statuses sits in one place and can be unit-tested. The rules for which button
 * is available live next door in utils/placements.ts.
 */

import {
  ATTENTION_STATUSES,
  cancelMode,
  FINISHED_STATUSES,
  type JobStatus,
  type PlacementJob,
} from "@/utils/placements";

// ────────────────────────────────────────────────────────────
// Status words
// ────────────────────────────────────────────────────────────

export const STATUS_LABELS: Record<JobStatus, string> = {
  scheduled: "Scheduled",
  adding: "Adding",
  in_playlist: "In playlist",
  removing: "Removing",
  removed: "Removed",
  cancelled: "Cancelled",
  failed: "Failed",
  not_found: "Not found",
  removal_blocked: "Removal blocked",
  duplicate_found: "Duplicate found",
};

/**
 * A removal-only job is "in playlist" from the start, which would tell the user
 * nothing new. What they set up is a removal, so the badge says that.
 */
export function statusLabel(job: Pick<PlacementJob, "kind" | "status">): string {
  if (job.kind === "removal" && job.status === "in_playlist") {
    return "Removal scheduled";
  }
  return STATUS_LABELS[job.status];
}

// ────────────────────────────────────────────────────────────
// Groups
// ────────────────────────────────────────────────────────────

export interface JobGroups {
  attention: PlacementJob[];
  active: PlacementJob[];
  finished: PlacementJob[];
}

/** When the worker will next touch an active job. */
function nextEventAt(job: PlacementJob): number {
  if (job.status === "scheduled") return new Date(job.add_at).getTime();
  if (job.status === "in_playlist" && job.remove_at) {
    return new Date(job.remove_at).getTime();
  }
  return 0; // adding / removing: happening right now, so first
}

/** Split jobs by what the user has to do: act on it, wait for it, or nothing. */
export function groupJobs(jobs: PlacementJob[]): JobGroups {
  const groups: JobGroups = { attention: [], active: [], finished: [] };
  for (const job of jobs) {
    if (ATTENTION_STATUSES.includes(job.status)) groups.attention.push(job);
    else if (FINISHED_STATUSES.includes(job.status)) groups.finished.push(job);
    else groups.active.push(job);
  }
  // Active reads as a timeline (what happens next is on top); the other two
  // read as a log (what happened last is on top).
  const latestFirst = (a: PlacementJob, b: PlacementJob) =>
    new Date(b.updated_at).getTime() - new Date(a.updated_at).getTime();
  groups.active.sort((a, b) => nextEventAt(a) - nextEventAt(b));
  groups.attention.sort(latestFirst);
  groups.finished.sort(latestFirst);
  return groups;
}

// ────────────────────────────────────────────────────────────
// Dates
// ────────────────────────────────────────────────────────────

/** "Dec 28, 2:00 PM" in local time; the year appears only when it differs. */
export function formatDateTime(iso: string, now = Date.now()): string {
  const date = new Date(iso);
  const sameYear = date.getFullYear() === new Date(now).getFullYear();
  return date.toLocaleString(undefined, {
    month: "short",
    day: "numeric",
    ...(sameYear ? {} : { year: "numeric" }),
    hour: "numeric",
    minute: "2-digit",
  });
}

/** "in 3 days", "in 2 hours", or "due now" once the time has passed. */
export function timeUntil(iso: string, now = Date.now()): string {
  if (isPast(iso, now)) return "due now";
  const minutes = Math.round((new Date(iso).getTime() - now) / 60_000);
  if (minutes < 1) return "in less than a minute";
  const say = (n: number, unit: string) => `in ${n} ${unit}${n === 1 ? "" : "s"}`;
  if (minutes < 60) return say(minutes, "minute");
  if (minutes < 24 * 60) return say(Math.round(minutes / 60), "hour");
  return say(Math.round(minutes / (24 * 60)), "day");
}

export function isPast(iso: string, now = Date.now()): boolean {
  return new Date(iso).getTime() <= now;
}

/** Date → the value a datetime-local input expects (local time, no zone). */
export function toLocalInput(date: Date): string {
  const shifted = new Date(date.getTime() - date.getTimezoneOffset() * 60_000);
  return shifted.toISOString().slice(0, 16);
}

/**
 * A datetime-local value → ISO with the user's UTC offset, for example
 * "2026-12-28T14:00:00+05:30". The input itself carries no time zone, so without
 * the offset the server could not know which 2 PM was meant. null = not a date.
 */
export function localInputToIso(value: string): string | null {
  const date = new Date(value);
  if (!value || Number.isNaN(date.getTime())) return null;
  const offset = -date.getTimezoneOffset();
  const pad = (n: number) => String(n).padStart(2, "0");
  const size = Math.abs(offset);
  const zone = `${offset < 0 ? "-" : "+"}${pad(Math.floor(size / 60))}:${pad(size % 60)}`;
  return `${toLocalInput(date)}:00${zone}`;
}

// ────────────────────────────────────────────────────────────
// The two lines of times on a row
// ────────────────────────────────────────────────────────────

export interface JobTimes {
  /** What matters now: the next event, or how it ended. */
  primary: string;
  /** Relative hint for `primary`, for events still to come. */
  hint?: string;
  /** The other end of the job, for context. */
  secondary?: string;
}

export function describeTimes(job: PlacementJob, now = Date.now()): JobTimes {
  const at = (iso: string) => formatDateTime(iso, now);
  const removes = job.remove_at ? `Removes ${at(job.remove_at)}` : undefined;
  const removalDue = job.remove_at
    ? `Removal was due ${at(job.remove_at)}`
    : undefined;
  // A removal-only job never added anything; its add_at is just when it was made.
  const added =
    job.kind === "placement" && job.added_at
      ? `Added ${at(job.added_at)}`
      : undefined;

  switch (job.status) {
    case "scheduled":
      return {
        primary: `Adds ${at(job.add_at)}`,
        hint: timeUntil(job.add_at, now),
        secondary: removes,
      };
    case "adding":
      return { primary: "Being added now", secondary: removes };
    case "in_playlist":
      return {
        primary: removes ?? "No removal time",
        hint: job.remove_at ? timeUntil(job.remove_at, now) : undefined,
        secondary: added,
      };
    case "removing":
      return { primary: "Being removed now", secondary: added };
    case "removed":
      return {
        primary: job.removed_at ? `Removed ${at(job.removed_at)}` : "Removed",
        secondary: added,
      };
    case "cancelled":
      // Only a scheduled add or a removal-only job can end up here, so the time
      // that was called off is always the first one of its kind.
      return {
        primary:
          job.kind === "placement"
            ? `Was going to be added ${at(job.add_at)}`
            : job.remove_at
              ? `Was going to be removed ${at(job.remove_at)}`
              : "Called off",
      };
    default:
      // Needs attention. Not added yet = the add is what went wrong.
      if (job.kind === "placement" && !job.added_at) {
        return { primary: `Was due to be added ${at(job.add_at)}` };
      }
      return { primary: removalDue ?? "Removal was due", secondary: added };
  }
}

/** "Top", "Position 5", or null for removal-only jobs, which have none. */
export function describePosition(position: number | null): string | null {
  if (position === null) return null;
  return position === 0 ? "Top" : `Position ${position + 1}`;
}

// ────────────────────────────────────────────────────────────
// Needs attention: what happened, and what to do
// ────────────────────────────────────────────────────────────

/**
 * One plain sentence or two for a job that needs the user, null for the rest.
 * The advice names the button the row really shows: for a removal-only job
 * Cancel drops the job instead of trying again, so there the way to retry is to
 * schedule the removal once more.
 */
export function explainAttention(job: PlacementJob): string | null {
  const retry =
    cancelMode(job) === "remove_now"
      ? "press Remove now to try again"
      : "schedule the removal again from the Tracks tab";

  switch (job.status) {
    case "duplicate_found":
      return `More than one copy is in the playlist, so nothing was removed. Remove the extra copy in Spotify, then ${retry}.`;
    case "not_found":
      return "The track was no longer in the playlist when its time was up. Nothing was changed.";
    case "removal_blocked":
      return `Spotify refused the removal, often because of a lost permission. Sign out and in again, then ${retry}.`;
    case "failed":
      if (job.kind === "placement" && !job.added_at) {
        // After a dropped connection the server can't tell whether the add went
        // through, and says so in the error. Don't claim more than it knows.
        return /may have been added/i.test(job.error ?? "")
          ? "Adding did not finish and will not be retried."
          : "The track was not added, and it will not be retried.";
      }
      return "The removal did not work. Check the playlist in Spotify, remove the track there if needed, then press Mark removed.";
    default:
      return null;
  }
}

/** The stored error, unless it only repeats the explanation above it. */
export function errorDetail(job: PlacementJob): string | null {
  return job.status === "not_found" ? null : job.error;
}
