/**
 * Curator notes — the client layer for the Notes panel.
 *
 * Same split as the rest of the app:
 *   READ   straight from the database with the user's session. Row Level
 *          Security returns only the caller's own notes.
 *   WRITE  through POST /api/notes → the `notes` edge function. The browser has
 *          no permission to insert, change or delete rows itself.
 *
 * Notes are the user's own free text and belong to no playlist. Nothing here
 * touches Spotify.
 */

import { createClient } from "@/utils/supabase/client";

/** The colours a note can have. The server rejects anything else. */
export const NOTE_COLORS = [
  "yellow",
  "red",
  "green",
  "blue",
  "purple",
  "neutral",
] as const;
export type NoteColor = (typeof NOTE_COLORS)[number];

/** Limits, enforced by the server; the form uses them to warn early. */
export const NOTE_TITLE_MAX = 80;
export const NOTE_BODY_MAX = 2000;
export const NOTES_MAX = 100;

export interface CuratorNote {
  id: string;
  /** May be empty: a note can be body-only. */
  title: string;
  body: string;
  color: NoteColor;
  created_at: string;
  updated_at: string;
}

const NOTE_COLUMNS = "id, title, body, color, created_at, updated_at";

/**
 * All of the user's notes, newest first. Ordered by when a note was CREATED,
 * not edited, so a note does not jump to the front while it is being typed in.
 */
export async function fetchNotes(): Promise<CuratorNote[]> {
  const supabase = createClient();
  const { data, error } = await supabase
    .from("curator_notes")
    .select(NOTE_COLUMNS)
    .order("created_at", { ascending: false })
    .limit(NOTES_MAX);
  if (error) throw error;
  return (data ?? []) as CuratorNote[];
}

/** A failed write. `status` is the HTTP status (400 bad input, 409 limit reached…). */
export class NoteError extends Error {
  constructor(
    message: string,
    public status: number
  ) {
    super(message);
    this.name = "NoteError";
  }
}

async function post<T>(body: Record<string, unknown>): Promise<T> {
  const res = await fetch("/api/notes", {
    method: "POST",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify(body),
  });
  // null = the body was not JSON, which this API never sends on success.
  const data = await res.json().catch(() => null);
  if (!res.ok || data === null) {
    throw new NoteError(
      data?.error ?? "Something went wrong. Try again.",
      res.ok ? 502 : res.status
    );
  }
  return data as T;
}

/** What the user can set on a note. */
export interface NoteInput {
  title: string;
  body: string;
  color: NoteColor;
}

/** Create a note. Fails with status 409 when the user already has NOTES_MAX. */
export async function createNote(input: NoteInput): Promise<CuratorNote> {
  const data = await post<{ note: CuratorNote }>({ action: "create", ...input });
  return data.note;
}

/** Change any of a note's fields. Only the fields given are changed. */
export async function updateNote(
  noteId: string,
  changes: Partial<NoteInput>
): Promise<CuratorNote> {
  const data = await post<{ note: CuratorNote }>({
    action: "update",
    note_id: noteId,
    ...changes,
  });
  return data.note;
}

/** Delete a note for good. */
export async function deleteNote(noteId: string): Promise<void> {
  await post({ action: "delete", note_id: noteId });
}
