/**
 * AnalyticsPanel — Middle Pane "Analytics" Tab
 *
 * Real charts (Recharts) for the active playlist:
 *  - Follower growth — from daily playlist_stats snapshots (starts collecting now).
 *  - Track count over time — DERIVED from track_history (+1 add / -1 remove).
 */

"use client";

import { useEffect, useState } from "react";
import {
  ResponsiveContainer,
  ComposedChart,
  Line,
  BarChart,
  Bar,
  Cell,
  Brush,
  XAxis,
  YAxis,
  CartesianGrid,
  Tooltip,
  Legend,
} from "recharts";
import {
  Users,
  Music,
  BarChart3,
  TrendingUp,
  TrendingDown,
  AlertCircle,
} from "lucide-react";
import { useUIStore } from "@/stores/uiStore";
import {
  fetchFollowerStats,
  fetchTrackAgeDistribution,
  fetchChurnByMonth,
  fetchTopArtists,
} from "@/utils/supabase/queries";
import { formatCount } from "@/utils/format";
import type {
  FollowerStat,
  AgeBucket,
  ChurnPoint,
  ArtistCount,
} from "@/types/db";

const AXIS_TICK = { fill: "#71717a", fontSize: 11 };
const TOOLTIP_STYLE = {
  contentStyle: {
    background: "#18181b",
    border: "1px solid #27272a",
    borderRadius: 8,
    fontSize: 12,
  },
  labelStyle: { color: "#a1a1aa" },
  itemStyle: { color: "#e4e4e7" },
};

function shortDate(d: string): string {
  return new Date(d).toLocaleDateString(undefined, {
    month: "short",
    day: "numeric",
  });
}

function StatCard({
  label,
  value,
  delta,
  icon: Icon,
}: {
  label: string;
  value: string;
  delta?: number | null;
  icon: React.ComponentType<{ className?: string }>;
}) {
  return (
    <div className="bg-zinc-900 border border-zinc-800/50 rounded-xl p-4">
      <div className="flex items-center justify-between mb-2">
        <span className="text-[11px] text-zinc-500 font-medium uppercase tracking-wider">
          {label}
        </span>
        <Icon className="w-3.5 h-3.5 text-zinc-500" />
      </div>
      <p className="text-2xl font-bold text-white">{value}</p>
      {delta != null && (
        <p
          className={`text-[11px] mt-1 flex items-center gap-1 ${
            delta > 0
              ? "text-emerald-400"
              : delta < 0
              ? "text-red-400"
              : "text-zinc-500"
          }`}
        >
          {delta > 0 ? (
            <TrendingUp className="w-3 h-3" />
          ) : delta < 0 ? (
            <TrendingDown className="w-3 h-3" />
          ) : null}
          {delta > 0 ? "+" : ""}
          {formatCount(delta)} since tracking
        </p>
      )}
    </div>
  );
}

