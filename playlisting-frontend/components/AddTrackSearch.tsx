/**
 * AddTrackSearch — "＋ Add tracks" popover for the tracklist header.
 *
 * Debounced Spotify search → click a result to add it (appends to the playlist).
 * On success it bumps dataVersion so the tracklist re-fetches and shows the add.
 * Self-contained: uses the same searchTracks/addTrack primitives the AI will use.
 */

"use client";

import { useEffect, useState } from "react";
import { Plus, Search, X, Loader2, Check } from "lucide-react";
import { searchTracks, addTrack } from "@/utils/actions";
import { useUIStore } from "@/stores/uiStore";
import type { SearchTrack } from "@/types/db";

export default function AddTrackSearch({ playlistId }: { playlistId: string }) {
  const bumpDataVersion = useUIStore((s) => s.bumpDataVersion);

  const [open, setOpen] = useState(false);
  const [query, setQuery] = useState("");
  const [results, setResults] = useState<SearchTrack[]>([]);
  const [searching, setSearching] = useState(false);
  const [addingId, setAddingId] = useState<string | null>(null);
  const [addedIds, setAddedIds] = useState<Set<string>>(new Set());
  const [error, setError] = useState<string | null>(null);

  // Debounced search whenever the query changes.
  useEffect(() => {
    if (!open) return;
    const q = query.trim();
    if (!q) {
      setResults([]);
      setSearching(false);
      return;
    }
    setSearching(true);
    setError(null);
    const timer = setTimeout(() => {
      let cancelled = false;
      searchTracks(q)
        .then((r) => !cancelled && setResults(r))
        .catch((e) => !cancelled && setError(e?.message ?? "Search failed"))
        .finally(() => !cancelled && setSearching(false));
      return () => {
        cancelled = true;
      };
    }, 300);
    return () => clearTimeout(timer);
  }, [query, open]);

  function close() {
    setOpen(false);
    setQuery("");
    setResults([]);
    setError(null);
    setAddedIds(new Set());
  }

  async function handleAdd(track: SearchTrack) {
    setAddingId(track.id);
    setError(null);
    try {
      await addTrack(playlistId, track);
      setAddedIds((prev) => new Set(prev).add(track.id));
      bumpDataVersion(); // tracklist re-fetches and shows the new track
    } catch (e) {
      setError(e instanceof Error ? e.message : "Add failed");
    } finally {
      setAddingId(null);
    }
  }

  if (!open) {
    return (
      <button
        onClick={() => setOpen(true)}
        className="flex items-center gap-1.5 text-xs font-medium px-2.5 py-1.5 rounded-lg bg-emerald-500/10 text-emerald-400 hover:bg-emerald-500/15 transition-colors cursor-pointer flex-shrink-0"
      >
        <Plus className="w-3.5 h-3.5" />
        Add tracks
      </button>
    );
  }

  return (
    <div className="relative flex-shrink-0">
      {/* Backdrop to close on outside click */}
      <div className="fixed inset-0 z-10" onClick={close} />

      <div className="relative z-20 w-80">
        {/* Search input */}
        <div className="relative">
          <Search className="absolute left-2.5 top-1/2 -translate-y-1/2 w-3.5 h-3.5 text-zinc-600" />
          <input
            autoFocus
            type="text"
            value={query}
            onChange={(e) => setQuery(e.target.value)}
            placeholder="Search Spotify for a track..."
            className="w-full bg-zinc-900 border border-zinc-700 rounded-lg pl-8 pr-8 py-2 text-sm text-zinc-200 placeholder:text-zinc-600 focus:outline-none focus:border-emerald-500/50 focus:ring-1 focus:ring-emerald-500/20"
          />
          <button
            onClick={close}
            className="absolute right-2 top-1/2 -translate-y-1/2 text-zinc-500 hover:text-zinc-300 cursor-pointer"
          >
            <X className="w-3.5 h-3.5" />
          </button>
        </div>

        {/* Results dropdown */}
        {(searching || results.length > 0 || error) && (
          <div className="absolute right-0 mt-1.5 w-full max-h-80 overflow-y-auto rounded-lg bg-zinc-900 border border-zinc-800 shadow-2xl shadow-black/40 p-1">
            {error && (
              <p className="text-xs text-red-400 px-2 py-2">{error}</p>
            )}
            {searching && (
              <div className="flex items-center gap-2 px-2 py-2 text-xs text-zinc-500">
                <Loader2 className="w-3.5 h-3.5 animate-spin" /> Searching…
              </div>
            )}
            {!searching &&
              results.map((track) => {
                const added = addedIds.has(track.id);
                return (
                  <div
                    key={track.id}
                    className="flex items-center gap-2.5 px-2 py-1.5 rounded-md hover:bg-zinc-800/60 group"
                  >
                    {track.album_art_url ? (
                      // eslint-disable-next-line @next/next/no-img-element
                      <img
                        src={track.album_art_url}
                        alt=""
                        className="w-8 h-8 rounded object-cover flex-shrink-0"
                      />
                    ) : (
                      <div className="w-8 h-8 rounded bg-zinc-800 flex-shrink-0" />
                    )}
                    <div className="flex-1 min-w-0">
                      <p className="text-sm text-zinc-200 truncate">
                        {track.title}
                      </p>
                      <p className="text-[11px] text-zinc-500 truncate">
                        {track.artist_name}
                      </p>
                    </div>
                    <button
                      onClick={() => handleAdd(track)}
                      disabled={added || addingId === track.id}
                      title={added ? "Added" : "Add to playlist"}
                      className="flex-shrink-0 text-zinc-500 hover:text-emerald-400 disabled:text-emerald-500 cursor-pointer disabled:cursor-default"
                    >
                      {addingId === track.id ? (
                        <Loader2 className="w-4 h-4 animate-spin" />
                      ) : added ? (
                        <Check className="w-4 h-4" />
                      ) : (
                        <Plus className="w-4 h-4" />
                      )}
                    </button>
                  </div>
                );
              })}
          </div>
        )}
      </div>
    </div>
  );
}
