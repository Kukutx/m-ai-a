/**
 * The official-sites search as a tool of an answer (1.0.50): its definition, its limits (per conversation, per day),
 * and what it gives the model. Shared by widget runs (executor.ts) and single answers (answer.ts: previews, quality
 * tests), so both answer alike. See knowledge/officialSources.ts for how the pages are read.
 */
import type { OfficialSources, OrganizationSector } from "@m-ai-a/protocol";
import type { Sql } from "../db/pool.js";
import { leftOutAddresses } from "../knowledge/leftOut.js";
import { embeddingScorer, OFFICIAL_LIMITS, officialPassages, type OfficialPageReader } from "../knowledge/officialSources.js";
import type { Logger } from "../lib/log.js";
import { metrics } from "../lib/metrics.js";
import { PII_PLACEHOLDERS, redactPii } from "../lib/pii.js";
import type { ModelRegistry } from "../models/registry.js";
import type { SourcePassage, ToolDef } from "../models/types.js";
import { messages } from "../i18n/messages.js";
import { OWN_PART_ONLY, sourcesBlock, withAnswerLanguage, type PromptClock } from "./prompt.js";
import type { AnswerIn } from "./answerIn.js";

type Tx = Sql | import("postgres").TransactionSql<{}>;

export const OFFICIAL_TOOL = "search_official_sources";

/** Hosts named in the tool's description; the rest are summed up. */
const NAMED = 12;

/** The tool, with the websites it searches in its description (the model judges from them what it can find). */
export function officialToolDef(domains: readonly string[]): ToolDef {
  const shown = domains.slice(0, NAMED).join(", ") + (domains.length > NAMED ? ` and ${domains.length - NAMED} more` : "");
  return {
    name: OFFICIAL_TOOL,
    description:
      `Search official public websites outside this organization's own site (${shown}) and return numbered passages you can cite. ` +
      "Use it for a question about a procedure, rule, fee, document or deadline set by a national or regional body " +
      "(laws, identity documents, residence and registry, taxes, benefits, vehicles, health, school) when the sources (and search_knowledge, when you have it) " +
      "answer it only in part or not at all: a passage that only mentions the subject, or gives only this organization's part (booking, office), " +
      "does not answer what it leaves out, typically the documents needed, the cost, the time it takes, the steps or who issues it. Search for the missing part. " +
      "Do not use it when the sources already answer everything the question asks. " +
      "Never use it for this organization's own facts (its offices, opening hours, local services, events, people, local fees), " +
      `${OWN_PART_ONLY} ` +
      "Write the query as a few search words in the language of those websites. Do not repeat a search with the same query. " +
      "The words go to a search engine: keep personal data out of them (no names, tax codes, addresses, case or file numbers), only the subject.",
    parameters: {
      type: "object",
      properties: { query: { type: "string", minLength: 2, maxLength: 200, description: "Search words, e.g. «costo carta d'identità elettronica»." } },
      required: ["query"],
      additionalProperties: false,
    },
  };
}

/** A regular expression's text that matches `s` literally. */
const literally = (s: string) => s.replace(/[.*+?^${}()|[\]\\]/g, "\\$&");

/** A word as names are compared: without accents, in lower case. */
const folded = (w: string) => w.toLowerCase().normalize("NFD").replace(/\p{M}+/gu, "");

/** The words of a text (runs of letters and digits), each with where it is in the text and its folded form. */
function wordsOf(text: string): { start: number; end: number; key: string }[] {
  return [...text.matchAll(/[\p{L}\p{N}\p{M}]+/gu)].map((m) => ({ start: m.index, end: m.index + m[0].length, key: folded(m[0]) }));
}

