/**
 * The sources proposed for a site just read, for a person to tick and confirm:
 * - the whole site in one source: its sitemap, else a crawl from its home page; ticked, with a list of its pages;
 * - each section the whole-site source would not read (none of its pages in the sitemap, or on another site) as a
 *   source of its own, ticked;
 * - each section the whole-site source reads, whose pages all sit in its folder, as an alternative source of its own,
 *   unticked (two sources would hold the same pages);
 * - sections where a wrong answer costs most (the profile's unticked kinds) never ticked;
 * - nothing ticked that a source of the organisation already reads.
 * Pure: the reading (readSite.ts) and the organisation's sources come in.
 */
import { SOURCE_MAX_PAGES, type SiteRead, type SiteSection, type SourceProposal } from "@m-ai-a/protocol";
import { crawlScope } from "../crawl.js";
import type { SiteProfile } from "./profile.js";
import { belongsUnder, hostOf, pathKey, siteHost, under } from "./sections.js";

export interface ExistingSource {
  id: string;
  type: string;
  url: string | null;
}

/** A crawl of the whole site without a sitemap reads at most this many pages, unless the person says otherwise. */
export const WHOLE_SITE_CRAWL_PAGES = 1000;

/** The page limit for `pages` pages, with room to grow, within the product's limits. */
const pageLimit = (pages: number, least: number): number => Math.min(SOURCE_MAX_PAGES, Math.max(least, Math.ceil(pages)));

/**
 * The folder of a section's first page, as a crawl's start address (a crawl stays under its start address's folder):
 * `https://x/servizi` gives `https://x/servizi/`. Its own case is kept.
 */
export function folderUrl(url: string): string {
  const u = new URL(url);
  u.pathname = `${u.pathname.replace(/\/index\.(?:html?|php|aspx?)$/i, "").replace(/\/+$/, "")}/`;
  u.search = "";
  u.hash = "";
  return u.toString();
}

/** An address as two sources are compared: host without `www.`, path without a final slash, any case; no query. */
function sameAddress(a: string, b: string): boolean {
  return hostOf(a) === hostOf(b) && pathKey(a) === pathKey(b);
}

/** Whether an existing source already reads what a proposal would. */
function readsAlready(e: ExistingSource, p: SourceProposal, site: string): boolean {
  if (!e.url) return false;
  if (p.section === null) {
    // The whole site: a sitemap of the site, or a crawl of the site from its root.
    if (hostOf(e.url) !== site) return false;
    if (e.type === "sitemap") return true;
    try {
      return e.type === "website" && crawlScope(e.url).prefix === "/";
    } catch {
      return false;
    }
  }
  return e.type === p.type && sameAddress(e.url, p.url);
}

export function proposeSources(site: SiteRead, urls: readonly string[], existing: readonly ExistingSource[], profile: SiteProfile): SourceProposal[] {
  const host = siteHost(new URL(site.origin).host);
  const out: SourceProposal[] = [];
  out.push({
    id: "site",
    name: site.name ?? host,
    ...(site.sitemap
      ? { type: "sitemap" as const, url: site.sitemap.url, maxPages: pageLimit(site.sitemap.pages * 1.1, 200), pages: site.sitemap.pages }
      : { type: "website" as const, url: `${site.origin}/`, maxPages: WHOLE_SITE_CRAWL_PAGES, pages: null }),
    section: null,
    kind: null,
    ticked: true,
    reason: "whole_site",
    listDocument: true,
    existingSourceId: null,
  });
  for (const section of site.sections) {
    const proposal = sectionProposal(section, site, urls, host, profile);
    if (proposal) out.push(proposal);
  }
  for (const p of out) {
    const known = existing.find((e) => readsAlready(e, p, host));
    if (known) Object.assign(p, { ticked: false, reason: "exists", existingSourceId: known.id });
  }
  return out;
}

function sectionProposal(section: SiteSection, site: SiteRead, urls: readonly string[], host: string, profile: SiteProfile): SourceProposal | null {
  const rule = profile.kinds.find((k) => k.kind === section.kind);
  const personDecides = !!rule && !rule.ticked;
  const pages = section.otherSite ? [] : urls.filter((u) => belongsUnder(u, section, site.sections, host));
  const inWhole = !section.otherSite && (site.sitemap ? pages.length > 0 : true);
  // A crawl of the section's folder reads its pages only when they all sit in that folder.
  const inFolder = pages.every((u) => under(pathKey(u)!, section.key));
  if (inWhole && !inFolder) return null;
  return {
    id: `section:${section.otherSite ? hostOf(section.url) : ""}${section.key}`,
    name: section.label,
    type: "website",
    url: folderUrl(section.url),
    maxPages: pages.length ? pageLimit(pages.length * 1.2, 50) : 200,
    section: section.key,
    kind: section.kind,
    pages: section.otherSite ? null : site.sitemap ? pages.length : null,
    ticked: !inWhole && !personDecides,
    reason: personDecides ? "checked_by_person" : inWhole ? "section" : "not_in_site",
    listDocument: rule?.listDocument ?? false,
    existingSourceId: null,
  };
}
