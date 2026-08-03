/**
 * SchedulesPanel — Middle Pane "Schedules" Tab
 *
 * Pending / completed / failed future operations for the active playlist
 * (from scheduled_tasks). Pending tasks can be cancelled inline.
 */

"use client";

import { useEffect, useState } from "react";
import {
  CalendarClock,
  CheckCircle2,
  AlertCircle,
  XCircle,
  X,
} from "lucide-react";
import { useUIStore } from "@/stores/uiStore";
import {
  fetchScheduledTasks,
  cancelScheduledTask,
} from "@/utils/supabase/queries";
import { formatDate } from "@/utils/format";
import type { ScheduledTask } from "@/types/db";

export default function SchedulesPanel() {
  const activePlaylistId = useUIStore((s) => s.activePlaylistId);
  const dataVersion = useUIStore((s) => s.dataVersion);
  const bumpDataVersion = useUIStore((s) => s.bumpDataVersion);

  const [scheduled, setScheduled] = useState<ScheduledTask[]>([]);
  const [loading, setLoading] = useState(false);
  const [error, setError] = useState<string | null>(null);

  // Cancel a pending scheduled task (optimistic removal).
  async function handleCancel(taskId: string) {
    setScheduled((prev) => prev.filter((t) => t.id !== taskId));
    try {
      await cancelScheduledTask(taskId);
      bumpDataVersion();
    } catch {
      bumpDataVersion(); // refetch to restore if the delete failed
    }
  }

  useEffect(() => {
    if (!activePlaylistId) return;
    let cancelled = false;
    setLoading(true);
    setError(null);
    fetchScheduledTasks(activePlaylistId)
      .then((s) => !cancelled && setScheduled(s))
      .catch(
        (err) => !cancelled && setError(err?.message ?? "Failed to load schedules")
      )
      .finally(() => !cancelled && setLoading(false));
    return () => {
      cancelled = true;
    };
  }, [activePlaylistId, dataVersion]);

  if (!activePlaylistId) {
    return (
      <div className="h-full flex flex-col items-center justify-center text-zinc-600 gap-3">
        <CalendarClock className="w-12 h-12 text-zinc-700" />
        <p className="text-sm font-medium">Select a playlist to view schedules</p>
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
      <div className="px-5 py-4 border-b border-zinc-800/50">
        <h2 className="text-lg font-bold text-white">Schedules</h2>
        <p className="text-xs text-zinc-500 mt-1">
          Upcoming and past scheduled operations
        </p>
      </div>

      <div className="p-5">
        <div className="space-y-1">
          {loading ? (
            Array.from({ length: 3 }).map((_, i) => (
              <div
                key={i}
                className="h-12 rounded-lg bg-zinc-900 border border-zinc-800/50 animate-pulse"
              />
            ))
          ) : scheduled.length === 0 ? (
            <div className="flex flex-col items-center justify-center text-center gap-2 py-16 text-zinc-600">
              <CalendarClock className="w-8 h-8 text-zinc-700" />
              <p className="text-sm">No scheduled tasks.</p>
              <p className="text-[11px] text-zinc-600">
                Schedule a removal from a track&rsquo;s 🕐 in the Tracks tab.
              </p>
            </div>
          ) : (
            scheduled.map((task) => (
              <div
                key={task.id}
                className="flex items-center gap-3 px-3 py-2.5 rounded-lg bg-zinc-900 border border-zinc-800/50"
              >
                <div className="flex-shrink-0">
                  {task.status === "completed" ? (
                    <CheckCircle2 className="w-4 h-4 text-emerald-500" />
                  ) : task.status === "failed" ? (
                    <XCircle className="w-4 h-4 text-red-500" />
                  ) : (
                    <AlertCircle className="w-4 h-4 text-amber-500" />
                  )}
                </div>

                <div className="flex-1 min-w-0">
                  <p className="text-sm text-zinc-200 truncate">
                    <span
                      className={`text-xs font-medium px-1.5 py-0.5 rounded mr-2 ${
                        task.action_type === "remove"
                          ? "bg-red-500/10 text-red-400"
                          : "bg-emerald-500/10 text-emerald-400"
                      }`}
                    >
                      {task.action_type.toUpperCase()}
                    </span>
                    {task.track.title}
                    {task.track.artist_name && (
                      <span className="text-zinc-500"> · {task.track.artist_name}</span>
                    )}
                  </p>
                </div>

                <span className="text-[11px] text-zinc-500 flex-shrink-0">
                  {formatDate(task.scheduled_for)}
                </span>

                {task.status === "pending" && (
                  <button
                    onClick={() => handleCancel(task.id)}
                    title="Cancel scheduled removal"
                    className="flex-shrink-0 text-zinc-600 hover:text-red-400 transition-colors cursor-pointer"
                  >
                    <X className="w-3.5 h-3.5" />
                  </button>
                )}
              </div>
            ))
          )}
        </div>
      </div>
    </div>
  );
}
