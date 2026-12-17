/**
 * Whole pages of an assistant's own sources, for `read_source_page` (runs/pageTools.ts): when the passages a search returns
 * are a slice of a longer page (a listing, a long table, fees), the model reads the page itself. Only indexed documents
 * of the assistant's sources, only the passages the caller may read (`access`), as for the search: an address or a
 * source number only selects one of them, and nothing is ever fetched from the network.
 */
import type { Sql } from "../db/pool.js";
import type { SourcePassage } from "../models/types.js";

/** Characters of one part of a page given to the model: a long table or listing fits in one, a whole manual does not. */
export const PAGE_TEXT_MAX = 16_000;
/** Parts of pages the model may open for one answer. */
export const PAGES_PER_ANSWER = 3;

/** Who reads, and in which sources: the same scope as the search (knowledge/retrieve.ts). */
export interface PageScope {
  tenantId: string;
  sourceIds: string[];
  access: string[];
}

/** Which page: by its address, or by the document of a source the model was given. */
export type PageRef = { url: string } | { documentId: string };

export interface IndexedPage {
  documentId: string;
  sourceId: string;
  title: string;
  url: string | null;
  /** The text of the part asked for (the page's passages in order, each section's heading once). */
  text: string;
  /** The part given (from 1) and how many the page has at PAGE_TEXT_MAX characters each. */
  part: number;
  parts: number;
  published: string | null;
  modified: string | null;
  /** The event's days, when the page is an event (as its passages carry them). */
  eventStart: string | null;
  eventEnd: string | null;
}

/** Query parameters that only track a visit: an address with them is the page without them. */
const TRACKING = /^(utm_[a-z]+|fbclid|gclid|dclid|msclkid|mc_cid|mc_eid|_ga|_gl|ref)$/i;

/**
 * The forms one address can be stored under, the closest first: as written and as given without its fragment, then
 * without the query parameters that only track a visit (utm_…, fbclid), each with and without a trailing slash and with
 * its path decoded. Other parameters stay: on many portals "?id=55" is the page. Null for an address that is not http(s).
 */
export function addressForms(raw: string): string[] | null {
  let u: URL;
  try {
    u = new URL(raw.trim());
  } catch {
    return null;
  }
  if (u.protocol !== "http:" && u.protocol !== "https:") return null;
  u.hash = "";
  const given = u.href;
  for (const k of [...u.searchParams.keys()]) if (TRACKING.test(k)) u.searchParams.delete(k);
  // As written too (without its fragment): a source may store an address in a form the parser would rewrite.
  const forms = new Set<string>([raw.trim().split("#")[0]!]);
  const otherSlash = (href: string) => {
    const v = new URL(href);
    if (v.pathname === "/") return v.href;
    v.pathname = v.pathname.endsWith("/") ? v.pathname.slice(0, -1) : `${v.pathname}/`;
    return v.href;
  };
  for (const href of [given, u.href]) {
    for (const s of [href, otherSlash(href)]) {
      forms.add(s);
      // Decoded too ("%2C" as ","; "%C3%A0" as "à"): a crawler and a browser can write the same address either way.
      for (const decode of [decodeURI, decodeURIComponent]) {
        try {
          forms.add(decode(s));
        } catch {
          /* a malformed escape: the encoded form only */
        }
      }
    }
  }
  return [...forms].filter((s) => s.length <= 2048);
}

type DocRow = { id: string; source_id: string; title: string; url: string | null; published_at: string | null; modified_at: string | null; event_start: string | null; event_end: string | null };

/**
 * The indexed page in the assistant's sources, the part asked for (from 1); null when there is none the caller may
 * read. By address the closest form wins (see addressForms), then, of documents of two sources at one address (an
 * API item and the crawled page), the one with more text. A part past the last gives `text` "" with `parts`.
 */
