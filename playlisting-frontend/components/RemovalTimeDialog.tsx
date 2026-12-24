/**
 * RemovalTimeDialog — pick when a track leaves a playlist.
 *
 * Only the form: quick choices, a date-time field, and one sentence that says
 * the result in full. Two callers decide what saving means: ScheduleModal (a new
 * removal, from the Tracks tab) and SchedulesPanel (changing an existing job).
 */

"use client";

import { useState } from "react";
import { AlertCircle, Clock, Loader2, Music2 } from "lucide-react";
import Dialog from "@/components/ui/Dialog";
import {
  formatDateTime,
  isPast,
  localInputToIso,
  timeUntil,
  toLocalInput,
} from "@/utils/jobDisplay";
import type { Track } from "@/types/db";

const QUICK_DAYS = [7, 14, 30];

function daysAfter(from: Date, days: number): string {
  const date = new Date(from);
  // By calendar day, not by 24 hours: 2 PM stays 2 PM across a clock change.
  date.setDate(date.getDate() + days);
  return toLocalInput(date);
}

interface Props {
  title: string;
  track: Pick<Track, "title" | "artist_name" | "album_art_url">;
  /** Second line under the track, e.g. the playlist name. */
  context?: string;
  /** Current removal time (ISO). Without one the field starts 7 days ahead. */
  currentRemoveAt?: string | null;
  /** Set when the track is still to be added: quick choices count from here. */
  addAt?: string;
  notice?: string | null;
  error?: string | null;
  /** Something is still being looked up, so saving has to wait. */
  checking?: boolean;
  submitLabel: string;
  onClose: () => void;
  /** Receives an ISO date-time with the user's UTC offset. */
  onSubmit: (removeAt: string) => Promise<void>;
}

