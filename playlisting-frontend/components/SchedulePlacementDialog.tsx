/**
 * SchedulePlacementDialog — "Schedule a track": pick a track, tick playlists,
 * say when and how long. One screen, one request.
 *
 * How the state is laid out, since the whole form follows from it:
 *   shared     the one set of settings that applies to every playlist
 *   overrides  only the playlists edited after switching off "Same for all"
 * A playlist's settings are `overrides[id] ?? shared`. Each playlist
 * therefore starts from the shared settings without copying anything, and going
 * back to them is just forgetting the overrides.
 *
 * Layout: what and where on the left, when on the right with the outcome under
 * it. Wide dialogs have a fixed height, and the lists inside take up the slack;
 * narrow ones are a single column that scrolls as a whole. The switch follows the
 * dialog's own width (a container query), not the window's.
 *
 * Validation, the summary and the request body are plain functions in
 * utils/scheduleForm.ts.
 */

"use client";

import { useEffect, useId, useRef, useState } from "react";
import { flushSync } from "react-dom";
import {
  AlertCircle,
  AlertTriangle,
  CalendarPlus,
  ChevronDown,
  ListMusic,
  Loader2,
  RefreshCw,
  Search,
} from "lucide-react";
import Dialog from "@/components/ui/Dialog";
import { useToast } from "@/components/ui/Toast";
import PlacementFields from "@/components/PlacementFields";
import TrackPicker from "@/components/TrackPicker";
import { useUIStore } from "@/stores/uiStore";
import {
  createPlacements,
  fetchPlaylistIdsContainingTrack,
  undoJob,
} from "@/utils/placements";
import {
  DEFAULT_SETTINGS,
  arrangePlaylists,
  describeSettings,
  plural,
  sameSettings,
  summarizePlan,
  toPlacementInput,
  whatIsMissing,
  zoneLabel,
  type PlacementSettings,
} from "@/utils/scheduleForm";
import { fetchPlaylists } from "@/utils/supabase/queries";
import { syncNow } from "@/utils/sync";
import type { PlaylistSummary, SearchTrack } from "@/types/db";

const PRIMARY_BUTTON =
  "flex items-center justify-center gap-1.5 whitespace-nowrap rounded-lg bg-accent px-4 py-2 text-sm font-semibold text-on-solid transition-colors hover:bg-accent-hover max-sm:min-h-11 cursor-pointer";
const SECONDARY_BUTTON =
  "whitespace-nowrap rounded-lg bg-raised px-4 py-2 text-sm font-medium text-foreground transition-colors hover:bg-raised-hover disabled:opacity-50 max-sm:min-h-11 cursor-pointer disabled:cursor-default";
const TEXT_BUTTON =
  "rounded-md px-1.5 py-1 text-xs font-semibold text-accent transition-colors hover:bg-accent/10 max-sm:min-h-11 max-sm:px-2.5 cursor-pointer";

export default function SchedulePlacementDialog() {
  const isOpen = useUIStore((s) => s.isScheduleDialogOpen);
  // Mounted only while open, so every opening starts with a clean form.
  return isOpen ? <ScheduleForm /> : null;
}

