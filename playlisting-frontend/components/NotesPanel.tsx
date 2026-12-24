/**
 * NotesPanel — Bottom Pane (Collapsible)
 *
 * The curator's sticky notes in one horizontally scrolling row. They belong to
 * the user, not to a playlist. Toggle the panel with the header button (stored in
 * uiStore).
 *
 * The parts: notesStore keeps the notes and saves them, NoteCard draws one, and
 * this file owns the header, the states of the row, focus and the toasts.
 */

"use client";

import { useCallback, useEffect, useRef, useState } from "react";
import { Plus, StickyNote } from "lucide-react";
import NoteCard from "@/components/notes/NoteCard";
import { type RemovedNote, useNotesStore } from "@/components/notes/notesStore";
import { useToast } from "@/components/ui/Toast";
import { NOTES_MAX } from "@/utils/notes";

export default function NotesPanel() {
  const { phase, entries, editingKey, load, add, open, edit, flush, finish, remove } =
    useNotesStore();
  const { toast } = useToast();
  const rowRef = useRef<HTMLUListElement>(null);
  const addRef = useRef<HTMLButtonElement>(null);

  useEffect(() => {
    void load();
  }, [load]);

  const [minute, setMinute] = useState(0);
  useEffect(() => {
    const timer = setInterval(() => setMinute((n) => n + 1), 60_000);
    return () => clearInterval(timer);
  }, []);

  const deleteFailed = useCallback(
    () =>
      toast({
        title: "Couldn't delete the note",
        description: "It is back in its place. Try again.",
        tone: "danger",
      }),
    [toast]
  );

  const announceRemoved = useCallback(
    (removed: RemovedNote | null) => {
      if (!removed) return;
      toast({
        title: "Note deleted",
        action: { label: "Undo", onClick: removed.undo },
        duration: 8000,
      });
    },
    [toast]
  );

  /** Focus a card, or the add button if that card is gone. */
  const focusCard = useCallback((find: (cards: HTMLElement[]) => HTMLElement | undefined) => {
    // After React has swapped the edit card for the reading one.
    requestAnimationFrame(() => {
      const cards = rowRef.current?.querySelectorAll<HTMLElement>("[data-note]");
      (find(Array.from(cards ?? [])) ?? addRef.current)?.focus();
    });
  }, []);

  const handleFinish = useCallback(
    (key: string, byKeyboard: boolean) => {
      // Closing removes the field, which can blur once more. Finish only once.
      if (useNotesStore.getState().editingKey !== key) return;
      announceRemoved(finish(key, deleteFailed));
      if (byKeyboard) focusCard((cards) => cards.find((c) => c.dataset.note === key));
    },
    [announceRemoved, deleteFailed, finish, focusCard]
  );

  const handleDelete = useCallback(
    (key: string) => {
      const index = useNotesStore.getState().entries.findIndex((e) => e.key === key);
      announceRemoved(remove(key, deleteFailed));
      // The next note moves into this one's place, so focus stays in place too.
      focusCard((cards) => cards[index] ?? cards.at(-1));
    },
    [announceRemoved, deleteFailed, focusCard, remove]
  );

  // Hiding the panel is leaving the card as well.
  useEffect(
    () => () => {
      const key = useNotesStore.getState().editingKey;
      if (key) handleFinish(key, false);
    },
    [handleFinish]
  );

  function handleAdd() {
    if (editingKey) handleFinish(editingKey, false);
    add();
  }

  const full = entries.length >= NOTES_MAX;
  const canAdd = phase === "ready" && !full;

  return (
    <section aria-labelledby="notes-heading" className="flex h-full flex-col bg-background">
      <div className="flex flex-shrink-0 items-center justify-between gap-3 border-b border-border px-4 py-1">
        <h3
          id="notes-heading"
          className="flex items-center gap-1.5 whitespace-nowrap text-xs font-semibold uppercase tracking-widest text-muted"
        >
          <StickyNote className="h-3.5 w-3.5" aria-hidden />
          Curator Notes
        </h3>
        <div className="flex min-w-0 items-center gap-2">
          {full && (
            <p id="notes-limit" className="truncate text-xs text-muted">
              {NOTES_MAX} notes is the limit. Delete one to add another.
            </p>
          )}
          <button
            ref={addRef}
            type="button"
            onClick={() => canAdd && handleAdd()}
            // aria-disabled, so the button can still be reached and explained.
            aria-disabled={!canAdd}
            aria-describedby={full ? "notes-limit" : undefined}
            className="flex flex-shrink-0 items-center gap-1 rounded-md px-2 py-1 text-xs font-medium text-muted transition-colors duration-150 cursor-pointer hover:bg-accent/10 hover:text-accent aria-disabled:pointer-events-none aria-disabled:opacity-50 pointer-coarse:min-h-11"
          >
            <Plus className="h-3.5 w-3.5" aria-hidden />
            Add note
          </button>
        </div>
      </div>

      {/* A size container: the cards adapt to the height the user gives the panel. */}
      <div className="min-h-0 flex-1 [container-type:size]">
        {phase === "loading" ? (
          <div role="status" aria-label="Loading notes" className="flex h-full gap-3 overflow-hidden p-3 [@container_(max-height:109px)]:p-2">
            {Array.from({ length: 4 }).map((_, i) => (
              <div
                key={i}
                className="h-full w-52 flex-shrink-0 animate-pulse overflow-hidden rounded-xl border border-border bg-surface px-3 py-2"
              >
                <div className="mt-1 h-3.5 w-2/3 rounded bg-raised" />
                <div className="mt-2.5 h-3 w-full rounded bg-raised" />
                <div className="mt-1.5 h-3 w-4/5 rounded bg-raised" />
              </div>
            ))}
          </div>
        ) : phase === "error" ? (
          <Message role="alert" text="Couldn't load your notes. Try again in a moment.">
            <button type="button" onClick={() => void load()} className={MESSAGE_BUTTON}>
              Retry
            </button>
          </Message>
        ) : entries.length === 0 ? (
          <Message text="Keep ideas, reminders and artists to watch here.">
            <button type="button" onClick={handleAdd} className={MESSAGE_BUTTON}>
              <Plus className="h-3.5 w-3.5" aria-hidden />
              Add your first note
            </button>
          </Message>
        ) : (
          <ul
            ref={rowRef}
            // Safari drops list semantics from unstyled lists without the role.
            role="list"
            className="flex h-full gap-3 overflow-x-auto overflow-y-hidden p-3 [@container_(max-height:109px)]:p-2"
          >
            {entries.map((entry) => (
              <li key={entry.key} className="h-full flex-shrink-0">
                <NoteCard
                  entry={entry}
                  editing={entry.key === editingKey}
                  minute={minute}
                  onOpen={open}
                  onEdit={edit}
                  onFlush={flush}
                  onFinish={handleFinish}
                  onDelete={handleDelete}
                />
              </li>
            ))}
          </ul>
        )}
      </div>
    </section>
  );
}

const MESSAGE_BUTTON =
  "flex items-center gap-1.5 rounded-lg bg-raised px-3 py-1.5 text-xs font-medium text-foreground transition-colors duration-150 hover:bg-raised-hover cursor-pointer pointer-coarse:min-h-11";

/** One line and one button, side by side when there is room: the panel is low. */
function Message({
  text,
  role,
  children,
}: {
  text: string;
  role?: "alert";
  children: React.ReactNode;
}) {
  return (
    <div className="flex h-full flex-wrap content-center items-center justify-center gap-x-4 gap-y-2 px-4 text-center">
      <p role={role} className="text-xs text-muted">
        {text}
      </p>
      {children}
    </div>
  );
}
