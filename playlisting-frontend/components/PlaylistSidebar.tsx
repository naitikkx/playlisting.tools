/**
 * PlaylistSidebar — Left Pane
 *
 * Scrollable list of the curator's real Spotify playlists (from Supabase).
 * Clicking a playlist sets it as active in the global store. Fetches on mount
 * with the browser Supabase client, so RLS scopes results to the current user.
 */

"use client";

import { PoweredBy } from "@/components/Brand";
import { useEffect, useMemo, useState } from "react";
import { Search, Music, Users, AlertCircle, RefreshCw } from "lucide-react";
import { SpikeFlag } from "@/components/insights/SpikeIndicators";
import { useUIStore } from "@/stores/uiStore";
import { fetchPlaylists } from "@/utils/supabase/queries";
import { syncNow } from "@/utils/sync";
import type { PlaylistSummary } from "@/types/db";

// Deterministic gradient fallback for playlists with no cover art.
const GRADIENTS = [
  "from-purple-600 to-blue-600",
  "from-orange-500 to-pink-500",
  "from-emerald-600 to-teal-600",
  "from-cyan-500 to-blue-500",
  "from-amber-500 to-yellow-500",
  "from-rose-600 to-purple-600",
  "from-red-500 to-orange-500",
];

function gradientFor(id: string): string {
  let hash = 0;
  for (let i = 0; i < id.length; i++) {
    hash = (hash + id.charCodeAt(i)) % GRADIENTS.length;
  }
  return GRADIENTS[hash];
}

function formatCount(n: number): string {
  if (n >= 1000) return (n / 1000).toFixed(1).replace(/\.0$/, "") + "K";
  return n.toString();
}

