/**
 * LoginSyncTrigger — invisible client component.
 *
 * When the dashboard loads with `?login=1` (set by the auth callback after a
 * fresh login), it fires a one-time "discover + sync" so the user's playlists
 * are pulled to their latest state, then bumps dataVersion to refresh the UI.
 * It strips the flag from the URL so a manual refresh won't re-trigger it.
 */

"use client";

import { useEffect, useRef } from "react";
import { syncNow } from "@/utils/sync";
import { useUIStore } from "@/stores/uiStore";

export default function LoginSyncTrigger() {
  const bumpDataVersion = useUIStore((s) => s.bumpDataVersion);
  const fired = useRef(false);

  useEffect(() => {
    if (fired.current) return;

    const params = new URLSearchParams(window.location.search);
    if (params.get("login") !== "1") return;

    fired.current = true;

    // Remove the flag so a page refresh doesn't sync again.
    params.delete("login");
    const qs = params.toString();
    window.history.replaceState(
      {},
      "",
      window.location.pathname + (qs ? `?${qs}` : "")
    );

    syncNow(true)
      .then(() => bumpDataVersion())
      .catch(() => {
        // A failed initial sync is non-fatal — cron and the manual button
        // remain as fallbacks. Stay quiet rather than alarm the user on load.
      });
  }, [bumpDataVersion]);

  return null;
}
