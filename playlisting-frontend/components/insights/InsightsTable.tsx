/**
 * InsightsTable — every playlist's growth numbers, sortable by column.
 *
 * Starts with spikes first, then the biggest playlists. The table scrolls
 * inside its own box when the pane is narrow; the name column stays in view.
 */

"use client";

import { useMemo, useState } from "react";
import { ArrowDown, ArrowUp, Flag } from "lucide-react";
import StatusBadge from "@/components/ui/StatusBadge";
import SignedNumber from "@/components/insights/SignedNumber";
import type { PlaylistInsights } from "@/stores/insightsStore";
import { MIN_HISTORY_DAYS } from "@/utils/insights";
import { describeDay } from "@/utils/insightsFormat";

type SortKey =
  | "name"
  | "spike"
  | "followers"
  | "avg7"
  | "avg30"
  | "growth7Pct"
  | "change30"
  | "daysTracked";

interface Sort {
  key: SortKey;
  descending: boolean;
}

// The three columns that need 7 days of readings sit together, so one
// "Collecting data" message can span them.
// `detail` is the second line of a header; it keeps the columns narrow.
const COLUMNS: { key: SortKey; label: string; detail?: string }[] = [
  { key: "name", label: "Playlist" },
  { key: "spike", label: "Spike" },
  { key: "followers", label: "Followers" },
  { key: "avg7", label: "Avg / day", detail: "7 days" },
  { key: "avg30", label: "Avg / day", detail: "30 days" },
  { key: "growth7Pct", label: "Growth", detail: "7 days" },
  { key: "change30", label: "Change", detail: "30 days" },
  { key: "daysTracked", label: "Days", detail: "tracked" },
];

function sortValue(p: PlaylistInsights, key: Exclude<SortKey, "name">) {
  return key === "spike" ? (p.spike ? 1 : 0) : p[key];
}

function comparePlaylists(
  a: PlaylistInsights,
  b: PlaylistInsights,
  { key, descending }: Sort
): number {
  const direction = descending ? -1 : 1;
  if (key === "name") return direction * a.name.localeCompare(b.name);

  const x = sortValue(a, key);
  const y = sortValue(b, key);
  if (x !== y) {
    // Unknown values go last in both directions; they are never the answer.
    if (x === null) return 1;
    if (y === null) return -1;
    return direction * (x - y);
  }
  return (b.followers ?? -1) - (a.followers ?? -1) || a.name.localeCompare(b.name);
}

/** The column is already called "Spike", so the badge only says when. */
function spikeLabel(date: string): string {
  const when = describeDay(date).replace(/^on /, "");
  return when[0].toUpperCase() + when.slice(1);
}

function NumberCell({ children }: { children: React.ReactNode }) {
  return <td className="px-2 py-2.5 text-right">{children}</td>;
}

const NO_VALUE = (
  <>
    <span aria-hidden className="text-muted">
      –
    </span>
    <span className="sr-only">Not available</span>
  </>
);

interface InsightsTableProps {
  playlists: PlaylistInsights[];
  onSelect: (playlistId: string) => void;
}

