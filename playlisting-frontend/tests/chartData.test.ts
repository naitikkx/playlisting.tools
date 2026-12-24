import { afterEach, describe, expect, it } from "vitest";
import {
  dailyFollowerChanges,
  monthlyTurnover,
  topArtists,
  trackAgeBins,
  type TrackEvent,
} from "../utils/chartData";
import { describeDay, formatDay, formatMonth } from "../utils/insightsFormat";
import { fetchAllRows, PAGE_SIZE } from "../utils/paging";

describe("dailyFollowerChanges", () => {
  it("leaves a gap for a missing day instead of merging two days", () => {
    const readings = [
      { date: "2026-12-20", followers: 100 },
      { date: "2026-12-21", followers: 112 },
      // 22 December has no reading
      { date: "2026-12-23", followers: 150 },
      { date: "2026-12-24", followers: 145 },
    ];
    expect(dailyFollowerChanges(readings, "2026-12-25")).toEqual([
      { date: "2026-12-21", change: 12, partial: false },
      { date: "2026-12-22", change: null, partial: false },
      { date: "2026-12-23", change: null, partial: false },
      { date: "2026-12-24", change: -5, partial: false },
    ]);
  });

  it("marks today as partial", () => {
    const readings = [
      { date: "2026-12-31", followers: 10 },
      { date: "2027-01-01", followers: 13 },
    ];
    expect(dailyFollowerChanges(readings, "2027-01-01")).toEqual([
      { date: "2027-01-01", change: 3, partial: true },
    ]);
  });

  it("has nothing to draw with fewer than two readings", () => {
    expect(dailyFollowerChanges([], "2026-12-25")).toEqual([]);
    expect(
      dailyFollowerChanges([{ date: "2026-12-25", followers: 5 }], "2026-12-25")
    ).toEqual([]);
  });
});

describe("monthlyTurnover", () => {
  const event = (action: TrackEvent["action"], acted_at: string) => ({
    action,
    acted_at,
  });

  it("starts at the tracking date and keeps quiet months as zero", () => {
    const events = [
      event("added", "2026-09-15T10:00:00Z"), // before tracking
      event("added", "2026-10-09T23:59:59Z"), // same month, one day too early
      event("added", "2026-10-10T00:00:00Z"),
      event("removed", "2026-10-20T10:00:00Z"),
      event("added", "2026-12-01T10:00:00Z"),
      event("added", "2026-12-02T10:00:00Z"),
    ];
    expect(monthlyTurnover(events, "2026-10-10", "2026-12-25")).toEqual([
      { month: "2026-10", added: 1, removed: 1 },
      { month: "2026-11", added: 0, removed: 0 },
      { month: "2026-12", added: 2, removed: 0 },
    ]);
  });

  it("puts an event in its UTC month, whatever offset it was written with", () => {
    const events = [event("added", "2026-12-31T23:30:00-05:00")];
    expect(monthlyTurnover(events, "2026-12-01", "2027-01-05")).toEqual([
      { month: "2026-12", added: 0, removed: 0 },
      { month: "2027-01", added: 1, removed: 0 },
    ]);
  });
});

describe("trackAgeBins", () => {
  it("puts each track in its range, with limits in the older one", () => {
    const today = "2026-12-25";
    const bins = trackAgeBins(
      [
        "2026-12-25T08:00:00Z", // today
        "2026-11-26T08:00:00Z", // one day short of a month
        "2026-11-25T08:00:00Z", // exactly 1 month
        "2026-09-26T08:00:00Z", // one day short of 3 months
        "2026-09-25T08:00:00Z", // exactly 3 months
        "2026-06-25T08:00:00Z", // exactly 6 months
        "2025-12-25T08:00:00Z", // exactly 1 year
        "2024-12-25T08:00:00Z", // exactly 2 years
        "2019-01-01T08:00:00Z",
      ],
      today
    );
    expect(bins.map((b) => b.tracks)).toEqual([2, 2, 1, 1, 1, 2]);
  });

  it("keeps empty ranges, but returns nothing without tracks", () => {
    expect(trackAgeBins(["2020-01-01T00:00:00Z"], "2026-12-25")).toHaveLength(6);
    expect(trackAgeBins([], "2026-12-25")).toEqual([]);
  });
});

describe("topArtists", () => {
  it("counts every credited artist, most tracks first, then by name", () => {
    expect(topArtists(["Clairo", "Mitski, Clairo", "Beabadoobee", null])).toEqual([
      { artist: "Clairo", tracks: 2 },
      { artist: "Beabadoobee", tracks: 1 },
      { artist: "Mitski", tracks: 1 },
    ]);
  });

  it("counts an artist once per track and respects the limit", () => {
    expect(topArtists(["A, A", "B, A"], 1)).toEqual([{ artist: "A", tracks: 2 }]);
  });
});

describe("date labels", () => {
  const original = process.env.TZ;
  afterEach(() => {
    if (original === undefined) delete process.env.TZ;
    else process.env.TZ = original;
  });

  it.each(["America/Los_Angeles", "UTC", "Pacific/Auckland"])(
    "shows the stored day and month in %s",
    (zone) => {
      process.env.TZ = zone;
      expect(formatDay("2026-12-01")).toMatch(/\b1\b/);
      expect(formatDay("2026-12-01", true)).toContain("2026");
      expect(formatMonth("2027-01")).toContain("2027");
    }
  );
});

describe("describeDay", () => {
  it("names today and yesterday, and dates anything older", () => {
    expect(describeDay("2027-01-01", "2027-01-01")).toBe("today so far");
    expect(describeDay("2026-12-31", "2027-01-01")).toBe("yesterday");
    expect(describeDay("2026-12-30", "2027-01-01")).toMatch(/^on .*30/);
  });
});

describe("fetchAllRows", () => {
  /** A table of `size` rows that returns at most PAGE_SIZE, like Supabase. */
  const table = (size: number) => {
    const calls: [number, number][] = [];
    const fetchPage = async (from: number, to: number) => {
      calls.push([from, to]);
      const length = Math.max(0, Math.min(size, to + 1) - from);
      return { data: Array.from({ length }, (_, i) => from + i), error: null };
    };
    return { calls, fetchPage };
  };

  it("reads past 1000 rows, each exactly once", async () => {
    const { calls, fetchPage } = table(2300);
    const rows = await fetchAllRows<number>(fetchPage);
    expect(rows).toHaveLength(2300);
    expect(new Set(rows).size).toBe(2300);
    expect(calls).toEqual([
      [0, 999],
      [1000, 1999],
      [2000, 2999],
    ]);
  });

  it("checks for more when the last page is exactly full", async () => {
    const { calls, fetchPage } = table(PAGE_SIZE);
    expect(await fetchAllRows(fetchPage)).toHaveLength(PAGE_SIZE);
    expect(calls).toHaveLength(2);
  });

  it("throws the database error", async () => {
    const error = { message: "boom" };
    await expect(fetchAllRows(async () => ({ data: null, error }))).rejects.toBe(error);
  });
});
