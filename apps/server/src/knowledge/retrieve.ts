import type { Logger } from "pino";
import type { Sql } from "../db/pool.js";
import type { Reranker } from "../models/rerank.js";
import type { EmbeddingModel, SourcePassage } from "../models/types.js";
import { indexedText, questionLines } from "./answerText.js";
import { PASSAGE_MAX, pdfPageOf } from "./chunk.js";
import { PAGE_TEXT_MAX, pageParts } from "./pages.js";
import { noteKeywordOnlySearch } from "./searchHealth.js";
import { textLanguage } from "../i18n/messages.js";
import { alternativesQuery, glossaryCredit, glossaryExpansion, heldAlternatives, readGlossary, unitKey } from "./glossary.js";
import { anyTermQuery, byTermsHeld, countingTerms, holdsWord, searchTerms, termQuery, type SearchTerm } from "./keywordRank.js";
import { foldLanguage, queryParts, queryTokens, searchTokens, stem, termMatches, toTsQuery } from "./tokenize.js";

export interface RetrieveParams {
  tenantId: string;
  sourceIds: string[];
  /** Access tags of the asking session; chunks must share at least one. */
  access: string[];
  /** For the keyword search here. */
  query: string;
  /** What the search models (embeddings, reranker) get instead of `query`: masked when the assistant masks personal data. */
  modelQuery?: string;
  limit?: number;
  /**
   * Chunks this answer already gave the model: left out before ranking and the per-document limit,
   * so a follow-up search can reach a document's other sections instead of the same two again. A short page it gave
   * whole is named by its document's id (SourcePassage.given): its passages are left out too.
   */
  exclude?: string[];
  /**
   * Where passages only the search glossary finds may go (1.0.55): "added" (default, answers and the console's Test
   * search) in the places the question's own leave free and up to GLOSSARY_EXTRA past `limit`, placed as
   * withGlossaryPassages says; "free" (the API's search) only in free places, after the question's own, never past
   * `limit`.
   */
  glossaryPlaces?: "added" | "free";
}

interface Candidate {
  id: string;
  document_id: string;
  source_id: string;
  title: string;
  url: string | null;
  heading: string | null;
  content: string;
  published_at: string | null;
  modified_at: string | null;
  /** The event's first and last day, when the document is one (eventDates.ts). */
  event_start: string | null;
  event_end: string | null;
  /** From an `answers` source: a verified answer written by the team. */
  verified: boolean;
  /**
   * Of a short page that may be given whole (see WHOLE_PAGE_MAX), shared by its candidates. The candidate keeps its own
   * passage while passages are picked, so copies are judged by the section matched.
   */
  page?: ShortPage;
  /** Cosine distance to the question (vector search only). */
  distance?: number;
}

/** A short page among the candidates. */
interface ShortPage {
  /** Its passages the caller may read and this answer has not given yet, as one text. */
  whole: string;
  /** The passages named, as one text in the page's order, each section's heading written once (as in `whole`). */
  text: (ids: string[]) => string;
  /** Its passages the search found, best first. */
  found: Candidate[];
}

/** What a picked passage of a short page gives instead of its own text: two of its passages, or the page whole. */
interface PageGiven {
  text: string;
  /** What a later search in this answer leaves out for it (SourcePassage.given). */
  given: string[];
  /** The other passage the search matched in the page, when it matched more than one. */
  alsoMatched?: { heading: string | null; content: string };
}

const RRF_K = 60;
const PER_SOURCE_LIMIT = 24;
/**
 * A page whose passages together are at most this long is given whole, in one slot: the room its two passages may
 * take. A service page cut by its headings into a dozen passages of a line or two («A chi è rivolto», «Tempi e
 * scadenze», «Prenota appuntamento», its office) gave the model two of them, rarely its office or its booking link.
 */
export const WHOLE_PAGE_MAX = 2 * PASSAGE_MAX;
/** The chunks to leave out; an empty or missing id would make `<> ALL` leave out every row. */
const excluded = (p: { exclude?: string[] | undefined }) => (p.exclude ?? []).filter((id) => typeof id === "string" && id !== "");
/**
 * Enough of the question's distinct words are found: more than a third, so one word of a
 * three-word question is not enough (counted in whole numbers, without rounding).
 */
export const coversQuestion = (hit: number, words: number) => words > 0 && hit * 3 > words;
/**
 * Whether a passage holds enough of the terms (coversQuestion), matched as the keyword search matches them. `credit`:
 * the terms it holds through the search glossary (glossaryCredit), for the glossary's own search. A word it holds only
 * in its other number counts only when it holds all the others too: "certificates" is one of the two words of
 * "certificate of residence", and a page on university certificates does not answer it. `third`: exactly a third is
 * enough too, when that is two words or more.
 */
const coversTerms = (c: PassageText, terms: Set<string>, credit?: (words: string[]) => Set<string>, third = false) => {
  const held = termsHeld(c, terms, credit, termMatches);
  return coversQuestion(held, terms.size) || (third && held > 1 && held * 3 === terms.size) || holdsAll(c, terms, credit);
};
/** Whether a passage holds every term, in either number; never when there is none. */
const holdsAll = (c: PassageText, terms: Set<string>, credit?: (words: string[]) => Set<string>) => terms.size > 0 && termsHeld(c, terms, credit) === terms.size;
/**
 * How many of the terms a passage holds, as coversTerms counts them. A term of several words (a glossary term the
 * question holds, unitKey) is held when all its words are, or through the glossary (`credit`). `holds`: how one word is
 * held, in either number unless said otherwise.
 */
const termsHeld = (c: PassageText, terms: Set<string>, credit?: (words: string[]) => Set<string>, holds = holdsWord) => {
  if (terms.size === 0) return 0;
  const list = searchTokens(`${c.title} ${c.heading ?? ""} ${c.content}`);
  const words = new Set(list);
  const credited = credit?.(list);
  let hit = 0;
  for (const t of terms) if (credited?.has(t) || holdsItself(t, words, holds)) hit++;
  return hit;
};
/** Whether a passage's words hold a term itself, every word of a term of several. */
const holdsItself = (t: string, words: Set<string>, holds = holdsWord) => t.split(" ").every((w) => holds(w, words));

/**
 * How many of `plain` (the question's words no glossary term matched, folded as the search's terms are) a passage holds
 * as whole words: "perso" is not held by "personale".
 */
const plainHeld = (c: PassageText, plain: readonly string[]): number => {
  if (!plain.length) return 0;
  const stems = new Set(searchTokens(`${c.title} ${c.heading ?? ""} ${c.content}`).map((w) => stem(w)));
  return plain.filter((t) => stems.has(t)).length;
};
/** Whether a passage holds every one of the question's other words (plainHeld); true without any. */
export const holdsEveryPlainWord = (c: PassageText, plain: readonly string[]): boolean => plainHeld(c, plain) === plain.length;
/**
 * Whether the glossary never moves a passage above `c` (withGlossaryPassages): `c` holds one of the question's glossary
 * terms (`units`) itself, not by an alternative. Words cannot tell an office's page named by an alternative ("Ufficio
 * Servizi Demografici" for "anagrafe") from a page named by a broader one ("Carta di identità", the paper card too, for
 * "CIE"): the page holding the term asked stays first, and the other still comes, below it.
 */
const keepsAbove = (c: PassageText, units: readonly string[]): boolean => {
  const words = new Set(searchTokens(`${c.title} ${c.heading ?? ""} ${c.content}`));
  return units.some((t) => holdsItself(t, words));
};

/**
 * Whether a passage's title or heading (a verified answer's: its question) holds an alternative for a term of the
 * question it does not hold itself: it is about that term under another name ("Ufficio Servizi Demografici" for
 * "anagrafe"), which its own words could not say. A heading that names the term too ("Anagrafe e stato civile" for
 * "stato civile") was ranked by it already.
 */
const namesTermOtherwise = (credit: (words: string[]) => Set<string>, c: PassageText): boolean => {
  const head = searchTokens(`${c.title} ${c.heading ?? ""}`);
  const words = new Set(head);
  return [...credit(head)].some((t) => !holdsItself(t, words));
};

/**
 * The hits of a question's glossary search (1.0.55) that cover the question through it (`terms`: the question's other
 * words, and each glossary term it holds as one however many words it has; `credit`), in their order. retrieve() adds
 * them to the question's own passages, which they never replace: an exact match is never pushed out.
 */
export function glossaryHits<T extends PassageText>(found: T[], terms: Set<string>, credit: (words: string[]) => Set<string>): T[] {
  return found.filter((c) => coversTerms(c, terms, credit));
}

/**
 * The question's own passages with those of its glossary (1.0.55). `held`: how many of the question's terms a passage
 * holds, the glossary's credit counted for every passage alike; `moves`: whether a passage is placed by that count (in
 * retrieve(): its title or heading names a term only by an alternative, it holds every other word of the question, and
 * the list was not ranked by meaning). A passage that moves goes before the first of the question's own that does not and holds
 * fewer (an office's page for "anagrafe opening hours" before pages that only have "opening hours"), never before one
 * that keeps it below (`holdsTerm`, keepsAbove: the page about booking a "carta d'identità elettronica" stays above
 * the one that names it "CIE"); one of the question's own only ever moves up, so its place does not depend on
 * whether its own search or the glossary's found it. The others keep their order; a glossary passage that does not move
 * goes after them. On a tie the question's own come first; the glossary's keep their order.
 */
