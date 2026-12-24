/**
 * The rules for curator notes, with no I/O, so Vitest can test them directly
 * (same idea as placement-logic.ts). Keep it free of imports.
 *
 * The form in the browser shows the same limits, from utils/notes.ts. A unit
 * test compares the two, so they can't drift apart unnoticed.
 */

export const NOTE_COLORS = ["yellow", "red", "green", "blue", "purple", "neutral"] as const;
export type NoteColor = (typeof NOTE_COLORS)[number];

export const NOTE_TITLE_MAX = 80;
export const NOTE_BODY_MAX = 2000;
export const NOTES_MAX = 100;

/** The part of a note the user controls. */
export interface NoteFields {
  title: string;
  body: string;
  color: NoteColor;
}

export type CheckedNote<T> = { ok: true; value: T } | { ok: false; error: string };

const bad = (error: string): { ok: false; error: string } => ({ ok: false, error });

/** Postgres cannot store the NUL character; one hidden in a paste must not fail the save. */
const withoutNul = (text: string) => text.replaceAll("\u0000", "");

/**
 * Check whichever fields are present and return them cleaned up. Absent fields
 * stay absent, which is what lets an update change only what it was given.
 */
function parseFields(raw: Record<string, unknown>): CheckedNote<Partial<NoteFields>> {
  const fields: Partial<NoteFields> = {};

  if (raw.title !== undefined) {
    if (typeof raw.title !== "string") return bad("Title must be text");
    const title = withoutNul(raw.title).trim();
    if (title.length > NOTE_TITLE_MAX) return bad(`Title can be ${NOTE_TITLE_MAX} characters at most`);
    fields.title = title;
  }
  if (raw.body !== undefined) {
    if (typeof raw.body !== "string") return bad("Note must be text");
    // Not trimmed: indentation and blank lines are the user's own layout.
    const body = withoutNul(raw.body);
    if (body.length > NOTE_BODY_MAX) return bad("Note can be 2,000 characters at most");
    fields.body = body;
  }
  if (raw.color !== undefined) {
    const color = NOTE_COLORS.find((c) => c === raw.color);
    if (!color) return bad(`Color must be one of: ${NOTE_COLORS.join(", ")}`);
    fields.color = color;
  }
  return { ok: true, value: fields };
}

/** Spaces and line breaks alone don't make a note. */
const isEmpty = (note: { title: string; body: string }) =>
  note.title.trim() === "" && note.body.trim() === "";

/** A new note: missing fields get their defaults. */
export function parseNewNote(raw: Record<string, unknown>): CheckedNote<NoteFields> {
  const fields = parseFields(raw);
  if (!fields.ok) return fields;
  const note: NoteFields = { title: "", body: "", color: "yellow", ...fields.value };
  if (isEmpty(note)) return bad("Write a title or a note first");
  return { ok: true, value: note };
}

/**
 * Changes to a note. Needs the current text too: clearing the title is fine when
 * there is a body, and not when that would leave the note empty.
 */
export function parseNoteChanges(
  raw: Record<string, unknown>,
  current: { title: string; body: string }
): CheckedNote<Partial<NoteFields>> {
  const fields = parseFields(raw);
  if (!fields.ok) return fields;
  if (Object.keys(fields.value).length === 0) return bad("Nothing to change");
  if (isEmpty({ ...current, ...fields.value })) return bad("A note needs a title or some text");
  return fields;
}
