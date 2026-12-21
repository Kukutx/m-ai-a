/**
 * The organization's search glossary (1.0.55): groups of words and phrases that mean the same for the search, in both
 * directions. A question holding one term of a group also searches for the others ("waste collection" also finds
 * "refuse collection"), and a passage holding another term covers the question's words that term stands for. One
 * function (glossaryMatches) reads a question for every search: the assistant's answers, its search_knowledge tool,
 * the API's search and the console's test search all go through retrieve().
 */
import type { Logger } from "pino";
import type { GlossaryGroup } from "@m-ai-a/protocol";
import type { Sql } from "../db/pool.js";
import { badRequest } from "../lib/errors.js";
import { isPrefixTerm, searchTokens, stem, stripAccents } from "./tokenize.js";

/** The most other terms one question adds to its search, so a question matching many groups stays a short query. */
export const MAX_GLOSSARY_EXPANSIONS = 32;

/** A term of a question found in a group: the question's words it matched, and the group's other terms, each as its words. */
export interface GlossaryMatch {
  words: string[];
  others: string[][];
}

const folded = (words: string[]) => words.map((w) => stripAccents(w));
/** Words of a term as the search reads them: letters and digits only, so they are safe in a tsquery. */
const termWords = (term: string) => searchTokens(term).filter((w) => /^[\p{L}\p{N}]+$/u.test(w));

/** Where `phrase` (folded words) starts in `words` (folded), or -1. */
function indexOf(words: string[], phrase: string[]): number {
  if (!phrase.length) return -1;
  for (let i = 0; i + phrase.length <= words.length; i++) if (phrase.every((w, j) => words[i + j] === w)) return i;
  return -1;
}

/**
 * The groups' terms the question holds, as whole words in any case and with or without accents (a phrase: its words in
 * that order), with the other terms of each group. `language`: the question's, when clear; a group with a language
 * applies to questions in it and to those whose language is unclear.
 */
export function glossaryMatches(question: string, groups: readonly GlossaryGroup[], language: string | null): GlossaryMatch[] {
  if (!groups.length) return [];
  const asked = searchTokens(question);
  const askedFolded = folded(asked);
  const out: GlossaryMatch[] = [];
  let added = 0;
  const seen = new Set<string>();
  for (const g of groups) {
    if (g.language && language && g.language !== language) continue;
    const terms = g.terms.map(termWords).filter((w) => w.length);
    const matched = terms.map((t) => ({ t, at: indexOf(askedFolded, folded(t)) })).filter((x) => x.at >= 0);
    if (!matched.length) continue;
    // The longest term found stands for the question's words ("civil records office" rather than "office").
    const best = matched.reduce((a, b) => (b.t.length > a.t.length ? b : a));
    const others: string[][] = [];
    for (const t of terms) {
      if (matched.some((m) => m.t === t)) continue;
      const key = folded(t).join(" ");
      if (seen.has(key) || added >= MAX_GLOSSARY_EXPANSIONS) continue;
      seen.add(key);
      others.push(t);
      added++;
    }
    if (others.length) out.push({ words: asked.slice(best.at, best.at + best.t.length), others });
  }
  return out;
}

/** One word of a tsquery, by prefix as the keyword search matches (toTsQuery). */
const tsWord = (w: string) => (isPrefixTerm(w) ? `${w}:*` : w);

/** The keyword query with the glossary's other terms added as alternatives (a phrase as its words in order). */
export function withGlossary(tsq: string | null, matches: readonly GlossaryMatch[]): string | null {
  const extra = matches.flatMap((m) => m.others).map((t) => (t.length === 1 ? tsWord(t[0]!) : `(${t.map(tsWord).join(" <-> ")})`));
  const all = [...(tsq ? [tsq] : []), ...extra];
  return all.length ? all.join(" | ") : null;
}

/** Whether `phrase` is in `words` (a passage's, in order), each word matched as the keyword search matches it. */
function holds(words: string[], phrase: string[]): boolean {
  const same = (d: string, w: string) => d === w || (isPrefixTerm(w) && d.startsWith(w));
  for (let i = 0; i + phrase.length <= words.length; i++) if (phrase.every((w, j) => same(words[i + j]!, w))) return true;
  return false;
}

/** The question's terms (folded with `language`, as the search's terms are) a passage covers through the glossary. */
export type GlossaryCredit = (passageWords: string[]) => Set<string>;
export const NO_CREDIT: GlossaryCredit = () => new Set();

/**
 * For each match whose other term the passage holds, the question's words of the match count as found: "refuse
 * collection" in a passage covers both words of "waste collection". Folded as the search terms (stem with `language`).
 */
export function glossaryCredit(matches: readonly GlossaryMatch[], language: string | null): GlossaryCredit {
  if (!matches.length) return NO_CREDIT;
  return (passageWords) => {
    const out = new Set<string>();
    for (const m of matches) if (m.others.some((t) => holds(passageWords, t))) for (const w of m.words) out.add(stem(w, language));
    return out;
  };
}

/** The glossary as saved: groups whose terms are trimmed, with spaces collapsed, each once (any case, any accents). */
export function cleanGlossary(groups: readonly GlossaryGroup[]): GlossaryGroup[] {
  return groups.map((g, i) => {
    const kept: string[] = [];
    const seen = new Set<string>();
    for (const raw of g.terms) {
      const term = raw.replace(/\s+/g, " ").trim();
      const words = termWords(term);
      if (!words.length) throw badRequest(`group ${i + 1}: “${term}” has no letter or digit`, { reason: "glossary_term_empty", group: i });
      const key = folded(words).join(" ");
      if (seen.has(key)) continue;
      seen.add(key);
      kept.push(term);
    }
    if (kept.length < 2) throw badRequest(`group ${i + 1} needs at least two different terms`, { reason: "glossary_group_short", group: i });
    return { terms: kept, language: g.language ?? null };
  });
}

/** Groups as stored (jsonb), read defensively: an entry that is not a group is left out. */
export function storedGlossary(value: unknown): GlossaryGroup[] {
  if (!Array.isArray(value)) return [];
  return value.flatMap((g): GlossaryGroup[] => {
    if (!g || typeof g !== "object" || !Array.isArray((g as { terms?: unknown }).terms)) return [];
    const terms = (g as { terms: unknown[] }).terms.filter((t): t is string => typeof t === "string" && t.trim() !== "");
    const language = (g as { language?: unknown }).language;
    return terms.length >= 2 ? [{ terms, language: typeof language === "string" ? language : null }] : [];
  });
}

/**
 * The organization's glossary, read for every search (one row by its key), so a change applies to the next question
 * on every server process. A failed read searches without it (logged).
 */
export async function readGlossary(sql: Sql, log: Logger, tenantId: string): Promise<GlossaryGroup[]> {
  try {
    const [row] = await sql<{ search_glossary: unknown }[]>`SELECT search_glossary FROM tenants WHERE id = ${tenantId}`;
    return storedGlossary(row?.search_glossary);
  } catch (err) {
    log.warn({ err: (err as Error).message }, "could not read the search glossary; searching without it");
    return [];
  }
}
