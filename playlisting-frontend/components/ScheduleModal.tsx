/**
 * ScheduleModal — centered dialog to schedule a track's future removal.
 *
 * - Detects an existing pending removal for the same track and offers to
 *   overwrite it (instead of silently creating a duplicate).
 * - Shows a clear success confirmation with the chosen date.
 */

"use client";

import { useEffect, useState } from "react";
import { Clock, X, Check, AlertCircle, Loader2 } from "lucide-react";
import {
  scheduleRemoval,
  updateScheduledRemoval,
  findPendingRemoval,
} from "@/utils/supabase/queries";
import { formatDate } from "@/utils/format";
import type { Track } from "@/types/db";

/** Format a Date as the local value a datetime-local input expects. */
function toLocalInput(d: Date): string {
  const local = new Date(d.getTime() - d.getTimezoneOffset() * 60000);
  return local.toISOString().slice(0, 16);
}

interface Props {
  playlistId: string;
  track: Track;
  onClose: () => void;
  onDone: () => void; // bump dataVersion so the History tab updates
}

export default function ScheduleModal({
  playlistId,
  track,
  onClose,
  onDone,
}: Props) {
  const [value, setValue] = useState(
    toLocalInput(new Date(Date.now() + 7 * 24 * 60 * 60 * 1000))
  );
  const [existing, setExisting] = useState<{
    id: string;
    scheduled_for: string;
  } | null>(null);
  const [checking, setChecking] = useState(true);
  const [submitting, setSubmitting] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [doneAt, setDoneAt] = useState<string | null>(null);

  // On open, check whether this track is already scheduled.
  useEffect(() => {
    let cancelled = false;
    findPendingRemoval(playlistId, track.id)
      .then((e) => {
        if (cancelled) return;
        setExisting(e);
        if (e) setValue(toLocalInput(new Date(e.scheduled_for)));
      })
      .catch(() => {})
      .finally(() => {
        if (!cancelled) setChecking(false);
      });
    return () => {
      cancelled = true;
    };
  }, [playlistId, track.id]);

  async function submit() {
    if (!value) return;
    setSubmitting(true);
    setError(null);
    const iso = new Date(value).toISOString();
    try {
      if (existing) {
        await updateScheduledRemoval(existing.id, iso); // overwrite
      } else {
        await scheduleRemoval(playlistId, track.id, iso);
      }
      setDoneAt(iso);
      onDone();
    } catch (e) {
      setError(e instanceof Error ? e.message : "Scheduling failed");
    } finally {
      setSubmitting(false);
    }
  }

  return (
    <div className="fixed inset-0 z-50 flex items-center justify-center p-4">
      <div
        className="absolute inset-0 bg-black/60 backdrop-blur-sm"
        onClick={onClose}
      />
      <div className="relative z-10 w-full max-w-md bg-zinc-900 border border-zinc-800 rounded-2xl shadow-2xl shadow-black/50 p-6">
        {/* Header */}
        <div className="flex items-start justify-between mb-4">
          <div className="flex items-center gap-2 text-amber-400">
            <Clock className="w-4 h-4" />
            <h3 className="text-sm font-semibold">Schedule removal</h3>
          </div>
          <button
            onClick={onClose}
            className="text-zinc-500 hover:text-zinc-300 cursor-pointer"
          >
            <X className="w-4 h-4" />
          </button>
        </div>

        {/* Track */}
        <div className="flex items-center gap-3 mb-5 p-3 rounded-lg bg-zinc-800/50">
          {track.album_art_url ? (
            // eslint-disable-next-line @next/next/no-img-element
            <img
              src={track.album_art_url}
              alt=""
              className="w-10 h-10 rounded object-cover flex-shrink-0"
            />
          ) : (
            <div className="w-10 h-10 rounded bg-zinc-700 flex-shrink-0" />
          )}
          <div className="min-w-0">
            <p className="text-sm text-zinc-100 truncate font-medium">
              {track.title}
            </p>
            <p className="text-xs text-zinc-500 truncate">
              {track.artist_name}
            </p>
          </div>
        </div>

        {doneAt ? (
          <div className="text-center py-3">
            <div className="inline-flex items-center justify-center w-10 h-10 rounded-full bg-emerald-500/10 mb-3">
              <Check className="w-5 h-5 text-emerald-400" />
            </div>
            <p className="text-sm text-zinc-300">Scheduled for removal on</p>
            <p className="text-sm font-semibold text-emerald-400 mt-0.5">
              {formatDate(doneAt)}
            </p>
            <button
              onClick={onClose}
              className="mt-5 w-full py-2 rounded-lg bg-zinc-800 text-zinc-200 text-sm hover:bg-zinc-700 cursor-pointer"
            >
              Done
            </button>
          </div>
        ) : (
          <>
            {existing && !checking && (
              <div className="mb-4 p-3 rounded-lg bg-amber-500/10 border border-amber-500/20 text-xs text-amber-300 flex gap-2">
                <AlertCircle className="w-4 h-4 flex-shrink-0 mt-0.5" />
                <span>
                  This track is already scheduled for{" "}
                  <strong>{formatDate(existing.scheduled_for)}</strong>. Saving
                  will overwrite that time.
                </span>
              </div>
            )}

            <label className="block text-xs text-zinc-400 mb-1.5">
              Remove on
            </label>
            <input
              type="datetime-local"
              value={value}
              min={toLocalInput(new Date())}
              onChange={(e) => setValue(e.target.value)}
              className="w-full bg-zinc-800 border border-zinc-700 rounded-lg px-3 py-2 text-sm text-zinc-200 focus:outline-none focus:border-amber-500/50 mb-4"
            />

            {error && <p className="text-xs text-red-400 mb-3">{error}</p>}

            <div className="flex gap-2">
              <button
                onClick={onClose}
                className="flex-1 py-2 rounded-lg bg-zinc-800 text-zinc-300 text-sm hover:bg-zinc-700 cursor-pointer"
              >
                Cancel
              </button>
              <button
                onClick={submit}
                disabled={submitting || checking}
                className="flex-1 py-2 rounded-lg bg-amber-500/90 text-zinc-950 text-sm font-medium hover:bg-amber-400 disabled:opacity-60 cursor-pointer flex items-center justify-center gap-1.5"
              >
                {submitting ? (
                  <Loader2 className="w-4 h-4 animate-spin" />
                ) : existing ? (
                  "Overwrite"
                ) : (
                  "Schedule"
                )}
              </button>
            </div>
          </>
        )}
      </div>
    </div>
  );
}
