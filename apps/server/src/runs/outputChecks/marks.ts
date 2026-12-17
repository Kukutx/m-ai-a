/**
 * A source number points to a passage that holds what its sentence states. When a sentence states numbers (an
 * amount, a time, a date, a phone number) and the passage its marker names states none of them, while exactly one
 * other page states them all, the marker moves to that page: the model numbered the sources itself, or took the
 * number of the passage next to the one it used. Anything less sure stays as written: a sentence without such a
 * number, numbers the cited page states in part, a page that says it in words («trenta giorni»), or two pages that
 * fit alike. Nothing is guessed from words alone.
 */
import { numbersIn } from "../lawCheck.js";
import { queryParts, searchTokens, termMatches } from "../../knowledge/tokenize.js";
import type { SourcePassage } from "../../models/types.js";

/** A number a sentence states, with the ways a passage may write it (any one counts). */
interface Claimed {
  readings: string[];
  /** A phone number's digits: a passage holds it when one of its phone numbers ends with it (or it with theirs). */
  phone?: string;
  /** Says which page is meant: not only a small whole number («3 giorni», «il 5»), which many pages hold. */
  telling: boolean;
}

/** What a page states: every reading of its numbers, and its phone numbers' digits. */
interface Stated {
  readings: Set<string>;
  phones: string[];
}

const blank = (m: string) => " ".repeat(m.length);

