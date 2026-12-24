/**
 * A source's pages as the console shows them (1.0.59): the list with what is left out, the text the assistant has read
 * of one page, and the folders of its site to choose from. Reads only; what changes them is in leftOut.ts.
 */
import type { KnowledgeDocumentText, SourceFolders, SourcePage, SourcePageFilter } from "@m-ai-a/protocol";
import type { Sql } from "../db/pool.js";
import { iso } from "../lib/time.js";
import { countInFolders, hasFolders, holdsStart, inFolder, type LeftOutBy, type SourceCaller, sourceRights, withoutEndSlashes } from "./leftOut.js";
import type { PagesCited } from "./pagesCited.js";

/** Characters of one page's text given at once: a long manual is read from its beginning. */
export const PAGE_READ_MAX = 200_000;

/**
 * A stored passage as a person reads it: a link shows its words, not its address. Addresses hold no spaces, so words in
 * round brackets after square ones stay as written.
 */
export const readableText = (text: string): string => text.replace(/!?\[([^[\]\n]*)\]\((?:[^()\s]|\([^()\s]*\))+\)/g, "$1").trim();

/**
 * A page's passages as its sections: the cuts between passages do not show. Passages under one heading are one section,
 * joined by an empty line (they never overlap), cut at `max` characters in all.
 */
export function sectionsOfPage(rows: readonly { heading: string | null; content: string }[], max = PAGE_READ_MAX): { sections: { heading: string | null; text: string }[]; cut: boolean } {
  const sections: { heading: string | null; text: string }[] = [];
  let left = max;
  for (const r of rows) {
    const heading = r.heading?.trim() || null;
    const text = readableText(r.content);
    if (!text) continue;
    if (left <= 0) return { sections, cut: true };
    const part = text.slice(0, left);
    left -= part.length;
    const last = sections.at(-1);
    if (last && last.heading === heading) last.text += `\n\n${part}`;
    else sections.push({ heading, text: part });
    if (part.length < text.length) return { sections, cut: true };
  }
  return { sections, cut: false };
}

