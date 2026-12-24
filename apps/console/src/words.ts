/**
 * Words several pages share, as the classic console says them (lib/ui.js, lib/readiness.js): masked personal data,
 * sentences one after the other, dates, time that has passed, and a widget's pause.
 */
import { msg, type I18n, type Lang } from "@m-ai-a/ui/i18n";
import { dateWithTime, unparted } from "@m-ai-a/ui/lib/moment";

type Words = Pick<I18n, "t" | "plural" | "lang">;

/**
 * The console's common words (buttons, column heads, states), translated once in it/shared.json so every page says
 * them alike. A page writes t("Save") as usual; the list keeps them in the shared catalogue whichever pages use them.
 */
export const COMMON_WORDS = [
  msg("Edit"), msg("Delete"), msg("Save"), msg("Saved."), msg("Documents"), msg("Upload"), msg("Search"), msg("Filter"),
  msg("Question"), msg("Answer"), msg("Title"), msg("Content"), msg("Files"), msg("Result"), msg("Results"), msg("Used"),
  msg("Rank"), msg("Manual"), msg("Frequency"), msg("Summary"), msg("Import CSV"), msg("Export CSV"), msg("Show more"),
  msg("optional"), msg("No"), msg("Loading…"), msg("More actions for {0}"),
] as const;

/** A model type by the name people see (the classic console's lib/ui.js typeName); one an installation added, as it is stored. */
const MODEL_TYPES: Record<string, string> = { standard: msg("Standard"), fast: msg("Fast"), private: msg("Private") };
export const modelTypeName = (t: I18n["t"], alias: unknown): string => (MODEL_TYPES[String(alias ?? "")] ? t(MODEL_TYPES[String(alias)]!) : String(alias ?? ""));

/** The server's markers for masked personal data, in words. */
const MASKED: Record<string, string> = {
  email: msg("[e-mail hidden]"),
  "tax id": msg("[tax ID hidden]"),
  iban: msg("[IBAN hidden]"),
  vat: msg("[VAT number hidden]"),
  card: msg("[card number hidden]"),
  phone: msg("[phone number hidden]"),
};

/** A visitor's question as part of a button's name: cut to 80 characters. */
export const shortQuestion = (question: string): string => (question.length > 80 ? `${question.slice(0, 79).trimEnd()}…` : question);

/**
 * A row's button named with the visitor's question it acts on ("Correct this answer: When is…"), so a list of such
 * buttons can be told apart; the label alone when there is no question.
 */
export const actionName = (label: string, question: string): string => (question ? `${label}: ${shortQuestion(question)}` : label);

/** A stored text with its masked-data markers ("[email]", "[tax id]"…) in words. */
export function maskedText(t: I18n["t"], text: string | null | undefined): string {
  return String(text ?? "").replace(MARKERS, (_, kind: string) => t(MASKED[kind]!));
}
const MARKERS = /\[(email|tax id|iban|vat|card|phone)\]/g;
/** How many details a text has masked. */
export const maskedIn = (text: string): number => text.match(MARKERS)?.length ?? 0;

/** The way back: a text to save, its masked data in the server's markers, the same in every language. */
export const inMarkers = (t: I18n["t"], text: string): string => Object.entries(MASKED).reduce((x, [kind, words]) => x.replaceAll(t(words), `[${kind}]`), text);

/** Sentences one after the other: a space between them, none after Chinese or Japanese punctuation. */
export function sentences(lang: Lang | string, ...parts: (string | null | undefined | false)[]): string {
  return parts.filter(Boolean).join(/^(zh|ja)/.test(lang) ? "" : " ");
}

/** A moment as a date and a time ("15/12/2026, 10:38"); a dash for none. */
export function dateTime(lang: Lang, iso: string | null | undefined): string {
  return iso ? dateWithTime(lang, iso) : "—";
}

/** A moment in fewer characters, for a phone's rows: «Today, 10:38», else its day. */
export function shortTime(lang: Lang, iso: string, now = new Date()): string {
  const at = new Date(iso);
  if (at.toDateString() !== now.toDateString()) return at.toLocaleDateString(lang, { year: "numeric", month: "numeric", day: "numeric" });
  const today = new Intl.RelativeTimeFormat(lang, { numeric: "auto" }).format(0, "day");
  return unparted(`${today.charAt(0).toLocaleUpperCase(lang)}${today.slice(1)}, ${at.toLocaleTimeString(lang, { hour: "2-digit", minute: "2-digit" })}`);
}