export function withGlossaryPassages<T>(own: T[], extra: T[], held: (x: T) => number, moves: (x: T) => boolean, holdsTerm: (x: T, mover: T) => boolean): T[] {
  const out = [...own];
  const stays = new Set(own.filter((x) => !moves(x)));
  const counts = new Map([...own, ...extra].map((x) => [x, held(x)] as const));
  const target = (x: T, before: number) => {
    let from = 0;
    for (let j = 0; j < before; j++) if (out[j] !== x && holdsTerm(out[j]!, x)) from = j + 1;
    for (let j = from; j < before; j++) if (stays.has(out[j]!) && counts.get(out[j]!)! < counts.get(x)!) return j;
    return -1;
  };
  for (const x of own) {
    if (stays.has(x)) continue;
    const i = out.indexOf(x);
    const j = target(x, i);
    if (j < 0) continue;
    out.splice(i, 1);
    out.splice(j, 0, x);
  }
  const after: T[] = [];
  for (const x of extra) {
    const j = moves(x) ? target(x, out.length) : -1;
    if (j < 0) after.push(x);
    else out.splice(j, 0, x);
  }
  return [...out, ...after];
}
/** Glossary passages a search adds when the question's own filled its places (retrieve), at most as many as its limit. */
export const GLOSSARY_EXTRA = 2;
/**
 * How long the glossary's own search may take (1.0.55): the database ends its statement after `statementMs`, and a
 * search waits for it, the glossary's revision read included, at most `waitMs`; then it goes on without it.
 */
export const GLOSSARY_TIME = { statementMs: 1500, waitMs: 2000 };

/**
 * The result of optional work, or null when it fails or is not done within `ms` (logged, as `what`). A result that
 * comes later is not used, and a later failure is handled.
 */
export async function withinTime<T>(ms: number, log: Pick<Logger, "warn">, what: string, work: Promise<T>): Promise<T | null> {
  let timer: ReturnType<typeof setTimeout> | undefined;
  const late = new Promise<null>((resolve) => {
    timer = setTimeout(() => {
      log.warn({ ms }, `${what} too slow; searching without it`);
      resolve(null);
    }, ms);
  });
  const done = work.catch((err: unknown) => {
    log.warn({ err: err instanceof Error ? err.message : String(err) }, `${what} failed; searching without it`);
    return null;
  });
  try {
    return await Promise.race([done, late]);
  } finally {
    clearTimeout(timer);
  }
}

/**
 * The keyword hits of a search that could not search by meaning: those the question's words find, kept and ordered as
 * before, then those only its word forms find (queryTokens with the question's language: "documenti" as
 * "document…" finds "documentazione"), after them. A form also finds words that only share its start
 * ("pubblico" as "pubblic…" finds "pubblicazione"), so it adds passages and never moves one the words found.
 */
export function withWordForms<T extends PassageText & { id: string }>(found: T[], terms: string[], formsFound: T[], forms: string[]): T[] {
  const [words, wordForms] = [new Set(terms), new Set(forms)];
  const kept = found.filter((c) => coversTerms(c, words));
  const seen = new Set(kept.map((c) => c.id));
  return [...kept, ...formsFound.filter((c) => !seen.has(c.id) && coversTerms(c, wordForms))];
}
/** Fused candidates sent to the reranker, when one is configured. */
const RERANK_CANDIDATES = 20;
const RERANK_TIMEOUT_MS = 3000;

/** HNSW search settings, applied to each vector query (SET LOCAL). */
export interface VectorSearchOptions {
  /** Candidate list size (hnsw.ef_search). */
  efSearch: number;
  /** Keep scanning until enough rows pass the tenant, source and access filters (pgvector 0.8+). */
  iterativeScan: "relaxed_order" | "strict_order" | "off";
}

export const DEFAULT_VECTOR_SEARCH: VectorSearchOptions = { efSearch: 100, iterativeScan: "relaxed_order" };

/** The search models: embeddings for vector search, an optional reranker for the final order. */
export interface SearchModels {
  embeddings: EmbeddingModel | null;
  reranker?: Reranker | null;
  /** Vector hits less similar than this (cosine, 0-1) are dropped; with it, weak keyword hits are dropped too. 0 = off. */
  minSimilarity?: number;
  vectorSearch?: VectorSearchOptions | undefined;
}

/** The pgvector installed in the database, and whether it can scan the HNSW index iteratively. */
export interface VectorSupport {
  version: string | null;
  iterativeScan: boolean;
}

const vectorSupportOf = new WeakMap<Sql, Promise<VectorSupport>>();

/** Whether a pgvector version string is at least major.minor. */
export function versionAtLeast(version: string | null, major: number, minor: number): boolean {
  const m = /^(\d+)\.(\d+)/.exec(version ?? "");
  return !!m && (Number(m[1]) > major || (Number(m[1]) === major && Number(m[2]) >= minor));
}

/**
 * The pgvector version, read once per pool (at startup and before the first vector search).
 * Below 0.8 the HNSW index is filtered after the search, so a tenant with few chunks among many
 * may get fewer vector hits than it has: warn. A missing extension is read again next time (the
 * startup check can run before the migrations create it).
 */
export function vectorSupport(sql: Sql, log?: Logger): Promise<VectorSupport> {
  let p = vectorSupportOf.get(sql);
  if (!p) {
    p = (async () => {
      const [row] = await sql<{ version: string }[]>`SELECT extversion AS version FROM pg_extension WHERE extname = 'vector'`;
      const version = row?.version ?? null;
      const iterativeScan = versionAtLeast(version, 0, 8);
      if (version && !iterativeScan) {
        log?.warn(
          { pgvector: version },
          `pgvector ${version} is older than 0.8: filtered vector search may miss results when the database holds many tenants or sources; update the extension (ALTER EXTENSION vector UPDATE, after installing pgvector 0.8 or later)`,
        );
      }
      if (!version) vectorSupportOf.delete(sql);
      return { version, iterativeScan };
    })();
    // A failed read is tried again next time.
    p.catch(() => vectorSupportOf.delete(sql));
    vectorSupportOf.set(sql, p);
  }
  return p;
}

/** How many of the most recently published documents a question about "the latest" adds. */
const RECENT_DOCUMENTS = 6;

/** Words asking for the newest items, per supported language (matched as whole words, CJK as text). */
const RECENCY_WORDS = [
  // Italian
  "ultime", "ultimi", "recenti", "recente", "recentemente", "novità", "nuove", "nuovi",
  // English
  "latest", "recent", "recently", "newest",
  // German
  "neueste", "neuesten", "neuste", "neusten", "aktuelle", "aktuellen", "neuigkeiten",
  // Spanish
  "últimas", "últimos", "recientes", "reciente", "novedades",
  // French
  "dernières", "derniers", "récentes", "récents", "récent", "nouveautés",
];
const RECENCY_RE = new RegExp(`(?<![\\p{L}\\p{N}])(?:${RECENCY_WORDS.join("|")})(?![\\p{L}\\p{N}])|what['’]?s new|最新|最近`, "u");

/** Dates (ISO text) before the day after tomorrow: items dated in the future (events) are not "latest". */
const recentBefore = (now = Date.now()) => new Date(now + 2 * 86_400_000).toISOString().slice(0, 10);

/** The question asks for the most recent items ("ultime notizie", "latest news", "最新消息"). */
export function recencyIntent(query: string): boolean {
  return RECENCY_RE.test(query.normalize("NFC").toLowerCase());
}

/** How many of the best matches show which sources a question about "the latest" is about. */
const RECENCY_SIGNAL = 8;

/**
 * The sources a question about "the latest" is about, so the newest items of other sources (services,
 * events) do not crowd out the ones asked about. Of the best RECENCY_SIGNAL matched documents with a
 * publication date before `before`, the source with the highest summed score (all of them on a tie).
 * Null without such matches: then every source counts.
 */
export function recencySources(fused: { c: Pick<Candidate, "document_id" | "source_id" | "published_at">; score: number }[], before: string): string[] | null {
  const weight = new Map<string, number>();
  const seen = new Set<string>();
  for (const { c, score } of fused) {
    if (seen.size >= RECENCY_SIGNAL) break;
    if (!c.published_at || c.published_at >= before || seen.has(c.document_id)) continue;
    seen.add(c.document_id);
    weight.set(c.source_id, (weight.get(c.source_id) ?? 0) + score);
  }
  if (!weight.size) return null;
  const top = Math.max(...weight.values());
  return [...weight].filter(([, w]) => w === top).map(([source]) => source);
}

/**
 * The newest documents of these sources dated before `before` that the caller may read, one passage each. Documents of
 * the same date go in the order of their address or key, as passages that rank the same do in the searches.
 */
