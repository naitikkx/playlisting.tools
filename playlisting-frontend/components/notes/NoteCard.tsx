/**
 * NoteCard — one sticky note, in reading or in edit mode.
 *
 * The panel's height belongs to the user (roughly 110 to 330 px), so the cards
 * adapt to it with container queries on the row: in a low panel the "Edited" line
 * goes away and the edit tools move up beside the title, which leaves the space
 * to the text.
 */

"use client";

import { memo, useEffect, useId, useRef } from "react";
import { Check, Trash2 } from "lucide-react";
import type { NoteEntry } from "@/components/notes/notesStore";
import { counterText, editedLabel, linesThatFit } from "@/utils/noteDraft";
import {
  NOTE_BODY_MAX,
  NOTE_COLORS,
  NOTE_TITLE_MAX,
  type NoteColor,
  type NoteInput,
} from "@/utils/notes";

// Written out in full because Tailwind only finds complete class names.
const COLORS: Record<
  NoteColor,
  { label: string; card: string; editing: string; swatch: string }
> = {
  yellow: {
    label: "Yellow",
    card: "bg-warning/10 border-warning/30 hover:border-warning/60",
    editing: "bg-warning/10 border-warning",
    swatch: "bg-warning",
  },
  red: {
    label: "Red",
    card: "bg-danger/10 border-danger/30 hover:border-danger/60",
    editing: "bg-danger/10 border-danger",
    swatch: "bg-danger",
  },
  green: {
    label: "Green",
    card: "bg-accent/10 border-accent/30 hover:border-accent/60",
    editing: "bg-accent/10 border-accent",
    swatch: "bg-accent",
  },
  blue: {
    label: "Blue",
    card: "bg-info/10 border-info/30 hover:border-info/60",
    editing: "bg-info/10 border-info",
    swatch: "bg-info",
  },
  purple: {
    label: "Purple",
    card: "bg-chart-3/10 border-chart-3/30 hover:border-chart-3/60",
    editing: "bg-chart-3/10 border-chart-3",
    swatch: "bg-chart-3",
  },
  neutral: {
    label: "Gray",
    card: "bg-neutral/10 border-neutral/30 hover:border-neutral/60",
    editing: "bg-neutral/10 border-neutral",
    swatch: "bg-neutral",
  },
};

interface CardProps {
  entry: NoteEntry;
  onOpen: (key: string) => void;
  onEdit: (key: string, changes: Partial<NoteInput>) => void;
  onFlush: (key: string) => void;
  /** `byKeyboard`: Escape was pressed, so focus should return to the card. */
  onFinish: (key: string, byKeyboard: boolean) => void;
  onDelete: (key: string) => void;
  /** Only changes once a minute, to keep "Edited 3 min ago" true. */
  minute: number;
}

function NoteCard({ editing, ...props }: CardProps & { editing: boolean }) {
  return editing ? <EditCard {...props} /> : <ReadCard {...props} />;
}

export default memo(NoteCard);

function RetryStatus({ entry, onFlush }: Pick<CardProps, "entry" | "onFlush">) {
  return (
    <span className="flex items-center gap-1 whitespace-nowrap text-[11px]">
      <span className="text-danger">{entry.error}</span>
      <button
        type="button"
        onClick={() => onFlush(entry.key)}
        className="rounded px-1.5 py-1 font-semibold text-foreground underline underline-offset-2 cursor-pointer pointer-coarse:min-h-11"
      >
        Retry
      </button>
    </span>
  );
}

// ────────────────────────────────────────────────────────────
// Reading
// ────────────────────────────────────────────────────────────

