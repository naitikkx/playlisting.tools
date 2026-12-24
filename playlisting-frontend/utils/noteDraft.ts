/**
 * The rules of a note being written: when it counts as empty, what a save has to
 * send, and when to warn about its length. Pure functions, no React or network.
 * How saves are queued is in components/notes/notesStore.ts.
 */

import type { CuratorNote, NoteInput } from "@/utils/notes";
import { relativeTime } from "@/utils/format";

/** Color doesn't count: a picked color with no text is still nothing written. */
export function isEmptyNote(note: Pick<NoteInput, "title" | "body">): boolean {
  return note.title.trim() === "" && note.body.trim() === "";
}

export type SavePlan =
  | { kind: "create"; input: NoteInput }
  | { kind: "update"; changes: Partial<NoteInput> };

/**
 * What has to be sent so that the server matches the screen; null = nothing.
 * `saved` is the last version the server accepted (null = it has none yet).
 *
 * An empty note is never sent, because the server refuses it. While someone is
 * typing, "empty" often just means they are about to write something else.
 */
export function planSave(
  saved: NoteInput | null,
  draft: NoteInput
): SavePlan | null {
  if (isEmptyNote(draft)) return null;
  if (!saved) return { kind: "create", input: { ...draft } };
  const changes: Partial<NoteInput> = {};
  if (draft.title !== saved.title) changes.title = draft.title;
  if (draft.body !== saved.body) changes.body = draft.body;
  if (draft.color !== saved.color) changes.color = draft.color;
  return Object.keys(changes).length > 0 ? { kind: "update", changes } : null;
}

export function toInput(note: CuratorNote): NoteInput {
  return { title: note.title, body: note.body, color: note.color };
}

/** "1,950 / 2,000" once 90% is used, null before that. */
export function counterText(length: number, max: number): string | null {
  if (length < max * 0.9) return null;
  return `${length.toLocaleString("en-US")} / ${max.toLocaleString("en-US")}`;
}

/** How many whole lines of text fit, so the clamp never cuts one in half. */
export function linesThatFit(height: number, lineHeight: number): number {
  if (!(lineHeight > 0)) return 1;
  // The tolerance absorbs fractional pixels from browser zoom.
  return Math.max(1, Math.floor((height + 0.5) / lineHeight));
}

export function editedLabel(updatedAt: string): string {
  // Our shared formatter says "minutes"; a sticky note has room for "min".
  return `Edited ${relativeTime(updatedAt).replace(/ minutes? /, " min ")}`;
}
