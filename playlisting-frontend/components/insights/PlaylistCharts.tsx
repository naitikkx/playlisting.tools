/**
 * PlaylistCharts — follower and track charts (Recharts) for one playlist.
 *
 * Each chart has one y-axis. Two measures with different scales get two charts,
 * because on a shared plot their crossings look meaningful and are not.
 */

"use client";

import { useEffect, useMemo, useState } from "react";
import {
  Bar,
  BarChart,
  Brush,
  CartesianGrid,
  Legend,
  ReferenceLine,
  ResponsiveContainer,
  Tooltip,
  XAxis,
  YAxis,
} from "recharts";
import { formatSigned } from "@/components/insights/SignedNumber";
import LoadError from "@/components/insights/LoadError";
import { useUIStore } from "@/stores/uiStore";
import {
  dailyFollowerChanges,
  monthlyTurnover,
  topArtists,
  trackAgeBins,
  type DailyChange,
} from "@/utils/chartData";
import { formatDay, formatMonth } from "@/utils/insightsFormat";
import { fetchChartRows, type ChartRows } from "@/utils/supabase/insightQueries";

// ── Shared chart styling ──

const TICK = { fill: "var(--chart-axis)", fontSize: 11 };
const GRID = <CartesianGrid stroke="var(--chart-grid)" vertical={false} />;
const MARGIN = { top: 6, right: 8, bottom: 0, left: 0 };
const X_AXIS = {
  tick: TICK,
  axisLine: { stroke: "var(--chart-grid)" },
  tickLine: false,
  minTickGap: 12,
};
const Y_AXIS = {
  tick: TICK,
  axisLine: false,
  tickLine: false,
  allowDecimals: false,
  width: "auto" as const,
};
const TOOLTIP = {
  contentStyle: {
    background: "var(--surface)",
    border: "1px solid var(--border)",
    borderRadius: 8,
    fontSize: 12,
  },
  labelStyle: { color: "var(--muted)" },
  itemStyle: { color: "var(--foreground)" },
  cursor: { fill: "var(--chart-cursor)" },
};
const BRUSH = {
  height: 20,
  stroke: "var(--border-strong)",
  fill: "var(--background)",
  travellerWidth: 8,
};
const MAX_BAR = 24;

// What the time charts open on; the slider under them reaches the rest.
const DAYS_SHOWN = 30;
const MONTHS_SHOWN = 12;

const number = (value: unknown) => Number(value).toLocaleString();

// ── Data ──

/**
 * Loads one playlist's chart data. The result remembers which playlist it is
 * for, so "loading" is worked out while rendering ("do I hold this playlist's
 * data?") instead of being switched on and off inside the effect.
 */
function useChartData(playlistId: string) {
  const dataVersion = useUIStore((s) => s.dataVersion);
  const [attempt, setAttempt] = useState(0);
  const [result, setResult] = useState<{
    playlistId: string;
    data: ChartRows | null;
    error: string | null;
  } | null>(null);

  useEffect(() => {
    let cancelled = false;
    fetchChartRows(playlistId)
      .then((data) => {
        if (!cancelled) setResult({ playlistId, data, error: null });
      })
      .catch((e) => {
        if (cancelled) return;
        setResult((previous) => ({
          playlistId,
          // A failed refresh keeps the charts that are already on screen.
          data: previous?.playlistId === playlistId ? previous.data : null,
          error: e?.message || "Unknown error",
        }));
      });
    return () => {
      cancelled = true;
    };
  }, [playlistId, dataVersion, attempt]);

  const current = result?.playlistId === playlistId ? result : null;
  return {
    data: current?.data ?? null,
    error: current?.error ?? null,
    retry: () => {
      setResult((r) => r && { ...r, error: null });
      setAttempt((n) => n + 1);
    },
  };
}

// ── Card around every chart ──

interface ChartCardProps {
  title: string;
  description: string;
  loading: boolean;
  /** Shown instead of the chart when there is nothing to plot. */
  empty: string | null;
  /** The same data as a table, for screen readers. */
  table: { columns: string[]; rows: (string | number)[][] };
  className?: string;
  children: React.ReactNode;
}

