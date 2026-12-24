/**
 * What a visitor gave about themselves, kept out of what the team saves from their conversation (a verified answer, a
 * test case): a reply often repeats the visitor's e-mail address or phone number, and a verified answer is then given
 * to everyone who asks something alike. The texts to save are compared with all the assistant could read about the
 * visitor, whoever asks: what limits a person is which conversations they may open, never what is masked.
 *
 * - Masked: each detail of the texts (e-mail, phone, IBAN, VAT number) the visitor gave, or the team wrote to them: also
 *   with other spaces, dots or dashes, look-alike or invisible characters, the digits of any script, with or without +39,
 *   or a word written against it.
 * - Always masked: a tax code or a card number. No office publishes one about itself, and the assistant may have read it
 *   in a picture or an action's result, which are not kept to compare with.
 * - Kept: the organisation's own public details, also when the visitor wrote them (a town's form prints the office's
 *   phone): see ownDetails.
 *
 * Not recognised: names, postal addresses, dates of birth, document numbers and plates; and a detail written in words
 * ("at"), broken by other words or over two messages, given in national form and written in international form (or the
 * other way) with a prefix other than +39, or with only an invisible character between it and another number or code. The
 * dialogs ask to read the texts before saving (docs/knowledge.md). What counts as a detail is decided by redactPii
 * (lib/pii.ts) alone; here details are only compared.
 */
import { ACCESS_PUBLIC, type PiiKind, type VisitorDataMasked } from "@m-ai-a/protocol";
import { FILE_TEXT_MAX_CHARS } from "../attachments/attachments.js";
import { seesSite, type Actor } from "../auth/permissions.js";
import type { Sql } from "../db/pool.js";
import { threadOfSubject } from "../db/store.js";
import { PII_PLACEHOLDERS } from "../lib/pii.js";
import type { RateLimiter } from "../lib/rateLimit.js";
import { FORGET_TOOL, REMEMBER_TOOL } from "../memory/memories.js";
import { PLAYBOOK_TOOL } from "../playbooks/playbooks.js";
import { LAW_TOOL } from "../runs/lawArticles.js";
import { OFFICIAL_TOOL } from "../runs/officialSearch.js";
import { SOURCE_PAGE_TOOL } from "../runs/pageTools.js";
import { HANDOFF_TOOL, SEARCH_TOOL } from "../runs/tools.js";
import { piiSpans } from "./piiSpans.js";
import { searchTokens } from "./tokenize.js";

/**
 * How much of what a visitor wrote or sent is compared, in characters: each file as a model reads it
 * (FILE_TEXT_MAX_CHARS), and in all. Past it the check is `partial`, and the last files are the first left out.
 */
export const MAX_SCANNED = 500_000;
/**
 * How many details one check compares with the visitor's, in all its texts, the organisation's own public ones aside:
 * with more, none is compared. Every one redactPii finds is masked and other numbers stay, the same whoever the visitor
 * is, so that many guesses sent at once tell nothing about which the visitor gave.
 */
export const MAX_COMPARED = 20;
/** How many details of a check are looked for among the organisation's own when there are more than MAX_COMPARED. */
export const MAX_LOOKED_UP = 100;
/**
 * Checks per person (or API key) per minute, and at most in one request: a dialog asks when it opens and when its text
 * changes. Each reads the whole conversation and tells which details the assistant knows of the visitor, as a save does,
 * and the test cases of a request for each conversation they name (checksOf).
 */
export const VISITOR_DATA_CHECKS_PER_MINUTE = 20;

// ---------------------------------------------------------------------------------------------
// Texts as they are compared.

/** A text in plain characters, with where each one was in the text as written (null: at the same place). */
interface Plain {
  text: string;
  at: { from: number[]; to: number[] } | null;
  /** Where an invisible character was taken out, or a long dash stands: it may also be between a word and a detail. */
  cuts: ReadonlySet<number>;
}
const NO_CUTS: ReadonlySet<number> = new Set();
/** Invisible characters, control characters among them (not those that separate: tab, line breaks). */
const INVISIBLE = /[\p{Cf}\p{Default_Ignorable_Code_Point}]|(?![\t-\r\u0085])\p{Cc}/u;
const DASH = /[\u2010-\u2015\u2212]/g;
/** Those written between words. */
const LONG_DASH = /[\u2012-\u2015\uFE58\uFE31\uFE32]/;
const DIGIT = /^\p{Nd}$/u;
/** The value of a digit of any script: each script keeps its ten digits in a row. */
function digitValue(c: string): string {
  const cp = c.codePointAt(0)!;
  let n = 0;
  while (n < 9 && DIGIT.test(String.fromCodePoint(cp - n - 1))) n++;
  return String(n);
}
/** Characters written another way: in HTML, in a link, after Markdown's backslash. */
const WRITTEN = /&nbsp;|%40|\\(?=[_.@+*-])/gi;
const PLAIN_CHARS = new Map<string, string>();
/** A character in its plain form ("" for an invisible one): look-alike letters, digits and spaces, any dash, any script's digits. */
function plainChar(c: string): string {
  let v = PLAIN_CHARS.get(c);
  if (v === undefined) {
    v = INVISIBLE.test(c) ? "" : Array.from(c.normalize("NFKC"), (x) => (x > "\u007f" && DIGIT.test(x) ? digitValue(x) : x)).join("").replace(DASH, "-");
    if (PLAIN_CHARS.size < 20_000) PLAIN_CHARS.set(c, v);
  }
  return v;
}

