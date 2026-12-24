/**
 * Small spike markers for places outside the Insights tab.
 */

"use client";

import { Flag } from "lucide-react";
import { useInsights } from "@/stores/insightsStore";
import { describeDay } from "@/utils/insightsFormat";

/** Flag on a playlist's row in the sidebar. Renders nothing without a spike. */
export function SpikeFlag({ playlistId }: { playlistId: string }) {
  const { playlists } = useInsights();
  const spike = playlists?.find((p) => p.id === playlistId)?.spike;
  if (!spike) return null;
  const label = `Follower spike ${describeDay(spike.date)}`;
  return (
    <span
      role="img"
      aria-label={label}
      title={label}
      className="flex-shrink-0 text-warning"
    >
      <Flag className="w-3.5 h-3.5" aria-hidden />
    </span>
  );
}

/** Dot on the Insights tab when any playlist has a spike. */
export function InsightsTabDot() {
  const { playlists } = useInsights();
  if (!playlists?.some((p) => p.spike)) return null;
  return (
    <span
      role="img"
      aria-label="Follower spike"
      title="Follower spike"
      className="h-1.5 w-1.5 rounded-full bg-warning"
    />
  );
}