function newestDocuments(sql: Sql, log: Logger, p: RetrieveParams, sourceIds: string[], before: string): Promise<Candidate[]> {
  return sql<Candidate[]>`
    SELECT c.id, d.id AS document_id, d.source_id, d.title, d.url, c.heading, c.content, d.published_at, d.modified_at, d.event_start, d.event_end, EXISTS (SELECT 1 FROM verified_answers va WHERE va.document_id = d.id) AS verified
    FROM documents d
    CROSS JOIN LATERAL (
      SELECT c.id, c.heading, c.content FROM chunks c
      WHERE c.document_id = d.id AND c.access && ${p.access} AND c.id <> ALL(${excluded(p)}::text[]) ORDER BY c.ord LIMIT 1) c
    WHERE d.tenant_id = ${p.tenantId} AND d.source_id = ANY(${sourceIds})
      AND d.published_at IS NOT NULL AND d.published_at < ${before}
    ORDER BY d.published_at DESC, d.external_id COLLATE "C", d.source_id COLLATE "C", d.id
    LIMIT ${RECENT_DOCUMENTS}`.catch((err: unknown) => {
    log.warn({ err: (err as Error).message }, "recent documents search failed");
    return [] as Candidate[];
  });
}

/** A source searched for the question, with the description its admin wrote. */
export interface DescribedSource {
  id: string;
  description: string;
  /** Cosine similarity of the question to the description; null without a vector from the search's embeddings model. */
  similarity: number | null;
}

/** At most this many passages of the source a question is about move up (fewer when fewer passages are asked for). */
const TOPIC_LIFT = 2;
/** That source counts only when one of its passages is among this many best matches of the search. */
const TOPIC_WINDOW = 10;

/**
 * Described sources with a passage among the first TOPIC_WINDOW matches of a search, ranked there
 * above every passage of the sources without a description: descriptions tell described sources
 * apart, and do not take a question away from a source without one that the search ranks higher.
 */
export function leadingSources(list: Pick<Candidate, "id" | "source_id">[], described: Set<string>, found: (c: Pick<Candidate, "id">) => boolean): Set<string> {
  const out = new Set<string>();
  for (const c of list.filter(found).slice(0, TOPIC_WINDOW)) {
    if (!described.has(c.source_id)) break;
    out.add(c.source_id);
  }
  return out;
}

/** The searched sources that have a description, with their similarity to the question's vector when there is one. */
export async function describedSources(sql: Sql, log: Logger, p: RetrieveParams, queryVector: Promise<number[] | null>, model: string | null): Promise<DescribedSource[]> {
  // Descriptions are compared with each other: one source has nothing to be told apart from.
  if (p.sourceIds.length < 2) return [];
  try {
    const vec = await queryVector.catch(() => null);
    if (!vec || !model) {
      return await sql<DescribedSource[]>`
        SELECT id, description, NULL::float8 AS similarity FROM knowledge_sources
        WHERE tenant_id = ${p.tenantId} AND id = ANY(${p.sourceIds}) AND description IS NOT NULL`;
    }
    // Inlined like the vector search's dimension; compared only with a vector of this model and
    // dimension, embedded from the current text.
    const dim = sql.unsafe(String(vec.length));
    const literal = `[${vec.join(",")}]`;
    return await sql<DescribedSource[]>`
      SELECT s.id, s.description,
        CASE WHEN e.embedding_model = ${model} AND e.embedding_dim = ${vec.length} AND e.description = s.description
          THEN 1 - (e.embedding::vector(${dim}) <=> ${literal}::vector(${dim})) END AS similarity
      FROM knowledge_sources s LEFT JOIN source_description_embeddings e ON e.source_id = s.id
      WHERE s.tenant_id = ${p.tenantId} AND s.id = ANY(${p.sourceIds}) AND s.description IS NOT NULL`;
  } catch (err) {
    log.warn({ err: (err as Error).message }, "source descriptions could not be read; searching without them");
    return [];
  }
}

/**
 * The sources a question is about, by their descriptions: the ones closest to the question (all of
 * them on a tie). Close by the embeddings when every description has a vector from the search's
 * model; otherwise by how many of the question's words the description has, which must be more
 * than a third of them, as for a keyword hit. Descriptions are compared with each other, so none
 * counts until at least two sources have one.
 */
export function topicSources(described: DescribedSource[], tokens: string[]): string[] {
  if (described.length < 2) return [];
  let scored: [string, number][];
  if (described.every((d) => d.similarity !== null)) {
    scored = described.map((d) => [d.id, Number(d.similarity)]);
  } else {
    const question = new Set(tokens);
    if (!question.size) return [];
    scored = described
      .map((d): [string, number] => {
        const words = new Set(searchTokens(d.description));
        let hit = 0;
        for (const t of question) if (termMatches(t, words)) hit++;
        return [d.id, hit];
      })
      .filter(([, hit]) => coversQuestion(hit, question.size));
  }
  if (!scored.length) return [];
  const top = Math.max(...scored.map(([, x]) => x));
  return scored.filter(([, x]) => x === top).map(([id]) => id);
}

/**
 * Moves up the best passages of the sources a question is about, as one more search ranking them
 * first would: the first `max` of them (in fused order) gain 1/(RRF_K + 1), 1/(RRF_K + 2)… It reorders
 * what the searches found and never brings in a passage of its own; any other passage drops at most
 * `max` places, so with `max` below the number of passages returned the best match stays among them.
 */
export function liftTopic<T extends { c: Pick<Candidate, "id" | "source_id">; score: number }>(fused: T[], topic: string[], max: number): T[] {
  if (!topic.length || max < 1) return fused;
  const theirs = fused.filter((x) => topic.includes(x.c.source_id));
  const lift = new Map(theirs.slice(0, max).map((x, i) => [x.c.id, 1 / (RRF_K + i + 1)]));
  // A stable sort: on a tie, the passage ranked first before keeps its place.
  return fused.map((x) => (lift.has(x.c.id) ? { ...x, score: x.score + lift.get(x.c.id)! } : x)).sort((a, b) => b.score - a.score);
}

/**
 * Hybrid retrieval: full-text (always) + vector similarity (when an embedding
 * model is configured), fused with Reciprocal Rank Fusion, then reordered by a
 * reranker when one is configured. Access filtering happens inside the SQL,
 * before ranking, so the model never sees forbidden text.
 */
