/**
 * TrackPicker — find one Spotify track by pasting a link or searching by name.
 *
 * Two exports:
 *   TrackSearch   the box plus its list of results. Calls `onPick` and stays put,
 *                 so a caller can pick several ("Add tracks").
 *   TrackPicker   a form field around it (default export). Once a track is
 *                 chosen the box becomes a card with "Change".
 *
 * TrackSearch follows the ARIA combobox pattern: focus never leaves the box,
 * the arrow keys move a highlight through the list, and `aria-activedescendant`
 * tells screen readers which result is highlighted.
 *
 * Spotify hands out search results ten at a time. The list hides that: as its end
 * comes near, the next batch is fetched and added underneath.
 */

"use client";

import { useCallback, useEffect, useId, useRef, useState } from "react";
import { AlertCircle, Loader2, Music, Search } from "lucide-react";
import { searchTracksPage } from "@/utils/actions";
import { PlacementError, resolveTrack } from "@/utils/placements";
import { appendTracks, classifyTrackInput, plural } from "@/utils/scheduleForm";
import type { SearchTrack } from "@/types/db";

const BAD_LINK = "Couldn't find that track — check the link";
const DEBOUNCE_MS = 300;

/** The answer to one search or link, growing as more batches arrive. */
interface Outcome {
  /** Which version of the text this answers; see `version` in TrackSearch. */
  version: number;
  tracks: SearchTrack[];
  /** Where the next batch starts. null = everything is listed. */
  nextOffset: number | null;
  more: "idle" | "loading" | "failed";
  /** How many the first batch held, for the one spoken count. */
  firstCount: number;
  /** The first batch failed, so there is nothing to list. */
  error: { text: string; canRetry: boolean } | null;
}

// ────────────────────────────────────────────────────────────
// TrackSearch
// ────────────────────────────────────────────────────────────

interface TrackSearchProps {
  /** Id for the input, so the caller can point a <label> at it. */
  inputId: string;
  /** Or name the input after text that is already on screen. */
  labelledBy?: string;
  inputRef?: React.RefObject<HTMLInputElement | null>;
  onPick: (track: SearchTrack) => void;
  /** Pick a pasted link's track right away instead of listing it. */
  autoPickLinks?: boolean;
  /** Show link messages in the dropdown rather than under the box. */
  compact?: boolean;
  /** Icon at the end of a result, e.g. a check on tracks already added. */
  renderStatus?: (track: SearchTrack) => React.ReactNode;
  isDisabled?: (track: SearchTrack) => boolean;
  /** A message about the last pick, shown above the results. */
  notice?: string | null;
  autoFocus?: boolean;
  /** Room for a button inside the box, at its end. */
  trailing?: React.ReactNode;
}

