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

import { useEffect, useRef, useState } from "react";
import {
  Music2,
  Trash2,
  Disc3,
  AlertCircle,
  Shuffle,
  Loader2,
  Clock,
} from "lucide-react";
import { useUIStore } from "@/stores/uiStore";
import { fetchPlaylistDetail } from "@/utils/supabase/queries";
import { removeTrack, shufflePlaylist } from "@/utils/actions";
import { formatCount, relativeTime } from "@/utils/format";
import AddTrackSearch from "@/components/AddTrackSearch";
import ScheduleModal from "@/components/ScheduleModal";
import type { PlaylistDetail, Track } from "@/types/db";

export default function ActiveTracklist() {
  const activePlaylistId = useUIStore((s) => s.activePlaylistId);
  const dataVersion = useUIStore((s) => s.dataVersion);
  const bumpDataVersion = useUIStore((s) => s.bumpDataVersion);

  const [detail, setDetail] = useState<PlaylistDetail | null>(null);
  const [loading, setLoading] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [actionError, setActionError] = useState<string | null>(null);
  // Which track is showing its inline "Remove? / Cancel" confirmation.
  const [confirmingId, setConfirmingId] = useState<string | null>(null);
  const [shuffling, setShuffling] = useState(false);
  // The track whose schedule-removal modal is open (null = closed).
  const [scheduleTrack, setScheduleTrack] = useState<Track | null>(null);

  // Which playlist's data is currently loaded — lets a background refresh
  // (dataVersion bump) update silently instead of flashing skeletons.
  const loadedIdRef = useRef<string | null>(null);

  // Re-fetch when the selected playlist changes or data is invalidated.
  useEffect(() => {
    if (!activePlaylistId) {
      setDetail(null);
      loadedIdRef.current = null;
      return;
    }
    let cancelled = false;
    setError(null);
    setActionError(null);
    setConfirmingId(null);
    setScheduleTrack(null);
    // Skeletons only when switching playlists, not on silent refreshes.
    if (loadedIdRef.current !== activePlaylistId) setLoading(true);
    fetchPlaylistDetail(activePlaylistId)
      .then((d) => {
        if (!cancelled) {
          setDetail(d);
          loadedIdRef.current = activePlaylistId;
        }
      })
      .catch((err) => {
        if (!cancelled) setError(err?.message ?? "Failed to load tracks");
      })
      .finally(() => {
        if (!cancelled) setLoading(false);
      });
    return () => {
      cancelled = true;
    };
  }, [activePlaylistId, dataVersion]);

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

  // ── No playlist selected ──
  if (!activePlaylistId) {
    return (
      <div className="h-full flex flex-col items-center justify-center text-zinc-600 gap-3">
        <Disc3 className="w-12 h-12 text-zinc-700" />
        <p className="text-sm font-medium">Select a playlist to view tracks</p>
        <p className="text-xs text-zinc-700">Choose from the sidebar on the left</p>
      </div>
    );
  }

  // ── Error ──
  if (error) {
    return (
      <div className="h-full flex flex-col items-center justify-center text-red-400 gap-3">
        <AlertCircle className="w-8 h-8" />
        <p className="text-sm">{error}</p>
      </div>
    );
  }

  return (
    <div className="h-full flex flex-col">
      {/* Playlist header */}
      <div className="px-5 py-4 border-b border-zinc-800/50 flex items-start justify-between gap-4">
        {loading || !detail ? (
          <div className="animate-pulse space-y-2">
            <div className="h-5 bg-zinc-800 rounded w-48" />
            <div className="h-3 bg-zinc-800/60 rounded w-64" />
          </div>
        ) : (
          <>
            <div className="min-w-0">
              <h2 className="text-lg font-bold text-white truncate">
                {detail.name}
              </h2>
              <p className="text-xs text-zinc-500 mt-1">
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
                className="flex items-center gap-1.5 text-xs font-medium px-2.5 py-1.5 rounded-lg bg-zinc-800 text-zinc-300 hover:bg-zinc-700 disabled:opacity-50 disabled:cursor-default transition-colors cursor-pointer"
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

      {/* Transient action error (e.g. a failed remove that rolled back) */}
      {actionError && (
        <div className="px-5 py-2 bg-red-500/10 border-b border-red-500/20 text-xs text-red-400 flex items-center gap-2">
          <AlertCircle className="w-3.5 h-3.5 flex-shrink-0" />
          {actionError}
        </div>
      )}

      {/* Column headers */}
      <div className="grid grid-cols-[40px_1fr_1fr_150px] gap-3 px-5 py-2 border-b border-zinc-800/30 text-[11px] font-medium text-zinc-600 uppercase tracking-wider">
        <span className="text-center">#</span>
        <span>Title</span>
        <span>Artist</span>
        <span>Added</span>
      </div>

      {/* Track list */}
      <div className="flex-1 overflow-y-auto">
        {loading || !detail ? (
          // Loading skeletons
          Array.from({ length: 10 }).map((_, i) => (
            <div
              key={i}
              className="grid grid-cols-[40px_1fr_1fr_150px] gap-3 px-5 py-2 items-center animate-pulse"
            >
              <div className="h-3 w-3 bg-zinc-800 rounded mx-auto" />
              <div className="flex items-center gap-3">
                <div className="w-8 h-8 rounded bg-zinc-800 flex-shrink-0" />
                <div className="h-3 bg-zinc-800 rounded w-32" />
              </div>
              <div className="h-3 bg-zinc-800/60 rounded w-24" />
              <div className="h-3 bg-zinc-800/60 rounded w-16" />
            </div>
          ))
        ) : detail.tracks.length === 0 ? (
          <div className="h-full flex flex-col items-center justify-center text-zinc-600 gap-2 py-16">
            <Music2 className="w-8 h-8 text-zinc-700" />
            <p className="text-sm">This playlist has no tracks.</p>
          </div>
        ) : (
          detail.tracks.map((row, i) => (
            <div
              key={row.track.id}
              className="group relative grid grid-cols-[40px_1fr_1fr_150px] gap-3 px-5 py-2 hover:bg-zinc-800/40 transition-colors items-center"
            >
              {/* Position (the M2 write pass will add remove/reorder controls here) */}
              <span className="text-center text-xs text-zinc-600">{i + 1}</span>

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
                  <div className="w-8 h-8 rounded bg-zinc-800 flex-shrink-0 flex items-center justify-center">
                    <Music2 className="w-3 h-3 text-white/70" />
                  </div>
                )}
                <span className="text-sm text-zinc-200 truncate group-hover:text-white transition-colors">
                  {row.track.title}
                </span>
              </div>

              {/* Artist */}
              <span className="text-sm text-zinc-500 truncate">
                {row.track.artist_name}
              </span>

              {/* Added date + hover actions (schedule / remove) */}
              <div className="flex items-center justify-end gap-2">
                {confirmingId === row.track.id ? (
                  <div className="flex items-center gap-2.5">
                    <button
                      onClick={() => {
                        handleRemove(row.track.id);
                        setConfirmingId(null);
                      }}
                      className="text-[11px] font-medium text-red-400 hover:text-red-300 cursor-pointer"
                    >
                      Remove
                    </button>
                    <button
                      onClick={() => setConfirmingId(null)}
                      className="text-[11px] text-zinc-500 hover:text-zinc-300 cursor-pointer"
                    >
                      Cancel
                    </button>
                  </div>
                ) : (
                  <>
                    <span className="text-xs text-zinc-600">
                      {relativeTime(row.added_at)}
                    </span>
                    <div className="hidden group-hover:flex items-center gap-2">
                      <button
                        onClick={() => setScheduleTrack(row.track)}
                        title="Schedule removal for later"
                        className="text-zinc-400 hover:text-amber-400 transition-colors cursor-pointer"
                      >
                        <Clock className="w-4 h-4" />
                      </button>
                      <button
                        onClick={() => setConfirmingId(row.track.id)}
                        title="Remove now"
                        className="text-zinc-400 hover:text-red-400 transition-colors cursor-pointer"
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