export async function retrieve(
  sql: Sql,
  models: SearchModels,
  log: Logger,
  p: RetrieveParams,
): Promise<SourcePassage[]> {
  if (p.sourceIds.length === 0 || p.access.length === 0) return [];
  const limit = p.limit ?? 6;
  const { embeddings, reranker } = models;
  const minSimilarity = models.minSimilarity ?? 0;
  const tokens = queryTokens(p.query);
  // Passages that rank the same go in the order of their document (its address or key in its source, the same however
  // often and in whatever order the pages are read; in byte order, whatever the database's collation), then of their
  // place in it, then of their source (copies of one page in two sources: chunk ids change at every sync, source ids
  // do not); by id only as a last resort. Random ids alone made the same pages read twice rank differently, and let
  // another passage in at the cut. The vector search breaks its ties the same way.
  // First by what they hold of the question (keywordRank.ts), then by how closely its words stand, which costs the
  // database most: it is read only for passages that hold as much as the last one kept. The titles count here and not
  // in the database, which gives twice the passages needed (the same order, measured, and no title read there).
  // How closely the words stand is read over all of them, those without a topic too: such a word may be a topic in
  // the page's language ("bin", "fare", "hat"), and tells apart passages that hold as much of the rest.
  const keywordSearch = async (all: SearchTerm[]): Promise<Candidate[]> => {
    const counting = countingTerms(all);
    const [tsq, every] = [anyTermQuery(counting), anyTermQuery(all)];
    if (!tsq) return [];
    const most = 2 * PER_SOURCE_LIMIT;
    const matches = sql`c.tenant_id = ${p.tenantId} AND c.source_id = ANY(${p.sourceIds})
          AND c.access && ${p.access} AND c.tsv @@ q AND c.id <> ALL(${excluded(p)}::text[])`;
    // Every passage found by one word holds as much as the others: nothing to count first.
    const one = counting.length === 1;
    const hits = one
      ? sql``
      : sql`
      WITH term AS MATERIALIZED (
        SELECT to_tsquery('simple', t.q) AS q, t.weight FROM unnest(${counting.map(termQuery)}::text[], ${counting.map((t) => t.weight)}::float8[]) t(q, weight)),
      hit AS MATERIALIZED (
        SELECT c.id, (SELECT coalesce(sum(t.weight), 0) FROM term t WHERE c.tsv @@ t.q) AS held
        FROM chunks c, to_tsquery('simple', ${tsq}) q
        WHERE ${matches})`;
    const found = await sql<(Candidate & { held: number })[]>`${hits}
      SELECT c.id, c.document_id, c.source_id, d.title, d.url, c.heading, c.content, d.published_at, d.modified_at, d.event_start, d.event_end, EXISTS (SELECT 1 FROM verified_answers va WHERE va.document_id = d.id) AS verified,
        ${one ? sql`${counting[0]!.weight}::float8` : sql`h.held`} AS held
      FROM ${one ? sql`chunks c` : sql`hit h JOIN chunks c ON c.id = h.id`} JOIN documents d ON d.id = c.document_id, to_tsquery('simple', ${tsq}) q, to_tsquery('simple', ${every}) r
      WHERE ${one ? matches : sql`h.held >= coalesce((SELECT held FROM hit ORDER BY held DESC OFFSET ${most - 1} LIMIT 1), 0)`}
      ORDER BY held DESC, ts_rank_cd(c.tsv, r, 1) DESC, d.external_id COLLATE "C", c.ord, c.source_id COLLATE "C", c.id
      LIMIT ${most}`;
    return byTermsHeld(found, counting).slice(0, PER_SOURCE_LIMIT);
  };
  const asWritten = searchTerms(p.query);
  const terms = countingTerms(asWritten);
  const keywordP = keywordSearch(asWritten);
  // The organization's search glossary (1.0.55), read beside the question's own search: when the question holds a term of a
  // group, the group's other terms are searched on their own (passages holding one, ranked with the question's other
  // words), so they never take the places of the question's own hits. A failure searches without it (logged).
  const glossaryP = withinTime(GLOSSARY_TIME.waitMs, log, "search glossary", (async () => {
    const expansion = glossaryExpansion(p.query, await readGlossary(sql, log, p.tenantId), textLanguage(p.query));
    const alternatives = alternativesQuery(expansion.alternatives);
    if (!alternatives) return null;
    const standing = new Set(expansion.matched.map((w) => stem(w)));
    const others = toTsQuery(tokens.filter((t) => !standing.has(t)));
    const found = await sql.begin(async (tx) => {
      // The database ends a glossary search that takes too long; the question's own search answers alone.
      await tx`SELECT set_config('statement_timeout', ${String(GLOSSARY_TIME.statementMs)}, true)`;
      return tx<Candidate[]>`
        SELECT c.id, c.document_id, c.source_id, d.title, d.url, c.heading, c.content, d.published_at, d.modified_at, d.event_start, d.event_end, EXISTS (SELECT 1 FROM verified_answers va WHERE va.document_id = d.id) AS verified
        FROM chunks c JOIN documents d ON d.id = c.document_id, to_tsquery('simple', ${alternatives}) q, to_tsquery('simple', ${others ? `${alternatives} | ${others}` : alternatives}) r
        WHERE c.tenant_id = ${p.tenantId} AND c.source_id = ANY(${p.sourceIds})
          AND c.access && ${p.access} AND c.tsv @@ q AND c.id <> ALL(${excluded(p)}::text[])
        ORDER BY ts_rank_cd(c.tsv, r, 1) DESC, d.external_id COLLATE "C", c.ord, c.source_id COLLATE "C", c.id
        LIMIT ${PER_SOURCE_LIMIT}`;
    });
    // The question's terms: its words that say what it is about ("dell'", "come" do not) and no glossary term matched,
    // and each glossary term it holds as one, however many words it has; for every passage alike.
    const fold = (w: string) => stem(w);
    const plain = [...new Set(queryParts(p.query).words.filter((t) => !standing.has(t)))];
    const units = [...new Set(expansion.units.map((u) => unitKey(u, fold)))];
    const terms = new Set([...plain, ...units]);
    return { found, terms, plain, units, credit: glossaryCredit(expansion.alternatives, fold), alternatives: expansion.alternatives };
  })());
  // Word forms, only for a search that could not search by meaning (vectors already find other forms of a word):
  // searched at once without an embeddings model, else once the vector search found nothing and was not off-topic.
  const folded = searchTerms(p.query, foldLanguage(p.query));
  const forms = countingTerms(folded);
  const wordsOnly = (list: SearchTerm[]) => list.map((t) => t.word);
  const folds = wordsOnly(forms).join(" ") !== wordsOnly(terms).join(" ");
  const foldsP = folds && !embeddings ? keywordSearch(folded) : null;
  // Awaited below; when the other searches fail first, its own failure is theirs.
  foldsP?.catch(() => {});

  // The question's vector serves the vector search and the comparison with the sources' descriptions.
  const queryVector: Promise<number[] | null> = embeddings
    ? embeddings.embed([p.modelQuery ?? p.query], AbortSignal.timeout(10_000)).then((v) => (v[0]?.length ? v[0] : null))
    : Promise.resolve(null);
  const describedP = describedSources(sql, log, p, queryVector, embeddings?.model ?? null);
  /**
   * The vector hits, and whether the similarity threshold left out every passage the question was compared
   * with: an off-topic question, which word forms must not give keyword hits again. A search that compared
   * nothing (no model, the model down, no pgvector, no passage searched with a vector of this model) is not.
   */
  const none = { hits: [] as Candidate[], offTopic: false };
  const vectorP: Promise<{ hits: Candidate[]; offTopic: boolean }> = (async () => {
    if (!embeddings) return none;
    try {
      const vec = await queryVector;
      if (!vec?.length) return none;
      const support = await vectorSupport(sql, log);
      if (!support.version) return none;
      const vs = models.vectorSearch ?? DEFAULT_VECTOR_SEARCH;
      const literal = `[${vec.join(",")}]`;
      return await sql.begin(async (tx) => {
        // Inlined so the planner can match the partial index of this dimension.
        const dim = tx.unsafe(String(vec.length));
        // The HNSW index is filtered by tenant, source and access after the search: look further.
        await tx`SELECT set_config('hnsw.ef_search', ${String(vs.efSearch)}, true)`;
        // Set "off" too: pgvector 1.0 scans iteratively by default.
        if (support.iterativeScan) await tx`SELECT set_config('hnsw.iterative_scan', ${vs.iterativeScan}, true)`;
        // relaxed_order may return rows slightly out of order: sort the materialized result again. The index
        // orders by distance alone, and rows at the same distance come in an order that depends on the plan:
        // break ties as the keyword search does, so a question ranks its passages the same way every time.
        const hits = await tx<Candidate[]>`
          WITH nearest AS MATERIALIZED (
            SELECT c.id, c.document_id, c.source_id, d.title, d.url, c.heading, c.content, d.published_at, d.modified_at, d.event_start, d.event_end,
              EXISTS (SELECT 1 FROM verified_answers va WHERE va.document_id = d.id) AS verified, d.external_id, c.ord,
              c.embedding::vector(${dim}) <=> ${literal}::vector(${dim}) AS distance
            FROM chunks c JOIN documents d ON d.id = c.document_id
            WHERE c.tenant_id = ${p.tenantId} AND c.source_id = ANY(${p.sourceIds})
              AND c.access && ${p.access} AND c.id <> ALL(${excluded(p)}::text[])
              AND c.embedding_dim = ${dim} AND c.embedding_model = ${embeddings.model}
              AND (${minSimilarity}::float8 = 0 OR (c.embedding::vector(${dim}) <=> ${literal}::vector(${dim})) <= 1 - ${minSimilarity}::float8)
            ORDER BY c.embedding::vector(${dim}) <=> ${literal}::vector(${dim})
            LIMIT ${PER_SOURCE_LIMIT})
          SELECT id, document_id, source_id, title, url, heading, content, published_at, modified_at, event_start, event_end, verified, distance FROM nearest
          ORDER BY distance, external_id COLLATE "C", ord, source_id COLLATE "C", id`;
        // Asked only when the threshold left nothing and the question has word forms: whether any passage was compared.
        const offTopic =
          !hits.length &&
          minSimilarity > 0 &&
          folds &&
          (
            await tx<{ compared: boolean }[]>`
              SELECT EXISTS (
                SELECT 1 FROM chunks c
                WHERE c.tenant_id = ${p.tenantId} AND c.source_id = ANY(${p.sourceIds})
                  AND c.access && ${p.access} AND c.id <> ALL(${excluded(p)}::text[])
                  AND c.embedding_dim = ${dim} AND c.embedding_model = ${embeddings.model}) AS compared`
          )[0]!.compared;
        return { hits, offTopic };
      });
    } catch (err) {
      log.warn({ err: (err as Error).message }, "vector search failed; using keyword results only");
      // Shown to the admin as a capacity alert.
      noteKeywordOnlySearch(p.tenantId, embeddings.id);
      return none;
    }
  })();

  const [keyword, { hits: vector, offTopic }, described] = await Promise.all([keywordP, vectorP, describedP]);

  const formsFound = vector.length || offTopic || !folds ? null : await (foldsP ?? keywordSearch(folded));
  const scores = new Map<string, { c: Candidate; score: number }>();
  const add = (list: Candidate[], filter: (c: Candidate) => boolean) =>
    list.forEach((c, rank) => {
      if (!filter(c)) return;
      const prev = scores.get(c.id);
      scores.set(c.id, { c, score: (prev?.score ?? 0) + 1 / (RRF_K + rank + 1) });
    });
  add(vector, () => true);
  // With a similarity threshold, keyword hits must cover the question too, so an off-topic question finds nothing; without
  // vectors, weak keyword matches (e.g. a single common word) are dropped. A passage covers what the question is about,
  // here a third too when that is two words or more ("I live alone, can I pay less waste tax?": waste, tax)…
  const about = (list: Candidate[], of: SearchTerm[]) => {
    const words = new Set(wordsOnly(of));
    return list.filter((c) => coversTerms(c, words, undefined, true));
  };
  const [byWords, byForms] = [about(keyword, terms), formsFound && about(formsFound, forms)];
  const covering = (words: string[], formWords: string[]) => withWordForms(byWords, words, byForms ?? [], formWords);
  // …and all its words. A long question in everyday words finds nothing then, though a page may hold the words it is
  // about: those alone do not tell that page from another ("How do I get an identity card for my dog?").
  const own = vector.length && !minSimilarity ? keyword : covering(tokens, queryTokens(p.query, foldLanguage(p.query)));
  add(own, () => true);
  // The glossary's hits that cover the question through it: given after the question's own passages (below).
  const glossary = await glossaryP;
  const extra = glossary ? glossaryHits(glossary.found, glossary.terms, glossary.credit) : [];

  // The source the question is about, by the descriptions admins wrote, gets its best passages moved up (which
  // also weighs in on the source of the newest documents below). Its passages must lead the vector search when
  // there is one: keyword matches on common words favour the largest sources.
  const leading = leadingSources(vector.length ? vector : keyword, new Set(described.map((d) => d.id)), (c) => scores.has(c.id));
  const topic = topicSources(described, tokens).filter((id) => leading.has(id));
  const lift = topic.length ? Math.min(TOPIC_LIFT, limit - 1) : 0;
  // A stable sort: equal scores keep the vector search's order, then the keyword search's (each breaks its own ties by document and place).
  const fused = liftTopic([...scores.values()].sort((a, b) => b.score - a.score), topic, lift);
  let ranked = fused.map((x) => x.c);
  // "The latest news": neither search knows which items are newest, so the newest published ones of
  // the sources the question is about join in (read while the reranker runs).
  const before = recentBefore();
  const recentP = recencyIntent(p.query) ? newestDocuments(sql, log, p, recencySources(fused, before) ?? p.sourceIds, before) : Promise.resolve([]);
  // Ranked by meaning (vectors or a reranker): the glossary's passages then never move by a count of words (below).
  const byMeaning = vector.length > 0 || (!!reranker && ranked.length > 1);
  // Passages moved up take places in the reranker's window: it widens by as many, so the best fused ones still reach it.
  if (reranker && ranked.length > 1) ranked = await rerankCandidates(reranker, log, p.modelQuery ?? p.query, ranked, RERANK_CANDIDATES + lift);
  const recent = await recentP;
  // The newest documents take every other slot: matching the words, older items would crowd them out.
  if (recent.length) ranked = alternate(ranked, recent);
  // A verified answer can be longer than one chunk: its passages carry the whole question and answer,
  // so the model gets it whole and pages copying any part of it are found as copies below.
  const verifiedIds = [...new Set([...ranked, ...extra].filter((c) => c.verified).map((c) => c.document_id))];
  let extras = extra;
  if (verifiedIds.length) {
    // Only while the caller may still read the source: its access can change after the chunks were read.
    const rows = await sql<{ document_id: string; question: string; answer: string }[]>`
      SELECT va.document_id, va.question, va.answer FROM verified_answers va
      JOIN knowledge_sources s ON s.id = va.source_id AND s.tenant_id = va.tenant_id
      WHERE va.tenant_id = ${p.tenantId} AND va.document_id = ANY(${verifiedIds}) AND s.access && ${p.access}`;
    const full = new Map(rows.map((r) => [r.document_id, indexedText(questionLines(r.question), r.answer)]));
    // One without its row here is left out: its source was taken from the caller after its passages were read (the
    // access change updates the chunks in the same transaction, after the first read), or the answer deleted meanwhile.
    // The glossary's passages too.
    const whole = (list: Candidate[]) =>
      list.flatMap((c) => {
        if (!c.verified) return [c];
        const text = full.get(c.document_id);
        return text ? [{ ...c, content: text, heading: c.title }] : [];
      });
    ranked = whole(ranked);
    extras = whole(extras);
  }
  const perDoc = new Map<string, number>();
  const picked: Copy[] = [];
  const named = namedDocuments(ranked);
  ranked = await wholeShortPages(sql, p, ranked);
  // Words of the question one passage has and another lacks, as the keyword search reads them. A
  // passage's words are read once (per document, heading and text: a verified answer's text is its own).
  const words = new Map<string, Set<string>>();
  const wordsFor = (c: Candidate) => {
    const key = `${c.document_id}\n${c.heading ?? ""}\n${c.content}`;
    let w = words.get(key);
    if (!w) words.set(key, (w = wordsOf(c)));
    return w;
  };
  const asked = (x: Candidate, y: Candidate) => tokens.length > 0 && missingFrom(tokens, wordsFor(x), wordsFor(y));
  const count = (doc: string, delta: number) => perDoc.set(doc, (perDoc.get(doc) ?? 0) + delta);
  // A copy left out for a picked passage stays with it (a few, best first): answers that only quote
  // passages may quote it instead, when its page is about the question and the picked one's is not.
  // With one passage only, so it cannot be quoted twice (the round below reads it again).
  const held = new Set<string>();
  const leftOut = (kept: Copy, ...others: Candidate[]) => {
    for (const o of others) {
      if (kept.alike.length >= COPIES_KEPT || o.id === kept.c.id || held.has(o.id)) continue;
      kept.alike.push(o);
      held.add(o.id);
    }
  };
  // Candidates past the limit are still read: a fuller copy of a picked passage can replace it.
  const consider = (c: Candidate) => {
    // Up to two passages of a document; one of a verified answer (it carries the whole answer).
    if ((perDoc.get(c.document_id) ?? 0) >= (c.verified ? 1 : 2)) return;
    const runs = shingles(c.content);
    // The same text often appears on several pages (a listing or home page repeats an article's
    // summary). Keep one copy: the page the copy links to if there is one, else the fuller passage,
    // in the best-ranked slot of the copies. Not a record of the same source that has a word of the
    // question the picked passage lacks (an office's own name or e-mail, on pages from one template),
    // unless it holds all of that passage's text and that one has no such word of its own: then it
    // replaces it below, as a copy.
    const apart = (p: Copy) =>
      p.c.source_id === c.source_id && keptApart(tokens, c, p.c, asked) && (asked(p.c, c) || [...p.tokens].some((t) => !runs.has(t)));
    const copies = picked.flatMap((p, i) => (p.c.document_id !== c.document_id && sameText(p, { c, tokens: runs }) && !apart(p) ? [i] : []));
    // Same-named sections of other pages are kept next to each other, up to a bound, so a section
    // repeated on many pages ("Contacts") cannot fill every slot.
    const dups = copies.filter((i) => !parallelSections(picked[i]!.c, c));
    if (!dups.length && copies.length > SECTION_COPIES) return leftOut(picked[copies[0]!]!, c);
    if (dups.length) {
      const next: Copy = { c, tokens: runs, named: named.has(c.document_id), alike: [] };
      if (!preferred(next, dups.map((i) => picked[i]!), asked)) return leftOut(picked[dups[0]!]!, c);
      // The passages it replaces, and their copies, are its copies now.
      const replaced = dups.flatMap((i) => [picked[i]!.c, ...picked[i]!.alike]);
      for (const x of replaced) held.delete(x.id);
      leftOut(next, ...replaced);
      for (const i of dups) count(picked[i]!.c.document_id, -1);
      for (const i of dups.slice(1).reverse()) picked.splice(i, 1);
      picked[dups[0]!] = next;
      count(c.document_id, 1);
      return;
    }
    if (picked.length >= limit) return;
    count(c.document_id, 1);
    picked.push({ c, tokens: runs, named: named.has(c.document_id), alike: [] });
  };
  for (const c of ranked) consider(c);
  // One passage can replace several copies and free slots: fill them with candidates passed over.
  if (picked.length < limit) {
    const seen = new Set(picked.map((x) => x.c.id));
    for (const c of ranked) if (!seen.has(c.id) && picked.length < limit) consider(c);
  }
  // Short pages, from what was picked as above (never less): a page's two passages share one slot; then, while all the
  // text stays within the room of `limit` full passages (what the model got before short pages were given whole), the
  // pages with one passage get the next one matched in them, then pages are given whole, in the order of their passages,
  // then the slots left go to the next passages of other documents.
  const pageText = new Map<string, PageGiven>();
  const textOf = (x: Copy) => pageText.get(x.c.id)?.text ?? x.c.content;
  const room = () => limit * PASSAGE_MAX - picked.reduce((n, x) => n + textOf(x).length, 0);
  // Read in a second statement: a page cut again meanwhile has other passages, and its text is not the one matched.
  const holds = (text: string, ...cs: { content: string }[]) => text !== "" && cs.every((c) => text.includes(c.content.trim()));
  const ofPage = (x: Copy) => picked.filter((o) => o.c.document_id === x.c.document_id);
  const join = (x: Copy, others: Copy[]) => {
    for (const o of others) {
      x.alike.push(...o.alike);
      picked.splice(picked.indexOf(o), 1);
    }
  };
  for (const x of [...picked]) {
    const mine = ofPage(x);
    if (!x.c.page || mine.length !== 2 || mine[0] !== x) continue;
    const other = mine[1]!.c;
    const text = x.c.page.text([x.c.id, other.id]);
    if (!holds(text, x.c, other)) continue;
    pageText.set(x.c.id, { text, given: [x.c.id, other.id], alsoMatched: { heading: other.heading, content: other.content } });
    join(x, [mine[1]!]);
  }
  for (const x of picked) {
    if (!x.c.page || pageText.has(x.c.id) || ofPage(x).length > 1) continue;
    const other = x.c.page.found.find((o) => o.id !== x.c.id);
    if (!other) continue;
    const text = x.c.page.text([x.c.id, other.id]);
    if (!holds(text, x.c, other) || text.length - x.c.content.length > room()) continue;
    pageText.set(x.c.id, { text, given: [x.c.id, other.id], alsoMatched: { heading: other.heading, content: other.content } });
  }
  for (const x of [...picked]) {
    const mine = ofPage(x);
    if (!x.c.page || mine[0] !== x) continue;
    const { whole } = x.c.page;
    const other = pageText.get(x.c.id)?.alsoMatched ?? x.c.page.found.find((o) => o.id !== x.c.id);
    if (!holds(whole, ...mine.map((o) => o.c), ...(other ? [other] : [])) || whole.length - mine.reduce((n, o) => n + textOf(o).length, 0) > room()) continue;
    pageText.set(x.c.id, { text: whole, given: [x.c.id, x.c.document_id], ...(other ? { alsoMatched: { heading: other.heading, content: other.content } } : {}) });
    join(x, mine.slice(1));
  }
  // Not a copy set aside for a passage now given with its page's, nor another passage of a page given.
  if (picked.length < limit) {
    const seen = new Set(picked.map((x) => x.c.id));
    for (const c of ranked) {
      if (picked.length >= limit) break;
      if (seen.has(c.id) || held.has(c.id) || (c.page && picked.some((x) => x.c.document_id === c.document_id)) || c.content.length > room()) continue;
      consider(c);
    }
  }
  // The glossary's passages (1.0.55) join the question's own, which are the same passages as without a glossary, none
  // left out. They fill the places the question's own left free, or add up to GLOSSARY_EXTRA when it filled them; a
  // passage already given, a copy of one or a third of its document is not added, nor one that holds less than half the
  // question's other words (rounded down: a page that says "città" is not about "il patrocinio del comune per una
  // festa"), nor one that holds none of them when the question's own found any (not five listings of the office for
  // "telefono servizi demografici"; a page on refuse collection for "rubbish timetable" when nothing else). A passage whose title
  // or heading names a term of the question only by an alternative, and that holds every other word of the question,
  // goes before the question's own that hold fewer of its terms, never before one that holds the glossary's term itself
  // (keepsAbove, withGlossaryPassages), unless the list was ranked by meaning: the best passage of the vector search or the
  // reranker often holds few words. A page given whole or by two passages is judged by the text given, not only by the
  // passage matched first; whether a passage moves, by the passage matched.
  const fromGlossary = new Set<string>();
  const raised = new Set<string>();
  // The same rule for a passage whichever search found it, so its place does not depend on the limit.
  const moves = (c: Candidate) =>
    !!glossary && !byMeaning && p.glossaryPlaces !== "free" && namesTermOtherwise(glossary.credit, c) && holdsEveryPlainWord(c, glossary.plain);
  if (glossary) {
    const free = p.glossaryPlaces === "free";
    // The places left free, or GLOSSARY_EXTRA more when the question's own filled them all, never both.
    const most = free || picked.length < limit ? limit : limit + Math.min(GLOSSARY_EXTRA, limit);
    const given = new Set(picked.flatMap((x) => [x.c.id, ...x.alike.map((a) => a.id)]));
    const added: Copy[] = [];
    for (const c of extras) {
      if (picked.length + added.length >= most) break;
      if (given.has(c.id) || (perDoc.get(c.document_id) ?? 0) >= (c.verified ? 1 : 2)) continue;
      // Nor one of a page given whole or by two of its passages: its text is there already.
      if (picked.some((x) => pageText.has(x.c.id) && x.c.document_id === c.document_id)) continue;
      // At least half the question's other words (rounded down); one of one, unless the question's own found nothing.
      const need = Math.max(Math.floor(glossary.plain.length / 2), glossary.plain.length && picked.length ? 1 : 0);
      if (plainHeld(c, glossary.plain) < need) continue;
      const next: Copy = { c, tokens: shingles(c.content), alike: [] };
      // Not a copy of one given: the same words (a short passage too, in any document), or most of them on another page.
      const words = norm(c.content);
      if ([...picked, ...added].some((x) => norm(x.c.content) === words || (x.c.document_id !== c.document_id && sameText(x, next)))) continue;
      count(c.document_id, 1);
      given.add(c.id);
      fromGlossary.add(c.id);
      added.push(next);
    }
    // Also without any added: one of the question's own holding an alternative in its title or heading moves up as it
    // would have had the glossary's search found it (with a higher limit the question's own search finds it).
    if (free) picked.push(...added);
    else if (added.length || picked.some((x) => moves(x.c))) {
      const given = (x: Copy): Candidate => (pageText.has(x.c.id) ? { ...x.c, content: textOf(x) } : x.c);
      const merged = withGlossaryPassages(
        picked,
        added,
        (x) => termsHeld(given(x), glossary.terms, glossary.credit),
        (x) => moves(x.c),
        (x) => keepsAbove(given(x), glossary.units),
      );
      // The question's own that the glossary placed above one its own search ranked higher.
      const rank = new Map(picked.map((x, i) => [x.c.id, i] as const));
      let k = 0;
      for (const x of merged) {
        const was = rank.get(x.c.id);
        if (was === undefined) continue;
        if (was > k) raised.add(x.c.id);
        k++;
      }
      picked.splice(0, picked.length, ...merged);
    }
  }
  // How close each vector hit is to the question (answers that only quote passages use it).
  const similarity = new Map(vector.map((c) => [c.id, 1 - Number(c.distance)]));
  // The glossary's terms each passage holds, for answers that only quote passages (relevance.ts): only a passage that
  // also holds every other word of the question, so the glossary never makes a page about something else quotable.
  const equivalents = (c: Candidate) => {
    const held =
      glossary && holdsEveryPlainWord(c, glossary.plain) ? heldAlternatives(glossary.alternatives, searchTokens(`${c.title} ${c.heading ?? ""} ${c.content}`)) : [];
    return held.length ? { equivalents: held.map((a) => ({ words: a.words, stands: a.stands })) } : {};
  };
  const passage = (c: Candidate, index: number): SourcePassage => ({
    index,
    chunkId: c.id,
    documentId: c.document_id,
    sourceId: c.source_id,
    title: c.title,
    url: c.url,
    heading: pageText.has(c.id) ? null : c.heading,
    content: pageText.get(c.id)?.text ?? c.content,
    published: c.published_at,
    modified: c.modified_at,
    ...(c.event_start ? { eventStart: c.event_start, eventEnd: c.event_end } : {}),
    ...(c.verified ? { verified: true } : {}),
    ...(pageText.has(c.id)
      ? {
          matched: { heading: c.heading, content: c.content },
          ...(pageText.get(c.id)!.alsoMatched ? { alsoMatched: pageText.get(c.id)!.alsoMatched } : {}),
          given: pageText.get(c.id)!.given,
        }
      : {}),
    ...(similarity.has(c.id) ? { similarity: similarity.get(c.id)! } : {}),
    ...(fromGlossary.has(c.id) ? { glossary: true } : {}),
    ...(raised.has(c.id) ? { glossaryRaised: true } : {}),
    ...equivalents(c),
  });
  const pickedIds = new Set(picked.map((x) => x.c.id));
  return picked.map(({ c, alike }, i) => {
    // A copy that was picked after all (slots freed above) is quoted on its own.
    const copies = alike.filter((x) => !pickedIds.has(x.id)).map((x) => passage(x, i + 1));
    return { ...passage(c, i + 1), ...(copies.length ? { copies } : {}) };
  });
}