function ScheduleForm() {
  const activePlaylistId = useUIStore((s) => s.activePlaylistId);
  const close = useUIStore((s) => s.closeScheduleDialog);
  const bumpDataVersion = useUIStore((s) => s.bumpDataVersion);
  const announce = useScheduledToast();
  const id = useId();
  const bodyRef = useRef<HTMLDivElement>(null);

  // Read once: changing playlist cannot happen behind an open dialog, and the
  // pre-ticked one must not count as an unsaved change.
  const [preselected] = useState(activePlaylistId);
  const [track, setTrack] = useState<SearchTrack | null>(null);
  const [selected, setSelected] = useState<Set<string>>(
    () => new Set(preselected ? [preselected] : [])
  );
  const [shared, setShared] = useState<PlacementSettings>(DEFAULT_SETTINGS);
  const [perPlaylist, setPerPlaylist] = useState(false);
  const [overrides, setOverrides] = useState<Record<string, PlacementSettings>>({});
  /** The playlist whose settings are unfolded. One at a time. */
  const [editingId, setEditingId] = useState<string | null>(null);
  const [confirming, setConfirming] = useState<"close" | "shared" | null>(null);
  const [submitting, setSubmitting] = useState(false);
  const [submitError, setSubmitError] = useState<string | null>(null);

  const { playlists, loadError, retry } = usePlaylists(preselected);
  const alreadyIn = usePlaylistsContaining(track?.id ?? null);
  const [now, refreshNow] = useNow();

  const chosen = (playlists ?? []).filter((p) => selected.has(p.id));
  const settingsFor = (playlistId: string) =>
    (perPlaylist && overrides[playlistId]) || shared;
  const rows = chosen.map((p) => settingsFor(p.id));

  const missing =
    track && !playlists && !loadError
      ? { step: 2 as const, message: "Loading your playlists…" }
      : whatIsMissing({ hasTrack: track !== null, rows, now });

  const isDirty =
    track !== null ||
    perPlaylist ||
    !sameSettings(shared, DEFAULT_SETTINGS) ||
    selected.size !== (preselected ? 1 : 0) ||
    (preselected !== null && !selected.has(preselected));

  function requestClose() {
    // Mid-request there is nothing sensible to cancel; the answer is on its way.
    if (submitting) return;
    if (isDirty) setConfirming("close");
    else close();
  }

  function togglePerPlaylist() {
    if (!perPlaylist) {
      setPerPlaylist(true);
      return;
    }
    const customised = chosen.some((p) => !sameSettings(settingsFor(p.id), shared));
    if (customised) setConfirming("shared");
    else backToShared();
  }

  function backToShared() {
    setPerPlaylist(false);
    setOverrides({});
    setEditingId(null);
    setConfirming(null);
  }

  async function submit() {
    if (submitting) return;
    // Time has passed since the last render; a "Later" time may just have gone by.
    const current = refreshNow();
    const blocker =
      missing ?? whatIsMissing({ hasTrack: track !== null, rows, now: current });
    if (blocker || !track) {
      // Take the user to what is missing instead of doing nothing. The wrong
      // field may be folded away; flushSync puts it on screen before we look.
      const broken = perPlaylist
        ? chosen.find((p) => !describeSettings(settingsFor(p.id), current))
        : undefined;
      if (blocker?.step === 3 && broken) flushSync(() => setEditingId(broken.id));
      const step = bodyRef.current?.querySelector(`[data-step="${blocker?.step ?? 1}"]`);
      const target =
        step?.querySelector<HTMLElement>("[aria-invalid=true]") ??
        step?.querySelector<HTMLElement>("input");
      target?.focus();
      return;
    }

    setSubmitting(true);
    setSubmitError(null);
    try {
      const inputs = chosen.map((p) => toPlacementInput(p.id, settingsFor(p.id)));
      const jobs = await createPlacements(track.id, inputs);
      close();
      bumpDataVersion();
      announce(
        // Matched by playlist id, so nothing depends on the order of the reply.
        jobs.map((job) => ({
          id: job.id,
          playlist: chosen.find((p) => p.id === job.playlist_id)?.name ?? "a playlist",
        })),
        inputs.every((input) => input.add_at === "now")
      );
    } catch (err) {
      setSubmitError(
        err instanceof Error && err.message ? err.message : "Something went wrong. Try again."
      );
      setSubmitting(false);
    }
  }

  const hasNoPlaylists = playlists?.length === 0;

  return (
    <Dialog
      open
      onClose={requestClose}
      closeOnBackdrop={false}
      size={hasNoPlaylists ? "sm" : "xl"}
      title="Schedule a track"
      icon={<CalendarPlus className="h-4 w-4 text-accent" aria-hidden />}
      footer={
        hasNoPlaylists ? undefined : (
          <div className="flex flex-col gap-3 sm:flex-row sm:items-center sm:justify-between">
            {submitError && !missing ? (
              <p
                role="alert"
                className="flex min-w-0 items-start gap-2 text-xs text-danger"
              >
                <AlertCircle className="mt-px h-3.5 w-3.5 flex-shrink-0" aria-hidden />
                {submitError}
              </p>
            ) : (
              <p id={`${id}-hint`} className="min-w-0 text-xs text-muted">
                {missing?.message}
              </p>
            )}
            <div className="flex flex-shrink-0 gap-2 max-sm:[&>button:last-child]:flex-1">
              <button
                type="button"
                onClick={requestClose}
                disabled={submitting}
                className={SECONDARY_BUTTON}
              >
                Cancel
              </button>
              {/* aria-disabled, not disabled: it stays reachable by keyboard,
                  reads out the reason, and pressing it leads to the gap. */}
              <button
                type="button"
                onClick={submit}
                aria-disabled={missing !== null || submitting}
                aria-describedby={missing ? `${id}-hint` : `${id}-summary`}
                className={`${PRIMARY_BUTTON} sm:min-w-28 aria-disabled:cursor-default aria-disabled:opacity-50 aria-disabled:hover:bg-accent`}
              >
                {submitting && <Loader2 className="h-4 w-4 animate-spin" aria-hidden />}
                {submitting
                  ? "Scheduling…"
                  : chosen.length > 1
                    ? `Schedule for ${plural(chosen.length, "playlist")}`
                    : "Schedule"}
              </button>
            </div>
          </div>
        )
      }
    >
      {hasNoPlaylists ? (
        <NoPlaylists />
      ) : (
        <div className="@container">
          {/* 11.5rem is the dialog's header, footer and margins. Below the
              minimum height the dialog scrolls instead of squashing the lists. */}
          <div
            ref={bodyRef}
            className="grid gap-6 @min-[52rem]:h-[min(38rem,calc(100dvh-11.5rem))] @min-[52rem]:min-h-[32rem] @min-[52rem]:grid-cols-[minmax(0,1.2fr)_minmax(0,1fr)] @min-[52rem]:gap-0"
          >
            {/* What and where */}
            <div className="flex min-h-0 min-w-0 flex-col gap-5 @min-[52rem]:pr-8">
              <Section step={1} title="Track" titleId={`${id}-track`}>
                <TrackPicker
                  labelledBy={`${id}-track`}
                  value={track}
                  onChange={setTrack}
                  disabled={submitting}
                />
              </Section>

              <Section
                step={2}
                title="Playlists"
                locked={!track}
                lockedHint="Choose a track first"
                busy={submitting}
                grow
                aside={
                  <span
                    role="status"
                    className="rounded-full bg-raised px-2.5 py-0.5 text-xs tabular-nums text-foreground"
                  >
                    {chosen.length} selected
                  </span>
                }
              >
                <PlaylistChecklist
                  playlists={playlists}
                  loadError={loadError}
                  onRetry={retry}
                  openId={preselected}
                  selected={selected}
                  onChange={setSelected}
                  alreadyIn={alreadyIn}
                />
              </Section>
            </div>

            {/* When, and what will happen */}
            <div className="flex min-h-0 min-w-0 flex-col gap-4 border-border @min-[52rem]:border-l @min-[52rem]:pl-8">
              <Section
                step={3}
                title="When and how long"
                locked={!track || chosen.length === 0}
                lockedHint={
                  track ? "Choose at least one playlist first" : "Choose a track first"
                }
                busy={submitting}
                grow
                aside={
                  // With a single playlist there is nothing to keep the same.
                  (chosen.length > 1 || perPlaylist) && (
                    <Switch
                      label="Same for all"
                      checked={!perPlaylist}
                      onToggle={togglePerPlaylist}
                    />
                  )
                }
              >
                {/* The negative margin gives focus rings room inside the scroller. */}
                <div className="-m-1 min-h-0 flex-1 p-1 @min-[52rem]:overflow-y-auto">
                  {perPlaylist && chosen.length > 0 ? (
                    <ul className="divide-y divide-border rounded-lg border border-border">
                      {chosen.map((p) => (
                        <PlaylistSettings
                          key={p.id}
                          name={p.name}
                          settings={settingsFor(p.id)}
                          onChange={(next) =>
                            setOverrides((prev) => ({ ...prev, [p.id]: next }))
                          }
                          now={now}
                          open={editingId === p.id}
                          onToggle={() =>
                            setEditingId((prev) => (prev === p.id ? null : p.id))
                          }
                        />
                      ))}
                    </ul>
                  ) : (
                    <PlacementFields settings={shared} onChange={setShared} now={now} />
                  )}
                </div>
              </Section>

              <PlanSummary
                id={`${id}-summary`}
                playlistCount={chosen.length}
                // Before any playlist is ticked, preview the shared settings.
                plan={summarizePlan(rows.length > 0 ? rows : [shared], now)}
              />
            </div>
          </div>
        </div>
      )}

      <ConfirmDialog
        open={confirming === "close"}
        title="Discard this schedule?"
        text="Nothing has been scheduled yet. Your choices will be lost."
        keepLabel="Keep editing"
        confirmLabel="Discard"
        onKeep={() => setConfirming(null)}
        onConfirm={close}
      />
      <ConfirmDialog
        open={confirming === "shared"}
        title="Use the same settings for every playlist?"
        text="The changes you made for single playlists will be lost."
        keepLabel="Keep separate settings"
        confirmLabel="Use the same"
        onKeep={() => setConfirming(null)}
        onConfirm={backToShared}
      />
    </Dialog>
  );
}

