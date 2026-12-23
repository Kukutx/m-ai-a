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
/** How much a sign of a question counts: a word, two in a row, four letters of one (another form of it, a mistyped one). */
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
export function signsOf(question: string, language: AskedLanguage): Map<string, number> {
  const signs = new Map<string, number>();
  let before = "";
  for (const word of wordsOf(question)) {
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

interface Ways {
  keys: string[];
  /** For each key, in how many of its phrases a sign is, and all of them together. */
  counts: Map<string, number>[];
  sizes: number[];
  /** The same over every phrase. */
  usual: Map<string, number>;
  total: number;
  /** The phrases with a sign, with what it counts there; and the key of each phrase. */
  holders: Map<string, [phrase: number, weight: number][]>;
  of: number[];
}

const ways = new Map<AskedLanguage, Ways>();

/** A phrase's signs weighed by how rare they are, as a direction (length 1). */
function direction(signs: Map<string, number>, phrases: number, holding: (sign: string) => number): [string, number][] {
  const list = [...signs].map(([sign, w]): [string, number] => [sign, w * Math.log(1 + phrases / (holding(sign) + 0.5))]);
  const length = Math.hypot(...list.map(([, w]) => w)) || 1;
  return list.map(([sign, w]) => [sign, w / length]);
}

function waysOf(language: AskedLanguage): Ways {
  let known = ways.get(language);
  if (!known) {
    const lists = [...phrasesOf(language)];
    const counts = lists.map(() => new Map<string, number>());
    const usual = new Map<string, number>();
    const of: number[] = [];
    const signs = lists.flatMap(([, phrases], key) =>
      phrases.map((phrase) => {
        const found = signsOf(phrase, language);
        for (const sign of found.keys()) {
          counts[key]!.set(sign, (counts[key]!.get(sign) ?? 0) + 1);
          usual.set(sign, (usual.get(sign) ?? 0) + 1);
        }
        of.push(key);
        return found;
      }),
    );
    const sum = (m: Map<string, number>) => [...m.values()].reduce((x, y) => x + y, 0);
    const holders: Ways["holders"] = new Map([...usual.keys()].map((sign) => [sign, []]));
    signs.forEach((found, phrase) => {
      for (const [sign, w] of direction(found, signs.length, (x) => usual.get(x)!)) holders.get(sign)!.push([phrase, w]);
    });
    known = { keys: lists.map(([key]) => key), counts, sizes: counts.map(sum), usual, total: sum(usual), holders, of };
    ways.set(language, known);
  }
  return known;
}

/** The words of a key's phrases are filled up with everybody's, as much as this many. */
const FILL = 100;
/** The nearest phrases of a key that count, each less than the one before it. */
const NEAREST = 10;
const LESS = 0.85;

/** Whether some phrase has a word, or most of it: a mistyped one («coleague»). */
function known(word: string, language: AskedLanguage, usual: ReadonlyMap<string, number>): boolean {
  if (usual.has(language === "zh" ? word : rootOf(word, language))) return true;
  const pieces = piecesOf(word);
  return pieces.length >= 3 && pieces.filter((x) => usual.has(x)).length > pieces.length * MISTYPED;
}
const MISTYPED = 0.6;

/**
 * The two measures of each key: how much more its words are the question's than anyone's, and how near its phrases are.
 * None for a question half of whose words are in no phrase: of another language, or of something else.
 */
export function measuresOf(question: string, language: AskedLanguage): { key: string; words: number; near: number }[] {
  const w = waysOf(language);
  const words = wordsOf(question).flatMap((word) => (HAN.test(word) ? [...word] : [word]));
  if (words.filter((word) => known(word, language, w.usual)).length <= words.length / 2) return [];
  const signs = new Map([...signsOf(question, language)].filter(([sign]) => w.usual.has(sign)));
  const near = new Float64Array(w.of.length);
  for (const [sign, value] of direction(signs, w.of.length, (x) => w.usual.get(x)!)) for (const [phrase, weight] of w.holders.get(sign)!) near[phrase]! += value * weight;
  const nearest = w.keys.map((): number[] => []);
  near.forEach((v, phrase) => v && nearest[w.of[phrase]!]!.push(v));
  return w.keys.map((key, k) => {
    let words = 0;
    for (const [sign, weight] of signs) {
      const usual = w.usual.get(sign)! / w.total;
      words += weight * Math.log(((w.counts[k]!.get(sign) ?? 0) + FILL * usual) / (w.sizes[k]! + FILL) / usual);
    }
    const best = nearest[k]!.sort((x, y) => y - x).slice(0, NEAREST);
    return { key, words, near: best.reduce((x, v, i) => x + v * LESS ** i, 0) };
  });
}

/** How the two measures are weighed together, and what a question not about the console starts from (fitted on questions kept apart from the phrases). */
export const WEIGHTS = { words: 0.17, near: 3.7, notAbout: 2 };

/**
 * What a question asks for, the likeliest first; empty when its words do not say (measuresOf). `more`: what else speaks for a part of the guide or against it, on the
 * same scale (the page open, the role).
 */
export function askedFor(question: string, language: AskedLanguage, guide: GuideLanguage, more: (part: string) => number = () => 0): Likely[] {
  const list = measuresOf(question, language).map(({ key, words, near }) => {
    const part = PARTS[guide].get(key) ?? null;
    return { key, part, p: WEIGHTS.words * words + WEIGHTS.near * near + (key === NOT_ABOUT ? WEIGHTS.notAbout : part ? more(part) : 0) };
  });
  const top = Math.max(...list.map((x) => x.p));
  const all = list.reduce((x, y) => x + Math.exp(y.p - top), 0);
  return list.map((x) => ({ ...x, p: Math.exp(x.p - top) / all })).sort((x, y) => y.p - x.p);
}
