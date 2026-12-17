/**
 * The coverage check of a new site: each section of each site read (POST /v1/admin/sources/site-proposals) against the
 * organisation's sources, so that the sections no source holds or reads show on the first day («these sections of
 * your site are not among the sources»). It reads the stored readings and the documents' addresses; it never calls the
 * site or a model.
 */
import type { SectionCoverage, SiteCoverage, SiteCoverageOfSite, SiteRead, SiteSection } from "@m-ai-a/protocol";
import type { Sql } from "../../db/pool.js";
import { crawlScope } from "../crawl.js";
import { GENERATED_PREFIX } from "./listDocument.js";
import { siteReads } from "./store.js";
import { hostOf, pathKey, sectionFinder, siteHost, under } from "./sections.js";

/** Groups of documents (a source and the start of an address) read at most per organisation (the rest is not counted). */
const MAX_GROUPS = 100_000;
/** Path segments an address is cut to at most when documents are counted. */
const MAX_DEPTH = 8;

/** A source as the check reads it. */
export interface CoverageSource {
  id: string;
  type: string;
  url: string | null;
  status: string;
  lastIngestedAt: Date | null;
}

/** Documents of a source at an address, or under it when the address was cut (`count` of them; 1 when absent). */
export interface CoverageDocument {
  sourceId: string;
  url: string;
  count?: number;
}

/** Whether a source that has not finished its first read will read a section's pages. */
function willRead(src: CoverageSource, section: SiteSection, site: string): boolean {
  if (!src.url || src.lastIngestedAt || (src.status !== "queued" && src.status !== "running")) return false;
  const host = hostOf(src.url);
  const own = section.otherSite ? hostOf(section.url) : site;
  if (host !== own) return false;
  if (src.type === "sitemap") return !section.otherSite;
  if (src.type === "url") return pathKey(src.url) === section.key;
  if (src.type !== "website") return false;
  try {
    const prefix = crawlScope(src.url).prefix.replace(/\/+$/, "").toLowerCase() || "/";
    return under(section.key, prefix);
  } catch {
    return false;
  }
}

/** One site's sections against the sources and their documents. Pure. */
export function coverageOf(read: SiteRead, sources: readonly CoverageSource[], documents: readonly CoverageDocument[]): SiteCoverageOfSite {
  const site = siteHost(new URL(read.origin).host);
  const find = sectionFinder(read.sections, site);
  const held = new Map<SiteSection, { documents: number; sourceIds: Set<string> }>();
  for (const d of documents) {
    const s = find(d.url);
    if (!s) continue;
    const h = held.get(s) ?? { documents: 0, sourceIds: new Set<string>() };
    h.documents += d.count ?? 1;
    h.sourceIds.add(d.sourceId);
    held.set(s, h);
  }
  const sections: SectionCoverage[] = read.sections.map((s) => {
    const h = held.get(s);
    if (h) {
      const partial = s.pages !== null && s.pages > 0 && h.documents < s.pages / 2;
      return { ...s, state: partial ? "partial" : "covered", documents: h.documents, sourceIds: [...h.sourceIds].sort() };
    }
    const waiting = sources.filter((src) => willRead(src, s, site)).map((src) => src.id);
    return { ...s, state: waiting.length ? "waiting" : "missing", documents: 0, sourceIds: waiting.sort() };
  });
  return { origin: read.origin, name: read.name, readAt: read.readAt, sections, missing: sections.filter((s) => s.state === "missing").length };
}

/** What the coverage of an organisation's sites is computed from: its sites as read and its documents' addresses. */
export interface CoverageInputs {
  reads: SiteRead[];
  sources: CoverageSource[];
  documents: CoverageDocument[];
}

/** Path segments of the deepest section key: addresses are counted cut to that depth, which keeps them under the same sections. */
const depthOf = (reads: readonly SiteRead[]): number =>
  Math.min(MAX_DEPTH, Math.max(1, ...reads.flatMap((r) => r.sections.map((s) => s.key.split("/").filter(Boolean).length))));

/**
 * Loads them; null when no site was read (nothing to check). The documents are counted in the database by source and
 * by the start of their address, so that a source of many thousands of pages is a few hundred rows.
 */