// ────────────────────────────────────────────────────────────
// Data hooks
// ────────────────────────────────────────────────────────────

/** The user's playlists, the open one first so its tick is always in view. */
function usePlaylists(firstId: string | null) {
  const dataVersion = useUIStore((s) => s.dataVersion);
  const [attempt, setAttempt] = useState(0);
  const [playlists, setPlaylists] = useState<PlaylistSummary[] | null>(null);
  const [loadError, setLoadError] = useState(false);

  useEffect(() => {
    let cancelled = false;
    fetchPlaylists()
      .then((data) => {
        if (cancelled) return;
        setLoadError(false);
        setPlaylists([
          ...data.filter((p) => p.id === firstId),
          ...data.filter((p) => p.id !== firstId),
        ]);
      })
      .catch(() => {
        if (!cancelled) setLoadError(true);
      });
    return () => {
      cancelled = true;
    };
  }, [dataVersion, attempt, firstId]);

  function retry() {
    setLoadError(false);
    setAttempt((n) => n + 1);
  }
  return { playlists, loadError, retry };
}

/**
 * Which playlists already hold this track: a set, "failed", or null while
 * unknown. The answer is stored with its track id, so after "Change" an old
 * answer can never be shown for the new track.
 */
function usePlaylistsContaining(trackId: string | null): Set<string> | "failed" | null {
  const [answer, setAnswer] = useState<{
    trackId: string;
    result: Set<string> | "failed";
  } | null>(null);

  useEffect(() => {
    if (!trackId) return;
    let cancelled = false;
    fetchPlaylistIdsContainingTrack(trackId)
      .catch(() => "failed" as const)
      .then((result) => {
        if (!cancelled) setAnswer({ trackId, result });
      });
    return () => {
      cancelled = true;
    };
  }, [trackId]);

  return answer?.trackId === trackId ? answer.result : null;
}

