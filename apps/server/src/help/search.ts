/**
 * The search behind the console's help: which parts of the guide answer a question, and which lines of them. No model, no
 * database. How people ask decides (asked.ts); the guide's own words choose the lines of a part, add what else speaks of
 * it, and are all there is for a question in other words. The page open breaks a tie.
 */
import { foldLanguage, isTopicWord, searchTokens, stripAccents } from "../knowledge/tokenize.js";
import { askedFor, NOT_ABOUT, type Likely } from "./asked.js";
import type { Guide, GuideLanguage, GuideSection } from "./guide.js";
import { hasName, opensWith, thingAsked } from "./labels.js";
import { HELP_PAGES, helpPage, mayRead, neededFor, namesOf, pageTitles, partOfPage, type Asker, type HelpPage } from "./pages.js";
import { PARTS } from "./parts.js";
import { rootOf } from "./roots.js";
import { plain } from "./plain.js";
import { partOfTask, TASKS, taskOf } from "./tasks.js";
import { ABOUT_HELP, ANOTHER_THING, ASKS, BY_WHOM, COMMON, GOES_ON, HELP_PART, HOW_TO, OWN_THINGS, POINTS_HERE, TO_DO, WHAT_IS, WHAT_TIME, WHERE_IS, WHO_DID, WHO_MAY } from "./words.js";

/** A found part: its text by the lines that fit (all of it when short), and the few to show first. */
export interface GuideHit {
  section: GuideSection;
  /** How likely it is what is asked, from 0 to 1; 0: only its words speak of it, or it is about the page open. */
  p: number;
  excerpt: string;
  lead: string;
}

export interface Found {
  /** Parts this person may read, best first. */
  hits: GuideHit[];
  /** What is asked is for another role: the part. Then `hits` holds what else this person may read. */
  others: GuideSection | null;
  /** How well the first one answers what is asked: only a clear one may be shown as the answer. */
  fit: Fit;
  /** How many of `hits` may be offered when it is not sure which one is meant; the rest is only beside it. */
  offered: number;
  /** Nothing found, and it is surely about something else than the console: a tax, a timetable, the weather. */
  elsewhere: boolean;
}
/** «clear»: it is the answer; «near»: it may be; «none»: not found in the guide. */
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
  words: Set<string>;
}

interface Index {
  entries: Entry[];
  byId: Map<string, Entry>;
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
      return { section, passages, counts, sizes: tokens.map((x) => x.length), head, words: new Set([...head, ...tokens.flat()]) };
    });
    const sizes = entries.flatMap((e) => e.sizes);
    index = { entries, byId: new Map(entries.map((e) => [e.section.id, e])), average: sizes.reduce((x, y) => x + y, 0) / (sizes.length || 1) || 1 };
    indexes.set(sections, index);
  }
  return index;
}

/** Whether a word of the guide is a form of `root`: it starts with it, and a short root takes only a short ending. */
const isForm = (root: string, word: string): boolean => word.startsWith(root) && (root.length >= 5 || word.length <= root.length + (root.length >= 4 ? 3 : 1));

const HAN = /\p{Script=Han}/u;

/** What a question is about, by the roots of its words without the common ones; none of a Chinese one, whose words the guide has not. */
export function termsOf(question: string, language: GuideLanguage): string[] {
  const text = question.normalize("NFKC").toLowerCase();
  const own = language === "it" ? "it" : foldLanguage(text);
  return [...new Set(searchTokens(text).filter((w) => !HAN.test(w) && w.length > 1 && isTopicWord(w) && !COMMON.has(stripAccents(w))).map((w) => rootOf(w, own)))];
}

const K1 = 1.2;
const B = 0.4;

interface Scored {
  entry: Entry;
  score: number;
  /** How much of the question its heading holds, by weight, from 0 to 1. */
  headed: number;
  /** Each passage's own score, and how much of the question it holds, as for the heading. */
  passages: number[];
  holds: number[];
  /** What each word of the question counts. */
  worth: ReadonlyMap<string, number>;
}

