/**
 * Insights maths — turns daily follower readings into growth numbers and spikes.
 *
 * Pure functions with no imports: numbers in, numbers out. That is what makes
 * them easy to unit-test (tests/insights.test.ts) and safe to use anywhere.
 *
 * Vocabulary
 *   reading   one follower count for one playlist on one UTC day
 *   window    the last N days, counted back from the newest reading
 *   baseline  the average daily gain BEFORE the day being judged
 */

export interface Reading {
  /** UTC day, YYYY-MM-DD. */
  date: string;
  followers: number;
}

export interface SpikeThresholds {
  /** A day must gain at least this many times the baseline. */
  multiplier: number;
  /** ...and at least this many followers. */
  minFollowers: number;
}

export interface Spike {
  /** The day that spiked, YYYY-MM-DD. */
  date: string;
  gain: number;
  /** Average daily gain over the 7 days before that day. Can be 0 or negative. */
  baseline: number;
}

export interface Insights {
  /** Follower count at the newest reading; null when there are none. */
  followers: number | null;
  /** Day of the newest reading. */
  lastDate: string | null;
  /** How many days have a reading. */
  daysTracked: number;
  /** True until MIN_HISTORY_DAYS readings exist; averages and growth are null. */
  collecting: boolean;
  avg7: number | null;
  avg30: number | null;
  change30: number | null;
  /** Percent, so 12.5 means 12.5%. */
  growth7Pct: number | null;
  /** Gain on the newest day; null when the day before it has no reading. */
  dailyGain: number | null;
  /** Spike on the newest day or the day before it, whichever gained more. */
  spike: Spike | null;
}

export const DEFAULT_THRESHOLDS: SpikeThresholds = {
  multiplier: 5,
  minFollowers: 100,
};

export const MIN_HISTORY_DAYS = 7;

const MS_PER_DAY = 86_400_000;

/** Days since 1970 for a YYYY-MM-DD date, so days can be subtracted. */
export function dayNumber(date: string): number {
  return Math.round(Date.parse(`${date}T00:00:00Z`) / MS_PER_DAY);
}

/** The reverse: a day number back to YYYY-MM-DD. */
export function dateFromDayNumber(day: number): string {
  return new Date(day * MS_PER_DAY).toISOString().slice(0, 10);
}

/**
 * Change across the last `days` days, from the OLDEST reading inside the window
 * to the newest. Dividing by the days between those two readings (not by
 * `days`) keeps the average right when tracking is young or days are missing.
 * Expects at least one reading, oldest first. Null when there is only one
 * reading in the window, because there is nothing to compare it with.
 */
function windowChange(readings: Reading[], days: number) {
  const last = readings[readings.length - 1];
  const start = dayNumber(last.date) - days;
  const base = readings.find((r) => dayNumber(r.date) >= start) ?? last;
  const span = dayNumber(last.date) - dayNumber(base.date);
  if (span <= 0) return null;
  const total = last.followers - base.followers;
  return { total, perDay: total / span, from: base.followers };
}

function sortByDate(readings: Reading[]): Reading[] {
  return [...readings].sort((a, b) => a.date.localeCompare(b.date));
}

/**
 * Gain on the day at `index`. Null unless the reading before it is from exactly
 * one day earlier: after a gap, the difference covers several days and would
 * look like a spike.
 */
function dailyGain(readings: Reading[], index: number): number | null {
  const day = readings[index];
  const previous = readings[index - 1];
  if (!previous || dayNumber(day.date) - dayNumber(previous.date) !== 1) return null;
  return day.followers - previous.followers;
}

/** The day at `index` as a spike, or null when it does not pass both limits. */
function findSpike(
  readings: Reading[],
  index: number,
  daysTracked: number,
  thresholds: SpikeThresholds
): Spike | null {
  const gain = dailyGain(readings, index);
  if (gain === null) return null;

  // Counted from the full history, not only the readings that were loaded.
  const daysBefore = daysTracked - (readings.length - index);
  if (daysBefore < MIN_HISTORY_DAYS) return null;

  // The baseline leaves out the day being judged. Otherwise a big day would
  // raise its own average and hide itself.
  const baseline = windowChange(readings.slice(0, index), 7)?.perDay;
  if (baseline === undefined) return null;

  const passes =
    gain >= thresholds.minFollowers && gain >= thresholds.multiplier * baseline;
  return passes ? { date: readings[index].date, gain, baseline } : null;
}

function largerSpike(newest: Spike | null, dayBefore: Spike | null): Spike | null {
  if (!newest || !dayBefore) return newest ?? dayBefore;
  return dayBefore.gain > newest.gain ? dayBefore : newest;
}

/**
 * All the numbers for one playlist.
 *
 * `totalDays` is the number of readings that exist in the database. Pass it when
 * `input` holds only the recent ones, so "days tracked" counts the full history.
 */
export function computeInsights(
  input: Reading[],
  thresholds: SpikeThresholds = DEFAULT_THRESHOLDS,
  totalDays: number = input.length
): Insights {
  const readings = sortByDate(input);
  const daysTracked = Math.max(totalDays, readings.length);
  const collecting = daysTracked < MIN_HISTORY_DAYS;
  const last = readings.at(-1);

  if (!last) {
    return {
      followers: null,
      lastDate: null,
      daysTracked,
      collecting,
      avg7: null,
      avg30: null,
      change30: null,
      growth7Pct: null,
      dailyGain: null,
      spike: null,
    };
  }

  const week = windowChange(readings, 7);
  const month = windowChange(readings, 30);

  // Deliberately different from the reference app, which judges only the newest
  // day. It reads followers once a day, so its newest day is always complete. We
  // read on every sync: just after 00:00 UTC the newest day is almost empty, and
  // yesterday's spike would vanish. So the day before is judged too, which keeps
  // a spike flagged until the end of the following UTC day.
  const newest = readings.length - 1;
  const newestGain = dailyGain(readings, newest);
  const spike = largerSpike(
    findSpike(readings, newest, daysTracked, thresholds),
    // No newest gain means a gap, so the reading before is not from yesterday.
    newestGain === null
      ? null
      : findSpike(readings, newest - 1, daysTracked, thresholds)
  );

  return {
    followers: last.followers,
    lastDate: last.date,
    daysTracked,
    collecting,
    avg7: collecting ? null : week?.perDay ?? 0,
    avg30: collecting ? null : month?.perDay ?? 0,
    change30: month?.total ?? 0,
    growth7Pct:
      collecting || !week || week.from === 0
        ? null
        : (week.total / week.from) * 100,
    dailyGain: newestGain,
    spike,
  };
}
