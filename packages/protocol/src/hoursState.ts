/**
 * Operator hours (1.0.49): whether people of the organization answer requests for a person at a moment, and when they
 * are back or leave. Pure: no database and no texts, so the server and the console's preview of unsaved hours compute
 * the same answer. Local times are read in the schedule's time zone, so a change of the clocks moves nothing: a time
 * that does not exist (the clocks go forward) is the first instant after it, a time that exists twice (the clocks go
 * back) the earlier one.
 */
import { clockMinutes, type HoursException, type OperatorHours } from "./admin.js";

/** How far ahead an opening is looked for. */
export const LOOKAHEAD_DAYS = 400;
/**
 * How far ahead a closing is looked for while open (1.0.49): visitors read it only when it is today or within the hour,
 * and the console says it in days. Hours open without a break (every day 00:00–24:00) would otherwise read the clock of
 * each of 400 days on every public config read (tens of milliseconds of CPU each time).
 */
export const CLOSING_LOOKAHEAD_DAYS = 8;

const MINUTE = 60_000;
const DAY = 86_400_000;
const WEEK_DAYS = ["sun", "mon", "tue", "wed", "thu", "fri", "sat"] as const;

/** Now, open or closed: `opensAt` while closed (null: not within LOOKAHEAD_DAYS), `closesAt` while open (null: not within CLOSING_LOOKAHEAD_DAYS). */
export interface HoursState {
  open: boolean;
  opensAt: Date | null;
  closesAt: Date | null;
}

const formats = new Map<string, Intl.DateTimeFormat>();
function wallClock(timeZone: string): Intl.DateTimeFormat {
  let f = formats.get(timeZone);
  if (!f) {
    f = new Intl.DateTimeFormat("en-US", { timeZone, hourCycle: "h23", year: "numeric", month: "2-digit", day: "2-digit", hour: "2-digit", minute: "2-digit", second: "2-digit" });
    formats.set(timeZone, f);
  }
  return f;
}

/** The local wall clock of an instant, as if it were UTC (ms). */
function localMs(at: number, timeZone: string): number {
  const p: Record<string, number> = {};
  for (const part of wallClock(timeZone).formatToParts(at)) if (part.type !== "literal") p[part.type] = Number(part.value);
  return Date.UTC(p.year!, p.month! - 1, p.day!, p.hour!, p.minute!, p.second!);
}

/** The time zone's offset from UTC at an instant, in ms (whole seconds). */
const offsetAt = (at: number, timeZone: string): number => localMs(Math.floor(at / 1000) * 1000, timeZone) - Math.floor(at / 1000) * 1000;

/** The local day of an instant in `timeZone`: its YYYY-MM-DD as UTC midnight, in ms. */
export function localDay(at: number, timeZone: string): number {
  const l = localMs(at, timeZone);
  return l - (((l % DAY) + DAY) % DAY);
}

/**
 * The instant a local day (UTC midnight of YYYY-MM-DD, ms) and minutes of the day stand for in `timeZone`. A time the
 * clocks skip becomes the first instant after the gap; a time they pass twice, the earlier one.
 */
export function localToInstant(day: number, minutes: number, timeZone: string): Date {
  const wall = day + minutes * MINUTE;
  const before = offsetAt(wall - DAY, timeZone);
  const after = offsetAt(wall + DAY, timeZone);
  const fits = (t: number) => t + offsetAt(t, timeZone) === wall;
  const candidates = [wall - before, wall - after].filter(fits).sort((a, b) => a - b);
  if (candidates.length) return new Date(candidates[0]!);
  // In the gap: the change of offset lies between the two readings; find its minute.
  let lo = Math.min(wall - before, wall - after);
  let hi = Math.max(wall - before, wall - after);
  const offsetLo = offsetAt(lo, timeZone);
  while (hi - lo > MINUTE) {
    const mid = lo + Math.floor((hi - lo) / 2 / MINUTE) * MINUTE;
    if (offsetAt(mid, timeZone) === offsetLo) lo = mid;
    else hi = mid;
  }
  return new Date(hi);
}

const isoDay = (day: number) => new Date(day).toISOString().slice(0, 10);

/**
 * What applies on a local day (UTC midnight of YYYY-MM-DD, ms): an exact exception, else a yearly one (29 February only
 * in leap years), else the week day's ranges (`exception` null).
 */
export function dayRule(h: OperatorHours, day: number): { ranges: { from: string; to: string }[]; exception: HoursException | null } {
  const date = isoDay(day);
  const exact = h.exceptions.find((e) => !e.yearly && e.date === date);
  if (exact) return { ranges: exact.ranges, exception: exact };
  const yearly = h.exceptions.find((e) => e.yearly && e.date.slice(5) === date.slice(5));
  if (yearly) return { ranges: yearly.ranges, exception: yearly };
  return { ranges: h.weekly[WEEK_DAYS[new Date(day).getUTCDay()]!] ?? [], exception: null };
}

/** The ranges of a local day: an exact exception, else a yearly one (29 February only in leap years), else the week day's. */
export const rangesOn = (h: OperatorHours, day: number): { from: string; to: string }[] => dayRule(h, day).ranges;

/** Open spans [start, end) of the local days from `first`, in order; spans the clocks leave empty are skipped. */
function* spans(h: OperatorHours, first: number, days: number): Generator<{ start: number; end: number }> {
  for (let i = 0; i < days; i++) {
    const day = first + i * DAY;
    const ranges = [...rangesOn(h, day)].sort((a, b) => clockMinutes(a.from)! - clockMinutes(b.from)!);
    for (const r of ranges) {
      const start = localToInstant(day, clockMinutes(r.from)!, h.timeZone).getTime();
      const to = clockMinutes(r.to, true)!;
      const end = (to === 1440 ? localToInstant(day + DAY, 0, h.timeZone) : localToInstant(day, to, h.timeZone)).getTime();
      if (end > start) yield { start, end };
    }
  }
}

/**
 * Whether the team answers at `now`: open with the end of the open time (spans that touch, such as 24:00 and the next
 * day's 00:00, are one), or closed with the next opening.
 */
export function hoursStatus(h: OperatorHours, now: Date): HoursState {
  const t = now.getTime();
  // From the day before: a span of yesterday may still run (a time zone's day ends before UTC's).
  const it = spans(h, localDay(t, h.timeZone) - DAY, LOOKAHEAD_DAYS + 2);
  for (const s of it) {
    if (s.end <= t) continue;
    if (s.start > t) return { open: false, opensAt: new Date(s.start), closesAt: null };
    // Spans that touch are one; a closing further than CLOSING_LOOKAHEAD_DAYS is not looked for.
    const horizon = t + CLOSING_LOOKAHEAD_DAYS * DAY;
    let end = s.end;
    for (const next of it) {
      if (end > horizon) break;
      if (next.start > end) return { open: true, opensAt: null, closesAt: new Date(end) };
      end = Math.max(end, next.end);
    }
    return { open: true, opensAt: null, closesAt: end > horizon ? null : new Date(end) };
  }
  return { open: false, opensAt: null, closesAt: null };
}