export default function InsightsTable({ playlists, onSelect }: InsightsTableProps) {
  const [sort, setSort] = useState<Sort>({ key: "spike", descending: true });

  const sorted = useMemo(
    () => [...playlists].sort((a, b) => comparePlaylists(a, b, sort)),
    [playlists, sort]
  );

  function sortBy(key: SortKey) {
    setSort((current) =>
      current.key === key
        ? { key, descending: !current.descending }
        : // First click: names A to Z, numbers from the largest.
          { key, descending: key !== "name" }
    );
  }

  return (
    // relative: keeps the visually hidden text inside this scroll box.
    <div className="relative overflow-x-auto rounded-xl border border-border bg-surface">
      <table className="w-full text-xs tabular-nums">
        <caption className="sr-only">
          Follower growth by playlist. Column headers sort the table.
        </caption>
        <thead>
          <tr className="border-b border-border">
            {COLUMNS.map(({ key, label, detail }) => {
              const active = sort.key === key;
              const isText = key === "name" || key === "spike";
              const Icon = sort.descending ? ArrowDown : ArrowUp;
              return (
                <th
                  key={key}
                  scope="col"
                  aria-sort={
                    active ? (sort.descending ? "descending" : "ascending") : undefined
                  }
                  className={`p-0 align-bottom font-medium ${
                    key === "name" ? "sticky left-0 z-10 bg-surface" : ""
                  }`}
                >
                  <button
                    type="button"
                    onClick={() => sortBy(key)}
                    className={`flex w-full items-end gap-1 whitespace-nowrap px-2 py-2.5 transition-colors hover:text-foreground -outline-offset-2 cursor-pointer ${
                      isText ? "text-left" : "justify-end text-right"
                    } ${active ? "text-foreground" : "text-muted"}`}
                  >
                    {/* Always takes up space, so sorting never shifts columns. */}
                    <Icon
                      className={`w-3 h-3 mb-0.5 flex-shrink-0 ${
                        isText ? "order-last" : ""
                      } ${active ? "" : "invisible"}`}
                      aria-hidden
                    />
                    <span>
                      {label}
                      {/* The space separates the two lines for screen readers. */}
                      {detail && <span className="block font-normal"> {detail}</span>}
                    </span>
                  </button>
                </th>
              );
            })}
          </tr>
        </thead>
        <tbody>
          {sorted.map((p) => (
            // The row is a larger mouse target. Keyboard and screen reader users
            // get the button in the first cell; its click bubbles up to here.
            <tr
              key={p.id}
              onClick={() => onSelect(p.id)}
              className="group border-b border-border last:border-b-0 transition-colors hover:bg-raised cursor-pointer"
            >
              <th
                scope="row"
                className="sticky left-0 z-10 bg-surface p-0 text-left font-medium transition-colors group-hover:bg-raised"
              >
                <button
                  type="button"
                  title={p.name}
                  className="block w-full min-w-28 max-w-36 @4xl:max-w-64 truncate px-2 py-2.5 text-left -outline-offset-2 cursor-pointer"
                >
                  {p.name}
                </button>
              </th>
              <td className="px-2 py-2.5">
                {p.spike && (
                  <StatusBadge
                    label={spikeLabel(p.spike.date)}
                    tone="warning"
                    icon={Flag}
                  />
                )}
              </td>
              {p.followers === null ? (
                <td colSpan={5} className="px-2 py-2.5 text-right text-muted">
                  No recent readings
                </td>
              ) : (
                <>
                  <NumberCell>{p.followers.toLocaleString()}</NumberCell>
                  {p.collecting ? (
                    <td
                      colSpan={3}
                      className="whitespace-nowrap px-2 py-2.5 text-right text-muted"
                    >
                      Collecting data: {p.daysTracked} of {MIN_HISTORY_DAYS} days
                    </td>
                  ) : (
                    <>
                      <NumberCell>
                        {p.avg7 === null ? (
                          NO_VALUE
                        ) : (
                          <SignedNumber value={p.avg7} digits={1} />
                        )}
                      </NumberCell>
                      <NumberCell>
                        {p.avg30 === null ? (
                          NO_VALUE
                        ) : (
                          <SignedNumber value={p.avg30} digits={1} />
                        )}
                      </NumberCell>
                      <NumberCell>
                        {p.growth7Pct === null ? (
                          NO_VALUE
                        ) : (
                          <SignedNumber value={p.growth7Pct} digits={2} suffix="%" />
                        )}
                      </NumberCell>
                    </>
                  )}
                  <NumberCell>
                    {p.change30 === null ? (
                      NO_VALUE
                    ) : (
                      <SignedNumber value={p.change30} />
                    )}
                  </NumberCell>
                </>
              )}
              <NumberCell>{p.daysTracked.toLocaleString()}</NumberCell>
            </tr>
          ))}
        </tbody>
      </table>
    </div>
  );
}