/**
 * The candidates, each of a short page (see WHOLE_PAGE_MAX) with that page: its passages the caller may read, in order,
 * each section's heading written once (as a page read whole); given in its passage's place when it fits. Only a page of
 * three passages or more (two the cap gives already), not a verified answer (whole already), nor a PDF (a citation names
 * the page it is on). A short page this answer was given whole already is left out; a passage of one given already
 * (a later search leaves it out) is not in its text again.
 */
async function wholeShortPages(sql: Sql, p: RetrieveParams, ranked: Candidate[]): Promise<Candidate[]> {
  const ids = [...new Set(ranked.filter((c) => !c.verified).map((c) => c.document_id))];
  if (!ids.length) return ranked;
  type Row = { document_id: string; id: string; heading: string | null; content: string };
  const rows = await sql<Row[]>`
    WITH short AS (
      SELECT document_id FROM chunks
      WHERE tenant_id = ${p.tenantId} AND source_id = ANY(${p.sourceIds}) AND document_id = ANY(${ids}) AND access && ${p.access}
      GROUP BY document_id HAVING count(*) > 2 AND sum(length(content)) <= ${WHOLE_PAGE_MAX})
    SELECT c.document_id, c.id, c.heading, c.content FROM chunks c JOIN short s ON s.document_id = c.document_id
    WHERE c.tenant_id = ${p.tenantId} AND c.source_id = ANY(${p.sourceIds}) AND c.access && ${p.access}
    ORDER BY c.document_id, c.ord`;
  if (!rows.length) return ranked;
  const given = new Set(excluded(p));
  const pages = new Map<string, Row[]>();
  for (const r of rows) pages.set(r.document_id, [...(pages.get(r.document_id) ?? []), r]);
  const titles = new Map(ranked.map((c) => [c.document_id, c.title]));
  // A section's heading under the page's title, which the passage carries already.
  const own = (heading: string | null, title = "") => (heading === title ? null : heading?.startsWith(`${title} › `) ? heading.slice(title.length + 3) : heading);
  const text = (doc: string, list: Row[]) => pageParts(list.map((r) => ({ heading: own(r.heading, titles.get(doc)), content: r.content })), PAGE_TEXT_MAX)[0] ?? "";
  const short = new Map<string, ShortPage>();
  const gone = new Set<string>();
  for (const [doc, list] of pages) {
    if (list.some((r) => pdfPageOf(r.heading) !== null)) continue;
    if (given.has(doc)) {
      gone.add(doc);
      continue;
    }
    const left = list.filter((r) => !given.has(r.id));
    const whole = text(doc, left);
    if (whole) short.set(doc, { whole, text: (named) => text(doc, left.filter((r) => named.includes(r.id))), found: [] });
  }
  return ranked.flatMap((c) => {
    if (c.verified) return [c];
    if (gone.has(c.document_id)) return [];
    const page = short.get(c.document_id);
    if (!page) return [c];
    const x = { ...c, page };
    page.found.push(x);
    return [x];
  });
}