function ReadCard({ entry, onOpen, onFlush }: CardProps) {
  const id = useId();
  const boxRef = useRef<HTMLSpanElement>(null);
  const bodyRef = useRef<HTMLSpanElement>(null);
  const { title, body, color } = entry.draft;
  const hasTitle = title.trim() !== "";
  const hasBody = body.trim() !== "";

  // CSS can clamp to a number of lines but not to "as many as fit", so measure.
  // Set on the element directly: dragging the panel edge must not re-render cards.
  useEffect(() => {
    const box = boxRef.current;
    if (!box) return;
    const observer = new ResizeObserver(() => {
      const text = bodyRef.current;
      if (!text) return;
      const lineHeight = parseFloat(getComputedStyle(text).lineHeight);
      text.style.webkitLineClamp = String(linesThatFit(box.clientHeight, lineHeight));
    });
    observer.observe(box);
    return () => observer.disconnect();
  }, [hasBody]);

  return (
    <div
      className={`flex h-full w-52 flex-col rounded-xl border transition-colors duration-150 ${COLORS[color].card}`}
    >
      <button
        type="button"
        data-note={entry.key}
        onClick={() => onOpen(entry.key)}
        // Named by the title and described by the text, so a list of notes can be
        // skimmed by ear without hearing each one in full.
        aria-labelledby={`${id}-action ${id}-${hasTitle ? "title" : "body"}`}
        aria-describedby={hasTitle && hasBody ? `${id}-body` : undefined}
        className="flex min-h-0 flex-1 scroll-mx-3 flex-col rounded-[inherit] px-3 py-2 text-left cursor-pointer [@container_(max-height:109px)]:py-1"
      >
        <span id={`${id}-action`} hidden>
          Edit note:
        </span>
        {hasTitle && (
          <span
            id={`${id}-title`}
            className="mb-0.5 block w-full flex-shrink-0 truncate text-sm font-semibold"
          >
            {title}
          </span>
        )}
        <span ref={boxRef} className="block min-h-0 w-full flex-1 overflow-hidden">
          {hasBody && (
            <span
              ref={bodyRef}
              id={`${id}-body`}
              className={`line-clamp-2 whitespace-pre-wrap text-xs/[1.125rem] [overflow-wrap:anywhere] ${
                hasTitle ? "text-muted" : "text-foreground"
              }`}
            >
              {body}
            </span>
          )}
        </span>
        {entry.status !== "error" && (
          <span className="mt-1 hidden flex-shrink-0 text-[11px] text-muted [@container_(min-height:110px)]:block">
            {entry.status === "pending"
              ? "Saving…"
              : entry.updatedAt && editedLabel(entry.updatedAt)}
          </span>
        )}
      </button>
      {/* Outside the button (buttons can't nest), and shown at any height: this is
          the one thing about a note the user has to know. */}
      {entry.status === "error" && (
        <div className="flex-shrink-0 px-3 pb-1">
          <RetryStatus entry={entry} onFlush={onFlush} />
        </div>
      )}
    </div>
  );
}

// ────────────────────────────────────────────────────────────
// Editing
// ────────────────────────────────────────────────────────────

