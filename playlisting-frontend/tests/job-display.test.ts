import { describe, expect, it } from "vitest";
import {
  describePosition,
  describeTimes,
  errorDetail,
  explainAttention,
  groupJobs,
  localInputToIso,
  statusLabel,
  timeUntil,
} from "@/utils/jobDisplay";
import type { JobStatus, PlacementJob } from "@/utils/placements";

const NOW = new Date("2026-12-25T12:00:00Z").getTime();

function job(status: JobStatus, over: Partial<PlacementJob> = {}): PlacementJob {
  return {
    id: status,
    playlist_id: "p",
    track_id: "t",
    kind: "placement",
    position: 0,
    add_at: "2026-12-26T12:00:00Z",
    stay_minutes: 1440,
    remove_at: "2026-12-28T12:00:00Z",
    status,
    error: null,
    added_at: null,
    removed_at: null,
    created_at: "2026-12-20T12:00:00Z",
    updated_at: "2026-12-20T12:00:00Z",
    track: { title: "Song", artist_name: "Artist", album_art_url: null },
    playlist: { name: "List" },
    ...over,
  };
}

describe("groupJobs", () => {
  it("puts every status in exactly one group, soonest active job first", () => {
    const groups = groupJobs([
      job("in_playlist"),
      job("scheduled"),
      job("removing"),
      job("adding"),
      job("removed"),
      job("cancelled"),
      job("failed"),
      job("not_found"),
      job("removal_blocked"),
      job("duplicate_found"),
    ]);
    expect(groups.active.map((j) => j.status)).toEqual([
      "removing",
      "adding",
      "scheduled",
      "in_playlist",
    ]);
    expect(groups.finished).toHaveLength(2);
    expect(groups.attention).toHaveLength(4);
  });
});

describe("explainAttention", () => {
  it("names the button the row really shows", () => {
    const added = { added_at: "2026-12-21T12:00:00Z" };
    expect(explainAttention(job("duplicate_found", added))).toContain("press Remove now");
    // Cancel drops a removal-only job, so it must not be sold as a retry.
    expect(explainAttention(job("duplicate_found", { kind: "removal" }))).toContain(
      "schedule the removal again"
    );
  });

  it("does not claim a track was not added when the server is unsure", () => {
    expect(explainAttention(job("failed"))).toContain("was not added");
    expect(
      explainAttention(job("failed", { error: "Check it: the track may have been added." }))
    ).not.toContain("was not added");
  });

  it("is silent for healthy jobs", () => {
    expect(explainAttention(job("in_playlist"))).toBeNull();
  });
});

it("words the odd cases", () => {
  expect(statusLabel(job("in_playlist", { kind: "removal" }))).toBe("Removal scheduled");
  expect(describePosition(0)).toBe("Top");
  expect(describePosition(4)).toBe("Position 5");
  expect(describePosition(null)).toBeNull();
  expect(errorDetail(job("not_found", { error: "gone" }))).toBeNull();
  expect(describeTimes(job("in_playlist"), NOW).hint).toBe("in 3 days");
  expect(timeUntil("2026-12-25T11:00:00Z", NOW)).toBe("due now");
});

it("keeps the instant when adding the UTC offset", () => {
  const iso = localInputToIso("2026-12-28T14:00");
  expect(iso).toMatch(/^2026-12-28T14:00:00[+-]\d{2}:\d{2}$/);
  expect(new Date(iso!).getTime()).toBe(new Date("2026-12-28T14:00").getTime());
  expect(localInputToIso("")).toBeNull();
});
