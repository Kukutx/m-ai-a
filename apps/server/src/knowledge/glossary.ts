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
import { casedTokens, isSearchWord, stripAccents } from "./tokenize.js";

/** The most alternatives one question searches for, and the most words in them, so the query stays small. */
export const MAX_GLOSSARY_ALTERNATIVES = 32;
export const MAX_GLOSSARY_WORDS = 64;
/** The most words in one term (a longer phrase is refused when saved). */
export const MAX_GLOSSARY_TERM_WORDS = 8;

/** A term as the search reads it: its words (letters and digits only, so safe in a tsquery) and the same without accents. */
interface Term {
  words: string[];
  folded: string[];
  /** The words as written, capitals kept. */
  cased: string[];
  /**
   * Whether pages are searched for it: not only stop words or single letters ("IT", "a"), which would find any page.
   * A term that is not is recognised in a question only as written, capitals included: "IT", not "it" in "is it open".
   */
  searchable: boolean;
}
/** A saved group, read once per revision. */
export interface ReadyGroup {
  language: string | null;
  terms: Term[];
}

const termOf = (text: string): Term => {
  const t = casedTokens(text);
  const keep = t.words.map((w) => /^[\p{L}\p{N}]+$/u.test(w));
  const words = t.words.filter((_, i) => keep[i]);
  return { words, folded: words.map(stripAccents), cased: t.cased.filter((_, i) => keep[i]), searchable: words.some(isSearchWord) };
};

/** The groups made ready for questions (terms without words left out). */
export function readyGlossary(groups: readonly GlossaryGroup[]): ReadyGroup[] {
  return groups.map((g) => ({ language: g.language ?? null, terms: g.terms.map(termOf).filter((t) => t.words.length) }));
}

/** The words of a question the glossary reads, at most: a long message is not scanned to its end. */
const MAX_QUESTION_WORDS = 200;

/**
 * The groups' terms as a tree of their words without accents, made once per glossary read: a question's word leads only
 * to the terms that go on with its next words, however many terms start the same way.
 */
interface Node {
  next: Map<string, Node>;
  /** The terms that end here. */
  ends: { group: number; term: Term }[];
}
const trees = new WeakMap<readonly ReadyGroup[], Node>();
function termTree(groups: readonly ReadyGroup[]): Node {
  let root = trees.get(groups);
  if (!root) {
    root = { next: new Map(), ends: [] };
    for (const [group, g] of groups.entries()) {
      for (const term of g.terms) {
        let node = root;
        for (const w of term.folded) {
          let child = node.next.get(w);
          if (!child) node.next.set(w, (child = { next: new Map(), ends: [] }));
          node = child;
        }
        node.ends.push({ group, term });
      }
    }
    trees.set(groups, root);
  }
  return root;
}

/** Where `phrase` starts in `words`, or -1. */
function indexOf(words: string[], phrase: string[]): number {
  for (let i = 0; i + phrase.length <= words.length; i++) if (phrase.every((w, j) => words[i + j] === w)) return i;
  return -1;
}

/**
 * An alternative to search for, and the question's words (as written) it stands for: the words the search keeps of the
 * terms it matched ("carta d'identità elettronica": carta, identità, elettronica), or all of them for a term made only
 * of common words (IT). `units`: those terms, each as its words: a term counts as one part of the question, however
 * many words it has.
 */
export interface GlossaryAlternative {
  words: string[];
  folded: string[];
  stands: string[];
  units: string[][];
  /**
   * For each word, whether pages are searched for it without its accents too (default yes): not when the question
   * holds that spelling itself (its own search looks for it), nor, for a one-word term, when it is a common word.
   */
  foldedToo?: boolean[];
}
/**
 * What the glossary adds to a question: its alternatives, every word of the question a term matched (as `stands`), and
 * those terms as parts of the question (`units`, see GlossaryAlternative).
 */
export interface GlossaryExpansion {
  alternatives: GlossaryAlternative[];
  matched: string[];
  units: string[][];
}
export const NO_EXPANSION: GlossaryExpansion = { alternatives: [], matched: [], units: [] };

