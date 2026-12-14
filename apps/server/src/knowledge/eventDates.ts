/**
 * The day or days an event takes place, read from a value its source gives for that (an API field, schema.org
 * startDate/endDate, the push API), never guessed from free text. Stored per document as calendar days (YYYY-MM-DD),
 * so a search can list and count the events of a period (see eventsInRange in retrieve.ts).
 */

/** First and last day of an event; `end` null for one day. */
export interface EventRange {
  start: string;
  end: string | null;
}

/** Day or month first, for numeric dates with the year last (as ApiDateOrder). */
export type DayOrder = "dmy" | "mdy";

const MONTH_NAMES: Record<string, number> = {};
// Italian, English, French, German and Spanish month names, full and abbreviated (accents folded).
const NAMES: [number, string][] = [
  [1, "gennaio gen january jan janvier janv januar jan jaenner jaen enero ene"],
  [2, "febbraio feb february feb fevrier fevr februar febrero"],
  [3, "marzo mar march mars maerz marz mrz"],
  [4, "aprile apr april avril avr abril abr"],
  [5, "maggio mag may mai mayo"],
  [6, "giugno giu june jun juin juni junio"],
  [7, "luglio lug july jul juillet juil juli julio"],
  [8, "agosto ago august aug aout august agosto"],
  [9, "settembre set september sep sept septembre setiembre septiembre"],
  [10, "ottobre ott october oct octobre oktober okt octubre"],
  [11, "novembre nov november novembre noviembre"],
  [12, "dicembre dic december dec decembre dezember dez diciembre"],
];
for (const [n, words] of NAMES) for (const w of words.split(" ")) MONTH_NAMES[w] = n;

const fold = (s: string) => s.normalize("NFD").replace(/[\u0300-\u036f]/g, "").toLowerCase();
const MONTH = `(${Object.keys(MONTH_NAMES)
  .sort((a, b) => b.length - a.length)
  .join("|")})\\.?(?![\\p{L}])`;
/** After a month: a year in four digits, or in two after a slash or apostrophe (`Dic/26`). */
const YEAR = `(?:\\s*(?:de\\s+)?,?\\s*(\\d{4})(?!\\d)|\\s*[/'’]\\s*(\\d{2})(?![\\d:]))?`;
const ORDINAL = `(?:°|º|\\.|er)?`;
/** `20 dicembre 2026`, `20 Dic/26`, `1° maggio`, `20. Dezember 2026`, `20 de diciembre de 2026`. */
const DAY_FIRST = new RegExp(`(?<![\\p{L}\\p{N}])(\\d{1,2})${ORDINAL}\\s*(?:de\\s+)?${MONTH}${YEAR}`, "gu");
/** A number right after a word for a time of day (`ore 10 - 12 dicembre`) is an hour, not a day. */
const NOT_AFTER_TIME = `(?<!\\b(?:ore|h|alle|dalle|at|um|ab|las)\\s+)`;
/** Days of one month: `19-21 dicembre 2026`, `dal 19 al 21 dicembre`, `il 19 e il 20 dicembre`, `19, 20 e 27 dicembre` (first and last). */
const DAY_SPAN = new RegExp(
  `(?<![\\p{L}\\p{N}])${NOT_AFTER_TIME}(\\d{1,2})${ORDINAL}(?:\\s*,\\s*\\d{1,2}${ORDINAL})*\\s*(?:[-–—]|al|to|au|bis|y|e|et|und|and|&)\\s*(?:(?:il|l'|el|le|the|den|dem)\\s*)?(\\d{1,2})${ORDINAL}\\s*(?:de\\s+)?${MONTH}${YEAR}`,
  "gu",
);
/** `Set 18 2026`, `December 20, 2026`, `Sep 4`. */
const MONTH_FIRST = new RegExp(`(?<![\\p{L}\\p{N}])${MONTH}\\s*(\\d{1,2})(?:st|nd|rd|th)?(?![\\d:.]\\d|\\d)(?:,?\\s+(\\d{4})(?!\\d))?`, "gu");
/** Two days of one month, the month first: `December 19-20, 2026`, `Dec 19 to 21`. */
const MONTH_SPAN = new RegExp(
  `(?<![\\p{L}\\p{N}])${MONTH}\\s*(\\d{1,2})(?:st|nd|rd|th)?\\s*(?:[-–—]|to|through|thru|until|and|&)\\s*(\\d{1,2})(?:st|nd|rd|th)?(?![\\d:.]\\d|\\d)(?:,?\\s+(\\d{4})(?!\\d))?`,
  "gu",
);
/**
 * Words that say a date is when the text was published or changed, not when the event is (`Pubblicato il 10 dicembre`,
 * `Updated: 02/12/2026`), in the languages of the month names (accents folded).
 */
