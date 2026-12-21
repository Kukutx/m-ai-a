/**
 * The organization's search glossary (1.0.55): groups of words and phrases that mean the same for the search, in both
 * directions. A question holding one term of a group also searches for the group's other terms (alternatives), in a
 * search of its own whose passages come after the question's own at each rank (retrieve.ts), and a passage holding an
 * alternative counts as holding the question's words the alternative stands for. One function (glossaryExpansion) reads
 * a question for every search: answers, the search_knowledge tool, the API's search and the console's test search all
 * go through retrieve().
 */
import type { Logger } from "pino";
import { MAX_GLOSSARY_TERMS, type GlossaryGroup } from "@m-ai-a/protocol";
import type { Sql } from "../db/pool.js";
import { DETECTABLE_LANGUAGES } from "../i18n/messages.js";
import { badRequest } from "../lib/errors.js";
import { isSearchWord, searchTokens, stripAccents } from "./tokenize.js";

/** The most alternatives one question searches for, and the most words in them, so the query stays small. */
export const MAX_GLOSSARY_ALTERNATIVES = 32;
export const MAX_GLOSSARY_WORDS = 64;
/** The most words in one term (a longer phrase is refused when saved). */
export const MAX_GLOSSARY_TERM_WORDS = 8;

/** A term as the search reads it: its words (letters and digits only, so safe in a tsquery) and the same without accents. */
interface Term {
  words: string[];
  folded: string[];
  /** Whether pages are searched for it: not only stop words or single letters ("IT", "a"), which would find any page. */
  searchable: boolean;
}
/** A saved group, read once per revision. */
export interface ReadyGroup {
  language: string | null;
  terms: Term[];
}

const termOf = (text: string): Term => {
  const words = searchTokens(text).filter((w) => /^[\p{L}\p{N}]+$/u.test(w));
  const folded = words.map(stripAccents);
  return { words, folded, searchable: words.some(isSearchWord) };
};

/** The groups made ready for questions (terms without words left out). */
export function readyGlossary(groups: readonly GlossaryGroup[]): ReadyGroup[] {
  return groups.map((g) => ({ language: g.language ?? null, terms: g.terms.map(termOf).filter((t) => t.words.length) }));
}

/** The words of a question the glossary reads, at most: a long message is not scanned to its end. */
const MAX_QUESTION_WORDS = 200;

/** The groups' terms by their first word without accents, made once per glossary read (one entry per term). */
const firstWords = new WeakMap<readonly ReadyGroup[], Map<string, { group: number; term: Term }[]>>();
function byFirstWord(groups: readonly ReadyGroup[]): Map<string, { group: number; term: Term }[]> {
  let index = firstWords.get(groups);
  if (!index) {
    index = new Map();
    for (const [group, g] of groups.entries()) {
      for (const term of g.terms) {
        const list = index.get(term.folded[0]!) ?? [];
        list.push({ group, term });
        index.set(term.folded[0]!, list);
      }
    }
    firstWords.set(groups, index);
  }
  return index;
}

/** Where `phrase` starts in `words`, or -1. */
function indexOf(words: string[], phrase: string[]): number {
  for (let i = 0; i + phrase.length <= words.length; i++) if (phrase.every((w, j) => words[i + j] === w)) return i;
  return -1;
}

/** An alternative to search for, and the question's words (as written) it stands for. */
export interface GlossaryAlternative {
  words: string[];
  folded: string[];
  stands: string[];
}
/** What the glossary adds to a question: its alternatives, and every word of the question a term matched. */
export interface GlossaryExpansion {
  alternatives: GlossaryAlternative[];
  matched: string[];
}
export const NO_EXPANSION: GlossaryExpansion = { alternatives: [], matched: [] };

/**
 * The alternatives for a question: the other terms of each group one of whose terms the question holds, as whole words
 * in any case and with or without accents (a phrase: its words in that order). A group with a language applies to
 * questions in it and to those whose language is unclear (`language` null). An alternative found through several groups
 * stands for all their matched words. Within the budget (MAX_GLOSSARY_ALTERNATIVES, MAX_GLOSSARY_WORDS), alternatives of
 * longer matched terms come first, then by the groups' order: the same glossary and question give the same search.
 */
export function glossaryExpansion(question: string, groups: readonly ReadyGroup[], language: string | null): GlossaryExpansion {
  if (!groups.length) return NO_EXPANSION;
  const asked = searchTokens(question).slice(0, MAX_QUESTION_WORDS);
  const askedFolded = asked.map(stripAccents);
  // The terms the question holds, by group: each of its words looks up the terms that start with it.
  const held = new Map<number, { stands: Set<string>; weight: number }>();
  const index = byFirstWord(groups);
  askedFolded.forEach((word, at) => {
    for (const { group, term } of index.get(word) ?? []) {
      if (!term.folded.every((w, j) => askedFolded[at + j] === w)) continue;
      const h = held.get(group) ?? { stands: new Set<string>(), weight: 0 };
      for (const w of asked.slice(at, at + term.folded.length)) h.stands.add(w);
      h.weight = Math.max(h.weight, term.folded.length);
      held.set(group, h);
    }
  });
  const found = new Map<string, { term: Term; stands: Set<string>; weight: number; order: number }>();
  const matched = new Set<string>();
  let order = 0;
  for (const [i, g] of groups.entries()) {
    const h = held.get(i);
    if (!h || (g.language && language && g.language !== language)) continue;
    const { stands, weight } = h;
    for (const w of stands) matched.add(w);
    // Every spelling saved is searched (citta and città are two), but the one the question itself holds as written,
    // which its own search already looks for.
    for (const t of g.terms) {
      if (!t.searchable || indexOf(asked, t.words) >= 0) continue;
      const key = t.words.join(" ");
      const had = found.get(key);
      if (had) {
        for (const w of stands) had.stands.add(w);
        had.weight = Math.max(had.weight, weight);
      } else found.set(key, { term: t, stands: new Set(stands), weight, order: order++ });
    }
  }
  const alternatives: GlossaryAlternative[] = [];
  let words = 0;
  for (const f of [...found.values()].sort((a, b) => b.weight - a.weight || a.order - b.order)) {
    if (alternatives.length >= MAX_GLOSSARY_ALTERNATIVES) break;
    if (words + f.term.words.length > MAX_GLOSSARY_WORDS) continue;
    words += f.term.words.length;
    alternatives.push({ words: f.term.words, folded: f.term.folded, stands: [...f.stands] });
  }
  return { alternatives, matched: [...matched] };
}

