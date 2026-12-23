/**
 * The search behind the console's help: which parts of the guide answer a question, and which lines of them. No model, no
 * database. A part is found by its passages (a paragraph, a point of a list, a row of a table), so a long part is as easy
 * to find as a short one and is given by the lines that fit. The page open counts, the words people use stand for the
 * guide's (words.ts), and a part that hardly fits is not given.
 */
import { foldLanguage, isTopicWord, searchTokens, stem, stripAccents } from "../knowledge/tokenize.js";
import { catalog, labelsIn } from "./dictionary.js";
import type { Guide, GuideLanguage, GuideSection } from "./guide.js";
import { HELP_PAGES, helpPage, mayRead, pageOfPart, partOfPage, type Asker, type HelpPage } from "./pages.js";
import { ABOUT_HELP, COMMON, GOES_ON, HELP_PART, POINTS_HERE, PROBLEM, SYNONYMS } from "./words.js";

/** A found part: how well it fits (higher is better), and its text by the lines that fit (all of it when short). */
export interface GuideHit {
  section: GuideSection;
  score: number;
  excerpt: string;
}

export interface Found {
  hits: GuideHit[];
  /** What fits best is about a page this person cannot open: the page. Then `hits` holds what else they may read. */
  others: HelpPage | null;
  /** Nothing fits what is asked: `hits` holds only what the page open is for. */
  aside?: boolean;
}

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
function pieces(text: string): string[] {
  if (text.length <= LONG_CHARS || /\n\s*(?:[-*|]|\d+\.)|```/.test(text)) return [text];
  const out: string[] = [];
  let piece = "";
  for (const sentence of text.split(/(?<=[.!?:»)]\s?)(?<=[.!?][»)*]{0,3})\s+(?=[\p{Lu}*«"(])/u)) {
    piece += (piece ? " " : "") + sentence;
    if (piece.length >= LONG_CHARS / 2 && (piece.match(/\*\*/g)?.length ?? 0) % 2 === 0) {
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
  /** Every word of the part. */
  words: Set<string>;
}

interface Index {
  entries: Entry[];
  average: number;
}

const indexes = new WeakMap<object, Index>();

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
      return { section, passages, counts, sizes: tokens.map((x) => x.length), head, about: [...head].filter((w) => !/^\d+$/.test(w) && isTopicWord(w)), words: new Set([...head, ...tokens.flat()]) };
    });
    const sizes = entries.flatMap((e) => e.sizes);
    index = { entries, average: sizes.reduce((x, y) => x + y, 0) / (sizes.length || 1) || 1 };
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
  if (language === "it") return w.length >= 5 ? w.replace(/(?:[ae]re|ire|[aeiou]+)$/, (end) => (w.length - end.length >= 4 ? "" : end.slice(1))) : w.length === 4 ? w.replace(/[aeio]$/, "") : w;
  const s = stem(w);
  return s.length >= 5 ? s.replace(/e$/, "") : s;
}

/** Whether a word of the guide is a form of `root`: it starts with it, and a short root takes only a short ending. */
const isForm = (root: string, word: string): boolean => word.startsWith(root) && (root.length >= 5 || word.length <= root.length + (root.length >= 4 ? 3 : 1));

const HAN = /\p{Script=Han}/u;

/** What a question is about, in the guide's words: its own words without the common ones, and what they stand for. */
export function termsOf(question: string, lang: string, guideLang: GuideLanguage): Term[] {
  const text = question.normalize("NFKC").toLowerCase();
  const words = searchTokens(text);
  const language = guideLang === "it" ? "it" : foldLanguage(text);
  const plain = words.map(stripAccents);
  const terms = new Map<string, Term>();
  for (const w of words) {
    if (HAN.test(w) || w.length < 2 || !isTopicWord(w) || COMMON.has(w)) continue;
    const root = rootOf(w, language);
    if (!terms.has(root)) terms.set(root, { forms: [{ root, weight: 1 }], weight: 1 });
  }
  const said = (list: string, weight: number): Term["forms"] => list.split(" ").map((w) => ({ root: rootOf(w.toLowerCase(), guideLang), weight }));
  const own = String(lang).toLowerCase().split(/[-_]/)[0]!;
  for (const [asked, stands] of SYNONYMS[HAN.test(text) ? "zh" : guideLang] ?? []) {
    const pieces = asked.split(" ");
    if (HAN.test(asked)) {
      if (pieces.every((p) => text.includes(p))) terms.set(asked, { forms: said(stands, 1), weight: 1 });
      continue;
    }
    const at = pieces.map((p) => plain.findIndex((w) => w.startsWith(p)));
    if (at.some((i) => i < 0)) continue;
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

const K1 = 1.2;
const B = 0.4;
/** A part must hold at least this much of what is asked, by weight, or it is not given. */
const LEAST_HELD = 0.3;
/** And fit at least this well beside the best one. */
const LEAST_BESIDE = 0.45;

interface Scored {
  entry: Entry;
  score: number;
  held: number;
  /** Each passage's own score. */
  passages: number[];
  /** What the heading holds of the question, by weight, and which of its words. */
  head: number;
  named: Set<string>;
}

function scored(index: Index, terms: Term[]): Scored[] {
  const n = index.entries.length;
  const out = index.entries.map((entry): Scored => ({ entry, score: 0, held: 0, passages: entry.passages.map(() => 0), head: 0, named: new Set() }));
  let total = 0;
  for (const term of terms) {
    // Forms are weighed by how many parts hold them; the term by its best form there.
    const forms = term.forms.map((f) => {
      const inPart = index.entries.map((e) => [...e.words].filter((w) => isForm(f.root, w)));
      const parts = inPart.filter((x) => x.length).length;
      return { ...f, inPart, idf: parts ? Math.log(1 + (n - parts + 0.5) / (parts + 0.5)) : 0 };
    });
    const most = Math.max(...forms.map((f) => f.idf * f.weight));
    total += term.weight * (most || Math.log(1 + n));
    if (!most) continue;
    out.forEach((s, i) => {
      let held = 0;
      let head = 0;
      const best = s.passages.map(() => 0);
      for (const f of forms) {
        const words = f.inPart[i]!;
        if (!words.length) continue;
        const value = f.idf * f.weight;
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
      s.head += term.weight * head;
      best.forEach((v, p) => (s.passages[p]! += term.weight * v));
    });
  }
  for (const s of out) {
    s.held = total ? s.held / total : 0;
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

const EVERYONE: Asker = { can: () => true, provider: true };

/** The parts that answer `question`, best first, with the lines of each that fit. */
export function findParts(guide: Guide, question: string, lang: string | null | undefined, language: GuideLanguage, opts: SearchOptions = {}): Found {
  const index = indexOf(guide, language);
  const who = opts.who ?? EVERYONE;
  const page = helpPage(opts.page);
  const limit = opts.limit ?? 5;
  const terms = termsOf(question, lang ?? language, language);
  const before = opts.before && (terms.length <= 1 || GOES_ON.test(question)) ? termsOf(opts.before, lang ?? language, language) : [];
  // On «Widget», «widget» says little: what counts is what is asked about it. The same for a page the question names.
  const said = new Set(searchTokens(question.toLowerCase()).map(stripAccents));
  const place = HELP_PAGES.find((p) => p !== page && pageWords(p, language).length > 1 && pageWords(p, language).every((w) => said.has(w)));
  const title = terms.length > 1 ? [page, place].flatMap((p) => (p ? pageWords(p, language) : [])) : [];
  const all = [...terms.map((t) => (title.some((w) => t.forms.some((f) => f.weight === 1 && isForm(f.root, w))) ? { ...t, weight: t.weight * 0.5 } : t)), ...before.map((t) => ({ ...t, weight: t.weight * 0.5 }))];
  const here = POINTS_HERE.test(question);
  // «And then?»: only the question before says what it is about, on whatever page that was.
  const goesOn = !terms.length && before.length > 0;
  // The first page is where one arrives: being there says less of what is asked.
  const arrived = page?.id === "overview";
  const problem = PROBLEM.test(question);
  const aboutPage = (s: GuideSection) => (page ? partOfPage(page, language, s) : 0);
  const readable = (s: GuideSection) => mayRead(language, s, who);
  const hit = (entry: Entry, score: number, fits: number[] | null, rank = 0): GuideHit => ({
    section: entry.section,
    score: Math.round(score * 100) / 100,
    excerpt: excerptOf(entry.section, fits, EXCERPT_CHARS[rank ? 1 : 0]),
  });

  // The parts of the page open, what it is for first: for a question with no subject of its own, or about «this».
  const ofPage = (count: number): GuideHit[] =>
    index.entries
      .filter((e) => aboutPage(e.section) && readable(e.section))
      .sort((x, y) => aboutPage(y.section) - aboutPage(x.section))
      .slice(0, count)
      .map((e, i) => hit(e, 0, null, i));

  const known = opts.part ?? (ABOUT_HELP.some((re) => re.test(question)) ? HELP_PART[language] : null);
  const own = known ? index.entries.find((e) => e.section.id === known && readable(e.section)) : undefined;
  if (own) {
    const fits = terms.length ? scored(index, terms).find((s) => s.entry === own)!.passages : null;
    return { hits: [hit(own, 1, fits?.some((v) => v > 0) ? fits : null), ...ofPage(2).filter((h) => h.section.id !== known)].slice(0, limit), others: null };
  }
  if (!all.length) return { hits: ofPage(Math.min(limit, 4)), others: null };

  const found = scored(index, all)
    .filter((s) => s.score > 0)
    .map((s) => {
      const about = aboutPage(s.entry.section);
      const file = s.entry.section.id.split(/[/#]/)[1]!;
      const own = APART.has(file) || (FOR_ADMINS.has(file) && !who.can("config:write")) ? 0.7 : problem && PROBLEMS.test(s.entry.section.id) ? 1.25 : 1;
      return { ...s, score: s.score * own * (!about || goesOn ? 1 : here ? 2.1 : arrived && about === 1 ? 1.6 : 1.8), least: about ? LEAST_HELD / 2 : LEAST_HELD };
    })
    .sort((x, y) => y.score - x.score);
  const best = found[0];
  const mine = found.filter((s) => readable(s.entry.section));
  const top = mine[0]?.score ?? 0;
  // Clearly about a page kept from this person: a part they may read that fits nearly as well comes first.
  const others = best && best.held >= best.least && top < best.score * 0.8 ? pageOfPart(language, best.entry.section) : null;
  const hits = mine.filter((s) => s.held >= s.least && s.score >= top * LEAST_BESIDE).slice(0, limit).map((s, i) => hit(s.entry, s.score, s.passages, i));
  // Where the question points at the page, says little of its own or fits nothing well, what the page is for comes second, its next part last.
  if (page && !goesOn && (here || terms.length <= 1 || (mine[0]?.held ?? 0) < 0.5)) {
    ofPage(2).forEach((h, i) => {
      if (!hits.some((x) => x.section.id === h.section.id)) hits.splice(i ? hits.length : 1, 0, h);
    });
    hits.splice(limit);
  }
  return { hits, others, aside: hits.every((h) => h.score === 0) };
}
