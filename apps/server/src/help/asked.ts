/**
 * What a question asks for, by how people ask: its words beside those of data/help/<language>.txt, some dozens of ways of
 * asking for each thing the help explains, and questions that are not about the console. No model: which words each thing
 * is asked with and which of the phrases are nearest, weighed together into how likely each is.
 */
import { readFileSync } from "node:fs";
import { dirname, join } from "node:path";
import { fileURLToPath } from "node:url";
import { stripAccents } from "../knowledge/tokenize.js";
import type { GuideLanguage } from "./guide.js";
import { PARTS } from "./parts.js";
import { rootOf } from "./roots.js";

/** The languages people's ways of asking are written in. */
export type AskedLanguage = "it" | "en" | "zh";
/** The questions that are not about the console. */
export const NOT_ABOUT = "none";

export interface Likely {
  /** A task (tasks.ts), a part (parts.ts) or NOT_ABOUT. */
  key: string;
  /** Its part of the guide; null for NOT_ABOUT. */
  part: string | null;
  /** How likely it is what the question asks for: all of them make 1. */
  p: number;
  /** The same when what the guide's own words say of it counts too: which ones to offer when it is not sure. */
  read: number;
  /** How many of the two measures put it first (0 to 2): one alone is no sure sign. */
  firstBy: number;
  /** The question is one of the ways of asking, word for word. */
  whole?: boolean;
}

const here = dirname(fileURLToPath(import.meta.url));
/** src/help or dist/help -> apps/server/data/help */
const FOLDER = join(here, "..", "..", "data", "help");

/** The phrases of a language by what they ask for, as its file gives them. */
export function phrasesOf(language: AskedLanguage): Map<string, string[]> {
  const out = new Map<string, string[]>();
  let list: string[] = [];
  for (const line of readFileSync(join(FOLDER, `${language}.txt`), "utf8").split("\n")) {
    const text = line.trim();
    const key = /^\[([\w-]+)\]$/.exec(text)?.[1];
    if (key) out.set(key, (list = []));
    else if (text && !text.startsWith("#")) list.push(text);
  }
  return out;
}

const HAN = /\p{Script=Han}/u;
/** How much a sign of a question counts: a word, two in a row, four letters of one (another form of it). */
const PAIR = 0.5;
const PIECE = 0.3;

/** A question's words, without accents: letters and numbers in a row, Chinese ones apart. */
const wordsOf = (question: string): string[] => (question.normalize("NFKC").toLowerCase().match(/\p{Script=Han}+|(?:(?!\p{Script=Han})[\p{L}\p{N}])+/gu) ?? []).map((w) => (HAN.test(w) ? w : stripAccents(w)));

/** Four letters in a row of a word, its ends included. */
const piecesOf = (word: string): string[] => {
  const edges = ` ${word} `;
  return word.length < 4 ? [] : Array.from({ length: edges.length - 3 }, (_, i) => `#${edges.slice(i, i + 4)}`);
};

/** What a question is compared by, each with its weight. Every word counts, «come» and «non» too: they say how it is asked. */
export function signsOf(question: string, language: AskedLanguage, words = wordsOf(question)): Map<string, number> {
  const signs = new Map<string, number>();
  let before = "";
  for (const word of words) {
    if (HAN.test(word)) {
      const chars = [...word];
      chars.forEach((c, i) => {
        signs.set(c, 1);
        if (i) signs.set(chars[i - 1]! + c, 1);
      });
      continue;
    }
    const root = language === "zh" ? word : rootOf(word, language);
    signs.set(root, 1);
    if (language === "zh") continue;
    if (before) signs.set(`${before} ${root}`, PAIR);
    before = root;
    for (const piece of piecesOf(word)) signs.set(piece, PIECE);
  }
  return signs;
}

/** The phrases of a language by their signs: flat lists, as there are some hundred thousand of them. */
interface Ways {
  keys: string[];
  /** The key of each phrase, and how many signs all phrases of a key have. */
  of: number[];
  sizes: number[];
  total: number;
  /** Each sign's place in `at`; the phrases that have it, with what it counts there, are those from at[n] to at[n + 1]. */
  signs: Map<string, number>;
  at: Uint32Array;
  phrase: Uint16Array;
  weight: Float32Array;
  /** The words of the phrases, the most used first: what a mistyped one may be. */
  words: string[];
  /** The keys of each phrase, by its words: more than one when it is asked for either. */
  whole: Map<string, number[]>;
}

const ways = new Map<AskedLanguage, Ways>();

