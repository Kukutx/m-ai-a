/**
 * The answer check for law texts (1.0.54, «a wrong law cited with confidence is worse than none»). With law texts on,
 * every act and article an answer names must be one the run read (read_law_article) or one the organisation's own
 * sources name; every number, deadline or amount of a sentence that relies on a law must be in the passages read. A
 * sentence that fails goes, whole (the claim, not only its reference), with the list it introduces; the answer then
 * says, in the visitor's language, that the law's text was not found, with the link of an article that was read.
 * The check proves that the words were read, not that the law is the right one for the question: the chosen articles
 * and the tool's description steer that.
 */
import type { LawProvider, LawReference } from "../knowledge/lawTexts.js";
import { LANGUAGES, messages } from "../i18n/messages.js";
import type { SourcePassage } from "../models/types.js";

/** A part of the answer as checked: a sentence (or a list item) and the space after it. */
interface Unit {
  text: string;
  after: string;
  /** Starts a line that is a list item («- …», «1. …»). */
  item: boolean;
}

/** Splits the answer into sentences and list items, keeping everything between them so it can be put back. */
export function answerUnits(text: string): Unit[] {
  const units: Unit[] = [];
  const lines = text.split(/(\n+)/);
  for (let i = 0; i < lines.length; i += 2) {
    const line = lines[i] ?? "";
    const gap = lines[i + 1] ?? "";
    // A list item's marker («- », «1. ») stays with its first sentence: «1.» is not a sentence.
    const marker = /^\s*(?:[-*•]|\d{1,2}[.)])\s+/.exec(line)?.[0] ?? "";
    const item = !!marker;
    // A sentence ends at . ! ? followed by a space and a capital, a quote or a bracket (not «art. 3», «n. 241», «D.Lgs. 33»).
    const parts = line.slice(marker.length).split(/(?<=[.!?])(\s+)(?=[A-ZÀ-ÖØ-Þ«"“(*\[])/);
    parts[0] = marker + (parts[0] ?? "");
    for (let j = 0; j < parts.length; j += 2) {
      const last = j + 2 >= parts.length;
      units.push({ text: parts[j] ?? "", after: last ? gap : (parts[j + 1] ?? " "), item: item && j === 0 });
    }
  }
  return units;
}

// Italian number words up to a few thousand, as law texts write deadlines («entro trenta giorni»).
const UNITS = ["zero", "uno", "due", "tre", "quattro", "cinque", "sei", "sette", "otto", "nove"];
const TEENS = ["dieci", "undici", "dodici", "tredici", "quattordici", "quindici", "sedici", "diciassette", "diciotto", "diciannove"];
const TENS = ["", "", "venti", "trenta", "quaranta", "cinquanta", "sessanta", "settanta", "ottanta", "novanta"];
function italianWords(n: number): string[] {
  if (n < 10) return [UNITS[n]!];
  if (n < 20) return [TEENS[n - 10]!];
  if (n < 100) {
    const t = TENS[Math.floor(n / 10)]!;
    const u = n % 10;
    if (!u) return [t];
    return u === 1 || u === 8 ? [t.slice(0, -1) + UNITS[u]] : [t + UNITS[u]];
  }
  if (n < 1000) {
    const h = Math.floor(n / 100) === 1 ? "cento" : UNITS[Math.floor(n / 100)] + "cento";
    const r = n % 100;
    if (!r) return [h];
    return italianWords(r).flatMap((w) => (w.startsWith("o") ? [h + w, h.slice(0, -1) + w] : [h + w]));
  }
  const th = Math.floor(n / 1000);
  const head = th === 1 ? "mille" : `${UNITS[th]}mila`;
  const r = n % 1000;
  return r ? italianWords(r).map((w) => head + w) : [head];
}
const NUMBER_WORDS = new Map<string, number>([["un", 1], ["una", 1], ["mezzo", 0.5]]);
for (let n = 0; n <= 3000; n++) for (const w of italianWords(n)) NUMBER_WORDS.set(w, n);

/** Number words that are also other words («sei» you are, «un» a, «mezzo» means): claims only in digits. */
const AMBIGUOUS_WORDS = new Set(["un", "una", "uno", "sei", "mezzo", "zero"]);
const fold = (s: string) => s.toLowerCase().normalize("NFD").replace(/\p{M}+/gu, "");

/** A number as compared: «1.000» and «1000» alike, «16,79» as 16.79, «1°» as 1. */
function numberKey(raw: string): string {
  let s = raw.replace(/°/g, "");
  if (/^\d{1,3}(?:\.\d{3})+(?:,\d+)?$/.test(s)) s = s.replace(/\./g, "");
  s = s.replace(",", ".");
  const v = Number(s);
  return Number.isFinite(v) ? String(v) : raw;
}

/** The text with link targets («](https://…)») and bare addresses blanked, at the same length: an address is neither a
 * reference («…~art43») nor a number («!vig=2026-12-17»). */
function withoutLinks(text: string): string {
  return text.replace(/https?:\/\/[^\s()[\]]+/g, (m) => " ".repeat(m.length));
}

/** The last words of the server's «taken from <site>» line before the site, in every language («l'ho presa dal sito»). */
const SITE_LEADS = LANGUAGES.map((l) => fold(messages(l).officialNotOnSite.split("{source}")[0]!).trim().split(/\s+/).slice(-3).join(" ")).filter(Boolean);
const apostrophes = (s: string) => s.replace(/[’‘`]/g, "'");
/** Whether a part of the answer is the «taken from <site>» line: it names the site and links an article of it or says
 * it in the server's words. A pointer to the site («verifica su [Normattiva](https://www.normattiva.it)») is not. */
function attributionLine(unit: string, site: string): boolean {
  const u = apostrophes(fold(unit));
  if (!u.includes(site)) return false;
  return [...unit.matchAll(/https?:\/\/[^\s()[\]]+/g)].some((m) => m[0].toLowerCase().includes(site) && /urn:/i.test(m[0])) || SITE_LEADS.some((l) => u.includes(apostrophes(l)));
}

/** The numbers a text states, in digits or in (Italian) words. */
export function numbersIn(text: string): Set<string> {
  const out = new Set<string>();
  for (const m of text.matchAll(/\d+(?:[.,]\d+)*/g)) out.add(numberKey(m[0]));
  for (const m of fold(text).matchAll(/\p{L}+/gu)) {
    const n = NUMBER_WORDS.get(m[0]);
    if (n !== undefined) out.add(String(n));
  }
  return out;
}

/** A unit with what is not a claim of a number blanked out: references, citation marks, addresses, link targets, a list
 * item's number, and parts of references («comma 3», «lettera b)», «art. 5», «n. 241»). */
function numberText(unit: string, refs: LawReference[]): string {
  let t = unit;
  const blank = (a: number, b: number) => (t = t.slice(0, a) + " ".repeat(b - a) + t.slice(b));
  for (const r of refs) blank(r.start, r.end);
  return t
    .replace(REFERENCE_SHAPES, (m) => " ".repeat(m.length))
    .replace(/(?<=\])\([^)]*\)/g, (m) => " ".repeat(m.length))
    .replace(/https?:\/\/\S+/g, (m) => " ".repeat(m.length))
    .replace(/\[\d+\]/g, (m) => " ".repeat(m.length))
    .replace(/^\s*\d{1,2}[.)]\s/, (m) => " ".repeat(m.length))
    .replace(/\b(?:comm[ai]|co\.|art(?:icol[oi])?\.?|lettera|n\.)\s*\d+(?:[\s-]?(?:bis|ter|quater))?/gi, (m) => " ".repeat(m.length));
}

/** The numbers of a blanked text, in digits and in words; never words that are also others («sei», «un», «mezzo»). */
function numbersOf(t: string): string[] {
  const digits = [...t.matchAll(/\d+(?:[.,]\d+)*°?/g)].map((m) => numberKey(m[0]));
  const words = [...fold(t).matchAll(/\p{L}+/gu)].filter((m) => !AMBIGUOUS_WORDS.has(m[0])).flatMap((m) => {
    const n = NUMBER_WORDS.get(m[0]);
    return n === undefined ? [] : [String(n)];
  });
  return [...digits, ...words];
}

/**
 * The numbers and months a passage states, read as an answer's claims are read: not the numbers of its commi («1. …»),
 * the references it makes, its update notes, nor «un»/«una»; of a law passage's title only the article's heading.
 * Otherwise «1» would be stated by every article, «2» by any article with a comma 2-bis, «30» by any that cites a
 * decree of 30 June.
 */
const statedCache = new WeakMap<SourcePassage, { numbers: Set<string>; months: Set<string> }>();
function statedIn(s: SourcePassage, references: LawProvider["references"]): { numbers: Set<string>; months: Set<string> } {
  const cached = statedCache.get(s);
  if (cached) return cached;
  const v = { numbers: new Set<string>(), months: new Set<string>() };
  // A law passage's title is the act's (its date, number, Gazzetta) and the article's heading: only the heading states.
  const heading = s.law ? (/\(([^()]*)\)\s*$/.exec(s.title)?.[1] ?? "") : s.title;
  for (let line of `${heading}\n${s.content}`.split("\n")) {
    if (s.law) {
      if (/^\s*\(Note, not the rule:/.test(line)) continue;
      line = line.replace(/^\s*\d{1,4}(?:[\s-]?[a-z]{2,15})?\.\s/i, (m) => " ".repeat(m.length));
    }
    const t = numberText(line, references(line));
    for (const n of numbersOf(t)) v.numbers.add(n);
    // «entro un anno» states 1, though «un» alone is no number.
    if (/\bun[oa]?\s+(?:anno|mese|giorno|settimana|ora|volta)\b|\bun['’]ora\b/i.test(t)) v.numbers.add("1");
    for (const m of t.matchAll(MONTH_NAMES)) v.months.add(m[1]!.toLowerCase());
  }
  statedCache.set(s, v);
  return v;
}

interface Read {
  index: number;
  actKey: string;
  article: string;
  commi: Set<string>;
  whole: boolean;
  link: string | null;
}

const key = (s: string) => s.toLowerCase().replace(/[\s-]+/g, "").replace(/^0+(?=\d)/, "");

/** Month names, as dates in law texts write them: a date in the answer must name the month its passage names. */
const MONTHS_IT = ["gennaio", "febbraio", "marzo", "aprile", "maggio", "giugno", "luglio", "agosto", "settembre", "ottobre", "novembre", "dicembre"];
const DATES = new RegExp(String.raw`\b(?:(\d{1,2})°?\s+(${MONTHS_IT.join("|")})\s+(\d{4})|(\d{1,2})[/.](\d{1,2})[/.](\d{4})|(\d{4})-(\d{2})-(\d{2}))\b`, "gi");
const pad = (n: string | number) => String(n).padStart(2, "0");
/** The text with each whole date that is one of `days` (YYYY-MM-DD) blanked out, at the same length. */
function withoutDates(text: string, days: Set<string>): string {
  if (!days.size) return text;
  return text.replace(DATES, (all, d1, month, y1, d2, m2, y2, y3, m3, d3) => {
    const iso = y1 ? `${y1}-${pad(MONTHS_IT.indexOf(String(month).toLowerCase()) + 1)}-${pad(d1)}` : y2 ? `${y2}-${pad(m2)}-${pad(d2)}` : `${y3}-${m3}-${d3}`;
    return days.has(iso) ? " ".repeat(all.length) : all;
  });
}
/** Shapes that are always references, whatever act they name and whether or not the reader knows it: «44/2011»,
 * «(UE) 2016/679», «22 gennaio 2008, n. 37», «n. 12 del 2015», «legge regionale 12 del 2015». A numeric date
 * («15/04/2016») is none of them. */
const REFERENCE_SHAPES = new RegExp(
  [
    String.raw`(?<![\d/.])\d{1,4}\s*\/\s*\d{4}(?![\d/])`,
    String.raw`(?<![\d/.])(?:19|20)\d{2}\s*\/\s*\d{1,4}(?![\d/])`,
    String.raw`\b\d{1,2}°?\s+(?:${MONTHS_IT.join("|")})\s+\d{4}\s*,?\s*n\.\s*\d+`,
    String.raw`\bn\.\s*\d+\s+del(?:l['’])?\s*\d{4}\b`,
    String.raw`\blegg[ei]\s+(?:regional|provincial)[ei]\b[^.;\n\d]{0,40}?\d+\s+del\s+\d{4}\b`,
  ].join("|"),
  "gi",
);

/** An act's own date or year right after its name («il regolamento anagrafico del 1989», «decreto legislativo del 30
 * aprile 1992»): not a claim when it is the date of an act the sentence relies on («dal 1992 puoi pagare» still is). */
const ACT_DATE = new RegExp(
  String.raw`\b(?:legge|decreto(?:\s+legislativo|\s+legge|\s+del\s+presidente\s+della\s+repubblica)?|regolamento|codice|testo\s+unico|d\.\s?lgs\.?|d\.\s?p\.\s?r\.?|dpr|d\.\s?l\.)(?:\s+[\p{L}'’]+){0,2}?\s+(?:del|dell['’])\s*((?:(\d{1,2})°?\s+(${MONTHS_IT.join("|")})\s+)?(\d{4}))\b`,
  "giu",
);
function withoutActDates(text: string, dates: Set<string>): string {
  if (!dates.size) return text;
  return text.replace(ACT_DATE, (all: string, date: string, d: string | undefined, month: string | undefined, y: string) => {
    if (!(d ? dates.has(`${Number(d)} ${month!.toLowerCase()} ${y}`) : dates.has(y))) return all;
    return all.slice(0, all.length - date.length) + " ".repeat(date.length);
  });
}
const ACT_TITLE_DATE = new RegExp(String.raw`\b(\d{1,2})°?\s+(${MONTHS_IT.join("|")})\s+(\d{4})`, "i");

const MONTH_NAMES = /\b(gennaio|febbraio|marzo|aprile|maggio|giugno|luglio|agosto|settembre|ottobre|novembre|dicembre)\b/gi;

export interface LawCheckResult {
  text: string;
  /** The parts taken out, as they were written (logged with the run, for the quality review). */
  dropped: string[];
}

interface CheckInput {
  sources: readonly SourcePassage[];
  provider: Pick<LawProvider, "references" | "site">;
}

/** What a sentence is checked against: the law passages read, the organisation's own ones, and their references. */
function lawContext(o: CheckInput) {
  const lawPassages = o.sources.filter((s) => s.law);
  const read: Read[] = lawPassages.map((s) => ({ index: s.index, actKey: s.law!.actKey, article: key(s.law!.article), commi: new Set(s.law!.commi.map(key)), whole: s.law!.whole, link: s.url }));
  const lawIndexes = new Set(lawPassages.map((s) => s.index));
  const own = o.sources.filter((s) => !s.law && !s.official).map((s) => ({ s, refs: o.provider.references(`${s.title}\n${s.content}`) }));
  const sameArticle = (r: LawReference, x: { actKey: string | null; article: string | null }) =>
    (r.actKey ? x.actKey === r.actKey : true) && (r.article ? !!x.article && key(x.article) === key(r.article) : true);

  /** The passages read that a reference names (its comma among those read), or none. */
  const readFor = (r: LawReference): Read[] => (r.unknownAct ? [] : read.filter((x) => sameArticle(r, x) && (!r.comma || x.whole || x.commi.has(key(r.comma)))));
  /** The organisation's own passages that name the same act and article (as that page says it, it stays). */
  const ownFor = (r: LawReference) => own.filter((p) => p.refs.some((x) => (r.unknownAct ? !!x.article && key(x.article) === key(r.article ?? "") : sameArticle(r, x) && (!r.actKey ? !!x.article : true))));

  /** "law": a sentence that relies on a law and passes; "fails": it names a law not read, or a number or month its passages do not state; "plain": it names no law. */
  const judge = (text: string): "law" | "fails" | "plain" => {
    // Addresses are blanked: a link to an article («…~art43!vig=2026-12-17») is not a reference nor a number.
    const bare = withoutLinks(text);
    const refs = o.provider.references(bare);
    const marks = [...text.matchAll(/\[(\d+)\]/g)].map((m) => Number(m[1]));
    if (!refs.length && !marks.some((n) => lawIndexes.has(n))) return "plain";
    const backing = new Set<SourcePassage>(o.sources.filter((s) => marks.includes(s.index)));
    for (const r of refs) {
      const found = readFor(r);
      const named = ownFor(r);
      if (!found.length && !named.length) return "fails";
      for (const x of found) for (const s of lawPassages) if (s.index === x.index) backing.add(s);
      for (const p of named) backing.add(p.s);
    }
    // Its numbers and months must be in the passages it cites or names, not anywhere in the run's. A whole date equal to
    // the date in force of a law passage it cites or names («in vigore dal 15 aprile 2016») is that passage's own.
    const stated = new Set<string>();
    const months = new Set<string>();
    for (const b of backing) {
      const v = statedIn(b, o.provider.references);
      v.numbers.forEach((n) => stated.add(n));
      v.months.forEach((m) => months.add(m));
    }
    const inForce = new Set([...backing].filter((s) => s.law && s.modified).map((s) => s.modified!.slice(0, 10)));
    // The dates of the acts it relies on, as their titles give them: «del 1989», «del 30 maggio 1989» after the act's name.
    const actDates = new Set<string>();
    for (const b of backing) {
      if (!b.law) continue;
      actDates.add(b.law.actKey.split(":")[2] ?? "");
      const d = ACT_TITLE_DATE.exec(b.title);
      if (d) actDates.add(`${Number(d[1])} ${d[2]!.toLowerCase()} ${d[3]}`);
    }
    const claims = numberText(withoutActDates(withoutDates(bare, inForce), actDates), refs);
    if (numbersOf(claims).some((n) => !stated.has(n))) return "fails";
    if ([...claims.matchAll(MONTH_NAMES)].some((m) => !months.has(m[1]!.toLowerCase()))) return "fails";
    return "law";
  };
  /** The link of an article a sentence names or cites that was read, for the notice when the sentence goes. */
  const linkFor = (text: string): string | null => {
    const marks = new Set([...text.matchAll(/\[(\d+)\]/g)].map((m) => Number(m[1])));
    const named = o.provider.references(withoutLinks(text)).flatMap((r) => (r.unknownAct ? [] : read.filter((x) => sameArticle(r, x))));
    return (named[0] ?? read.find((x) => marks.has(x.index)))?.link ?? null;
  };
  return { judge, linkFor };
}

/**
 * How the check at the end will see a sentence (or list item), against the passages read so far: "law" (it relies on a
 * law and stays), "plain" (it stays), "fails" (it goes), or "site": the «taken from <site>» sentence, which stays only
 * while some of the law stays.
 */
// The context of a run's passages, built again only when passages are added (the hold judges every sentence).
const contexts = new WeakMap<object, { n: number; provider: CheckInput["provider"]; ctx: ReturnType<typeof lawContext> }>();

export function lawUnitVerdict(unit: string, o: CheckInput): "law" | "plain" | "fails" | "site" {
  let c = contexts.get(o.sources);
  if (!c || c.n !== o.sources.length || c.provider !== o.provider) contexts.set(o.sources, (c = { n: o.sources.length, provider: o.provider, ctx: lawContext(o) }));
  const v = c.ctx.judge(unit);
  return v === "plain" && attributionLine(unit, o.provider.site) ? "site" : v;
}

/**
 * The answer with every sentence that names a law the run did not read, or a number its law passages do not state,
 * taken out; unchanged when there is none.
 */
export function lawChecked(text: string, o: CheckInput & { language: string | null | undefined }): LawCheckResult {
  const { judge, linkFor } = lawContext(o);
  const units = answerUnits(text);
  const drop = new Set<number>();
  const verdicts = units.map((u) => judge(u.text));
  verdicts.forEach((v, i) => v === "fails" && drop.add(i));
  // A sentence that introduces a list («Secondo l'art. 22 …:») takes the list with it.
  for (const i of [...drop]) {
    if (!/:\s*$/.test(units[i]!.text)) continue;
    for (let j = i + 1; j < units.length && units[j]!.item; j++) drop.add(j);
  }
  const failed = drop.size;
  const lawLeft = verdicts.filter((v, i) => v === "law" && !drop.has(i)).length;
  // The «not on the site, taken from <site>» sentence is left only while some of the law is left.
  if (!lawLeft) units.forEach((u, i) => attributionLine(u.text, o.provider.site) && !drop.has(i) && drop.add(i));
  if (!drop.size) return { text, dropped: [] };
  const dropped = [...drop].sort((a, b) => a - b).map((i) => units[i]!.text);
  let out = "";
  units.forEach((u, i) => {
    if (drop.has(i)) {
      // Keep a paragraph break that the dropped part held.
      if (u.after.includes("\n") && !/\n\s*$/.test(out)) out += u.after;
      return;
    }
    out += u.text + u.after;
  });
  const m = messages(o.language);
  // The link of an article the part taken out named or cited, when it was read.
  const link = dropped.map(linkFor).find((l): l is string => !!l && !out.includes(l)) ?? null;
  const notice = link ? `${m.lawNotRead} ${m.lawNotReadLink.replace("{link}", `[${o.provider.site}](${link})`)}` : m.lawNotRead;
  out = out.replace(/\n{3,}/g, "\n\n").trim();
  // Only the «taken from <site>» line went (no law was stated): no law was left out to say so.
  if (!failed && out) return { text: out, dropped };
  return { text: out ? `${out}\n\n${notice}` : notice, dropped };
}

/** Where the first sentence (or line) of a text ends, after its full stop or line break; -1 when none has ended yet. */
function sentenceEnd(text: string): number {
  const ends = /[.!?](?=\s+[A-ZÀ-ÖØ-Þ«"“(*\[])|\n/g;
  for (let m = ends.exec(text); m; m = ends.exec(text)) {
    // «1. » at the start of a line is a numbered list's marker, not a sentence.
    if (m[0] !== "\n" && /^\s*\d{1,2}$/.test(text.slice(text.lastIndexOf("\n", m.index) + 1, m.index))) continue;
    return m.index + 1;
  }
  return -1;
}

/**
 * Holds back what the visitor would see of an answer while it can still be taken out by the check: complete sentences
 * and list items go out as they come while each passes the check against the passages read so far (passages are only
 * added, so it still passes at the end). The «taken from <site>» sentence waits, with what follows it, until a sentence
 * that relies on a law passes (then it stays at the end too). From the first sentence that does not pass, the rest waits
 * for the check at the end, whose text then replaces what was shown (message.completed).
 */
export class LawHold {
  private buffer = "";
  /** Sentences waiting for a sentence of law after the «taken from <site>» one. */
  private waiting = "";
  private lawShown = false;
  private holding = false;
  constructor(private readonly verdict: (unit: string) => "law" | "plain" | "fails" | "site") {}

  /** Takes a piece of the answer; returns what may be sent now. */
  take(piece: string): string {
    if (this.holding) return "";
    this.buffer += piece;
    let out = "";
    for (;;) {
      // The next sentence end (a full stop before a capital, not «art. 3» or «D.P.R. 445») or line break.
      const cut = sentenceEnd(this.buffer);
      if (cut < 0) return out;
      const unit = this.buffer.slice(0, cut);
      this.buffer = this.buffer.slice(cut);
      if (!this.next(unit)) return out;
      out += this.ready();
    }
  }

  /** At the end: what is left when it passes and nothing waits, else "" (the check's text replaces it). */
  rest(): string {
    if (this.holding) return "";
    const r = this.buffer;
    this.buffer = "";
    if (!this.next(r)) return "";
    const out = this.ready();
    if (this.waiting.trim()) this.holding = true;
    return out;
  }

  /** Whether part of the answer waited for the check. */
  get held(): boolean {
    return this.holding;
  }

  private shown = "";
  /** Judges one sentence; false once the rest must wait for the end. */
  private next(unit: string): boolean {
    if (!unit.trim()) {
      (this.waiting ? (s: string) => (this.waiting += s) : (s: string) => (this.shown += s))(unit);
      return true;
    }
    const v = this.verdict(unit);
    if (v === "fails") {
      this.holding = true;
      return false;
    }
    if (v === "law") this.lawShown = true;
    if (this.waiting || (v === "site" && !this.lawShown)) this.waiting += unit;
    else this.shown += unit;
    if (this.waiting && this.lawShown) {
      this.shown += this.waiting;
      this.waiting = "";
    }
    return true;
  }

  private ready(): string {
    const r = this.shown;
    this.shown = "";
    return r;
  }
}
