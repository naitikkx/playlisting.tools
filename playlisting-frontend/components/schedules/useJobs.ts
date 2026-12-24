/**
 * useJobs — the scheduled jobs for one scope, kept fresh.
 *
 * Loads on open, when `dataVersion` changes, and every 30 seconds while the page
 * is visible. A refresh replaces the data in place: no skeletons, no unmounting,
 * so scroll position, focus and open dialogs all survive it.
 */

"use client";

import { useCallback, useEffect, useRef, useState } from "react";
import { useUIStore } from "@/stores/uiStore";
import { statusLabel } from "@/utils/jobDisplay";
import { fetchJobs, type PlacementJob } from "@/utils/placements";

const REFRESH_MS = 30_000;

interface Loaded {
  scope: string;
  jobs: PlacementJob[];
  /** When this data arrived. Rows also use it as "now" for "in 3 days". */
  loadedAt: number;
}

/** What to tell a screen reader after a refresh, or null if nothing changed. */
function describeChanges(before: PlacementJob[], after: PlacementJob[]) {
  const previous = new Map(before.map((job) => [job.id, job.status]));
  const changed = after.filter(
    (job) => previous.has(job.id) && previous.get(job.id) !== job.status
  );
  if (changed.length === 0) return null;
  if (changed.length > 2) return `${changed.length} jobs changed status`;
  return changed
    .map((job) => `${job.track.title}: ${statusLabel(job)}`)
    .join(". ");
}

/** `playlistId` undefined = all playlists. */
export function useJobs(playlistId: string | undefined) {
  const dataVersion = useUIStore((s) => s.dataVersion);
  const scope = playlistId ?? "all";

  const [loaded, setLoaded] = useState<Loaded | null>(null);
  const [failure, setFailure] = useState<{ scope: string; message: string } | null>(null);
  const [refreshing, setRefreshing] = useState(false);
  const [announcement, setAnnouncement] = useState("");

  // Only the newest request may write. Otherwise a slow poll that started before
  // the user pressed Cancel could arrive after it and bring the old status back.
  const latestRequest = useRef(0);
  const loadedRef = useRef<Loaded | null>(null);

  /** Returns the fresh jobs, or null if loading failed or was overtaken. */
  const load = useCallback(
    async (options?: { silent?: boolean }): Promise<PlacementJob[] | null> => {
      const request = ++latestRequest.current;
      try {
        const jobs = await fetchJobs(playlistId);
        if (request !== latestRequest.current) return null;
        const previous = loadedRef.current;
        // `silent`: the user's own click is confirmed by a toast already.
        if (previous?.scope === scope && !options?.silent) {
          const changes = describeChanges(previous.jobs, jobs);
          if (changes) setAnnouncement(changes);
        }
        loadedRef.current = { scope, jobs, loadedAt: Date.now() };
        setLoaded(loadedRef.current);
        setFailure(null);
        return jobs;
      } catch (err) {
        if (request === latestRequest.current) {
          setFailure({
            scope,
            message: err instanceof Error ? err.message : "Could not load schedules",
          });
        }
        return null;
      }
    },
    [playlistId, scope]
  );

  useEffect(() => {
    void load();
  }, [load, dataVersion]);

  // Poll only while someone can see the result, and catch up on return.
  useEffect(() => {
    let timer: ReturnType<typeof setInterval> | undefined;
    const start = () => {
      clearInterval(timer);
      timer = setInterval(() => void load(), REFRESH_MS);
    };
    const handleVisibility = () => {
      if (document.hidden) {
        clearInterval(timer);
      } else {
        void load();
        start();
      }
    };
    if (!document.hidden) start();
    document.addEventListener("visibilitychange", handleVisibility);
    return () => {
      clearInterval(timer);
      document.removeEventListener("visibilitychange", handleVisibility);
    };
  }, [load]);

  // On unmount or a scope change, whatever is still in flight is out of date.
  useEffect(() => {
    const counter = latestRequest;
    return () => {
      counter.current++;
    };
  }, [scope]);

  const refresh = useCallback(async () => {
    setRefreshing(true);
    await load();
    setRefreshing(false);
  }, [load]);

  const current = loaded?.scope === scope ? loaded : null;
  return {
    /** null = nothing loaded for this scope yet. */
    jobs: current?.jobs ?? null,
    loadedAt: current?.loadedAt ?? null,
    error: failure?.scope === scope ? failure.message : null,
    refreshing,
    announcement,
    load,
    refresh,
  };
}