export default function AnalyticsPanel() {
  const activePlaylistId = useUIStore((s) => s.activePlaylistId);
  const dataVersion = useUIStore((s) => s.dataVersion);

  const [followers, setFollowers] = useState<FollowerStat[]>([]);
  const [ages, setAges] = useState<AgeBucket[]>([]);
  const [churn, setChurn] = useState<ChurnPoint[]>([]);
  const [artists, setArtists] = useState<ArtistCount[]>([]);
  const [loading, setLoading] = useState(false);
  const [error, setError] = useState<string | null>(null);

  useEffect(() => {
    if (!activePlaylistId) return;
    let cancelled = false;
    setLoading(true);
    setError(null);
    Promise.all([
      fetchFollowerStats(activePlaylistId),
      fetchTrackAgeDistribution(activePlaylistId),
      fetchChurnByMonth(activePlaylistId),
      fetchTopArtists(activePlaylistId),
    ])
      .then(([f, a, c, ar]) => {
        if (cancelled) return;
        setFollowers(f);
        setAges(a);
        setChurn(c);
        setArtists(ar);
      })
      .catch((e) => !cancelled && setError(e?.message ?? "Failed to load analytics"))
      .finally(() => !cancelled && setLoading(false));
    return () => {
      cancelled = true;
    };
  }, [activePlaylistId, dataVersion]);

  if (!activePlaylistId) {
    return (
      <div className="h-full flex flex-col items-center justify-center text-zinc-600 gap-3">
        <BarChart3 className="w-12 h-12 text-zinc-700" />
        <p className="text-sm font-medium">Select a playlist to view analytics</p>
      </div>
    );
  }

  if (error) {
    return (
      <div className="h-full flex flex-col items-center justify-center text-red-400 gap-3">
        <AlertCircle className="w-8 h-8" />
        <p className="text-sm">{error}</p>
      </div>
    );
  }

  const currentFollowers = followers.at(-1)?.follower_count ?? null;
  const followerDelta =
    followers.length >= 2
      ? followers[followers.length - 1].follower_count -
        followers[0].follower_count
      : null;
  const currentTracks = churn.length ? churn[churn.length - 1].total : null;

  // Day-over-day net follower change (needs ≥2 snapshots).
  const followerChanges = followers.slice(1).map((f, i) => ({
    captured_on: f.captured_on,
    change: f.follower_count - followers[i].follower_count,
  }));

  return (
    <div className="h-full flex flex-col overflow-y-auto">
      {/* Header */}
      <div className="px-5 py-4 border-b border-zinc-800/50">
        <h2 className="text-lg font-bold text-white">Analytics</h2>
        <p className="text-xs text-zinc-500 mt-1">
          Follower &amp; track trends for this playlist
        </p>
      </div>

      <div className="p-5 space-y-5">
        {/* Stat cards */}
        <div className="grid grid-cols-2 gap-3">
          <StatCard
            label="Followers"
            value={currentFollowers != null ? formatCount(currentFollowers) : "—"}
            delta={followerDelta}
            icon={Users}
          />
          <StatCard
            label="Tracks"
            value={currentTracks != null ? String(currentTracks) : "—"}
            icon={Music}
          />
        </div>

        {/* Daily Follower Change */}
        <div className="bg-zinc-900 border border-zinc-800/50 rounded-xl p-5">
          <div className="mb-4">
            <h3 className="text-sm font-semibold text-zinc-200">
              Daily Follower Change
            </h3>
            <p className="text-[11px] text-zinc-600 mt-0.5">
              Followers gained (green) or lost (red) each day — the day-to-day difference
            </p>
          </div>

          {loading ? (
            <div className="h-56 rounded-lg bg-zinc-800/40 animate-pulse" />
          ) : followerChanges.length === 0 ? (
            <div className="h-56 border border-dashed border-zinc-800 rounded-lg flex items-center justify-center text-center px-6">
              <p className="text-xs text-zinc-500">
                Daily change appears once there are at least two days of follower
                data.
              </p>
            </div>
          ) : (
            <div className="h-56">
              <ResponsiveContainer width="100%" height="100%">
                <BarChart
                  data={followerChanges}
                  margin={{ top: 5, right: 8, bottom: 0, left: -12 }}
                >
                  <CartesianGrid stroke="#27272a" strokeDasharray="3 3" vertical={false} />
                  <XAxis
                    dataKey="captured_on"
                    tickFormatter={shortDate}
                    tick={AXIS_TICK}
                    axisLine={{ stroke: "#27272a" }}
                    tickLine={false}
                  />
                  <YAxis
                    tick={AXIS_TICK}
                    axisLine={false}
                    tickLine={false}
                    width={40}
                    allowDecimals={false}
                  />
                  <Tooltip
                    {...TOOLTIP_STYLE}
                    cursor={{ fill: "#ffffff08" }}
                    labelFormatter={(label) => shortDate(String(label))}
                  />
                  <Bar dataKey="change" name="Change" radius={[3, 3, 0, 0]}>
                    {followerChanges.map((d, i) => (
                      <Cell key={i} fill={d.change >= 0 ? "#10b981" : "#ef4444"} />
                    ))}
                  </Bar>
                </BarChart>
              </ResponsiveContainer>
            </div>
          )}
        </div>

        {/* Tracks Added by Month */}
        <div className="bg-zinc-900 border border-zinc-800/50 rounded-xl p-5">
          <div className="mb-4">
            <h3 className="text-sm font-semibold text-zinc-200">Track Age</h3>
            <p className="text-[11px] text-zinc-600 mt-0.5">
              How old the current tracks are (months since they were added)
            </p>
          </div>

          {loading ? (
            <div className="h-56 rounded-lg bg-zinc-800/40 animate-pulse" />
          ) : ages.length === 0 ? (
            <div className="h-56 border border-dashed border-zinc-800 rounded-lg flex items-center justify-center">
              <p className="text-xs text-zinc-500">No tracks to analyze.</p>
            </div>
          ) : (
            <div className="h-56">
              <ResponsiveContainer width="100%" height="100%">
                <BarChart
                  data={ages}
                  margin={{ top: 5, right: 8, bottom: 0, left: -12 }}
                >
                  <CartesianGrid stroke="#27272a" strokeDasharray="3 3" vertical={false} />
                  <XAxis
                    dataKey="bucket"
                    tick={AXIS_TICK}
                    axisLine={{ stroke: "#27272a" }}
                    tickLine={false}
                    interval="preserveStartEnd"
                  />
                  <YAxis
                    tick={AXIS_TICK}
                    axisLine={false}
                    tickLine={false}
                    width={36}
                    allowDecimals={false}
                  />
                  <Tooltip {...TOOLTIP_STYLE} cursor={{ fill: "#ffffff08" }} />
                  <Bar
                    dataKey="count"
                    name="Tracks added"
                    fill="#f59e0b"
                    radius={[4, 4, 0, 0]}
                  />
                  {ages.length > 8 && (
                    <Brush
                      dataKey="bucket"
                      height={18}
                      stroke="#3f3f46"
                      fill="#0a0a0a"
                      travellerWidth={8}
                    />
                  )}
                </BarChart>
              </ResponsiveContainer>
            </div>
          )}
        </div>

        {/* Track Turnover (churn bars + total line) */}
        <div className="bg-zinc-900 border border-zinc-800/50 rounded-xl p-5">
          <div className="mb-4">
            <h3 className="text-sm font-semibold text-zinc-200">
              Track Turnover
            </h3>
            <p className="text-[11px] text-zinc-600 mt-0.5">
              Added (green) / removed (red) per month · total tracks (blue line)
            </p>
          </div>

          {loading ? (
            <div className="h-56 rounded-lg bg-zinc-800/40 animate-pulse" />
          ) : churn.length === 0 ? (
            <div className="h-56 border border-dashed border-zinc-800 rounded-lg flex items-center justify-center">
              <p className="text-xs text-zinc-500">No churn recorded yet.</p>
            </div>
          ) : (
            <div className="h-56">
              <ResponsiveContainer width="100%" height="100%">
                <ComposedChart
                  data={churn}
                  margin={{ top: 5, right: 8, bottom: 0, left: -12 }}
                >
                  <CartesianGrid stroke="#27272a" strokeDasharray="3 3" vertical={false} />
                  <XAxis
                    dataKey="period"
                    tick={AXIS_TICK}
                    axisLine={{ stroke: "#27272a" }}
                    tickLine={false}
                    interval="preserveStartEnd"
                  />
                  {/* Left axis: monthly churn (bars). Right axis: running total (line). */}
                  <YAxis
                    yAxisId="left"
                    tick={AXIS_TICK}
                    axisLine={false}
                    tickLine={false}
                    width={32}
                    allowDecimals={false}
                  />
                  <YAxis
                    yAxisId="right"
                    orientation="right"
                    tick={AXIS_TICK}
                    axisLine={false}
                    tickLine={false}
                    width={40}
                    allowDecimals={false}
                    tickFormatter={(v) => formatCount(v as number)}
                  />
                  <Tooltip {...TOOLTIP_STYLE} cursor={{ fill: "#ffffff08" }} />
                  <Legend wrapperStyle={{ fontSize: 11 }} iconType="circle" />
                  <Bar
                    yAxisId="left"
                    dataKey="added"
                    name="Added"
                    fill="#10b981"
                    radius={[3, 3, 0, 0]}
                  />
                  <Bar
                    yAxisId="left"
                    dataKey="removed"
                    name="Removed"
                    fill="#ef4444"
                    radius={[3, 3, 0, 0]}
                  />
                  <Line
                    yAxisId="right"
                    type="monotone"
                    dataKey="total"
                    name="Total tracks"
                    stroke="#3b82f6"
                    strokeWidth={2}
                    dot={{ r: 2, fill: "#3b82f6" }}
                  />
                </ComposedChart>
              </ResponsiveContainer>
            </div>
          )}
        </div>

        {/* Top Artists */}
        <div className="bg-zinc-900 border border-zinc-800/50 rounded-xl p-5">
          <div className="mb-4">
            <h3 className="text-sm font-semibold text-zinc-200">Top Artists</h3>
            <p className="text-[11px] text-zinc-600 mt-0.5">
              Most-represented artists in this playlist
            </p>
          </div>

          {loading ? (
            <div className="h-64 rounded-lg bg-zinc-800/40 animate-pulse" />
          ) : artists.length === 0 ? (
            <div className="h-64 border border-dashed border-zinc-800 rounded-lg flex items-center justify-center">
              <p className="text-xs text-zinc-500">No tracks to analyze.</p>
            </div>
          ) : (
            <div className="h-64">
              <ResponsiveContainer width="100%" height="100%">
                <BarChart
                  data={artists}
                  layout="vertical"
                  margin={{ top: 5, right: 12, bottom: 0, left: 8 }}
                >
                  <CartesianGrid stroke="#27272a" strokeDasharray="3 3" horizontal={false} />
                  <XAxis
                    type="number"
                    tick={AXIS_TICK}
                    axisLine={{ stroke: "#27272a" }}
                    tickLine={false}
                    allowDecimals={false}
                  />
                  <YAxis
                    type="category"
                    dataKey="artist"
                    tick={AXIS_TICK}
                    axisLine={false}
                    tickLine={false}
                    width={96}
                  />
                  <Tooltip {...TOOLTIP_STYLE} cursor={{ fill: "#ffffff08" }} />
                  <Bar
                    dataKey="count"
                    name="Tracks"
                    fill="#8b5cf6"
                    radius={[0, 3, 3, 0]}
                  />
                </BarChart>
              </ResponsiveContainer>
            </div>
          )}
        </div>
      </div>
    </div>
  );
}
