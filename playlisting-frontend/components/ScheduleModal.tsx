/**
 * ScheduleModal — "Remove later", opened from the clock on a track row.
 *
 * Creates a removal-only job: the track is already in the playlist and only has
 * to leave at the chosen time. A track can have one pending removal, so if there
 * is one already the dialog changes its time instead of adding a second.
 */

"use client";

import { useEffect, useState } from "react";
import RemovalTimeDialog from "@/components/RemovalTimeDialog";
import { useToast } from "@/components/ui/Toast";
import { formatDateTime } from "@/utils/jobDisplay";
import {
  canChangeRemoveAt,
  createRemoval,
  fetchPendingRemoval,
  PlacementError,
  setJobRemoveAt,
  type PlacementJob,
} from "@/utils/placements";
import type { Track } from "@/types/db";

interface Props {
  playlistId: string;
  track: Track;
  onClose: () => void;
  /** Called after a save, so the caller can refresh what it shows. */
  onDone: () => void;
}

export default function ScheduleModal({
  playlistId,
  track,
  onClose,
  onDone,
}: Props) {
  const { toast } = useToast();
  const [existing, setExisting] = useState<PlacementJob | null>(null);
  const [checking, setChecking] = useState(true);
  const [error, setError] = useState<string | null>(null);

  useEffect(() => {
    let cancelled = false;
    fetchPendingRemoval(playlistId, track.id)
      .then((job) => {
        if (!cancelled) setExisting(job);
      })
      // Not worth stopping for: the server refuses a second removal and hands
      // back the first one, which save() below turns into the same "change" mode.
      .catch(() => {})
      .finally(() => {
        if (!cancelled) setChecking(false);
      });
    return () => {
      cancelled = true;
    };
  }, [playlistId, track.id]);

  async function save(removeAt: string) {
    setError(null);
    try {
      if (existing) await setJobRemoveAt(existing.id, removeAt);
      else await createRemoval(playlistId, track.id, removeAt);
    } catch (err) {
      await explain(err);
      return;
    }
    // Close first, on purpose, and confirm in a toast. The refresh that follows
    // re-renders the tracklist, so nothing important may depend on this dialog.
    onClose();
    toast({
      title: existing ? "Removal time changed" : "Removal scheduled",
      description: `${track.title} leaves ${formatDateTime(removeAt)}`,
      tone: "success",
    });
    onDone();
  }

  async function explain(err: unknown) {
    const message = err instanceof Error ? err.message : "Could not save. Try again.";
    if (!(err instanceof PlacementError) || err.status !== 409) {
      setError(message);
      return;
    }
    // 409: our picture was out of date. Look at the job as it is now.
    const job =
      err.job ??
      (await fetchPendingRemoval(playlistId, track.id).catch(() => null));
    if (job && canChangeRemoveAt(job)) {
      setExisting(job);
      setError(
        `This track is already set to leave ${
          job.remove_at ? formatDateTime(job.remove_at) : "later"
        }. Press Change time to use your new time instead.`
      );
    } else {
      setExisting(null);
      setError(job ? "This track is being removed right now." : message);
    }
  }

  return (
    <RemovalTimeDialog
      title={existing ? "Change removal time" : "Remove later"}
      track={track}
      currentRemoveAt={existing?.remove_at}
      checking={checking}
      notice={
        existing?.remove_at && !error
          ? `Currently set to leave ${formatDateTime(existing.remove_at)}.`
          : null
      }
      error={error}
      submitLabel={existing ? "Change time" : "Schedule removal"}
      onClose={onClose}
      onSubmit={save}
    />
  );
}
