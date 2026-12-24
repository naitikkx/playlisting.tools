/**
 * SchedulesPanel — Middle Pane "Schedules" Tab
 *
 * Every scheduled job in one calm column, grouped by what it asks of the user:
 * Needs attention (act), Active (wait), Finished (nothing, so collapsed).
 *
 * The parts: useJobs loads and refreshes, JobRow draws one job, and this file
 * owns the header, the groups, and what happens when an action is pressed.
 */

"use client";

import { useEffect, useId, useRef, useState } from "react";
import {
  AlertCircle,
  AlertTriangle,
  CalendarClock,
  CalendarPlus,
  ChevronDown,
  Loader2,
  RotateCw,
} from "lucide-react";
import RemovalTimeDialog from "@/components/RemovalTimeDialog";
import ClearFinishedDialog from "@/components/schedules/ClearFinishedDialog";
import JobRow, { type JobAction } from "@/components/schedules/JobRow";
import { useJobs } from "@/components/schedules/useJobs";
import Dialog from "@/components/ui/Dialog";
import SegmentedControl from "@/components/ui/SegmentedControl";
import { type ToastOptions, useToast } from "@/components/ui/Toast";
import { useUIStore } from "@/stores/uiStore";
import { formatDateTime, groupJobs } from "@/utils/jobDisplay";
import {
  cancelJob,
  clearFinishedJobs,
  dismissJob,
  FINISHED_STATUSES,
  JOB_LIST_LIMIT,
  type JobStatus,
  markJobRemoved,
  PlacementError,
  type PlacementJob,
  setJobRemoveAt,
  undoJob,
} from "@/utils/placements";

type Scope = "all" | "playlist";

const messageOf = (err: unknown) =>
  err instanceof Error ? err.message : "Something went wrong. Try again.";

