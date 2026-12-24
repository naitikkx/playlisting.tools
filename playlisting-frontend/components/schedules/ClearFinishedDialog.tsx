/**
 * ClearFinishedDialog — shows exactly what will leave the list before it does.
 *
 * Removed and Cancelled jobs are done with, so they are the default. Jobs that
 * need attention are finished too, but clearing them hides a problem the user may
 * not have read yet, so that takes a deliberate tick.
 */

"use client";

import { useState } from "react";
import { Loader2 } from "lucide-react";
import Dialog from "@/components/ui/Dialog";
import { STATUS_LABELS } from "@/utils/jobDisplay";
import {
  ATTENTION_STATUSES,
  FINISHED_STATUSES,
  type JobStatus,
  type PlacementJob,
} from "@/utils/placements";

const DONE_STATUSES = FINISHED_STATUSES.filter(
  (status) => !ATTENTION_STATUSES.includes(status)
);

interface Props {
  jobs: PlacementJob[];
  /** "all playlists" or "this playlist", for the description. */
  scopeLabel: string;
  onClose: () => void;
  onClear: (statuses: JobStatus[]) => Promise<void>;
}

export default function ClearFinishedDialog({
  jobs,
  scopeLabel,
  onClose,
  onClear,
}: Props) {
  const [includeAttention, setIncludeAttention] = useState(false);
  const [clearing, setClearing] = useState(false);

  const count = (statuses: JobStatus[]) =>
    jobs.filter((job) => statuses.includes(job.status)).length;
  const attentionCount = count(ATTENTION_STATUSES);
  const statuses = includeAttention ? FINISHED_STATUSES : DONE_STATUSES;
  const total = count(statuses);
  const present = (list: JobStatus[]) => list.filter((status) => count([status]) > 0);

  async function clear() {
    if (clearing || total === 0) return;
    setClearing(true);
    try {
      await onClear(statuses);
    } finally {
      setClearing(false);
    }
  }

  return (
    <Dialog
      open
      onClose={onClose}
      title="Clear finished jobs"
      description={`Tidies the list for ${scopeLabel}. Your playlists are not changed.`}
      footer={
        <div className="flex justify-end gap-2">
          <button
            type="button"
            onClick={onClose}
            className="rounded-lg bg-raised px-4 py-2 text-sm text-foreground transition-colors hover:bg-raised-hover cursor-pointer"
          >
            Keep
          </button>
          <button
            type="button"
            onClick={clear}
            aria-disabled={clearing || total === 0}
            className="flex items-center gap-1.5 rounded-lg bg-accent px-4 py-2 text-sm font-medium text-on-solid transition-colors hover:bg-accent-hover cursor-pointer aria-disabled:cursor-default aria-disabled:opacity-60"
          >
            {clearing && <Loader2 className="w-4 h-4 animate-spin" aria-hidden />}
            {total === 0 ? "Clear" : `Clear ${total} ${total === 1 ? "job" : "jobs"}`}
          </button>
        </div>
      }
    >
      {present(DONE_STATUSES).length > 0 ? (
        <ul className="space-y-1.5 text-sm">
          {present(DONE_STATUSES).map((status) => (
            <li key={status} className="flex justify-between gap-4">
              <span>{STATUS_LABELS[status]}</span>
              <span className="tabular-nums text-muted">{count([status])}</span>
            </li>
          ))}
        </ul>
      ) : (
        <p className="text-sm text-muted">
          Only jobs that need attention are left. Tick the box to clear them.
        </p>
      )}

      {attentionCount > 0 && (
        <label className="mt-4 flex items-start gap-2.5 border-t border-border pt-4 text-sm cursor-pointer">
          <input
            type="checkbox"
            checked={includeAttention}
            onChange={(e) => setIncludeAttention(e.target.checked)}
            className="mt-0.5 h-4 w-4 flex-shrink-0 accent-accent cursor-pointer"
          />
          <span>
            Also clear the {attentionCount} that{" "}
            {attentionCount === 1 ? "needs" : "need"} attention
            <span className="mt-0.5 block text-xs text-muted">
              {present(ATTENTION_STATUSES)
                .map((status) => `${STATUS_LABELS[status]}: ${count([status])}`)
                .join(", ")}
            </span>
          </span>
        </label>
      )}
    </Dialog>
  );
}
