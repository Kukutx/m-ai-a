/**
 * What the keyword search looks for, and the order of what it finds (retrieve.ts). `ts_rank_cd` over any of a
 * question's words measures how closely they stand together, so a page that repeats one of them ranked above the page
 * that holds them all: "library opening hours" gave a page that says "opening hours" ten times. Passages go first by
 * how much of the question they hold, then by that density.
 *
 * What the question is about counts more than what it asks of it (ATTRIBUTE_WORDS: hours, cost, documents…), a word of
 * the page's title twice as much as one of its text, and a word without a topic (STOP_WORDS: "dell'", "come") nothing.
 * No list of offices or services: the words are the question's, whatever the sector.
 */
import { numberForms } from "./relevance.js";
import { ATTRIBUTE_WORDS } from "./stopwords.js";
import { cjkPairs, isSearchWord, queryParts, searchTokens, stem, stripAccents, termMatches, toTsQuery } from "./tokenize.js";

/** A word of a question, as the keyword search looks for it. */
export interface SearchTerm {
  /** As queryTokens gives it (folded, found by prefix). */
  word: string;
  /** Its other number ("orari", "orario"), found as a whole word. */
  forms: string[];
  /** What a passage that holds it gains; 0 for a word without a topic. */
  weight: number;
}

/** What a question asks of a subject weighs this much of the subject itself: "hours" of "library hours". */
const ATTRIBUTE_WEIGHT = 0.5;
/** A word in the page's title counts this many times one in its text only. */
const TITLE_WEIGHT = 2;
/** The most words of a question that are searched (as queryTokens). */
const MAX_TERMS = 32;

const wordsOf = (kinds: Readonly<Record<string, readonly string[]>>[]) => new Set(kinds.flatMap((byLanguage) => Object.values(byLanguage).flatMap((list) => list.flatMap((w) => [w, stripAccents(w)]))));
const ATTRIBUTES = wordsOf(Object.values(ATTRIBUTE_WORDS));
/** What an office's page says whatever its title: when it is open, where it is, how to reach it. */
const OFFICE_DETAILS = wordsOf([ATTRIBUTE_WORDS.hours!, ATTRIBUTE_WORDS.place!, ATTRIBUTE_WORDS.contact!]);

/** The words of a question the keyword search looks for, each with its weight (`language`: see queryTokens; the same words in the same order). */
export function searchTerms(question: string, language: string | null = null): SearchTerm[] {
  const parts = queryParts(question, language);
  const topic = new Set([...parts.words, ...parts.cjk.flatMap(cjkPairs)]);
  const terms = new Map<string, SearchTerm>();
  for (const token of searchTokens(question)) {
    if (!isSearchWord(token)) continue;
    const word = stem(token, language);
    if (terms.has(word)) continue;
    if (terms.size >= MAX_TERMS) break;
    terms.set(word, { word, forms: numberForms(word), weight: !topic.has(word) ? 0 : ATTRIBUTES.has(token) ? ATTRIBUTE_WEIGHT : 1 });
  }
  const list = [...terms.values()];
  // Only what is asked, no subject ("opening hours?"): those words are what the question is about.
  return list.some((t) => t.weight === 1) ? list : list.map((t) => ({ ...t, weight: t.weight && 1 }));
}

/** The words that count (weight above 0), or all of them when none does: a question of common words still searches. */
export const countingTerms = (terms: SearchTerm[]): SearchTerm[] => {
  const counting = terms.filter((t) => t.weight > 0);
  return counting.length ? counting : terms;
};

/** A to_tsquery for passages that hold any of the terms, in either number; null without a term. */
export const anyTermQuery = (terms: SearchTerm[]): string | null => {
  const each = terms.map(termQuery).filter((q) => q !== null);
  return each.length ? each.join(" | ") : null;
};

/** A to_tsquery for one term, in either number; null for a term the database cannot search. */
export const termQuery = (t: SearchTerm): string | null => {
  const word = toTsQuery([t.word]);
  return word && [word, ...t.forms].join(" | ");
};

/** Whether a text's words hold a term as the search finds it: by prefix, at the end of a compound, or in its other number. */
export const holdsWord = (word: string, words: Set<string>): boolean => termMatches(word, words) || numberForms(word).some((f) => words.has(f));

/**
 * Whether a question asks an office's hours, place or contacts and a text holds all of it: "registry hours" both the
 * registry and the hours, each as the same word or in its other number (never by prefix). False for a question that names
 * no office, or asks anything else of a subject: a home page names every service that can be renewed or applied for.
 */
export function holdsOfficeDetails(question: string, text: string): boolean {
  const terms = searchTerms(question).filter((t) => t.weight > 0);
  // Both weights: a question of such words only ("orari") has no subject, and they all weigh 1.
  if (!terms.some((t) => t.weight === ATTRIBUTE_WEIGHT) || !terms.some((t) => t.weight === 1)) return false;
  if (!searchTokens(question).some((w) => OFFICE_DETAILS.has(w))) return false;
  const words = new Set(searchTokens(text).flatMap((w) => [w, stem(w)]));
  return terms.every((t) => words.has(t.word) || t.forms.some((f) => words.has(f)));
}

/** The passages by what they hold of the question, title included; on a tie as they came. `held`: what the text holds. */
export function byTermsHeld<T extends { title: string; held: number }>(found: T[], terms: SearchTerm[]): T[] {
  const total = (c: T) => {
    const title = new Set(searchTokens(c.title));
    return terms.reduce((n, t) => n + (t.weight && holdsWord(t.word, title) ? t.weight * (TITLE_WEIGHT - 1) : 0), c.held);
  };
  const totals = new Map(found.map((c) => [c, total(c)] as const));
  return [...found].sort((a, b) => totals.get(b)! - totals.get(a)!);
}
