import { beforeAll, describe, expect, it } from "vitest";
import * as server from "../../playlisting-backend/supabase/functions/_shared/placement-logic";
import {
  DEFAULT_SETTINGS,
  VARIES,
  appendTracks,
  arrangePlaylists,
  classifyTrackInput,
  describeSettings,
  formatMoment,
  placementTimes,
  sameSettings,
  summarizePlan,
  switchToLater,
  toPlacementInput,
  validateSettings,
  whatIsMissing,
  zoneLabel,
  type PlacementSettings,
} from "@/utils/scheduleForm";
import { MAX_STAY_MINUTES, NOW_DELAY_MS } from "@/utils/placements";

// A fixed zone, so the tests give the same answer on every machine.
beforeAll(() => {
  process.env.TZ = "Asia/Kolkata";
});

const ID = "4uLU6hMCjMI75M1A2tKUQC";
const NOW = new Date("2026-12-25T09:00:10Z"); // 14:30:10 in Kolkata
const TZ = "Asia/Kolkata";
const row = (patch: Partial<PlacementSettings> = {}) => ({
  ...DEFAULT_SETTINGS,
  ...patch,
});
const later = (addDate: string, addTime: string) =>
  row({ addMode: "later", addDate, addTime });

it("uses the server's limits", () => {
  expect(MAX_STAY_MINUTES).toBe(server.MAX_STAY_MINUTES);
  expect(NOW_DELAY_MS).toBe(server.NOW_DELAY_MS);
});

describe("classifyTrackInput", () => {
  it.each([
    ["", "empty"],
    ["   ", "empty"],
    [`https://open.spotify.com/track/${ID}`, "link"],
    [`  https://open.spotify.com/track/${ID}?si=abc&utm=1 `, "link"],
    [`https://open.spotify.com/intl-de/track/${ID}`, "link"],
    [`open.spotify.com/track/${ID}`, "link"],
    [`spotify:track:${ID}`, "link"],
    [`https://open.spotify.com/album/${ID}`, "bad-link"],
    [`spotify:album:${ID}`, "bad-link"],
    ["https://open.spotify.com/track/short", "bad-link"],
    [`https://evil.example/open.spotify.com/track/${ID}`, "bad-link"],
    ["https://", "bad-link"],
    ["paper moon", "search"],
    ["re: stacks", "search"],
    ["spotify sessions", "search"],
  ])("%s is %s", (input, kind) => {
    expect(classifyTrackInput(input)).toBe(kind);
    // A link we let through must be one the server can read, and vice versa.
    expect(server.parseTrackInput(input) !== null).toBe(kind === "link");
  });
});

describe("validateSettings", () => {
  it("accepts the defaults", () => {
    expect(validateSettings(DEFAULT_SETTINGS, NOW)).toEqual({});
  });

  it.each(["", "0", "-1", "2.5", "1e3"])("refuses %j as a number", (value) => {
    const errors = validateSettings(
      row({ positionMode: "number", position: value, stayAmount: value }),
      NOW
    );
    expect(errors.position).toBeDefined();
    expect(errors.stay).toBeDefined();
  });

  it("ignores the number while the position is Top", () => {
    expect(validateSettings(row({ position: "" }), NOW)).toEqual({});
  });

  it("allows 3,650 days and no more, in any unit", () => {
    const stay = (stayAmount: string, stayUnit: PlacementSettings["stayUnit"]) =>
      validateSettings(row({ stayAmount, stayUnit }), NOW).stay;
    expect(stay("3650", "days")).toBeUndefined();
    expect(stay("3651", "days")).toBeDefined();
    expect(stay("87600", "hours")).toBeUndefined();
    expect(stay("87601", "hours")).toBeDefined();
  });

  it("puts a past date on the date field and a past time on the time field", () => {
    expect(validateSettings(later("2026-12-24", "23:00"), NOW)).toEqual({
      date: "Past dates cannot be scheduled",
    });
    expect(validateSettings(later("2026-12-25", "14:30"), NOW)).toEqual({
      time: "Choose a time in the future",
    });
    expect(validateSettings(later("2026-12-25", "14:31"), NOW)).toEqual({});
  });

  it("asks for a missing date or time and refuses absurd years", () => {
    expect(validateSettings(later("", "10:00"), NOW).date).toBeDefined();
    expect(validateSettings(later("2027-01-01", ""), NOW).time).toBeDefined();
    expect(validateSettings(later("9999-01-01", "10:00"), NOW).date).toBeDefined();
  });
});

describe("switchToLater", () => {
  it("suggests 5 minutes ahead, rounded up, and keeps a time already chosen", () => {
    expect(switchToLater(DEFAULT_SETTINGS, NOW)).toMatchObject({
      addMode: "later",
      addDate: "2026-12-25",
      addTime: "14:36",
    });
    expect(
      switchToLater(row({ addDate: "2027-01-01", addTime: "08:00" }), NOW)
    ).toMatchObject({ addDate: "2027-01-01", addTime: "08:00" });
  });

  it("rolls over midnight", () => {
    const lateEvening = new Date("2026-12-25T18:28:00Z"); // 23:58
    expect(switchToLater(DEFAULT_SETTINGS, lateEvening)).toMatchObject({
      addDate: "2026-12-26",
      addTime: "00:03",
    });
  });
});

