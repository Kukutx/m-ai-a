/**
 * A source's generated list of its pages: one more document of the source, with the title and address of each page,
 * grouped by the site's sections, so that a question asking for a whole list («che uffici ci sono?», «all services»)
 * finds one passage that lists them and can read the rest of the document, where search alone gives a few pages.
 * Kept for the sources where it is on (POST /v1/admin/sources/{id}/list-document), made again after their reads.
 *
 * Generated documents have an external id that starts with GENERATED_PREFIX: a sync leaves them out of what it
 * removes and of the counts of a shorter list (ingest.ts).
 */
import { LIST_DOCUMENT_MAX, type ListDocumentView, type SiteSection } from "@m-ai-a/protocol";
import type { Sql } from "../../db/pool.js";
import { getSource, type SourceRow } from "../../db/store.js";
import { upsertDocument, type IngestDeps } from "../ingest.js";
import { listDocumentOn, organizationFacts, siteReads } from "./store.js";
import { hostOf, sectionFinder, siteHost } from "./sections.js";

type Tx = Sql | import("postgres").TransactionSql<{}>;

/** The start of the external id of a document the server makes itself (not a page of the source). */
export const GENERATED_PREFIX = "m-ai-a:";
/** The external id of a source's list of pages. */
export const LIST_EXTERNAL_ID = `${GENERATED_PREFIX}list`;
/** Whether a document is one the server made (a list, the organisation's facts), not one of the source's own. */
export const isGeneratedDocument = (externalId: string): boolean => externalId.startsWith(GENERATED_PREFIX);

/** The source types a list is made for: those whose documents are pages with addresses. */
export const LISTED_TYPES: readonly SourceRow["type"][] = ["sitemap", "website", "api", "manual"];
/** At most this many pages of one section are listed. */
const SECTION_MAX = 300;
/** With at least this share of its pages dated, a section is listed newest first; otherwise by title. */
const DATED_SHARE = 0.8;

interface Page {
  title: string;
  url: string | null;
  published: Date | null;
}

/** The words of the list, by language; English for the others (the assistant answers in the visitor's language). */
interface ListWords {
  title: (source: string) => string;
  all: (n: number, source: string) => string;
  some: (shown: number, n: number, source: string) => string;
  newest: string;
  byTitle: string;
  more: (n: number) => string;
  other: string;
}

const WORDS: Record<string, ListWords> = {
  en: {
    title: (s) => `List of pages: ${s}`,
    all: (n, s) => `All ${n} pages of «${s}», each with its address.`,
    some: (shown, n, s) => `${shown} of the ${n} pages of «${s}», each with its address`,
    newest: "newest first",
    byTitle: "by title",
    more: (n) => `…and ${n} more pages.`,
    other: "Other pages",
  },
  it: {
    title: (s) => `Elenco delle pagine: ${s}`,
    all: (n, s) => `Tutte le ${n} pagine di «${s}», ciascuna con il suo indirizzo.`,
    some: (shown, n, s) => `${shown} delle ${n} pagine di «${s}», ciascuna con il suo indirizzo`,
    newest: "dalle più recenti",
    byTitle: "in ordine di titolo",
    more: (n) => `…e altre ${n} pagine.`,
    other: "Altre pagine",
  },
  de: {
    title: (s) => `Liste der Seiten: ${s}`,
    all: (n, s) => `Alle ${n} Seiten von «${s}», jede mit ihrer Adresse.`,
    some: (shown, n, s) => `${shown} der ${n} Seiten von «${s}», jede mit ihrer Adresse`,
    newest: "die neuesten zuerst",
    byTitle: "nach Titel",
    more: (n) => `…und ${n} weitere Seiten.`,
    other: "Weitere Seiten",
  },
  fr: {
    title: (s) => `Liste des pages : ${s}`,
    all: (n, s) => `Les ${n} pages de «${s}», chacune avec son adresse.`,
    some: (shown, n, s) => `${shown} des ${n} pages de «${s}», chacune avec son adresse`,
    newest: "les plus récentes d'abord",
    byTitle: "par titre",
    more: (n) => `…et ${n} autres pages.`,
    other: "Autres pages",
  },
  es: {
    title: (s) => `Lista de páginas: ${s}`,
    all: (n, s) => `Las ${n} páginas de «${s}», cada una con su dirección.`,
    some: (shown, n, s) => `${shown} de las ${n} páginas de «${s}», cada una con su dirección`,
    newest: "las más recientes primero",
    byTitle: "por título",
    more: (n) => `…y ${n} páginas más.`,
    other: "Otras páginas",
  },
  sl: {
    title: (s) => `Seznam strani: ${s}`,
    all: (n, s) => `Vseh ${n} strani vira «${s}», vsaka s svojim naslovom.`,
    some: (shown, n, s) => `${shown} od ${n} strani vira «${s}», vsaka s svojim naslovom`,
    newest: "najnovejše najprej",
    byTitle: "po naslovu",
    more: (n) => `…in še ${n} strani.`,
    other: "Druge strani",
  },
};

