/**
 * The logic behind the "Schedule a track" form, with no React and no network.
 *
 * The dialog keeps what the user typed as plain strings (a half-typed number is
 * not a number yet) and asks this file everything else: is it valid, what will
 * happen, what do we send. Each function takes the current time as an argument
 * instead of reading the clock, which is what makes the rules testable
 * (tests/scheduleForm.test.ts).
 *
 * The server checks all of this again; see
 * playlisting-backend/supabase/functions/_shared/placement-logic.ts.
 */

import {
  MAX_STAY_MINUTES,
  NOW_DELAY_MS,
  type PlacementInput,
} from "@/utils/placements";
import type { PlaylistSummary, SearchTrack } from "@/types/db";

const MINUTE_MS = 60_000;
/** "Later" starts this far ahead, so the suggested time is valid right away. */
const LATER_DEFAULT_MS = 5 * MINUTE_MS;
/** The server's limit for one request. */
const MAX_PLAYLISTS = 200;

// ────────────────────────────────────────────────────────────
// Track input
// ────────────────────────────────────────────────────────────

/**
 * What did the user put in the track box?
 *   "link"      a Spotify track link or URI: look it up
 *   "bad-link"  a link, but not to a Spotify track (an album, another site)
 *   "search"    anything else is words to search for
 */
