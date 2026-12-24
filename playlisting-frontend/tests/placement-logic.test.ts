/**
 * Tests for the scheduler's rules. The code lives with the edge functions, but
 * it is plain TypeScript, so it can be imported and tested here without Deno.
 */
import { describe, expect, it } from "vitest";
import {
  ACTIVE_STATUSES,
  cancelMode,
  canMarkRemoved,
  canUndo,
  clampPosition,
  classifyRemovalError,
  decideRemoval,
  FINISHED_STATUSES,
  isSpotifyId,
  type JobStatus,
  MAX_STAY_MINUTES,
  parseAddAt,
  parseFutureDate,
  parsePosition,
  parseStayMinutes,
  parseTrackInput,
  removalTime,
  validatePlacement,
} from "../../playlisting-backend/supabase/functions/_shared/placement-logic";

const ID = "4iV5W9uYEdYUVa79Axb7Rh";
const NOW = new Date("2026-12-25T10:00:00.000Z");

const ALL_STATUSES: JobStatus[] = [
  "scheduled",
  "adding",
  "in_playlist",
  "removing",
  "removed",
  "cancelled",
  "failed",
  "not_found",
  "removal_blocked",
  "duplicate_found",
];

describe("parseTrackInput", () => {
  it.each([
    `spotify:track:${ID}`,
    `https://open.spotify.com/track/${ID}`,
    `http://open.spotify.com/track/${ID}`,
    `open.spotify.com/track/${ID}`,
    `https://open.spotify.com/track/${ID}/`,
    `https://open.spotify.com/track/${ID}?si=abc123&utm_source=copy-link`,
    `https://open.spotify.com/intl-de/track/${ID}`,
    `https://open.spotify.com/intl-pt/track/${ID}?si=abc`,
    `https://open.spotify.com/intl-pt-BR/track/${ID}`,
    `  https://open.spotify.com/track/${ID}\n`,
  ])("finds the track id in %j", (input) => {
    expect(parseTrackInput(input)).toBe(ID);
  });

  it.each([
    ["an album link", `https://open.spotify.com/album/${ID}`],
    ["a playlist link", `https://open.spotify.com/playlist/${ID}`],
    ["a localised album link", `https://open.spotify.com/intl-de/album/${ID}`],
    ["an episode link", `https://open.spotify.com/episode/${ID}`],
    ["an album URI", `spotify:album:${ID}`],
    ["a playlist URI", `spotify:playlist:${ID}`],
    ["an album link that mentions a track", `https://open.spotify.com/album/${ID}?highlight=spotify:track:${ID}`],
    ["another website", `https://evil.example/open.spotify.com/track/${ID}`],
    ["a lookalike host", `https://open.spotify.com.evil.example/track/${ID}`],
    ["an id that is too short", "https://open.spotify.com/track/abc"],
    ["an id that is too long", `https://open.spotify.com/track/${ID}x`],
    ["a bare id", ID],
    ["a song name", "Never Gonna Give You Up"],
    ["an empty string", ""],
    ["null", null],
    ["a number", 42],
  ])("rejects %s", (_name, input) => {
    expect(parseTrackInput(input)).toBeNull();
  });
});

describe("isSpotifyId", () => {
  it("accepts 22 letters and digits only", () => {
    expect(isSpotifyId(ID)).toBe(true);
    expect(isSpotifyId("../me")).toBe(false);
    expect(isSpotifyId(undefined)).toBe(false);
  });
});

describe("parsePosition", () => {
  it("turns the human position into Spotify's zero-based one", () => {
    expect(parsePosition("top")).toEqual({ ok: true, value: 0 });
    expect(parsePosition(1)).toEqual({ ok: true, value: 0 });
    expect(parsePosition(5)).toEqual({ ok: true, value: 4 });
  });
  it.each([0, -1, 1.5, "3", "bottom", null, undefined, NaN, Infinity])("rejects %j", (v) => {
    expect(parsePosition(v).ok).toBe(false);
  });
});

describe("parseStayMinutes", () => {
  it("accepts 1 minute up to exactly 3,650 days", () => {
    expect(parseStayMinutes(1).ok).toBe(true);
    expect(MAX_STAY_MINUTES).toBe(5_256_000);
    expect(parseStayMinutes(MAX_STAY_MINUTES).ok).toBe(true);
    expect(parseStayMinutes(MAX_STAY_MINUTES + 1).ok).toBe(false);
  });
  it.each([0, -5, 1.5, "60", null, NaN])("rejects %j", (v) => {
    expect(parseStayMinutes(v).ok).toBe(false);
  });
});