export default function PlaylistSidebar() {
  const { activePlaylistId, setActivePlaylistId } = useUIStore();
  const dataVersion = useUIStore((s) => s.dataVersion);
  const bumpDataVersion = useUIStore((s) => s.bumpDataVersion);

  const [playlists, setPlaylists] = useState<PlaylistSummary[]>([]);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState<string | null>(null);
  const [query, setQuery] = useState("");
  const [syncing, setSyncing] = useState(false);

  // Fetch the user's playlists on mount and whenever data changes (e.g. sync).
  useEffect(() => {
    let cancelled = false;
    fetchPlaylists()
      .then((data) => {
        if (!cancelled) setPlaylists(data);
      })
      .catch((err) => {
        if (!cancelled) setError(err?.message ?? "Failed to load playlists");
      })
      .finally(() => {
        if (!cancelled) setLoading(false);
      });
    return () => {
      cancelled = true;
    };
  }, [dataVersion]);

  // "Sync now": import + refresh the user's playlists, then refresh the UI.
  async function handleSync() {
    if (syncing) return;
    setSyncing(true);
    setError(null);
    try {
      await syncNow(true);
      bumpDataVersion(); // triggers re-fetch across all data panels
    } catch (err) {
      setError(err instanceof Error ? err.message : "Sync failed");
    } finally {
      setSyncing(false);
    }
  }

  const filtered = useMemo(() => {
    const q = query.trim().toLowerCase();
    if (!q) return playlists;
    return playlists.filter((p) => p.name.toLowerCase().includes(q));
  }, [playlists, query]);

  return (
    <div className="h-full flex flex-col bg-background">
      {/* Header */}
      <div className="p-4 border-b border-border">
        <div className="flex items-center justify-between mb-3">
          <h2 className="text-xs font-semibold text-muted uppercase tracking-widest">
            Playlists
          </h2>
          <div className="flex items-center gap-2">
            <span className="text-[10px] bg-raised text-muted px-2 py-0.5 rounded-full font-medium">
              {loading ? "…" : playlists.length}
            </span>
            <button
              onClick={handleSync}
              disabled={syncing}
              title="Sync playlists from Spotify"
              aria-label="Sync playlists from Spotify"
              className="-m-1.5 rounded-md p-1.5 text-muted hover:text-accent disabled:text-accent disabled:cursor-default transition-colors cursor-pointer"
            >
              <RefreshCw
                className={`w-3.5 h-3.5 ${syncing ? "animate-spin" : ""}`}
              />
            </button>
          </div>
        </div>

        {/* Search */}
        <div className="relative">
          <Search className="absolute left-2.5 top-1/2 -translate-y-1/2 w-3.5 h-3.5 text-muted" />
          <input
            type="text"
            value={query}
            onChange={(e) => setQuery(e.target.value)}
            aria-label="Search playlists"
            placeholder="Search playlists..."
            className="w-full bg-surface border border-border-strong rounded-lg pl-8 pr-3 py-2 text-sm text-foreground placeholder:text-muted transition-colors focus-visible:border-accent focus-visible:outline-offset-0"
          />
        </div>
      </div>

      {/* Playlist List */}
      <div className="flex-1 overflow-y-auto p-2 space-y-0.5 scrollbar-thin">
        {loading ? (
          // Loading skeletons
          Array.from({ length: 6 }).map((_, i) => (
            <div
              key={i}
              className="flex items-center gap-3 px-3 py-2.5 animate-pulse"
            >
              <div className="w-10 h-10 rounded-md bg-raised flex-shrink-0" />
              <div className="flex-1 space-y-2">
                <div className="h-3 bg-raised rounded w-3/4" />
                <div className="h-2 bg-raised/60 rounded w-1/2" />
              </div>
            </div>
          ))
        ) : error ? (
          <div className="flex flex-col items-center justify-center text-center px-4 py-10 gap-2">
            <AlertCircle className="w-5 h-5 text-danger" />
            <p className="text-xs text-danger">{error}</p>
          </div>
        ) : playlists.length === 0 ? (
          <div className="flex flex-col items-center justify-center text-center px-4 py-10 gap-2">
            <Music className="w-5 h-5 text-muted" />
            <p className="text-xs text-muted">No playlists yet.</p>
            <p className="text-[11px] text-muted">
              Sync to import your Spotify library.
            </p>
          </div>
        ) : filtered.length === 0 ? (
          <div className="text-center px-4 py-10">
            <p className="text-xs text-muted">
              No playlists match &ldquo;{query}&rdquo;.
            </p>
          </div>
        ) : (
          filtered.map((playlist) => {
            const isActive = activePlaylistId === playlist.id;
            return (
              <button
                key={playlist.id}
                onClick={() => setActivePlaylistId(playlist.id)}
                aria-current={isActive ? "true" : undefined}
                className={`w-full flex items-center gap-3 px-3 py-2.5 rounded-lg transition-colors text-left -outline-offset-2 cursor-pointer ${
                  isActive
                    ? "bg-accent/10 ring-1 ring-accent/20"
                    : "hover:bg-raised/60"
                }`}
              >
                {/* Cover art — real image if available, gradient fallback otherwise */}
                {playlist.cover_url ? (
                  // eslint-disable-next-line @next/next/no-img-element
                  <img
                    src={playlist.cover_url}
                    alt=""
                    className="w-10 h-10 rounded-md object-cover flex-shrink-0 shadow-lg"
                  />
                ) : (
                  <div
                    className={`w-10 h-10 rounded-md bg-gradient-to-br ${gradientFor(
                      playlist.id
                    )} flex-shrink-0 flex items-center justify-center shadow-lg`}
                  >
                    <Music className="w-4 h-4 text-white/80" />
                  </div>
                )}

                {/* Info */}
                <div className="flex-1 min-w-0">
                  <div className="flex items-center gap-1.5">
                    <p
                      className={`text-sm font-medium truncate transition-colors ${
                        isActive
                          ? "text-accent"
                          : "text-foreground"
                      }`}
                    >
                      {playlist.name}
                    </p>
                    <SpikeFlag playlistId={playlist.id} />
                  </div>
                  <p className="text-[11px] text-muted flex items-center gap-1.5 mt-0.5">
                    <span>{playlist.trackCount} tracks</span>
                    <span className="text-muted">·</span>
                    <Users className="w-3 h-3" />
                    <span>{formatCount(playlist.follower_count)}</span>
                  </p>
                </div>

                {/* Active indicator dot */}
                {isActive && (
                  <div className="w-1.5 h-1.5 rounded-full bg-accent flex-shrink-0 animate-pulse" />
                )}
              </button>
            );
          })
        )}
      </div>

      {/* Bottom of the app: who is behind it. */}
      <PoweredBy className="flex-shrink-0 border-t border-border px-3 py-2" />
    </div>
  );
}