export function TrackSearch({
  inputId,
  labelledBy,
  inputRef,
  onPick,
  autoPickLinks = false,
  compact = false,
  renderStatus,
  isDisabled,
  notice,
  autoFocus,
  trailing,
}: TrackSearchProps) {
  const id = useId();
  // `version` goes up whenever the search itself changes (or is retried). Every
  // answer carries the version it belongs to, so a late one is easy to refuse,
  // even after typing a word, changing it and typing it again.
  const [{ text, version }, setInput] = useState({ text: "", version: 0 });
  const [outcome, setOutcome] = useState<Outcome | null>(null);
  const [open, setOpen] = useState(false);
  const [highlighted, setHighlighted] = useState(0);
  const scrollRef = useRef<HTMLDivElement>(null);
  const sentinelRef = useRef<HTMLDivElement>(null);

  const query = text.trim();
  const kind = classifyTrackInput(query);
  const isLink = kind === "link" || kind === "bad-link";
  // "Loading" is worked out, not stored: we are waiting whenever the last answer
  // belongs to another version. That leaves no flag to forget to switch off.
  const loading =
    (kind === "search" || kind === "link") && outcome?.version !== version;

  // Refs, so that async code sees the latest values without restarting effects.
  const onPickRef = useRef(onPick);
  const versionRef = useRef(version);
  /** The batch asked for last, as "version:offset". Never asked for twice. */
  const requestedRef = useRef("");
  useEffect(() => {
    onPickRef.current = onPick;
    versionRef.current = version;
  });

  function changeText(next: string) {
    setInput((prev) => ({
      text: next,
      // A trailing space is not a new search.
      version: next.trim() === prev.text.trim() ? prev.version : prev.version + 1,
    }));
    setOpen(true);
  }
  function retryFirst() {
    setInput((prev) => ({ ...prev, version: prev.version + 1 }));
    focusInput();
  }
  // Both retry buttons vanish when pressed; without this, focus would be lost.
  const focusInput = () => document.getElementById(inputId)?.focus();

  // First batch (or the pasted link's track).
  useEffect(() => {
    if (kind !== "search" && kind !== "link") return;
    let cancelled = false;

    async function lookUp() {
      try {
        const page =
          kind === "link"
            ? { results: [await resolveTrack(query)], nextOffset: null }
            : await searchTracksPage(query);
        if (cancelled) return;
        if (kind === "link" && autoPickLinks) {
          onPickRef.current(page.results[0]);
          return;
        }
        const tracks = appendTracks([], page.results);
        setOutcome({
          version,
          tracks,
          nextOffset: page.nextOffset,
          more: "idle",
          firstCount: tracks.length,
          error: null,
        });
        setHighlighted(0);
        scrollRef.current?.scrollTo({ top: 0 });
      } catch (err) {
        if (cancelled) return;
        // 400 and 404 mean the link is wrong. Anything else is trouble on the
        // way there, and telling the user to check the link would mislead them.
        const badLink =
          kind === "link" &&
          err instanceof PlacementError &&
          (err.status === 400 || err.status === 404);
        setOutcome({
          version,
          tracks: [],
          nextOffset: null,
          more: "idle",
          firstCount: 0,
          error: {
            text: badLink
              ? BAD_LINK
              : err instanceof Error && err.message
                ? err.message
                : "Something went wrong",
            canRetry: !badLink,
          },
        });
      }
    }

    const timer = setTimeout(lookUp, DEBOUNCE_MS);
    return () => {
      cancelled = true;
      clearTimeout(timer);
    };
  }, [version, kind, query, autoPickLinks]);

  // The batches after it. Called by scrolling, by the arrow keys and by Retry.
  const nextOffset = outcome?.nextOffset ?? null;
  const loadMore = useCallback(async () => {
    if (nextOffset === null || versionRef.current !== version) return;
    const request = `${version}:${nextOffset}`;
    if (requestedRef.current === request) return;
    requestedRef.current = request;

    /** Apply a change, unless the user has moved on to another search. */
    const update = (change: (prev: Outcome) => Partial<Outcome>) => {
      if (versionRef.current !== version) return;
      setOutcome((prev) =>
        prev?.version === version ? { ...prev, ...change(prev) } : prev
      );
    };

    update(() => ({ more: "loading" }));
    try {
      const page = await searchTracksPage(query, nextOffset);
      update((prev) => ({
        tracks: appendTracks(prev.tracks, page.results),
        // Only ever move forward: a repeated offset would loop forever.
        nextOffset:
          page.nextOffset !== null && page.nextOffset > nextOffset
            ? page.nextOffset
            : null,
        more: "idle",
      }));
    } catch {
      // Forget the request, so that Retry may ask for the same batch again.
      if (requestedRef.current === request) requestedRef.current = "";
      update(() => ({ more: "failed" }));
    }
  }, [nextOffset, query, version]);

  // While new results load, the previous ones stay (dimmed), so the list does
  // not flicker on every keystroke.
  const shown = kind === "empty" || kind === "bad-link" ? null : outcome;
  const tracks = shown?.tracks ?? [];
  const failure =
    kind === "bad-link"
      ? { text: BAD_LINK, canRetry: false }
      : loading
        ? null
        : (shown?.error ?? null);
  const nothingFound =
    kind === "search" && !loading && !failure && shown !== null && tracks.length === 0;
  const hasMore = !loading && nextOffset !== null;

  // Under-the-box messages keep the dropdown free for results.
  const linkMessageInline = isLink && !compact;
  const panelOpen =
    open && ((kind !== "empty" && !linkMessageInline) || Boolean(notice));
  const listOpen = panelOpen && tracks.length > 0;
  const optionId = (index: number) => `${id}-option-${index}`;

  // Watch for the end of the list coming near. Set up again after every batch:
  // a new observer reports at once, so a batch too short to push the end out of
  // sight is followed by the next one without another scroll.
  const watchEnd = listOpen && hasMore && outcome?.more === "idle";
  useEffect(() => {
    const sentinel = sentinelRef.current;
    if (!watchEnd || !sentinel) return;
    const observer = new IntersectionObserver(
      ([entry]) => entry.isIntersecting && loadMore(),
      // Start a little early, but not so early that every search costs a second
      // request before anyone has scrolled.
      { root: scrollRef.current, rootMargin: "0px 0px 80px 0px" }
    );
    observer.observe(sentinel);
    return () => observer.disconnect();
  }, [watchEnd, loadMore]);

  function pick(track: SearchTrack) {
    if (isDisabled?.(track)) return;
    onPick(track);
  }

  function handleKeyDown(e: React.KeyboardEvent) {
    // Enter confirms a character in Japanese, Chinese or Korean input.
    if (e.nativeEvent.isComposing) return;
    switch (e.key) {
      case "ArrowDown":
      case "ArrowUp": {
        e.preventDefault();
        if (!panelOpen) {
          setOpen(true);
          return;
        }
        if (tracks.length === 0) return;
        let next = highlighted + (e.key === "ArrowDown" ? 1 : -1);
        if (hasMore && next >= tracks.length) {
          // The next batch is on its way (or is asked for now). Stay on the last
          // row; the following press moves into the new ones.
          loadMore();
          return;
        }
        // Going round only makes sense once both ends are known.
        if (hasMore) next = Math.max(next, 0);
        next = (next + tracks.length) % tracks.length;
        setHighlighted(next);
        document
          .getElementById(optionId(next))
          ?.scrollIntoView({ block: "nearest" });
        return;
      }
      case "Enter":
        // Not while loading: the list still shows the previous search.
        if (!listOpen || loading) return;
        e.preventDefault();
        pick(tracks[highlighted]);
        return;
      case "Escape":
        // First Escape closes the list; the next one reaches the dialog.
        if (!panelOpen) return;
        e.preventDefault();
        setOpen(false);
        return;
    }
  }

  const failureMessage = failure && (
    <span className="flex items-start gap-1.5 text-xs text-danger">
      <AlertCircle className="mt-px h-3.5 w-3.5 flex-shrink-0" aria-hidden />
      <span id={`${id}-error`} role="alert">
        {failure.text}
      </span>
      {failure.canRetry && (
        <button
          type="button"
          onClick={retryFirst}
          className="flex-shrink-0 font-semibold underline underline-offset-2 cursor-pointer"
        >
          Try again
        </button>
      )}
    </span>
  );

  return (
    <div
      onBlur={(e) => {
        if (!e.currentTarget.contains(e.relatedTarget)) setOpen(false);
      }}
    >
      <div className="relative">
        {loading ? (
          <Loader2
            className="pointer-events-none absolute left-3 top-1/2 h-4 w-4 -translate-y-1/2 animate-spin text-muted"
            aria-hidden
          />
        ) : (
          <Search
            className="pointer-events-none absolute left-3 top-1/2 h-4 w-4 -translate-y-1/2 text-muted"
            aria-hidden
          />
        )}
        <input
          id={inputId}
          ref={inputRef}
          type="text"
          role="combobox"
          aria-labelledby={labelledBy}
          aria-autocomplete="list"
          aria-expanded={listOpen}
          aria-controls={listOpen ? `${id}-list` : undefined}
          aria-activedescendant={listOpen ? optionId(highlighted) : undefined}
          aria-invalid={failure && isLink ? true : undefined}
          aria-describedby={failure ? `${id}-error` : undefined}
          autoComplete="off"
          spellCheck={false}
          autoFocus={autoFocus}
          value={text}
          onChange={(e) => changeText(e.target.value)}
          onClick={() => setOpen(true)}
          onKeyDown={handleKeyDown}
          placeholder="Paste a Spotify link or search by name"
          className={`h-10 w-full rounded-lg border border-border-strong text-ellipsis bg-surface pl-9 text-sm max-sm:h-11 max-sm:text-base text-foreground placeholder:text-muted transition-colors focus-visible:border-accent focus-visible:outline-offset-0 aria-invalid:border-danger ${
            trailing ? "pr-10" : "pr-3"
          }`}
        />
        {trailing && (
          <div className="absolute right-1.5 top-1/2 -translate-y-1/2">{trailing}</div>
        )}

        {panelOpen && (
          <div
            // Keep focus in the box when a result is clicked.
            onMouseDown={(e) => e.preventDefault()}
            className="absolute inset-x-0 top-full z-20 mt-1.5 overflow-hidden rounded-lg border border-border bg-surface shadow-2xl"
          >
            {notice && (
              <p role="alert" className="border-b border-border px-3 py-2.5 text-xs text-danger">
                {notice}
              </p>
            )}
            {failure && <div className="px-3 py-2.5">{failureMessage}</div>}
            {loading && tracks.length === 0 && (
              <p className="px-3 py-2.5 text-xs text-muted">
                {isLink ? "Checking the link…" : "Searching…"}
              </p>
            )}
            {nothingFound && (
              <p className="break-words px-3 py-2.5 text-xs text-muted">
                No tracks match “{query}”
              </p>
            )}
            {tracks.length > 0 && (
              // The scroller is not a tab stop: the arrow keys already move
              // through the list. It holds more than the listbox, because a
              // listbox may contain nothing but options.
              <div
                ref={scrollRef}
                tabIndex={-1}
                className={`relative max-h-[18.75rem] overflow-y-auto overscroll-contain p-1 transition-opacity duration-200 [@media(min-height:50rem)]:max-h-[24.75rem] ${
                  loading ? "opacity-60" : ""
                }`}
              >
                <ul id={`${id}-list`} role="listbox" aria-label="Tracks">
                  {tracks.map((track, i) => (
                    <li
                      key={track.id}
                      id={optionId(i)}
                      role="option"
                      aria-selected={i === highlighted}
                      aria-posinset={i + 1}
                      // -1 is ARIA for "more than is loaded".
                      aria-setsize={hasMore ? -1 : tracks.length}
                      aria-disabled={isDisabled?.(track) || undefined}
                      onMouseMove={() => i !== highlighted && setHighlighted(i)}
                      onClick={() => pick(track)}
                      className={`flex h-12 items-center gap-3 rounded-md px-2 ${
                        isDisabled?.(track) ? "cursor-default" : "cursor-pointer"
                      } ${i === highlighted ? "bg-raised" : ""}`}
                    >
                      <TrackLabel track={track} />
                      {renderStatus?.(track)}
                    </li>
                  ))}
                </ul>
                {hasMore &&
                  (outcome?.more === "failed" ? (
                    <p
                      role="alert"
                      className="flex h-10 items-center justify-center gap-2 text-xs text-danger"
                    >
                      Couldn&apos;t load more.
                      <button
                        type="button"
                        onClick={() => {
                          loadMore();
                          focusInput();
                        }}
                        className="py-1 font-semibold underline underline-offset-2 cursor-pointer"
                      >
                        Retry
                      </button>
                    </p>
                  ) : (
                    <div
                      ref={sentinelRef}
                      className="flex h-10 items-center justify-center gap-2 text-xs text-muted"
                    >
                      <Loader2 className="h-3.5 w-3.5 animate-spin" aria-hidden />
                      Loading more…
                    </div>
                  ))}
                {/* A short list shows its end by itself. */}
                {!hasMore && !loading && tracks.length > 10 && (
                  <p className="flex h-10 items-center justify-center text-xs text-muted">
                    End of results
                  </p>
                )}
              </div>
            )}
          </div>
        )}
      </div>

      {/* Always one line tall, so a message does not push the page down. */}
      {!compact && (
        <div className="min-h-5 pt-1">
          {isLink && failureMessage}
          {isLink && loading && (
            <p className="text-xs text-muted">Checking the link…</p>
          )}
        </div>
      )}

      <p role="status" className="sr-only">
        {loading
          ? "Loading"
          : nothingFound
            ? `No tracks match ${query}`
            : listOpen && shown
              ? // Said once per search: the text only changes when all are in.
                hasMore
                ? `${shown.firstCount} tracks listed, more load as you go down. Use the arrow keys and Enter to choose.`
                : `${plural(tracks.length, "track")} found. Use the arrow keys and Enter to choose.`
              : ""}
      </p>
    </div>
  );
}