function ChartCard({
  title,
  description,
  loading,
  empty,
  table,
  className = "",
  children,
}: ChartCardProps) {
  return (
    <section
      className={`relative min-w-0 rounded-xl border border-border bg-surface p-4 ${className}`}
    >
      <h3 className="text-sm font-semibold">{title}</h3>
      <p className="mt-0.5 mb-3 text-xs text-muted">{description}</p>
      {loading ? (
        <div className="h-56 rounded-lg bg-raised/50 animate-pulse" />
      ) : empty ? (
        <p className="flex h-56 items-center justify-center rounded-lg border border-dashed border-border px-6 text-center text-xs text-muted">
          {empty}
        </p>
      ) : (
        <>
          <div className="h-56">
            <ResponsiveContainer width="100%" height="100%">
              {children}
            </ResponsiveContainer>
          </div>
          <div className="sr-only">
            <table>
              <caption>{title}</caption>
              <thead>
                <tr>
                  {table.columns.map((c) => (
                    <th key={c} scope="col">
                      {c}
                    </th>
                  ))}
                </tr>
              </thead>
              <tbody>
                {table.rows.map((row, i) => (
                  <tr key={i}>
                    {row.map((cell, j) => (
                      <td key={j}>{cell}</td>
                    ))}
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        </>
      )}
    </section>
  );
}

// ── Charts ──

function changeText({ change, partial }: DailyChange): string {
  if (change === null) return "No reading for this day or the day before";
  return `${formatSigned(change)} followers${partial ? " so far" : ""}`;
}

/** Recharts skips empty values in its own tooltip; a gap needs explaining. */
function DailyTooltip({
  active,
  payload,
}: {
  active?: boolean;
  payload?: readonly { payload?: DailyChange }[];
}) {
  const day = payload?.[0]?.payload;
  if (!active || !day) return null;
  return (
    <div className="rounded-lg border border-border bg-surface px-3 py-2 text-xs">
      <p className="text-muted">
        {formatDay(day.date, true)}
        {day.partial && " (today)"}
      </p>
      <p className="mt-1">{changeText(day)}</p>
    </div>
  );
}

/** Works out every chart's points from the raw rows. */
function buildCharts({ today, readings, events, tracks }: ChartRows) {
  const trackedSince = readings[0]?.date ?? null;
  return {
    trackedSince,
    daily: dailyFollowerChanges(readings, today),
    turnover: trackedSince ? monthlyTurnover(events, trackedSince, today) : [],
    ages: trackAgeBins(
      tracks.map((t) => t.addedAt),
      today
    ),
    artists: topArtists(tracks.map((t) => t.artists)),
  };
}

const NO_ROWS: ChartRows = { today: "", readings: [], events: [], tracks: [] };

export default function PlaylistCharts({ playlistId }: { playlistId: string }) {
  const { data, error, retry } = useChartData(playlistId);
  const loading = data === null;
  const { trackedSince, daily, turnover, ages, artists } = useMemo(
    () => buildCharts(data ?? NO_ROWS),
    [data]
  );

  if (error && !data) {
    return <LoadError title="Couldn't load the charts" detail={error} onRetry={retry} />;
  }

  // Each bar carries its own color. Recharts' <Cell> matches by position, and the
  // slider shifts positions, which would paint losses green and gains red.
  const dailyBars = daily.map((d) => ({
    ...d,
    fill: (d.change ?? 0) >= 0 ? "var(--chart-positive)" : "var(--chart-negative)",
    fillOpacity: d.partial ? 0.5 : 1,
  }));
  const hasGap = daily.some((d) => d.change === null);
  const hasToday = daily.some((d) => d.partial && d.change !== null);
  const dailyNotes = [
    "Followers gained or lost each day (UTC).",
    hasToday && "The faded bar is today so far.",
    hasGap && "Gaps are days without a reading.",
  ];

  return (
    <div className="grid gap-3 @2xl:grid-cols-2">
      {error && (
        <div className="@2xl:col-span-2">
          <LoadError
            compact
            title="Couldn't refresh the charts"
            detail={error}
            onRetry={retry}
          />
        </div>
      )}

      <ChartCard
        title="Daily follower change"
        description={dailyNotes.filter(Boolean).join(" ")}
        className="@2xl:col-span-2"
        loading={loading}
        empty={
          daily.every((d) => d.change === null)
            ? "Appears after two days in a row of readings."
            : null
        }
        table={{
          columns: ["Day", "Change"],
          rows: daily.map((d) => [formatDay(d.date, true), changeText(d)]),
        }}
      >
        <BarChart data={dailyBars} margin={MARGIN}>
          {GRID}
          <XAxis dataKey="date" tickFormatter={(day) => formatDay(day)} {...X_AXIS} />
          <YAxis {...Y_AXIS} tickFormatter={number} />
          <Tooltip
            cursor={TOOLTIP.cursor}
            filterNull={false}
            content={(props) => (
              <DailyTooltip active={props.active} payload={props.payload} />
            )}
          />
          <ReferenceLine y={0} stroke="var(--chart-axis)" />
          <Bar dataKey="change" name="Followers" radius={[4, 4, 0, 0]} maxBarSize={MAX_BAR} />
          {daily.length > DAYS_SHOWN && (
            <Brush
              {...BRUSH}
              // Brush reads startIndex once; a new length needs a new Brush.
              key={daily.length}
              dataKey="date"
              tickFormatter={(day) => formatDay(day)}
              startIndex={daily.length - DAYS_SHOWN}
            />
          )}
        </BarChart>
      </ChartCard>

      <ChartCard
        title="Track turnover"
        description={
          trackedSince
            ? `Per month (UTC). Tracked since ${formatDay(trackedSince, true)}.`
            : "Per month (UTC)."
        }
        loading={loading}
        empty={
          !trackedSince
            ? "Appears after the first follower reading, when tracking starts."
            : turnover.every((m) => m.added === 0 && m.removed === 0)
              ? "No tracks added or removed since tracking started."
              : null
        }
        table={{
          columns: ["Month", "Added", "Removed"],
          rows: turnover.map((m) => [formatMonth(m.month), m.added, m.removed]),
        }}
      >
        {/* Removed tracks hang below the zero line, so position tells them apart
            from added ones even for someone who can't separate red from green. */}
        <BarChart
          data={turnover.map((m) => ({ ...m, removed: -m.removed }))}
          margin={MARGIN}
          stackOffset="sign"
        >
          {GRID}
          <XAxis dataKey="month" tickFormatter={formatMonth} {...X_AXIS} />
          <YAxis {...Y_AXIS} tickFormatter={(v) => number(Math.abs(v))} />
          <Tooltip
            {...TOOLTIP}
            labelFormatter={(month) => formatMonth(String(month))}
            formatter={(value) => number(Math.abs(Number(value)))}
          />
          <Legend
            verticalAlign="top"
            align="right"
            iconType="square"
            iconSize={8}
            wrapperStyle={{ fontSize: 11 }}
            formatter={(name) => <span className="text-muted">{name}</span>}
          />
          <ReferenceLine y={0} stroke="var(--chart-axis)" />
          <Bar
            dataKey="added"
            name="Added"
            stackId="turnover"
            fill="var(--chart-positive)"
            radius={[4, 4, 0, 0]}
            maxBarSize={MAX_BAR}
          />
          <Bar
            dataKey="removed"
            name="Removed"
            stackId="turnover"
            fill="var(--chart-negative)"
            radius={[4, 4, 0, 0]}
            maxBarSize={MAX_BAR}
          />
          {turnover.length > MONTHS_SHOWN && (
            <Brush
              {...BRUSH}
              key={turnover.length}
              dataKey="month"
              tickFormatter={formatMonth}
              startIndex={turnover.length - MONTHS_SHOWN}
            />
          )}
        </BarChart>
      </ChartCard>

      <ChartCard
        title="Track age"
        description="Current tracks by time since they were added."
        loading={loading}
        empty={ages.length === 0 ? "This playlist has no tracks." : null}
        table={{
          columns: ["Age", "Tracks"],
          rows: ages.map((a) => [a.label, a.tracks]),
        }}
      >
        <BarChart data={ages} margin={MARGIN}>
          {GRID}
          <XAxis dataKey="label" {...X_AXIS} minTickGap={0} interval={0} />
          <YAxis {...Y_AXIS} tickFormatter={number} />
          <Tooltip {...TOOLTIP} formatter={number} />
          <Bar
            dataKey="tracks"
            name="Tracks"
            fill="var(--chart-1)"
            radius={[4, 4, 0, 0]}
            maxBarSize={MAX_BAR}
          />
        </BarChart>
      </ChartCard>

      <ChartCard
        title="Top artists"
        description="Tracks per credited artist. Credits are split at commas, so a name containing one counts as two artists."
        className="@2xl:col-span-2"
        loading={loading}
        empty={artists.length === 0 ? "This playlist has no artists to count." : null}
        table={{
          columns: ["Artist", "Tracks"],
          rows: artists.map((a) => [a.artist, a.tracks]),
        }}
      >
        <BarChart data={artists} layout="vertical" margin={MARGIN}>
          <CartesianGrid stroke="var(--chart-grid)" horizontal={false} />
          <XAxis type="number" {...X_AXIS} allowDecimals={false} />
          <YAxis
            {...Y_AXIS}
            type="category"
            dataKey="artist"
            // Recharts wraps at spaces; one line per artist keeps rows apart.
            width={150}
            interval={0}
            tickFormatter={(name: string) =>
              (name.length > 22 ? `${name.slice(0, 21)}…` : name).replaceAll(" ", "\u00a0")
            }
          />
          <Tooltip {...TOOLTIP} formatter={number} />
          <Bar
            dataKey="tracks"
            name="Tracks"
            fill="var(--chart-1)"
            radius={[0, 4, 4, 0]}
            maxBarSize={16}
          />
        </BarChart>
      </ChartCard>
    </div>
  );
}