/** A question's or a phrase's signs weighed by how rare they are, as a direction (length 1); `holding`: how many phrases have one. */
function direction(signs: Map<string, number>, phrases: number, holding: (sign: string) => number): [string, number][] {
  const list = [...signs].map(([sign, w]): [string, number] => [sign, w * Math.log(1 + phrases / (holding(sign) + 0.5))]);
  const length = Math.hypot(...list.map(([, w]) => w)) || 1;
  return list.map(([sign, w]) => [sign, w / length]);
}

/** A phrase as it is compared whole: «how», «where» or neither before the thing to do is the same question. */
const said = (phrase: string): string => wordsOf(phrase).join(" ").replace(/^(?:come|dove|(?:how|where) (?:do|can) (?:i|we)) (?=\S+ \S)/u, "");

function waysOf(language: AskedLanguage): Ways {
  const ready = ways.get(language);
  if (ready) return ready;
  const lists = [...phrasesOf(language)];
  const whole = new Map<string, number[]>();
  lists.forEach(([, phrases], key) => {
    for (const x of new Set(phrases.map(said))) whole.set(x, [...(whole.get(x) ?? []), key]);
  });
  // One that asks for either of two things says of no other question which of them it asks for.
  const own = lists.map(([, phrases]) => phrases.filter((x) => whole.get(said(x))!.length === 1));
  const of = own.flatMap((phrases, key) => phrases.map(() => key));
  const found = own.flatMap((phrases) => phrases.map((x) => signsOf(x, language)));
  const holding = new Map<string, number>();
  const sizes = lists.map(() => 0);
  found.forEach((signs, phrase) => {
    sizes[of[phrase]!]! += signs.size;
    for (const sign of signs.keys()) holding.set(sign, (holding.get(sign) ?? 0) + 1);
  });
  const total = sizes.reduce((x, y) => x + y, 0);
  const signs = new Map([...holding.keys()].map((sign, n) => [sign, n]));
  const at = new Uint32Array(signs.size + 1);
  [...holding.values()].forEach((n, i) => (at[i + 1] = at[i]! + n));
  const next = at.slice();
  const phrase = new Uint16Array(total);
  const weight = new Float32Array(total);
  found.forEach((own, i) => {
    for (const [sign, w] of direction(own, of.length, (x) => holding.get(x)!)) {
      const place = next[signs.get(sign)!]!++;
      phrase[place] = i;
      weight[place] = w;
    }
  });
  const used = new Map<string, number>();
  for (const word of lists.flatMap(([, phrases]) => phrases.flatMap(wordsOf))) if (word.length >= MISTYPED_FROM) used.set(word, (used.get(word) ?? 0) + 1);
  const words = [...used].sort(([, x], [, y]) => y - x).map(([word]) => word);
  const all = { keys: lists.map(([key]) => key), of, sizes, total, signs, at, phrase, weight, words, whole };
  ways.set(language, all);
  return all;
}

/** The words of a key's phrases are filled up with everybody's, as much as this many. */
const FILL = 100;
/** The nearest phrases of a key that count, each less than the one before it. */
const NEAREST = 10;
const LESS = 0.85;

/** A word no phrase has is read as the known one of at least this many letters it is a slip away from («colega», «carciare»); shorter ones are too like each other («lago», «logo»). */
const MISTYPED_FROM = 5;
/** The most unknown words of a question looked up so: each is held against all the known ones. */
const MOST_MISTYPED = 20;

/** Whether two words are one slip apart: a letter too many, too few, another one, or two swapped. */
function slipApart(a: string, b: string): boolean {
  if (Math.abs(a.length - b.length) > 1) return false;
  let start = 0;
  while (start < a.length && a[start] === b[start]) start++;
  let end = 0;
  while (end < Math.min(a.length, b.length) - start && a.at(-1 - end) === b.at(-1 - end)) end++;
  const [x, y] = [a.slice(start, a.length - end), b.slice(start, b.length - end)];
  return (x.length <= 1 && y.length <= 1) || (x.length === 2 && y.length === 2 && x[0] === y[1] && x[1] === y[0]);
}

/** A question's words as meant: each itself when the phrases have it in any form, else the most used one a slip away. */
function meant(words: string[], language: AskedLanguage, w: Ways): string[] {
  let left = MOST_MISTYPED;
  return words.map((word) => {
    if (language === "zh" || word.length < MISTYPED_FROM - 1 || !/^\p{L}+$/u.test(word) || w.signs.has(rootOf(word, language)) || left-- <= 0) return word;
    return w.words.find((other) => slipApart(word, other)) ?? word;
  });
}

/**
 * The two measures of each key: how much more its words are the question's than anyone's, and how near its phrases are.
 * None for a question half of whose words are in no phrase: of another language, or of something else.
 */