/** Code, link targets, addresses, source numbers and list numbers: never a claim. */
function claimText(text: string): string {
  return text
    .replace(/`[^`\n]*`/gu, blank)
    .replace(/\]\((?:[^()\s]|\([^()\s]*\))+(?:\s+"[^"]*")?\)/gu, blank)
    .replace(/https?:\/\/\S+/gu, blank)
    .replace(/[\p{L}\p{N}._%+-]+@[\p{L}\p{N}.-]+\.\p{L}{2,}/gu, blank)
    .replace(/\[\d{1,2}\]/gu, blank)
    .replace(/^\s*\d{1,2}[.)]\s/gmu, blank)
    // A law's reference («art. 5», «comma 3», «n. 241», «legge 241/1990»): which law, not what it states.
    .replace(/\b(?:comm[ai]|co\.|art(?:icol[oi])?\.?|lettera|n\.|nr\.)\s*\d+(?:[\s-]?(?:bis|ter|quater))?/giu, blank)
    .replace(/(?<![\d.,/])\d{1,5}\/\d{4}(?![\d/])/gu, blank);
}

/** A number's value as text: «1.000» and «1000», «16,79» and «16.79» alike; every way it can be read. */
function readings(raw: string): string[] {
  const out = new Set<string>();
  const add = (s: string) => {
    const v = Number(s);
    if (Number.isFinite(v)) out.add(String(v));
  };
  // Thousands with points and a decimal comma (Italian, German), or with commas and a decimal point (English).
  if (/^\d{1,3}(?:\.\d{3})+(?:,\d+)?$/u.test(raw)) add(raw.replace(/\./gu, "").replace(",", "."));
  if (/^\d{1,3}(?:,\d{3})+(?:\.\d+)?$/u.test(raw)) add(raw.replace(/,/gu, ""));
  // One separator: a decimal either way.
  if (/^\d+[.,]\d+$/u.test(raw)) add(raw.replace(",", "."));
  if (/^\d+$/u.test(raw)) add(raw);
  if (!out.size) for (const part of raw.split(/[.,]/u)) add(part);
  return [...out];
}

const DATE = /(?<![\d.,/-])(\d{1,2})[./-](\d{1,2})[./-](\d{4}|\d{2})(?![\d.,/-]?\d)/gu;
const ISO_DATE = /(?<![\d.,/-])(\d{4})-(\d{2})-(\d{2})(?![\d-])/gu;
const TIME = /(?<![\d.,:])([01]?\d|2[0-3])[:.]([0-5]\d)(?![\d.,:]?\d)/gu;
/** A phone number: groups of digits apart by spaces, dots, dashes or slashes, maybe a country code first. */
const PHONE = /(?<![\d.,])(?:\+\d{1,3}[ .\/-]?)?\(?\d{2,5}\)?(?:[ .\/-]?\d{2,5}){1,5}(?![\d,]|\.\d)/gu;
const NUMBER = /(?<![\d.,])\d+(?:[.,]\d+)*(?![\d])/gu;

/** The numbers a text states, read as claims: dates (day and year; the month may be written as a word elsewhere), times, phone numbers, amounts. */
function claims(text: string): Claimed[] {
  let t = claimText(text);
  const out: Claimed[] = [];
  const take = (re: RegExp, f: (m: RegExpMatchArray) => Claimed[] | null) => {
    t = t.replace(re, (...args: unknown[]) => {
      const m = args.slice(0, -2) as unknown as RegExpMatchArray;
      const c = f(m);
      if (!c) return m[0];
      out.push(...c);
      return blank(m[0]);
    });
  };
  take(ISO_DATE, (m) => [{ readings: [String(Number(m[3]))], telling: false }, { readings: [m[1]!], telling: true }]);
  take(DATE, (m) => {
    const [d, mo] = [Number(m[1]), Number(m[2])];
    if (d < 1 || d > 31 || mo < 1 || mo > 12) return null;
    const year = m[3]!.length === 2 ? `20${m[3]}` : m[3]!;
    return [{ readings: [String(d)], telling: false }, { readings: [year], telling: true }];
  });
  take(TIME, (m) => {
    const [h, min] = [String(Number(m[1])), m[2]!];
    // «9:00» is «9» where the page writes «dalle 9 alle 12»; «9.30» may be an amount.
    return [{ readings: min === "00" ? [`${h}:00`, h] : [`${h}:${min}`, ...(m[0].includes(".") ? readings(m[0]) : [])], telling: min !== "00" }];
  });
  take(PHONE, (m) => {
    const digits = m[0].replace(/\D/gu, "");
    if (digits.length < 7 || !/[ .\/-]/u.test(m[0].replace(/^\+\d{1,3}/u, ""))) return null;
    return [{ readings: [], phone: digits, telling: true }];
  });
  for (const m of t.matchAll(NUMBER)) {
    // A long run of digits is a phone number written without spaces («0761123456»).
    if (/^\d{7,}$/u.test(m[0])) {
      out.push({ readings: readings(m[0]), phone: m[0], telling: true });
      continue;
    }
    const r = readings(m[0]);
    const v = Number(r[0]);
    out.push({ readings: r, telling: r.length > 0 && !(Number.isInteger(v) && v <= 31 && r.length === 1) });
  }
  return out;
}

/** English number words, for pages that write a number in words (Italian ones: numbersIn). */
const ENGLISH = ["zero", "one", "two", "three", "four", "five", "six", "seven", "eight", "nine", "ten", "eleven", "twelve", "thirteen", "fourteen", "fifteen", "sixteen", "seventeen", "eighteen", "nineteen", "twenty"];
const TENS = { thirty: 30, forty: 40, fifty: 50, sixty: 60, seventy: 70, eighty: 80, ninety: 90, hundred: 100, thousand: 1000 } as Record<string, number>;

/** Every reading of the numbers a text states, and its phone numbers. */
function stated(text: string): Stated {
  const set = new Set<string>();
  const phones: string[] = [];
  for (const c of claims(text)) {
    for (const r of c.readings) set.add(r);
    if (c.phone) phones.push(c.phone);
  }
  // Every number as the law check reads it, Italian number words included («entro trenta giorni»).
  for (const n of numbersIn(text)) set.add(n);
  for (const w of text.toLowerCase().matchAll(/\p{L}+/gu)) {
    const i = ENGLISH.indexOf(w[0]);
    if (i >= 0) set.add(String(i));
    else if (Object.hasOwn(TENS, w[0])) set.add(String(TENS[w[0]]));
  }
  return { readings: set, phones };
}

/** One phone number written with its country code or without («+39 0761 123456», «0761 123456»). */
const samePhone = (a: string, b: string): boolean => (a.length >= b.length ? a.endsWith(b) : b.endsWith(a)) && Math.min(a.length, b.length) >= 7;

const holds = (page: Stated, c: Claimed): boolean =>
  (c.phone !== undefined && page.phones.some((p) => samePhone(p, c.phone!))) || c.readings.some((r) => page.readings.has(r));

/** A page as markers are moved between pages: its passages, what they state and their words. */
interface MarkPage {
  key: string;
  indexes: number[];
  stated: Stated;
  words: Set<string>;
}

/** The pages of a run's passages: one per address, or per document without one. */
export function markPages(passages: readonly SourcePassage[]): { pages: MarkPage[]; of: Map<number, MarkPage> } {
  const byKey = new Map<string, { passages: SourcePassage[]; indexes: number[] }>();
  // A law's article: its sentences are the law check's (lawCheck.ts), never moved to or from here.
  for (const s of passages.filter((p) => !p.law)) {
    const key = s.url ? `url:${s.url.replace(/#.*$/u, "").replace(/\/+$/u, "").toLowerCase()}` : `doc:${s.documentId}`;
    const g = byKey.get(key) ?? { passages: [], indexes: [] };
    g.passages.push(s, ...(s.copies ?? []));
    g.indexes.push(s.index);
    byKey.set(key, g);
  }
  const pages: MarkPage[] = [];
  const of = new Map<number, MarkPage>();
  for (const [key, g] of byKey) {
    const text = g.passages.map((p) => `${p.title}\n${p.heading ?? ""}\n${p.content}`).join("\n");
    const page = { key, indexes: g.indexes, stated: stated(text), words: new Set(searchTokens(text).map((w) => w.toLowerCase())) };
    pages.push(page);
    for (const n of g.indexes) of.set(n, page);
  }
  return { pages, of };
}

/** The share of a claim's content words a page has. */
function wordShare(words: readonly string[], page: MarkPage): number {
  if (!words.length) return 0;
  return words.filter((w) => termMatches(w, page.words)).length / words.length;
}

/**
 * The number a marker should carry: `n` when its page states one of the claim's telling numbers (or the claim states
 * none), else the first passage of the one other page that states every number of the claim and has at least as many
 * of its words as the cited page; `n` when none or several do.
 */
export function markFor(n: number, claim: string, scope: ReturnType<typeof markPages>): number {
  const cited = scope.of.get(n);
  if (!cited) return n;
  const said = claims(claim);
  if (!said.some((c) => c.telling)) return n;
  if (said.some((c) => c.telling && holds(cited.stated, c))) return n;
  if (said.every((c) => holds(cited.stated, c))) return n;
  const fits = scope.pages.filter((p) => p !== cited && said.every((c) => holds(p.stated, c)));
  if (!fits.length) return n;
  // Its words, not its numbers: those were weighed above.
  const words = [...new Set(queryParts(claim).words.map((w) => w.toLowerCase()).filter((w) => !/\d/u.test(w)))];
  const own = wordShare(words, cited);
  const ranked = fits.map((p) => ({ p, share: wordShare(words, p) })).sort((a, b) => b.share - a.share);
  const [best, next] = ranked;
  if (!best || best.share < own || (next && next.share === best.share)) return n;
  return Math.min(...best.p.indexes);
}
