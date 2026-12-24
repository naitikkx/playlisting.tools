/**
 * JobRow — one scheduled job: what it is, where it stands, and one action.
 *
 * Reading order is the order of the questions a curator has: which track, which
 * playlist, what is its status and when does something happen. At most one button
 * is offered inline; anything less common lives in the "more" menu.
 */

import {
  Ban,
  CalendarClock,
  CheckCircle2,
  Clock,
  Copy,
  EllipsisVertical,
  ListMinus,
  ListPlus,
  Loader2,
  ListX,
  type LucideIcon,
  Music2,
  SearchX,
  ShieldAlert,
  XCircle,
} from "lucide-react";
import { Artwork } from "@/components/RemovalTimeDialog";
import Menu, { type MenuItem } from "@/components/ui/Menu";
import StatusBadge, { type StatusTone } from "@/components/ui/StatusBadge";
import {
  describePosition,
  describeTimes,
  errorDetail,
  explainAttention,
  statusLabel,
} from "@/utils/jobDisplay";
import {
  ATTENTION_STATUSES,
  cancelMode,
  canChangeRemoveAt,
  canMarkRemoved,
  canUndo,
  FINISHED_STATUSES,
  type JobStatus,
  type PlacementJob,
} from "@/utils/placements";

export type JobAction =
  | "undo"
  | "cancel"
  | "remove_now"
  | "mark_removed"
  | "dismiss";

/** The single inline action a job offers right now, or null. */
function inlineAction(job: PlacementJob): JobAction | null {
  if (canUndo(job)) return "undo";
  const cancel = cancelMode(job);
  if (cancel) return cancel;
  if (canMarkRemoved(job)) return "mark_removed";
  // Nothing went wrong that the user could fix, so reading it is all there is to
  // do. Every other finished job has Dismiss in its menu instead.
  return job.status === "not_found" ? "dismiss" : null;
}

const ACTION_LABELS: Record<JobAction, string> = {
  undo: "Undo",
  cancel: "Cancel",
  remove_now: "Remove now",
  mark_removed: "Mark removed",
  dismiss: "Dismiss",
};

// Every status has its own icon as well as its word. Colors stay calm: only the
// states that need the user are amber or red.
const BADGES: Record<JobStatus, { tone: StatusTone; icon: LucideIcon }> = {
  scheduled: { tone: "info", icon: Clock },
  adding: { tone: "info", icon: ListPlus },
  in_playlist: { tone: "success", icon: Music2 },
  removing: { tone: "info", icon: ListMinus },
  removed: { tone: "neutral", icon: CheckCircle2 },
  cancelled: { tone: "neutral", icon: Ban },
  failed: { tone: "danger", icon: XCircle },
  not_found: { tone: "warning", icon: SearchX },
  removal_blocked: { tone: "danger", icon: ShieldAlert },
  duplicate_found: { tone: "warning", icon: Copy },
};

interface Props {
  job: PlacementJob;
  /** The moment the data was loaded, for "in 3 days". */
  now: number;
  showPlaylist: boolean;
  busy: boolean;
  onAction: (job: PlacementJob, action: JobAction) => void;
  onChangeTime: (job: PlacementJob) => void;
}

export default function JobRow({
  job,
  now,
  showPlaylist,
  busy,
  onAction,
  onChangeTime,
}: Props) {
  const badge = BADGES[job.status];
  const times = describeTimes(job, now);
  const action = inlineAction(job);
  const menuItems: MenuItem[] = [];
  if (canChangeRemoveAt(job)) {
    menuItems.push({
      id: "change-time",
      label: "Change removal time",
      icon: CalendarClock,
      disabled: busy,
      onSelect: () => onChangeTime(job),
    });
  }
  if (FINISHED_STATUSES.includes(job.status) && action !== "dismiss") {
    menuItems.push({
      id: "dismiss",
      label: "Dismiss",
      icon: ListX,
      disabled: busy,
      onSelect: () => onAction(job, "dismiss"),
    });
  }
  const explanation = explainAttention(job);
  const error = errorDetail(job);
  const context = [
    job.track.artist_name,
    showPlaylist ? job.playlist.name : null,
    describePosition(job.position),
  ]
    .filter(Boolean)
    .join(" · ");

  return (
    <li className="flex items-start gap-3 px-3 py-3" aria-busy={busy}>
      <Artwork url={job.track.album_art_url} />

      {/* Wraps by itself: when the pane is narrow the action moves below the text. */}
      <div className="flex min-w-0 flex-1 flex-wrap items-start gap-x-4 gap-y-2">
        <div className="min-w-0 flex-1 basis-60">
          <p className="truncate text-sm font-medium" title={job.track.title}>
            {job.track.title}
          </p>
          {/* Wraps instead of truncating: the playlist and position are at the
              end, and in a narrow pane they would be the first to be cut off. */}
          <p className="text-xs text-muted [overflow-wrap:anywhere]">{context}</p>

          <div className="mt-1.5 flex flex-wrap items-center gap-x-2 gap-y-1 text-xs">
            <StatusBadge
              label={statusLabel(job)}
              tone={
                job.kind === "removal" && job.status === "in_playlist"
                  ? "info"
                  : badge.tone
              }
              icon={
                job.kind === "removal" && job.status === "in_playlist"
                  ? CalendarClock
                  : badge.icon
              }
            />
            <span>
              {times.primary}
              {times.hint && <span className="text-muted"> ({times.hint})</span>}
            </span>
            {times.secondary && (
              <span className="text-muted">{times.secondary}</span>
            )}
          </div>

          {explanation && <p className="mt-2 text-xs">{explanation}</p>}
          {error && (
            <p className="mt-1 text-xs text-muted [overflow-wrap:anywhere]">
              {ATTENTION_STATUSES.includes(job.status) ? `Details: ${error}` : error}
            </p>
          )}
        </div>

        {(action || menuItems.length > 0) && (
          <div className="flex flex-shrink-0 items-center gap-1">
            {action && (
              <button
                type="button"
                onClick={() => !busy && onAction(job, action)}
                // aria-disabled, not disabled: a disabled button drops focus.
                aria-disabled={busy}
                aria-label={`${ACTION_LABELS[action]}: ${job.track.title}`}
                className="flex items-center gap-1.5 whitespace-nowrap rounded-lg bg-raised px-2.5 py-1.5 text-xs font-medium text-foreground transition-colors hover:bg-raised-hover cursor-pointer aria-disabled:cursor-default aria-disabled:opacity-60"
              >
                {busy && <Loader2 className="w-3.5 h-3.5 animate-spin" aria-hidden />}
                {ACTION_LABELS[action]}
              </button>
            )}
            {menuItems.length > 0 && (
              <Menu
                label={`More actions for ${job.track.title}`}
                trigger={<EllipsisVertical className="w-4 h-4" aria-hidden />}
                items={menuItems}
              />
            )}
          </div>
        )}
      </div>
    </li>
  );
}
