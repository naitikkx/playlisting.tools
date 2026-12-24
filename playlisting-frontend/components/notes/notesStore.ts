/**
 * Notes store — every note on screen, and the queue that saves them.
 *
 * It lives outside React on purpose. The panel can be hidden at any moment (the
 * Notes button in the header unmounts it), and text that is still waiting to be
 * saved, or that failed to save, has to survive that.
 *
 * Saving, per note:
 *   edit → wait until typing pauses → send what changed → send again if the text
 *   moved on in the meantime
 * There is at most ONE request in flight per note. That is what makes order safe:
 * if two saves overlapped, the older could reach the server last and win there,
 * which ignoring late responses in the browser would not prevent.
 */

import { create } from "zustand";
import {
  createNote,
  deleteNote,
  fetchNotes,
  NOTES_MAX,
  NoteError,
  updateNote,
  type CuratorNote,
  type NoteInput,
} from "@/utils/notes";
import { isEmptyNote, planSave, toInput } from "@/utils/noteDraft";

export const SAVE_DELAY_MS = 800;

export interface NoteEntry {
  /** Stable for as long as the card exists; `id` only arrives with the first save. */
  key: string;
  id: string | null;
  /** What the user sees. Server responses never write to this. */
  draft: NoteInput;
  /** The last version the server accepted. */
  saved: NoteInput | null;
  /** The version on its way to the server right now. */
  sending: NoteInput | null;
  updatedAt: string | null;
  /** idle = loaded, unchanged. pending = changed, waiting or being sent. */
  status: "idle" | "pending" | "saved" | "error";
  /** Shown next to Retry when status is "error". */
  error: string | null;
}

/** A note that was just taken off the board. */
export interface RemovedNote {
  undo: () => void;
}

interface NotesState {
  phase: "loading" | "ready" | "error";
  entries: NoteEntry[];
  /** The one card in edit mode. */
  editingKey: string | null;

  load: () => Promise<void>;
  /** Put a blank card first and open it. Does nothing at the limit. */
  add: () => void;
  open: (key: string) => void;
  edit: (key: string, changes: Partial<NoteInput>) => void;
  /** Save now instead of after the pause (blur, Retry). */
  flush: (key: string) => void;
  /**
   * Leave edit mode. A card left empty goes away: returns the removed note if
   * there was something to bring back, else null.
   */
  finish: (key: string, onDeleteFailed: () => void) => RemovedNote | null;
  remove: (key: string, onDeleteFailed: () => void) => RemovedNote | null;
}

const api = { fetchNotes, createNote, updateNote, deleteNote };

function fromServer(note: CuratorNote, key: string): NoteEntry {
  return {
    key,
    id: note.id,
    draft: toInput(note),
    saved: toInput(note),
    sending: null,
    updatedAt: note.updated_at,
    status: "idle",
    error: null,
  };
}