/**
 * The alternatives for a question: the other terms of each group one of whose terms the question holds, as whole words
 * in any case and with or without accents (a phrase: its words in that order). A group with a language applies to
 * questions in it and to those whose language is unclear (`language` null). An alternative found through several groups
 * stands for all their matched words. Within the budget (MAX_GLOSSARY_ALTERNATIVES, MAX_GLOSSARY_WORDS), alternatives of
 * longer matched terms come first, then by the groups' order: the same glossary and question give the same search.
 */
export function glossaryExpansion(question: string, groups: readonly ReadyGroup[], language: string | null): GlossaryExpansion {
  if (!groups.length) return NO_EXPANSION;
  const { found, matched, asked, units } = candidates(question, groups, language);
  const kept: Found[] = [];
  let words = 0;
  for (const f of found) {
    if (kept.length >= MAX_GLOSSARY_ALTERNATIVES) break;
    if (words + f.term.words.length > MAX_GLOSSARY_WORDS) continue;
    words += f.term.words.length;
    kept.push(f);
  }
  // Each spelling once: a word's spelling without accents is not searched again when the question holds it (its own
  // search looks for it) or another alternative is that spelling, nor for a one-word term when it is a common word.
  const own = new Set(asked);
  const spelled = new Set(kept.map((f) => f.term.words.join(" ")));
  const alternatives = kept.map((f): GlossaryAlternative => {
    const again = spelled.has(f.term.folded.join(" "));
    const one = f.term.words.length === 1;
    const foldedToo = f.term.words.map((w, i) => {
      const folded = f.term.folded[i]!;
      return folded !== w && !again && !own.has(folded) && (!one || isSearchWord(folded));
    });
    return { words: f.term.words, folded: f.term.folded, stands: [...f.stands], units: [...f.units].map((u) => units[u]!), foldedToo };
  });
  return { alternatives, matched: [...matched], units };
}

type Found = { term: Term; stands: Set<string>; units: Set<number>; weight: number; rank: number; order: number };

/**
 * Every alternative a question gets before the budget, in the order the budget takes them: those of longer matched
 * terms first; of equal ones, each group's first, then each group's second and so on, so that groups sharing a term
 * share the budget; then by the groups' order.
 */
function candidates(
  question: string,
  groups: readonly ReadyGroup[],
  language: string | null,
): { found: Found[]; matched: Set<string>; asked: string[]; units: string[][] } {
  const { words: asked, cased } = casedTokens(question, MAX_QUESTION_WORDS);
  const askedFolded = asked.map(stripAccents);
  // The terms the question holds, by group (where in the question, from its word `at` to before `end`): from each of
  // its words, the terms that go on with its next words.
  const held = new Map<number, { spans: { at: number; end: number; searchable: boolean }[]; weight: number }>();
  const root = termTree(groups);
  for (let at = 0; at < askedFolded.length; at++) {
    let node = root.next.get(askedFolded[at]!);
    for (let j = 1; node; j++) {
      for (const { group, term } of node.ends) {
        if (!term.searchable && !term.cased.every((w, k) => cased[at + k] === w)) continue;
        const h = held.get(group) ?? { spans: [], weight: 0 };
        h.spans.push({ at, end: at + j, searchable: term.searchable });
        h.weight = Math.max(h.weight, j);
        held.set(group, h);
      }
      node = at + j < askedFolded.length ? node.next.get(askedFolded[at + j]!) : undefined;
    }
  }
  const applies = (i: number) => {
    const g = groups[i]!;
    return held.has(i) && !(g.language && language && g.language !== language);
  };
  // The terms matched, as parts of the question: overlapping ones are one part ("ufficio anagrafe" and "anagrafe").
  // A part is the words the search keeps, so a single letter or a common word ("d'", "di") never counts as one of the
  // question's words; a term made only of them (IT) keeps its words.
  const spans = [...held.entries()].filter(([i]) => applies(i)).flatMap(([, h]) => h.spans).sort((a, b) => a.at - b.at || b.end - a.end);
  const parts: { at: number; end: number; searchable: boolean }[] = [];
  for (const s of spans) {
    const last = parts[parts.length - 1];
    if (last && s.at < last.end) {
      last.end = Math.max(last.end, s.end);
      last.searchable ||= s.searchable;
    } else parts.push({ ...s });
  }
  const units = parts.map((u) => {
    const words = asked.slice(u.at, u.end);
    const kept = u.searchable ? words.filter(isSearchWord) : words;
    return kept.length ? kept : words;
  });
  const partOf = (at: number) => parts.findIndex((u) => u.at <= at && at < u.end);
  const found = new Map<string, Found>();
  const matched = new Set<string>();
  let order = 0;
  for (const [i, g] of groups.entries()) {
    const h = held.get(i);
    if (!h || !applies(i)) continue;
    const { weight } = h;
    const mine = new Set(h.spans.map((s) => partOf(s.at)));
    const stands = new Set([...mine].flatMap((u) => units[u]!));
    for (const w of stands) matched.add(w);
    // Every spelling saved is searched (citta and città are two), but the one the question itself holds as written,
    // which its own search already looks for.
    let rank = 0;
    for (const t of g.terms) {
      if (!t.searchable || indexOf(asked, t.words) >= 0) continue;
      const key = t.words.join(" ");
      const had = found.get(key);
      if (had) {
        for (const w of stands) had.stands.add(w);
        for (const u of mine) had.units.add(u);
        had.weight = Math.max(had.weight, weight);
        had.rank = Math.min(had.rank, rank);
      } else found.set(key, { term: t, stands: new Set(stands), units: new Set(mine), weight, rank, order: order++ });
      rank++;
    }
  }
  return { found: [...found.values()].sort((a, b) => b.weight - a.weight || a.rank - b.rank || a.order - b.order), matched, asked, units };
}