/**
 * The current time as state, so previews stay true while the dialog sits open.
 * `refresh` updates it right now and returns it.
 */
function useNow(): [Date, () => Date] {
  const [now, setNow] = useState(() => new Date());
  function refresh() {
    const current = new Date();
    setNow(current);
    return current;
  }
  useEffect(() => {
    const timer = setInterval(() => setNow(new Date()), 10_000);
    return () => clearInterval(timer);
  }, []);
  return [now, refresh];
}

/** The confirmation after scheduling, with Undo while undoing is possible. */
function useScheduledToast() {
  const { toast } = useToast();
  const bumpDataVersion = useUIStore((s) => s.bumpDataVersion);
  const setActiveMiddleTab = useUIStore((s) => s.setActiveMiddleTab);
  const viewJobs = {
    label: "View jobs",
    onClick: () => setActiveMiddleTab("schedules"),
  };

  async function undoAll(jobs: { id: string; playlist: string }[]) {
    const results = await Promise.allSettled(jobs.map((job) => undoJob(job.id)));
    bumpDataVersion();
    const kept = jobs.filter((_, i) => results[i].status === "rejected");
    if (kept.length === 0) {
      toast({ title: "Undone", tone: "success" });
      return;
    }
    const names = kept.slice(0, 3).map((job) => job.playlist).join(", ");
    const more = kept.length > 3 ? ` and ${kept.length - 3} more` : "";
    toast({
      title:
        kept.length === jobs.length
          ? "Couldn't undo"
          : `Undone for ${jobs.length - kept.length} of ${plural(jobs.length, "playlist")}`,
      description: `Still scheduled or already added: ${names}${more}. You can cancel from the job list`,
      tone: "warning",
      action: viewJobs,
      duration: 12_000,
    });
  }

  return (jobs: { id: string; playlist: string }[], canUndo: boolean) => {
    const title = `Scheduled for ${plural(jobs.length, "playlist")}`;
    toast(
      canUndo
        ? {
            title,
            tone: "success",
            action: { label: "Undo", onClick: () => undoAll(jobs) },
            // Undo closes 30 seconds after submitting, hovering or not.
            duration: 30_000,
            pauseOnInteraction: false,
          }
        : { title, tone: "success", action: viewJobs, duration: 8_000 }
    );
  };
}

