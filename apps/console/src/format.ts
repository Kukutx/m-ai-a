/** Numbers, shares, durations, sizes, amounts and times in the console's language, as the classic console writes them (lib/ui.js). */
import type { Lang } from "@m-ai-a/ui/i18n";
import { dateWithTime } from "@m-ai-a/ui/lib/moment";

export interface Formats {
  num: (n: number) => string;
  /** `part` of `whole` as a percentage; a dash when there is no whole. */
  share: (part: number, whole: number) => string;
  /** Milliseconds under a second, seconds above. */
  duration: (ms: number) => string;
  bytes: (n: number) => string;
  /** An amount in the currency of the prices entered: two decimals, four for tiny ones. */
  money: (x: number) => string;
  /** A time later today. */
  clock: (iso: string) => string;
  /** A time of day, with the weekday when it is not today. */
  when: (iso: string) => string;
}

export function formats(lang: Lang): Formats {
  const num = (n: number) => Number(n ?? 0).toLocaleString(lang);
  const unit = (u: string, n: number, digits = 1) => new Intl.NumberFormat(lang, { style: "unit", unit: u, unitDisplay: "short", maximumFractionDigits: digits }).format(n);
  const percent = new Intl.NumberFormat(lang, { style: "percent", maximumFractionDigits: 0 });
  return {
    num,
    share: (part, whole) => (whole ? percent.format(part / whole) : "—"),
    duration: (ms) => (Math.abs(ms) < 1000 ? unit("millisecond", Math.round(ms), 0) : unit("second", ms / 1000)),
    bytes: (n) => {
      const units = ["kilobyte", "megabyte", "gigabyte", "terabyte"];
      let v = Number(n) || 0;
      if (v < 1024) return `${num(v)} B`;
      let i = -1;
      while (v >= 1024 && i < units.length - 1) {
        v /= 1024;
        i++;
      }
      return unit(units[i]!, v);
    },
    money: (x) => Number(x).toLocaleString(lang, { minimumFractionDigits: 2, maximumFractionDigits: x && Math.abs(x) < 0.01 ? 4 : 2 }),
    clock: (iso) => new Date(iso).toLocaleTimeString(lang, { hour: "2-digit", minute: "2-digit" }),
    when: (iso) => {
      const d = new Date(iso);
      const today = d.toDateString() === new Date().toDateString();
      return dateWithTime(lang, iso, today ? { hour: "2-digit", minute: "2-digit" } : { weekday: "long", hour: "2-digit", minute: "2-digit" });
    },
  };
}

/** A large count short, as the figure of a card or a row: 1,2 Mln. Where it stands alone, the whole number is near it. */
export const compact = (lang: Lang, n: number): string => new Intl.NumberFormat(lang, { notation: "compact", maximumFractionDigits: 1 }).format(n);

/** The separator spreadsheets expect in a language: a semicolon where the decimal mark is a comma (as the classic console). */
export const csvSemicolon = (lang: Lang): boolean => new Intl.NumberFormat(lang).formatToParts(1.5).find((p) => p.type === "decimal")?.value === ",";

/** The calendar day (YYYY-MM-DD) `back` days before today in a time zone. */
export function dayInZone(timeZone: string, back = 0, now = new Date()): string {
  const today = new Intl.DateTimeFormat("en-CA", { timeZone, year: "numeric", month: "2-digit", day: "2-digit" }).format(now);
  const d = new Date(`${today}T00:00:00Z`);
  d.setUTCDate(d.getUTCDate() - back);
  return d.toISOString().slice(0, 10);
}