function EditCard({ entry, onEdit, onFlush, onFinish, onDelete }: CardProps) {
  const id = useId();
  const cardRef = useRef<HTMLDivElement>(null);
  const titleRef = useRef<HTMLInputElement>(null);
  const bodyRef = useRef<HTMLTextAreaElement>(null);
  const { key, draft } = entry;

  // Once, on opening: continue where the text ends, or start with the title.
  useEffect(() => {
    const body = bodyRef.current;
    if (body?.value) {
      body.focus({ preventScroll: true });
      body.setSelectionRange(body.value.length, body.value.length);
      body.scrollTop = body.scrollHeight;
    } else {
      titleRef.current?.focus({ preventScroll: true });
    }
    // The card is wider than it was in reading mode, so show all of it.
    cardRef.current?.scrollIntoView({ block: "nearest", inline: "nearest" });
  }, []);

  function handleBlur(e: React.FocusEvent) {
    const card = e.currentTarget;
    if (card.contains(e.relatedTarget)) return;
    // Switching to another window also blurs, but the field stays the active
    // element and the user expects to come back to it. Save, stay in edit mode.
    if (card.contains(document.activeElement)) onFlush(key);
    else onFinish(key, false);
  }

  function handleKeyDown(e: React.KeyboardEvent) {
    if (e.key !== "Escape" || e.nativeEvent.isComposing) return;
    e.preventDefault();
    onFinish(key, true);
  }

  const titleCounter = counterText(draft.title.length, NOTE_TITLE_MAX);
  const bodyCounter = counterText(draft.body.length, NOTE_BODY_MAX);

  return (
    <div
      ref={cardRef}
      role="group"
      aria-label="Edit note"
      onBlur={handleBlur}
      onKeyDown={handleKeyDown}
      onMouseDown={(e) => {
        // Pressing a swatch, a button or the padding must not take focus away
        // from the text: that would count as leaving the card.
        if (!(e.target as Element).closest("input[type=text], textarea")) {
          e.preventDefault();
        }
      }}
      className={`grid h-full w-[min(22rem,calc(100cqw-1.5rem))] scroll-mx-3 grid-cols-1 grid-rows-[auto_minmax(0,1fr)_auto] gap-x-2 rounded-xl border px-3 py-2 [@container_(max-height:149px)]:w-[min(30rem,calc(100cqw-1.5rem))] [@container_(max-height:149px)]:grid-cols-[minmax(0,1fr)_auto] [@container_(max-height:149px)]:grid-rows-[auto_minmax(0,1fr)] [@container_(max-height:149px)]:py-1 ${COLORS[draft.color].editing}`}
    >
      <div className="flex min-w-0 items-center gap-2">
        <input
          ref={titleRef}
          type="text"
          value={draft.title}
          maxLength={NOTE_TITLE_MAX}
          onChange={(e) => onEdit(key, { title: e.target.value })}
          onKeyDown={(e) => {
            if (e.key === "Enter" && !e.nativeEvent.isComposing) {
              e.preventDefault();
              bodyRef.current?.focus();
            }
          }}
          placeholder="Title"
          aria-label="Title"
          aria-describedby={titleCounter ? `${id}-title-count` : undefined}
          className="-mx-1 min-w-0 flex-1 rounded px-1 py-0.5 text-sm font-semibold placeholder:font-normal placeholder:text-muted focus-visible:outline-1 focus-visible:outline-offset-0"
        />
        <Counter id={`${id}-title-count`} text={titleCounter} />
      </div>

      <div className="flex min-h-0 flex-col [@container_(max-height:149px)]:order-last [@container_(max-height:149px)]:col-span-2">
        <textarea
          ref={bodyRef}
          value={draft.body}
          maxLength={NOTE_BODY_MAX}
          onChange={(e) => onEdit(key, { body: e.target.value })}
          placeholder="Write a note"
          aria-label="Note"
          aria-describedby={bodyCounter ? `${id}-body-count` : undefined}
          className="-mx-1 mt-0.5 min-h-0 flex-1 resize-none rounded px-1 text-xs/[1.125rem] placeholder:text-muted focus-visible:outline-1 focus-visible:outline-offset-0"
        />
        <Counter id={`${id}-body-count`} text={bodyCounter} />
      </div>

      <div className="flex items-center gap-1 [@container_(min-height:150px)]:mt-1">
        <fieldset className="-ml-1 flex flex-shrink-0">
          <legend className="sr-only">Color</legend>
          {NOTE_COLORS.map((color) => (
            <label
              key={color}
              title={COLORS[color].label}
              className="relative flex h-6 w-6 items-center justify-center rounded-full cursor-pointer pointer-coarse:h-11 pointer-coarse:w-7 has-focus-visible:outline-2 has-focus-visible:-outline-offset-1 has-focus-visible:outline-accent"
            >
              <input
                type="radio"
                name={`${id}-color`}
                checked={draft.color === color}
                onChange={() => onEdit(key, { color })}
                aria-label={COLORS[color].label}
                className="absolute inset-0 opacity-0 cursor-pointer"
              />
              <span
                aria-hidden
                className={`flex h-4 w-4 items-center justify-center rounded-full text-on-solid ${COLORS[color].swatch}`}
              >
                {draft.color === color && <Check className="h-3 w-3" strokeWidth={3} />}
              </span>
            </label>
          ))}
        </fieldset>
        <div
          role="status"
          className="flex flex-1 justify-end [@container_(min-width:480px)]:min-w-14 text-[11px] text-muted"
        >
          {entry.status === "error" ? (
            <RetryStatus entry={entry} onFlush={onFlush} />
          ) : entry.status === "pending" ? (
            "Saving…"
          ) : entry.status === "saved" ? (
            "Saved"
          ) : null}
        </div>
        <button
          type="button"
          onClick={() => onDelete(key)}
          aria-label="Delete note"
          title="Delete note"
          className="-mr-1 flex h-7 w-7 flex-shrink-0 items-center justify-center rounded-md text-muted transition-colors duration-150 hover:bg-danger/10 hover:text-danger cursor-pointer pointer-coarse:h-11 pointer-coarse:w-11"
        >
          <Trash2 className="h-3.5 w-3.5" aria-hidden />
        </button>
      </div>
    </div>
  );
}

/** Takes no space until the text gets close to its limit. */
function Counter({ id, text }: { id: string; text: string | null }) {
  if (!text) return null;
  return (
    <span
      id={id}
      className="flex-shrink-0 self-end text-[11px] tabular-nums text-muted"
    >
      {text}
    </span>
  );
}
