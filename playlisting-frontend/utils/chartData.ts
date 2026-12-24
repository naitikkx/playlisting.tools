/**
 * Chart maths — turns database rows into the points each Insights chart draws.
 *
 * Pure functions, tested in tests/chartData.test.ts. Every date here is a UTC
 * calendar day ("2026-12-24") or month ("2026-12"), the way the database stores
 * readings. `today` is always passed in, so results never depend on the clock.
 */

// Relative, not "@/": the unit tests run without the path alias.
import { dateFromDayNumber, dayNumber, type Reading } from "./insights";

// ── Daily follower change ──

export interface DailyChange {
  date: string;
  /** null when this day or the day before has no reading. */
  change: number | null;
  /** True for today: more syncs can still move it. */
  partial: boolean;
}

/**
 * One entry per calendar day, from the second day of tracking to the newest
 * reading. A missing reading leaves a gap, because the next difference would
 * cover several days and draw them as one.
 */
export function dailyFollowerChanges(readings: Reading[], today: string): DailyChange[] {
  if (readings.length === 0) return [];
  const byDay = new Map(readings.map((r) => [dayNumber(r.date), r.followers]));
  const days = [...byDay.keys()].sort((a, b) => a - b);

  const result: DailyChange[] = [];
  for (let day = days[0] + 1; day <= days[days.length - 1]; day++) {
    const now = byDay.get(day);
    const before = byDay.get(day - 1);
    const date = dateFromDayNumber(day);
    result.push({
      date,
      change: now === undefined || before === undefined ? null : now - before,
      partial: date === today,
    });
  }
  return result;
}

// ── Track turnover ──

export interface TrackEvent {
  action: "added" | "removed";
  /** ISO timestamp. */
  acted_at: string;
}

export interface MonthlyTurnover {
  /** YYYY-MM */
  month: string;
  added: number;
  removed: number;
}

/**
 * Tracks added and removed per UTC month, from the month tracking started to
 * the current one. Quiet months in between are real zeros, so they are kept.
 *
 * Events before `trackedSince` are ignored: removals were not recorded yet, and
 * only tracks that survived have an "added" event, so those months would lie.
 */
export function monthlyTurnover(
  events: TrackEvent[],
  trackedSince: string,
  today: string
): MonthlyTurnover[] {
  const months = new Map<string, MonthlyTurnover>();
  const lastMonth = today.slice(0, 7);
  let [year, month] = trackedSince.split("-").map(Number);
  for (;;) {
    const key = `${year}-${String(month).padStart(2, "0")}`;
    if (key > lastMonth) break;
    months.set(key, { month: key, added: 0, removed: 0 });
    month++;
    if (month > 12) {
      month = 1;
      year++;
    }
  }

  for (const event of events) {
    const at = new Date(event.acted_at).toISOString(); // always UTC
    if (at.slice(0, 10) < trackedSince) continue;
    const bucket = months.get(at.slice(0, 7));
    if (bucket) bucket[event.action]++;
  }
  return [...months.values()];
}

// ── Track age ──

export interface AgeBin {
  label: string;
  tracks: number;
}

/** Upper limits in whole months; a track exactly 3 months old is in "3–6". */
const AGE_BINS = [
  { label: "< 1 mo", below: 1 },
  { label: "1–3 mo", below: 3 },
  { label: "3–6 mo", below: 6 },
  { label: "6–12 mo", below: 12 },
  { label: "1–2 yr", below: 24 },
  { label: "2+ yr", below: Infinity },
];

/** Whole calendar months between two UTC days: Jan 31 to Feb 28 is 0. */
function monthsBetween(from: string, to: string): number {
  const [fromYear, fromMonth, fromDay] = from.split("-").map(Number);
  const [toYear, toMonth, toDay] = to.split("-").map(Number);
  const months = (toYear - fromYear) * 12 + (toMonth - fromMonth);
  return toDay < fromDay ? months - 1 : months;
}

/** Number of current tracks per age range. Empty when there are no tracks. */
export function trackAgeBins(addedAt: string[], today: string): AgeBin[] {
  if (addedAt.length === 0) return [];
  const bins = AGE_BINS.map(({ label }) => ({ label, tracks: 0 }));
  for (const iso of addedAt) {
    const age = monthsBetween(new Date(iso).toISOString().slice(0, 10), today);
    bins[AGE_BINS.findIndex((bin) => age < bin.below)].tracks++;
  }
  return bins;
}

// ── Top artists ──

export interface ArtistTracks {
  artist: string;
  tracks: number;
}

/**
 * Artists credited on the most tracks. `credits` holds one string per track,
 * such as "A, B". We only have that joined text, so a comma INSIDE a name
 * ("Tyler, The Creator") splits it too; the chart's caption says so.
 */
export function topArtists(credits: (string | null)[], limit = 8): ArtistTracks[] {
  const counts = new Map<string, number>();
  for (const credit of credits) {
    // A Set, so one track never counts twice for the same artist.
    const names = new Set(
      (credit ?? "")
        .split(",")
        .map((name) => name.trim())
        .filter(Boolean)
    );
    for (const name of names) counts.set(name, (counts.get(name) ?? 0) + 1);
  }
  return [...counts]
    .map(([artist, tracks]) => ({ artist, tracks }))
    .sort((a, b) => b.tracks - a.tracks || a.artist.localeCompare(b.artist))
    .slice(0, limit);
}