describe("toPlacementInput", () => {
  it("sends now, top, 7 days for the defaults", () => {
    expect(toPlacementInput("p1", DEFAULT_SETTINGS)).toEqual({
      playlist_id: "p1",
      position: "top",
      stay_minutes: 10_080,
      add_at: "now",
    });
  });

  it("sends a number and a time with the user's offset", () => {
    expect(
      toPlacementInput("p2", {
        ...later("2027-01-01", "09:05"),
        positionMode: "number",
        position: "3",
        stayAmount: "2",
        stayUnit: "hours",
      })
    ).toEqual({
      playlist_id: "p2",
      position: 3,
      stay_minutes: 120,
      add_at: "2027-01-01T09:05:00+05:30",
    });
  });
});

describe("previews", () => {
  it("counts the stay from the add time, 30 seconds away for now", () => {
    expect(placementTimes(DEFAULT_SETTINGS, NOW)?.removeAt.toISOString()).toBe(
      "2027-01-01T09:00:40.000Z"
    );
    expect(placementTimes(row({ stayAmount: "" }), NOW)).toBeNull();
  });

  it("adds the year only for far dates", () => {
    expect(formatMoment(new Date("2027-01-01T09:00:00Z"), NOW, TZ)).toBe(
      "Fri 1 Jan, 14:30"
    );
    expect(formatMoment(new Date("2028-01-01T09:00:00Z"), NOW, TZ)).toBe(
      "Sat 1 Jan 2028, 14:30"
    );
  });

  it("names zones the way people write them", () => {
    expect(zoneLabel("Asia/Calcutta")).toBe("Asia/Kolkata");
    expect(zoneLabel("America/New_York")).toBe("America/New York");
  });
});

describe("summarizePlan", () => {
  const plan = (...rows: PlacementSettings[]) => summarizePlan(rows, NOW, TZ);

  it("states times that are true for every playlist", () => {
    expect(plan(row(), row(), row())).toEqual({
      added: "Now",
      removed: "Fri 1 Jan, 14:30",
    });
    expect(plan(later("2026-12-26", "09:00"))).toEqual({
      added: "Sat 26 Dec, 09:00",
      removed: "Sat 2 Jan, 09:00",
    });
  });

  it("says so when a time differs, and only for that time", () => {
    expect(plan(row(), row({ stayAmount: "3" }))).toEqual({
      added: "Now",
      removed: VARIES,
    });
    expect(plan(row(), later("2026-12-26", "09:00"))).toEqual({
      added: VARIES,
      removed: VARIES,
    });
    // Added a day apart, staying a day less: both leave at the same moment.
    expect(
      plan(
        { ...later("2026-12-26", "09:00"), stayAmount: "2" },
        { ...later("2026-12-27", "09:00"), stayAmount: "1" }
      )
    ).toEqual({ added: VARIES, removed: "Mon 28 Dec, 09:00" });
  });

  it("is silent while a row is invalid", () => {
    expect(plan(row(), row({ stayAmount: "" }))).toBeNull();
    expect(plan()).toBeNull();
  });
});

describe("describeSettings", () => {
  it("fits a row in one line", () => {
    expect(describeSettings(row(), NOW, TZ)).toBe("Top · 7 days · Now");
    expect(
      describeSettings(
        {
          ...later("2026-12-26", "09:00"),
          positionMode: "number",
          position: "3",
          stayAmount: "1",
          stayUnit: "hours",
        },
        NOW,
        TZ
      )
    ).toBe("Position 3 · 1 hour · Sat 26 Dec, 09:00");
    expect(describeSettings(row({ stayAmount: "0" }), NOW, TZ)).toBeNull();
  });
});

describe("appendTracks", () => {
  const track = (id: string) => ({
    id,
    title: id,
    artist_name: "",
    album_art_url: null,
    uri: "",
  });
  const ids = (list: { id: string }[]) => list.map((t) => t.id).join("");

  it("keeps order and drops repeats, across batches and within one", () => {
    const first = appendTracks([], ["a", "b", "a"].map(track));
    expect(ids(first)).toBe("ab");
    expect(ids(appendTracks(first, ["b", "c", "c", "d"].map(track)))).toBe("abcd");
  });
});

describe("arrangePlaylists", () => {
  const lists = ["Alpha", "Beta", "Chill", "Deep chill"].map((name) => ({
    id: name[0],
    name,
    cover_url: null,
    follower_count: 0,
    trackCount: 0,
  }));
  const order = (query: string, pinned: string, openId: string | null) =>
    arrangePlaylists(lists, query, new Set(pinned), openId)
      .map((p) => p.id)
      .join("");

  it("puts ticked first, led by the open one, and keeps the rest in order", () => {
    expect(order("", "", null)).toBe("ABCD");
    expect(order("", "BD", null)).toBe("BDAC");
    expect(order("", "BD", "D")).toBe("DBAC");
    expect(order("", "B", "D")).toBe("BDAC");
  });

  it("shows only matches, unsorted, while searching", () => {
    expect(order(" CHILL ", "D", "D")).toBe("CD");
    expect(order("nope", "D", "D")).toBe("");
  });
});

describe("whatIsMissing", () => {
  it("names the first incomplete step", () => {
    const step = (hasTrack: boolean, rows: PlacementSettings[]) =>
      whatIsMissing({ hasTrack, rows, now: NOW })?.step;
    expect(step(false, [])).toBe(1);
    expect(step(true, [])).toBe(2);
    expect(step(true, Array(201).fill(row()))).toBe(2);
    expect(step(true, [row({ stayAmount: "0" })])).toBe(3);
    expect(step(true, [row()])).toBeUndefined();
  });
});

describe("sameSettings", () => {
  it("compares what the user can see", () => {
    expect(sameSettings(row(), row({ position: "9", addDate: "2027-01-01" }))).toBe(true);
    expect(sameSettings(row(), row({ stayAmount: "8" }))).toBe(false);
  });
});
