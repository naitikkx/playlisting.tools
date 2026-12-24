/**
 * HistoryPanel — Middle Pane "History" Tab
 *
 * The per-playlist churn log from track_history (adds/removes). Scheduled tasks
 * now live in their own SchedulesPanel tab.
 */

"use client";

import { useEffect, useState } from "react";
import { History, Plus, Minus, AlertCircle } from "lucide-react";
import { useUIStore } from "@/stores/uiStore";
import { fetchTrackHistory } from "@/utils/supabase/queries";
import { relativeTime } from "@/utils/format";
import type { HistoryEntry } from "@/types/db";

export default function HistoryPanel() {
  const activePlaylistId = useUIStore((s) => s.activePlaylistId);
  const dataVersion = useUIStore((s) => s.dataVersion);

  // The result remembers which playlist it belongs to. "Loading" then follows
  // from the data (we hold nothing for this playlist yet) instead of being a
  // flag the effect has to switch on, and a background refresh of the same
  // playlist no longer flashes the skeletons.
  const [loaded, setLoaded] = useState<{
    playlistId: string;
    history: HistoryEntry[];
    error: string | null;
  } | null>(null);

  useEffect(() => {
    if (!activePlaylistId) return;
    let cancelled = false;
    fetchTrackHistory(activePlaylistId)
      .then((history) => {
        if (cancelled) return;
        setLoaded({ playlistId: activePlaylistId, history, error: null });
      })
      .catch((err) => {
        if (cancelled) return;
        setLoaded({
          playlistId: activePlaylistId,
          history: [],
          error: err?.message ?? "Failed to load history",
        });
      });
    return () => {
      cancelled = true;
    };
  }, [activePlaylistId, dataVersion]);

  const current = loaded?.playlistId === activePlaylistId ? loaded : null;
  const loading = current === null;
  const history = current?.history ?? [];
  const error = current?.error ?? null;

  if (!activePlaylistId) {
    return (
      <div className="h-full flex flex-col items-center justify-center text-muted gap-3">
        <History className="w-12 h-12 text-muted" />
        <p className="text-sm font-medium">Select a playlist to view history</p>
      </div>
    );
  }

  if (error) {
    return (
      <div className="h-full flex flex-col items-center justify-center text-danger gap-3">
        <AlertCircle className="w-8 h-8" />
        <p className="text-sm">{error}</p>
      </div>
    );
  }

  return (
    <div className="h-full flex flex-col overflow-y-auto">
      {/* Header */}
      <div className="px-5 py-4 border-b border-border">
        <h2 className="text-lg font-bold text-foreground">History</h2>
        <p className="text-xs text-muted mt-1">Add / remove log for this playlist</p>
      </div>

      <div className="p-5">
        <div className="space-y-1">
          {loading ? (
            Array.from({ length: 6 }).map((_, i) => (
              <div
                key={i}
                className="flex items-center gap-3 px-3 py-2.5 animate-pulse"
              >
                <div className="w-7 h-7 rounded-full bg-raised flex-shrink-0" />
                <div className="flex-1 space-y-2">
                  <div className="h-3 bg-raised rounded w-2/3" />
                  <div className="h-2 bg-raised/60 rounded w-1/3" />
                </div>
              </div>
            ))
          ) : history.length === 0 ? (
            <p className="text-xs text-muted px-3 py-4">
              No changes recorded yet. Adds and removes will show up here as the
              playlist changes.
            </p>
          ) : (
            history.map((entry) => {
              const added = entry.action === "added";
              return (
                <div
                  key={entry.id}
                  className="flex items-center gap-3 px-3 py-2.5 rounded-lg hover:bg-raised/40 transition-colors"
                >
                  <div
                    className={`w-7 h-7 rounded-full flex items-center justify-center flex-shrink-0 ${
                      added ? "bg-accent/10" : "bg-danger/10"
                    }`}
                  >
                    {added ? (
                      <Plus className="w-3.5 h-3.5 text-accent" />
                    ) : (
                      <Minus className="w-3.5 h-3.5 text-danger" />
                    )}
                  </div>

                  <div className="flex-1 min-w-0">
                    <p className="text-sm text-foreground truncate">
                      <span className="font-medium">{entry.track.title}</span>
                      {entry.track.artist_name && (
                        <>
                          <span className="text-muted"> by </span>
                          <span className="text-muted">
                            {entry.track.artist_name}
                          </span>
                        </>
                      )}
                    </p>
                    <p className="text-[11px] text-muted">
                      {added ? "Added to playlist" : "Removed from playlist"}
                    </p>
                  </div>

                  <span className="text-[11px] text-muted flex-shrink-0">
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