export async function indexedPage(sql: Sql, scope: PageScope, ref: PageRef, opts: { part?: number; max?: number } = {}): Promise<IndexedPage | null> {
  if (scope.sourceIds.length === 0 || scope.access.length === 0) return null;
  const max = opts.max ?? PAGE_TEXT_MAX;
  // A page counts only with a passage the caller may read, as in the search.
  const readable = sql`EXISTS (SELECT 1 FROM chunks c WHERE c.document_id = d.id AND c.access && ${scope.access})`;
  let docs: DocRow[];
  if ("url" in ref) {
    const forms = addressForms(ref.url);
    if (!forms?.length) return null;
    docs = await sql<DocRow[]>`
      SELECT d.id, d.source_id, d.title, d.url, d.published_at, d.modified_at, d.event_start::text AS event_start, d.event_end::text AS event_end FROM documents d
      WHERE d.tenant_id = ${scope.tenantId} AND d.source_id = ANY(${scope.sourceIds}) AND d.url = ANY(${forms}) AND ${readable}
      ORDER BY array_position(${forms}::text[], d.url),
        (SELECT sum(length(c.content)) FROM chunks c WHERE c.document_id = d.id AND c.access && ${scope.access}) DESC NULLS LAST, d.updated_at DESC, d.id
      LIMIT 1`;
  } else {
    docs = await sql<DocRow[]>`
      SELECT d.id, d.source_id, d.title, d.url, d.published_at, d.modified_at, d.event_start::text AS event_start, d.event_end::text AS event_end FROM documents d
      WHERE d.tenant_id = ${scope.tenantId} AND d.source_id = ANY(${scope.sourceIds}) AND d.id = ${ref.documentId} AND ${readable}`;
  }
  const d = docs[0];
  if (!d) return null;
  const rows = await sql<{ heading: string | null; content: string }[]>`
    SELECT c.heading, c.content FROM chunks c
    WHERE c.document_id = ${d.id} AND c.access && ${scope.access} ORDER BY c.ord`;
  const all = pageParts(rows, max);
  const part = Math.max(1, Math.floor(opts.part ?? 1));
  return {
    documentId: d.id,
    sourceId: d.source_id,
    title: d.title,
    url: d.url,
    text: all[part - 1] ?? "",
    part,
    parts: all.length,
    published: d.published_at,
    modified: d.modified_at,
    eventStart: d.event_start,
    eventEnd: d.event_end,
  };
}

/**
 * A page's passages in order as parts of at most `max` characters, cut between passages (a passage longer than a part
 * is cut inside). A section's heading is written once, where it starts, and again at the top of a part that goes on
 * inside it, so each part reads on its own.
 */
export function pageParts(rows: readonly { heading: string | null; content: string }[], max: number): string[] {
  const parts: string[] = [];
  let text = "";
  let last: string | null = null;
  for (const r of rows) {
    const heading = r.heading?.trim() || null;
    const body = r.content.trim();
    if (!body) continue;
    // The heading on top of a part that goes on inside its section (not when it would fill a good part of it, and never
    // as long as a part: each cut below then takes more text than it adds, so the cutting ends).
    const top = heading && heading.length < max / 4 && heading.length + 4 < max ? `## ${heading}\n` : "";
    let piece = `${heading !== last ? top : ""}${body}\n\n`;
    last = heading;
    if (text && text.length + piece.length > max) {
      parts.push(text.trim());
      text = "";
      piece = `${top}${body}\n\n`;
    }
    text += piece;
    // A passage longer than a part: cut inside it.
    while (text.length > max) {
      parts.push(text.slice(0, max).trim());
      text = `${top}${text.slice(max)}`;
    }
  }
  if (text.trim()) parts.push(text.trim());
  return parts;
}

/** A part of a page as one numbered source (without a heading: the citation shows the page's own title). */
export function pagePassage(page: IndexedPage, index: number): SourcePassage {
  return {
    index,
    documentId: page.documentId,
    sourceId: page.sourceId,
    title: page.title,
    url: page.url,
    heading: null,
    content: page.text,
    published: page.published,
    modified: page.modified,
    ...(page.eventStart ? { eventStart: page.eventStart, eventEnd: page.eventEnd } : {}),
  };
}
