/**
 * Whole pages of an assistant's own sources, by address: the page the visitor is looking at (its address comes with the
 * question), and a page the model opens when the passages a search returns are a slice of a longer page (a listing, a
 * long table). Only indexed documents of the assistant's sources, only passages the caller may read (`access`), so a
 * page is never fetched from the browser or from an address the widget sends: the address only selects one of them.
 */
import type { Sql } from "../db/pool.js";
import type { SourcePassage } from "../models/types.js";

/** Characters of one page given to the model: a long table or listing fits, a whole manual does not. */
export const PAGE_TEXT_MAX = 16_000;
/** Pages the model may open for one answer. */
export const PAGES_PER_ANSWER = 3;
/** Characters of the visitor's own page when it is given whole (see runs/pageTools.ts, visitorPageUse). */
export const VISITOR_PAGE_MAX = 6_000;
/** Section headings of a page's outline. */
export const OUTLINE_MAX = 30;

export interface PageScope {
  tenantId: string;
  sourceIds: string[];
  access: string[];
}

export interface IndexedPage {
  documentId: string;
  title: string;
  url: string;
  text: string;
  truncated: boolean;
  /** The page's section headings in order, each once (of the whole page, also when its text is cut). */
  outline: string[];
  published: string | null;
  modified: string | null;
  /** The event's days, when the page is an event (as its passages carry them). */
  eventStart: string | null;
  eventEnd: string | null;
}

/** Query parameters that only track a visit: an address with them is the page without them. */
const TRACKING = /^(utm_[a-z]+|fbclid|gclid|dclid|msclkid|mc_cid|mc_eid|_ga|_gl|ref)$/i;

/**
 * The forms one address is stored under, the closest first: as given without its fragment, then without the query
 * parameters that only track a visit (utm_…, fbclid), each with and without a trailing slash and with its path
 * decoded. Other parameters stay: on many portals "?id=55" is the page. Null for an address that is not http(s).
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
  const forms = new Set<string>();
  for (const href of [given, u.href]) {
    const withoutSlash = (x: URL) => {
      const v = new URL(x.href);
      if (v.pathname === "/") return v.href;
      v.pathname = v.pathname.endsWith("/") ? v.pathname.slice(0, -1) : `${v.pathname}/`;
      return v.href;
    };
    for (const s of [href, withoutSlash(new URL(href))]) {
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

/**
 * The indexed page at `url` in the assistant's sources, its readable passages in order; null when there is none.
 * The closest form of the address wins. `withoutQuery`: an address given without a query may have lost it (the
 * widget's page context sends origin and path only), so when pages of the sources differ only by their query at that
 * path ("index.php?id=55"), which one the visitor is on is not known, and none is returned.
 */
export async function indexedPage(sql: Sql, scope: PageScope, url: string, max = PAGE_TEXT_MAX, opts: { withoutQuery?: boolean } = {}): Promise<IndexedPage | null> {
  const forms = addressForms(url);
  if (!forms || scope.sourceIds.length === 0 || scope.access.length === 0) return null;
  const docs = await sql<{ id: string; title: string; url: string; published_at: string | null; modified_at: string | null; event_start: string | null; event_end: string | null }[]>`
    SELECT d.id, d.title, d.url, d.published_at, d.modified_at, d.event_start::text AS event_start, d.event_end::text AS event_end FROM documents d
    WHERE d.tenant_id = ${scope.tenantId} AND d.source_id = ANY(${scope.sourceIds}) AND d.url = ANY(${forms})
      AND EXISTS (SELECT 1 FROM chunks c WHERE c.document_id = d.id AND c.access && ${scope.access})
    ORDER BY array_position(${forms}::text[], d.url), d.updated_at DESC, d.id LIMIT 1`;
  const d = docs[0];
  if (!d) return null;
  if (opts.withoutQuery && !url.includes("?")) {
    const path = d.url.split(/[?#]/)[0]!.replace(/\/$/, "");
    const [other] = await sql<{ n: number }[]>`
      SELECT 1 AS n FROM documents o
      WHERE o.tenant_id = ${scope.tenantId} AND o.source_id = ANY(${scope.sourceIds}) AND o.id <> ${d.id}
        AND (left(o.url, ${path.length + 1}) = ${`${path}?`} OR left(o.url, ${path.length + 2}) = ${`${path}/?`})
      LIMIT 1`;
    if (other) return null;
  }
  const parts = await sql<{ heading: string | null; content: string }[]>`
    SELECT c.heading, c.content FROM chunks c
    WHERE c.document_id = ${d.id} AND c.access && ${scope.access} ORDER BY c.ord`;
  let text = "";
  let last: string | null = null;
  let truncated = false;
  const outline: string[] = [];
  for (const p of parts) {
    const heading = p.heading?.trim() || null;
    if (heading && !outline.includes(heading) && outline.length < OUTLINE_MAX) outline.push(heading);
    if (truncated) continue;
    // A heading once, where its section starts.
    const piece = `${heading && heading !== last ? `## ${heading}\n` : ""}${p.content}\n\n`;
    last = heading;
    if (text.length + piece.length > max) {
      text += piece.slice(0, Math.max(0, max - text.length));
      truncated = true;
      continue;
    }
    text += piece;
  }
  return {
    documentId: d.id,
    title: d.title,
    url: d.url,
    text: text.trim(),
    truncated,
    outline,
    published: d.published_at,
    modified: d.modified_at,
    eventStart: d.event_start,
    eventEnd: d.event_end,
  };
}

/** A page as one numbered source (without a heading: the citation shows the page's own title). */
export function pagePassage(page: IndexedPage, index: number): SourcePassage {
  return {
    index,
    documentId: page.documentId,
    title: page.title,
    url: page.url,
    heading: null,
    content: page.truncated ? `${page.text}\n…` : page.text,
    published: page.published,
    modified: page.modified,
    ...(page.eventStart ? { eventStart: page.eventStart, eventEnd: page.eventEnd } : {}),
  };
}
