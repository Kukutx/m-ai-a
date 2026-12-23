/**
 * The search behind the console's help: which parts of the guide answer a question, and which lines of them. No model, no
 * database. A part is found by its passages (a paragraph, a point of a list, a row of a table), so a long part is as easy
 * to find as a short one and is given by the lines that fit. The page open counts, the words people use stand for the
 * guide's (words.ts), and a part that hardly fits is not given.
 */
import { foldLanguage, isTopicWord, searchTokens, stem, stripAccents } from "../knowledge/tokenize.js";
import { catalog, labelsIn } from "./dictionary.js";
import type { Guide, GuideLanguage, GuideSection } from "./guide.js";
import { HELP_PAGES, helpPage, mayRead, namesOf, neededFor, partOfPage, type Asker, type HelpPage } from "./pages.js";
import { partOfTask, taskOf } from "./tasks.js";
import { ABOUT_HELP, ACTS, COMMON, GOES_ON, HELP_PART, POINTS_HERE, PROBLEM, RENAMED, SYNONYMS, WHAT_IS, WHAT_TIME, WHEN, WHO_DID } from "./words.js";

/** A found part: how well it fits (higher is better), its text by the lines that fit (all of it when short), and the few to show first. */
export interface GuideHit {
  section: GuideSection;
  score: number;
  excerpt: string;
  lead: string;
}

export interface Found {
  hits: GuideHit[];
  /** What fits best is for another role: the part. Then `hits` holds what else this person may read. */
  others: GuideSection | null;
  /** How well what fits best answers what is asked: only a clear one may be shown as the answer. */
  fit: Fit;
}
/** «clear»: it is the answer; «near»: it may be; «none»: the guide has no answer that words can find. */
export type Fit = "clear" | "near" | "none";

/** The most characters given of the part that fits best, and of each other one. */
export const EXCERPT_CHARS = [2_600, 1_400] as const;
/** A numbered list up to this long is given whole: its steps belong together. */
const LIST_CHARS = 2_400;
/** A paragraph longer than this is read by its sentences, some at a time. */
const LONG_CHARS = 700;

interface Passage {
  text: string;
  /** The heading rows of the table this row is from, given once above its rows. */
  lead: string;
  /** What joins it to the passage before it. */
  join: "\n\n" | "\n" | " ";
  /** The numbered list it is a step of, by its first passage. */
  list: number | null;
}

const ITEM = /^(?:[-*]|\d+\.)\s/;