const NOT_EVENT = /(?:pubblica|aggiorna|modifica|inserit|published|posted|updated|modified|last edited|publie|mis a jour|veroffentlicht|aktualisiert|geandert|publicad|actualizad)/;
/** `2026-12-20`, also inside a date-time. */
const ISO = /(?<!\d)(\d{4})-(\d{2})-(\d{2})(?!\d)/g;
/** `20/12/2026`, `12.20.2026`, `2026/12/20`. */
const NUMERIC = /(?<![\p{L}\p{N}/.-])(?:(\d{4})[/.](\d{1,2})[/.](\d{1,2})|(\d{1,2})[/.-](\d{1,2})[/.-](\d{4}))(?!\p{N}|[/.-]\p{N})/gu;

interface Mention {
  at: number;
  len: number;
  y: number | null;
  m: number;
  d: number;
  /** A second day of the same month (DAY_SPAN). */
  d2?: number;
}

const pad = (n: number) => String(n).padStart(2, "0");
const valid = (y: number, m: number, d: number) => {
  if (y < 1990 || y > 2200 || m < 1 || m > 12 || d < 1) return false;
  return new Date(Date.UTC(y, m - 1, d)).getUTCDate() === d;
};
/** A month and day exist in some year (29 February in a leap year). */
const validDay = (m: number, d: number) => valid(2024, m, d);
const yearOf = (four: string | undefined, two: string | undefined) => (four ? +four : two ? 2000 + +two : null);

/**
 * The dates written in `value`, in order. Of overlapping readings the one with a year wins, then the longest
 * (`mar 3 dicembre 2026` is Tuesday 3 December, not 3 March). Null when a numeric date reads two ways.
 */
function mentions(value: string, order: DayOrder | undefined): Mention[] | null {
  const text = fold(value);
  const found: Mention[] = [];
  for (const x of text.matchAll(ISO)) found.push({ at: x.index!, len: x[0].length, y: +x[1]!, m: +x[2]!, d: +x[3]! });
  for (const x of text.matchAll(NUMERIC)) {
    if (x[1]) found.push({ at: x.index!, len: x[0].length, y: +x[1], m: +x[2]!, d: +x[3]! });
    else {
      const [a, b, y] = [+x[4]!, +x[5]!, +x[6]!];
      // Year last: day first unless the source says month first; a value that reads both ways is not guessed.
      const dmy = valid(y, b, a);
      const mdy = valid(y, a, b);
      if (order === "mdy" ? !mdy : order === "dmy" ? !dmy : !dmy && !mdy) continue;
      if (!order && dmy && mdy && a !== b) return null;
      found.push({ at: x.index!, len: x[0].length, y, ...(order === "mdy" || (!order && !dmy) ? { m: a, d: b } : { m: b, d: a }) });
    }
  }
  for (const x of text.matchAll(DAY_SPAN)) {
    const m = MONTH_NAMES[x[3]!];
    if (m && +x[2]! > +x[1]!) found.push({ at: x.index!, len: x[0].length, y: yearOf(x[4], x[5]), m, d: +x[1]!, d2: +x[2]! });
  }
  for (const x of text.matchAll(DAY_FIRST)) {
    const m = MONTH_NAMES[x[2]!];
    if (m) found.push({ at: x.index!, len: x[0].length, y: yearOf(x[3], x[4]), m, d: +x[1]! });
  }
  for (const x of text.matchAll(MONTH_FIRST)) {
    const m = MONTH_NAMES[x[1]!];
    if (m) found.push({ at: x.index!, len: x[0].length, y: x[3] ? +x[3] : null, m, d: +x[2]! });
  }
  for (const x of text.matchAll(MONTH_SPAN)) {
    const m = MONTH_NAMES[x[1]!];
    if (m && +x[3]! > +x[2]!) found.push({ at: x.index!, len: x[0].length, y: x[4] ? +x[4] : null, m, d: +x[2]!, d2: +x[3]! });
  }
  const usable = found.filter((f) => (f.y === null ? validDay(f.m, f.d) && (f.d2 === undefined || validDay(f.m, f.d2)) : valid(f.y, f.m, f.d) && (f.d2 === undefined || valid(f.y, f.m, f.d2))));
  usable.sort((a, b) => Number(b.y !== null) - Number(a.y !== null) || b.len - a.len || a.at - b.at);
  const kept: Mention[] = [];
  for (const f of usable) if (!kept.some((k) => f.at < k.at + k.len && k.at < f.at + f.len)) kept.push(f);
  kept.sort((a, b) => a.at - b.at);
  // A date the text says is its publication or last change is not the event's.
  const own = kept.filter((k, i) => !NOT_EVENT.test(text.slice(i ? kept[i - 1]!.at + kept[i - 1]!.len : 0, k.at)));
  return own.flatMap(({ d2, ...k }) => (d2 === undefined ? [k] : [k, { ...k, d: d2 }]));
}