/** A calendar day (YYYY-MM-DD) in words ("15 dicembre 2026"); a dash for none. */
export function calendarDay(lang: Lang, day: string | null | undefined): string {
  return day ? new Date(`${day}T00:00:00Z`).toLocaleDateString(lang, { timeZone: "UTC", day: "numeric", month: "long", year: "numeric" }) : "—";
}

/** Time that has passed, rounded down: "12 min", "3 h 5 min", "2 days" (at least 1 minute). */
export function elapsed(lang: Lang, ms: number): string {
  const unit = (u: string, n: number) => new Intl.NumberFormat(lang, { style: "unit", unit: u, unitDisplay: "short", maximumFractionDigits: 0 }).format(n);
  const minutes = Math.max(1, Math.floor(ms / 60_000));
  if (minutes < 60) return unit("minute", minutes);
  const hours = Math.floor(minutes / 60);
  if (hours < 24) return [unit("hour", hours), minutes % 60 ? unit("minute", minutes % 60) : ""].filter(Boolean).join(" ");
  return unit("day", Math.floor(hours / 24));
}

/** Whether a count takes the singular in a language (the plural rules of `plural` when {0} is not the count). */
export const isOne = (lang: Lang | string, n: number): boolean => new Intl.PluralRules(lang).select(n) === "one";

/** Codes as a list in words ("A, B e C"). */
export function listOf(lang: Lang, items: readonly string[]): string {
  return new Intl.ListFormat(lang, { type: "conjunction" }).format(items);
}

/** A language named inside a sentence, in the console's language ("inglese"); its code when the browser has no name. */
export function languageInSentence(lang: Lang, code: string): string {
  try {
    return new Intl.DisplayNames([lang], { type: "language" }).of(code) ?? code;
  } catch {
    return code;
  }
}

/** What a paused chat shows besides saying so, when known (the widget's notice and links, and the languages with their own). */
export interface PausedExtras {
  notice: boolean;
  links: boolean;
  noticeIn: string[];
  linksIn: string[];
}

/** A channel's pause is its switch: off since when and by whom, and what people who write get. */
export function channelOffText(w: Words, p: { at: string; by: string | null; mode: string }): string {
  const { t, lang } = w;
  const at = dateTime(lang, p.at);
  return sentences(
    lang,
    p.by ? t("Off since {0} by {1}.", at, p.by) : t("Off since {0}.", at),
    p.mode === "hide" ? t("People who write get no reply.") : t("People who write are told that the assistant is paused."),
  );
}

/**
 * A pause as the console tells it: since when and by whom, and what visitors see. `afterBadge`: next to a "Paused"
 * badge, which says it already. `shows`: what the widget has, when known; otherwise its notice and links are named in
 * general.
 */
export function pauseText(w: Words, p: { at: string; by: string | null; mode: string }, afterBadge = false, shows: PausedExtras | null = null): string {
  const { t, lang } = w;
  const at = dateTime(lang, p.at);
  const since = afterBadge ? (p.by ? t("since {0} by {1}.", at, p.by) : t("since {0}.", at)) : p.by ? t("Paused since {0} by {1}.", at, p.by) : t("Paused since {0}.", at);
  if (p.mode === "hide") return sentences(lang, since, t("Visitors see no chat button."));
  const names = (codes: string[]) => listOf(lang, codes.map((c) => languageInSentence(lang, c)));
  const seen =
    !shows || (shows.notice && shows.links)
      ? t("Visitors see that the chat is paused, with the widget's notice and links.")
      : shows.notice
        ? t("Visitors see that the chat is paused, with the widget's notice.")
        : shows.links
          ? t("Visitors see that the chat is paused, with the widget's links.")
          : shows.noticeIn.length || shows.linksIn.length
            ? t("Visitors see that the chat is paused: the main texts have no notice or links.")
            : t("Visitors see only that the chat is paused: the widget has no notice or links.");
  return sentences(
    lang,
    since,
    seen,
    shows?.noticeIn.length ? t("Only visitors who use the chat in {0} see a notice.", names(shows.noticeIn)) : "",
    shows?.linksIn.length ? t("Only visitors who use the chat in {0} see links.", names(shows.linksIn)) : "",
  );
}