export function measuresOf(question: string, language: AskedLanguage): { key: string; words: number; near: number }[] {
  const w = waysOf(language);
  const words = meant(wordsOf(question), language, w);
  const each = words.flatMap((word) => (HAN.test(word) ? [...word] : [word]));
  if (each.filter((word) => w.signs.has(language === "zh" ? word : rootOf(word, language))).length <= each.length / 2) return [];
  const signs = new Map([...signsOf(question, language, words)].filter(([sign]) => w.signs.has(sign)));
  const from = (sign: string) => w.at[w.signs.get(sign)!]!;
  const to = (sign: string) => w.at[w.signs.get(sign)! + 1]!;
  const near = new Float64Array(w.of.length);
  const said = w.keys.map(() => 0);
  for (const [sign, value] of direction(signs, w.of.length, (x) => to(x) - from(x))) {
    const having = new Uint16Array(w.keys.length);
    for (let i = from(sign); i < to(sign); i++) {
      near[w.phrase[i]!]! += value * w.weight[i]!;
      having[w.of[w.phrase[i]!]!]!++;
    }
    const usual = (to(sign) - from(sign)) / w.total;
    w.keys.forEach((_, k) => (said[k]! += signs.get(sign)! * Math.log((having[k]! + FILL * usual) / (w.sizes[k]! + FILL) / usual)));
  }
  const nearest = w.keys.map((): number[] => []);
  near.forEach((v, phrase) => v && nearest[w.of[phrase]!]!.push(v));
  return w.keys.map((key, k) => {
    const best = nearest[k]!.sort((x, y) => y - x).slice(0, NEAREST);
    return { key, words: said[k]!, near: best.reduce((x, v, i) => x + v * LESS ** i, 0) };
  });
}

/** A question of this many words (Chinese: characters) that is one of the phrases word for word asks for what that one does; a shorter one may mean more than its list says. */
const WHOLE_FROM = 4;
/** Of a phrase that asks for either of two things, what else speaks for one of them (the page open) says which. */
const TELLS = 4;

/** How the two measures are weighed together, and what a question not about the console starts from (fitted on questions kept apart from the phrases). */
export const WEIGHTS = { words: 0.13, near: 4.2, notAbout: 2 };
/** The same beside what the guide's words say (fitted on the phrases, every fifth kept out in turn). */
export const READ_WEIGHTS = { words: 0.105, near: 2.8, notAbout: 3.1 };

/** From what speaks for each, how likely each is, the likeliest first. */
function likeliest(list: Likely[]): Likely[] {
  const shares = (of: number[]) => {
    const top = Math.max(...of);
    const each = of.map((x) => Math.exp(x - top));
    const all = each.reduce((x, y) => x + y, 0);
    return each.map((x) => x / all);
  };
  const [p, read] = [shares(list.map((x) => x.p)), shares(list.map((x) => x.read))];
  return list.map((x, i) => ({ ...x, p: p[i]!, read: read[i]! })).sort((x, y) => y.p - x.p);
}

/**
 * What a question asks for, the likeliest first; empty when its words do not say (measuresOf). `more`: what else speaks for a part of the guide or against it, on the
 * same scale (the page open). `says`: what the guide's own words say of a key's part, on the scale of READ_WEIGHTS.
 */
export function askedFor(question: string, language: AskedLanguage, guide: GuideLanguage, more: (part: string) => number = () => 0, says?: (key: string) => number): Likely[] {
  const words = wordsOf(question);
  const same = waysOf(language).whole.get(said(question)) ?? [];
  if (same.length > 1 || (same.length && words.reduce((n, word) => n + (HAN.test(word) ? word.length : 1), 0) >= WHOLE_FROM))
    return likeliest(same.map((at) => {
      const key = waysOf(language).keys[at]!;
      const part = PARTS[guide].get(key) ?? null;
      const p = part ? more(part) * TELLS : 0;
      return { key, part, p, read: p, firstBy: same.length > 1 ? 1 : 2, whole: true };
    }));
  const measures = measuresOf(question, language);
  const first = (by: "words" | "near") => measures.reduce<(typeof measures)[number] | undefined>((x, y) => (x && x[by] >= y[by] ? x : y), undefined)?.key;
  const firsts = [first("words"), first("near")];
  const list = measures.map(({ key, words, near }) => {
    const part = PARTS[guide].get(key) ?? null;
    const weighed = (w: typeof WEIGHTS) => w.words * words + w.near * near + (key === NOT_ABOUT ? w.notAbout : part ? more(part) : 0);
    const p = weighed(WEIGHTS);
    return { key, part, p, read: says ? weighed(READ_WEIGHTS) + says(key) : p, firstBy: firsts.filter((x) => x === key).length };
  });
  return likeliest(list);
}
