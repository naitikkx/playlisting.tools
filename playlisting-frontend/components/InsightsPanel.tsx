/**
 * InsightsPanel — Middle Pane "Insights" Tab
 *
 * Two scopes: a table comparing all playlists, or one playlist in detail
 * (numbers, spike alert, charts). The numbers come from the shared insights
 * store; the charts load their own data for the open playlist.
 */

"use client";

import { useRef, useState } from "react";
import { BarChart3, BellRing } from "lucide-react";
import SegmentedControl from "@/components/ui/SegmentedControl";
import AlertSettingsDialog from "@/components/insights/AlertSettingsDialog";
import InsightsTable from "@/components/insights/InsightsTable";
import LoadError from "@/components/insights/LoadError";
import PlaylistCharts from "@/components/insights/PlaylistCharts";
import {
  SpikeBanner,
  StatTiles,
  StatTilesSkeleton,
} from "@/components/insights/PlaylistStats";
import { useInsights } from "@/stores/insightsStore";
import { useUIStore } from "@/stores/uiStore";

type Scope = "all" | "one";

const SCOPES: { value: Scope; label: string }[] = [
  { value: "all", label: "All playlists" },
  { value: "one", label: "This playlist" },
];

function EmptyState({ title, detail }: { title: string; detail: string }) {
  return (
    <div className="flex flex-col items-center gap-3 px-6 py-16 text-center">
      <BarChart3 className="w-8 h-8 text-muted" aria-hidden />
      <div>
        <p className="text-sm font-medium">{title}</p>
        <p className="mt-1 max-w-sm text-xs text-muted">{detail}</p>
      </div>
    </div>
  );
}

function TableSkeleton() {
  return (
    <div
      className="space-y-3 rounded-xl border border-border bg-surface p-3"
      aria-hidden
    >
      {Array.from({ length: 8 }, (_, i) => (
        <div key={i} className="h-6 rounded bg-raised/50 animate-pulse" />
      ))}
    </div>
  );
}

export default function InsightsPanel() {
  const activePlaylistId = useUIStore((s) => s.activePlaylistId);
  const setActivePlaylistId = useUIStore((s) => s.setActivePlaylistId);
  const { playlists, error, retry } = useInsights();

  // The user's pick counts only for the playlist it was made on. Opening
  // another one goes back to the default, so a click in the sidebar always
  // shows what was clicked.
  const [pick, setPick] = useState<{ on: string | null; scope: Scope } | null>(null);
  const scope: Scope =
    pick?.on === activePlaylistId ? pick.scope : activePlaylistId ? "one" : "all";

  const [settingsOpen, setSettingsOpen] = useState(false);
  const headingRef = useRef<HTMLHeadingElement>(null);

  const playlist = playlists?.find((p) => p.id === activePlaylistId);

  function openPlaylist(id: string) {
    setActivePlaylistId(id);
    setPick({ on: id, scope: "one" });
    // The clicked row is about to disappear; don't leave focus nowhere.
    headingRef.current?.focus();
  }

  function renderNumbers() {
    if (!playlists) {
      if (error) {
        return (
          <LoadError title="Couldn't load insights" detail={error} onRetry={retry} />
        );
      }
      return scope === "all" ? <TableSkeleton /> : <StatTilesSkeleton />;
    }

    if (scope === "all") {
      return playlists.some((p) => p.daysTracked > 0) ? (
        <InsightsTable playlists={playlists} onSelect={openPlaylist} />
      ) : (
        <EmptyState
          title="No follower readings yet"
          detail="Each sync records follower counts. Averages and growth appear after 7 days."
        />
      );
    }

    return (
      playlist && (
        <>
          {playlist.spike && (
            <SpikeBanner
              key={`${playlist.id}:${playlist.spike.date}`}
              playlistId={playlist.id}
              spike={playlist.spike}
              onDismiss={() => headingRef.current?.focus()}
            />
          )}
          <StatTiles playlist={playlist} />
        </>
      )
    );
  }

  return (
    // @container: the layout follows the width of this pane, not the window.
    <div className="@container min-h-full">
      <div className="flex flex-wrap items-center justify-between gap-x-4 gap-y-3 border-b border-border px-5 py-4">
        <div className="min-w-0">
          <h2 ref={headingRef} tabIndex={-1} className="text-lg font-bold">
            Insights
          </h2>
          <p className="mt-0.5 truncate text-xs text-muted">
            {scope === "one" && playlist
              ? `${playlist.name} · ${playlist.trackCount.toLocaleString()} ${
                  playlist.trackCount === 1 ? "track" : "tracks"
                }`
              : "Follower growth and spikes"}
          </p>
        </div>
        <div className="flex flex-wrap items-center gap-2">
          <SegmentedControl
            label="Scope"
            options={SCOPES}
            value={scope}
            onChange={(next) => setPick({ on: activePlaylistId, scope: next })}
          />
          <button
            type="button"
            onClick={() => setSettingsOpen(true)}
            className="flex items-center gap-1.5 whitespace-nowrap rounded-lg px-2.5 py-1.5 text-xs font-medium text-muted transition-colors hover:bg-raised hover:text-foreground cursor-pointer"
          >
            <BellRing className="w-3.5 h-3.5" aria-hidden />
            Alert settings
          </button>
        </div>
      </div>

      <div className="space-y-3 p-5" aria-busy={!playlists && !error}>
        {scope === "one" && !activePlaylistId ? (
          <EmptyState
            title="No playlist selected"
            detail="Choose one in the sidebar to see its numbers and charts."
          />
        ) : (
          <>
            {playlists && error && (
              <LoadError
                compact
                title="Couldn't refresh insights"
                detail={error}
                onRetry={retry}
              />
            )}
            {renderNumbers()}
            {scope === "one" && activePlaylistId && (
              <PlaylistCharts playlistId={activePlaylistId} />
            )}
          </>
        )}
      </div>

      <AlertSettingsDialog
        open={settingsOpen}
        onClose={() => setSettingsOpen(false)}
      />
    </div>
  );
}
