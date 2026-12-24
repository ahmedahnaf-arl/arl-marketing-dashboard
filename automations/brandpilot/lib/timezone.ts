/**
 * Small IANA-timezone helpers (no date library). Shared by the Autopilot
 * scheduler, the daily email report and the log panel's "today" counters.
 */

export interface Ymd {
  y: number;
  m: number;
  d: number;
}

/** Minutes that `tz` is ahead of UTC at the given instant. */
export function tzOffsetMinutes(date: Date, tz: string): number {
  const dtf = new Intl.DateTimeFormat("en-US", {
    timeZone: tz,
    hour12: false,
    year: "numeric",
    month: "2-digit",
    day: "2-digit",
    hour: "2-digit",
    minute: "2-digit",
    second: "2-digit",
  });
  const map: Record<string, number> = {};
  for (const p of dtf.formatToParts(date)) {
    if (p.type !== "literal") map[p.type] = Number(p.value);
  }
  // Intl renders midnight as hour 24 in some runtimes.
  const hour = map.hour === 24 ? 0 : map.hour;
  const asUtc = Date.UTC(map.year, map.month - 1, map.day, hour, map.minute, map.second);
  return (asUtc - date.getTime()) / 60000;
}

/** Wall-clock time in `tz` → the UTC instant. */
export function zonedTimeToUtc(
  y: number,
  m: number,
  d: number,
  hour: number,
  minute: number,
  tz: string,
): Date {
  const guess = Date.UTC(y, m - 1, d, hour, minute, 0);
  const offset = tzOffsetMinutes(new Date(guess), tz);
  return new Date(guess - offset * 60000);
}

/** The local calendar date in `tz` for an instant. */
export function localYmd(date: Date, tz: string): Ymd {
  const dtf = new Intl.DateTimeFormat("en-CA", {
    timeZone: tz,
    year: "numeric",
    month: "2-digit",
    day: "2-digit",
  });
  const [y, m, d] = dtf.format(date).split("-").map(Number);
  return { y, m, d };
}

/** Minutes since local midnight in `tz` for an instant. */
export function localMinutes(date: Date, tz: string): number {
  return Math.round(
    ((date.getTime() / 60000 + tzOffsetMinutes(date, tz)) % 1440 + 1440) % 1440,
  );
}

/** Calendar arithmetic on a y/m/d (timezone-free). */
export function addDays(day: Ymd, days: number): Ymd {
  const t = new Date(Date.UTC(day.y, day.m - 1, day.d + days));
  return { y: t.getUTCFullYear(), m: t.getUTCMonth() + 1, d: t.getUTCDate() };
}

export function ymdString(day: Ymd): string {
  return `${day.y}-${String(day.m).padStart(2, "0")}-${String(day.d).padStart(2, "0")}`;
}

/** [start, end) of a local calendar day in `tz`, as UTC instants. */
export function dayRange(day: Ymd, tz: string): { from: Date; to: Date } {
  const next = addDays(day, 1);
  return {
    from: zonedTimeToUtc(day.y, day.m, day.d, 0, 0, tz),
    to: zonedTimeToUtc(next.y, next.m, next.d, 0, 0, tz),
  };
}

/** True if `tz` is a timezone this runtime understands. */
export function isValidTimezone(tz: string): boolean {
  try {
    new Intl.DateTimeFormat("en-US", { timeZone: tz });
    return true;
  } catch {
    return false;
  }
}