// ────────────────────────────────────────────────────────────
// Step 2: playlists
// ────────────────────────────────────────────────────────────

function PlaylistChecklist({
  playlists,
  loadError,
  onRetry,
  openId,
  selected,
  onChange,
  alreadyIn,
}: {
  playlists: PlaylistSummary[] | null;
  loadError: boolean;
  onRetry: () => void;
  /** The playlist open behind the dialog. */
  openId: string | null;
  selected: Set<string>;
  onChange: (selected: Set<string>) => void;
  alreadyIn: Set<string> | "failed" | null;
}) {
  const id = useId();
  const searchRef = useRef<HTMLInputElement>(null);
  const listRef = useRef<HTMLDivElement>(null);
  const [query, setQuery] = useState("");
  // Ticked playlists go first, but only as of the last time the search box was
  // emptied. Sorting on every tick would pull the row away from the pointer.
  const [pinned, setPinned] = useState(selected);

  const shown = arrangePlaylists(playlists ?? [], query, pinned, openId);
  const canSelectAll = shown.some((p) => !selected.has(p.id));

  function search(next: string) {
    if (!next.trim() && query.trim()) setPinned(selected);
    setQuery(next);
    listRef.current?.scrollTo({ top: 0 });
  }

  function toggle(playlistId: string, checked: boolean) {
    const next = new Set(selected);
    if (checked) next.add(playlistId);
    else next.delete(playlistId);
    onChange(next);
  }

  /** For the two buttons, which disappear once they have done their job. */
  function changeAll(next: Set<string>, e: React.MouseEvent) {
    onChange(next);
    // detail 0 = pressed with the keyboard. Keep that focus in this step.
    if (e.detail === 0) searchRef.current?.focus();
  }

  return (
    <div className="flex min-h-0 flex-1 flex-col">
      <label htmlFor={`${id}-search`} className="sr-only">
        Find a playlist
      </label>
      <div className="relative">
        <Search
          className="pointer-events-none absolute left-3 top-1/2 h-4 w-4 -translate-y-1/2 text-muted"
          aria-hidden
        />
        <input
          id={`${id}-search`}
          ref={searchRef}
          type="text"
          autoComplete="off"
          value={query}
          onChange={(e) => search(e.target.value)}
          placeholder="Find a playlist"
          className="h-10 w-full rounded-lg border border-border-strong bg-surface pl-9 pr-3 text-sm text-foreground placeholder:text-muted transition-colors focus-visible:border-accent focus-visible:outline-offset-0 max-sm:h-11 max-sm:text-base"
        />
      </div>

      {/* The row keeps its height when a button has nothing to do and is gone. */}
      <div className="my-1.5 flex min-h-6 items-center justify-between px-0.5 max-sm:min-h-11">
        {canSelectAll ? (
          <button
            type="button"
            onClick={(e) =>
              changeAll(new Set([...selected, ...shown.map((p) => p.id)]), e)
            }
            className={TEXT_BUTTON}
          >
            Select all shown
          </button>
        ) : (
          <span />
        )}
        {selected.size > 0 && (
          <button
            type="button"
            onClick={(e) => changeAll(new Set(), e)}
            className={TEXT_BUTTON}
          >
            Clear
          </button>
        )}
      </div>

      {/* One column: a fixed 6.5 rows. Two columns: whatever height is left. */}
      <div
        ref={listRef}
        role="group"
        aria-label="Playlists"
        aria-busy={!playlists && !loadError}
        className="h-[16.875rem] overflow-y-auto overscroll-contain rounded-lg border border-border p-1 max-sm:h-[18.5rem] @min-[52rem]:h-auto @min-[52rem]:min-h-0 @min-[52rem]:flex-1"
      >
        {playlists ? (
          <>
            {shown.map((p) => {
              const isCopy = alreadyIn instanceof Set && alreadyIn.has(p.id);
              return (
                <label
                  key={p.id}
                  className="flex min-h-10 cursor-pointer items-center gap-3 rounded-md px-2.5 py-1.5 transition-colors hover:bg-raised/50 has-checked:bg-accent/10 max-sm:min-h-11"
                >
                  <input
                    type="checkbox"
                    checked={selected.has(p.id)}
                    onChange={(e) => toggle(p.id, e.target.checked)}
                    aria-label={p.name}
                    aria-describedby={
                      isCopy ? `${id}-${p.id}-count ${id}-${p.id}-copy` : `${id}-${p.id}-count`
                    }
                    className="h-4 w-4 flex-shrink-0 cursor-pointer accent-accent"
                  />
                  <span className="min-w-0 flex-1">
                    <span className="flex items-center gap-2">
                      <span className="truncate text-sm text-foreground" title={p.name}>
                        {p.name}
                      </span>
                      {p.id === openId && (
                        <span className="flex-shrink-0 rounded bg-raised px-1.5 py-0.5 text-[11px] font-medium leading-none text-muted">
                          Open
                        </span>
                      )}
                    </span>
                    {isCopy && (
                      <span
                        id={`${id}-${p.id}-copy`}
                        className="mt-0.5 flex items-start gap-1.5 text-xs text-warning"
                      >
                        <AlertTriangle className="mt-px h-3.5 w-3.5 flex-shrink-0" aria-hidden />
                        Already here — scheduling adds another copy
                      </span>
                    )}
                  </span>
                  <span
                    id={`${id}-${p.id}-count`}
                    className="flex-shrink-0 text-xs tabular-nums text-muted"
                  >
                    {plural(p.trackCount, "track")}
                  </span>
                </label>
              );
            })}
            {shown.length === 0 && (
              <p role="status" className="break-words px-2.5 py-2.5 text-xs text-muted">
                No playlists match “{query.trim()}”
              </p>
            )}
          </>
        ) : loadError ? (
          <div role="alert" className="flex items-center gap-2 px-2.5 py-2.5 text-xs text-danger">
            <AlertCircle className="h-3.5 w-3.5 flex-shrink-0" aria-hidden />
            Couldn&apos;t load your playlists.
            <button
              type="button"
              onClick={onRetry}
              className="font-semibold underline underline-offset-2 cursor-pointer"
            >
              Try again
            </button>
          </div>
        ) : (
          Array.from({ length: 6 }, (_, i) => (
            <div key={i} className="flex h-10 animate-pulse items-center gap-3 px-2.5">
              <div className="h-4 w-4 rounded bg-raised" />
              <div className="h-3 w-40 rounded bg-raised" />
            </div>
          ))
        )}
      </div>

      {alreadyIn === "failed" && (
        <p className="mt-1.5 text-xs text-muted">
          Couldn&apos;t check which playlists already have this track. You can still schedule it.
        </p>
      )}
    </div>
  );
}