export function classifyTrackInput(
  text: string
): "empty" | "link" | "bad-link" | "search" {
  const input = text.trim();
  if (!input) return "empty";
  if (/^spotify:track:[A-Za-z0-9]{22}$/.test(input)) return "link";
  if (/^spotify:[a-z]+:/i.test(input)) return "bad-link";

  const hasScheme = /^https?:\/\//i.test(input);
  if (!hasScheme && !/^[a-z]+\.spotify\.com\//i.test(input)) return "search";
  try {
    const url = new URL(hasScheme ? input : `https://${input}`);
    const isTrack =
      url.hostname === "open.spotify.com" &&
      /^(\/intl-[A-Za-z]{2,3}(-[A-Za-z]{2})?)?\/track\/[A-Za-z0-9]{22}\/?$/.test(
        url.pathname
      );
    return isTrack ? "link" : "bad-link";
  } catch {
    return "bad-link";
  }
}

/**
 * Add a batch of search results to the ones already listed. Spotify can repeat a
 * track in a later batch, and two rows with one id would confuse both React and
 * the highlight, so repeats are dropped.
 */
export function appendTracks(
  listed: SearchTrack[],
  batch: SearchTrack[]
): SearchTrack[] {
  const seen = new Set(listed.map((track) => track.id));
  const fresh = batch.filter((track) => {
    if (seen.has(track.id)) return false;
    seen.add(track.id);
    return true;
  });
  return [...listed, ...fresh];
}

// ────────────────────────────────────────────────────────────
// Playlist list
// ────────────────────────────────────────────────────────────

/**
 * The playlists to show, in order. With search text: the matches, as they come.
 * Without: the pinned (ticked) ones first, the open one leading, then the rest.
 */
export function arrangePlaylists(
  playlists: PlaylistSummary[],
  query: string,
  pinned: Set<string>,
  openId: string | null
): PlaylistSummary[] {
  const text = query.trim().toLocaleLowerCase();
  if (text) {
    return playlists.filter((p) => p.name.toLocaleLowerCase().includes(text));
  }
  const rank = (p: PlaylistSummary) =>
    (pinned.has(p.id) ? 0 : 2) + (p.id === openId ? 0 : 1);
  // sort() keeps equal ranks in their original (alphabetical) order.
  return [...playlists].sort((a, b) => rank(a) - rank(b));
}

// ────────────────────────────────────────────────────────────
// Settings: position, stay, add time
// ────────────────────────────────────────────────────────────

export type StayUnit = "minutes" | "hours" | "days";

const MINUTES_PER_UNIT: Record<StayUnit, number> = {
  minutes: 1,
  hours: 60,
  days: 24 * 60,
};

/** One row of controls, exactly as typed. */
export interface PlacementSettings {
  positionMode: "top" | "number";
  /** Only used when positionMode is "number". */
  position: string;
  stayAmount: string;
  stayUnit: StayUnit;
  addMode: "now" | "later";
  /** YYYY-MM-DD and HH:MM in the user's time zone. Only used for "later". */
  addDate: string;
  addTime: string;
}

export const DEFAULT_SETTINGS: PlacementSettings = {
  positionMode: "top",
  // 1 is the same as Top, so the first number worth suggesting is 2.
  position: "2",
  stayAmount: "7",
  stayUnit: "days",
  addMode: "now",
  addDate: "",
  addTime: "",
};

const pad = (n: number) => String(n).padStart(2, "0");

/** A date as native date and time inputs want it: local, not UTC. */
export function toDateAndTime(date: Date): { date: string; time: string } {
  return {
    date: `${String(date.getFullYear()).padStart(4, "0")}-${pad(date.getMonth() + 1)}-${pad(date.getDate())}`,
    time: `${pad(date.getHours())}:${pad(date.getMinutes())}`,
  };
}

/** Switch to "Later", suggesting 5 minutes from now unless a time was set. */
export function switchToLater(
  settings: PlacementSettings,
  now: Date
): PlacementSettings {
  if (settings.addDate && settings.addTime) {
    return { ...settings, addMode: "later" };
  }
  // Round up to a whole minute: the inputs have no seconds.
  const suggested = new Date(
    Math.ceil((now.getTime() + LATER_DEFAULT_MS) / MINUTE_MS) * MINUTE_MS
  );
  const { date, time } = toDateAndTime(suggested);
  return { ...settings, addMode: "later", addDate: date, addTime: time };
}

/** Whole numbers only: "2.5", "-1" and "" are all null. */
function wholeNumber(text: string): number | null {
  const trimmed = text.trim();
  if (!/^\d+$/.test(trimmed)) return null;
  const value = Number(trimmed);
  return value >= 1 ? value : null;
}

/** Message per field; a missing key means the field is fine. */
export interface SettingsErrors {
  position?: string;
  stay?: string;
  date?: string;
  time?: string;
}

export function validateSettings(
  settings: PlacementSettings,
  now: Date
): SettingsErrors {
  const errors: SettingsErrors = {};

  if (settings.positionMode === "number" && !wholeNumber(settings.position)) {
    errors.position = "Enter a whole number from 1";
  }

  const amount = wholeNumber(settings.stayAmount);
  if (!amount) {
    errors.stay = "Enter a whole number from 1";
  } else if (amount * MINUTES_PER_UNIT[settings.stayUnit] > MAX_STAY_MINUTES) {
    errors.stay = "3,650 days at most";
  }

  if (settings.addMode === "later") {
    const today = toDateAndTime(now).date;
    const at = new Date(`${settings.addDate}T${settings.addTime}`);
    if (!/^\d{4}-\d{2}-\d{2}$/.test(settings.addDate)) {
      errors.date = "Choose a date";
    } else if (settings.addDate < today) {
      errors.date = "Past dates cannot be scheduled";
    } else if (!settings.addTime || Number.isNaN(at.getTime())) {
      errors.time = "Choose a time";
    } else if (toDateAndTime(at).time !== settings.addTime.slice(0, 5)) {
      // When clocks go forward an hour is skipped, and JavaScript silently
      // moves a time in that hour. Say so rather than schedule another time.
      errors.time = "Clocks change then. Choose another time";
    } else if (at.getTime() <= now.getTime()) {
      errors.time = "Choose a time in the future";
    } else if (at.getTime() - now.getTime() > MAX_STAY_MINUTES * MINUTE_MS) {
      errors.date = "3,650 days ahead at most";
    }
  }
  return errors;
}

/** When the track goes in and comes out, or null while something is invalid. */
export function placementTimes(
  settings: PlacementSettings,
  now: Date
): { addAt: Date; removeAt: Date } | null {
  if (Object.keys(validateSettings(settings, now)).length > 0) return null;
  const addAt =
    settings.addMode === "now"
      ? new Date(now.getTime() + NOW_DELAY_MS)
      : new Date(`${settings.addDate}T${settings.addTime}`);
  return {
    addAt,
    removeAt: new Date(addAt.getTime() + stayMinutes(settings) * MINUTE_MS),
  };
}

function stayMinutes(settings: PlacementSettings): number {
  return Number(settings.stayAmount) * MINUTES_PER_UNIT[settings.stayUnit];
}

/** "2027-01-01T14:30:00+05:30": the local time plus the offset on that date. */
export function toIsoWithOffset(date: Date): string {
  const offset = -date.getTimezoneOffset();
  const abs = Math.abs(offset);
  const local = toDateAndTime(date);
  return `${local.date}T${local.time}:${pad(date.getSeconds())}${
    offset < 0 ? "-" : "+"
  }${pad(Math.floor(abs / 60))}:${pad(abs % 60)}`;
}

/** What the server receives for one playlist. Call only with valid settings. */
export function toPlacementInput(
  playlistId: string,
  settings: PlacementSettings
): PlacementInput {
  return {
    playlist_id: playlistId,
    position:
      settings.positionMode === "top" ? "top" : Number(settings.position),
    stay_minutes: stayMinutes(settings),
    add_at:
      settings.addMode === "now"
        ? "now"
        : toIsoWithOffset(new Date(`${settings.addDate}T${settings.addTime}`)),
  };
}

/** Same outcome? Ignores hidden values, e.g. a date left over from "Later". */
export function sameSettings(
  a: PlacementSettings,
  b: PlacementSettings
): boolean {
  const visible = (s: PlacementSettings) =>
    JSON.stringify([
      s.positionMode === "number" && s.position,
      s.stayAmount,
      s.stayUnit,
      s.addMode === "later" && [s.addDate, s.addTime],
    ]);
  return visible(a) === visible(b);
}

// ────────────────────────────────────────────────────────────
// Words
// ────────────────────────────────────────────────────────────

/** "1 playlist", "3 playlists". */
export function plural(count: number, noun: string): string {
  return `${count.toLocaleString("en")} ${noun}${count === 1 ? "" : "s"}`;
}

/** "Fri 1 Jan, 14:30". Adds the year once the date could be mistaken for a nearer one. */
export function formatMoment(date: Date, now: Date, timeZone?: string): string {
  const parts = Object.fromEntries(
    new Intl.DateTimeFormat("en-GB", {
      weekday: "short",
      day: "numeric",
      month: "short",
      year: "numeric",
      hour: "2-digit",
      minute: "2-digit",
      hourCycle: "h23",
      timeZone,
    })
      .formatToParts(date)
      .map((p) => [p.type, p.value])
  );
  const farAway = date.getTime() - now.getTime() > 300 * 24 * 60 * MINUTE_MS;
  return `${parts.weekday} ${parts.day} ${parts.month}${
    farAway ? ` ${parts.year}` : ""
  }, ${parts.hour}:${parts.minute}`;
}

// Browsers still report some zones by the name they had decades ago.
const RENAMED_ZONES: Record<string, string> = {
  "Asia/Calcutta": "Asia/Kolkata",
  "Asia/Katmandu": "Asia/Kathmandu",
  "Asia/Rangoon": "Asia/Yangon",
  "Asia/Saigon": "Asia/Ho_Chi_Minh",
  "Europe/Kiev": "Europe/Kyiv",
};

/** The zone's name for display: "America/New York". */
export function zoneLabel(
  timeZone = Intl.DateTimeFormat().resolvedOptions().timeZone
): string {
  return (RENAMED_ZONES[timeZone] ?? timeZone).replaceAll("_", " ");
}

/** One row of settings in a few words: "Top · 7 days · Now". null while invalid. */
export function describeSettings(
  settings: PlacementSettings,
  now: Date,
  timeZone?: string
): string | null {
  const times = placementTimes(settings, now);
  if (!times) return null;
  return [
    settings.positionMode === "top"
      ? "Top"
      : `Position ${Number(settings.position)}`,
    // "days" → "day": plural() adds the s back when it is needed.
    plural(Number(settings.stayAmount), settings.stayUnit.slice(0, -1)),
    settings.addMode === "now" ? "Now" : formatMoment(times.addAt, now, timeZone),
  ].join(" · ");
}

export const VARIES = "Varies by playlist";

/**
 * The two points of the summary card, or null while a row is invalid. A time is
 * stated only when it is true for every playlist; otherwise it says it varies.
 */
export function summarizePlan(
  rows: PlacementSettings[],
  now: Date,
  timeZone?: string
): { added: string; removed: string } | null {
  const added = new Set<string>();
  const removed = new Set<string>();
  for (const row of rows) {
    const times = placementTimes(row, now);
    if (!times) return null;
    added.add(
      row.addMode === "now" ? "Now" : formatMoment(times.addAt, now, timeZone)
    );
    removed.add(formatMoment(times.removeAt, now, timeZone));
  }
  if (rows.length === 0) return null;
  const only = (values: Set<string>) =>
    values.size === 1 ? [...values][0] : VARIES;
  return { added: only(added), removed: only(removed) };
}

/** The one thing to do next before the form can be sent, or null if it is ready. */
export function whatIsMissing(form: {
  hasTrack: boolean;
  rows: PlacementSettings[];
  now: Date;
}): { step: 1 | 2 | 3; message: string } | null {
  if (!form.hasTrack) return { step: 1, message: "Choose a track to continue" };
  if (form.rows.length === 0) {
    return { step: 2, message: "Choose at least one playlist" };
  }
  if (form.rows.length > MAX_PLAYLISTS) {
    return { step: 2, message: `Choose ${MAX_PLAYLISTS} playlists at most` };
  }
  if (form.rows.some((row) => !placementTimes(row, form.now))) {
    return { step: 3, message: "Fix the highlighted settings" };
  }
  return null;
}
