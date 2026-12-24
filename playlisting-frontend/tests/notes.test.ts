import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { createNotesStore, SAVE_DELAY_MS } from "@/components/notes/notesStore";
import {
  counterText,
  editedLabel,
  isEmptyNote,
  linesThatFit,
  planSave,
} from "@/utils/noteDraft";
import { type CuratorNote, NoteError, type NoteInput } from "@/utils/notes";

const input = (over: Partial<NoteInput> = {}): NoteInput => ({
  title: "Title",
  body: "Body",
  color: "yellow",
  ...over,
});

describe("note rules", () => {
  it("treats whitespace as empty and ignores color", () => {
    expect(isEmptyNote({ title: "  ", body: "\n" })).toBe(true);
    expect(isEmptyNote({ title: "", body: "x" })).toBe(false);
  });

  it("sends only what changed, and never an empty note", () => {
    expect(planSave(null, input())).toEqual({ kind: "create", input: input() });
    expect(planSave(input(), input({ body: "New" }))).toEqual({
      kind: "update",
      changes: { body: "New" },
    });
    expect(planSave(input(), input())).toBeNull();
    expect(planSave(null, input({ title: "", body: " " }))).toBeNull();
    expect(planSave(input(), input({ title: "", body: "" }))).toBeNull();
  });

  it("shows the counter only near the limit", () => {
    expect(counterText(1799, 2000)).toBeNull();
    expect(counterText(1950, 2000)).toBe("1,950 / 2,000");
  });

  it("clamps to whole lines, at least one", () => {
    expect(linesThatFit(53, 18)).toBe(2);
    expect(linesThatFit(53.6, 18)).toBe(3);
    expect(linesThatFit(5, 18)).toBe(1);
    expect(linesThatFit(50, NaN)).toBe(1);
  });

  it("shortens minutes in the edited label", () => {
    expect(editedLabel(new Date(Date.now() - 3 * 60_000).toISOString())).toBe(
      "Edited 3 min ago"
    );
  });
});

/** A fake server whose answers are released by hand. */
function setup(initial: CuratorNote[] = []) {
  const calls: { args: unknown[]; name: string; ok: (v?: unknown) => void; fail: (s: number) => void }[] = [];
  const call = (name: string) =>
    vi.fn(
      (...args: unknown[]) =>
        new Promise((resolve, reject) =>
          calls.push({
            name,
            args,
            ok: resolve,
            fail: (status) => reject(new NoteError("no", status)),
          })
        )
    );
  const store = createNotesStore({
    fetchNotes: vi.fn(async () => initial),
    createNote: call("create"),
    updateNote: call("update"),
    deleteNote: call("delete"),
  } as never);
  return { store, calls, s: () => store.getState() };
}

const note = (id: string, over: Partial<CuratorNote> = {}): CuratorNote => ({
  id,
  ...input(),
  created_at: "2026-12-25T10:00:00Z",
  updated_at: "2026-12-25T10:00:00Z",
  ...over,
});
const settle = () => vi.advanceTimersByTimeAsync(0);
const pause = () => vi.advanceTimersByTimeAsync(SAVE_DELAY_MS);

