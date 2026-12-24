/**
 * Tests for the rules the `notes` edge function applies before saving, and that
 * the browser's copy of the limits matches the server's.
 */
import { describe, expect, it } from "vitest";
import * as client from "@/utils/notes";
import {
  NOTE_BODY_MAX,
  NOTE_COLORS,
  NOTE_TITLE_MAX,
  NOTES_MAX,
  parseNewNote,
  parseNoteChanges,
} from "../../playlisting-backend/supabase/functions/_shared/notes-logic";

describe("limits", () => {
  it("are the same in the browser and on the server", () => {
    expect([...client.NOTE_COLORS]).toEqual([...NOTE_COLORS]);
    expect(client.NOTE_TITLE_MAX).toBe(NOTE_TITLE_MAX);
    expect(client.NOTE_BODY_MAX).toBe(NOTE_BODY_MAX);
    expect(client.NOTES_MAX).toBe(NOTES_MAX);
  });
});

describe("parseNewNote", () => {
  it("trims the title and leaves the body's layout alone", () => {
    expect(parseNewNote({ title: "  Pitch ", body: "  a\n\n  b\n", color: "blue" })).toEqual({
      ok: true,
      value: { title: "Pitch", body: "  a\n\n  b\n", color: "blue" },
    });
  });
  it("accepts a title only or a body only, and defaults to yellow", () => {
    expect(parseNewNote({ title: "x" })).toEqual({
      ok: true,
      value: { title: "x", body: "", color: "yellow" },
    });
    expect(parseNewNote({ title: "", body: "x" }).ok).toBe(true);
  });
  it.each([{}, { title: "", body: "" }, { title: "  ", body: " \n\t " }])(
    "rejects the empty note %j",
    (raw) => expect(parseNewNote(raw).ok).toBe(false)
  );
  it("accepts text of exactly the maximum length, and no longer", () => {
    expect(parseNewNote({ title: "x".repeat(80) }).ok).toBe(true);
    expect(parseNewNote({ title: "x".repeat(81) }).ok).toBe(false);
    expect(parseNewNote({ title: ` ${"x".repeat(80)} ` }).ok).toBe(true); // counted after trimming
    expect(parseNewNote({ body: "x".repeat(2000) }).ok).toBe(true);
    expect(parseNewNote({ body: "x".repeat(2001) }).ok).toBe(false);
  });
  it.each(["pink", "", "Yellow", null, 3])("rejects the color %j", (color) => {
    expect(parseNewNote({ title: "x", color }).ok).toBe(false);
  });
  it.each([{ title: 5 }, { title: null, body: "x" }, { title: "x", body: ["y"] }])(
    "rejects fields that are not text: %j",
    (raw) => expect(parseNewNote(raw).ok).toBe(false)
  );
  it("drops NUL characters, which the database can't store", () => {
    expect(parseNewNote({ title: "a\u0000b" })).toMatchObject({ value: { title: "ab" } });
  });
});

describe("parseNoteChanges", () => {
  const current = { title: "Old", body: "" };

  it("returns only the fields that were given", () => {
    expect(parseNoteChanges({ note_id: "n", action: "update", color: "red" }, current)).toEqual({
      ok: true,
      value: { color: "red" },
    });
  });
  it("needs at least one field", () => {
    expect(parseNoteChanges({ note_id: "n" }, current).ok).toBe(false);
  });
  it("never leaves the note empty", () => {
    expect(parseNoteChanges({ title: " " }, current).ok).toBe(false);
    expect(parseNoteChanges({ title: "", body: "text" }, current).ok).toBe(true);
    expect(parseNoteChanges({ title: "" }, { title: "Old", body: "text" }).ok).toBe(true);
  });
  it("applies the same limits as a new note", () => {
    expect(parseNoteChanges({ title: "x".repeat(81) }, current).ok).toBe(false);
    expect(parseNoteChanges({ body: "x".repeat(2001) }, current).ok).toBe(false);
    expect(parseNoteChanges({ color: "pink" }, current).ok).toBe(false);
  });
});