/** Shown instead of the form: without playlists no step can be completed. */
function NoPlaylists() {
  const bumpDataVersion = useUIStore((s) => s.bumpDataVersion);
  const [state, setState] = useState<"idle" | "syncing" | "still-empty">("idle");
  const [error, setError] = useState<string | null>(null);

  async function sync() {
    if (state === "syncing") return;
    setState("syncing");
    setError(null);
    try {
      await syncNow(true);
      const found = await fetchPlaylists();
      if (found.length === 0) setState("still-empty");
      // Reloads the lists everywhere; the form then replaces this screen, so
      // the spinner simply runs until that happens.
      else bumpDataVersion();
    } catch (err) {
      setError(err instanceof Error ? err.message : "Sync failed");
      setState("idle");
    }
  }

  return (
    <div className="flex flex-col items-center px-4 py-10 text-center">
      <ListMusic className="h-8 w-8 text-muted" aria-hidden />
      <p className="mt-3 text-sm font-medium text-foreground">No playlists yet</p>
      <p className="mt-1 max-w-sm text-xs leading-5 text-muted" role="status">
        {state === "still-empty"
          ? "Spotify has no playlists you can edit. Create one in Spotify, then sync again."
          : "Bring in your Spotify playlists first. Then you can schedule tracks into them."}
      </p>
      <button
        type="button"
        onClick={sync}
        aria-disabled={state === "syncing"}
        className={`${PRIMARY_BUTTON} mt-5 aria-disabled:cursor-default aria-disabled:opacity-60`}
      >
        <RefreshCw
          className={`h-4 w-4 ${state === "syncing" ? "animate-spin" : ""}`}
          aria-hidden
        />
        {state === "syncing" ? "Syncing…" : "Sync playlists"}
      </button>
      {error && (
        <p role="alert" className="mt-3 text-xs text-danger">
          {error}
        </p>
      )}
    </div>
  );
}

