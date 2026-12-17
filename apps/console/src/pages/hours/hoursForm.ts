/**
 * The operator hours form as data (views/hours.js stateOf and inputOf): what it starts with, what PUT
 * /v1/admin/operator-hours gets, the checks the server makes (the protocol's own schema, so a refusal shows before
 * Save), the hours the preview reads while some fields are still empty, and, after "someone else saved meanwhile",
 * the saved hours with this person's own changes put back on them.
 *
 * An end at midnight is "24:00" on the wire and "00:00" in a time field, which stops at 23:59.
 */
import { isCalendarDate, MAX_DAY_RANGES, OperatorHours, OperatorHoursInput, type OperatorHoursView } from "@m-ai-a/protocol";

export const DAY_KEYS = ["mon", "tue", "wed", "thu", "fri", "sat", "sun"] as const;
export type DayKey = (typeof DAY_KEYS)[number];
export type OutsideHours = "contact" | "message";

export interface RangeForm {
  from: string;
  to: string;
}

export interface SpecialDayForm {
  /** For the page only (the row's identity while dates are typed); never sent. */
  key: string;
  date: string;
  yearly: boolean;
  ranges: RangeForm[];
  note: string;
}

export interface HoursForm {
  always: boolean;
  timeZone: string;
  weekly: Record<DayKey, RangeForm[]>;
  exceptions: SpecialDayForm[];
  outsideHours: OutsideHours;
  message: string;
  /** The message in other languages (set through the API): kept as it is. */
  messages?: Record<string, string>;
}

type Hours = NonNullable<OperatorHoursView["hours"]>;

const shownEnd = (to: string) => (to === "24:00" ? "00:00" : to);
const savedEnd = (to: string) => (to === "00:00" ? "24:00" : to);
const shown = (ranges: readonly { from: string; to: string }[]): RangeForm[] => ranges.map((r) => ({ from: r.from, to: shownEnd(r.to) }));

let keys = 0;
/** A new special day's key. */
export const newKey = (): string => `day-${++keys}`;

/** The day a special day next falls on, as YYYY-MM-DD from `today` on (a yearly 29 February: the next leap year); null when the date is not a day. */
export function nextDate(e: Pick<SpecialDayForm, "date" | "yearly">, today: string): string | null {
  if (!isCalendarDate(e.date, e.yearly)) return null;
  if (!e.yearly) return e.date;
  const monthDay = e.date.slice(5);
  for (let year = Number(today.slice(0, 4)); year < Number(today.slice(0, 4)) + 9; year++) {
    const date = `${String(year).padStart(4, "0")}-${monthDay}`;
    if (isCalendarDate(date) && date >= today) return date;
  }
  return null;
}

/**
 * The form's state from saved hours, or a starting one: Monday to Friday 09:00–17:00 in the viewer's time zone (Europe/Rome
 * when the browser says UTC, as the classic page). Special days in the order they come next from `today`, past days last.
 */
export function formOf(hours: Hours | null, viewerZone: string, today: string): HoursForm {
  const order = (e: { date: string; yearly: boolean }) => {
    const next = nextDate(e, today);
    return next && next >= today ? `0${next}` : `1${e.date}`;
  };
  const exceptions = [...(hours?.exceptions ?? [])].sort((a, b) => (order(a) < order(b) ? -1 : order(a) > order(b) ? 1 : 0));
  return {
    always: !hours,
    timeZone: hours?.timeZone ?? (viewerZone === "UTC" || !viewerZone ? "Europe/Rome" : viewerZone),
    weekly: Object.fromEntries(DAY_KEYS.map((d, i) => [d, hours ? shown(hours.weekly[d] ?? []) : i < 5 ? [{ from: "09:00", to: "17:00" }] : []])) as Record<DayKey, RangeForm[]>,
    exceptions: exceptions.map((e) => ({ key: newKey(), date: e.date, yearly: e.yearly, ranges: shown(e.ranges), note: e.note ?? "" })),
    outsideHours: hours?.outsideHours ?? "contact",
    message: hours?.message ?? "",
    ...(hours?.messages ? { messages: hours.messages } : {}),
  };
}

/** PUT /v1/admin/operator-hours's `hours` from the form (null: always open). */
export function hoursOf(f: HoursForm): Record<string, unknown> | null {
  if (f.always) return null;
  const ranges = (list: RangeForm[]) => list.map((r) => ({ from: r.from, to: savedEnd(r.to) }));
  return {
    timeZone: f.timeZone.trim(),
    weekly: Object.fromEntries(DAY_KEYS.map((d) => [d, ranges(f.weekly[d])])),
    exceptions: f.exceptions.map((e) => ({ date: e.date, yearly: e.yearly, ranges: ranges(e.ranges), note: e.note.trim() || null })),
    outsideHours: f.outsideHours,
    message: f.message.trim() || null,
    ...(f.messages ? { messages: f.messages } : {}),
  };
}

/** The body of the save: the hours, and the revision they were read at (the revision check); none for a server without it. */
export function saveBody(f: HoursForm, revision: number | undefined): Record<string, unknown> {
  return { hours: hoursOf(f), ...(revision !== undefined ? { revision } : {}) };
}

/** The revision of the hours as read, once the server gives one. */
export const revisionOf = (view: unknown): number | undefined => {
  const r = (view as { revision?: unknown } | null)?.revision;
  return typeof r === "number" ? r : undefined;
};

/** Whether the form holds changes not saved yet: what a save would send, so text that trims away and the order of keys do not count. */
export const changed = (a: HoursForm, b: HoursForm): boolean => JSON.stringify(hoursOf(a)) !== JSON.stringify(hoursOf(b));

