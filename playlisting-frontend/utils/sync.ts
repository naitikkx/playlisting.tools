/**
 * Client helper to trigger a sync via our own /api/sync route.
 * The route handles auth + user identity server-side.
 */

export interface SyncResult {
  mode?: string;
  discovered?: number;
  synced?: number;
  skipped?: number;
  errors?: number;
  total_added?: number;
  total_removed?: number;
  error?: string;
}

/**
 * Trigger a sync for the current user.
 * @param discover - if true, import playlists from Spotify before syncing.
 */
export async function syncNow(discover = false): Promise<SyncResult> {
  const res = await fetch("/api/sync", {
    method: "POST",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify({ discover }),
  });
  const data: SyncResult = await res.json().catch(() => ({}));
  if (!res.ok) throw new Error(data?.error ?? "Sync failed");
  return data;
}