/**
 * The terms a question holding them would get more alternatives for than one search looks for (every group that has
 * them counts), with how many: some are then left out, the same ones each time. For the editor, when a glossary is saved.
 */
export function crowdedTerms(groups: readonly GlossaryGroup[]): { term: string; alternatives: number }[] {
  const ready = readyGlossary(groups);
  const out: { term: string; alternatives: number }[] = [];
  const seen = new Set<string>();
  for (const g of groups) {
    for (const term of g.terms) {
      const key = termOf(term).folded.join(" ");
      if (seen.has(key)) continue;
      seen.add(key);
      const { found } = candidates(term, ready, null);
      const words = found.reduce((n, f) => n + f.term.words.length, 0);
      if (found.length > MAX_GLOSSARY_ALTERNATIVES || words > MAX_GLOSSARY_WORDS) out.push({ term, alternatives: found.length });
    }
  }
  return out;
}

/** One word of an alternative in a tsquery: the whole word as written, or as written or without its accents. */
const tsWord = (word: string, folded: string, foldedToo = true) => (word === folded || !foldedToo ? word : `(${word} | ${folded})`);

/** The alternatives as a tsquery (a phrase as its words in order), or null without any. */
export function alternativesQuery(alternatives: readonly GlossaryAlternative[]): string | null {
  if (!alternatives.length) return null;
  return alternatives
    .map((a) => {
      const words = a.words.map((w, i) => tsWord(w, a.folded[i]!, a.foldedToo?.[i]));
      return words.length === 1 ? words[0]! : `(${words.join(" <-> ")})`;
    })
    .join(" | ");
}

/** The alternatives a passage holds (its words), as whole words, compared without accents on both sides. */
export function heldAlternatives(alternatives: readonly GlossaryAlternative[], passageWords: string[]): GlossaryAlternative[] {
  if (!alternatives.length) return [];
  const words = passageWords.map(stripAccents);
  return alternatives.filter((a) => indexOf(words, a.folded) >= 0);
}

/** A matched term as one part of the question, its words folded with `fold` as the search's terms are (glossaryCredit). */
export const unitKey = (unit: readonly string[], fold: (w: string) => string): string => unit.map(fold).join(" ");

/**
 * The parts of the question (unitKey: a matched term counts as one, whatever its words) a passage covers through the
 * glossary: those an alternative it holds stands for.
 */
export function glossaryCredit(alternatives: readonly GlossaryAlternative[], fold: (w: string) => string): (passageWords: string[]) => Set<string> {
  return (passageWords) => new Set(heldAlternatives(alternatives, passageWords).flatMap((a) => a.units.map((u) => unitKey(u, fold))));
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