// ────────────────────────────────────────────────────────────
// Step 3: one playlist's settings, and the outcome
// ────────────────────────────────────────────────────────────

/** One playlist under "different settings": a line of text that unfolds. */
function PlaylistSettings({
  name,
  settings,
  onChange,
  now,
  open,
  onToggle,
}: {
  name: string;
  settings: PlacementSettings;
  onChange: (settings: PlacementSettings) => void;
  now: Date;
  open: boolean;
  onToggle: () => void;
}) {
  const id = useId();
  const rowRef = useRef<HTMLLIElement>(null);
  const line = describeSettings(settings, now);

  // Opening a row folds the previous one, which can push this one out of view.
  useEffect(() => {
    if (open) rowRef.current?.scrollIntoView({ block: "nearest" });
  }, [open]);

  return (
    <li ref={rowRef}>
      <button
        type="button"
        onClick={onToggle}
        aria-expanded={open}
        aria-controls={open ? `${id}-fields` : undefined}
        className="flex w-full items-center gap-3 rounded-lg px-3 py-2 text-left -outline-offset-2 transition-colors hover:bg-raised/50 cursor-pointer"
      >
        <span className="min-w-0 flex-1">
          <span className="block truncate text-sm font-medium text-foreground" title={name}>
            {name}
          </span>
          {line ? (
            <span className="block truncate text-xs text-muted">{line}</span>
          ) : (
            <span className="flex items-center gap-1 text-xs text-danger">
              <AlertCircle className="h-3 w-3" aria-hidden />
              Needs fixing
            </span>
          )}
        </span>
        <span className="flex flex-shrink-0 items-center gap-1 text-xs font-semibold text-accent">
          {open ? "Done" : "Edit"}
          <ChevronDown
            className={`h-3.5 w-3.5 transition-transform duration-200 ${open ? "rotate-180" : ""}`}
            aria-hidden
          />
        </span>
      </button>
      {open && (
        <fieldset id={`${id}-fields`} className="min-w-0 px-3 pb-3 pt-2">
          <legend className="sr-only">{name}</legend>
          <PlacementFields settings={settings} onChange={onChange} now={now} />
        </fieldset>
      )}
    </li>
  );
}

/** What will happen, as a two-point timeline. Always the same size. */
function PlanSummary({
  id,
  playlistCount,
  plan,
}: {
  id: string;
  playlistCount: number;
  plan: { added: string; removed: string } | null;
}) {
  const points = [
    { label: "Added", value: plan?.added },
    { label: "Removed", value: plan?.removed },
  ];
  return (
    <div
      id={id}
      role="group"
      aria-label="Summary"
      className="flex-shrink-0 rounded-xl border border-border bg-raised/50 px-4 py-3"
    >
      <dl>
        {points.map((point, i) => (
          <div key={point.label} className="relative flex items-baseline gap-3 pb-2">
            <dt className="flex w-20 flex-shrink-0 items-center gap-3 text-xs text-muted">
              {/* The dot, and the line down to the next one. */}
              <span
                aria-hidden
                className={`h-2 w-2 flex-shrink-0 rounded-full border-2 border-accent ${
                  i === 0 ? "bg-accent" : ""
                }`}
              />
              {i === 0 && (
                <span
                  aria-hidden
                  className="absolute bottom-[-0.25rem] left-[3px] top-4 w-0.5 bg-accent/40"
                />
              )}
              {point.label}
            </dt>
            <dd className="min-w-0 text-sm font-medium tabular-nums text-foreground">
              {point.value ?? <span className="text-muted">Not set yet</span>}
            </dd>
          </div>
        ))}
      </dl>
      <p className="mt-0.5 border-t border-border pt-2 text-xs text-muted">
        {playlistCount === 0 ? "No playlists yet" : plural(playlistCount, "playlist")} ·{" "}
        {zoneLabel()} time
      </p>
    </div>
  );
}

