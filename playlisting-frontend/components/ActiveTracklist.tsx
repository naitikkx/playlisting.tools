/**
 * ActiveTracklist — Middle Pane "Dashboard" Tab
 *
 * Displays the real tracklist of the currently selected playlist (from Supabase).
 * Re-fetches whenever the active playlist changes. Handles no-selection, loading,
 * error, and empty-playlist states.
 *
 * Note: we don't store track duration yet (the `tracks` table has no duration
 * column and the sync engine doesn't capture it), so there's no duration column.
 */

"use client";

import { useEffect, useState } from "react";
import {
  Music2,
  Trash2,
  Disc3,
  AlertCircle,
  Shuffle,
  Loader2,
  Clock,
  ClockCheck,
} from "lucide-react";
import { useUIStore } from "@/stores/uiStore";
import { fetchPlaylistDetail } from "@/utils/supabase/queries";
import { removeTrack, shufflePlaylist } from "@/utils/actions";
import { fetchJobs } from "@/utils/placements";
import { formatCount, relativeTime } from "@/utils/format";
import { formatDateTime } from "@/utils/jobDisplay";
import AddTrackSearch from "@/components/AddTrackSearch";
import ScheduleModal from "@/components/ScheduleModal";
import type { PlaylistDetail, Track } from "@/types/db";

export default function ActiveTracklist() {
  const activePlaylistId = useUIStore((s) => s.activePlaylistId);

  if (!activePlaylistId) {
    return (
      <div className="h-full flex flex-col items-center justify-center text-muted gap-3">
        <Disc3 className="w-12 h-12 text-muted" />
        <p className="text-sm font-medium">Select a playlist to view tracks</p>
        <p className="text-xs text-muted">Choose from the sidebar on the left</p>
      </div>
    );
  }

  // The key gives every playlist its own instance: switching starts clean (tracks,
  // open dialog, half-finished confirmation), while a refresh of the SAME playlist
  // only swaps the data and leaves whatever the user is doing alone.
  return <PlaylistTracks key={activePlaylistId} playlistId={activePlaylistId} />;
}