/** Artwork, title and artists. The same everywhere a track is shown here. */
function TrackLabel({ track }: { track: SearchTrack }) {
  return (
    <>
      {track.album_art_url ? (
        // eslint-disable-next-line @next/next/no-img-element
        <img
          src={track.album_art_url}
          alt=""
          loading="lazy"
          className="h-9 w-9 flex-shrink-0 rounded object-cover"
        />
      ) : (
        <span className="flex h-9 w-9 flex-shrink-0 items-center justify-center rounded bg-raised-hover">
          <Music className="h-4 w-4 text-foreground" aria-hidden />
        </span>
      )}
      <span className="min-w-0 flex-1" title={`${track.title} — ${track.artist_name}`}>
        <span className="block truncate text-sm font-medium text-foreground">
          {track.title}
        </span>
        <span className="block truncate text-xs text-muted">{track.artist_name}</span>
      </span>
    </>
  );
}

// ────────────────────────────────────────────────────────────
// TrackPicker
// ────────────────────────────────────────────────────────────

interface TrackPickerProps {
  /** Id of the visible text that names this field, e.g. a section heading. */
  labelledBy: string;
  value: SearchTrack | null;
  onChange: (track: SearchTrack | null) => void;
  disabled?: boolean;
}

export default function TrackPicker({
  labelledBy,
  value,
  onChange,
  disabled = false,
}: TrackPickerProps) {
  const id = useId();
  const inputRef = useRef<HTMLInputElement>(null);
  const cardRef = useRef<HTMLDivElement>(null);
  // Set when the control that had focus is about to disappear.
  const moveFocus = useRef(false);

  // The box and the card replace each other. Hand focus over, or it would fall
  // back to the page and a keyboard user would have to start again. The card
  // itself takes it (not "Change"), so a second Enter does not undo the choice.
  useEffect(() => {
    if (!moveFocus.current) return;
    moveFocus.current = false;
    (value ? cardRef.current : inputRef.current)?.focus();
  }, [value]);

  return (
    // The height covers both states, so what follows never moves.
    <div className="min-h-15">
      {value ? (
        <div
          ref={cardRef}
          role="group"
          tabIndex={-1}
          aria-label={`Chosen track: ${value.title} by ${value.artist_name}`}
          className="flex h-15 items-center gap-3 rounded-lg border border-border bg-raised/50 px-3"
        >
          <TrackLabel track={value} />
          <button
            type="button"
            disabled={disabled}
            onClick={() => {
              moveFocus.current = true;
              onChange(null);
            }}
            aria-label="Change track"
            className="flex-shrink-0 rounded-md px-2.5 py-1.5 text-xs font-semibold text-accent transition-colors hover:bg-accent/10 disabled:opacity-50 max-sm:min-h-11 max-sm:px-3 cursor-pointer disabled:cursor-default"
          >
            Change
          </button>
        </div>
      ) : (
        <TrackSearch
          inputId={`${id}-input`}
          labelledBy={labelledBy}
          inputRef={inputRef}
          autoPickLinks
          onPick={(track) => {
            // A pasted link answers late; leave focus alone if it has moved on.
            moveFocus.current = document.activeElement === inputRef.current;
            onChange(track);
          }}
        />
      )}
    </div>
  );
}