function plain(text: string): Plain {
  const written = new Map(Array.from(text.matchAll(WRITTEN), (m) => [m.index, m[0]] as const));
  if (!written.size && /^[\t-\r -~]*$/.test(text)) return { text, at: null, cuts: NO_CUTS };
  const out: string[] = [];
  const from: number[] = [];
  const to: number[] = [];
  const cuts = new Set<number>();
  for (let i = 0; i < text.length; ) {
    const w = written.get(i);
    const c = w ?? String.fromCodePoint(text.codePointAt(i)!);
    // Markdown's backslash is left out; it cuts no word.
    const v = w ? (w === "%40" ? "@" : w === "\\" ? "" : " ") : c >= " " && c <= "~" ? c : plainChar(c);
    if (v) out.push(v);
    if (!w && (!v || LONG_DASH.test(c))) cuts.add(from.length);
    for (let k = 0; k < v.length; k++) {
      from.push(i);
      to.push(i + c.length);
    }
    i += c.length;
  }
  return { text: out.join(""), at: { from, to }, cuts };
}

// ---------------------------------------------------------------------------------------------
// Details, compared by keys: two are the same when they share one.

interface Span {
  start: number;
  end: number;
  kind: PiiKind;
}
/** A detail of a text to save: its place in the plain text and the keys it is compared by. */
interface Detail extends Span {
  keys: string[];
  /** Found by redactPii; else a number it takes for something else here, masked only when it is a detail where the visitor gave it. */
  found: boolean;
  /** Hours of the same digits as a phone number: masked only when the visitor gave them as a number, not as hours. */
  hours?: true;
  /** An address with a word written against it: the place of each key that leaves the word out. */
  places?: ReadonlyMap<string, Place>;
  /** Where it was found to be the visitor's, when that is less than the whole. */
  hit?: Place;
}
/** A place in the plain text; a side left out: as far as the detail goes. */
interface Place {
  start?: number | undefined;
  end?: number | undefined;
}
/** The shortest number compared: shorter ones are years, articles, house numbers. */
const MIN_DIGITS = 6;
/** The longest: a card number, a phone number with its prefix. */
const MAX_DIGITS = 20;

/**
 * A date written with digits only ("16/12/2026", "2026-12-16", "12/2026"), as a contact's phone field may hold: the same
 * mark twice, and between spaces a whole year ("16 12 2026"), as pairs of digits are a phone number's.
 */
function isDate(value: string): boolean {
  if (/^(0?[1-9]|1[0-2])[./-](19|20)\d\d$/.test(value)) return true;
  const m = /^(\d{1,4})([./ -])(\d{1,2})\2(\d{1,4})$/.exec(value);
  if (!m) return false;
  const [a, b, c] = [m[1]!, m[3]!, m[4]!];
  if (m[2] === " " && a.length !== 4 && c.length !== 4) return false;
  const year = (y: string) => y.length === 2 || (y.length === 4 && +y >= 1900 && +y <= 2100);
  const day = (d: string) => +d >= 1 && +d <= 31;
  const month = +b >= 1 && +b <= 12;
  return a.length === 4 ? year(a) && month && c.length <= 2 && day(c) : a.length <= 2 && day(a) && month && year(c);
}

/** The keys of a number: its digits, also without "00", "39" or "0039" before them. A foreign number's national form is not matched to its international one. */
function numberKeys(digits: string): string[] {
  const forms = digits.startsWith("00") ? [digits, digits.slice(2)] : [digits];
  for (const f of [...forms]) if (f.length >= 11 && f.startsWith("39")) forms.push(f.slice(2));
  return forms.filter((f) => f.length >= MIN_DIGITS);
}
const TIME = "(?:[01]?\\d|2[0-4])\\.[0-5]\\d";
const HOUR = "(?:[01]?\\d|2[0-4])";
const TO = " ?[-÷] ?";
const TIMES = `(?:${TIME}${TO}(?:${TIME}|${HOUR})|${HOUR}${TO}${TIME})(?!\\d)`;
/** Hours: a range with minutes in it ("9.00-12.30", "9-12.30") or a time. */
const HOURS = new RegExp(`${TIMES}|${TIME}(?!\\d)`, "y");
/** The same in a row that has such a range: also whole hours ("8.30-12.30/14-17"). */
const HOURS_TOO = new RegExp(`${HOURS.source}|${HOUR}${TO}${HOUR}(?!\\d)`, "y");
const HAS_TIMES = new RegExp(`(?<!\\d)${TIMES}`);
const DATES = /(?:\d{1,4}[./-]\d{1,2}[./-]\d{1,4}|\d{1,2}[./-]\d{4})(?!\d)/y;
/** A reference as number/year ("241/1990"). */
const REFERENCES = /[1-9]\d{0,4}\/(?:19|20)\d\d(?!\d)/y;
/** What may stand between two of them. */
const APART = /[\s/()[\]-]{1,3}/y;
/** Whether a row of numbers holds only hours, one after the other, or also dates and references: no detail. */
function isMadeOf(row: string, what: "hours" | "any"): boolean {
  if (what === "any" && isDate(row)) return true;
  const kinds = [HAS_TIMES.test(row) ? HOURS_TOO : HOURS, ...(what === "any" ? [DATES, REFERENCES] : [])];
  const at = (re: RegExp, i: number) => {
    re.lastIndex = i;
    return re.exec(row)?.[0] ?? "";
  };
  // Every place one of them may start at, each looked at once.
  const starts = new Set([0]);
  for (const i of starts) {
    for (const re of kinds) {
      const m = at(re, i);
      if (!m || (re === DATES && !isDate(m))) continue;
      const end = i + m.length;
      if (end === row.length) return true;
      const gap = at(APART, end).length;
      if (gap) starts.add(end + gap);
    }
  }
  return false;
}
/** Whether a row that is made of them holds a range of hours: no phone number is written so, also where the masking takes it for one. */
const holdsHours = (row: string): boolean => HAS_TIMES.test(row) && isMadeOf(row, "any");
const digitsOf = (s: string) => s.replace(/\D/g, "");