describe("notes store", () => {
  beforeEach(() => void vi.useFakeTimers());
  afterEach(() => void vi.useRealTimers());

  it("never overlaps saves of one note, and ends on the newest text", async () => {
    const { calls, s } = setup([note("a")]);
    await s().load();
    const key = s().entries[0].key;
    s().edit(key, { body: "one" });
    await pause();
    s().edit(key, { body: "two" });
    await pause();
    s().edit(key, { body: "three" });
    await pause();
    expect(calls).toHaveLength(1); // the others wait for the first
    calls[0].ok(note("a", { body: "one" }));
    await settle();
    expect(s().entries[0].draft.body).toBe("three"); // the old answer changed nothing
    expect(calls[1].args).toEqual(["a", { body: "three" }]);
    calls[1].ok(note("a"));
    await settle();
    expect(s().entries[0].status).toBe("saved");
    expect(calls).toHaveLength(2);
  });

  it("keeps typing during the first save as an update, not a second note", async () => {
    const { calls, s } = setup();
    await s().load();
    s().add();
    const key = s().editingKey!;
    s().edit(key, { title: "A" });
    await pause();
    s().edit(key, { title: "AB" });
    s().flush(key);
    calls[0].ok(note("new"));
    await settle();
    expect(calls.map((c) => c.name)).toEqual(["create", "update"]);
    expect(calls[1].args).toEqual(["new", { title: "AB" }]);
  });

  it("keeps the text when a save fails, through a reload, and saves on retry", async () => {
    const { calls, s } = setup([note("a")]);
    await s().load();
    const key = s().entries[0].key;
    s().edit(key, { body: "precious" });
    await pause();
    calls[0].fail(500);
    await settle();
    expect(s().entries[0]).toMatchObject({ status: "error", draft: { body: "precious" } });
    await s().load(); // panel closed and opened again
    expect(s().entries[0].draft.body).toBe("precious");
    s().flush(key);
    calls[1].ok(note("a"));
    await settle();
    expect(s().entries[0].status).toBe("saved");
  });

  it("saves as a new note when the original was deleted elsewhere", async () => {
    const { calls, s } = setup([note("a")]);
    await s().load();
    s().edit(s().entries[0].key, { body: "still writing" });
    await pause();
    calls[0].fail(404);
    await settle();
    expect(calls[1]).toMatchObject({ name: "create", args: [{ body: "still writing" }] });
  });

  it("drops an untouched new card without a request", async () => {
    const { calls, s } = setup();
    await s().load();
    s().add();
    expect(s().finish(s().editingKey!, vi.fn())).toBeNull();
    expect(s().entries).toHaveLength(0);
    expect(calls).toHaveLength(0);
  });

  it("deletes a note that was emptied, and Undo brings the last text back", async () => {
    const { calls, s } = setup([note("a"), note("b")]);
    await s().load();
    const key = s().entries[0].key;
    s().open(key);
    s().edit(key, { title: "", body: "" });
    await pause();
    expect(calls).toHaveLength(0);
    const removed = s().finish(key, vi.fn())!;
    expect(calls[0]).toMatchObject({ name: "delete", args: ["a"] });
    removed.undo();
    removed.undo(); // a double click must not make two
    expect(s().entries.map((e) => e.draft.title)).toEqual(["Title", "Title"]);
    await settle();
    expect(calls).toHaveLength(1); // the create waits for the delete
    calls[0].ok();
    await settle();
    expect(calls[1]).toMatchObject({ name: "create", args: [input()] });
  });

  it("puts the note back when deleting fails, once, also after Undo", async () => {
    const { calls, s } = setup([note("a")]);
    await s().load();
    const failed = vi.fn();
    s().remove(s().entries[0].key, failed);
    calls[0].fail(500);
    await settle();
    expect(s().entries).toHaveLength(1);
    expect(failed).toHaveBeenCalledOnce();

    s().remove(s().entries[0].key, failed)!.undo();
    calls[1].fail(500);
    await settle();
    expect(s().entries).toHaveLength(1);
    expect(s().entries[0]).toMatchObject({ id: "a", status: "saved" });
    expect(calls).toHaveLength(2); // still on the server, so nothing to create
    expect(failed).toHaveBeenCalledOnce();
  });

  it("cleans up a note deleted during its first save", async () => {
    const { calls, s } = setup();
    await s().load();
    s().add();
    const key = s().editingKey!;
    s().edit(key, { title: "A" });
    await pause();
    s().remove(key, vi.fn());
    calls[0].ok(note("late"));
    await settle();
    expect(calls[1]).toMatchObject({ name: "delete", args: ["late"] });
  });
});
