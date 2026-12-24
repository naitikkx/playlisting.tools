/**
 * Edge Function: notes
 *
 * Saves the user's curator notes. Reading is not here: the browser reads its own
 * rows directly, guarded by RLS (see migration 011).
 *
 * The caller is identified by their JWT. This function's database key bypasses
 * RLS, so it checks for itself that a note belongs to the caller.
 *
 * Body: { action, ... }
 *   create { title, body, color }                  → { ok, note }
 *   update { note_id, title?, body?, color? }      → { ok, note }   only the given fields change
 *   delete { note_id }                             → { ok }
 *
 * note = { id, title, body, color, created_at, updated_at }
 *
 * Errors: { error } with 400 bad input, 401 not signed in, 403 not yours,
 *         404 no such note, 409 the user already has the maximum number of notes.
 */

import { createAdminClient, json, requireUser } from "../_shared/auth.ts";
import {
  type CheckedNote,
  NOTES_MAX,
  parseNewNote,
  parseNoteChanges,
} from "../_shared/notes-logic.ts";

type Db = ReturnType<typeof createAdminClient>;
type Body = Record<string, unknown>;

/** What the client gets to see. user_id is left out: it is always the caller. */
const NOTE_COLUMNS = "id, title, body, color, created_at, updated_at";

const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;

/** Thrown anywhere below to answer with a status code and a message for the user. */
class HttpError extends Error {
  constructor(public status: number, message: string) {
    super(message);
  }
}

/** Return the clean value, or answer 400 with the reason. */
function check<T>(result: CheckedNote<T>): T {
  if (!result.ok) throw new HttpError(400, result.error);
  return result.value;
}

Deno.serve(async (req) => {
  try {
    const supabase = createAdminClient();
    const auth = await requireUser(req, supabase);
    if (auth instanceof Response) return auth;

    const body = await req.json().catch(() => null);
    if (!body || typeof body !== "object") throw new HttpError(400, "Invalid body");

    switch (body.action) {
      case "create":
        return json(await createNote(supabase, auth.userId, body));
      case "update":
        return json(await updateNote(supabase, auth.userId, body));
      case "delete":
        return json(await deleteNote(supabase, auth.userId, body));
      default:
        throw new HttpError(400, `Unsupported action: ${body.action}`);
    }
  } catch (err) {
    if (err instanceof HttpError) return json({ error: err.message }, err.status);
    console.error("notes error:", err);
    return json({ error: "Internal error" }, 500);
  }
});

/** Load a note and make sure it is the caller's. */
async function loadOwnNote(sb: Db, userId: string, noteId: unknown) {
  if (typeof noteId !== "string" || !UUID.test(noteId)) {
    throw new HttpError(400, "Missing or invalid note_id");
  }
  const { data, error } = await sb
    .from("curator_notes")
    .select("id, user_id, title, body")
    .eq("id", noteId)
    .maybeSingle();
  if (error) throw error;
  if (!data) throw new HttpError(404, "Note not found");
  if (data.user_id !== userId) throw new HttpError(403, "Not your note");
  return data as { id: string; user_id: string; title: string; body: string };
}

async function createNote(sb: Db, userId: string, body: Body) {
  const note = check(parseNewNote(body));

  // Count, then insert. Two requests at the same instant could both see 99 and
  // end up at 101. That is fine here: the limit keeps the panel usable, nothing
  // breaks if it is off by one.
  const { count, error: countErr } = await sb
    .from("curator_notes")
    .select("id", { count: "exact", head: true })
    .eq("user_id", userId);
  if (countErr) throw countErr;
  if ((count ?? 0) >= NOTES_MAX) {
    throw new HttpError(
      409,
      `You have reached the limit of ${NOTES_MAX} notes. Delete one to add another.`
    );
  }

  const { data, error } = await sb
    .from("curator_notes")
    .insert({ user_id: userId, ...note })
    .select(NOTE_COLUMNS)
    .single();
  if (error) throw error;
  return { ok: true, note: data };
}

async function updateNote(sb: Db, userId: string, body: Body) {
  const current = await loadOwnNote(sb, userId, body.note_id);
  const changes = check(parseNoteChanges(body, current));

  const { data, error } = await sb
    .from("curator_notes")
    .update(changes)
    .eq("id", current.id)
    .eq("user_id", userId)
    .select(NOTE_COLUMNS)
    .maybeSingle();
  if (error) throw error;
  // Deleted (say, in another tab) between the check and the update.
  if (!data) throw new HttpError(404, "Note not found");
  return { ok: true, note: data };
}

async function deleteNote(sb: Db, userId: string, body: Body) {
  const current = await loadOwnNote(sb, userId, body.note_id);
  const { error } = await sb
    .from("curator_notes")
    .delete()
    .eq("id", current.id)
    .eq("user_id", userId);
  if (error) throw error;
  return { ok: true };
}