export default function RemovalTimeDialog({
  title,
  track,
  context,
  currentRemoveAt,
  addAt,
  notice,
  error,
  checking = false,
  submitLabel,
  onClose,
  onSubmit,
}: Props) {
  // "From" is fixed when the dialog opens, so a quick choice stays selected
  // instead of drifting as minutes pass.
  const [openedAt] = useState(() => new Date());
  const [picked, setPicked] = useState<string | null>(null);
  const [saving, setSaving] = useState(false);
  const [invalid, setInvalid] = useState<string | null>(null);

  const from = addAt ? new Date(addAt) : openedAt;
  // Derived, not copied into state: when the lookup finds an existing time it
  // fills the field by itself, but never over something the user already chose.
  const value =
    picked ??
    (currentRemoveAt
      ? toLocalInput(new Date(currentRemoveAt))
      : daysAfter(from, QUICK_DAYS[0]));
  const iso = localInputToIso(value);

  async function submit(e: React.FormEvent) {
    e.preventDefault();
    if (saving || checking) return;
    if (!iso) {
      setInvalid("Enter a date and time.");
      return;
    }
    if (isPast(iso)) {
      setInvalid("Pick a time in the future.");
      return;
    }
    if (addAt && new Date(iso).getTime() < from.getTime() + 60_000) {
      setInvalid(`Pick a time after the track is added (${formatDateTime(addAt)}).`);
      return;
    }
    setInvalid(null);
    // Pin what is on screen: if saving fails and the caller hands us a newly
    // found job, the field must keep the time the user asked for.
    setPicked(value);
    setSaving(true);
    try {
      await onSubmit(iso);
    } finally {
      setSaving(false);
    }
  }

  function pick(next: string) {
    setPicked(next);
    setInvalid(null);
  }

  const problem = invalid ?? error;

  return (
    <Dialog
      open
      onClose={onClose}
      title={title}
      icon={<Clock className="w-4 h-4 text-muted" aria-hidden />}
      footer={
        <div className="flex justify-end gap-2">
          <button
            type="button"
            onClick={onClose}
            className="rounded-lg bg-raised px-4 py-2 text-sm text-foreground transition-colors hover:bg-raised-hover cursor-pointer"
          >
            Close
          </button>
          <button
            type="submit"
            form="removal-time-form"
            // aria-disabled keeps keyboard focus on the button while it works.
            aria-disabled={saving || checking}
            className="flex items-center gap-1.5 rounded-lg bg-accent px-4 py-2 text-sm font-medium text-on-solid transition-colors hover:bg-accent-hover cursor-pointer aria-disabled:cursor-default aria-disabled:opacity-60"
          >
            {(saving || checking) && (
              <Loader2 className="w-4 h-4 animate-spin" aria-hidden />
            )}
            {saving ? "Saving" : checking ? "Checking" : submitLabel}
          </button>
        </div>
      }
    >
      <form id="removal-time-form" onSubmit={submit} noValidate>
        <div className="mb-5 flex items-center gap-3">
          <Artwork url={track.album_art_url} />
          <div className="min-w-0">
            <p className="truncate text-sm font-medium">{track.title}</p>
            <p className="truncate text-xs text-muted">
              {[track.artist_name, context].filter(Boolean).join(" · ")}
            </p>
          </div>
        </div>

        {notice && <p className="mb-4 text-xs text-muted">{notice}</p>}

        <p id="removal-quick" className="mb-1.5 text-xs font-medium text-muted">
          {addAt ? "Counted from when it is added" : "Counted from now"}
        </p>
        <div
          role="group"
          aria-labelledby="removal-quick"
          className="mb-4 grid grid-cols-3 gap-2"
        >
          {QUICK_DAYS.map((days) => {
            const choice = daysAfter(from, days);
            const selected = choice === value;
            return (
              <button
                key={days}
                type="button"
                aria-pressed={selected}
                onClick={() => pick(choice)}
                className={`rounded-lg border px-2 py-2 text-sm font-medium transition-colors cursor-pointer ${
                  selected
                    ? "border-accent bg-accent/10 text-accent"
                    : "border-border-strong text-foreground hover:bg-raised"
                }`}
              >
                {days} days
              </button>
            );
          })}
        </div>

        <label
          htmlFor="removal-time"
          className="mb-1.5 block text-xs font-medium text-muted"
        >
          Or pick a date and time
        </label>
        <input
          id="removal-time"
          type="datetime-local"
          value={value}
          min={toLocalInput(from)}
          onChange={(e) => pick(e.target.value)}
          aria-invalid={invalid ? true : undefined}
          aria-describedby="removal-time-result"
          className="w-full rounded-lg border border-border-strong bg-background px-3 py-2 text-sm text-foreground focus-visible:border-accent focus-visible:outline-offset-0"
        />

        <div id="removal-time-result" className="mt-3 text-xs">
          {problem ? (
            <p role="alert" className="flex items-start gap-1.5 text-danger">
              <AlertCircle className="mt-px w-3.5 h-3.5 flex-shrink-0" aria-hidden />
              {problem}
            </p>
          ) : (
            iso && (
              <p className="text-muted">
                Leaves the playlist{" "}
                <span className="font-medium text-foreground">
                  {formatDateTime(iso, openedAt.getTime())}
                </span>{" "}
                your time, {timeUntil(iso, openedAt.getTime())}.
              </p>
            )
          )}
        </div>
      </form>
    </Dialog>
  );
}

/** Album art, or a quiet placeholder of the same size so rows never shift. */
export function Artwork({ url }: { url: string | null }) {
  return url ? (
    // eslint-disable-next-line @next/next/no-img-element
    <img
      src={url}
      alt=""
      loading="lazy"
      className="h-10 w-10 flex-shrink-0 rounded object-cover"
    />
  ) : (
    <div className="flex h-10 w-10 flex-shrink-0 items-center justify-center rounded bg-raised">
      <Music2 className="w-4 h-4 text-muted" aria-hidden />
    </div>
  );
}