/** `calls` can be swapped for fakes in tests. */
export function createNotesStore(calls: typeof api = api) {
  let keys = 0;
  const newKey = () => `note-${++keys}`;
  /** Counts finished writes, to notice that a list we asked for is outdated. */
  let writes = 0;
  const timers = new Map<string, ReturnType<typeof setTimeout>>();
  /** Running save loops, by card. */
  const running = new Map<string, Promise<void>>();
  /** Server ids being deleted; a reload must not bring these back. */
  const deleting = new Set<string>();

  return create<NotesState>((set, get) => {
    const find = (key: string) => get().entries.find((e) => e.key === key);
    const patch = (key: string, changes: Partial<NoteEntry>) =>
      set((s) => ({
        entries: s.entries.map((e) => (e.key === key ? { ...e, ...changes } : e)),
      }));
    const insertAt = (index: number, entry: NoteEntry) =>
      set((s) => ({ entries: s.entries.toSpliced(index, 0, entry) }));
    const drop = (key: string) => {
      clearTimeout(timers.get(key));
      timers.delete(key);
      set((s) => ({
        entries: s.entries.filter((e) => e.key !== key),
        editingKey: s.editingKey === key ? null : s.editingKey,
      }));
    };

    async function saveLoop(key: string) {
      for (;;) {
        const entry = find(key);
        if (!entry) return;
        const plan = planSave(entry.saved, entry.draft);
        if (!plan) {
          if (entry.status === "pending" || entry.status === "error") {
            patch(key, {
              status: isEmptyNote(entry.draft) ? "idle" : "saved",
              error: null,
            });
          }
          return;
        }

        const sent = entry.draft;
        patch(key, { sending: sent, status: "pending", error: null });
        try {
          const note =
            plan.kind === "create"
              ? await calls.createNote(plan.input)
              : await calls.updateNote(entry.id!, plan.changes);
          writes++;
          if (!find(key)) {
            // Deleted while its very first save was under way. Only now is there
            // an id to delete.
            if (plan.kind === "create") await deleteOnServer(note.id);
            return;
          }
          // `saved` is what we SENT, not what came back: if the server tidied the
          // text, comparing with its version would make us save forever.
          patch(key, {
            id: note.id,
            saved: sent,
            sending: null,
            updatedAt: note.updated_at,
          });
        } catch (err) {
          if (!find(key)) return;
          const status = err instanceof NoteError ? err.status : 0;
          if (plan.kind === "update" && status === 404) {
            // Deleted elsewhere, but this user is still writing in it. Keep their
            // text by saving it as a new note.
            patch(key, { id: null, saved: null, sending: null });
            continue;
          }
          patch(key, {
            sending: null,
            status: "error",
            error: status === 409 ? "Note limit reached." : "Couldn't save.",
          });
          return;
        }
      }
    }

    function save(key: string) {
      clearTimeout(timers.get(key));
      timers.delete(key);
      // A running loop picks up the newest text by itself when it comes round.
      if (running.has(key)) return;
      running.set(
        key,
        saveLoop(key).finally(() => running.delete(key))
      );
    }

    /** Resolves to whether the note is gone. "Not found" is gone too. */
    async function deleteOnServer(id: string): Promise<boolean> {
      deleting.add(id);
      try {
        await calls.deleteNote(id);
        return true;
      } catch (err) {
        return err instanceof NoteError && err.status === 404;
      } finally {
        writes++;
        deleting.delete(id);
      }
    }

    function remove(key: string, onDeleteFailed: () => void): RemovedNote | null {
      const index = get().entries.findIndex((e) => e.key === key);
      const entry = get().entries[index];
      if (!entry) return null;
      const firstSave = entry.id ? undefined : running.get(key);
      drop(key);

      // Emptied by hand: what is worth bringing back is the last real text.
      const content = isEmptyNote(entry.draft)
        ? (entry.saved ?? entry.sending)
        : entry.draft;

      let undoneKey: string | null = null;
      const gone: Promise<boolean> = entry.id
        ? deleteOnServer(entry.id)
        : (firstSave ?? Promise.resolve()).then(() => true);
      const settled = gone.then((ok) => {
        if (ok) return;
        const original: Partial<NoteEntry> = { id: entry.id, saved: entry.saved };
        if (undoneKey) {
          // Undo already put it back; it simply never left the server.
          patch(undoneKey, original);
        } else if (content) {
          insertAt(Math.min(index, get().entries.length), {
            ...entry,
            draft: content,
            sending: null,
          });
          save(key); // anything typed just before the delete was never sent
          onDeleteFailed();
        }
      });
      if (!content) return null;

      return {
        undo: () => {
          if (undoneKey) return;
          // The delete failed and the card is back already.
          if (find(key)) return;
          // A new key, so nothing still running for the old card can touch it.
          const newCard = newKey();
          undoneKey = newCard;
          insertAt(Math.min(index, get().entries.length), {
            ...entry,
            key: newCard,
            id: null,
            draft: content,
            saved: null,
            sending: null,
            status: "pending",
            error: null,
          });
          // Create only after the delete is through. At 100 notes the server
          // would otherwise still count the old one and refuse.
          running.set(
            newCard,
            settled
              .then(() => saveLoop(newCard))
              .finally(() => running.delete(newCard))
          );
        },
      };
    }

    return {
      phase: "loading",
      entries: [],
      editingKey: null,

      load: async () => {
        if (get().phase === "error") set({ phase: "loading" });
        const writesBefore = writes;
        let notes: CuratorNote[];
        try {
          notes = await calls.fetchNotes();
        } catch {
          // With notes on screen, a failed refresh is no reason to hide them.
          if (get().phase !== "ready") set({ phase: "error" });
          return;
        }
        if (get().phase === "ready" && writes !== writesBefore) return;

        set((s) => {
          const known = new Map(s.entries.map((e) => [e.id, e]));
          const inUse = (e: NoteEntry) =>
            e.key === s.editingKey || e.status === "pending" || e.status === "error";
          const listed = new Set(notes.map((n) => n.id));
          return {
            phase: "ready",
            entries: [
              // Unsaved work stays, whether or not the server knows the note.
              ...s.entries.filter((e) => inUse(e) && !(e.id && listed.has(e.id))),
              ...notes
                .filter((note) => !deleting.has(note.id))
                .map((note) => {
                  const mine = known.get(note.id);
                  if (mine && inUse(mine)) return mine;
                  return fromServer(note, mine?.key ?? newKey());
                }),
            ],
          };
        });
      },

      add: () => {
        if (get().phase !== "ready" || get().entries.length >= NOTES_MAX) return;
        const key = newKey();
        insertAt(0, {
          key,
          id: null,
          draft: { title: "", body: "", color: "yellow" },
          saved: null,
          sending: null,
          updatedAt: null,
          status: "idle",
          error: null,
        });
        set({ editingKey: key });
      },

      open: (key) => set({ editingKey: key }),

      edit: (key, changes) => {
        const entry = find(key);
        if (!entry) return;
        const draft = { ...entry.draft, ...changes };
        const toSave = planSave(entry.saved, draft) !== null || entry.sending !== null;
        patch(key, {
          draft,
          error: null,
          status: toSave ? "pending" : entry.saved && !isEmptyNote(draft) ? "saved" : "idle",
        });
        clearTimeout(timers.get(key));
        timers.set(key, setTimeout(() => save(key), SAVE_DELAY_MS));
      },

      flush: save,

      finish: (key, onDeleteFailed) => {
        const entry = find(key);
        if (get().editingKey === key) set({ editingKey: null });
        if (!entry) return null;
        if (isEmptyNote(entry.draft)) return remove(key, onDeleteFailed);
        save(key);
        return null;
      },

      remove,
    };
  });
}

export const useNotesStore = createNotesStore();

// Closing the tab is the one moment unsaved text cannot be kept. Send it, and let
// the browser ask, but only when something is really still unsaved.
if (typeof window !== "undefined") {
  window.addEventListener("beforeunload", (e) => {
    const { entries, flush } = useNotesStore.getState();
    const unsaved = entries.filter(
      (entry) => entry.status === "pending" || entry.status === "error"
    );
    if (unsaved.length === 0) return;
    unsaved.forEach((entry) => flush(entry.key));
    e.preventDefault();
  });
}