function PlaylistTracks({ playlistId }: { playlistId: string }) {
  const dataVersion = useUIStore((s) => s.dataVersion);
  const bumpDataVersion = useUIStore((s) => s.bumpDataVersion);

  /** null until the first load finishes. */
  const [detail, setDetail] = useState<PlaylistDetail | null>(null);
  const [loadError, setLoadError] = useState<string | null>(null);
  const [actionError, setActionError] = useState<string | null>(null);
  // Which track is showing its inline "Remove? / Cancel" confirmation.
  const [confirmingId, setConfirmingId] = useState<string | null>(null);
  const [shuffling, setShuffling] = useState(false);
  // The track whose "Remove later" dialog is open (null = closed).
  const [scheduleTrack, setScheduleTrack] = useState<Track | null>(null);
  // Track id → when it is due to leave this playlist.
  const [removals, setRemovals] = useState<Map<string, string>>(new Map());

  // Load on open, and again whenever data is invalidated.
  useEffect(() => {
    let cancelled = false;
    fetchPlaylistDetail(playlistId)
      .then((d) => {
        if (cancelled) return;
        setDetail(d);
        setLoadError(null);
      })
      .catch((err) => {
        if (!cancelled) setLoadError(err?.message ?? "Failed to load tracks");
      });
    // One request for the whole playlist, not one per row. If it fails the rows
    // just lack their clocks, which is no reason to hide the tracks.
    fetchJobs(playlistId)
      .then((jobs) => {
        if (cancelled) return;
        setRemovals(
          new Map(
            jobs.flatMap((job) =>
              job.status === "in_playlist" && job.remove_at
                ? [[job.track_id, job.remove_at] as const]
                : []
            )
          )
        );
      })
      .catch(() => {});
    return () => {
      cancelled = true;
    };
  }, [playlistId, dataVersion]);

  // Optimistically remove a track: update UI instantly, roll back on failure.
  async function handleRemove(trackId: string) {
    if (!detail) return;
    const prev = detail;
    setDetail({
      ...detail,
      tracks: detail.tracks.filter((r) => r.track.id !== trackId),
    });
    setActionError(null);
    try {
      await removeTrack(detail.id, trackId);
      bumpDataVersion(); // reconcile sidebar counts + history
    } catch (err) {
      setDetail(prev); // rollback — the removal didn't stick
      setActionError(err instanceof Error ? err.message : "Remove failed");
    }
  }

  // Shuffle the whole playlist; the tracklist re-fetches into the new order.
  async function handleShuffle() {
    if (!detail || shuffling) return;
    setShuffling(true);
    setActionError(null);
    try {
      await shufflePlaylist(detail.id);
      bumpDataVersion();
    } catch (err) {
      setActionError(err instanceof Error ? err.message : "Shuffle failed");
    } finally {
      setShuffling(false);
    }
  }

  // ── Error (only when there is nothing to show; see the bar below) ──
  if (loadError && !detail) {
    return (
      <div className="h-full flex flex-col items-center justify-center text-danger gap-3">
        <AlertCircle className="w-8 h-8" />
        <p className="text-sm">{loadError}</p>
      </div>
    );
  }

  const barMessage =
    actionError ??
    (loadError ? "Could not refresh. These tracks may be out of date." : null);

  return (
    <div className="h-full flex flex-col">
      {/* Playlist header */}
      <div className="px-5 py-4 border-b border-border flex items-start justify-between gap-4">
        {!detail ? (
          <div className="animate-pulse space-y-2">
            <div className="h-5 bg-raised rounded w-48" />
            <div className="h-3 bg-raised/60 rounded w-64" />
          </div>
        ) : (
          <>
            <div className="min-w-0">
              <h2 className="text-lg font-bold text-foreground truncate">
                {detail.name}
              </h2>
              <p className="text-xs text-muted mt-1">
                {detail.tracks.length} tracks ·{" "}
                {formatCount(detail.follower_count)} followers · Last synced{" "}
                {relativeTime(detail.last_synced_at)}
              </p>
            </div>
            <div className="flex items-center gap-2 flex-shrink-0">
              <button
                onClick={handleShuffle}
                disabled={shuffling || detail.tracks.length < 2}
                title="Shuffle playlist order"
                className="flex items-center gap-1.5 text-xs font-medium px-2.5 py-1.5 rounded-lg bg-raised text-foreground hover:bg-raised-hover disabled:opacity-50 disabled:cursor-default transition-colors cursor-pointer"
              >
                {shuffling ? (
                  <Loader2 className="w-3.5 h-3.5 animate-spin" />
                ) : (
                  <Shuffle className="w-3.5 h-3.5" />
                )}
                Shuffle
              </button>
              <AddTrackSearch playlistId={detail.id} />
            </div>
          </>
        )}
      </div>

      {/* A failed action (e.g. a remove that rolled back) or a failed refresh */}
      {barMessage && (
        <div role="alert" className="px-5 py-2 bg-danger/10 border-b border-danger/20 text-xs text-danger flex items-center gap-2">
          <AlertCircle className="w-3.5 h-3.5 flex-shrink-0" />
          {barMessage}
        </div>
      )}

      {/* Column headers */}
      <div className="grid grid-cols-[40px_1fr_1fr_150px] gap-3 px-5 py-2 border-b border-border text-[11px] font-medium text-muted uppercase tracking-wider">
        <span className="text-center">#</span>
        <span>Title</span>
        <span>Artist</span>
        <span>Added</span>
      </div>

      {/* Track list */}
      <div className="flex-1 overflow-y-auto">
        {!detail ? (
          // Loading skeletons
          Array.from({ length: 10 }).map((_, i) => (
            <div
              key={i}
              className="grid grid-cols-[40px_1fr_1fr_150px] gap-3 px-5 py-2 items-center animate-pulse"
            >
              <div className="h-3 w-3 bg-raised rounded mx-auto" />
              <div className="flex items-center gap-3">
                <div className="w-8 h-8 rounded bg-raised flex-shrink-0" />
                <div className="h-3 bg-raised rounded w-32" />
              </div>
              <div className="h-3 bg-raised/60 rounded w-24" />
              <div className="h-3 bg-raised/60 rounded w-16" />
            </div>
          ))
        ) : detail.tracks.length === 0 ? (
          <div className="h-full flex flex-col items-center justify-center text-muted gap-2 py-16">
            <Music2 className="w-8 h-8 text-muted" />
            <p className="text-sm">This playlist has no tracks.</p>
          </div>
        ) : (
          detail.tracks.map((row, i) => (
            <div
              key={row.track.id}
              className="group relative grid grid-cols-[40px_1fr_1fr_150px] gap-3 px-5 py-2 hover:bg-raised/40 transition-colors items-center"
            >
              {/* Position (the M2 write pass will add remove/reorder controls here) */}
              <span className="text-center text-xs text-muted">{i + 1}</span>

              {/* Title + album art */}
              <div className="flex items-center gap-3 min-w-0">
                {row.track.album_art_url ? (
                  // eslint-disable-next-line @next/next/no-img-element
                  <img
                    src={row.track.album_art_url}
                    alt=""
                    className="w-8 h-8 rounded object-cover flex-shrink-0"
                  />
                ) : (
                  <div className="w-8 h-8 rounded bg-raised flex-shrink-0 flex items-center justify-center">
                    <Music2 className="w-3 h-3 text-muted" />
                  </div>
                )}
                <span className="text-sm text-foreground truncate">
                  {row.track.title}
                </span>
              </div>

              {/* Artist */}
              <span className="text-sm text-muted truncate">
                {row.track.artist_name}
              </span>

              {/* Added date + actions. The actions keep their space while hidden, so
                  Tab can reach them and nothing shifts when they appear. */}
              <div className="flex items-center justify-between gap-2">
                {confirmingId === row.track.id ? (
                  <div className="flex items-center gap-2.5">
                    <button
                      onClick={() => {
                        handleRemove(row.track.id);
                        setConfirmingId(null);
                      }}
                      className="text-[11px] font-medium text-danger hover:underline cursor-pointer"
                    >
                      Remove
                    </button>
                    <button
                      onClick={() => setConfirmingId(null)}
                      className="text-[11px] text-muted hover:text-foreground cursor-pointer"
                    >
                      Cancel
                    </button>
                  </div>
                ) : (
                  <>
                    <span className="text-xs text-muted whitespace-nowrap">
                      {relativeTime(row.added_at)}
                    </span>
                    <div className="flex items-center">
                      <RemoveLaterButton
                        title={row.track.title}
                        removeAt={removals.get(row.track.id)}
                        onClick={() => setScheduleTrack(row.track)}
                      />
                      <button
                        onClick={() => setConfirmingId(row.track.id)}
                        title="Remove now"
                        aria-label={`Remove ${row.track.title} now`}
                        className={`rounded-md p-1.5 text-muted hover:text-danger cursor-pointer ${REVEAL}`}
                      >
                        <Trash2 className="w-4 h-4" />
                      </button>
                    </div>
                  </>
                )}
              </div>
            </div>
          ))
        )}
      </div>

      {scheduleTrack && detail && (
        <ScheduleModal
          playlistId={detail.id}
          track={scheduleTrack}
          onClose={() => setScheduleTrack(null)}
          onDone={() => bumpDataVersion()}
        />
      )}
    </div>
  );
}

// Row actions stay out of the way until the row is hovered or focused, and are
// always visible on touch screens, which have no hover.
const REVEAL =
  "opacity-0 transition group-hover:opacity-100 group-focus-within:opacity-100 pointer-coarse:opacity-100";

/**
 * The clock on a row. With a removal pending it doubles as the indicator: always
 * visible, with a check in the clock so it doesn't depend on color, and pressing
 * it changes the time. One icon with one meaning, instead of two side by side.
 */
function RemoveLaterButton({
  title,
  removeAt,
  onClick,
}: {
  title: string;
  removeAt: string | undefined;
  onClick: () => void;
}) {
  const Icon = removeAt ? ClockCheck : Clock;
  return (
    <button
      onClick={onClick}
      title={removeAt ? `Leaves ${formatDateTime(removeAt)}` : "Remove later"}
      aria-label={
        removeAt
          ? `${title} leaves ${formatDateTime(removeAt)}. Change removal time`
          : `Remove ${title} later`
      }
      className={`rounded-md p-1.5 hover:text-warning cursor-pointer ${
        removeAt ? "text-warning" : `text-muted ${REVEAL}`
      }`}
    >
      <Icon className="w-4 h-4" aria-hidden />
    </button>
  );
}
