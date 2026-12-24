/**
 * PlaylistStats — one playlist's growth numbers as tiles, plus its spike banner.
 */

"use client";

import { useState } from "react";
import { Flag, X } from "lucide-react";
import SignedNumber from "@/components/insights/SignedNumber";
import type { PlaylistInsights } from "@/stores/insightsStore";
import { MIN_HISTORY_DAYS, type Spike } from "@/utils/insights";
import { relativeTime } from "@/utils/format";
import { describeDay, formatDay } from "@/utils/insightsFormat";

function Tile({
  label,
  hint,
  className = "",
  children,
}: {
  label: string;
  hint?: string;
  className?: string;
  children: React.ReactNode;
}) {
  return (
    <div className={`rounded-xl border border-border bg-surface px-4 py-3 ${className}`}>
      <dt className="text-xs text-muted">{label}</dt>
      <dd className="mt-1 text-lg font-semibold">{children}</dd>
      {hint && <dd className="mt-0.5 text-[11px] text-muted">{hint}</dd>}
    </div>
  );
}

const GRID = "grid grid-cols-2 gap-3 @lg:grid-cols-3";

export function StatTiles({ playlist: p }: { playlist: PlaylistInsights }) {
  if (p.followers === null) {
    return (
      <p className="rounded-xl border border-dashed border-border px-4 py-6 text-center text-xs text-muted">
        No recent follower readings. The next sync records one.
      </p>
    );
  }

  return (
    <dl className={GRID}>
      <Tile
        label="Followers"
        hint={p.lastReadAt ? `Updated ${relativeTime(p.lastReadAt)}` : undefined}
      >
        {p.followers.toLocaleString()}
      </Tile>
      <Tile label="Change, 30 days">
        <SignedNumber value={p.change30 ?? 0} />
      </Tile>
      <Tile label="Days tracked" className="col-span-full @lg:col-span-1">
        {p.daysTracked.toLocaleString()}
      </Tile>

      {p.collecting ? (
        <Tile
          label="Averages and growth"
          hint={`These appear after ${MIN_HISTORY_DAYS} days of readings.`}
          className="col-span-full"
        >
          Collecting data: {p.daysTracked} of {MIN_HISTORY_DAYS} days
        </Tile>
      ) : (
        <>
          <Tile label="Avg per day, 7 days">
            <SignedNumber value={p.avg7 ?? 0} digits={1} />
          </Tile>
          <Tile label="Avg per day, 30 days">
            <SignedNumber value={p.avg30 ?? 0} digits={1} />
          </Tile>
          <Tile label="Growth, 7 days" className="col-span-full @lg:col-span-1">
            {p.growth7Pct === null ? (
              <span className="text-sm font-normal text-muted">
                Not available, started from 0
              </span>
            ) : (
              <SignedNumber value={p.growth7Pct} digits={2} suffix="%" />
            )}
          </Tile>
        </>
      )}
    </dl>
  );
}

export function StatTilesSkeleton() {
  return (
    <div className={GRID} aria-hidden>
      {Array.from({ length: 6 }, (_, i) => (
        <div key={i} className="h-[84px] rounded-xl bg-raised/50 animate-pulse" />
      ))}
    </div>
  );
}

// Dismissed spikes live in sessionStorage: gone for this visit, back in a new
// one. The date is part of the key, so a later spike shows again.
const dismissKey = (playlistId: string, spike: Spike) =>
  `spike-dismissed:${playlistId}:${spike.date}`;

function wasDismissed(key: string): boolean {
  try {
    return sessionStorage.getItem(key) !== null;
  } catch {
    return false; // storage can be blocked; showing the banner is fine
  }
}

interface SpikeBannerProps {
  playlistId: string;
  spike: Spike;
  /** Runs after dismissing, so the panel can move focus somewhere sensible. */
  onDismiss: () => void;
}

/** Give it a `key` per playlist and date, so each spike starts undismissed. */
export function SpikeBanner({ playlistId, spike, onDismiss }: SpikeBannerProps) {
  const key = dismissKey(playlistId, spike);
  const [dismissed, setDismissed] = useState(() => wasDismissed(key));
  if (dismissed) return null;

  const when = describeDay(spike.date);
  const usual = spike.baseline.toLocaleString(undefined, {
    maximumFractionDigits: 1,
  });

  return (
    <div className="flex items-start gap-3 rounded-xl border border-warning/30 bg-warning/10 px-4 py-3">
      <Flag className="mt-0.5 w-4 h-4 flex-shrink-0 text-warning" aria-hidden />
      <div className="min-w-0 flex-1">
        <p className="text-sm font-semibold">
          Follower spike {when}
        </p>
        <p className="mt-0.5 text-xs">
          Gained {spike.gain.toLocaleString()} followers {when} ({formatDay(spike.date)},
          UTC). The 7 days before averaged {usual} a day.
        </p>
      </div>
      <button
        type="button"
        aria-label="Dismiss spike alert"
        onClick={() => {
          try {
            sessionStorage.setItem(key, "1");
          } catch {
            // Still hidden until the tab is reopened.
          }
          setDismissed(true);
          onDismiss();
        }}
        className="-m-1.5 flex-shrink-0 rounded-md p-1.5 transition-colors hover:bg-warning/15 cursor-pointer"
      >
        <X className="w-4 h-4" aria-hidden />
      </button>
    </div>
  );
}