/** The parts by the question's words in them: those rare in the guide count more, those of the heading twice. */
function scored(index: Index, terms: string[]): Scored[] {
  const n = index.entries.length;
  const worth = new Map<string, number>();
  const out = index.entries.map((entry): Scored => ({ entry, score: 0, headed: 0, passages: entry.passages.map(() => 0), holds: entry.passages.map(() => 0), worth }));
  let total = 0;
  for (const root of terms) {
    const inPart = index.entries.map((e) => [...e.words].filter((w) => isForm(root, w)));
    const parts = inPart.filter((x) => x.length).length;
    const value = Math.log(1 + (n - parts + 0.5) / (parts + 0.5));
    total += value;
    worth.set(root, value);
    if (!parts) continue;
    out.forEach((s, i) => {
      const words = inPart[i]!;
      if (words.some((w) => s.entry.head.has(w))) s.headed += value;
      s.entry.counts.forEach((counts, p) => {
        const tf = words.reduce((x, w) => x + (counts.get(w) ?? 0), 0);
        if (!tf) return;
        s.passages[p]! += (value * tf * (K1 + 1)) / (tf + K1 * (1 - B + (B * s.entry.sizes[p]!) / index.average));
        s.holds[p]! += value;
      });
    });
  }
  for (const s of out) {
    s.score = Math.max(0, ...s.passages) + 2 * s.headed;
    s.headed = total ? s.headed / total : 0;
    s.holds = s.holds.map((x) => (total ? x / total : 0));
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

/** The most characters of a part shown first. */
const LEAD_CHARS = 420;

/** How a page's chapter opens, before the words that answer. */
const LABEL = /^\*\*(?:A che cosa serve|What it is for)\.\*\* /;
/** A passage stands out from this much more than the next, in a part whose heading says less than this of the question. */
const STANDS_OUT = 1.3;
const HEADING_SAYS = 0.5;
/** Where the heading says more, only the shortest of the passages that hold all of it: «how do I delete a channel?» in «Messaging». */
const SAYS_ALL = 0.95;
/** It holds at least this much of the question (one word of several is no sign: «how do I change the font?»), and a row of a table this much: one cause among several. */
const PASSAGE_SAYS = 0.25;
const ROW_SAYS = 0.55;

/** One name in bold holds this much of the question, by weight, and two of its words at least. */
const NAME_SAYS = 0.6;

/** The one passage of a part with a name in bold that says what is asked: «the icon of the button». */
function rowAsked({ entry, worth }: Scored): number | undefined {
  const total = [...worth.values()].reduce((x, y) => x + y, 0);
  const names = entry.passages.map((p) =>
    Math.max(0, ...[...p.text.matchAll(/\*\*([^*\n]+)\*\*/g)].map(([, name]) => {
      const words = searchTokens(name!).map(stripAccents);
      const said = [...worth].filter(([root]) => words.some((w) => isForm(root, w)));
      return said.length > 1 ? said.reduce((x, [, value]) => x + value, 0) / total : 0;
    })),
  );
  const most = Math.max(...names);
  return most >= NAME_SAYS && names.filter((x) => x === most).length === 1 ? names.indexOf(most) : undefined;
}

/**
 * What to show of a part before the rest: all of a «How to»; of another, the passage about the thing on the screen
 * called `name`, or about the question when `fits` says so (its heading does not), or with `mentions` the first that
 * names the thing; otherwise how it opens. Nothing of one that opens with a table: it is one click away.
 */
export function leadOf(section: GuideSection, fits: { score: number; holds: number }[] | null, name: string | null = null, mentions = true): string {
  if (taskOf(section.id) || section.content.length <= LEAD_CHARS) return section.content.replace(LABEL, "");
  const passages = passagesOf(section.content);
  const says = (sentence: string) => name !== null && hasName(sentence, name);
  const named = name === null ? undefined : passages.find((x) => opensWith(x.text, name));
  if (named) return named.lead ? rowOf(named) : opening(named.text, says);
  // Of a name, what has it as the screen writes it: «Note» is not every note.
  const its = mentions && passages.some((x) => says(x.text));
  const [first, second] = (fits ?? []).map(({ score, holds }, at) => ({ passage: passages[at]!, score, holds })).filter((x) => !its || says(x.passage.text)).sort((x, y) => y.score - x.score);
  if (first && first.score > (second?.score ?? 0) * STANDS_OUT && first.holds >= (first.passage.lead ? ROW_SAYS : PASSAGE_SAYS)) {
    return first.passage.lead ? rowOf(first.passage) : opening(first.passage.text, says);
  }
  const naming = mentions ? passages.find((x) => !x.lead && says(x.text)) : undefined;
  if (naming) return opening(naming.text, says);
  const { text, lead } = passages[0]!;
  // A list is not begun by its first point alone.
  let points = ITEM.test(text) ? 1 : 0;
  while (points && passages[points]?.join === "\n" && passages.slice(0, points + 1).reduce((x, y) => x + y.text.length, 0) <= LEAD_CHARS) points++;
  return lead ? "" : points > 1 ? passages.slice(0, points).map((x) => x.text).join("\n") : opening(text);
}

/** A row of a table by itself: its name, what it is, and what else the row says under its column's name. */
function rowOf({ text, lead }: Passage): string {
  const cells = (row: string) => row.split(/(?<!\\)\|/).slice(1, -1).map((x) => x.trim());
  const [name, what, ...rest] = cells(text);
  const heads = cells(lead.split("\n")[0]!).slice(2);
  return [`${name}. ${what}`, ...rest.map((x, i) => (x ? `${heads[i]}: ${x}` : ""))].filter(Boolean).join("\n\n");
}

/** How a passage begins, by whole sentences; from the first one that `says` it, when that comes later than what is shown. */
function opening(text: string, says?: (sentence: string) => boolean): string {
  // A point or a step alone, without its mark.
  const own = (ITEM.test(text) ? text.replace(ITEM, "").replace(/^\[[ x]\] /, "").replace(/\s+/g, " ") : text).replace(LABEL, "");
  if (own.includes("```")) return "";
  let out = "";
  const sentences = own.split(SENTENCE);
  if (sentences.at(-1)!.endsWith(":")) sentences.pop();
  const at = says ? sentences.findIndex(says) : 0;
  if (at > 0 && sentences.slice(0, at + 1).join(" ").length > LEAD_CHARS) sentences.splice(0, at);
  for (const sentence of sentences) {
    if (out && out.length + sentence.length > LEAD_CHARS && !openBold(out)) break;
    out += (out ? " " : "") + sentence;
  }
  return out;
}

/** Up to this long, a part with a list, given for itself, is shown whole: the list is the answer, not what comes before it. */
const WITH_LIST_CHARS = 900;

/** A part given for itself, not for the words of a question. */
export function wholePart(section: GuideSection): GuideHit {
  const { content } = section;
  const whole = content.length <= WITH_LIST_CHARS && /\n\n(?:- |1\. )/.test(content);
  return { section, p: 1, excerpt: excerptOf(section, null, EXCERPT_CHARS[0]), lead: whole ? content : leadOf(section, null) };
}

export interface SearchOptions {
  /** The console page open, by its id. */
  page?: string | null;
  limit?: number;
  /** The question before this one, for one that goes on from it. */
  before?: string | null;
  /** Who is asking; absent: someone who may read everything. */
  who?: Asker;
  /** A part known to answer the question (a question offered by the help, a topic of its list): given first. */
  part?: string | null;
}

/** «What is the page … for?»: the page a question names and asks nothing else about. */
function pageAsked(question: string, language: GuideLanguage): HelpPage | null {
  const topics = (text: string) => [...new Set(searchTokens(text.toLowerCase()).filter((w) => isTopicWord(w) && !COMMON.has(w)).map(stripAccents))].sort().join(" ");
  const asked = topics(question);
  return HELP_PAGES.find((p) => namesOf(p, language).some((name) => topics(name) === asked)) ?? null;
}

const ARTICLE = /^(?:il|lo|la|i|gli|le|l|al|allo|alla|ai|agli|alle|all|the) /;
const THE_PAGE = /^\s*(?:(?:al)?la\s+|the\s+)?(?:pagina|page)\s+/i;
/** The part a question is only the name of, or where it is («dove sono i canali?»): a page as the menu calls it, or a heading that one part has, or one of those this person reads. */
function named(index: Index, question: string, language: GuideLanguage, readable: (s: GuideSection) => boolean): GuideSection | null {
  const pages = [...pageTitles(HAN.test(question) ? "zh" : language)].map(([title, page]) => ({ title: plain(title), page }));
  const bare = question.replace(WHERE_IS, "");
  for (const text of [question, bare, bare.replace(THE_PAGE, ""), question.replace(HOW_TO, "")]) {
    const name = plain(text).replace(ARTICLE, "");
    const page = pages.find((x) => x.title === name)?.page;
    if (page) return index.byId.get(`${language}/${page.guide[language][0]!}`)?.section ?? null;
    const same = index.entries.filter((e) => plain(e.section.path.at(-1) ?? "").replace(ARTICLE, "") === name);
    const titled = same.length > 1 ? same.filter((e) => readable(e.section)) : same;
    if (titled.length !== 1) continue;
    // Of a chapter, the one entry of «How to» it says more of: the steps come first.
    const { section } = titled[0]!;
    const steps = TASKS.filter((t) => `${language}/${t.chapter[language]}` === section.id);
    return (steps.length === 1 && index.byId.get(partOfTask(steps[0]!.key, language))?.section) || section;
  }
  return null;
}

/** What the guide's own words say of what is asked, on the scale of READ_WEIGHTS: how much of the question a passage of the part holds, and how well. */
const SAID = { holds: 3.5, score: 0.23 };
function saidIn(guide: Guide, language: GuideLanguage, question: string): (key: string) => number {
  const said = new Map(scored(indexOf(guide, language), termsOf(question, language)).map((s) => [s.entry.section.id, { score: s.score, holds: Math.max(0, ...s.holds) }]));
  return (key) => {
    const own = said.get(PARTS[language].get(key) ?? "");
    return own ? SAID.holds * own.holds + SAID.score * own.score : 0;
  };
}

const EVERYONE: Asker = { can: () => true, provider: true };

/** How much the page open says of what is asked, beside the words (asked.ts): as much as breaks a tie. */
const OPEN_PAGE = 1.2;
/** From this likely, a part is given as the answer. */
const SURE = 0.8;
/** The same when only one of the two measures puts it first, the words or the nearest phrases: it may follow a word several parts share. */
const SURE_ALONE = 0.97;
/** With what the guide's own words say, another part is at least this likely: the first one is not sure. */
const OTHERWISE = 0.5;
/** From this likely, it is known what is asked: that it is for another role, not of the page open. */
const KNOWN = 0.6;
/** From this likely when it is the likeliest, the question is not about the console. */
const SURE_NOT = 0.4;
/** From this likely, and with none of the console's own things in it, that is said of it too. */
const SURE_ELSEWHERE = 0.88;
/** Not surely one: those at least this likely may be meant, when the first is at least LEAST likely. */
const MAY_BE = 0.08;
/** The same beside what the guide's own words say. */
const OFFERED = 0.04;
const LEAST = 0.15;
/** The most parts offered when it is not sure which one is meant. */
const MAX_OFFERED = 3;
/** By words alone, a part may be about it when its heading says this much of the question. */
const HEADING_NEAR = 0.5;
/** The same for the provider's staff, whose ways of asking no list has: by this score, in their short guide. */
const WORDS_NEAR = 3;
/** The parts some way of asking is written for, a chapter by the tasks it explains: the guide's words add nothing about them. */
const COVERED: ReadonlySet<string> = new Set((["it", "en"] as const).flatMap((l) => [...PARTS[l].values(), ...TASKS.map((t) => `${l}/${t.chapter[l]}`)]));

/** The parts that answer `question`, best first, with the lines of each that fit. */
export function findParts(guide: Guide, question: string, language: GuideLanguage, opts: SearchOptions = {}): Found {
  const index = indexOf(guide, language);
  const who = opts.who ?? EVERYONE;
  const page = helpPage(opts.page);
  const limit = opts.limit ?? 5;
  const here = POINTS_HERE.test(question);
  const readable = (s: GuideSection) => !opts.who || mayRead(language, s, who);
  /** Of a customer's console the provider's staff are told nothing here, not even who does it: their guide's own words answer them. */
  const staff = Boolean(opts.who?.provider);
  const aboutPage = (s: GuideSection) => (page ? partOfPage(page, language, s) : 0);

  const terms = termsOf(question, language);
  const goesOn = Boolean(opts.before) && (terms.length <= 1 || GOES_ON.test(question));
  const byWords = scored(index, goesOn ? [...new Set([...terms, ...termsOf(opts.before!, language)])] : terms);
  const wordsOf = new Map(byWords.map((s) => [s.entry, s]));

  const list: GuideHit[] = [];
  const add = (section: GuideSection | null | undefined, p = 0) => {
    if (!section || list.length >= limit || !readable(section) || list.some((h) => h.section === section)) return;
    const s = wordsOf.get(index.byId.get(section.id)!)!;
    const fits = s.score ? s.passages : null;
    const headed = s.headed >= HEADING_SAYS;
    const { sizes } = s.entry;
    const all = headed && s.headed < SAYS_ALL && name === null ? sizes.map((_, i) => i).filter((i) => s.holds[i]! >= SAYS_ALL).sort((x, y) => sizes[x]! - sizes[y]!)[0] : undefined;
    const row = rowAsked(s) ?? all;
    const said = s.score && (!headed || row !== undefined) ? s.passages.map((score, i) => ({ score: row === undefined || i === row ? score : 0, holds: s.holds[i]! })) : null;
    list.push({ section, p, excerpt: excerptOf(section, fits, EXCERPT_CHARS[list.length ? 1 : 0]), lead: leadOf(section, said, name, !whatIs) });
  };
  /** The thing on the screen the question names, once known. */
  let name: string | null = null;
  /** What it is is asked in people's own words for it: what the part is about says it, not where the name comes up. */
  let whatIs = false;
  /** The list, filled with the chapter that says more of the first one, what else the words say and what the page open is for. */
  const found = (fit: Fit, others: GuideSection | null = null): Found => {
    const offered = Math.min(list.length, MAX_OFFERED);
    if (list[0]) add(index.byId.get(chapterOf(list[0].section.id))?.section);
    for (const s of [...byWords].filter((x) => x.score && readable(x.entry.section)).sort((x, y) => y.score - x.score).slice(0, 2)) add(s.entry.section);
    for (const e of ofPage.slice(0, 1)) add(e.section);
    return { hits: list, others, fit, offered, elsewhere: fit === "none" && !staff && !goesOn && isElsewhere() };
  };
  /** Whatever page is open: it says nothing of a question that is not about the console. */
  const isElsewhere = () => {
    const [first] = OWN_THINGS.test(question) ? [] : ways(question, () => 0);
    return first?.key === NOT_ABOUT && first.p >= SURE_ELSEWHERE;
  };
  /** The parts of the page open, what it is for first. */
  const ofPage = index.entries.filter((e) => aboutPage(e.section) && readable(e.section)).sort((x, y) => aboutPage(y.section) - aboutPage(x.section));

  // What needs no guessing: a question offered by the help, a name and nothing else, who did it, the help itself, what a page is for.
  const at = (id: string | null | undefined): GuideSection | null => (id && index.byId.get(id)?.section) || null;
  const asked = WHAT_IS.test(question) && !here ? pageAsked(question, language) : null;
  const known =
    at(opts.part) ??
    named(index, question, language, readable) ??
    at(WHO_DID.test(question) || BY_WHOM.test(question) ? partOfTask("who", language) : ABOUT_HELP.some((re) => re.test(question)) ? HELP_PART[language] : asked?.guide[language].map((id) => `${language}/${id}`)[0]);
  if (known && (readable(known) || (!asked && !staff))) {
    if (!readable(known)) return found("clear", known);
    add(known, 1);
    return found("clear");
  }
  const more = (part: string) => {
    const s = index.byId.get(part)?.section;
    return s && aboutPage(s) ? OPEN_PAGE * (here ? 2 : 1) : 0;
  };
  /** In the console's language, or in the other one of the guide when its words are none of it. */
  const ways = (text: string, beside = more): LikelyPart[] => {
    const other = language === "it" ? "en" : "it";
    const own = HAN.test(text) ? askedFor(text, "zh", language, beside) : askedFor(text, language, language, beside, saidIn(guide, language, text));
    const likely = own.length ? own : askedFor(text, other, language, beside, saidIn(guide, other, text));
    const less = (x: Likely) => (x.whole ? 1 : ANOTHER_THING.reduce((left, [keys, words, share]) => (keys.split(" ").includes(x.key) && words.test(text) ? Math.min(left, share) : left), 1));
    return likely.map((x) => ({ ...x, p: x.p * less(x), read: x.read * less(x), section: (x.part && index.byId.get(x.part)?.section) || null })).sort((x, y) => y.p - x.p);
  };
  // «What time does it open?» is asked of the offices, except on the page of the hours.
  const clock = WHAT_TIME.test(question) && page?.id !== "hours";
  const alone = clock ? [] : ways(question);
  // One that goes on from the question before is read with it, its own words twice («e per un file?»), unless it says enough by itself.
  const likely = goesOn && !(alone[0] && alone[0].p >= SURE) ? both(ways(`${opts.before} ${question}`), terms.length ? alone : []) : alone;
  const top = likely[0];
  // Who may do it is not how to do it; a chapter, unlike an entry of «How to», says who by itself, as does one for an Owner alone.
  const task = top && !top.whole && top.p >= LEAST && WHO_MAY.test(question) ? taskOf(top.part ?? "") : undefined;
  const roles = task && !task.owner ? at(partOfTask("roles", language)) : null;
  if (roles && !staff) {
    add(roles, 1);
    add(top!.section, top!.p);
    return found("clear");
  }
  // A thing on the screen, by the name it has there («what is History for?»): the parts that speak of it, those that explain it first.
  const thing = goesOn || clock ? null : thingAsked(guide.sections[language], question, !top?.section || top.p < SURE, [PARTS[language].get("together"), PARTS[language].get("words")]);
  name = thing?.name ?? null;
  whatIs = Boolean(top?.whole) && WHAT_IS.test(question);
  // What people surely mean is one of those parts; of what a thing is, only when that part explains it.
  const says = top?.section && top.p >= KNOWN ? thing?.parts.get(top.section.id) : undefined;
  if (thing && !top?.whole && !(says || (says === false && !WHAT_IS.test(question)))) {
    const spoken = [...thing.parts].map(([id, explains]) => ({ entry: index.byId.get(id)!, explains })).filter((x) => readable(x.entry.section));
    // What goes wrong with a thing does not say what to do with it, unless nothing else speaks of it.
    const told = TO_DO.test(question.trim()) ? spoken.filter((x) => !TROUBLE.test(x.entry.section.id)) : spoken;
    const all = told.length ? told : spoken;
    // Of a name many parts have, those that explain it and those of the page open; never what goes wrong with something else.
    const many = all.length > MAX_SPEAK;
    const close = many ? all.filter((x) => aboutPage(x.entry.section) || (x.explains && !TROUBLE.test(x.entry.section.id))) : all;
    if (close.length) {
      const weight = (x: (typeof close)[number]) => wordsOf.get(x.entry)!.score + (x.explains ? EXPLAINS : 0) + aboutPage(x.entry.section);
      close.sort((x, y) => weight(y) - weight(x));
      const one = !many && (close.length === 1 || close.filter((x) => x.explains).length === 1);
      const meant = likely.find((x) => x.section && readable(x.section) && x.p >= (many ? LEAST : KNOWN));
      if (many && meant && meant.p >= KNOWN) add(meant.section, meant.p);
      add(close[0]!.entry.section, one ? 1 : KNOWN);
      // What it is, is asked of the one part that says it, whatever else the words are near to.
      if (one && (!meant || WHAT_IS.test(question))) return found("clear");
      if (!one) add(close[1]?.entry.section, MAY_BE);
      add(meant?.section ?? close[2]?.entry.section, MAY_BE);
      return found("near");
    }
  }
  // No subject of its own («come si fa?»), or about «this»: the page open. Of a Chinese one, whose words are not told apart, only «this».
  const said = top !== undefined && top.section !== null && top.p >= (HAN.test(question) ? KNOWN : SURE_ALONE);
  if (page && !goesOn && !terms.length && !said && (here || (!HAN.test(question) && ASKS.test(question)))) {
    for (const e of ofPage.slice(0, limit)) add(e.section);
    return found(list.length ? "clear" : "none");
  }
  if (!staff && top && top.key === NOT_ABOUT && top.p >= SURE_NOT) return found("none");
  const about = likely.filter((x) => x.section !== null);
  const mine = about.filter((x) => readable(x.section!));
  const other = about.filter((x) => !readable(x.section!));

  if (!staff && other[0] && other[0].p >= (mine[0]?.p ?? 0) && other.reduce((x, y) => x + y.p, 0) >= KNOWN) return found("clear", other[0].section);
  // It points at the screen and says too little of what: what the page is for, before what it may mean.
  if (here && !goesOn && !(mine[0] && (mine[0].whole || mine[0].p >= KNOWN))) add(ofPage[0]?.section);
  // Beside what the guide's own words say: which ones may be meant.
  const byGuide = [...mine].sort((x, y) => y.read - x.read);
  if (mine[0] && mine[0].p >= LEAST) {
    // An entry of «How to» and the chapter that says more of it are one answer; two entries of a chapter are not.
    const first = mine[0].section!.id;
    const same = mine.filter(({ section }) => section!.id === first || section!.id === chapterOf(first) || chapterOf(section!.id) === first);
    const sure = same.reduce((x, y) => x + y.firstBy, 0) === 2 ? SURE : SURE_ALONE;
    if (same.reduce((x, y) => x + y.p, 0) >= sure && (same.includes(byGuide[0]!) || byGuide[0]!.read < OTHERWISE)) {
      for (const x of mine) if (x.p >= MAY_BE) add(x.section, x.p);
      return found("clear");
    }
    add(mine[0].section, mine[0].read);
    for (const x of byGuide) if (list.length < MAX_OFFERED && x.read >= OFFERED) add(x.section, x.read);
    // Not sure: what the page open has with the question's words in its heading may be meant too, unless it is surely one of these.
    if (list.reduce((x, y) => x + y.p, 0) < SURE_ALONE) add(byWords.filter((s) => s.headed && aboutPage(s.entry.section) && readable(s.entry.section)).sort((x, y) => y.score - x.score)[0]?.entry.section);
    return found("near");
  }
  // In other words than people's ways of asking, or of a part none is written for: what the guide's headings say.
  const best = byWords.filter((s) => (staff ? s.score >= WORDS_NEAR : s.headed >= HEADING_NEAR) && readable(s.entry.section) && (staff || !top || !COVERED.has(s.entry.section.id))).sort((x, y) => y.score - x.score);
  if (!clock) for (const s of best.slice(0, MAX_OFFERED)) add(s.entry.section);
  return found(list.length ? "near" : "none");
}

/** The most parts a name on the screen may be in to say what is asked («Edit» is in half of them). */
const MAX_SPEAK = 5;
const TROUBLE = /\/(?:problemi-e-soluzioni|troubleshooting)(?:#|$)/;
/** How much more a part says of a thing it explains than one that only names it. */
const EXPLAINS = 4;

type LikelyPart = Likely & { section: GuideSection | null };

/** The chapter that says more of an entry of «How to»; of any other part, itself. */
function chapterOf(part: string): string {
  const task = taskOf(part);
  const language = part.slice(0, 2) as GuideLanguage;
  return task ? `${language}/${task.chapter[language]}` : part;
}

/** Two readings of the same thing as one. */
function both(one: LikelyPart[], other: LikelyPart[]): LikelyPart[] {
  if (!other.length) return one;
  const second = new Map(other.map((x) => [x.key, x]));
  const each = one.map((x) => ({ ...x, p: x.p * (second.get(x.key)?.p ?? 0), read: x.read * (second.get(x.key)?.read ?? 0) }));
  const [p, read] = [each.reduce((x, y) => x + y.p, 0), each.reduce((x, y) => x + y.read, 0)];
  return p && read ? each.map((x) => ({ ...x, p: x.p / p, read: x.read / read })).sort((x, y) => y.p - x.p) : one;
}