describe("parseAddAt", () => {
  it('"now" means due in 30 seconds', () => {
    expect(parseAddAt("now", NOW)).toEqual({
      ok: true,
      value: new Date("2026-12-25T10:00:30.000Z"),
    });
  });
  it("keeps the exact instant of a future date, whatever its time zone", () => {
    const result = parseAddAt("2026-12-25T18:00:00+05:30", NOW);
    expect(result).toEqual({ ok: true, value: new Date("2026-12-25T12:30:00.000Z") });
  });
  it("rejects the past, and this very moment", () => {
    expect(parseAddAt("2026-12-25T09:59:59Z", NOW).ok).toBe(false);
    expect(parseAddAt("2026-12-25T10:00:00Z", NOW).ok).toBe(false);
  });
  it.each(["2026-12-26T10:00:00", "2026-12-26", "tomorrow", "", null, 1798279200000])(
    "rejects %j, which has no time zone or is no date",
    (v) => expect(parseAddAt(v, NOW).ok).toBe(false)
  );
  it("rejects impossible and absurdly distant dates", () => {
    expect(parseAddAt("2026-13-45T10:00:00Z", NOW).ok).toBe(false);
    expect(parseAddAt("9999-01-01T00:00:00Z", NOW).ok).toBe(false);
  });
});

describe("parseFutureDate", () => {
  it("names the field in its message", () => {
    expect(parseFutureDate("2020-01-01T00:00:00Z", NOW, "Removal time")).toEqual({
      ok: false,
      error: "Removal time must be in the future",
    });
  });
});

describe("validatePlacement", () => {
  const input = { position: 3, stay_minutes: 60, add_at: "now" };

  it("returns clean values with the expected removal time", () => {
    expect(validatePlacement(input, NOW)).toEqual({
      ok: true,
      value: {
        position: 2,
        stay_minutes: 60,
        add_at: new Date("2026-12-25T10:00:30.000Z"),
        remove_at: new Date("2026-12-25T11:00:30.000Z"),
      },
    });
  });
  it.each([{ position: 0 }, { stay_minutes: 0 }, { add_at: "2020-01-01T00:00:00Z" }])(
    "fails when one field is wrong: %j",
    (wrong) => expect(validatePlacement({ ...input, ...wrong }, NOW).ok).toBe(false)
  );
});

describe("removalTime", () => {
  it("adds the stay to the real add time", () => {
    expect(removalTime(NOW, 7 * 24 * 60).toISOString()).toBe("2027-01-01T10:00:00.000Z");
  });
});

describe("clampPosition", () => {
  it("puts a position past the end at the end", () => {
    expect(clampPosition(998, 12)).toBe(12);
    expect(clampPosition(12, 12)).toBe(12);
    expect(clampPosition(3, 0)).toBe(0);
  });
  it("leaves a position inside the playlist alone", () => {
    expect(clampPosition(0, 12)).toBe(0);
    expect(clampPosition(5, 12)).toBe(5);
  });
});

describe("decideRemoval", () => {
  it("removes only when there is exactly one copy", () => {
    expect(decideRemoval(0)).toBe("not_found");
    expect(decideRemoval(1)).toBe("remove");
    expect(decideRemoval(2)).toBe("duplicate_found");
    expect(decideRemoval(7)).toBe("duplicate_found");
  });
});

describe("classifyRemovalError", () => {
  it.each([401, 403, 404])("%i is blocked", (s) => expect(classifyRemovalError(s)).toBe("blocked"));
  it.each([0, 400, 429, 500, 502, 503])("%i is tried again", (s) =>
    expect(classifyRemovalError(s)).toBe("retry")
  );
});

describe("canUndo", () => {
  const created_at = NOW.toISOString();
  const job = (status: JobStatus, seconds: number) => ({
    status,
    created_at,
    add_at: new Date(NOW.getTime() + seconds * 1000).toISOString(),
  });

  it("allows a waiting job that was due within a minute of creation", () => {
    expect(canUndo(job("scheduled", 30))).toBe(true);
    expect(canUndo(job("scheduled", 60))).toBe(true);
    expect(canUndo(job("scheduled", 61))).toBe(false);
  });
  it.each(ALL_STATUSES.filter((s) => s !== "scheduled"))("refuses once the job is %s", (s) => {
    expect(canUndo(job(s, 30))).toBe(false);
  });
});

describe("cancelMode", () => {
  it("drops a scheduled job without touching the playlist", () => {
    expect(cancelMode({ kind: "placement", status: "scheduled" })).toBe("cancel");
  });
  it.each<JobStatus>(["in_playlist", "duplicate_found", "removal_blocked"])(
    "runs safe removal at once for a placement that is %s",
    (status) => expect(cancelMode({ kind: "placement", status })).toBe("remove_now")
  );
  it.each<JobStatus>(["in_playlist", "duplicate_found", "removal_blocked"])(
    "never removes the track when a removal-only job is cancelled (%s)",
    (status) => expect(cancelMode({ kind: "removal", status })).toBe("cancel")
  );
  it.each<JobStatus>(["adding", "removing", "removed", "cancelled", "failed", "not_found"])(
    "is not available while %s",
    (status) => expect(cancelMode({ kind: "placement", status })).toBeNull()
  );
});

describe("canMarkRemoved", () => {
  it("is for failed and removing jobs only", () => {
    expect(ALL_STATUSES.filter(canMarkRemoved)).toEqual(["removing", "failed"]);
  });
});

describe("FINISHED_STATUSES", () => {
  it("never includes a job that still has work to do", () => {
    const active = ALL_STATUSES.filter((s) => !FINISHED_STATUSES.includes(s));
    expect(active).toEqual(["scheduled", "adding", "in_playlist", "removing"]);
    expect(ACTIVE_STATUSES).toEqual(active);
  });
});
