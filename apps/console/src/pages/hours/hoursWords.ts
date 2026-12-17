/**
 * Operator hours in words, in the schedule's time zone: whether the team answers now and until when or from when, the
 * days ahead, a special day's next date, and what a visitor who asks for a person outside the hours is told.
 */
import { dayRule, hoursStatus, localDay, type HoursState, type OperatorHours } from "@m-ai-a/protocol";
import type { I18n, Lang } from "@m-ai-a/ui/i18n";
import type { RangeForm } from "./hoursForm";

type Words = Pick<I18n, "t" | "lang">;

const DAY = 86_400_000;

/** YYYY-MM-DD of an instant in a time zone. */
export const dayIn = (at: Date | number, timeZone: string): string =>
  new Intl.DateTimeFormat("en-CA", { timeZone, year: "numeric", month: "2-digit", day: "2-digit" }).format(at);

/** The time of an instant in a time zone, on the 24-hour clock ("09:00"). */
export const clockIn = (lang: Lang | string, at: Date | number, timeZone: string): string =>
  new Intl.DateTimeFormat(lang, { timeZone, hour: "2-digit", minute: "2-digit", hourCycle: "h23" }).format(at);

/** When something happens, in the schedule's time zone: "today at 09:00", "tomorrow at 09:00", "Monday 15 December at 09:00". */
export function whenText({ t, lang }: Words, at: Date, timeZone: string, now: Date): string {
  const days = Math.round((Date.parse(dayIn(at, timeZone)) - Date.parse(dayIn(now, timeZone))) / DAY);
  const time = clockIn(lang, at, timeZone);
  if (days === 0) return t("today at {0}", time);
  if (days === 1) return t("tomorrow at {0}", time);
  return t("{0} at {1}", new Intl.DateTimeFormat(lang, { timeZone, weekday: "long", day: "numeric", month: "long" }).format(at), time);
}

/** Whether the team answers at `now`, in words: a short state, and when it changes. */
export function stateWords(w: Words, s: HoursState, timeZone: string, now: Date): { open: boolean; title: string; detail: string } {
  const { t } = w;
  if (s.open) {
    if (!s.closesAt) return { open: true, title: t("Open now"), detail: t("Someone from the team answers, with no closing in the next 8 days.") };
    const today = dayIn(now, timeZone);
    const tonight = clockIn("en", s.closesAt, timeZone) === "00:00" && Date.parse(dayIn(s.closesAt, timeZone)) - Date.parse(today) === DAY;
    return {
      open: true,
      title: t("Open now"),
      detail: tonight
        ? t("Someone from the team answers until midnight.")
        : dayIn(s.closesAt, timeZone) === today
          ? t("Someone from the team answers until {0}.", clockIn(w.lang, s.closesAt, timeZone))
          : t("Someone from the team answers. Next closing: {0}.", whenText(w, s.closesAt, timeZone, now)),
    };
  }
  return {
    open: false,
    title: t("Closed now"),
    detail: s.opensAt ? t("Opens again {0}.", whenText(w, s.opensAt, timeZone, now)) : t("No opening in the next 400 days."),
  };
}

/** A day's ranges as a line ("09:00–13:00, 14:00–17:30"); an end at midnight reads 24:00. */
export const rangesLine = (ranges: readonly { from: string; to: string }[]): string =>
  [...ranges]
    .sort((a, b) => (a.from < b.from ? -1 : a.from > b.from ? 1 : 0))
    .map((r) => `${r.from}–${r.to === "00:00" ? "24:00" : r.to}`)
    .join(", ");

export interface AgendaDay {
  /** YYYY-MM-DD. */
  date: string;
  /** "Today", "Tomorrow" or the week day, then the date ("Thursday 25 December"). */
  label: string;
  ranges: { from: string; to: string }[];
  /** The special day that applies, when one does. */
  special: { note: string | null; yearly: boolean } | null;
}

/** The next `count` days from today in the schedule's time zone, each with what applies on it. */
export function agenda({ t, lang }: Words, h: OperatorHours, now: Date, count = 7): AgendaDay[] {
  const first = localDay(now.getTime(), h.timeZone);
  return Array.from({ length: count }, (_, i) => {
    const day = first + i * DAY;
    const date = new Date(day).toISOString().slice(0, 10);
    const rule = dayRule(h, day);
    const name = new Intl.DateTimeFormat(lang, { timeZone: "UTC", weekday: "long", day: "numeric", month: "long" }).format(day);
    return {
      date,
      label: i === 0 ? t("Today, {0}", name) : i === 1 ? t("Tomorrow, {0}", name) : capitalised(lang, name),
      ranges: rule.ranges,
      special: rule.exception ? { note: rule.exception.note, yearly: rule.exception.yearly } : null,
    };
  });
}

/** The status of the hours at `now` (the server's own clock, from the protocol). */
export const statusAt = (h: OperatorHours, now: Date): HoursState => hoursStatus(h, now);

/** A calendar day in words with its week day ("giovedì 25 dicembre 2026"). */
export const longDate = (lang: Lang | string, date: string): string =>
  new Intl.DateTimeFormat(lang, { timeZone: "UTC", weekday: "long", day: "numeric", month: "long", year: "numeric" }).format(Date.parse(`${date}T00:00:00Z`));

/** The week day names in the console's language, Monday first (1 January 2024 was a Monday), capitalised. */
export const dayNames = (lang: Lang | string): string[] =>
  Array.from({ length: 7 }, (_, i) => capitalised(lang, new Intl.DateTimeFormat(lang, { weekday: "long", timeZone: "UTC" }).format(Date.UTC(2024, 0, 1 + i))));

const capitalised = (lang: Lang | string, s: string) => s.charAt(0).toLocaleUpperCase(lang) + s.slice(1);

/** Whether a range ends at midnight (a time field's 00:00 as an end). */
export const endsAtMidnight = (r: RangeForm): boolean => r.to === "00:00";

/**
 * What a visitor who asks for a person outside the hours is told, by the choice made: with the next opening when the
 * team is out now (`opensAt`), as the chat would say it now.
 */
export function visitorWords(w: Words, outside: "contact" | "message", ownMessage: boolean, opensAt: Date | null, timeZone: string, now: Date): string {
  const { t } = w;
  const when = opensAt ? whenText(w, opensAt, timeZone, now) : null;
  if (outside === "message")
    return when
      ? t("The request waits in the Inbox, marked as left outside hours. The visitor reads that the team will reply {0}.", when)
      : t("The request waits in the Inbox, marked as left outside hours. The visitor reads that the team will reply when it is back.");
  if (ownMessage) return t("Nothing reaches the team. The visitor reads your message, then the contacts set in the assistant's handoff.");
  return when
    ? t("Nothing reaches the team. The visitor reads that nobody is available now and that the team is back {0}, then the contacts set in the assistant's handoff.", when)
    : t("Nothing reaches the team. The visitor reads that nobody is available now and when the team is back, then the contacts set in the assistant's handoff.");
}