// ────────────────────────────────────────────────────────────
// Small parts
// ────────────────────────────────────────────────────────────

/**
 * A numbered step. A locked step keeps its place and size and is only dimmed,
 * so nothing moves as the form fills in. `inert` takes it out of the tab order;
 * the hint tells screen reader users why it is quiet.
 */
function Section({
  step,
  title,
  titleId,
  locked = false,
  lockedHint,
  busy = false,
  grow = false,
  aside,
  children,
}: {
  step: number;
  title: string;
  /** Set when a field inside is named by this heading. */
  titleId?: string;
  locked?: boolean;
  lockedHint?: string;
  /** While sending: not editable, but not dimmed either. */
  busy?: boolean;
  /** Take the remaining height of the column. */
  grow?: boolean;
  aside?: React.ReactNode;
  children: React.ReactNode;
}) {
  const ownId = useId();
  const id = titleId ?? ownId;
  return (
    <section
      aria-labelledby={id}
      data-step={step}
      className={`flex flex-col ${grow ? "min-h-0 flex-1" : ""}`}
    >
      <div className="mb-2 flex h-7 flex-shrink-0 items-center justify-between gap-3 max-sm:h-11">
        <h3
          id={id}
          className={`flex items-center gap-2 text-sm font-semibold transition-colors duration-200 ${
            locked ? "text-muted" : "text-foreground"
          }`}
        >
          <span
            className="flex h-5 w-5 items-center justify-center rounded-full bg-raised text-[11px] font-medium tabular-nums text-muted"
          >
            {step}
          </span>
          {title}
          {locked && <span className="sr-only"> ({lockedHint})</span>}
        </h3>
        <div inert={locked || busy}>{aside}</div>
      </div>
      <div
        inert={locked || busy}
        className={`flex min-h-0 flex-col transition-opacity duration-200 ${
          grow ? "flex-1" : ""
        } ${locked ? "opacity-50" : ""}`}
      >
        {children}
      </div>
    </section>
  );
}

function Switch({
  label,
  checked,
  onToggle,
}: {
  label: string;
  checked: boolean;
  onToggle: () => void;
}) {
  return (
    <button
      type="button"
      role="switch"
      aria-checked={checked}
      onClick={onToggle}
      className="flex items-center gap-2 whitespace-nowrap rounded-md py-1 text-xs font-medium text-foreground max-sm:min-h-11 cursor-pointer"
    >
      {label}
      <span
        aria-hidden
        className={`flex h-5 w-9 items-center rounded-full border p-0.5 transition-colors duration-200 ${
          checked ? "border-accent bg-accent" : "border-border-strong bg-raised"
        }`}
      >
        <span
          className={`h-3.5 w-3.5 rounded-full transition-transform duration-200 ${
            checked ? "translate-x-4 bg-on-solid" : "bg-border-strong"
          }`}
        />
      </span>
    </button>
  );
}

/** Asks before something typed is thrown away. Focus starts on the safe answer. */
function ConfirmDialog({
  open,
  title,
  text,
  keepLabel,
  confirmLabel,
  onKeep,
  onConfirm,
}: {
  open: boolean;
  title: string;
  text: string;
  keepLabel: string;
  confirmLabel: string;
  onKeep: () => void;
  onConfirm: () => void;
}) {
  return (
    <Dialog
      open={open}
      onClose={onKeep}
      title={title}
      footer={
        <div className="flex justify-end gap-2">
          <button type="button" onClick={onKeep} className={SECONDARY_BUTTON}>
            {keepLabel}
          </button>
          <button
            type="button"
            onClick={onConfirm}
            className="whitespace-nowrap rounded-lg bg-danger px-4 py-2 text-sm font-semibold text-on-solid transition-colors hover:bg-danger/90 cursor-pointer"
          >
            {confirmLabel}
          </button>
        </div>
      }
    >
      <p className="text-sm text-muted">{text}</p>
    </Dialog>
  );
}
