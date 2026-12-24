/**
 * AddTrackSearch — "＋ Add tracks" popover for the tracklist header.
 *
 * Search by name or paste a link, then pick a result to add it to the end of the
 * playlist right away. The list stays open, so several tracks can be added in a
 * row. Each add bumps dataVersion, which makes the tracklist re-fetch.
 */

"use client";

import { useEffect, useId, useRef, useState } from "react";
import { Plus, X, Loader2, Check } from "lucide-react";
import { TrackSearch } from "@/components/TrackPicker";
import { addTrack } from "@/utils/actions";
import { useUIStore } from "@/stores/uiStore";
import type { SearchTrack } from "@/types/db";

export default function AddTrackSearch({ playlistId }: { playlistId: string }) {
  const [open, setOpen] = useState(false);
  const buttonRef = useRef<HTMLButtonElement>(null);
  const returnFocus = useRef(false);

  // The button is replaced by the popover, so focus is handed back by hand.
  useEffect(() => {
    if (open || !returnFocus.current) return;
    returnFocus.current = false;
    buttonRef.current?.focus();
  }, [open]);

  if (open) {
    return (
      <AddTrackPopover
        playlistId={playlistId}
        onClose={() => {
          returnFocus.current = true;
          setOpen(false);
        }}
      />
    );
  }

  return (
    <button
      ref={buttonRef}
      onClick={() => setOpen(true)}
      className="flex items-center gap-1.5 text-xs font-medium px-2.5 py-1.5 rounded-lg bg-accent/10 text-accent hover:bg-accent/15 transition-colors cursor-pointer flex-shrink-0"
    >
      <Plus className="w-3.5 h-3.5" />
      Add tracks
    </button>
  );
}

/** Mounted only while open, so closing it is all it takes to reset it. */
function AddTrackPopover({
  playlistId,
  onClose,
}: {
  playlistId: string;
  onClose: () => void;
}) {
  const bumpDataVersion = useUIStore((s) => s.bumpDataVersion);
  const inputId = useId();
  const [addingId, setAddingId] = useState<string | null>(null);
  const [addedIds, setAddedIds] = useState<Set<string>>(new Set());
  const [error, setError] = useState<string | null>(null);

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

  return (
    <div
      className="relative flex-shrink-0"
      onKeyDown={(e) => {
        if (e.key === "Escape") onClose();
      }}
    >
      {/* Backdrop to close on outside click */}
      <div className="fixed inset-0 z-10" onClick={onClose} />

      <div className="relative z-20 w-80">
        <label htmlFor={inputId} className="sr-only">
          Add a track to this playlist
        </label>
        <TrackSearch
          inputId={inputId}
          autoFocus
          compact
          onPick={handleAdd}
          notice={error}
          // One at a time, and never the same track twice by accident.
          isDisabled={(track) => addingId !== null || addedIds.has(track.id)}
          renderStatus={(track) =>
            addingId === track.id ? (
              <Loader2
                className="h-4 w-4 flex-shrink-0 animate-spin text-accent"
                aria-label="Adding"
              />
            ) : addedIds.has(track.id) ? (
              <Check className="h-4 w-4 flex-shrink-0 text-accent" aria-label="Added" />
            ) : (
              <Plus className="h-4 w-4 flex-shrink-0 text-muted" aria-hidden />
            )
          }
          trailing={
            <button
              onClick={onClose}
              aria-label="Close search"
              className="rounded-md p-1.5 text-muted transition-colors hover:bg-raised hover:text-foreground cursor-pointer"
            >
              <X className="h-3.5 w-3.5" aria-hidden />
            </button>
          }
        />
      </div>
    </div>
  );
}