/** What may stand between the words of a name: spaces, dashes, a comma («CARTA, Maria»), an apostrophe (D'Angelo). */
const NAME_GAP = /^[\s\p{Pd},'’]+$/u;

/** The parts of a name up to which any order counts as the name; a longer one only in the order given. */
const ANY_ORDER_PARTS = 6;

/**
 * Particles of names (Italian, French, Spanish, Portuguese, German, Dutch, and the Arabic forms), as names are
 * compared (d' is d). With one surname word they make one surname (Della Corte, Van Dyck, Al Masri), so a run of a
 * name's parts is masked only when it holds two parts besides them, or is the whole name: «della Corte», «di Stato»,
 * «della Valle» stay in «sentenza della Corte costituzionale», «certificato di Stato civile», «Valle d'Aosta».
 */
const NAME_PARTICLES: ReadonlySet<string> = new Set([
  "de", "del", "della", "dei", "degli", "delle", "dello", "di", "da", "dal", "dalla", "dalle", "dai", "d", "la", "lo", "le", "li",
  "van", "von", "der", "den", "du", "des", "dos", "das", "do", "y", "e", "bin", "ibn", "al", "el",
]);

/** Scripts written without spaces between words: a name in them is found inside the words around it. */
const UNSPACED_NAME = /^[\p{Script=Han}\p{Script=Hiragana}\p{Script=Katakana}\p{Script=Hangul}ー・]{2,}$/u;

/**
 * The visitor's name taken out of `text`, in the forms people write it, compared word by word in one pass:
 * - up to six parts, the full name or any two or more of its parts next to each other, in any order («Mario Rossi»,
 *   «ROSSI, Mario», «Giuseppe Rossi» for Mario Giuseppe Rossi; «Mario Rossi» for ROSSI Mario Giuseppe, as records
 *   often put the surname first); a longer name only whole and in the order given; in any case, with or without
 *   accents, apart by spaces, dashes, commas or apostrophes. A place named like the visitor (a street or a hospital
 *   named after a person) goes too: the name leaves for an outside search engine, so this errs toward privacy;
 * - a name in a script without spaces (王小明, ≥2 characters) wherever it appears, also inside a longer word;
 * - a single word that looks like a user name (a digit, «_» or «.»: mrossi85, m.rossi) as a whole word.
 * Left on purpose: a single ordinary word (Roma), one part of a longer name (Carta, Conti, Casa, Del), since alone it
 * says little of who asks and is often a word of the question, and an initial with a surname («M. Rossi»), too close
 * to street and building names («Via G. Garibaldi»).
 */
function withoutName(text: string, name: string): string {
  const whole = name.replace(/\s+/g, " ").trim();
  if (!whole) return text;
  const joined = whole.replace(/\s+/g, "");
  if (UNSPACED_NAME.test(joined)) return text.split(whole).join(" ").split(joined).join(" ");
  if (!whole.includes(" ") && /[\p{N}_.]/u.test(whole))
    // One literal, no alternatives: linear in the text.
    return text.replace(new RegExp(`(?<![\\p{L}\\p{N}\\p{M}_])${literally(whole)}(?![\\p{L}\\p{N}\\p{M}_])`, "giu"), " ");
  const parts = wordsOf(whole).map((w) => w.key);
  if (parts.length < 2) return text;
  const words = wordsOf(text);
  // Whether the words from i to i + n - 1 are written as one name: only name gaps between them.
  const joinedAt = (i: number, n: number) => {
    for (let j = i; j < i + n - 1; j++) if (!NAME_GAP.test(text.slice(words[j]!.end, words[j + 1]!.start))) return false;
    return true;
  };
  const anyOrder = parts.length <= ANY_ORDER_PARTS;
  // From word i: up to six parts, the longest run of the name's parts with two besides particles, each once, in any order
  // (Mario Rossi, Rossi Mario, Giuseppe Rossi for Mario Giuseppe Rossi or ROSSI Mario Giuseppe); a longer name, whole
  // and in the order given. The number of words it takes, or 0.
  const nameAt = (i: number): number => {
    if (!anyOrder) return i + parts.length <= words.length && joinedAt(i, parts.length) && parts.every((p, j) => words[i + j]!.key === p) ? parts.length : 0;
    const rest = [...parts];
    let n = 0;
    // The parts of the run that are not particles: two are needed (Francesco Corte, not Della Corte).
    let named = 0;
    while (i + n < words.length && (n === 0 || joinedAt(i + n - 1, 2))) {
      const j = rest.indexOf(words[i + n]!.key);
      if (j < 0) break;
      rest.splice(j, 1);
      if (!NAME_PARTICLES.has(words[i + n]!.key)) named++;
      n++;
    }
    // The whole name always counts: Li, Le and Do are also Chinese and Vietnamese surnames (Li Wei, Le Van Thanh).
    return named >= 2 || n === parts.length ? n : 0;
  };
  const cut: [number, number][] = [];
  for (let i = 0; i < words.length; ) {
    const n = nameAt(i);
    if (n) cut.push([words[i]!.start, words[i + n - 1]!.end]);
    i += n || 1;
  }
  let out = "";
  let at = 0;
  for (const [a, b] of cut) (out += `${text.slice(at, a)} `), (at = b);
  return out + text.slice(at);
}

/**
 * The search words as they may leave the server for the provider's search engine, a third party: e-mail addresses,
 * phone numbers, tax codes and the other personal numbers the server masks everywhere (redactPii) taken out, whatever
 * the assistant's own masking setting, and so are the signed-in visitor's own e-mail address and name (withoutName).
 * Other people's names cannot be recognised reliably: the tool's description keeps them out.
 */
export function searchWords(raw: string, visitor?: { name?: string | null | undefined; email?: string | null | undefined }): string {
  let words = raw.replace(/\s+/g, " ");
  if (visitor?.email?.trim()) words = words.replace(new RegExp(literally(visitor.email.trim()), "gi"), " ");
  if (visitor?.name) words = withoutName(words, visitor.name);
  words = redactPii(words);
  for (const placeholder of Object.values(PII_PLACEHOLDERS)) words = words.split(placeholder).join(" ");
  return words.replace(/\s+/g, " ").trim().slice(0, 200);
}


/** Country-code endings that are used as generic names (`.io`, `.ai`…): they say nothing of a country. */
const GENERIC_ENDINGS = new Set(["ai", "co", "io", "me", "tv", "fm", "ly", "to", "cc", "ws", "eu"]);

/**
 * The country the listed websites belong to, when most of them end in its code (`.gov.it`, `inps.it`: IT): the search
 * then favours that country's pages (its language), as a visitor there would see them. Null when they do not agree.
 */
export function countryOfDomains(domains: readonly string[]): string | null {
  const counts = new Map<string, number>();
  for (const d of domains) {
    const end = d.split(".").at(-1) ?? "";
    if (/^[a-z]{2}$/.test(end) && !GENERIC_ENDINGS.has(end)) counts.set(end, (counts.get(end) ?? 0) + 1);
  }
  const [best] = [...counts.entries()].sort((a, b) => b[1] - a[1]);
  return best && best[1] * 2 > domains.length ? best[0].toUpperCase() : null;
}

/**
 * The alias that searches: the helper alias when one of its models can (cheaper), else the assistant's own; null when
 * neither can, and always for an assistant whose data is kept private (its search words would reach a search engine).
 */
export function officialSearchAlias(models: ModelRegistry, alias: string, aux: string): string | null {
  if (models.dataLimit(alias) !== "external") return null;
  if (aux !== alias && models.canWebSearch(aux)) return aux;
  return models.canWebSearch(alias) ? alias : null;
}

/**
 * Takes one of the conversation's searches; false when it has made `max`. Counted on the conversation's row when taken
 * (a cancelled or failed answer still counts), atomic across runs.
 */
export async function takeConversationSearch(sql: Tx, tenantId: string, conversationId: string, max: number): Promise<boolean> {
  const rows = await sql`
    UPDATE conversations SET official_searches = coalesce(official_searches, 0) + 1
    WHERE tenant_id = ${tenantId} AND id = ${conversationId} AND coalesce(official_searches, 0) < ${max}
    RETURNING id`;
  return rows.length > 0;
}

/** Gives back a conversation's search taken for a search that was not made (the day's limit was reached). */
async function returnConversationSearch(sql: Tx, tenantId: string, conversationId: string): Promise<void> {
  await sql`
    UPDATE conversations SET official_searches = greatest(coalesce(official_searches, 1) - 1, 0)
    WHERE tenant_id = ${tenantId} AND id = ${conversationId}`;
}

/** Takes one of the assistant's searches of the day (UTC); false when its daily limit is reached. Atomic across runs. */
export async function takeOfficialSearch(sql: Tx, tenantId: string, assistantId: string, perDay: number): Promise<boolean> {
  const rows = await sql<{ searches: number }[]>`
    INSERT INTO official_searches (tenant_id, assistant_id, day, searches)
    VALUES (${tenantId}, ${assistantId}, (now() AT TIME ZONE 'UTC')::date, 1)
    ON CONFLICT (tenant_id, assistant_id, day) DO UPDATE SET searches = official_searches.searches + 1
      WHERE official_searches.searches < ${perDay}
    RETURNING searches`;
  return rows.length > 0;
}

/**
 * {link} in the clause: the page under its own name. Told only «the page's address as a Markdown link», models wrote
 * the address as the link's text ([https://…](https://…)). Told to write the name in the answer's language, with an
 * example, an Italian answer linked an English page as «Rilascio e rinnovo in Italia» (a name the page does not have)
 * and another copied the example («Electronic identity card»): the text is the title the passage carries (the
 * website's name when the page has none), word for word.
 */
export const OFFICIAL_LINK =
  "a Markdown link to that page whose text is the passage's title attribute, word for word: never its address, nor a name of your own or a translation";

/**
 * The clause names the website; the facts still carry their passages' numbers. Without this, answers whose facts all
 * came from an official website often had no [n] at all (the clause and its link read as the citation).
 */
export const OFFICIAL_CITE =
  "That sentence does not replace the citations: cite the passages you use with their index numbers (e.g. [12]), as for any source, so that every paragraph or list with facts from them carries the number of the passage they come from.";

/**
 * What the model is told with official passages, in the answer's language where it is said to the visitor: that it is
 * not on the organisation's site and whose it is, with the page's link (the fixed clause, `officialNotOnSite`); a fee
 * or deadline with a local part is never one sum the organisation did not state; its own sources come first.
 */
export function officialNote(language: string | null | undefined, sector?: OrganizationSector): string {
  return (
    "These passages come from official public websites outside this organization's own site (official_site names each one). " +
    `Before what you take from them, say once, in these words: «${messages(language).officialNotOnSite}», with {source} the official_site of the passage you take it from, exactly as written there (e.g. interno.gov.it, normattiva.it), and {link} ${OFFICIAL_LINK}. ` +
    `${OFFICIAL_CITE} ` +
    "That sentence is about what you take from these passages only: when the answer also gives this organization's own part from its sources (booking, office, local fees), keep that part as they state it, cited with their numbers, and put the sentence before the part taken from these passages, not before the whole answer. " +
    (sector === "general"
      ? "When a fee, deadline or requirement has a national part and a part set by this organization (e.g. a fee set by law plus this organization's own charges), never add them into one sum unless this organization's own sources state that sum: give the national part as the official website states it, and say that the other part is set by this organization (give it only as its own sources state it). "
      : "When a fee, deadline or requirement has a national part and a local part (e.g. the state fee of an identity card plus the municipality's own fees), never add them into one sum unless this organization's own sources state that sum: give the national part as the official website states it, and say that the local part is set by this organization (give it only as its own sources state it). ") +
    "For this organization's own procedures, offices and local rules, its own sources come first: if they differ, follow them and mention the difference."
  );
}

/** Where the model points when it cannot answer (1.0.55): the competent office for a public administration (as before), else the organization. */
const pointTo = (sector: OrganizationSector | undefined): string =>
  sector === "general" ? "point to this organization's contacts or the official website by name" : "point to the competent office or the official website by name";

export interface OfficialSearchDeps {
  sql: Tx;
  /** The registry as the run calls it (the tenant's view, within the assistant's data limit). */
  models: ModelRegistry;
  log: Logger;
  /** Reads a page (tests replace it). */
  read?: OfficialPageReader;
}

export interface OfficialSearchRun {
  tenantId: string;
  assistantId: string;
  /** Null for a single answer with no conversation (preview, quality test): only this answer's searches count. */
  conversationId: string | null;
  settings: OfficialSources;
  /** The assistant's sources: what they leave out is not taken from the websites either. */
  sourceIds: readonly string[];
  /** The alias that searches (officialSearchAlias). */
  alias: string;
  /** The assistant's own alias: how far its data may go decides the embedding model that compares passages. */
  modelAlias: string;
  /** The answer's passages: new ones are added with the next numbers. */
  sources: SourcePassage[];
  signal: AbortSignal;
  answerIn?: AnswerIn | undefined;
  /** The answer's language (answerLanguage): the clause the answer says comes in it. */
  language: string;
  /** Whom the organization serves (1.0.55): `general` in neutral words; `public` or absent as before. */
  sector?: OrganizationSector | undefined;
  /** The signed-in visitor's own name and e-mail address, never sent in the search words (searchWords). */
  visitor?: { name: string | null; email?: string | null | undefined } | undefined;
  /** A preview or an evaluation: its searches are not counted in ga_official_searches_total, which shows visitors'. */
  testRun?: boolean | undefined;
  now?: PromptClock | undefined;
  /** At most this many passages in all (as knowledgeSearch). */
  max?: number;
  /** Told the passages added, after they are added (widget runs send them to the visitor). */
  onFresh?: (fresh: SourcePassage[]) => Promise<void>;
}

/**
 * The tool's implementation for one answer: returns what the model reads. Limits are checked before anything is
 * searched: the conversation's (its earlier answers and this one), then the assistant's day (taken only when a search
 * is made). A failed search or no fitting page tells the model so; it never invents.
 */
export function officialSearch(deps: OfficialSearchDeps, run: OfficialSearchRun): (query: string) => Promise<string> {
  let thisAnswer = 0;
  const max = run.max ?? 30;
  const say = (text: string) => withAnswerLanguage(text, run.answerIn);
  /** Counts a visitor's search of official websites by how it ended (ga_official_searches_total). */
  const counted = (outcome: "searched" | "no_results" | "failed" | "limit") => {
    if (!run.testRun) metrics.officialSearches.inc({ outcome });
  };
  return async (raw: string) => {
    const query = searchWords(raw, run.visitor);
    if (query.length < 2) return "Not searched: give a few search words.";
    const domains = run.settings.domains;
    if (!run.settings.enabled || !domains.length) return "Not searched: no official websites are set for this assistant.";
    if (run.sources.length >= max) return say("Not searched: no more sources fit in this answer. Answer from the sources you have.");
    const conversationFull = run.conversationId
      ? !(await takeConversationSearch(deps.sql, run.tenantId, run.conversationId, run.settings.perConversation))
      : thisAnswer >= run.settings.perConversation;
    if (conversationFull) {
      counted("limit");
      return say(`Not searched: this conversation has used all its searches of official websites. Answer from the sources you have; if they do not answer, say so and ${pointTo(run.sector)}.`);
    }
    if (!(await takeOfficialSearch(deps.sql, run.tenantId, run.assistantId, run.settings.perDay))) {
      if (run.conversationId) await returnConversationSearch(deps.sql, run.tenantId, run.conversationId);
      counted("limit");
      return say(`Not searched: today's searches of official websites for this assistant are used up. Answer from the sources you have; if they do not answer, say so and ${pointTo(run.sector)}.`);
    }
    thisAnswer++;
    let results;
    try {
      const country = countryOfDomains(domains);
      results = await deps.models.webSearch(run.alias, { query, domains, maxResults: OFFICIAL_LIMITS.results, signal: run.signal, ...(country ? { country } : {}) });
    } catch (err) {
      if (run.signal.aborted) throw err;
      deps.log.warn({ err: (err as Error)?.message ?? String(err), assistantId: run.assistantId }, "official websites search failed");
      counted("failed");
      return say("The search of official websites failed this time. Answer from the sources you have, and say that official websites could not be checked now if that matters.");
    }
    if (!results?.length) {
      counted(results ? "no_results" : "failed");
      return say(results ? "No page of the official websites matched this search. Do not guess: say what the sources say, or that you could not find it." : "The search of official websites failed this time. Answer from the sources you have, and say that official websites could not be checked now if that matters.");
    }
    counted("searched");
    // Passages are compared in meaning by the embedding model the assistant's search may use (none: by their words).
    const meaning = embeddingScorer(deps.models.searchFor(run.modelAlias).embeddings);
    const found = await officialPassages(results, query, {
      domains,
      signal: run.signal,
      leftOut: await leftOutAddresses(deps.sql, run.tenantId, run.sourceIds),
      ...(deps.read ? { read: deps.read } : {}),
      ...(meaning ? { meaning } : {}),
      onSkip: (url, why) => deps.log.debug?.({ url, why: (why as Error)?.message ?? String(why) }, "official page not read"),
    });
    // A passage given already is the same page's same text, all of it: two passages of a page can start alike (one
    // lead-in carried to two lists).
    const key = (s: SourcePassage) => `${s.url ?? s.documentId}\n${s.heading ?? ""}\n${s.content}`;
    const given = new Set(run.sources.map(key));
    const fresh: SourcePassage[] = [];
    for (const f of found) {
      const k = key(f);
      if (given.has(k) || run.sources.length + fresh.length >= max) continue;
      given.add(k);
      fresh.push({ ...f, index: run.sources.length + fresh.length + 1 });
    }
    if (!fresh.length)
      return say(found.length ? "No new passages (already given as sources)." : "Pages were found, but none could be read or none is about this question. Do not guess from their titles.");
    run.sources.push(...fresh);
    await run.onFresh?.(fresh);
    return say(`${sourcesBlock(fresh, run.now)}\n${officialNote(run.language, run.sector)}`);
  };
}
