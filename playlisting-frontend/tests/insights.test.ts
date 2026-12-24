import { describe, expect, it } from "vitest";
import {
  computeInsights,
  DEFAULT_THRESHOLDS,
  type Reading,
} from "../utils/insights";

/** Consecutive days starting 1 December 2026. */
const series = (values: number[]): Reading[] =>
  values.map((followers, i) => ({
    date: `2026-12-${String(i + 1).padStart(2, "0")}`,
    followers,
  }));

describe("computeInsights", () => {
  it("returns no numbers without readings", () => {
    const r = computeInsights([]);
    expect(r).toMatchObject({
      followers: null,
      lastDate: null,
      daysTracked: 0,
      collecting: true,
      change30: null,
      spike: null,
    });
  });

  it("collects until there are 7 days of readings", () => {
    const six = computeInsights(series([10, 11, 12, 13, 14, 15]));
    expect(six.collecting).toBe(true);
    expect(six.avg7).toBeNull();
    expect(six.avg30).toBeNull();
    expect(six.growth7Pct).toBeNull();
    expect(six.daysTracked).toBe(6);

    const seven = computeInsights(series([10, 11, 12, 13, 14, 15, 16]));
    expect(seven.collecting).toBe(false);
    expect(seven.avg7).toBe(1);
  });

  it("computes the average, total and percentage, with decline as negative", () => {
    const up = computeInsights(series([100, 110, 120, 130, 140, 150, 160, 170]));
    expect(up.avg7).toBe(10);
    expect(up.growth7Pct).toBeCloseTo(70);

    const down = computeInsights(series([170, 160, 150, 140, 130, 120, 110, 100]));
    expect(down.avg7).toBe(-10);
    expect(down.change30).toBe(-70);
  });

  it("starts each window at the oldest reading inside it", () => {
    // 100 a day for 10 days, then 10 a day for 7: only the slow week counts.
    const values = [0];
    for (let i = 0; i < 10; i++) values.push(values[i] + 100);
    for (let i = 0; i < 7; i++) values.push(values.at(-1)! + 10);
    const r = computeInsights(series(values));
    expect(r.avg7).toBe(10);
    expect(r.growth7Pct).toBeCloseTo(7);
    expect(r.change30).toBe(1070);
    expect(r.avg30).toBeCloseTo(1070 / 17);
  });

  it("divides by the real number of days when some are missing", () => {
    const all = series([0, 10, 20, 30, 40, 50, 60, 70, 80, 90]);
    // Newest is day 10, so the window opens on day 3, which is missing.
    const r = computeInsights(all.filter((_, i) => i !== 2));
    expect(r.avg7).toBe(10);
  });

  it("does not depend on the order of the input", () => {
    const readings = series([100, 110, 120, 130, 140, 150, 160, 170]);
    expect(computeInsights([...readings].reverse())).toEqual(
      computeInsights(readings)
    );
  });

  it("gives no percentage when growing from zero", () => {
    expect(computeInsights(series([0, 1, 2, 3, 4, 5, 6, 7])).growth7Pct).toBeNull();
  });

  it("counts days outside the loaded readings", () => {
    const r = computeInsights(series([10, 11, 12]), DEFAULT_THRESHOLDS, 90);
    expect(r.daysTracked).toBe(90);
    expect(r.collecting).toBe(false);
    expect(r.avg7).toBe(1);
  });
});

describe("spikes", () => {
  const usual20 = [0, 20, 40, 60, 80, 100, 120, 140];

  it("flags a day at exactly 5x the average and 100 followers", () => {
    expect(computeInsights(series([...usual20, 240])).spike).toEqual({
      date: "2026-12-09",
      gain: 100,
      baseline: 20,
    });
  });

  it("ignores a gain below the minimum, even at 5x", () => {
    expect(computeInsights(series([0, 2, 4, 6, 8, 10, 12, 14, 64])).spike).toBeNull();
  });

  it("ignores a gain below 5x, even above the minimum", () => {
    expect(
      computeInsights(series([0, 30, 60, 90, 120, 150, 180, 210, 350])).spike
    ).toBeNull();
  });

  it("uses custom thresholds", () => {
    const readings = series([0, 2, 4, 6, 8, 10, 12, 14, 64]);
    expect(
      computeInsights(readings, { multiplier: 5, minFollowers: 50 }).spike
    ).not.toBeNull();
  });

  it("needs 7 days of readings before the day being judged", () => {
    expect(computeInsights(series([0, 1, 2, 3, 4, 5, 500])).spike).toBeNull();
    expect(computeInsights(series([0, 1, 2, 3, 4, 5, 6, 500])).spike).not.toBeNull();
  });

  it("does not judge a day that follows a gap", () => {
    const readings = series([...usual20, 160, 900]).filter((_, i) => i !== 8);
    const r = computeInsights(readings);
    expect(r.dailyGain).toBeNull();
    expect(r.spike).toBeNull();
  });

  it("flags a big day after a week of losses", () => {
    const r = computeInsights(series([70, 60, 50, 40, 30, 20, 10, 0, 100]));
    expect(r.spike?.baseline).toBe(-10);
  });
});

// Readings are taken on every sync, so the newest day is usually incomplete.
describe("spikes on the last completed day", () => {
  const usual20 = [0, 20, 40, 60, 80, 100, 120, 140]; // 1 to 8 December

  it("keeps a spike flagged after a quiet partial day", () => {
    expect(computeInsights(series([...usual20, 340, 342])).spike).toEqual({
      date: "2026-12-09",
      gain: 200,
      baseline: 20,
    });
  });

  it("flags a spike on the partial day itself", () => {
    expect(computeInsights(series([...usual20, 160, 360])).spike).toEqual({
      date: "2026-12-10",
      gain: 200,
      baseline: 20,
    });
  });

  it("reports the larger gain when both days qualify", () => {
    const both = { multiplier: 2, minFollowers: 100 };
    // Day 9 gains 200. Day 10 is judged against days 2 to 9: 320 / 7 a day.
    const larger = computeInsights(series([...usual20, 340, 840]), both).spike;
    expect(larger).toMatchObject({ date: "2026-12-10", gain: 500 });
    expect(larger?.baseline).toBeCloseTo(320 / 7);

    expect(computeInsights(series([...usual20, 340, 460]), both).spike).toEqual({
      date: "2026-12-09",
      gain: 200,
      baseline: 20,
    });
  });

  it("flags nothing when a missing day separates the two", () => {
    // 9 December jumps, 10 December is missing, 11 December is the newest.
    const readings = series([...usual20, 340, 341, 900]).filter((_, i) => i !== 9);
    expect(computeInsights(readings).spike).toBeNull();
  });

  it("does not judge a completed day that itself follows a gap", () => {
    // 9 December is missing, so 10 December covers two days of growth.
    const readings = series([...usual20, 160, 900, 901]).filter((_, i) => i !== 8);
    expect(computeInsights(readings).spike).toBeNull();
  });

  it("needs 7 days of readings before the completed day", () => {
    expect(computeInsights(series([0, 1, 2, 3, 4, 5, 500, 501])).spike).toBeNull();
    expect(
      computeInsights(series([0, 1, 2, 3, 4, 5, 6, 500, 501])).spike?.date
    ).toBe("2026-12-08");
  });

  it("clears two days after the spike", () => {
    expect(computeInsights(series([...usual20, 340, 360, 361])).spike).toBeNull();
  });
});