export async function coverageInputs(sql: Sql, tenantId: string, opts: { origin?: string } = {}): Promise<CoverageInputs | null> {
  const reads = (await siteReads(sql, tenantId)).filter((r) => !opts.origin || r.origin === opts.origin);
  if (!reads.length) return null;
  const cut = `^([a-zA-Z][a-zA-Z0-9+.-]*://[^/?#]+(?:/[^/?#]*){0,${depthOf(reads)}})`;
  const [sources, documents] = await Promise.all([
    sql<{ id: string; type: string; url: string | null; status: string; last_ingested_at: Date | null }[]>`
      SELECT id, type, url, status, last_ingested_at FROM knowledge_sources WHERE tenant_id = ${tenantId} AND type NOT IN ('answers', 'suggestions')`,
    sql<{ source_id: string; url: string | null; n: number }[]>`
      SELECT source_id, substring(url from ${cut}) AS url, count(*)::int AS n FROM documents
      WHERE tenant_id = ${tenantId} AND url IS NOT NULL AND left(external_id, ${GENERATED_PREFIX.length}) <> ${GENERATED_PREFIX}
      GROUP BY 1, 2 LIMIT ${MAX_GROUPS}`,
  ]);
  return {
    reads,
    sources: sources.map((r) => ({ id: r.id, type: r.type, url: r.url, status: r.status, lastIngestedAt: r.last_ingested_at })),
    documents: documents.flatMap((d) => (d.url ? [{ sourceId: d.source_id, url: d.url, count: d.n }] : [])),
  };
}

/** The coverage of the sites by some of the sources (an assistant's), or by all of them. Pure. */
export function coverageBy(inputs: CoverageInputs, sourceIds?: readonly string[]): SiteCoverage {
  const only = sourceIds ? new Set(sourceIds) : null;
  const sources = only ? inputs.sources.filter((x) => only.has(x.id)) : inputs.sources;
  const documents = only ? inputs.documents.filter((x) => only.has(x.sourceId)) : inputs.documents;
  return { sites: inputs.reads.map((r) => coverageOf(r, sources, documents)) };
}

/** The coverage of the organisation's sites (`origin`: only that one) by all its sources. */
export async function siteCoverage(sql: Sql, tenantId: string, opts: { origin?: string } = {}): Promise<SiteCoverage> {
  const inputs = await coverageInputs(sql, tenantId, opts);
  return inputs ? coverageBy(inputs) : { sites: [] };
}

/**
 * The sites a widget's visitors are on, among those read: those whose host an allowed website names (a wildcard
 * `https://*.example.org` names its subdomains), or every one read when none is named (a channel, or a site not read).
 */
export function widgetSites(reads: readonly SiteRead[], allowedOrigins: readonly string[]): SiteRead[] {
  const names = allowedOrigins.flatMap((o) => {
    const m = /^[a-z][a-z0-9+.-]*:\/\/(\*\.)?([^/:]+)/i.exec(o);
    return m ? [{ wildcard: !!m[1], host: siteHost(m[2]!) }] : [];
  });
  const named = reads.filter((r) => {
    const host = siteHost(new URL(r.origin).hostname);
    return names.some((n) => host === n.host || (n.wildcard && host.endsWith(`.${n.host}`)));
  });
  return named.length ? named : [...reads];
}

/** A site's sections as the readiness check reads them for one widget (readiness/checks.ts ReadinessSiteSections). */
export interface SiteSectionsFound {
  origin: string;
  name: string | null;
  sections: number;
  missing: { key: string; label: string; url: string }[];
}

/** The sections of the widget's sites that none of the assistant's sources holds or reads. Pure. */
export function missingSections(inputs: CoverageInputs, sourceIds: readonly string[], allowedOrigins: readonly string[]): SiteSectionsFound[] {
  const reads = widgetSites(inputs.reads, allowedOrigins);
  return coverageBy({ ...inputs, reads }, sourceIds).sites.map((s) => ({
    origin: s.origin,
    name: s.name,
    sections: s.sections.length,
    missing: s.sections.filter((x) => x.state === "missing").map((x) => ({ key: x.key, label: x.label, url: x.url })),
  }));
}
