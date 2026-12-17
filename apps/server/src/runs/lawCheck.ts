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
import { messages } from "../i18n/messages.js";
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
    const item = /^\s*(?:[-*•]|\d{1,2}[.)])\s+/.test(line);
    // A sentence ends at . ! ? followed by a space and a capital, a quote or a bracket (not «art. 3», «n. 241», «D.Lgs. 33»).
    const parts = line.split(/(?<=[.!?])(\s+)(?=[A-ZÀ-ÖØ-Þ«"“(*\[])/);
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

/** Spans of a unit that are not claims of numbers: citation marks, addresses, link targets, list numbers, references. */
function claimedNumbers(unit: string, refs: LawReference[]): string[] {
  let t = unit;
  const blank = (a: number, b: number) => (t = t.slice(0, a) + " ".repeat(b - a) + t.slice(b));
  for (const r of refs) blank(r.start, r.end);
  t = t
    .replace(/\]\([^)]*\)/g, (m) => " ".repeat(m.length))
    .replace(/https?:\/\/\S+/g, (m) => " ".repeat(m.length))
    .replace(/\[\d+\]/g, (m) => " ".repeat(m.length))
    .replace(/^\s*\d{1,2}[.)]\s/, (m) => " ".repeat(m.length))
    // «comma 3», «lettera b)», «art. 5» without an act: parts of a reference, not claims.
    .replace(/\b(?:comm[ai]|co\.|art(?:icol[oi])?\.?|lettera|n\.)\s*\d+(?:[\s-]?(?:bis|ter|quater))?/gi, (m) => " ".repeat(m.length));
  const digits = [...t.matchAll(/\d+(?:[.,]\d+)*°?/g)].map((m) => numberKey(m[0]));
  // Deadlines in words too («entro trenta giorni»), not words that are also others («sei», «un», «mezzo»).
  const words = [...fold(t).matchAll(/\p{L}+/gu)].filter((m) => !AMBIGUOUS_WORDS.has(m[0])).flatMap((m) => {
    const n = NUMBER_WORDS.get(m[0]);
    return n === undefined ? [] : [String(n)];
  });
  return [...digits, ...words];
}

interface Read {
  actKey: string;
  article: string;
  commi: Set<string>;
  whole: boolean;
  link: string | null;
}

const key = (s: string) => s.toLowerCase().replace(/[\s-]+/g, "").replace(/^0+(?=\d)/, "");

export interface LawCheckResult {
  text: string;
  /** The parts taken out, as they were written (logged with the run, for the quality review). */
  dropped: string[];
}

interface CheckInput {
  sources: readonly SourcePassage[];
  provider: Pick<LawProvider, "references" | "site">;
}

/** What a sentence is checked against: the law passages read, the organisation's own ones, their references and numbers. */
function lawContext(o: CheckInput) {
  const lawPassages = o.sources.filter((s) => s.law);
  const read: Read[] = lawPassages.map((s) => ({ actKey: s.law!.actKey, article: key(s.law!.article), commi: new Set(s.law!.commi.map(key)), whole: s.law!.whole, link: s.url }));
  const lawIndexes = new Set(lawPassages.map((s) => s.index));
  const own = o.sources.filter((s) => !s.law && !s.official);
  const ownRefs = own.flatMap((s) => o.provider.references(`${s.title}\n${s.content}`));
  const lawNumbers = numbersIn(lawPassages.map((s) => `${s.title}\n${s.content}`).join("\n"));
  // Every passage of the run, the official websites' too: a number none of them states was written from memory.
  const anyNumbers = numbersIn(o.sources.map((s) => `${s.title}\n${s.content}`).join("\n"));
  const ownNumbers = numbersIn(own.map((s) => s.content).join("\n"));

  const refRead = (r: LawReference): boolean => {
    const matches = read.filter((x) => (r.actKey ? x.actKey === r.actKey : true) && (r.article ? x.article === key(r.article) : true));
    if (matches.some((x) => !r.comma || x.whole || x.commi.has(key(r.comma)))) return true;
    // Named by the organisation's own page: it stays (as that page says it).
    return ownRefs.some((x) => (r.actKey ? x.actKey === r.actKey : true) && (r.article ? x.article === key(r.article) : true) && (!r.actKey ? !!x.article : true));
  };

  /** "law": a sentence that relies on a law and passes; "fails": it names a law not read or a number not read; "plain": neither. */
  const judge = (text: string): "law" | "fails" | "plain" => {
    const refs = o.provider.references(text);
    const marks = [...text.matchAll(/\[(\d+)\]/g)].map((m) => Number(m[1]));
    const citesLaw = marks.some((n) => lawIndexes.has(n));
    const numbers = claimedNumbers(text, refs);
    if (!refs.length && !citesLaw) {
      // Once a law text was read, a sentence that cites nothing and states a number no passage of the run states
      // («hai 60 giorni per il ricorso») is the model's memory of a law: it goes too.
      if (read.length && !marks.length && numbers.some((n) => !anyNumbers.has(n))) return "fails";
      return "plain";
    }
    if (refs.some((r) => !refRead(r))) return "fails";
    if (numbers.some((n) => !lawNumbers.has(n) && !ownNumbers.has(n))) return "fails";
    return "law";
  };
  return { read, judge };
}

/**
 * How the check at the end will see a sentence (or list item), against the passages read so far: "law" (it relies on a
 * law and stays), "plain" (it stays), "fails" (it goes), or "site": the «taken from <site>» sentence, which stays only
 * while some of the law stays.
 */
export function lawUnitVerdict(unit: string, o: CheckInput): "law" | "plain" | "fails" | "site" {
  const v = lawContext(o).judge(unit);
  return v === "plain" && unit.toLowerCase().includes(o.provider.site) ? "site" : v;
}

/**
 * The answer with every sentence that names a law the run did not read, or a number its law passages do not state,
 * taken out; unchanged when there is none.
 */
export function lawChecked(text: string, o: CheckInput & { language: string | null | undefined }): LawCheckResult {
  const { read, judge } = lawContext(o);
  const units = answerUnits(text);
  const drop = new Set<number>();
  const verdicts = units.map((u) => judge(u.text));
  verdicts.forEach((v, i) => v === "fails" && drop.add(i));
  // A sentence that introduces a list («Secondo l'art. 22 …:») takes the list with it.
  for (const i of [...drop]) {
    if (!/:\s*$/.test(units[i]!.text)) continue;
    for (let j = i + 1; j < units.length && units[j]!.item; j++) drop.add(j);
  }
  if (!drop.size) return { text, dropped: [] };
  const lawLeft = verdicts.filter((v, i) => v === "law" && !drop.has(i)).length;
  // The «not on the site, taken from <site>» sentence is left only while some of the law is left.
  if (!lawLeft) units.forEach((u, i) => u.text.toLowerCase().includes(o.provider.site) && !drop.has(i) && drop.add(i));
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
  const link = read.find((r) => r.link && !out.includes(r.link))?.link ?? null;
  const notice = link ? `${m.lawNotRead} ${m.lawNotReadLink.replace("{link}", `[${o.provider.site}](${link})`)}` : m.lawNotRead;
  out = out.replace(/\n{3,}/g, "\n\n").trim();
  return { text: out ? `${out}\n\n${notice}` : notice, dropped };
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
      const m = /[.!?](?=\s+[A-ZÀ-ÖØ-Þ«"“(*\[])|\n/.exec(this.buffer);
      if (!m) return out;
      const cut = m.index + 1;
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