export default function SchedulesPanel() {
  const activePlaylistId = useUIStore((s) => s.activePlaylistId);
  const bumpDataVersion = useUIStore((s) => s.bumpDataVersion);
  const openScheduleDialog = useUIStore((s) => s.openScheduleDialog);
  const { toast } = useToast();

  const [chosenScope, setChosenScope] = useState<Scope>("all");
  // Without a selected playlist only "all" makes sense, whatever was chosen.
  const scope: Scope = activePlaylistId ? chosenScope : "all";
  const playlistId =
    scope === "playlist" ? (activePlaylistId ?? undefined) : undefined;

  const { jobs, loadedAt, error, refreshing, announcement, load, refresh } =
    useJobs(playlistId);

  const [busyIds, setBusyIds] = useState<ReadonlySet<string>>(new Set());
  const [confirm, setConfirm] = useState<{
    job: PlacementJob;
    action: "remove_now" | "mark_removed";
  } | null>(null);
  const [changing, setChanging] = useState<PlacementJob | null>(null);
  const [changeError, setChangeError] = useState<string | null>(null);
  const [clearOpen, setClearOpen] = useState(false);
  const headingRef = useRef<HTMLHeadingElement>(null);

  /**
   * When a job changes group, the button that had focus is gone and the browser
   * drops focus to <body>. Put it at the top of this panel instead, so a keyboard
   * user is not sent back to the start of the page.
   */
  function rescueFocus() {
    requestAnimationFrame(() => {
      if (document.activeElement === document.body) {
        headingRef.current?.focus({ preventScroll: true });
      }
    });
  }

  async function run(job: PlacementJob, action: JobAction) {
    setBusyIds((ids) => new Set(ids).add(job.id));
    try {
      const status = await send(job, action);
      toast(resultOf(job, action, status));
      await load({ silent: true });
      // The only action that touches a playlist, so the only one that makes the
      // other panels (track counts, history) out of date.
      if (action === "remove_now") bumpDataVersion();
    } catch (err) {
      toast({ title: "That did not work", description: messageOf(err), tone: "danger" });
      // Most likely a 409: the worker got there first. Show where the job is now.
      await load({ silent: true });
    } finally {
      setBusyIds((ids) => {
        const next = new Set(ids);
        next.delete(job.id);
        return next;
      });
      rescueFocus();
    }
  }

  function handleAction(job: PlacementJob, action: JobAction) {
    // Undo and Cancel only drop a plan, and Dismiss only tidies the list. The
    // other two are harder to take back.
    if (action === "remove_now" || action === "mark_removed") {
      setConfirm({ job, action });
    } else {
      void run(job, action);
    }
  }

  async function changeTime(removeAt: string) {
    if (!changing) return;
    setChangeError(null);
    try {
      await setJobRemoveAt(changing.id, removeAt);
    } catch (err) {
      if (err instanceof PlacementError && err.status === 409) {
        // The job has moved on, so this dialog has nothing left to change.
        setChanging(null);
        toast({ title: "Time not changed", description: err.message, tone: "danger" });
        await load({ silent: true });
      } else {
        setChangeError(messageOf(err));
      }
      return;
    }
    setChanging(null);
    toast({
      title: "Removal time changed",
      description: `${changing.track.title} leaves ${formatDateTime(removeAt)}`,
      tone: "success",
    });
    await load({ silent: true });
  }

  async function clear(statuses: JobStatus[]) {
    try {
      const cleared = await clearFinishedJobs({ playlistId, statuses });
      toast({
        title: `Cleared ${cleared} ${cleared === 1 ? "job" : "jobs"}`,
        tone: "success",
      });
    } catch (err) {
      toast({ title: "Could not clear", description: messageOf(err), tone: "danger" });
    }
    setClearOpen(false);
    await load({ silent: true });
    rescueFocus();
  }

  const groups = jobs ? groupJobs(jobs) : null;
  const canClear = jobs?.some((job) => FINISHED_STATUSES.includes(job.status));
  const rowProps = {
    now: loadedAt ?? 0,
    showPlaylist: scope === "all",
    busyIds,
    onAction: handleAction,
    onChangeTime: (job: PlacementJob) => {
      setChangeError(null);
      setChanging(job);
    },
  };

  return (
    <div className="flex h-full flex-col">
      <header className="flex-shrink-0 space-y-3 border-b border-border px-5 py-4">
        <div className="flex flex-wrap items-center justify-between gap-x-4 gap-y-2">
          <h2 ref={headingRef} tabIndex={-1} className="text-lg font-bold">
            Schedules
          </h2>
          <div className="flex items-center gap-2">
            {loadedAt !== null && (
              <UpdatedNote loadedAt={loadedAt} failed={error !== null} />
            )}
            <button
              type="button"
              onClick={() => !refreshing && void refresh()}
              aria-label="Refresh schedules"
              title="Refresh"
              aria-disabled={refreshing}
              className="rounded-md p-1.5 text-muted transition-colors hover:bg-raised hover:text-foreground cursor-pointer"
            >
              <RotateCw
                className={`w-3.5 h-3.5 ${refreshing ? "animate-spin" : ""}`}
                aria-hidden
              />
            </button>
          </div>
        </div>
        <div className="flex min-h-7 flex-wrap items-center justify-between gap-x-4 gap-y-2">
          <div className="flex flex-wrap items-center gap-x-3 gap-y-1">
            <SegmentedControl<Scope>
              label="Show schedules for"
              options={[
                { value: "all", label: "All playlists" },
                { value: "playlist", label: "This playlist" },
              ]}
              value={scope}
              onChange={setChosenScope}
              disabled={!activePlaylistId}
            />
            {!activePlaylistId && (
              <p className="text-xs text-muted">
                Select a playlist on the left to see only its jobs.
              </p>
            )}
          </div>
          {canClear && (
            <button
              type="button"
              onClick={() => setClearOpen(true)}
              className="ml-auto rounded-lg px-2.5 py-1.5 text-xs font-medium text-muted transition-colors hover:bg-raised hover:text-foreground cursor-pointer"
            >
              Clear finished
            </button>
          )}
        </div>
      </header>

      {/* Mounted from the start, so a refresh that changes a status is read out
          without moving focus. */}
      <p role="status" className="sr-only">
        {announcement}
      </p>

      <div className="min-h-0 flex-1 overflow-y-auto px-5 py-4">
        {groups === null || jobs === null ? (
          error ? (
            <div
              role="alert"
              className="flex flex-col items-center gap-3 py-16 text-center"
            >
              <AlertCircle className="w-8 h-8 text-danger" aria-hidden />
              <div>
                <p className="text-sm font-medium">Could not load schedules</p>
                <p className="mt-1 text-xs text-muted">{error}</p>
              </div>
              <button
                type="button"
                onClick={() => !refreshing && void refresh()}
                aria-disabled={refreshing}
                className="flex items-center gap-1.5 rounded-lg bg-raised px-3 py-2 text-sm font-medium transition-colors hover:bg-raised-hover cursor-pointer aria-disabled:opacity-60"
              >
                {refreshing && <Loader2 className="w-4 h-4 animate-spin" aria-hidden />}
                Try again
              </button>
            </div>
          ) : (
            <Skeleton />
          )
        ) : jobs.length === 0 ? (
          <div className="flex flex-col items-center gap-3 py-16 text-center">
            <CalendarClock className="w-8 h-8 text-muted" aria-hidden />
            <div>
              <p className="text-sm font-medium">
                {scope === "all"
                  ? "Nothing scheduled yet"
                  : "Nothing scheduled for this playlist"}
              </p>
              <p className="mt-1 max-w-xs text-xs text-muted">
                Pick a track, where it goes and how long it stays. It is added and
                removed for you.
              </p>
            </div>
            <button
              type="button"
              onClick={openScheduleDialog}
              className="flex items-center gap-1.5 rounded-lg bg-accent px-3.5 py-2 text-sm font-medium text-on-solid transition-colors hover:bg-accent-hover cursor-pointer"
            >
              <CalendarPlus className="w-4 h-4" aria-hidden />
              Schedule a track
            </button>
          </div>
        ) : (
          <div className="space-y-6">
            <JobGroup
              title="Needs attention"
              icon={<AlertTriangle className="w-4 h-4 text-warning" aria-hidden />}
              jobs={groups.attention}
              {...rowProps}
            />
            <JobGroup title="Active" jobs={groups.active} {...rowProps} />
            <JobGroup
              title="Finished"
              jobs={groups.finished}
              startCollapsed
              {...rowProps}
            />
            {jobs.length >= JOB_LIST_LIMIT && (
              <p className="text-center text-xs text-muted">
                All active jobs are shown. Finished ones older than the latest{" "}
                {JOB_LIST_LIMIT} jobs are not.
              </p>
            )}
          </div>
        )}
      </div>

      {confirm && (
        <ConfirmDialog
          {...confirm}
          onClose={() => setConfirm(null)}
          onConfirm={() => {
            setConfirm(null);
            void run(confirm.job, confirm.action);
          }}
        />
      )}
      {changing && (
        <RemovalTimeDialog
          title="Change removal time"
          track={changing.track}
          context={changing.playlist.name}
          currentRemoveAt={changing.remove_at}
          addAt={changing.status === "scheduled" ? changing.add_at : undefined}
          error={changeError}
          submitLabel="Change time"
          onClose={() => setChanging(null)}
          onSubmit={changeTime}
        />
      )}
      {clearOpen && jobs && (
        <ClearFinishedDialog
          jobs={jobs}
          scopeLabel={scope === "all" ? "all playlists" : "this playlist"}
          onClose={() => setClearOpen(false)}
          onClear={clear}
        />
      )}
    </div>
  );
}