/**
 * Runs of three consecutive words. Comparing runs rather than single words keeps word order, so two
 * passages with the same words in a different arrangement ("members may export, guests may not"
 * and the reverse) do not count as the same text, while verbatim copies still match.
 */
export function shingles(text: string): Set<string> {
  const t = searchTokens(text);
  const out = new Set<string>();
  for (let i = 0; i + 2 < t.length; i++) out.add(`${t[i]} ${t[i + 1]} ${t[i + 2]}`);
  return out;
}

/** Share of the smaller passage's word runs found in the other one above which two passages count as the same text. */
const DUPLICATE_CONTAINMENT = 0.8;
/** Lower bar when one passage sits under a heading naming the other's page: a card linking to its article. */
const CARD_CONTAINMENT = 0.6;
/** Passages shorter than about eight words (six three-word runs) are too short to call copies. */
const DUPLICATE_MIN_RUNS = 6;

/** One passage is (almost) contained in the other, e.g. an article's summary repeated on a listing page. */
export function nearDuplicate(a: Set<string>, b: Set<string>, threshold = DUPLICATE_CONTAINMENT): boolean {
  const [small, large] = a.size <= b.size ? [a, b] : [b, a];
  if (small.size < DUPLICATE_MIN_RUNS) return false;
  let shared = 0;
  for (const t of small) if (large.has(t)) shared++;
  return shared / small.size >= threshold;
}

