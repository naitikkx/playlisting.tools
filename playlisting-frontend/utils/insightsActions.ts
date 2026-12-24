/**
 * Client helper for saving the spike thresholds.
 *
 * Goes through the server like every other write. This file is the only place
 * that knows the request's field names.
 */

import type { SpikeThresholds } from "@/utils/insights";

export async function saveSpikeThresholds(
  thresholds: SpikeThresholds
): Promise<void> {
  const res = await fetch("/api/placements", {
    method: "POST",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify({
      action: "set_spike_settings",
      multiplier: thresholds.multiplier,
      min_followers: thresholds.minFollowers,
    }),
  });
  if (!res.ok) {
    const data = await res.json().catch(() => null);
    throw new Error(data?.error ?? "Couldn't save the alert settings");
  }
}