/** One word of an alternative in a tsquery: the whole word as written, or as written or without its accents. */
const tsWord = (word: string, folded: string) => (word === folded ? word : `(${word} | ${folded})`);

/** The alternatives as a tsquery (a phrase as its words in order), or null without any. */
export function alternativesQuery(alternatives: readonly GlossaryAlternative[]): string | null {
  if (!alternatives.length) return null;
  return alternatives
    .map((a) => {
      const words = a.words.map((w, i) => tsWord(w, a.folded[i]!));
      return words.length === 1 ? words[0]! : `(${words.join(" <-> ")})`;
    })
    .join(" | ");
}

/**
 * The question's words (folded with `fold`, as the search's terms are) a passage covers through the glossary: those an
 * alternative it holds stands for. Whole words, compared without accents on both sides.
 */
export function glossaryCredit(alternatives: readonly GlossaryAlternative[], fold: (w: string) => string): (passageWords: string[]) => Set<string> {
  return (passageWords) => {
    const out = new Set<string>();
    if (!alternatives.length) return out;
    const words = passageWords.map(stripAccents);
    for (const a of alternatives) if (indexOf(words, a.folded) >= 0) for (const w of a.stands) out.add(fold(w));
    return out;
  };
}

/** A term as kept: trimmed, spaces collapsed, compared as written in lower case (two spellings with and without accents both stay). */
const sameTerm = (t: string) => t.normalize("NFKC").toLowerCase();

/** The glossary as saved, or a 400 with the reason and the group (from 0) at fault. */
export function cleanGlossary(groups: readonly GlossaryGroup[]): GlossaryGroup[] {
  return groups.map((g, i) => {
    const at = { group: i };
    if (g.language && !DETECTABLE_LANGUAGES.has(g.language))
      throw badRequest(`group ${i + 1}: questions are never recognised as “${g.language}”`, { reason: "glossary_language_unknown", ...at });
    const kept: string[] = [];
    const seen = new Set<string>();
    for (const raw of g.terms) {
      const term = raw.replace(/\s+/g, " ").trim();
      const t = termOf(term);
      if (!t.words.length) throw badRequest(`group ${i + 1}: “${term}” has no letter or digit`, { reason: "glossary_term_empty", ...at });
      if (t.words.length > MAX_GLOSSARY_TERM_WORDS)
        throw badRequest(`group ${i + 1}: “${term}” has more than ${MAX_GLOSSARY_TERM_WORDS} words`, { reason: "glossary_term_words", ...at });
      if (seen.has(sameTerm(term))) continue;
      seen.add(sameTerm(term));
      kept.push(term);
    }
    if (kept.length < 2 || kept.length > MAX_GLOSSARY_TERMS)
      throw badRequest(`group ${i + 1} needs two to ${MAX_GLOSSARY_TERMS} different terms`, { reason: "glossary_group_short", ...at });
    if (!kept.some((term) => termOf(term).searchable))
      throw badRequest(`group ${i + 1}: every term is only common words or single letters, which the search does not look for`, { reason: "glossary_group_unsearchable", ...at });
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

/** The glossary and its revision as saved, for the admin API: a failed read fails the request (never an empty glossary). */
export async function loadGlossary(sql: Sql, tenantId: string): Promise<{ groups: GlossaryGroup[]; revision: number } | null> {
  const [row] = await sql<{ search_glossary: unknown; search_glossary_revision: number }[]>`
    SELECT search_glossary, search_glossary_revision FROM tenants WHERE id = ${tenantId}`;
  return row ? { groups: storedGlossary(row.search_glossary), revision: row.search_glossary_revision } : null;
}

/** Glossaries made ready, by tenant, with their revision: read again only when the revision changed. */
const ready = new Map<string, { revision: number; groups: ReadyGroup[] }>();
const MAX_READY = 1000;

/**
 * The organization's glossary for a search. Its revision is read with every search (one row by its key), so a save
 * applies to the next question on every server process; the groups are read and made ready only when it changed. A
 * failed read searches without the glossary (logged): a visitor still gets the search's other results.
 */
export async function readGlossary(sql: Sql, log: Logger, tenantId: string): Promise<ReadyGroup[]> {
  try {
    const known = ready.get(tenantId);
    const [row] = await sql<{ revision: number; glossary: unknown }[]>`
      SELECT search_glossary_revision AS revision,
        CASE WHEN search_glossary_revision = ${known?.revision ?? -1} THEN NULL ELSE search_glossary END AS glossary
      FROM tenants WHERE id = ${tenantId}`;
    if (!row) return [];
    if (known && known.revision === row.revision) return known.groups;
    const groups = readyGlossary(storedGlossary(row.glossary));
    ready.delete(tenantId);
    ready.set(tenantId, { revision: row.revision, groups });
    if (ready.size > MAX_READY) ready.delete(ready.keys().next().value!);
    return groups;
  } catch (err) {
    log.warn({ err: (err as Error).message }, "could not read the search glossary; searching without it");
    return [];
  }
}