/** A picked passage; `named` when some candidate is a card for its page; `alike`: copies of its text left out for it. */
type Copy = { c: Candidate; tokens: Set<string>; named?: boolean; alike: Candidate[] };
/** Copies of a picked passage's text kept with it, at most. */
const COPIES_KEPT = 3;
const norm = (text: string) => searchTokens(text).join(" ");

/**
 * The passage is a card for the other passage's page: the last part of its heading is that page's
 * title ("News › Road closed" on a listing, next to the page "Road closed").
 */
export function isCardFor(card: Pick<Candidate, "title" | "heading">, page: Pick<Candidate, "title" | "heading">): boolean {
  const last = card.heading?.split(" › ").pop();
  return !!last && norm(last) !== "" && norm(last) === norm(page.title) && norm(card.title) !== norm(page.title);
}

/**
 * Documents some candidate is a card for, decided before picking so the order in which a card, its
 * page and other copies arrive does not matter.
 */
function namedDocuments(ranked: Candidate[]): Set<string> {
  const byTitle = new Map<string, Candidate[]>();
  for (const c of ranked) {
    const key = norm(c.title);
    if (key) byTitle.set(key, [...(byTitle.get(key) ?? []), c]);
  }
  const named = new Set<string>();
  for (const card of ranked) {
    const last = card.heading?.split(" › ").pop();
    if (!last) continue;
    for (const page of byTitle.get(norm(last)) ?? []) if (page.document_id !== card.document_id && isCardFor(card, page)) named.add(page.document_id);
  }
  return named;
}

/**
 * The passage sits under a heading naming the other's page, below its own page's title: a listing's
 * entry for that page ("Offices › Registry office › Opening hours" on "Offices", next to the page
 * "Registry office").
 */
export function namesPage(card: Pick<Candidate, "title" | "heading">, page: Pick<Candidate, "title" | "heading">): boolean {
  const title = norm(page.title);
  if (title === "" || title === norm(card.title)) return false;
  const parts = (card.heading ?? "").split(" › ").map(norm);
  return parts.slice(parts.lastIndexOf(norm(card.title)) + 1).includes(title);
}

/** Same-named sections that say the same thing: the first and this many more are kept, no more. */
export const SECTION_COPIES = 1;

/**
 * Sections of the same name in two documents ("Office A › Opening hours" and "Office B › Opening
 * hours"): each states something about its own document, even in the same words, so one is not
 * simply a copy of the other. Not when one page is named in the other's headings (a listing's
 * entry for it) or title ("Rules" and "Rules 2024"), or the section is named like one of them.
 */
export function parallelSections(a: Pick<Candidate, "title" | "heading">, b: Pick<Candidate, "title" | "heading">): boolean {
  const name = norm(a.heading?.split(" › ").pop() ?? "");
  const titleA = norm(a.title);
  const titleB = norm(b.title);
  const within = (x: string, y: string) => ` ${y} `.includes(` ${x} `);
  if (name === "" || name !== norm(b.heading?.split(" › ").pop() ?? "") || name === titleA || name === titleB) return false;
  return !within(titleA, titleB) && !within(titleB, titleA) && !namesPage(a, b) && !namesPage(b, a);
}

function sameText(a: Pick<Copy, "c" | "tokens">, b: Pick<Copy, "c" | "tokens">): boolean {
  const card = isCardFor(a.c, b.c) || isCardFor(b.c, a.c);
  return nearDuplicate(a.tokens, b.tokens, card ? CARD_CONTAINMENT : DUPLICATE_CONTAINMENT);
}

/** A passage's words as the model gets it: its page's title, its heading and its text. */
const wordsOf = (x: PassageText) => new Set(searchTokens(`${x.title} ${x.heading ?? ""} ${x.content}`));

/**
 * `x` has a word of the question that `y` lacks: an office's own name or e-mail next to another
 * office's page made from the same template. `tokens` are the question's terms as the keyword
 * search makes them (queryTokens), matched the same way (termMatches): an e-mail address is its
 * words ("tributi@comune.example.it" gives "tributi", "comune" and "example"; "it" is a stop word).
 */
export function asksFor(tokens: string[], x: PassageText, y: PassageText): boolean {
  return tokens.length > 0 && missingFrom(tokens, wordsOf(x), wordsOf(y));
}

const missingFrom = (tokens: string[], xs: Set<string>, ys: Set<string>) => tokens.some((t) => termMatches(t, xs) && !termMatches(t, ys));

/**
 * A near copy `x` of a passage `y` is kept next to it when it has a word of the question that `y`
 * lacks. Not a verified answer or a copy of one (it carries the whole answer), nor a listing's
 * entry for a page: those stay copies.
 */
export function keptApart<T extends PassageText & { verified?: boolean }>(tokens: string[], x: T, y: T, asks = (a: T, b: T) => asksFor(tokens, a, b)): boolean {
  if (x.verified || y.verified || isCardFor(x, y) || isCardFor(y, x) || namesPage(x, y) || namesPage(y, x)) return false;
  return asks(x, y);
}

/**
 * Whether `next` replaces the picked copies of its text. A verified answer always wins. A card never replaces the page it names and
 * always gives way to it; the copy with a word of the question the other lacks wins; a page some card names beats copies no card
 * names; otherwise the fuller copy wins.
 */
function preferred(next: Copy, kept: Copy[], asked: (x: Candidate, y: Candidate) => boolean): boolean {
  // A verified answer is the team's own wording of the text: it stays, and replaces page copies.
  if (kept.some((k) => k.c.verified)) return false;
  if (next.c.verified) return true;
  if (kept.some((k) => namesPage(next.c, k.c))) return false;
  if (kept.some((k) => namesPage(k.c, next.c))) return true;
  // A fuller copy does not replace the one with the name or e-mail the question asks for.
  const keptAsked = kept.some((k) => asked(k.c, next.c));
  const nextAsked = kept.every((k) => asked(next.c, k.c));
  if (keptAsked !== nextAsked) return nextAsked;
  if (kept.some((k) => k.named && !next.named)) return false;
  if (next.named && kept.every((k) => !k.named)) return true;
  return kept.every((k) => next.tokens.size > k.tokens.size);
}

type PassageText = Pick<Candidate, "title" | "heading" | "content">;

/**
 * The passages in `have` (from other documents) already carry the text of `next`, so it adds
 * nothing: used to keep follow-up searches from adding a copy of a passage the model already has.
 * Same-named sections of other pages count only once there are as many as retrieval keeps. One
 * without a word of the question (`tokens`, as keptApart reads them) that `next` has does not carry it.
 */
