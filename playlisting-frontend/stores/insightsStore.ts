/**
 * Insights Store — follower insights for every playlist, fetched once.
 *
 * The Insights tab, the flags in the sidebar and the dot on the tab all show
 * the same numbers. They call `useInsights()`, and the store makes sure only
 * the first of them starts a request.
 */

import { useEffect } from "react";
import { create } from "zustand";
import { useUIStore } from "@/stores/uiStore";
import {
  computeInsights,
  DEFAULT_THRESHOLDS,
  type Insights,
  type SpikeThresholds,
} from "@/utils/insights";
import {
  fetchPlaylistReadings,
  fetchSpikeThresholds,
  type PlaylistReadings,
} from "@/utils/supabase/insightQueries";

export interface PlaylistInsights extends Insights {
  id: string;
  name: string;
  /** Tracks on the playlist right now. */
  trackCount: number;
  /** ISO time of the newest reading. */
  lastReadAt: string | null;
}

interface InsightsState {
  /** null until the first load succeeds. Kept while a refresh is running. */
  playlists: PlaylistInsights[] | null;
  thresholds: SpikeThresholds;
  /** Why the latest load failed; null while loading and after a success. */
  error: string | null;

  /** Loads once per data version. Repeat calls for the same one do nothing. */
  load: (dataVersion: number) => void;
  /** Loads again after an error. */
  retry: () => void;
  /** Applies saved thresholds. Spikes are recomputed without a new request. */
  setThresholds: (thresholds: SpikeThresholds) => void;
}

function toInsights(
  source: PlaylistReadings[],
  thresholds: SpikeThresholds
): PlaylistInsights[] {
  return source.map((p) => ({
    id: p.id,
    name: p.name,
    trackCount: p.trackCount,
    lastReadAt: p.lastReadAt,
    ...computeInsights(p.readings, thresholds, p.totalDays),
  }));
}

const useInsightsStore = create<InsightsState>((set, get) => {
  // Bookkeeping that no component renders, so it stays out of the state.
  let source: PlaylistReadings[] = [];
  let loadedVersion: number | null = null;
  let latestRequest = 0;

  async function fetchAll() {
    const request = ++latestRequest;
    set({ error: null });
    try {
      const [readings, thresholds] = await Promise.all([
        fetchPlaylistReadings(),
        fetchSpikeThresholds(),
      ]);
      // A newer load started meanwhile; its answer wins.
      if (request !== latestRequest) return;
      source = readings;
      set({ playlists: toInsights(readings, thresholds), thresholds });
    } catch (e) {
      if (request !== latestRequest) return;
      // Supabase errors are plain objects with a message, not always Errors.
      const message = (e as { message?: string } | null)?.message;
      set({ error: message || "Unknown error" });
    }
  }

  return {
    playlists: null,
    thresholds: DEFAULT_THRESHOLDS,
    error: null,

    load: (dataVersion) => {
      if (dataVersion === loadedVersion) return;
      loadedVersion = dataVersion;
      void fetchAll();
    },
    retry: () => void fetchAll(),
    setThresholds: (thresholds) =>
      set({
        thresholds,
        playlists: get().playlists && toInsights(source, thresholds),
      }),
  };
});

/** Shared insights. Loads on first use and again whenever data changes. */
export function useInsights(): InsightsState {
  const dataVersion = useUIStore((s) => s.dataVersion);
  const state = useInsightsStore();
  const { load } = state;

  useEffect(() => load(dataVersion), [load, dataVersion]);

  return state;
}