export const listWords = (language: string): ListWords => WORDS[language] ?? WORDS.en!;

/** A title as a link's text: one line, no brackets that would end it. */
const linkText = (title: string): string => title.replace(/[[\]]/g, "").replace(/\s+/g, " ").trim() || "—";
/** An address as a link's target: spaces and parentheses escaped. */
const linkTarget = (url: string): string => url.replace(/ /g, "%20").replace(/\(/g, "%28").replace(/\)/g, "%29");
const line = (p: Page): string => (p.url ? `- [${linkText(p.title)}](${linkTarget(p.url)})` : `- ${linkText(p.title)}`);

/** A group's pages in their order (newest first when most are dated, else by title), at most `max`. */
function ordered(pages: Page[], language: string, max: number): { pages: Page[]; newest: boolean } {
  const dated = pages.filter((p) => p.published).length;
  const newest = pages.length > 0 && dated / pages.length >= DATED_SHARE;
  const collator = new Intl.Collator(language, { sensitivity: "base", numeric: true });
  const sorted = [...pages].sort((a, b) =>
    newest ? (b.published?.getTime() ?? 0) - (a.published?.getTime() ?? 0) || collator.compare(a.title, b.title) : collator.compare(a.title, b.title) || ((a.url ?? "") < (b.url ?? "") ? -1 : 1),
  );
  return { pages: sorted.slice(0, max), newest };
}

/**
 * The list's text: a title, one line on what it holds, then the pages, under one heading per section when the site's
 * sections are known (in the site's order, the pages of no section last). Pure.
 */
export function listText(sourceName: string, pages: Page[], sections: readonly SiteSection[], site: string | null, language: string): { title: string; content: string; listed: number } {
  const w = listWords(language);
  const find = site ? sectionFinder(sections, site) : () => null;
  const groups = new Map<SiteSection | null, Page[]>();
  for (const p of pages) {
    const s = p.url ? find(p.url) : null;
    const group = groups.get(s);
    if (group) group.push(p);
    else groups.set(s, [p]);
  }
  const order = [...sections.filter((s) => groups.has(s)), ...(groups.has(null) ? [null] : [])];
  const grouped = order.length > 1 || (order.length === 1 && order[0] !== null);
  const body: string[] = [];
  let listed = 0;
  let allNewest = true;
  for (const s of order) {
    const list = groups.get(s)!;
    const room = Math.max(0, Math.min(SECTION_MAX, LIST_DOCUMENT_MAX - listed));
    const { pages: shown, newest } = ordered(list, language, room);
    allNewest &&= newest;
    if (!shown.length) continue;
    listed += shown.length;
    if (grouped) body.push("", `## ${s ? s.label : w.other} (${list.length})`, "");
    body.push(...shown.map(line));
    if (shown.length < list.length) body.push(w.more(list.length - shown.length));
  }
  const intro = listed === pages.length ? w.all(pages.length, sourceName) : `${w.some(listed, pages.length, sourceName)} (${allNewest ? w.newest : w.byTitle}).`;
  const title = w.title(sourceName);
  return { title, content: [`# ${title}`, "", intro, ...body].join("\n"), listed };
}