export function coversPassage(have: (PassageText & { verified?: boolean })[], next: PassageText & { verified?: boolean }, tokens: string[] = []): boolean {
  const copies = have.filter((h) => carriesText(h, next) && !keptApart(tokens, next, h));
  return copies.some((h) => !parallelSections(h, next)) || copies.length > SECTION_COPIES;
}

/**
 * `have` carries the text of `next`: every run of words in `next` is in it, or, when `next` is a
 * card for `have`'s page, most of them and the rest only link text and listing labels around the
 * shared text: a few words in a row before or after it, not counting the page's title, the card's
 * heading and dates. A word changed or added inside the shared text ("may not park" for "may park")
 * keeps the passage. Directional and strict, so a passage that adds or changes anything
 * substantive is kept.
 */
function carriesText(have: PassageText, next: PassageText): boolean {
  const n = shingles(next.content);
  if (n.size < DUPLICATE_MIN_RUNS) return false;
  const h = shingles(have.content);
  let shared = 0;
  for (const t of n) if (h.has(t)) shared++;
  if (!isCardFor(next, have)) return shared === n.size;
  return shared / n.size >= CARD_CONTAINMENT && onlyLabelsAdded(have, next, h);
}

/** Longest run of words a card may add around its page's text: a "read more" link or a listing label, not a sentence. */
const CARD_EXTRA_RUN = 4;

/**
 * The words of `next` outside every word run it shares with `have` (title, heading and date words
 * aside) sit only before or after the shared text, in runs of at most CARD_EXTRA_RUN words that each
 * lead into the page's title or a date, the way link text and listing labels do, and none of them
 * repeats one of the page's words just before or after that text: a word there that the page
 * also has means the card edited the page's sentence ("Guests may not export" for "Guests may
 * export") rather than adding a link or a label.
 */
function onlyLabelsAdded(have: Pick<Candidate, "title" | "content">, next: Pick<Candidate, "title" | "heading" | "content">, h: Set<string>): boolean {
  const t = searchTokens(next.content);
  const covered = new Array<boolean>(t.length).fill(false);
  for (let i = 0; i + 2 < t.length; i++) {
    if (h.has(`${t[i]} ${t[i + 1]} ${t[i + 2]}`)) covered[i] = covered[i + 1] = covered[i + 2] = true;
  }
  const first = covered.indexOf(true);
  const last = covered.lastIndexOf(true);
  const p = searchTokens(have.content);
  const at = (a: string, b: string, c: string) => {
    for (let i = 0; i + 2 < p.length; i++) if (p[i] === a && p[i + 1] === b && p[i + 2] === c) return i;
    return -1;
  };
  // The page's words just around the shared text: where a card's extra words would be an edit of it.
  const start = at(t[first]!, t[first + 1]!, t[first + 2]!);
  const end = at(t[last - 2]!, t[last - 1]!, t[last]!) + 2;
  const before = new Set(p.slice(Math.max(0, start - CARD_EXTRA_RUN - 1), Math.max(0, start)));
  const after = new Set(end >= 2 ? p.slice(end + 1, end + 2 + CARD_EXTRA_RUN) : []);
  const labels = new Set(searchTokens(`${have.title} ${next.title} ${next.heading ?? ""}`));
  // A date ("18/11/2026") is two or more numbers in a row; a lone number ("now 50") is content.
  const num = (i: number) => i >= 0 && i < t.length && /^\p{N}+$/u.test(t[i]!);
  const date = (i: number) => num(i) && (num(i - 1) || num(i + 1));
  const marker = (i: number) => labels.has(t[i]!) || date(i);
  let run = 0;
  for (let i = 0; i < t.length; i++) {
    const w = t[i]!;
    if (covered[i] || marker(i)) {
      // A run of extra words must lead into the page's title or a date: "Read more about <title>",
      // "Services 18/11/2026". One that runs into the shared text or ends the passage is a sentence.
      if (run && !marker(i)) return false;
      run = 0;
      continue;
    }
    if (i > first && i < last) return false;
    if ((i < first ? before : after).has(w)) return false;
    if (++run > CARD_EXTRA_RUN) return false;
  }
  return run === 0;
}

/** `a` and `b` taken in turn (from `a` first), each candidate once. */
export function alternate<T extends { id: string }>(a: T[], b: T[]): T[] {
  const out: T[] = [];
  const seen = new Set<string>();
  for (let i = 0; i < Math.max(a.length, b.length); i++) {
    for (const c of [a[i], b[i]]) {
      if (c && !seen.has(c.id)) {
        seen.add(c.id);
        out.push(c);
      }
    }
  }
  return out;
}

/** Reorder the best fused candidates with the reranker; on any failure keep the fused order. */
async function rerankCandidates(reranker: Reranker, log: Logger, query: string, ranked: Candidate[], window: number): Promise<Candidate[]> {
  const head = ranked.slice(0, window);
  try {
    const docs = head.map((c) => [c.title, c.heading, c.content].filter(Boolean).join("\n").slice(0, 4000));
    const order = await reranker.rerank(query, docs, head.length, AbortSignal.timeout(RERANK_TIMEOUT_MS));
    if (!order.length) return ranked;
    const used = new Set(order);
    // Candidates the reranker left out keep their fused order after the reranked ones.
    return [...order.map((i) => head[i]!), ...head.filter((_, i) => !used.has(i)), ...ranked.slice(window)];
  } catch (err) {
    log.warn({ err: (err as Error).message }, "rerank failed; using fused order");
    return ranked;
  }
}

/** Events a search by period lists at most; the count covers them all. */
export const PERIOD_LIST_MAX = 40;

/** The events of a period: how many there are in all, and the first ones in date order, one passage each. */
export interface PeriodEvents {
  total: number;
  events: SourcePassage[];
  /** When not all are listed: the pages that list all events, as the sources set them (`config.eventsUrl`). */
  pages?: string[];
}

/**
 * The documents of these sources the caller may read whose event days overlap the period from `from` to `to` (both
 * included), in date order, with the first passage of each (index 0: the caller numbers them). Copies of one event in
 * two sources or pages (the same title and first day) count once. Documents without event days are never listed.
 */
export async function eventsInRange(
  sql: Sql,
  p: Pick<RetrieveParams, "tenantId" | "sourceIds" | "access">,
  period: { from: string; to: string },
  max = PERIOD_LIST_MAX,
): Promise<PeriodEvents> {
  if (p.sourceIds.length === 0 || p.access.length === 0) return { total: 0, events: [] };
  // The days index (migration 058) finds the documents of the period; the first passage the caller may read of each is
  // looked up per document (no scan of all passages), and a document without one is not an event the caller may read.
  const rows = await sql<(Omit<Candidate, "verified" | "distance"> & { total: number })[]>`
    WITH matched AS (
      SELECT c.id, d.id AS document_id, d.source_id, d.external_id, d.title, d.url, c.heading, c.content, d.published_at, d.modified_at,
        d.event_start, d.event_end,
        row_number() OVER (
          PARTITION BY lower(regexp_replace(d.title, '[^[:alnum:]]+', ' ', 'g')), d.event_start
          ORDER BY d.external_id COLLATE "C", d.source_id COLLATE "C", d.id) AS copy
      FROM documents d
      CROSS JOIN LATERAL (
        SELECT c.id, c.heading, c.content FROM chunks c
        WHERE c.document_id = d.id AND c.access && ${p.access} ORDER BY c.ord LIMIT 1) c
      WHERE d.tenant_id = ${p.tenantId} AND d.source_id = ANY(${p.sourceIds}) AND d.event_start IS NOT NULL
        AND d.event_start <= ${period.to} AND coalesce(d.event_end, d.event_start) >= ${period.from})
    SELECT m.id, m.document_id, m.source_id, m.title, m.url, m.heading, m.content, m.published_at, m.modified_at,
      m.event_start, m.event_end, count(*) OVER ()::int AS total
    FROM matched m
    WHERE m.copy = 1
    ORDER BY m.event_start, coalesce(m.event_end, m.event_start), m.external_id COLLATE "C", m.source_id COLLATE "C", m.document_id
    LIMIT ${max}`;
  const total = rows[0]?.total ?? 0;
  // Only when some are left out: where the visitor finds them all.
  const pages =
    total > rows.length
      ? (
          await sql<{ url: string }[]>`
            SELECT DISTINCT config->>'eventsUrl' AS url FROM knowledge_sources
            WHERE tenant_id = ${p.tenantId} AND id = ANY(${p.sourceIds}) AND coalesce(config->>'eventsUrl', '') <> ''
            ORDER BY 1`
        ).map((r) => r.url)
      : [];
  return {
    total,
    ...(pages.length ? { pages } : {}),
    events: rows.map((c) => ({
      index: 0,
      chunkId: c.id,
      documentId: c.document_id,
      sourceId: c.source_id,
      title: c.title,
      url: c.url,
      heading: c.heading,
      content: c.content,
      published: c.published_at,
      modified: c.modified_at,
      eventStart: c.event_start,
      eventEnd: c.event_end,
    })),
  };
}