/** One check the form fails, as the server would say it (http/define.ts issueDetail): `path` from the body down. */
export interface Issue {
  path: string;
  code: string;
  message: string;
  reason?: string;
  maximum?: number;
  minimum?: number;
  origin?: string;
  format?: string;
  inclusive?: boolean;
}

/** What the server would refuse in the form, with the paths the server names ("hours.weekly.mon.0.to"). */
export function issuesOf(f: HoursForm): Issue[] {
  const r = OperatorHoursInput.safeParse({ hours: hoursOf(f) });
  if (r.success) return [];
  return r.error.issues.map((i) => {
    const x = i as unknown as Record<string, unknown> & { params?: { reason?: unknown } };
    const out: Issue = { path: i.path.join("."), code: i.code, message: i.message };
    for (const k of ["maximum", "minimum", "inclusive", "origin", "format"] as const) if (x[k] !== undefined) (out as unknown as Record<string, unknown>)[k] = typeof x[k] === "bigint" ? Number(x[k]) : x[k];
    if (typeof x.params?.reason === "string") out.reason = x.params.reason;
    return out;
  });
}

/** The value at an issue's path in the form, to tell a field left empty from a wrong one. */
function valueAt(f: HoursForm, path: string): unknown {
  const parts = path.split(".").slice(1);
  let v: unknown = hoursOf(f);
  for (const p of parts) v = v && typeof v === "object" ? (v as Record<string, unknown>)[p] : undefined;
  return v;
}

/** Issues about a field still empty: shown once the person tries to save, not while they fill the form in. */
export const emptyField = (f: HoursForm, issue: Issue): boolean => valueAt(f, issue.path) === "";

/**
 * The hours the preview reads: the form without the ranges and special days still being filled in (an empty time, a
 * date that is not a day yet), as the protocol reads them. `issues`: what keeps the rest from being read; `hours` null
 * then, or when the form says always open.
 */
export function previewOf(f: HoursForm): { hours: OperatorHours | null; issues: Issue[] } {
  if (f.always) return { hours: null, issues: [] };
  const complete = (list: RangeForm[]) => list.filter((r) => r.from !== "" && r.to !== "");
  const draft: HoursForm = {
    ...f,
    weekly: Object.fromEntries(DAY_KEYS.map((d) => [d, complete(f.weekly[d])])) as Record<DayKey, RangeForm[]>,
    exceptions: f.exceptions.filter((e) => isCalendarDate(e.date, e.yearly)).map((e) => ({ ...e, ranges: complete(e.ranges) })),
  };
  const body = hoursOf(draft);
  const r = OperatorHours.safeParse(body);
  return r.success ? { hours: r.data, issues: [] } : { hours: null, issues: issuesOf(draft) };
}

/** The ranges a day gets when it is turned on: those it had before in this visit, else 09:00–17:00. */
export const openingRanges = (before: RangeForm[] | undefined): RangeForm[] => (before?.length ? before.map((r) => ({ ...r })) : [{ from: "09:00", to: "17:00" }]);

/** The range "Add a range" adds after `ranges` (as the classic page): the morning, then the afternoon, then empty times. */
export function nextRange(ranges: RangeForm[]): RangeForm {
  const last = ranges.at(-1);
  if (!last) return { from: "09:00", to: "13:00" };
  return last.to && last.to <= "14:00" && last.to !== "00:00" ? { from: "14:00", to: "17:00" } : { from: "", to: "" };
}

/** Whether a day can take one more range (the server's limit). */
export const canAddRange = (ranges: RangeForm[]): boolean => ranges.length < MAX_DAY_RANGES;

/** Monday's ranges copied onto Tuesday to Friday. */
export function copyMondayToWeekdays(f: HoursForm): HoursForm {
  const copy = () => f.weekly.mon.map((r) => ({ ...r }));
  return { ...f, weekly: { ...f.weekly, tue: copy(), wed: copy(), thu: copy(), fri: copy() } };
}

/** Special days whose exact date is before `today`: they no longer apply. */
export const pastDays = (f: HoursForm, today: string): SpecialDayForm[] => f.exceptions.filter((e) => !e.yearly && isCalendarDate(e.date) && e.date < today);

/**
 * After a save refused because someone else saved meanwhile: the hours as saved now (`saved`), with what this person
 * changed since they opened the page (`opened` → `mine`) put back on them. Each week day, the list of special days, the
 * time zone, the choice and the message are one change each; the other languages' messages are as saved.
 */
export function keepMyChanges(opened: HoursForm, mine: HoursForm, saved: HoursForm): HoursForm {
  const same = (a: unknown, b: unknown) => JSON.stringify(a) === JSON.stringify(b);
  const strip = (list: SpecialDayForm[]) => list.map(({ key: _key, ...e }) => e);
  const pick = <K extends "always" | "timeZone" | "outsideHours" | "message">(k: K) => (same(opened[k], mine[k]) ? saved[k] : mine[k]);
  return {
    always: pick("always"),
    timeZone: pick("timeZone"),
    weekly: Object.fromEntries(DAY_KEYS.map((d) => [d, same(opened.weekly[d], mine.weekly[d]) ? saved.weekly[d] : mine.weekly[d]])) as Record<DayKey, RangeForm[]>,
    exceptions: same(strip(opened.exceptions), strip(mine.exceptions)) ? saved.exceptions : mine.exceptions,
    outsideHours: pick("outsideHours"),
    message: pick("message"),
    ...(saved.messages ? { messages: saved.messages } : {}),
  };
}