/** Returns the status the job ended in; null when it is off the list. */
async function send(job: PlacementJob, action: JobAction): Promise<JobStatus | null> {
  switch (action) {
    case "undo":
      return undoJob(job.id);
    case "mark_removed":
      return markJobRemoved(job.id);
    case "dismiss":
      await dismissJob(job.id);
      return null;
    case "cancel":
    case "remove_now":
      return cancelJob(job.id);
  }
}

/**
 * The toast after an action the server accepted. `status` is where the job ended
 * up according to the server.
 */
function resultOf(
  job: PlacementJob,
  action: JobAction,
  status: JobStatus | null
): ToastOptions {
  const { title } = job.track;
  switch (action) {
    case "undo":
      return {
        title: "Undone. The track will not be added.",
        description: title,
        tone: "success",
      };
    case "cancel":
      return {
        title:
          job.kind === "removal"
            ? "Removal cancelled. The track stays in the playlist."
            : "Cancelled. The track will not be added.",
        description: title,
        tone: "success",
      };
    case "mark_removed":
      return { title: "Marked as removed", description: title, tone: "success" };
    case "dismiss":
      return {
        title: "Removed from the list. The playlist wasn't changed.",
        description: title,
        tone: "success",
      };
    case "remove_now":
      return removeNowResult(title, status);
  }
}

/**
 * "Remove now" can end in several ways, because the server checks the playlist
 * first. Say what really happened instead of assuming the track is gone.
 */
function removeNowResult(track: string, status: JobStatus | null): ToastOptions {
  switch (status) {
    case "removed":
      return {
        title: "Removed from the playlist",
        description: track,
        tone: "success",
      };
    case "not_found":
      return {
        title: "Already gone from the playlist",
        description: `${track} was not there any more, so nothing was changed.`,
        tone: "info",
      };
    case "duplicate_found":
      return {
        title: "Not removed: more than one copy",
        description: `Remove the extra copy of ${track} in Spotify, then try again.`,
        tone: "warning",
      };
    case "removal_blocked":
      return {
        title: "Not removed: Spotify refused",
        description: `Sign out and in again, then try ${track} again.`,
        tone: "danger",
      };
    case "in_playlist":
      return {
        title: "Not removed yet",
        description: `Spotify could not be reached. We will try ${track} again shortly.`,
        tone: "warning",
      };
    case "failed":
      return {
        title: "Not removed",
        description: `${track} is still in the playlist. See Needs attention.`,
        tone: "danger",
      };
    default:
      return { title: "Removal requested", description: track, tone: "info" };
  }
}