const iso = (y: number, m: number, d: number) => `${y}-${pad(m)}-${pad(d)}`;
const dayNumber = (s: string) => Date.parse(`${s}T00:00:00Z`) / 86_400_000;

/** The year that puts month and day nearest to `reference` (a later one on a tie). */
function nearestYear(m: number, d: number, reference: string): number | null {
  const ref = /^(\d{4})-\d{2}-\d{2}/.exec(reference);
  if (!ref) return null;
  const y = +ref[1]!;
  const target = dayNumber(reference.slice(0, 10));
  let best: number | null = null;
  for (const c of [y + 1, y, y - 1]) {
    if (!valid(c, m, d)) continue;
    if (best === null || Math.abs(dayNumber(iso(c, m, d)) - target) < Math.abs(dayNumber(iso(best, m, d)) - target)) best = c;
  }
  return best;
}

export interface EventDateOptions {
  /** How numeric dates with the year last are read. Left out: day first when the value is only a date, else unambiguous ones only. */
  order?: DayOrder | undefined;
  /** For a date without any year: the year that puts it nearest this day (the document's publication). None: not read. */
  reference?: string | null | undefined;
  /**
   * The organization's time zone (IANA), for moments that carry no local day: Unix times and date-times in UTC
   * (`2026-12-19T23:00:00Z` is 20 December in Europe/Rome). A date-time with another offset keeps the day it was written
   * with (the event's own). None or not a zone: UTC.
   */
  timeZone?: string | null | undefined;
}

/** The calendar day of a moment in a time zone; UTC without one or when it is not a zone. */
export function dayIn(at: Date, timeZone: string | null | undefined): string {
  if (timeZone) {
    try {
      const parts = new Intl.DateTimeFormat("en-CA", { timeZone, year: "numeric", month: "2-digit", day: "2-digit" }).formatToParts(at);
      const part = (t: string) => parts.find((x) => x.type === t)?.value;
      return `${part("year")}-${part("month")}-${part("day")}`;
    } catch {
      // not a time zone: UTC
    }
  }
  return at.toISOString().slice(0, 10);
}

/** A date-time in UTC (`Z`, `+00:00`): its day is the one of the time zone. */
const UTC_DATE_TIME = /(\d{4}-\d{2}-\d{2})T(\d{2}):(\d{2})(?::(\d{2})(?:[.,]\d+)?)?\s*(?:Z|[+-]00:?00)(?![\d:])/gi;

/**
 * The event's days in a value: an ISO date or date-time, a Unix time, or a text with one date or two (a range such as
 * `Ven, Set 18 2026 - Mar, Set 18 2029, All day`, `Mer, Set 4 - Ven, Set 20 2024`, `dal 19 al 21 dicembre 2026`).
 * Month names in Italian, English, French, German and Spanish. A first date without a year takes the last one's (the
 * year before when it would fall after it); with no year at all, the year nearest `reference`. Null when there is no
 * date, more than two, or the reading is unsure (a numeric date that reads two ways, an end before the start).
 */