/** Whether a character is one of `re`: the plain ones from a list, as a long conversation holds many. */
const oneOf = (re: RegExp) => {
  const known = Array.from({ length: 128 }, (_, n) => re.test(String.fromCharCode(n)));
  return (c: string) => known[c.charCodeAt(0)] ?? re.test(c);
};
const isNameChar = oneOf(/[\p{L}\p{M}\p{N}._%+'&-]/u);
const isDomainChar = oneOf(/[\p{L}\p{M}\p{N}.-]/u);
const isSpace = oneOf(/\s/);
/** How many invisible characters are looked at in the name of an address, and in its domain. */
const MAX_CUTS = 10;
/** The name of an address up to the last letter that is not Latin: many scripts put no space between a word and an address. */
const WORD_BEFORE = /^.*(?:(?!\p{Script=Latin})\p{L}\p{M}*|[^\p{L}\p{M}]\p{M}+)/su;
/**
 * Where a domain in Latin letters may end with a word against it: before a letter of another script, two dots or dashes,
 * or one of them and what begins a sentence (a capital, a digit, another script).
 */
const WORD_AFTER = /\.[\p{Script=Latin}\p{M}]{2,}(?=(?!\p{Script=Latin})\p{L}|[.-]{2}|[.-](?:\p{Lu}|\d|(?!\p{Script=Latin})\p{L}))/gu;
interface Address {
  start: number;
  end: number;
  /** What it is compared by, each with its place when that is less than the whole. */
  keys: ReadonlyMap<string, Place>;
  /** The least of it that may be the address: what is outside was written against it. */
  core: { start: number; end: number };
}
/**
 * The e-mail address around the "@" at `at`, and its keys: lower case, an accent one with its letter, without a "+tag",
 * the spaces or line break beside the "@" or marks around it (Markdown's "_"); with invisible characters taken out, also
 * from or up to those nearest to the "@", from its last apostrophe ("all'anna@…" is anna's address or, whole, o'neil's),
 * without a word of another script against it ("到anna@…。" is anna's address or, whole, one in that script), and from or
 * up to a long dash, two dots or dashes in a row, or the full stop of a sentence, beside it.
 */
function emailAt(p: Plain, at: number): Address | null {
  const t = p.text;
  let nameEnd = at;
  while (nameEnd > 0 && at - nameEnd < 4 && isSpace(t[nameEnd - 1]!)) nameEnd--;
  let start = nameEnd;
  while (start > 0 && nameEnd - start < 100 && isNameChar(t[start - 1]!)) start--;
  let domain = at + 1;
  while (domain < t.length && domain - at < 5 && isSpace(t[domain]!)) domain++;
  let end = domain;
  while (end < t.length && end - domain < 253 && isDomainChar(t[end]!)) end++;
  while (end > domain && /[.-]/.test(t[end - 1]!)) end--;
  const cuts = (places: number[]) => (p.cuts.size ? places.filter((c) => p.cuts.has(c)).slice(0, MAX_CUTS) : []);
  const between = (a: number, b: number) => Array.from({ length: Math.max(0, b - a - 1) }, (_, i) => a + 1 + i);
  const apostrophe = t.slice(start, nameEnd).lastIndexOf("'") + 1;
  const before = start + (WORD_BEFORE.exec(t.slice(start, nameEnd))?.[0].length ?? 0);
  const after = Array.from(t.slice(domain, end).matchAll(WORD_AFTER), (m) => domain + m.index + m[0].length).slice(0, MAX_CUTS);
  const isDash = (i: number) => t[i] === "-" && p.cuts.has(i);
  /** After the last two dots or dashes in a row. */
  const marks = start + (/^.*[.-]{2}/s.exec(t.slice(start, nameEnd))?.[0].length ?? 0);
  // The whole first: a key that two of them share is of the first.
  const names = [start, ...(before > start ? [before] : []), ...(marks > start ? [marks] : []), ...(apostrophe ? [start + apostrophe] : []), ...cuts(between(start, nameEnd).reverse())].map((s) => ({
    at: s,
    place: isDash(s) ? s + 1 : (s === before || s === marks) && s > start ? s : undefined,
    text: t.slice(s, nameEnd).normalize("NFC").toLowerCase().replace(/^[^\p{L}\p{N}]+/u, "").replace(/\+.*$/, "").replace(/[^\p{L}\p{N}]+$/u, ""),
  }));
  const domains = [end, ...after, ...cuts(between(domain, end))].map((e) => ({
    at: e,
    place: e < end && (isDash(e) || after.includes(e)) ? e : undefined,
    text: t.slice(domain, e).normalize("NFC").toLowerCase(),
  }));
  const keys = new Map<string, Place>();
  for (const n of names) {
    for (const d of domains) {
      const key = `${n.text}@${d.text}`;
      if (n.text && d.text.includes(".") && !keys.has(key)) keys.set(key, { start: n.place, end: d.place });
    }
  }
  // Also where only an invisible character stands: what is beyond it is hidden with the address, and may be a detail of its own.
  const core = { start: Math.max(start, ...names.map((n) => n.place ?? n.at)), end: Math.min(end, ...domains.map((d) => d.at)) };
  return keys.size ? { start, end, keys, core } : null;
}
/** Every e-mail address of a text, by its "@". */
function* emailsIn(p: Plain): Generator<Address & { at: number }> {
  for (let at = p.text.indexOf("@"); at !== -1; at = p.text.indexOf("@", at + 1)) {
    const e = emailAt(p, at);
    if (e) yield { at, ...e };
  }
}

interface Digits {
  start: number;
  end: number;
}
/** What may stand between the groups of digits of one number: at most three marks or spaces, no comma, colon or "|". */
const BETWEEN = /^[^\p{L}\p{N},;:|@]{1,3}$/u;
const mayJoin = (text: string, a: Digits, b: Digits): boolean => {
  const gap = b.start - a.end;
  return gap <= 3 && ((gap === 1 && " -./".includes(text[a.end]!)) || BETWEEN.test(text.slice(a.end, b.start)));
};
/** The groups of digits of a text outside `except` (in order), in rows that may hold a number. */
function* digitRows(text: string, except: readonly Span[] = []): Generator<Digits[]> {
  let row: Digits[] = [];
  let k = 0;
  for (const m of text.matchAll(/\d+/g)) {
    const g = { start: m.index, end: m.index + m[0].length };
    while (k < except.length && except[k]!.end <= g.start) k++;
    if (k < except.length && except[k]!.start < g.end) continue;
    if (row.length && !mayJoin(text, row.at(-1)!, g)) {
      yield row;
      row = [];
    }
    row.push(g);
  }
  if (row.length) yield row;
}
/** Every number whole groups of a row can make, but no date nor a part of one ("12/2026" of "16/12/2026"). */
function* numbersIn(text: string, row: readonly Digits[]): Generator<{ start: number; end: number; digits: string }> {
  if (row.at(-1)!.end - row[0]!.start < MIN_DIGITS) return;
  /** Whether a date starts at a group. */
  const dated = row.map((g, i) => i + 2 < row.length && row[i + 2]!.end - g.start <= 10 && isDate(text.slice(g.start, row[i + 2]!.end)));
  /** Whether [i, j] holds a part of a date, not the whole of it: only the dates that begin near it are looked at. */
  const cutsDate = (i: number, j: number): boolean => {
    for (let k = Math.max(0, i - 2); k <= j; k++) if (dated[k] && (i > k || j < k + 2)) return true;
    return false;
  };
  for (let i = 0; i < row.length; i++) {
    let digits = "";
    for (let j = i; j < row.length; j++) {
      digits += text.slice(row[j]!.start, row[j]!.end);
      if (digits.length > MAX_DIGITS) break;
      if (digits.length < MIN_DIGITS) continue;
      const [start, end] = [row[i]!.start, row[j]!.end];
      if (isDate(text.slice(start, end))) continue;
      if (cutsDate(i, j)) continue;
      yield { start, end, digits };
    }
  }
}
const isNumber = (s: Span) => s.kind === "phone" || s.kind === "vat";
/** The kinds only a person gives: masked whoever wrote them. */
const NEVER_OWN: ReadonlySet<PiiKind> = new Set<PiiKind>(["taxId", "card"]);

/** A text to save, with its details. */
interface Read {
  written: string;
  plain: Plain;
  /** What redactPii masks. */
  spans: Span[];
  details: Detail[];
  /** What it masks, less the hours it takes for a number. */
  sure: Span[];
  /** The addresses the masking does not take for one. */
  loose: Span[];
  /** What counts towards MAX_COMPARED: every detail and every other number of six or more digits. */
  items: Item[];
}
interface Item {
  start: number;
  end: number;
  weight: number;
  detail: Detail | undefined;
}
/** An IBAN written with dots or slashes between its groups ("IT60/X/05428/…"): spaces for redactPii, which checks it. */
const IBAN_GROUPS = /\b[A-Z]{2}\d{2}(?:[./][A-Z0-9]{1,12}){2,8}\b/gi;
/** Fewer digits than any IBAN has: such a match is something else, as an address ("ab12.anna.rossi@…"). */
const IBAN_DIGITS = 10;

const rowIn = (t: string) => (row: readonly Digits[]) => t.slice(row[0]!.start, row.at(-1)!.end);
/** What redactPii masks in a plain text, the same less the hours it takes for a number, and the numbers and IBANs. */
function numbersOf(t: string): Pick<Read, "spans" | "sure" | "details"> {
  // The one call for the whole text: what it costs grows with the text.
  const spans = piiSpans(t.replace(IBAN_GROUPS, (m) => (digitsOf(m).length < IBAN_DIGITS ? m : m.replace(/[./]/g, " "))));
  const numbers = spans.filter(isNumber);
  const others = spans.filter((s) => !isNumber(s));
  const details: Detail[] = [];
  for (const s of others) {
    if (s.kind === "iban") details.push({ ...s, found: true, keys: [t.slice(s.start, s.end).replace(/[^\p{L}\p{N}]/gu, "").toUpperCase()] });
  }
  const hours: Span[] = [];
  const textOf = rowIn(t);
  let passed = 0;
  for (const row of digitRows(t, others)) {
    const [first, last] = [row[0]!.start, row.at(-1)!.end];
    // Rows and numbers are both in order.
    while (passed < numbers.length && numbers[passed]!.end <= first) passed++;
    const there: Span[] = [];
    for (let i = passed; i < numbers.length && numbers[i]!.start < last; i++) there.push(numbers[i]!);
    // Any other the masking takes for a detail is one, whatever it looks like.
    if (holdsHours(textOf(row)) || (!there.length && isMadeOf(textOf(row), "any"))) {
      hours.push(...there);
      const digits = digitsOf(textOf(row));
      if (digits.length >= 8 && digits.length <= 11 && isMadeOf(textOf(row), "hours")) details.push({ start: first, end: last, kind: "phone", found: false, keys: numberKeys(digits), hours: true });
      continue;
    }
    let k = 0;
    for (const n of numbersIn(t, row)) {
      while (k < there.length && there[k]!.end <= n.start) k++;
      const around = there[k];
      const whole = around && around.start <= n.start && n.end <= around.end && digitsOf(t.slice(around.start, around.end)) === n.digits ? around : undefined;
      // "+" or "(+" before a number goes with it.
      const start = n.start - /\(?\+?$/.exec(t.slice(Math.max(0, n.start - 2), n.start))![0].length;
      details.push({ ...(whole ?? { start, end: n.end, kind: "phone" as const }), found: !!whole, keys: numberKeys(n.digits) });
    }
  }
  return { spans, sure: spans.filter((s) => !hours.includes(s)), details };
}
/** What of a plain text counts towards MAX_COMPARED. */
function itemsOf(t: string, sure: readonly Span[], details: readonly Detail[]): Item[] {
  const textOf = rowIn(t);
  /** The details by where they end: a long list has many. */
  const endingAt = new Map<number, Detail[]>();
  for (const d of details) endingAt.set(d.end, [...(endingAt.get(d.end) ?? []), d]);
  const items: Item[] = sure.map((s) => ({ start: s.start, end: s.end, weight: 1, detail: endingAt.get(s.end)?.find((d) => d.start === s.start) }));
  for (const row of digitRows(t, sure)) {
    const [start, end] = [row[0]!.start, row.at(-1)!.end];
    const n = digitsOf(t.slice(start, end)).length;
    if (n < MIN_DIGITS || isMadeOf(textOf(row), "any")) continue;
    // A long row holds more than one guess.
    items.push({ start, end, weight: Math.max(1, Math.floor(n / 12)), detail: endingAt.get(end)?.find((d) => d.start <= start && start - d.start <= 2) });
  }
  return items;
}

function read(written: string): Read {
  const p = plain(written);
  const t = p.text;
  const { spans, sure, details } = numbersOf(t);
  const loose: Span[] = [];
  /** What stands against an address. */
  const against: Digits[] = [];
  /** The text without its addresses, up to the last one read. */
  let apart = "";
  for (const e of emailsIn(p)) {
    const { start, end, core } = e;
    apart += t.slice(apart.length, core.start);
    apart += ",".repeat(Math.max(0, core.end - apart.length));
    against.push(...[{ start, end: core.start }, { start: core.end, end }].filter((s) => s.start < s.end));
    const span = spans.find((s) => s.start <= e.at && e.at < s.end);
    if (span?.kind === "email") details.push({ ...span, found: true, keys: [...e.keys.keys()], places: e.keys });
    if (span) continue;
    // An address the masking does not take for one.
    const address: Span = { start, end, kind: "email" };
    details.push({ ...address, found: true, keys: [...e.keys.keys()], places: e.keys });
    loose.push(address);
  }
  let items = [...itemsOf(t, sure, details), ...loose.map((s) => ({ ...s, weight: 1, detail: details.find((d) => d.start === s.start && d.end === s.end) }))];
  if (against.length) {
    // The masking takes a word against an address, and a number in it, for a part of it: read apart, and added to the rest.
    apart += t.slice(apart.length);
    const more = numbersOf(apart);
    const isNew = (s: Digits, there: readonly Digits[]) => against.some((a) => s.start < a.end && a.start < s.end) && !there.some((x) => x.start === s.start && x.end === s.end);
    details.push(...more.details.filter((s) => isNew(s, details)));
    const added = itemsOf(apart, more.sure, details).filter((s) => isNew(s, items));
    // A piece of one that is now read whole does not count too.
    items = [...items.filter((x) => !added.some((s) => s.start <= x.start && x.end <= s.end)), ...added];
    spans.push(...more.spans.filter((s) => isNew(s, spans)));
    sure.push(...more.sure.filter((s) => isNew(s, sure)));
  }
  return { written, plain: p, spans, sure, details, loose, items };
}
/** The texts of one check, read once. */
export const readTexts = (texts: readonly string[]): Read[] => texts.map(read);
/** How many details they hold, those of `own` aside. */
const countOf = (reads: readonly Read[], own?: ReadonlySet<Detail>) =>
  reads.reduce((n, r) => n + r.items.reduce((m, x) => m + (x.detail && own?.has(x.detail) ? 0 : x.weight), 0), 0);
/** How many checks count for one conversation, by its texts to save (one entry per answer or case): one, and one more for every MAX_COMPARED details. */
export const checksOf = (each: readonly (readonly Read[])[]): number =>
  Math.max(1, Math.ceil(each.reduce((n, reads) => n + Math.min(countOf(reads), MAX_COMPARED), 0) / MAX_COMPARED));

/** Whether redactPii takes the number at [start, end) for a detail there, and of which kind. */
function kindThere(text: string, start: number, end: number, keys: readonly string[]): PiiKind | null {
  const window = text.slice(Math.max(0, start - 120), end + 40);
  const hit = piiSpans(window).find((s) => (isNumber(s) || s.kind === "card") && numberKeys(digitsOf(window.slice(s.start, s.end))).some((k) => keys.includes(k)));
  return hit?.kind ?? null;
}
/** How many numbers of a check are looked at where they were given (kindThere). */
const MAX_LOOKED_AT = 300;
/** The same for each number looked for in the organisation's own passages: one on many pages leaves the others theirs. */
const MAX_LOOKED_AT_EACH = 20;

/**
 * Which of `details` are in `texts`. `asDetail`: a number counts only where redactPii takes it for a detail there too,
 * for every number (`all`) or for those it did not find in the text to save (`unfound`). Past MAX_LOOKED_AT, or
 * MAX_LOOKED_AT_EACH, a number is taken for the visitor's, never for the organisation's own.
 */
function givenIn(details: readonly Detail[], texts: readonly Plain[], asDetail: "all" | "unfound" | "no"): Set<Detail> {
  const given = new Set<Detail>();
  const numbers = new Map<string, Detail[]>();
  const emails = new Map<string, Detail[]>();
  const ibans: { d: Detail; re: RegExp }[] = [];
  for (const d of details) {
    if (d.kind === "iban") {
      // Also glued to a word ("contoIT60…"): so many characters are no other one.
      ibans.push({ d, re: new RegExp(Array.from(d.keys[0]!).join("[^\\p{L}\\p{N}]{0,3}"), "iu") });
      continue;
    }
    const by = d.kind === "email" ? emails : numbers;
    for (const k of d.keys) by.set(k, [...(by.get(k) ?? []), d]);
  }
  let looked = 0;
  const lookedAt = new Map<Detail, number>();
  const isGiven = (d: Detail, text: string, n: { start: number; end: number }): boolean => {
    if (asDetail === "no" || (asDetail === "unfound" && d.found)) return true;
    if (asDetail === "unfound" && ++looked > MAX_LOOKED_AT) return true;
    if (asDetail === "all") {
      const n = (lookedAt.get(d) ?? 0) + 1;
      if (n > MAX_LOOKED_AT_EACH) return false;
      lookedAt.set(d, n);
    }
    const kind = kindThere(text, n.start, n.end, d.keys);
    if (kind && !d.found) d.kind = kind;
    return kind !== null;
  };
  for (const p of texts) {
    if (emails.size) {
      for (const e of emailsIn(p)) {
        for (const k of e.keys.keys()) {
          for (const d of emails.get(k) ?? []) {
            given.add(d);
            // The widest of the places found: never less than an address the visitor gave.
            const { start = d.start, end = d.end } = d.places?.get(k) ?? {};
            d.hit = { start: Math.min(start, d.hit?.start ?? start), end: Math.max(end, d.hit?.end ?? end) };
          }
        }
      }
    }
    if (numbers.size) {
      for (const row of digitRows(p.text)) {
        let hours: boolean | undefined;
        for (const n of numbersIn(p.text, row)) {
          for (const k of numberKeys(n.digits)) {
            for (const d of numbers.get(k) ?? []) {
              if (given.has(d) || (asDetail !== "no" && d.hours && (hours ??= holdsHours(p.text.slice(row[0]!.start, row.at(-1)!.end))))) continue;
              if (isGiven(d, p.text, n)) given.add(d);
            }
          }
        }
      }
    }
    for (const { d, re } of ibans) if (!given.has(d) && re.test(p.text)) given.add(d);
  }
  return given;
}

// ---------------------------------------------------------------------------------------------
// The visitor of a conversation, and what is saved without their details.

/** What the assistant could read about a visitor. */
export interface Visitor {
  texts: Plain[];
  /** The e-mail and phone they left for a person, their address on a messaging channel: details as they are. */
  contacts: Plain[];
  partial: boolean;
  unchecked: VisitorDataMasked["unchecked"];
}

/** A visitor from what they wrote or sent, in order, at most MAX_SCANNED characters of it, and the contacts they left. */
export function visitorOf(texts: readonly string[], contacts: readonly (string | null | undefined)[] = []): Visitor {
  const v: Visitor = { texts: [], contacts: contacts.flatMap((c) => (c?.trim() ? [plain(c.trim())] : [])), partial: false, unchecked: [] };
  let left = MAX_SCANNED;
  // Each text once: a page's attributes come again with every question.
  for (const text of new Set(texts)) {
    if (!text) continue;
    if (text.length > left) v.partial = true;
    if (left <= 0) break;
    v.texts.push(plain(text.slice(0, left)));
    left -= text.length;
  }
  return v;
}

/** The texts of one check compared with a visitor: what of each they gave, before the organisation's own is left out. */
interface Compared {
  texts: { read: Read; given: Detail[] }[];
  /** More than MAX_COMPARED details in all: none was compared. */
  everyDetail: boolean;
}
/** `own`: the organisation's own details among them, as far as known already: they do not count. */
export function compare(reads: readonly Read[], v: Visitor, own?: ReadonlySet<Detail>): Compared {
  if (countOf(reads, own) > MAX_COMPARED) return { texts: reads.map((r) => ({ read: r, given: [] })), everyDetail: true };
  const details = reads.flatMap((r) => r.details);
  const given = new Set([...givenIn(details, v.contacts, "no"), ...givenIn(details, v.texts, "unfound")]);
  return { texts: reads.map((r) => ({ read: r, given: r.details.filter((d) => given.has(d)) })), everyDetail: false };
}

/**
 * The texts of a check with what the visitor gave masked, but not `own`, and the kinds masked; with too many to compare,
 * every detail redactPii finds and every address, but not `own`. `fromVisitor`: the first text is a visitor's words,
 * where every detail redactPii finds is masked too.
 */
export function masked(c: Compared, o: { own?: ReadonlySet<Detail>; fromVisitor?: boolean | undefined } = {}): Pick<VisitorDataMasked, "texts" | "masked" | "everyDetail"> {
  const kinds = new Set<PiiKind>();
  const texts = c.texts.map(({ read: r, given }, i) => {
    const always = o.fromVisitor && i === 0 ? r.spans : r.spans.filter((s) => NEVER_OWN.has(s.kind));
    const ours = r.details.filter((d) => o.own?.has(d));
    const found = c.everyDetail ? [...r.sure, ...r.loose].filter((s) => !ours.some((d) => d.start === s.start && d.end === s.end)) : given.filter((d) => !o.own?.has(d)).map((d) => ({ start: d.hit?.start ?? d.start, end: d.hit?.end ?? d.end, kind: d.kind }));
    // Those that overlap are masked as one, of the kind of the longest.
    const taken: (Span & { longest: number })[] = [];
    for (const { start, end, kind } of [...always, ...found].toSorted((a, b) => a.start - b.start)) {
      const last = taken.at(-1);
      const longest = end - start;
      if (!last || start >= last.end) taken.push({ start, end, kind, longest });
      else {
        if (longest > last.longest) Object.assign(last, { kind, longest });
        last.end = Math.max(last.end, end);
      }
    }
    const at = r.plain.at;
    let out = "";
    let last = 0;
    for (const s of taken) {
      out += r.written.slice(last, at ? at.from[s.start]! : s.start) + PII_PLACEHOLDERS[s.kind];
      last = at ? at.to[s.end - 1]! : s.end;
      kinds.add(s.kind);
    }
    return out + r.written.slice(last);
  });
  return { texts, masked: [...kinds], everyDetail: c.everyDetail };
}

/** How many passages of the knowledge that may hold a detail are read, and at most for all the details of a check. */
const MAX_OWN_PASSAGES = 500;
const MAX_OWN_PASSAGES_IN_ALL = 2000;
/** The full-text query for a passage that may hold a detail: an address's words in a row; a number whole, or as a group of its first digits and one of its last. */
function passageQuery(d: Detail): string {
  const q = (w: string) => `'${w.replace(/'/g, "''")}'`;
  if (d.kind === "email") return d.keys.map(searchTokens).filter((w) => w.length).map((w) => `(${w.map(q).join(" <-> ")})`).join(" | ");
  return d.keys
    .map((k) => {
      const whole = d.kind === "iban" ? [k.toLowerCase()] : [k, `39${k}`, `0039${k}`];
      const w = whole[0]!;
      const firsts = Array.from({ length: w.length - 2 }, (_, i) => w.slice(0, i + 2));
      const lasts = Array.from({ length: w.length - 3 }, (_, i) => w.slice(i + 1)).filter((x) => x.length >= 3);
      return `(${whole.map(q).join(" | ")} | ((${firsts.map(q).join(" | ")}) & (${lasts.map(q).join(" | ")})))`;
    })
    .join(" | ");
}

/**
 * Which of `details` are the organisation's own and public: a phone or e-mail among the contacts of its assistants or
 * groups, or a detail in a passage anyone may read (`public`) of a source the assistant uses (pages, documents, API
 * items; not verified answers, which a person may have written from a conversation, nor suggested questions).
 */
async function ownDetails(sql: Sql, tenantId: string, assistantId: string, details: readonly Detail[]): Promise<Set<Detail>> {
  const asked = details.filter((d) => !NEVER_OWN.has(d.kind));
  if (!asked.length) return new Set();
  const contacts = await sql<{ value: string | null }[]>`
    SELECT unnest(ARRAY[handoff->>'phone', handoff->>'email']) AS value FROM assistants WHERE tenant_id = ${tenantId}
    UNION SELECT unnest(ARRAY[contacts->>'phone', contacts->>'email']) FROM teams WHERE tenant_id = ${tenantId} AND contacts IS NOT NULL`;
  const own = givenIn(asked, contacts.flatMap((c) => (c.value ? [plain(c.value)] : [])), "no");
  const queries = [...new Set(asked.filter((d) => !own.has(d)).map(passageQuery).filter(Boolean))];
  if (!queries.length) return own;
  // Each detail its own passages: one that is on every page leaves the others theirs.
  const each = Math.max(1, Math.min(MAX_OWN_PASSAGES, Math.floor(MAX_OWN_PASSAGES_IN_ALL / queries.length)));
  const passages = await sql<{ content: string }[]>`
    SELECT p.content FROM unnest(${queries}::text[]) AS q(query) CROSS JOIN LATERAL (
      SELECT c.content FROM chunks c JOIN knowledge_sources s ON s.id = c.source_id AND s.tenant_id = c.tenant_id
      WHERE c.tenant_id = ${tenantId} AND ${ACCESS_PUBLIC} = ANY(c.access) AND s.type NOT IN ('answers', 'suggestions')
        AND c.source_id IN (SELECT unnest(source_ids) FROM assistants WHERE tenant_id = ${tenantId} AND id = ${assistantId})
        AND c.tsv @@ to_tsquery('simple', q.query)
      LIMIT ${each}) p`;
  for (const d of givenIn(asked, [...new Set(passages.map((p) => p.content))].map(plain), "all")) own.add(d);
  return own;
}

/** The tools whose results come from the knowledge, the team's settings, what is remembered or public official sites. */
const BUILT_IN_TOOLS = [SEARCH_TOOL, SOURCE_PAGE_TOOL, HANDOFF_TOOL, PLAYBOOK_TOOL, REMEMBER_TOOL, FORGET_TOOL, OFFICIAL_TOOL, LAW_TOOL];

/** The texts of a value a page sent (its context, what a page tool returned), however nested. */
const textsOf = (v: unknown): string[] =>
  typeof v === "string" ? [v] : typeof v === "number" ? [String(v)] : v && typeof v === "object" ? Object.values(v).flatMap(textsOf) : [];

/**
 * The visitor of a conversation, from all the assistant could read about them: the contact and message they left for a
 * person, their address and name on a channel, the page they were on, what is remembered about them (on every site, as
 * the assistant reads it), their messages and comments and what the team wrote to them, what page tools returned, and
 * their files, in that order and each oldest first. `unchecked` names what it read that is not kept: pictures, results
 * of actions and MCP tools. Null when the conversation is not there, or is of a site the person does not work on.
 */
async function visitorIn(sql: Sql, tenantId: string, conversationId: string, actor: Pick<Actor, "widgetScope">): Promise<{ visitor: Visitor; assistantId: string } | null> {
  const [conv] = await sql<
    { widget_id: string; assistant_id: string; subject_id: string; subject_kind: string; handoff_contact: { email?: string | null; phone?: string | null; message?: string | null } | null }[]
  >`SELECT widget_id, assistant_id, subject_id, subject_kind, handoff_contact FROM conversations WHERE tenant_id = ${tenantId} AND id = ${conversationId}`;
  if (!conv || !seesSite(actor, conv.widget_id)) return null;
  const thread = threadOfSubject(conv.subject_id);
  const [channel, pages, remembered, said, returned, files, [notKept]] = await Promise.all([
    thread ? sql<{ address: string; display_name: string | null }[]>`SELECT address, display_name FROM channel_threads WHERE tenant_id = ${tenantId} AND id = ${thread}` : [],
    sql<{ page: unknown }[]>`
      SELECT context AS page FROM runs WHERE tenant_id = ${tenantId} AND conversation_id = ${conversationId} AND context IS NOT NULL ORDER BY created_at, id`,
    sql<{ content: string }[]>`SELECT content FROM memories WHERE tenant_id = ${tenantId} AND subject_id = ${conv.subject_id} ORDER BY created_at, id`,
    sql<{ content: string }[]>`
      SELECT concat_ws(E'\\n', CASE WHEN role = 'user' OR author_name IS NOT NULL THEN content END, feedback_comment) AS content FROM messages
      WHERE tenant_id = ${tenantId} AND conversation_id = ${conversationId} AND (role = 'user' OR author_name IS NOT NULL OR feedback_comment IS NOT NULL) ORDER BY created_at, id`,
    sql<{ output: unknown }[]>`
      SELECT i.data->'output' AS output FROM run_inputs i JOIN runs r ON r.id = i.run_id
      WHERE r.tenant_id = ${tenantId} AND r.conversation_id = ${conversationId} ORDER BY i.created_at, i.call_id`,
    // The files up to what is read in all; the others only count, to say the conversation was not read in full.
    sql<{ name: string | null; text: string | null; files: number }[]>`
      SELECT name, text, files FROM (
        SELECT name, left(text, ${FILE_TEXT_MAX_CHARS}) AS text, created_at, id, (count(*) OVER ())::int AS files,
          coalesce(sum(length(left(text, ${FILE_TEXT_MAX_CHARS}))) OVER (ORDER BY created_at, id ROWS BETWEEN UNBOUNDED PRECEDING AND 1 PRECEDING), 0) AS read_before
        FROM attachments WHERE tenant_id = ${tenantId} AND conversation_id = ${conversationId}) a
      WHERE read_before < ${MAX_SCANNED} ORDER BY created_at, id`,
    // Pictures, and the tools called other than the built-in ones and the page's in the same run (whose results are in
    // run_inputs): a name is one tool within a run, an action of one run may share a page tool's name in another. A
    // call the visitor declined returned nothing.
    sql<{ images: boolean; actions: boolean }[]>`
      SELECT EXISTS (SELECT 1 FROM attachments WHERE tenant_id = ${tenantId} AND conversation_id = ${conversationId} AND media_type LIKE 'image/%') AS images,
        EXISTS (
          SELECT 1 FROM messages m, jsonb_array_elements(m.tool_calls) t
          WHERE m.tenant_id = ${tenantId} AND m.conversation_id = ${conversationId} AND jsonb_array_length(m.tool_calls) > 0
            AND NOT (t->>'name' = ANY(${BUILT_IN_TOOLS}))
            AND NOT coalesce((t->>'declined')::boolean, false)
            AND NOT (coalesce(t->>'outcome', '') = 'not_done' AND NOT coalesce((t->>'isError')::boolean, false))
            AND NOT EXISTS (
              SELECT 1 FROM runs r JOIN run_events e ON e.run_id = r.id
              WHERE r.tenant_id = ${tenantId} AND r.conversation_id = ${conversationId} AND r.assistant_message_id = m.id
                AND e.type = 'tool.input_required' AND e.data->>'kind' = 'client' AND e.data->>'name' = t->>'name')) AS actions`,
  ]);
  const contact = conv.handoff_contact;
  const visitor = visitorOf(
    [
      contact?.message ?? "",
      ...channel.map((c) => c.display_name ?? ""),
      // The host site's own id of a signed-in user may be their e-mail address.
      conv.subject_kind === "user" && !thread ? conv.subject_id.replace(/^user:/, "") : "",
      ...pages.flatMap((p) => textsOf(p.page)),
      ...remembered.map((m) => m.content),
      ...said.map((m) => m.content),
      ...returned.flatMap((r) => textsOf(r.output)),
      ...files.flatMap((f) => [f.name ?? "", f.text ?? ""]),
    ],
    [contact?.email, contact?.phone, ...channel.map((c) => c.address)],
  );
  if (files.length && files[0]!.files > files.length) visitor.partial = true;
  if (notKept?.images) visitor.unchecked.push("images");
  if (notKept?.actions) visitor.unchecked.push("actions");
  return { visitor, assistantId: conv.assistant_id };
}

/** Counts `n` checks by a person or an API key; 429 past the limit. */
export async function countChecks(limiter: RateLimiter, actor: Pick<Actor, "id" | "tenantId">, n: number): Promise<void> {
  for (let i = 0; i < n; i++) await limiter.hit(`visitor-data:person:${actor.tenantId}:${actor.id}`, VISITOR_DATA_CHECKS_PER_MINUTE, 60);
}

/** Masks the texts of one check, or of `readTexts`; `fromVisitor`: the first is a visitor's words (see masked). */
export type VisitorDataMasker = (texts: readonly string[] | readonly Read[], fromVisitor?: boolean) => Promise<VisitorDataMasked>;

/**
 * Masks what is saved from a conversation, named itself or by the assistant's reply to correct; one check, counted before
 * it is read. Null when it is not there or the person may not read it, for its site or for want of conversations:read:
 * what is masked tells what its visitor gave.
 */
export async function visitorDataMasker(
  s: { sql: Sql; limiter: RateLimiter },
  actor: Pick<Actor, "id" | "tenantId" | "permissions" | "widgetScope">,
  of: { conversationId: string } | { messageId: string },
): Promise<VisitorDataMasker | null> {
  if (!actor.permissions.has("conversations:read")) return null;
  const { sql } = s;
  const { tenantId } = actor;
  const conversationId = "conversationId" in of ? of.conversationId : await conversationOfReply(sql, tenantId, of.messageId);
  if (!conversationId) return null;
  await countChecks(s.limiter, actor, 1);
  const found = await visitorIn(sql, tenantId, conversationId, actor);
  if (!found) return null;
  const { visitor, assistantId } = found;
  return async (texts, fromVisitor) => {
    const reads = texts.map((t) => (typeof t === "string" ? read(t) : t));
    const n = countOf(reads);
    // Public already, and looked for in the texts alone: they tell nothing of the visitor.
    const own = n > MAX_COMPARED && n <= MAX_LOOKED_UP ? await ownDetails(sql, tenantId, assistantId, reads.flatMap((r) => r.items.flatMap((x) => x.detail ?? []))) : new Set<Detail>();
    const c = compare(reads, visitor, own);
    const given = c.texts.flatMap((t) => t.given).filter((d) => !own.has(d));
    for (const d of await ownDetails(sql, tenantId, assistantId, given)) own.add(d);
    return { ...masked(c, { own, fromVisitor }), partial: visitor.partial, unchecked: visitor.unchecked };
  };
}

/** The conversation of an assistant reply; null when there is none. */
async function conversationOfReply(sql: Sql, tenantId: string, messageId: string): Promise<string | null> {
  const [m] = await sql<{ conversation_id: string }[]>`SELECT conversation_id FROM messages WHERE tenant_id = ${tenantId} AND id = ${messageId} AND role = 'assistant'`;
  return m?.conversation_id ?? null;
}