/** The language the list is written in: the organisation's facts', else that of an assistant that searches the source, else English. */
async function listLanguage(sql: Tx, tenantId: string, sourceId: string): Promise<string> {
  const facts = await organizationFacts(sql, tenantId);
  if (facts?.facts) return facts.facts.language;
  const [a] = await sql<{ main_language: string | null }[]>`
    SELECT main_language FROM assistants WHERE tenant_id = ${tenantId} AND ${sourceId} = ANY(source_ids) AND main_language IS NOT NULL ORDER BY created_at LIMIT 1`;
  return a?.main_language ?? "en";
}

/** The source's own pages (generated documents aside). */
async function sourcePages(sql: Tx, tenantId: string, sourceId: string): Promise<Page[]> {
  const rows = await sql<{ title: string; url: string | null; published_at: string | null }[]>`
    SELECT title, url, published_at FROM documents
    WHERE tenant_id = ${tenantId} AND source_id = ${sourceId} AND left(external_id, ${GENERATED_PREFIX.length}) <> ${GENERATED_PREFIX}`;
  return rows.map((r) => {
    const published = r.published_at ? new Date(r.published_at) : null;
    return { title: r.title, url: r.url, published: published && !Number.isNaN(published.getTime()) ? published : null };
  });
}

async function listDocumentId(sql: Tx, tenantId: string, sourceId: string): Promise<string | null> {
  const [row] = await sql<{ id: string }[]>`SELECT id FROM documents WHERE tenant_id = ${tenantId} AND source_id = ${sourceId} AND external_id = ${LIST_EXTERNAL_ID}`;
  return row?.id ?? null;
}

/** What the source's list holds now: whether it is on, the source's pages, and its text when there is one to keep. */
async function plannedList(sql: Tx, tenantId: string, source: SourceRow): Promise<{ on: boolean; pages: number; text: ReturnType<typeof listText> | null }> {
  const on = (await listDocumentOn(sql, tenantId, source.id)) === true && LISTED_TYPES.includes(source.type);
  const pages = await sourcePages(sql, tenantId, source.id);
  if (!on || !pages.length) return { on, pages: pages.length, text: null };
  const language = await listLanguage(sql, tenantId, source.id);
  const hosts = new Set(pages.map((p) => (p.url ? hostOf(p.url) : null)).filter((h): h is string => !!h));
  // The site the pages are on, when it was read: its sections group the list.
  const read = (await siteReads(sql, tenantId)).find((s) => hosts.has(siteHost(new URL(s.origin).host)));
  return { on, pages: pages.length, text: listText(source.name, pages, read?.sections ?? [], read ? siteHost(new URL(read.origin).host) : null, language) };
}

/** The list's state as the API shows it, without making it again. Null when there is no such source. */
export async function listDocumentView(sql: Tx, tenantId: string, sourceId: string): Promise<ListDocumentView | null> {
  const source = await getSource(sql, tenantId, sourceId);
  if (!source) return null;
  const plan = await plannedList(sql, tenantId, source);
  const documentId = plan.text ? await listDocumentId(sql, tenantId, sourceId) : null;
  return { sourceId, on: plan.on, documentId, listed: documentId ? plan.text!.listed : 0, pages: plan.pages };
}

/**
 * Makes the source's list again, or removes it: while the list is on and the source has pages, its document holds them
 * (unchanged pages change nothing: the same text is not split or embedded again); otherwise there is none. Called
 * after a source's read and when the list is turned on or off. Null when there is no such source.
 */
export async function refreshListDocument(deps: IngestDeps, tenantId: string, sourceId: string): Promise<ListDocumentView | null> {
  const source = await getSource(deps.sql, tenantId, sourceId);
  if (!source) return null;
  const plan = await plannedList(deps.sql, tenantId, source);
  if (!plan.text) {
    await deps.sql`DELETE FROM documents WHERE tenant_id = ${tenantId} AND source_id = ${sourceId} AND external_id = ${LIST_EXTERNAL_ID}`;
    return { sourceId, on: plan.on, documentId: null, listed: 0, pages: plan.pages };
  }
  const doc = await upsertDocument(deps, source, { externalId: LIST_EXTERNAL_ID, title: plan.text.title, url: null, content: plan.text.content });
  return { sourceId, on: plan.on, documentId: doc.id, listed: plan.text.listed, pages: plan.pages };
}