export function eventRange(value: unknown, o: EventDateOptions = {}): EventRange | null {
  if (typeof value === "number") {
    if (!Number.isFinite(value) || value <= 0) return null;
    const t = new Date(value < 1e11 ? value * 1000 : value);
    return Number.isNaN(t.getTime()) ? null : checked({ start: dayIn(t, o.timeZone), end: null });
  }
  if (Array.isArray(value)) {
    // A list of dates (one per day, or start and end): first and last.
    const all = value.map((v) => eventRange(v, o));
    if (!all.length || all.some((r) => !r)) return null;
    const starts = all.map((r) => r!.start).sort();
    const ends = all.map((r) => r!.end ?? r!.start).sort();
    return checked({ start: starts[0]!, end: ends[ends.length - 1]! });
  }
  if (typeof value !== "string") return null;
  // Tags of an HTML value are not dates; a `<time datetime>` is.
  const datetimes = [...value.matchAll(/<time\b[^<>]*\sdatetime\s*=\s*["']([^"']+)["']/gi)].map((m) => m[1]!);
  let text = (datetimes.length ? datetimes.join(" - ") : value.replace(/<[^<>]*>/g, " ")).replace(/&nbsp;| /g, " ").trim();
  if (!text || text.length > 400) return null;
  if (o.timeZone) {
    text = text.replace(UTC_DATE_TIME, (all, day: string, h: string, min: string, sec: string | undefined) => {
      const at = new Date(`${day}T${h}:${min}:${sec ?? "00"}Z`);
      return Number.isNaN(at.getTime()) ? all : dayIn(at, o.timeZone);
    });
  }
  // A value that is only a numeric date with the year last reads day first unless the source says otherwise.
  const whole = /^\d{1,2}[/.-]\d{1,2}[/.-]\d{4}$/.test(text);
  const found = mentions(text, o.order ?? (whole ? "dmy" : undefined));
  if (!found?.length || found.length > 2) return null;
  // Years: a date without one takes its neighbour's, else the one nearest the reference.
  const [a, b] = found;
  if (a!.y === null && b?.y != null) a!.y = a!.m * 100 + a!.d > b.m * 100 + b.d ? b.y - 1 : b.y;
  if (b && b.y === null && a!.y !== null) b.y = b.m * 100 + b.d < a!.m * 100 + a!.d ? a!.y + 1 : a!.y;
  for (const x of found) {
    if (x.y === null) {
      x.y = o.reference ? nearestYear(x.m, x.d, o.reference) : null;
      if (x.y === null) return null;
      if (b && x === a && b.y === null) {
        // Both without a year: the end follows the start.
        b.y = b.m * 100 + b.d < x.m * 100 + x.d ? x.y + 1 : x.y;
      }
    }
  }
  if (!found.every((x) => x.y !== null && valid(x.y, x.m, x.d))) return null;
  const start = iso(a!.y!, a!.m, a!.d);
  const end = b ? iso(b.y!, b.m, b.d) : null;
  return checked({ start, end });
}

/** An end before its start is unsure (null); an end on the start day is no end. */
function checked(r: EventRange): EventRange | null {
  if (r.end === null || r.end === r.start) return { start: r.start, end: null };
  return r.end < r.start ? null : r;
}

/** The range of a start value and an optional end value (two fields of one item, or schema.org startDate and endDate). */
export function eventRangeOf(start: unknown, end: unknown, o: EventDateOptions = {}): EventRange | null {
  const s = eventRange(start, o);
  if (!s) return null;
  if (end === undefined || end === null || end === "") return s;
  const e = eventRange(end, { ...o, reference: s.start });
  if (!e) return s;
  return checked({ start: s.start, end: e.end ?? e.start });
}

/** A YYYY-MM-DD day that exists, else null (dates the model passes to the search). */
export function calendarDay(v: unknown): string | null {
  if (typeof v !== "string") return null;
  const m = /^(\d{4})-(\d{2})-(\d{2})$/.exec(v.trim());
  return m && valid(+m[1]!, +m[2]!, +m[3]!) ? m[0] : null;
}

/** Whether an event's days overlap the period from `from` to `to` (both included). */
export const overlaps = (r: EventRange, from: string, to: string) => r.start <= to && (r.end ?? r.start) >= from;

/**
 * The period a search asks for: `from` and `to` as given, one of them alone a single day, swapped when reversed.
 * Null when neither is a valid day.
 */
export function searchPeriod(from: unknown, to: unknown): { from: string; to: string } | null {
  const f = calendarDay(from);
  const t = calendarDay(to);
  if (!f && !t) return null;
  const a = f ?? t!;
  const b = t ?? f!;
  return a <= b ? { from: a, to: b } : { from: b, to: a };
}

/** The event days of a pushed document (DocumentInput `eventStart`, `eventEnd`), as stored; none when the start does not read. */
export function documentEvent(
  input: { eventStart?: string | null | undefined; eventEnd?: string | null | undefined },
  timeZone?: string | null,
): { eventStart?: string; eventEnd?: string | null } {
  const r = input.eventStart ? eventRangeOf(input.eventStart, input.eventEnd, { timeZone }) : null;
  return r ? { eventStart: r.start, eventEnd: r.end } : {};
}
