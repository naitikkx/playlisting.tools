/**
 * HistoryPanel — Middle Pane "History" Tab
 *
 * The per-playlist churn log from track_history (adds/removes). Scheduled tasks
 * now live in their own SchedulesPanel tab.
 */

"use client";

import { useEffect, useState } from "react";
import { History, Plus, Minus, Clock, AlertCircle } from "lucide-react";
import { useUIStore } from "@/stores/uiStore";
import { fetchTrackHistory } from "@/utils/supabase/queries";
import { relativeTime } from "@/utils/format";
import type { HistoryEntry } from "@/types/db";

export default function HistoryPanel() {
  const activePlaylistId = useUIStore((s) => s.activePlaylistId);
  const dataVersion = useUIStore((s) => s.dataVersion);

  const [history, setHistory] = useState<HistoryEntry[]>([]);
  const [loading, setLoading] = useState(false);
  const [error, setError] = useState<string | null>(null);

  useEffect(() => {
    if (!activePlaylistId) return;
    let cancelled = false;
    setLoading(true);
    setError(null);
    fetchTrackHistory(activePlaylistId)
      .then((h) => !cancelled && setHistory(h))
      .catch((err) => !cancelled && setError(err?.message ?? "Failed to load history"))
      .finally(() => !cancelled && setLoading(false));
    return () => {
      cancelled = true;
    };
  }, [activePlaylistId, dataVersion]);

  if (!activePlaylistId) {
    return (
      <div className="h-full flex flex-col items-center justify-center text-zinc-600 gap-3">
        <History className="w-12 h-12 text-zinc-700" />
        <p className="text-sm font-medium">Select a playlist to view history</p>
      </div>
    );
  }

  if (error) {
    return (
      <div className="h-full flex flex-col items-center justify-center text-red-400 gap-3">
        <AlertCircle className="w-8 h-8" />
        <p className="text-sm">{error}</p>
      </div>
    );
  }

  return (
    <div className="h-full flex flex-col overflow-y-auto">
      {/* Header */}
      <div className="px-5 py-4 border-b border-zinc-800/50">
        <h2 className="text-lg font-bold text-white">History</h2>
        <p className="text-xs text-zinc-500 mt-1">Add / remove log for this playlist</p>
      </div>

      <div className="p-5">
        <div className="space-y-1">
          {loading ? (
            Array.from({ length: 6 }).map((_, i) => (
              <div
                key={i}
                className="flex items-center gap-3 px-3 py-2.5 animate-pulse"
              >
                <div className="w-7 h-7 rounded-full bg-zinc-800 flex-shrink-0" />
                <div className="flex-1 space-y-2">
                  <div className="h-3 bg-zinc-800 rounded w-2/3" />
                  <div className="h-2 bg-zinc-800/60 rounded w-1/3" />
                </div>
              </div>
            ))
          ) : history.length === 0 ? (
            <p className="text-xs text-zinc-600 px-3 py-4">
              No changes recorded yet. Adds and removes will show up here as the
              playlist changes.
            </p>
          ) : (
            history.map((entry) => {
              const added = entry.action === "added";
              return (
                <div
                  key={entry.id}
                  className="flex items-center gap-3 px-3 py-2.5 rounded-lg hover:bg-zinc-800/40 transition-colors"
                >
                  <div
                    className={`w-7 h-7 rounded-full flex items-center justify-center flex-shrink-0 ${
                      added ? "bg-emerald-500/10" : "bg-red-500/10"
                    }`}
                  >
                    {added ? (
                      <Plus className="w-3.5 h-3.5 text-emerald-400" />
                    ) : (
                      <Minus className="w-3.5 h-3.5 text-red-400" />
                    )}
                  </div>

                  <div className="flex-1 min-w-0">
                    <p className="text-sm text-zinc-200 truncate">
                      <span className="font-medium">{entry.track.title}</span>
                      {entry.track.artist_name && (
                        <>
                          <span className="text-zinc-500"> by </span>
                          <span className="text-zinc-400">
                            {entry.track.artist_name}
                          </span>
                        </>
                      )}
                    </p>
                    <p className="text-[11px] text-zinc-600">
                      {added ? "Added to playlist" : "Removed from playlist"}
                    </p>
                  </div>

                  <span className="text-[11px] text-zinc-600 flex-shrink-0">
                    {relativeTime(entry.acted_at)}
                  </span>
                </div>
              );
            })
          )}
        </div>
      </div>
    </div>
  );
}
