/**
 * Date labels for the Insights tab.
 *
 * Readings belong to a UTC calendar day. These format in UTC too; in local time
 * "2026-12-24" would show as Dec 23 for anyone west of Greenwich.
 */

/** "2026-12-24" → "Dec 24", or "Dec 24, 2026" with `withYear`. */
export function formatDay(date: string, withYear = false): string {
  return new Date(`${date}T00:00:00Z`).toLocaleDateString(undefined, {
    month: "short",
    day: "numeric",
    year: withYear ? "numeric" : undefined,
    timeZone: "UTC",
  });
}

/** "2026-12" → "Dec 2026". */
export function formatMonth(month: string): string {
  return new Date(`${month}-01T00:00:00Z`).toLocaleDateString(undefined, {
    month: "short",
    year: "numeric",
    timeZone: "UTC",
  });
}

/**
 * A recent day in plain words: "today so far", "yesterday", or "on Dec 20" when
 * syncing stopped and the newest reading is older.
 */
export function describeDay(
  date: string,
  today = new Date().toISOString().slice(0, 10)
): string {
  if (date === today) return "today so far";
  const yesterday = new Date(Date.parse(`${today}T00:00:00Z`) - 86_400_000);
  if (date === yesterday.toISOString().slice(0, 10)) return "yesterday";
  return `on ${formatDay(date)}`;
}
