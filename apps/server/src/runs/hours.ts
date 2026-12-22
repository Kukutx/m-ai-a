/**
 * Operator hours (1.0.49): whether people of the organization answer requests for a person now, and when they are back
 * or leave. Pure: no database. Local times are read in the schedule's time zone, so a change of the clocks moves
 * nothing: a time that does not exist (the clocks go forward) is the first instant after it, a time that exists twice
 * (the clocks go back) the earlier one.
 */
import { clockMinutes, textInLanguage, type AddressForm, type OperatorHours, type OperatorHoursStatus } from "@m-ai-a/protocol";
import { availableUntilText, whenKind, whenText } from "../i18n/phrases.js";
import { inTeamName, messages } from "../i18n/messages.js";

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

/** A local day (YYYY-MM-DD as UTC midnight, ms) of an instant. */
function localDay(at: number, timeZone: string): number {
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

/** The ranges of a local day: an exact exception, else a yearly one (29 February only in leap years), else the week day's. */
export function rangesOn(h: OperatorHours, day: number): { from: string; to: string }[] {
  const date = isoDay(day);
  const exact = h.exceptions.find((e) => !e.yearly && e.date === date);
  if (exact) return exact.ranges;
  const yearly = h.exceptions.find((e) => e.yearly && e.date.slice(5) === date.slice(5));
  if (yearly) return yearly.ranges;
  return h.weekly[WEEK_DAYS[new Date(day).getUTCDay()]!] ?? [];
}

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

/**
 * Whether a new request is passed on to the team in this state of the hours (1.0.54): not outside them in `contact`
 * mode, which only shows the contacts.
 */
export const passedOn = (h: OperatorHours, s: HoursState): boolean => s.open || h.outsideHours !== "contact";

/**
 * The state shown to visitors within the hours (1.0.49): open only while someone of the team is online; otherwise
 * closed with no opening known (they may be back any minute), so the text says only that nobody is there now.
 */
export const withPresence = (s: HoursState, online: boolean): HoursState => (online || !s.open ? s : { open: false, opensAt: null, closesAt: null });

/** A destination of a request (1.0.55: the general queue or a group): as visitors are told, and by its hours alone. */
export interface DestinationState {
  status: HoursState;
  scheduled: HoursState;
}

/**
 * The general queue and the groups offered, as one state for visitors (1.0.55), for the start screen and the chat card
 * alike: the general queue's own while it is open or no group is offered; open while a group is; not open with no time
 * while one of them is within its hours with nobody online (a request made now is recorded and answered as soon as
 * someone is there); only when every one is closed by its hours, the earliest reopening.
 */
export function anyDestination(general: DestinationState, groups: DestinationState[]): HoursState {
  if (general.status.open || !groups.length) return general.status;
  if (groups.some((g) => g.status.open)) return { open: true, opensAt: null, closesAt: null };
  const all = [general, ...groups];
  if (all.some((d) => d.scheduled.open)) return { open: false, opensAt: null, closesAt: null };
  const returns = all.map((d) => d.scheduled.opensAt?.getTime()).filter((t): t is number => t !== undefined);
  return { open: false, opensAt: returns.length ? new Date(Math.min(...returns)) : null, closesAt: null };
}

/** The status as the API gives it. */
export const statusView = (s: HoursState): OperatorHoursStatus => ({
  open: s.open,
  opensAt: s.opensAt?.toISOString() ?? null,
  closesAt: s.closesAt?.toISOString() ?? null,
});

/** Within this long of the closing time, the closing is said even when it is on another day. */
const SOON = 60 * MINUTE;

/**
 * Whether someone from the team answers, as a line for the visitor in `language`: when closed, when they are back
 * (or only that nobody is there, with no opening ahead); when open, until when (closing today or within the hour), else
 * that someone is there now. `address` (1.0.55), here and below: the assistant's form of address (addressOf), for the
 * languages with texts of their own in it; none: the language's usual one.
 */
export function availabilityText(s: HoursState, timeZone: string, language: string | null | undefined, now: Date, address?: AddressForm): string {
  const m = messages(language, address);
  if (!s.open) return s.opensAt ? m.nextAvailable.replace("{when}", whenText(language, s.opensAt, now, timeZone)) : m.handoffUnavailable;
  if (s.closesAt && (whenKind(s.closesAt, now, timeZone) === "today" || s.closesAt.getTime() - now.getTime() <= SOON))
    return availableUntilText(language, s.closesAt, timeZone);
  return m.availableNow;
}

/**
 * What a visitor reads when a request for a person is not passed on (contact mode): the admin's text (its version in the
 * visitor's language `found`, else the main one), else the built-in one in `language` with the next opening (`lang`).
 */
export function closedText(
  h: OperatorHours,
  s: HoursState,
  language: string | null | undefined,
  found: string | null,
  now: Date,
  address?: AddressForm,
): { message: string; lang?: string } {
  const own = textInLanguage(h.messages, found) ?? h.message?.trim();
  if (own) return { message: own };
  const m = messages(language, address);
  const back = s.opensAt ? ` ${m.nextAvailable.replace("{when}", whenText(language, s.opensAt, now, h.timeZone))}` : "";
  return { message: `${m.handoffUnavailable}${back}`, ...(language ? { lang: language } : {}) };
}

/**
 * What a visitor reads when a request is recorded outside hours (message mode): passed on, and when the team is back; null
 * without an opening ahead. `team` (1.0.56): the group they chose, named; `h` and `s` are then its own hours.
 */
export function recordedText(h: OperatorHours, s: HoursState, language: string | null | undefined, now: Date, address?: AddressForm, team?: string): string | null {
  if (!s.opensAt) return null;
  const m = messages(language, address);
  const when = whenText(language, s.opensAt, now, h.timeZone);
  return team ? inTeamName(m.handoffTo.back.replace("{when}", when), team) : m.handoffRecorded.replace("{when}", when);
}

/**
 * What a visitor reads when a person moved their request to a group nobody of which can answer now (1.0.56): where it
 * went (`team`, its name; none: the team) and, by the hours `h` that hold for it, when someone is back; without an opening
 * ahead (within the hours with nobody online), only that the answer comes when someone is there.
 */
export function movedText(h: OperatorHours, s: HoursState, language: string | null | undefined, now: Date, address?: AddressForm, team?: string): string {
  const m = messages(language, address).channel;
  const text = s.opensAt
    ? (team ? m.movedBack : m.movedQueueBack).replace("{when}", whenText(language, s.opensAt, now, h.timeZone))
    : team
      ? m.movedSoon
      : m.movedQueueSoon;
  // The name last, as it is: one with "{when}" or "$&" in it stays so.
  return team ? text.replace("{team}", () => team) : text;
}