// ────────────────────────────────────────────────────────────
// Pieces used only here
// ────────────────────────────────────────────────────────────

function JobGroup({
  title,
  icon,
  jobs,
  startCollapsed = false,
  busyIds,
  ...rowProps
}: {
  title: string;
  icon?: React.ReactNode;
  jobs: PlacementJob[];
  startCollapsed?: boolean;
  busyIds: ReadonlySet<string>;
} & Omit<React.ComponentProps<typeof JobRow>, "job" | "busy">) {
  const id = useId();
  const [open, setOpen] = useState(!startCollapsed);
  if (jobs.length === 0) return null;

  return (
    <section>
      <h3>
        <button
          type="button"
          onClick={() => setOpen((shown) => !shown)}
          aria-expanded={open}
          aria-controls={open ? id : undefined}
          className="-mx-1.5 flex items-center gap-2 rounded-md px-1.5 py-1 text-sm font-semibold cursor-pointer"
        >
          {icon}
          {title}
          <span className="text-xs font-medium tabular-nums text-muted">
            {jobs.length}
          </span>
          <ChevronDown
            className={`w-4 h-4 text-muted transition-transform duration-200 ${
              open ? "" : "-rotate-90"
            }`}
            aria-hidden
          />
        </button>
      </h3>
      {open && (
        <ul
          id={id}
          className="mt-2 divide-y divide-border rounded-xl border border-border bg-surface"
        >
          {jobs.map((job) => (
            <JobRow key={job.id} job={job} busy={busyIds.has(job.id)} {...rowProps} />
          ))}
        </ul>
      )}
    </section>
  );
}

/** "Updated 20s ago". Has its own clock, so only this text re-renders. */
function UpdatedNote({ loadedAt, failed }: { loadedAt: number; failed: boolean }) {
  const [now, setNow] = useState(loadedAt);
  useEffect(() => {
    const timer = setInterval(() => setNow(Date.now()), 5_000);
    return () => clearInterval(timer);
  }, []);

  const seconds = Math.max(0, Math.round((now - loadedAt) / 1000));
  const age =
    seconds < 10
      ? "just now"
      : seconds < 60
        ? `${seconds}s ago`
        : `${Math.floor(seconds / 60)}m ago`;
  return (
    <span className={`text-xs tabular-nums ${failed ? "text-warning" : "text-muted"}`}>
      {failed ? `Could not refresh, last updated ${age}` : `Updated ${age}`}
    </span>
  );
}

function ConfirmDialog({
  job,
  action,
  onClose,
  onConfirm,
}: {
  job: PlacementJob;
  action: "remove_now" | "mark_removed";
  onClose: () => void;
  onConfirm: () => void;
}) {
  const removing = action === "remove_now";
  return (
    <Dialog
      open
      onClose={onClose}
      title={removing ? "Remove this track now?" : "Mark as removed?"}
      footer={
        <div className="flex justify-end gap-2">
          <button
            type="button"
            onClick={onClose}
            className="rounded-lg bg-raised px-4 py-2 text-sm text-foreground transition-colors hover:bg-raised-hover cursor-pointer"
          >
            Keep
          </button>
          <button
            type="button"
            onClick={onConfirm}
            className={`rounded-lg px-4 py-2 text-sm font-medium text-on-solid transition-colors cursor-pointer ${
              removing
                ? "bg-danger hover:bg-danger/90"
                : "bg-accent hover:bg-accent-hover"
            }`}
          >
            {removing ? "Remove now" : "Mark removed"}
          </button>
        </div>
      }
    >
      <p className="text-sm">
        <span className="font-medium">{job.track.title}</span>
        <span className="text-muted"> in {job.playlist.name}</span>
      </p>
      <p className="mt-2 text-sm text-muted">
        {removing
          ? "It is taken out of the playlist in Spotify only if there is exactly one copy. Otherwise nothing changes."
          : `This only updates the job. Spotify is not changed, so check that the track is really gone.${
              job.status === "removing"
                ? " A removal already in progress may still finish."
                : ""
            }`}
      </p>
    </Dialog>
  );
}

function Skeleton() {
  return (
    <div
      aria-label="Loading schedules"
      role="status"
      className="divide-y divide-border rounded-xl border border-border bg-surface"
    >
      {Array.from({ length: 4 }).map((_, i) => (
        <div key={i} className="flex animate-pulse items-start gap-3 px-3 py-3">
          <div className="h-10 w-10 flex-shrink-0 rounded bg-raised" />
          <div className="flex-1 space-y-2 py-0.5">
            <div className="h-3.5 w-1/2 rounded bg-raised" />
            <div className="h-3 w-1/3 rounded bg-raised" />
            <div className="h-3 w-2/3 rounded bg-raised" />
          </div>
        </div>
      ))}
    </div>
  );
}