/** Whether a text links to exactly this address: not to a page below it, nor to one whose address starts the same. */
export function linksTo(text: string, url: string): boolean {
  const base = withoutEndSlashes(url);
  if (!base) return false;
  for (let at = text.indexOf(base); at >= 0; at = text.indexOf(base, at + 1)) {
    const rest = text.slice(at + base.length, at + base.length + 200);
    // What ends an address in a text: its end, a space, a bracket, a quote, or the point at the end of a sentence.
    if (/^\/?(?:#[^\s)\]>"']*)?[.,;:!?]*(?:[\s)\]>"'*_]|$)/.test(rest)) return true;
  }
  return false;
}

/**
 * Verified answers that link to a page, in the sources the caller may read: they are the organization's own words and
 * stay in use without it.
 */
async function verifiedAnswersTo(sql: Sql, tenantId: string, url: string | null, who: SourceCaller): Promise<number> {
  const base = withoutEndSlashes(url ?? "");
  if (!base) return 0;
  const rows = await sql<{ source_id: string; answer: string }[]>`
    SELECT source_id, answer FROM verified_answers WHERE tenant_id = ${tenantId} AND position(${base} IN answer) > 0 LIMIT 1000`;
  const linking = rows.filter((r) => linksTo(r.answer, base));
  if (!linking.length) return 0;
  const rights = await sourceRights(sql, tenantId, [...new Set(linking.map((r) => r.source_id))], who);
  return linking.filter((r) => rights.get(r.source_id)?.read).length;
}

/** One page's text and state, for `who` asks. Null: the source has no such document. Whether they may see the source is the caller's check. */
export async function pageText(
  sql: Sql,
  tenantId: string,
  source: { id: string; left_out_folders?: string[] },
  documentId: string,
  who: SourceCaller,
): Promise<Omit<KnowledgeDocumentText, "canChange"> | null> {
  const [d] = await sql<
    { id: string; external_id: string; title: string; url: string | null; updated_at: Date; published_at: string | null; modified_at: string | null; left_out: LeftOutBy | null; moved_from: string | null; by_address: boolean | null }[]
  >`
    SELECT d.id, d.external_id, d.title, d.url, d.updated_at, d.published_at, d.modified_at, d.left_out, m.moved_from, m.by_address
    FROM documents d LEFT JOIN left_out_pages m ON m.source_id = d.source_id AND m.external_id = d.external_id
    WHERE d.tenant_id = ${tenantId} AND d.source_id = ${source.id} AND d.id = ${documentId}`;
  if (!d) return null;
  const rows = await sql<{ heading: string | null; content: string }[]>`SELECT heading, content FROM chunks WHERE document_id = ${d.id} ORDER BY ord`;
  return {
    id: d.id,
    sourceId: source.id,
    externalId: d.external_id,
    title: d.title,
    url: d.url,
    chunkCount: rows.length,
    updatedAt: iso(d.updated_at),
    leftOut: d.left_out,
    ...sectionsOfPage(rows),
    publishedAt: d.published_at,
    modifiedAt: d.modified_at,
    folder: d.left_out === "folder" ? inFolder(source.left_out_folders ?? [])(d.url ?? d.external_id) : null,
    movedFrom: d.moved_from,
    byAddress: d.by_address ?? false,
    verifiedAnswers: await verifiedAnswersTo(sql, tenantId, d.url, who),
  };
}

/** The words of a search as patterns for LIKE, the pattern characters taken literally: small letters, no accents, one kind of apostrophe. */
export const searchWords = (q: string): string[] =>
  q.normalize("NFD").replace(/[\u0300-\u036f]/g, "").toLowerCase().replace(/[\u2018\u2019]/g, "'").split(/\s+/).filter(Boolean).map((w) => `%${w.replace(/[\\%_]/g, (m) => `\\${m}`)}%`);

/** What a search of a page looks at, its title and address, written as searchWords writes the words. */
const searched = (sql: Sql) =>
  sql`translate(lower(regexp_replace(normalize(concat_ws(' ', p.title, p.url, p.external_id), NFD), '[\\u0300-\\u036f]', '', 'g')), '\u2018\u2019', '''''')`;

/**
 * A source's pages by title, those left out that it no longer holds included (their mark waits for the page to come
 * back); one that moved is listed once, at its new address. `q` finds those with every word of it in their title or
 * address. `cited` says how often answers cite each (without it none counts as cited); those cited are listed the most
 * cited first.
 */
export async function listPages(
  sql: Sql,
  tenantId: string,
  source: { id: string; left_out_folders?: string[] },
  o: { show: SourcePageFilter; q?: string | undefined; limit: number; offset: number },
  cited: PagesCited | null = null,
): Promise<{ items: SourcePage[]; total: number; pages: number; leftOut: number }> {
  const words = searchWords(o.q ?? "");
  const all = sql`
    SELECT d.id, d.external_id, d.title, d.url, d.updated_at, d.created_at, d.left_out, m.moved_from, m.by_address
    FROM documents d LEFT JOIN left_out_pages m ON m.source_id = d.source_id AND m.external_id = d.external_id
    WHERE d.tenant_id = ${tenantId} AND d.source_id = ${source.id}
    UNION ALL
    SELECT NULL, m.external_id, m.title, m.url, NULL, NULL, 'page', m.moved_from, m.by_address
    FROM left_out_pages m
    WHERE m.tenant_id = ${tenantId} AND m.source_id = ${source.id}
      AND NOT EXISTS (SELECT 1 FROM documents d WHERE d.source_id = m.source_id AND d.external_id = m.external_id)
      AND NOT EXISTS (SELECT 1 FROM left_out_pages n WHERE n.source_id = m.source_id AND n.moved_from = m.external_id)`;
  const listed = sql`(${all}) p LEFT JOIN unnest(${[...(cited?.pages.keys() ?? [])]}::text[]) WITH ORDINALITY AS c(id, rank) ON c.id = p.id`;
  const shown = {
    all: sql`true`,
    used: sql`p.left_out IS NULL`,
    left_out: sql`p.left_out IS NOT NULL`,
    cited: sql`c.id IS NOT NULL`,
    // Those answers could have used: one left out is out already.
    never_cited: sql`c.id IS NULL AND p.left_out IS NULL`,
  }[o.show];
  const matching = sql`
    ${shown}
    ${words.length ? sql`AND ${searched(sql)} LIKE ALL(${words}::text[])` : sql``}`;
  const [counts] = await sql<{ total: number; pages: number; left_out: number }[]>`
    SELECT count(*) FILTER (WHERE ${matching})::int AS total, count(p.id)::int AS pages, count(*) FILTER (WHERE p.left_out IS NOT NULL)::int AS left_out FROM ${listed}`;
  const rows = await sql<
    { id: string | null; external_id: string; title: string; url: string | null; updated_at: Date | null; created_at: Date | null; left_out: LeftOutBy | null; moved_from: string | null; by_address: boolean | null }[]
  >`
    SELECT p.* FROM ${listed} WHERE ${matching} ORDER BY ${o.show === "cited" ? sql`c.rank,` : sql``} lower(p.title), p.external_id LIMIT ${o.limit} OFFSET ${o.offset}`;
  const folderOf = inFolder(source.left_out_folders ?? []);
  return {
    items: rows.map((r) => {
      const folder = r.left_out ? folderOf(r.url ?? r.external_id) : null;
      const uses = r.id ? cited?.pages.get(r.id) : undefined;
      return {
        id: r.id,
        externalId: r.external_id,
        title: r.title,
        url: r.url,
        updatedAt: r.updated_at ? iso(r.updated_at) : null,
        addedAt: r.created_at ? iso(r.created_at) : null,
        // A page the source no longer holds has only its own mark: its folder says it is out too, when it is.
        leftOut: folder !== null ? ("folder" as const) : r.left_out,
        folder,
        movedFrom: r.moved_from,
        byAddress: r.by_address ?? false,
        citedBy: r.id && cited ? (uses?.citedBy ?? 0) : null,
        lastCitedAt: uses?.lastCitedAt ?? null,
      };
    }),
    total: counts?.total ?? 0,
    pages: counts?.pages ?? 0,
    leftOut: counts?.left_out ?? 0,
  };
}

/** Folders listed to choose from, and the share of all pages above which a folder is opened into the ones inside it. */
const SECTIONS_MAX = 40;
const SECTION_OPENED = 0.6;

/**
 * The folders of a site's pages worth choosing from, the largest first: those at the top of the site, and instead of one
 * that holds most of the site (`/it/`) the ones inside it. A folder of a single page is that page.
 */
export function sectionsOfSite(addresses: readonly string[]): { folder: string; pages: number }[] {
  const pages = new Map<string, number>();
  const children = new Map<string, Set<string>>();
  let total = 0;
  for (const a of addresses) {
    let path: string;
    try {
      path = decodeURIComponent(new URL(a).pathname);
    } catch {
      continue;
    }
    total++;
    let folder = "/";
    for (const part of path.split("/").filter(Boolean).slice(0, 6)) {
      const inside = `${folder}${part}/`;
      pages.set(inside, (pages.get(inside) ?? 0) + 1);
      children.set(folder, (children.get(folder) ?? new Set()).add(inside));
      folder = inside;
    }
  }
  const open = (folder: string): string[] =>
    [...(children.get(folder) ?? [])]
      .filter((f) => pages.get(f)! > 1)
      .flatMap((f) => {
        const inside = pages.get(f)! > total * SECTION_OPENED ? open(f) : [];
        return inside.length ? inside : [f];
      });
  return open("/")
    .map((folder) => ({ folder, pages: pages.get(folder)! }))
    .sort((a, b) => b.pages - a.pages || (a.folder < b.folder ? -1 : 1))
    .slice(0, SECTIONS_MAX);
}

/** The folders of a source's site: those left out, and those its other pages are in. */
export async function foldersOf(sql: Sql, tenantId: string, source: { id: string; type: string; url: string | null; left_out_folders?: string[] }): Promise<SourceFolders> {
  if (!hasFolders(source.type)) return { leftOut: [], sections: [] };
  const docs = await sql<{ address: string }[]>`SELECT coalesce(url, external_id) AS address FROM documents WHERE tenant_id = ${tenantId} AND source_id = ${source.id}`;
  const marks = await sql<{ address: string }[]>`SELECT coalesce(url, external_id) AS address FROM left_out_pages WHERE tenant_id = ${tenantId} AND source_id = ${source.id}`;
  const folders = [...(source.left_out_folders ?? [])].sort((a, b) => (a < b ? -1 : 1));
  const out = inFolder(folders);
  const [pages, oneByOne] = [docs, marks].map((rows) => countInFolders(folders, rows.map((r) => r.address)));
  return {
    leftOut: folders.map((folder, i) => ({ folder, pages: pages![i]!, oneByOne: oneByOne![i]! })),
    sections: sectionsOfSite(docs.map((d) => d.address).filter((a) => out(a) === null)).filter((s) => !holdsStart(s.folder, source)),
  };
}
