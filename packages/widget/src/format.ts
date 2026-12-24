/** Dates, sizes and error messages, in the widget's language. */
import { ApiError } from "./client.js";
import type { Strings } from "./i18n/types.js";

/** A source's date in the visitor's language ("20 nov 2026"); date-only values stay on their calendar day. */
export function formatDate(lang: string, iso: string): string | null {
  const m = /^(\d{4})-(\d{2})-(\d{2})(T.*)?$/.exec(iso);
  if (!m) return null;
  const d = m[4] ? new Date(iso) : new Date(Number(m[1]), Number(m[2]) - 1, Number(m[3]));
  if (Number.isNaN(d.getTime())) return null;
  try {
    return new Intl.DateTimeFormat(lang, { day: "numeric", month: "short", year: "numeric" }).format(d);
  } catch {
    return iso.slice(0, 10);
  }
}

/** "11:39" today, "20 nov, 11:39" on other days. */
export function clock(lang: string, iso: string): string {
  const d = new Date(iso);
  if (Number.isNaN(d.getTime())) return "";
  const today = d.toDateString() === new Date().toDateString();
  const opts: Intl.DateTimeFormatOptions = today ? { hour: "2-digit", minute: "2-digit" } : { day: "numeric", month: "short", hour: "2-digit", minute: "2-digit" };
  try {
    return new Intl.DateTimeFormat(lang, opts).format(d);
  } catch {
    return "";
  }
}

/** "2.4 MB", "830 KB". */
export const fileSize = (n: number) => (n >= 1024 * 1024 ? `${(n / 1024 / 1024).toFixed(1)} MB` : `${Math.max(1, Math.round(n / 1024))} KB`);
/** "PDF", "DOCX", "CSV"... from the name. */
export const fileKind = (name: string | null) => /\.([a-z0-9]{1,5})$/i.exec(name ?? "")?.[1]?.toUpperCase() ?? "";

/** The server's markers for masked personal data ("[tax id]", "[email]"...), in the widget's language. */
export const maskedData = (t: Strings, text: string) => text.replace(/\[(?:email|tax id|iban|vat|card|phone)\]/g, `[${t.maskedData}]`);

/** Where a sentence ends: a full-width stop, or a stop before a space or the end; a line break ends a line of its own. */
const SENTENCE_END = /[\u3002\uFF01\uFF1F]|[.!?\u2026]+(?=\s|$)|\n/g;

/**
 * The first sentence of a text, read out for a new answer (XC-21): up to its first stop or line break after a few words
 * (so a short heading, «Es.» or «1.» at the start do not make it), on one line, at most `max` characters, else cut at a
 * word with «…».
 */
export function firstSentence(text: string, max = 240): string {
  const s = text.trim();
  let end = s.length;
  SENTENCE_END.lastIndex = 0;
  for (let m = SENTENCE_END.exec(s); m; m = SENTENCE_END.exec(s)) {
    if (m.index >= 15) {
      end = m[0] === "\n" ? m.index : m.index + m[0].length;
      break;
    }
  }
  const first = s.slice(0, end).replace(/\s+/g, " ").trim();
  if (first.length <= max) return first;
  const cut = first.lastIndexOf(" ", max);
  return `${first.slice(0, cut > max / 2 ? cut : max)}…`;
}

/**
 * What went wrong, in words for the visitor. `retry`: a Retry button is beside it (a failed answer), so an error with no
 * cause of its own says what happened alone; elsewhere it also says to try again.
 */
export function errorText(t: Strings, err: unknown, retry = false): string {
  if (err instanceof ApiError) {
    if (err.code === "timeout") return t.errorNoAnswer;
    if (err.status === 0) return t.errorNetwork;
    if (err.code === "busy") return t.errorBusy;
    if (err.code === "rate_limited") return t.errorRateLimited;
    if (err.code === "budget_exceeded" || err.code === "model_unavailable") return t.errorBudget;
    if (err.code === "origin_not_allowed") return t.errorUnavailable;
    if (err.code === "sign_in_required") return t.signInRequired;
    if (err.code === "widget_paused") return t.paused;
    // The server's text is technical and in English.
    if (err.code === "conflict") return t.errorConflict;
  }
  return retry ? t.errorGeneric : t.errorTryAgain;
}

/** Why the server did not take a file, by error code. */
const UPLOAD: Record<string, keyof Strings> = {
  file_empty: "fileEmpty",
  file_unreadable: "fileUnreadable",
  file_type: "fileUnsupported",
  file_too_large: "fileTooLarge",
  storage_full: "storageFull",
  files_unavailable: "filesUnavailable",
};

/** The error code of a refused upload; servers before 1.0.42 only say it in English (bad_request, rate_limited). */
export function uploadCode(err: unknown): string | null {
  if (!(err instanceof ApiError)) return null;
  const m = err.message;
  if (err.code === "rate_limited" && /storage/i.test(m)) return "storage_full";
  if (err.code !== "bad_request") return err.code;
  if (/larger than/i.test(m)) return "file_too_large";
  if (/empty|no text/i.test(m)) return "file_empty";
  if (/not enabled/i.test(m)) return "files_unavailable";
  if (/damaged|password|could not be read/i.test(m)) return "file_unreadable";
  return /unsupported|cannot read/i.test(m) ? "file_type" : err.code;
}

/** Why a file could not be attached, in words for the visitor; a picture the server cannot read is damaged (1.0.50). */
export function uploadErrorText(t: Strings, err: unknown, image = false): string {
  const code = uploadCode(err);
  if (image && code === "file_unreadable") return t.imageDamaged;
  const key = UPLOAD[code ?? ""];
  return key ? t[key] : errorText(t, err);
}