/** A part's text as passages, in order: paragraphs, points and steps, rows of a table, code. */
export function passagesOf(content: string): Passage[] {
  const out: Passage[] = [];
  const add = (text: string, join: Passage["join"], lead = "", list: number | null = null) => {
    pieces(text).forEach((piece, i) => out.push({ text: piece, lead, join: i ? " " : join, list }));
  };
  let block: string[] = [];
  let fence = false;
  const flush = () => {
    const lines = block;
    block = [];
    if (!lines.length) return;
    if (lines[0]!.startsWith("|") && /^\|[\s:|-]+$/.test(lines[1] ?? "")) {
      const lead = lines.slice(0, 2).join("\n");
      lines.slice(2).forEach((row, i) => out.push({ text: row, lead, join: i ? "\n" : "\n\n", list: null }));
      return;
    }
    if (!ITEM.test(lines[0]!)) return add(lines.join("\n").trimEnd(), "\n\n");
    const items: string[][] = [];
    for (const line of lines) {
      if (ITEM.test(line) || !items.length) items.push([line]);
      else items.at(-1)!.push(line);
    }
    const steps = /^\d/.test(lines[0]!) ? out.length : null;
    items.forEach((item, i) => add(item.join("\n").trimEnd(), i ? "\n" : "\n\n", "", steps));
  };
  const lines = content.split("\n");
  lines.forEach((line, i) => {
    if (/^\s*(```|~~~)/.test(line)) fence = !fence;
    // An empty line ends a block, unless a list goes on under it.
    const next = lines[i + 1] ?? "";
    const goesOn = block.length > 0 && ITEM.test(block[0]!) && (/^\s+\S/.test(next) || ITEM.test(next));
    if (!fence && !line.trim() && !goesOn) flush();
    else block.push(line);
  });
  flush();
  return out;
}

/** A long paragraph by its sentences, some together; never cut inside bold. Lists, tables and code stay whole. */
const SENTENCE = /(?<=[.!?:»)]\s?)(?<=[.!?][»)*]{0,3})\s+(?=[\p{Lu}*«"(])/u;
const openBold = (text: string): boolean => (text.match(/\*\*/g)?.length ?? 0) % 2 === 1;
function pieces(text: string): string[] {
  if (text.length <= LONG_CHARS || /\n\s*(?:[-*|]|\d+\.)|```/.test(text)) return [text];
  const out: string[] = [];
  let piece = "";
  for (const sentence of text.split(SENTENCE)) {
    piece += (piece ? " " : "") + sentence;
    if (piece.length >= LONG_CHARS / 2 && !openBold(piece)) {
      out.push(piece);
      piece = "";
    }
  }
  if (piece) out.push(piece);
  return out;
}

interface Entry {
  section: GuideSection;
  passages: Passage[];
  /** Each passage's words and how many times. */
  counts: Map<string, number>[];
  sizes: number[];
  head: Set<string>;
  /** The heading's words that say what it is about. */
  about: string[];
  /** Every word of the part, and those it writes only in quotes: examples and messages, not what it is about. */
  words: Set<string>;
  quoted: Set<string>;
}

interface Index {
  entries: Entry[];
  average: number;
  /** Words the guide writes only in its examples («TARI»): it does not speak of them. */
  examples: Set<string>;
  /** Every word of the guide, and those a mistyped word may stand for: of a heading, or of several parts. */
  words: Set<string>;
  usual: string[];
}

const indexes = new WeakMap<object, Index>();
const QUOTED = /«[^»]*»|“[^”]*”|"[^"\n]*"/gu;

function indexOf(guide: Guide, language: GuideLanguage): Index {
  const sections = guide.sections[language];
  let index = indexes.get(sections);
  if (!index) {
    const entries = sections.map((section): Entry => {
      const passages = passagesOf(section.content);
      const tokens = passages.map((p) => searchTokens(p.text).map(stripAccents));
      const counts = tokens.map((list) => {
        const m = new Map<string, number>();
        for (const w of list) m.set(w, (m.get(w) ?? 0) + 1);
        return m;
      });
      const head = new Set(searchTokens(section.path.at(-1) ?? section.guide).map(stripAccents));
      const words = new Set([...head, ...tokens.flat()]);
      const said = new Set([...head, ...searchTokens(section.content.replace(QUOTED, " ")).map(stripAccents)]);
      return { section, passages, counts, sizes: tokens.map((x) => x.length), head, about: [...head].filter((w) => !/^\d+$/.test(w) && isTopicWord(w)), words, quoted: new Set([...words].filter((w) => !said.has(w))) };
    });
    const said = new Set(entries.flatMap((e) => [...e.words].filter((w) => !e.quoted.has(w))));
    const examples = new Set(entries.flatMap((e) => [...e.quoted]).filter((w) => !said.has(w)));
    const sizes = entries.flatMap((e) => e.sizes);
    const words = new Set(entries.flatMap((e) => [...e.words]));
    const usual = [...words].filter((w) => w.length >= TYPO_CHARS - 1 && isTopicWord(w) && entries.filter((e) => e.words.has(w)).length >= (entries.some((e) => e.head.has(w)) ? 1 : 3));
    index = { entries, average: sizes.reduce((x, y) => x + y, 0) / (sizes.length || 1) || 1, examples, words, usual };
    indexes.set(sections, index);
  }
  return index;
}

/** One thing a question asks about: the forms of the words that say it, and how much it counts. */
export interface Term {
  forms: { root: string; weight: number }[];
  weight: number;
}

/** The root a word is matched by: its endings of number, gender and person cut, so «rispondo» finds «Rispondi». */
export function rootOf(word: string, language: string | null): string {
  const w = stripAccents(word);
  if (/\d/.test(w)) return w;
  if (language === "it") {
    const ending = /(?:[aei]re|[aeiou]+)$/.exec(w)?.[0].length ?? 0;
    return w.length >= 5 ? w.slice(0, Math.max(4, w.length - ending)) : w.length === 4 ? w.replace(/[aeio]$/, "") : w;
  }
  const s = stem(w);
  return s.length >= 5 ? s.replace(/e$/, "") : s;
}

/**
 * What else an Italian word may be a form of: «modificato», «cambiando» of a verb, as «modifica» and «cambio» are. Not from
 * a short one: «invito» is no form of «inviare», nor «sospendo» a gerund; nor from a noun such as «attività».
 */
function verbOf(word: string): string | null {
  const m = /t[àù]$/.test(word) ? null : /^(.{4,}?)(?:[aiu]t[oaei]|[ae]ndo)$/.exec(stripAccents(word));
  return m && (m[1]!.length > 4 || /(?:at[oaei]|ando)$/.test(word)) ? m[1]! : null;
}

/** Whether a word of the guide is a form of `root`: it starts with it, and a short root takes only a short ending. */
const isForm = (root: string, word: string): boolean => word.startsWith(root) && (root.length >= 5 || word.length <= root.length + (root.length >= 4 ? 3 : 1));

const HAN = /\p{Script=Han}/u;

/** A word this long the guide has not may be mistyped: one letter off; from LONG_TYPO letters, two. */
const TYPO_CHARS = 6;
const LONG_TYPO = 9;

/** The word of the guide a mistyped one stands for: the only nearest, with the same first letter; else the word itself. */
function untyped(index: Index, word: string, root: string, asked: readonly string[]): string {
  if (word.length < TYPO_CHARS || HAN.test(word) || /\d/.test(word) || asked.some((p) => word.startsWith(p)) || [...index.words].some((w) => isForm(root, w))) return word;
  const most = word.length >= LONG_TYPO ? 2 : 1;
  let best: string[] = [];
  let least = most;
  for (const w of index.usual) {
    if (w[0] !== word[0] || Math.abs(w.length - word.length) > least) continue;
    const d = lettersOff(word, w);
    if (d > least) continue;
    if (d < least) best = [];
    least = d;
    best.push(w);
  }
  // Forms of one word («collega», «colleghi») are one meaning.
  return best.length && best.every((w) => w.slice(0, 4) === best[0]!.slice(0, 4)) ? best[0]! : word;
}

/** How many letters apart two words are: one missing, added, changed, or two swapped. */
function lettersOff(a: string, b: string): number {
  let before: number[] = [];
  let row = Array.from({ length: b.length + 1 }, (_, i) => i);
  for (let i = 1; i <= a.length; i++) {
    const next = [i];
    for (let j = 1; j <= b.length; j++) {
      let d = Math.min(row[j]! + 1, next[j - 1]! + 1, row[j - 1]! + (a[i - 1] === b[j - 1] ? 0 : 1));
      if (i > 1 && j > 1 && a[i - 1] === b[j - 2] && a[i - 2] === b[j - 1]) d = Math.min(d, before[j - 2]! + 1);
      next.push(d);
    }
    before = row;
    row = next;
  }
  return row[b.length]!;
}

/** Whether a word begins as `piece` says (words.ts); one of up to three letters is the word itself: «log» is not «logo». */
const says = (word: string, piece: string): boolean => (piece.length > 3 ? word.startsWith(piece) : word === piece || word === `${piece}s`);

/** What a question is about, in the guide's words: its own words without the common ones, and what they stand for. */
export function termsOf(question: string, lang: string, guideLang: GuideLanguage, index?: Index): Term[] {
  const text = question.normalize("NFKC").toLowerCase();
  const language = guideLang === "it" ? "it" : foldLanguage(text);
  const asked = (SYNONYMS[guideLang] ?? []).flatMap(([a]) => a.split(" "));
  const words = searchTokens(text).map((w) => (index && isTopicWord(w) && !COMMON.has(w) ? untyped(index, stripAccents(w), rootOf(w, language), asked) : w));
  const plain = words.map(stripAccents);
  const terms = new Map<string, Term>();
  const about = words.filter((w) => !HAN.test(w) && w.length > 1 && isTopicWord(w) && !COMMON.has(w));
  const meant = (SYNONYMS[HAN.test(text) ? "zh" : guideLang] ?? []).map(([said, stands]) => [said.split(" "), stands] as const).filter(([pieces]) => pieces.every((p) => (HAN.test(p) ? text.includes(p) : plain.some((w) => says(w, p)))));
  const dated = about.filter((w) => !WHEN.has(w));
  for (const w of dated.length > 1 || meant.length ? dated : about) {
    // «What day is it today?»: of the moment, not of the guide.
    if (WHEN.has(w)) {
      terms.set(w, { forms: [], weight: 1 });
      continue;
    }
    const root = rootOf(w, language);
    const verb = language === "it" ? verbOf(w) : null;
    if (!terms.has(root)) terms.set(root, { forms: [{ root, weight: 1 }, ...(verb ? [{ root: verb, weight: 0.9 }] : [])], weight: 1 });
  }
  // A name that heads no part of the guide may be the one from before a change, or from after it: the other counts for it.
  for (const pair of index ? RENAMED[guideLang] : []) {
    const [before, now] = pair.map((name) => searchTokens(name.toLowerCase()).filter(isTopicWord).map(stripAccents));
    // One or several of it; «messaging» is not «message».
    const same = (a: string, b: string) => (guideLang === "it" ? rootOf(a, "it") === rootOf(b, "it") : a.replace(/s$/, "") === b.replace(/s$/, ""));
    for (const [name, other] of [[before!, now!], [now!, before!]] as const) {
      const own = name.map((word) => plain.find((w) => same(w, word)));
      if (own.some((w) => !w) || index!.entries.some((e) => e.about.length === name.length && name.every((word) => e.about.some((w) => same(w, word))))) continue;
      for (const w of own) {
        const term = terms.get(rootOf(w!, language));
        if (term) term.forms = [...term.forms.map((f) => ({ ...f, weight: f.weight / 2 })), ...other.map((word) => ({ root: rootOf(word, guideLang), weight: 1 }))];
      }
    }
  }
  const said = (list: string, weight: number): Term["forms"] => list.split(" ").map((w) => ({ root: rootOf(w.toLowerCase(), guideLang), weight }));
  const own = String(lang).toLowerCase().split(/[-_]/)[0]!;
  for (const [pieces, stands] of meant) {
    // Two words together say which meaning one of them has («nome sbagliato», «sbagliato»).
    if (pieces.length === 1 && meant.some(([more]) => more.length > 1 && more.includes(pieces[0]!))) continue;
    const asked = pieces.join(" ");
    if (HAN.test(asked)) {
      terms.set(asked, { forms: said(stands, 1), weight: 1 });
      continue;
    }
    const at = pieces.map((p) => plain.findIndex((w) => says(w, p)));
    // The words it stands for count as one more thing asked, and where they are the question's own are held in part.
    const forms = said(stands, 1);
    for (const i of at) {
      const term = terms.get(rootOf(words[i]!, language));
      for (const f of term ? forms : []) if (!term!.forms.some((x) => x.root === f.root)) term!.forms.push({ ...f, weight: 0.5 });
    }
    terms.set(`=${stands}`, { forms, weight: 0.8 });
  }
  // A console language without a guide: its own labels say which words of the English guide are meant.
  if (own !== guideLang && own !== "en") for (const label of labelsIn(text, own)) terms.set(`~${label}`, { forms: said(label, 1), weight: 0.8 });
  return [...terms.values()];
}

/** What a word counts in a part that writes it only in quotes. */
const QUOTED_ONLY = 0.5;
const K1 = 1.2;
const B = 0.4;
/** A part must hold at least this much of what is asked, by weight, or it is not given. */
const LEAST_HELD = 0.3;
/** And fit at least this well beside the best one. */
const LEAST_BESIDE = 0.45;
/**
 * How well what fits best answers what is asked, as far as words can tell; `next`: the score of what comes after it on
 * another thing. «none»: neither its heading says some of the question, nor its text nearly all of it by more than one
 * word (a word the guide only mentions is not its subject), or the question is mostly of words the guide has not.
 * «clear»: it stands well apart from the next.
 */
function fitOf({ entry, held, headed, terms, unknown, score }: Scored, next: number): Fit {
  // Where the heading says none of the question, by more.
  const apart = next < score * (headed > 0 ? APART_FROM_NEXT : APART_BY_TEXT);
  if (headed >= 0.23 && held >= 0.3) {
    if (score < (unknown < 0.5 ? 4 : 5.5)) return "none";
    // Of a question it holds less than half of, only what fits very well is sure.
    return score >= 5 && (held >= 0.5 || score >= 14) && (headed >= 0.75 || (score >= 5.5 && apart)) ? "clear" : "near";
  }
  const steps = Boolean(taskOf(entry.section.id));
  const near = held >= 0.75 ? (terms > 1 && score >= 4.5) || (steps && score >= 8) : (held >= 0.5 && terms > 1 && score >= 9) || (steps && score >= 11);
  return near ? (score >= 10 && apart ? "clear" : "near") : "none";
}
const APART_FROM_NEXT = 0.8;
const APART_BY_TEXT = 0.6;
/** About how many parts the shipped guide has, a language, at least. */
const GUIDE_PARTS = 200;
/** The words of the question decide; the page open breaks a tie, a little more when the question points at it («questa»). */
const ON_PAGE = 1.7;
const ON_PAGE_HERE = 1.8;
/** A «How to» entry before the chapter that explains the same thing, unless the question is what the thing is. */
const TASK = 1.5;
/** An entry fits a question as well as its own chapter from this much of the chapter's score. */
const STEPS = 0.45;
/** As much as makes a tie. */
const NEARLY = 0.9;

interface Scored {
  entry: Entry;
  score: number;
  held: number;
  /** How many of the things asked it holds. */
  terms: number;
  /** How much of the question no part of the guide holds. */
  unknown: number;
  /** Each passage's own score. */
  passages: number[];
  /** What the heading holds of the question, by weight (`headed`: from 0 to 1), and which of its words. */
  head: number;
  headed: number;
  named: Set<string>;
}

function scored(index: Index, terms: Term[]): Scored[] {
  const n = index.entries.length;
  const out = index.entries.map((entry): Scored => ({ entry, score: 0, held: 0, terms: 0, unknown: 0, passages: entry.passages.map(() => 0), head: 0, headed: 0, named: new Set() }));
  let total = 0;
  let unknown = 0;
  for (const term of terms) {
    // Forms are weighed by how many parts hold them; the term by its best form there.
    const forms = term.forms.map((f) => {
      const inPart = index.entries.map((e) => [...e.words].filter((w) => isForm(f.root, w) && !index.examples.has(w)));
      const parts = inPart.filter((x) => x.length).length;
      return { ...f, inPart, idf: parts ? Math.log(1 + (n - parts + 0.5) / (parts + 0.5)) : 0 };
    });
    const most = Math.max(0, ...forms.map((f) => f.idf * f.weight));
    total += term.weight * (most || Math.log(1 + n));
    if (!most) unknown += term.weight * Math.log(1 + n);
    if (!most) continue;
    out.forEach((s, i) => {
      let held = 0;
      let head = 0;
      const best = s.passages.map(() => 0);
      for (const f of forms) {
        const words = f.inPart[i]!;
        if (!words.length) continue;
        const value = f.idf * f.weight * (words.every((w) => s.entry.quoted.has(w)) ? QUOTED_ONLY : 1);
        held = Math.max(held, value);
        const inHead = words.filter((w) => s.entry.head.has(w));
        for (const w of inHead) s.named.add(w);
        if (inHead.length) head = Math.max(head, value);
        s.passages.forEach((_, p) => {
          const tf = words.reduce((x, w) => x + (s.entry.counts[p]!.get(w) ?? 0), 0);
          const here = tf ? (value * tf * (K1 + 1)) / (tf + K1 * (1 - B + (B * s.entry.sizes[p]!) / index.average)) : 0;
          best[p] = Math.max(best[p]!, here) + 0.3 * Math.min(best[p]!, here);
        });
      }
      s.held += term.weight * held;
      if (held) s.terms++;
      s.head += term.weight * head;
      best.forEach((v, p) => (s.passages[p]! += term.weight * v));
    });
  }
  for (const s of out) {
    s.held = total ? s.held / total : 0;
    s.headed = total ? s.head / total : 0;
    s.unknown = total ? unknown / total : 0;
    const sorted = [...s.passages].sort((x, y) => y - x);
    // A heading the question says whole is what the part is about; one word of a long heading says less.
    const whole = s.entry.about.length ? s.entry.about.filter((w) => s.named.has(w)).length / s.entry.about.length : 0;
    s.score = ((sorted[0] ?? 0) + 0.15 * (sorted[1] ?? 0) + s.head * (0.9 + 1.4 * whole)) * (0.4 + 0.6 * s.held);
  }
  return out;
}

/** A part's text by the passages that fit best, in their order, at most about `max` characters; all of it when it is no longer. */
export function excerptOf(section: GuideSection, fits: number[] | null, max: number): string {
  if (section.content.length <= max) return section.content;
  const passages = passagesOf(section.content);
  const size = (list: number[]) => list.reduce((x, i) => x + passages[i]!.text.length + 2, 0);
  const taken = new Set<number>();
  let used = 0;
  for (const i of passages.map((_, k) => k).sort((x, y) => (fits?.[y] ?? 0) - (fits?.[x] ?? 0) || x - y)) {
    if (taken.size && fits && !fits[i]) break;
    const p = passages[i]!;
    let more = [i];
    // The steps of a list are given together, a sentence with the opening of its paragraph, and what follows «:» with it.
    if (p.list !== null) {
      const steps = passages.flatMap((x, k) => (x.list === p.list ? [k] : []));
      if (size(steps) <= Math.min(max, LIST_CHARS)) more = steps;
    }
    let first = more[0]!;
    while (passages[first]!.join === " ") first--;
    if (first !== more[0] && size([first, ...more]) <= max) more = [first, ...more];
    if (first > 0 && passages[first - 1]!.text.trimEnd().endsWith(":")) more = [first - 1, ...more];
    more = more.filter((x) => !taken.has(x));
    if (taken.size && used + size(more) > max) continue;
    for (const x of more) taken.add(x);
    used += size(more);
  }
  let text = "";
  let last = -1;
  for (const i of [...taken].sort((x, y) => x - y)) {
    const p = passages[i]!;
    const newTable = p.lead && p.lead !== passages[last]?.lead;
    const join = i === last + 1 ? p.join : p.join === " " ? " … " : p.lead && !newTable ? "\n" : last >= 0 && ITEM.test(p.text) && ITEM.test(passages[last]!.text) ? "\n" : "\n\n";
    text += (text ? join : "") + (newTable ? `${p.lead}\n` : "") + p.text;
    last = i;
  }
  return text;
}

/** Where the chapter that explains a thing fits best, what to do comes before it: the entry of «How to» about the same. */
function stepsFirst(found: Scored[], language: GuideLanguage): void {
  const best = found[0];
  if (!best || taskOf(best.entry.section.id)) return;
  const entry = (least: number, own: boolean) =>
    found.findIndex((s) => {
      const t = taskOf(s.entry.section.id);
      return t && s.score >= best.score * least && (!own || `${language}/${t.chapter[language]}` === best.entry.section.id);
    });
  const own = entry(STEPS, true);
  const at = own < 0 ? entry(NEARLY, false) : own;
  if (at < 0) return;
  const [steps] = found.splice(at, 1);
  found.unshift({ ...steps!, score: best.score, held: Math.max(steps!.held, best.held), headed: Math.max(steps!.headed, best.headed), terms: Math.max(steps!.terms, best.terms) });
}

/** The most characters of a part shown first. */
const LEAD_CHARS = 420;

/** How a page's chapter opens, before the words that answer. */
const LABEL = /^\*\*(?:A che cosa serve|What it is for)\.\*\* /;
/** A passage stands out from this much more than the next, in a part whose heading says less than this of the question. */
const STANDS_OUT = 1.3;
const HEADING_SAYS = 0.5;

/**
 * What to show of a part before the rest: all of a «How to»; of another, how it opens, or the passage the question is
 * about when `fits` says so (its heading does not). A row of a table is no answer by itself (one cause among several):
 * nothing then, the part is one click away.
 */
export function leadOf(section: GuideSection, fits: number[] | null): string {
  if (taskOf(section.id) || section.content.length <= LEAD_CHARS) return section.content;
  const passages = passagesOf(section.content);
  const [first, second] = (fits ?? []).map((score, at) => ({ score, at })).sort((x, y) => y.score - x.score);
  const found = first && first.score > (second?.score ?? 0) * STANDS_OUT && !passages[first.at]!.lead;
  const { text, lead } = passages[found ? first.at : 0]!;
  // A point or a step alone, without its mark.
  const own = (ITEM.test(text) ? text.replace(ITEM, "").replace(/\s+/g, " ") : text).replace(LABEL, "");
  if (lead || own.includes("```")) return "";
  let out = "";
  const sentences = own.split(SENTENCE);
  if (sentences.at(-1)!.endsWith(":")) sentences.pop();
  for (const sentence of sentences) {
    if (out && out.length + sentence.length > LEAD_CHARS && !openBold(out)) break;
    out += (out ? " " : "") + sentence;
  }
  return out;
}

export interface SearchOptions {
  /** The console page open, by its id. */
  page?: string | null;
  limit?: number;
  /** The question before this one, for one that goes on from it. */
  before?: string | null;
  /** Who is asking; absent: someone who may read everything. */
  who?: Asker;
  /** A part known to answer the question (a question offered by the help): given first. */
  part?: string | null;
}

/** Guides written for other readers (who builds the website, who answers for privacy): they come first only when they fit clearly best. */
const APART: ReadonlySet<string> = new Set(["integrazione-sito", "website-integration", "privacy-e-dati", "privacy-and-data"]);
/** The administrators' guide, for who sets nothing up: what it says of their pages is for someone else. */
const FOR_ADMINS: ReadonlySet<string> = new Set(["guida-amministratori", "admin-guide"]);
/** Where the guide speaks of what does not work. */
const PROBLEMS = /\/(?:problemi-e-soluzioni|troubleshooting)|#(?:domande-frequenti|common-questions)$/;

const pageWords = (page: HelpPage, language: GuideLanguage): string[] => searchTokens(catalog(language)[page.title] ?? page.title).filter(isTopicWord).map(stripAccents);

/** «What is the page … for?»: the page a question names and asks nothing else about. */
function pageAsked(question: string, language: GuideLanguage): HelpPage | null {
  const topics = (text: string) => [...new Set(searchTokens(text.toLowerCase()).filter((w) => isTopicWord(w) && !COMMON.has(w)).map(stripAccents))].sort().join(" ");
  const asked = topics(question);
  return HELP_PAGES.find((p) => namesOf(p, language).some((name) => topics(name) === asked)) ?? null;
}

const EVERYONE: Asker = { can: () => true, provider: true };

/** The parts that answer `question`, best first, with the lines of each that fit. */
export function findParts(guide: Guide, question: string, lang: string | null | undefined, language: GuideLanguage, opts: SearchOptions = {}): Found {
  const index = indexOf(guide, language);
  const who = opts.who ?? EVERYONE;
  const page = helpPage(opts.page);
  const limit = opts.limit ?? 5;
  const terms = termsOf(question, lang ?? language, language, index);
  const before = opts.before && (terms.length <= 1 || GOES_ON.test(question)) ? termsOf(opts.before, lang ?? language, language, index) : [];
  // On «Widget», «widget» says little: what counts is what is asked about it. The same for a page the question names.
  const said = new Set(searchTokens(question.toLowerCase()).map(stripAccents));
  const place = HELP_PAGES.find((p) => p !== page && pageWords(p, language).length > 1 && pageWords(p, language).every((w) => said.has(w)));
  const title = terms.length > 1 ? [page, place].flatMap((p) => (p ? pageWords(p, language) : [])) : [];
  const all = [...terms.map((t) => (title.some((w) => t.forms.some((f) => f.weight === 1 && isForm(f.root, w))) ? { ...t, weight: t.weight * 0.5 } : t)), ...before.map((t) => ({ ...t, weight: t.weight * 0.5 }))];
  const here = POINTS_HERE.test(question);
  // «And then?»: only the question before says what it is about, on whatever page that was.
  const goesOn = !terms.length && before.length > 0;
  const problem = PROBLEM.test(question);
  const aboutPage = (s: GuideSection) => (page ? partOfPage(page, language, s) : 0);
  const readable = (s: GuideSection) => mayRead(language, s, who);
  const hit = (entry: Entry, score: number, fits: number[] | null, rank = 0, headed = 1): GuideHit => ({
    section: entry.section,
    score: Math.round(score * 100) / 100,
    excerpt: excerptOf(entry.section, fits, EXCERPT_CHARS[rank ? 1 : 0]),
    lead: leadOf(entry.section, headed < HEADING_SAYS ? fits : null),
  });

  const task = WHAT_IS.test(question) ? 1 : TASK;

  // The parts of the page open, what it is for first: for a question with no subject of its own, or about «this».
  const ofPage = (count: number): GuideHit[] =>
    index.entries
      .filter((e) => aboutPage(e.section) && readable(e.section))
      .sort((x, y) => aboutPage(y.section) - aboutPage(x.section))
      .slice(0, count)
      .map((e, i) => hit(e, 0, null, i));

  const whoDid = !opts.part && WHO_DID.test(question) ? partOfTask("who", language) : null;
  const asked = task === 1 && !here ? pageAsked(question, language) : null;
  const known = opts.part ?? whoDid ?? (ABOUT_HELP.some((re) => re.test(question)) ? HELP_PART[language] : asked && `${language}/${asked.guide[language][0]!}`);
  const own = known ? index.entries.find((e) => e.section.id === known) : undefined;
  if (own && whoDid && !readable(own.section)) return { hits: [], others: own.section, fit: "clear" };
  if (own && readable(own.section)) {
    const fits = terms.length ? scored(index, terms).find((s) => s.entry === own)!.passages : null;
    return { hits: [hit(own, 1, fits?.some((v) => v > 0) ? fits : null), ...ofPage(2).filter((h) => h.section.id !== known)].slice(0, limit), others: null, fit: "clear" };
  }
  // No subject: «how does it work?». Chinese words the help has not are a subject it does not know.
  if (!all.length) return { hits: ofPage(Math.min(limit, 4)), others: null, fit: page && (here || !HAN.test(question)) ? "clear" : "none" };

  const found = scored(index, all)
    // The provider's own guide is nobody else's matter: who is not of its staff is not sent to anyone for it.
    // The scores a fit is judged by are the shipped guide's: in a smaller one the same words weigh less.
    .map((s) => ({ ...s, score: s.score / Math.min(1, Math.log(1 + index.entries.length) / Math.log(1 + GUIDE_PARTS)) }))
    .filter((s) => s.score > 0 && (who.provider || neededFor(language, s.entry.section) !== "provider"))
    .map((s) => {
      const { section } = s.entry;
      const about = aboutPage(section);
      const file = section.id.split(/[/#]/)[1]!;
      const kind = taskOf(section.id) ? task : APART.has(file) || (FOR_ADMINS.has(file) && !who.can("config:write") && readable(section)) ? 0.7 : problem && PROBLEMS.test(section.id) ? 1.25 : 1;
      return { ...s, score: s.score * kind * (!about || goesOn ? 1 : here ? ON_PAGE_HERE : ON_PAGE), least: about ? LEAST_HELD / 2 : LEAST_HELD };
    })
    .sort((x, y) => y.score - x.score);
  if (task > 1) stepsFirst(found, language);
  // Two parts say it as well: the one about the page open first.
  const tied = found.findIndex((s) => s.score < found[0]!.score * NEARLY || aboutPage(s.entry.section));
  if (tied > 0 && found[tied]!.score >= found[0]!.score * NEARLY) found.unshift(...found.splice(tied, 1));
  const best = found[0];
  const mine = found.filter((s) => readable(s.entry.section));
  const top = mine[0]?.score ?? 0;
  const apart = (s: Scored) => APART.has(s.entry.section.id.split(/[/#]/)[1]!);
  // Clearly for another role: what this person may read says it nearly as well only when it is about the same thing.
  const nextTo = (s: Scored, list: Scored[]): number => {
    const itsChapter = `${language}/${taskOf(s.entry.section.id)?.chapter[language]}`;
    return list.find((x) => x !== s && x.entry.section.id !== itsChapter)?.score ?? 0;
  };
  // What a chapter explains is no rival of the steps of a task.
  const rival = best && (taskOf(best.entry.section.id) ? (mine.find((s) => taskOf(s.entry.section.id))?.score ?? 0) : nextTo(best, mine));
  const forOthers = Boolean(best) && !readable(best!.entry.section) && rival! < best!.score * NEARLY;
  const surely = best && fitOf(best, 0) !== "none" && ((best.held >= 0.6 && best.score >= 7) || (taskOf(best.entry.section.id) && best.headed >= 0.3 && best.score >= 12));
  const others = forOthers && surely && !WHAT_TIME.test(question) ? best!.entry.section : null;
  const fits = WHAT_TIME.test(question) ? "none" : mine[0] ? fitOf(mine[0], nextTo(mine[0], mine)) : "none";
  // «Can I change something here?»: of many things.
  const acts = ACTS[language].map((w) => rootOf(w, language));
  const vague = all.every((t) => t.forms.some((f) => f.weight === 1 && acts.includes(f.root)));
  // A guide for other readers is not surely meant while this person's own say something of it.
  const forThem = mine[0] && apart(mine[0]) && (mine.find((s) => !apart(s))?.score ?? 0) >= top * LEAST_BESIDE;
  const own1 = fits === "clear" && (vague || forThem) ? "near" : fits;
  // Where something for another role fits better, what this person may read is not surely the answer.
  const fit = others ? "clear" : own1 === "clear" && forOthers ? "near" : own1;
  const hits = mine.filter((s) => s.held >= s.least && s.score >= top * LEAST_BESIDE).slice(0, limit).map((s, i) => hit(s.entry, s.score, s.passages, i, s.headed));
  // Where the question points at the page, says little of its own or fits nothing well, what the page is for comes second, its next part last.
  if (page && !goesOn && (here || terms.length <= 1 || (mine[0]?.held ?? 0) < 0.5)) {
    ofPage(2).forEach((h, i) => {
      if (!hits.some((x) => x.section.id === h.section.id)) hits.splice(i ? hits.length : 1, 0, h);
    });
    hits.splice(limit);
  }
  return { hits, others, fit };
}
