/**
 * Reads a site from its address alone, as a new organisation is set up: its robots.txt, its home page (name, main
 * menu, footer), its sitemaps, and, for the usual sections none of these names, their usual addresses. Every request
 * goes through safeFetch (no private networks unless allowed) and obeys robots.txt for pages; the whole reading stops
 * after a time limit and keeps what it has. Nothing is stored here.
 */
import type { SiteRead, SiteReadNote, SiteSection, SiteSectionFound, SuggestedFacts } from "@m-ai-a/protocol";
import { parse } from "node-html-parser";
import { fetchRobots, normalizeUrl, RobotsUnreachable, robotsAllows, type Robots } from "../crawl.js";
import { parseSitemap } from "../html.js";
import { blockedBy, refusedBeforeLookup, safeFetch } from "../safeFetch.js";
import { readHome, type HomeRead, type PageLink } from "./navigation.js";
import { PUBLIC_BODY_PROFILE, type SiteProfile } from "./profile.js";
import { hostOf, kindOf, pathKey, readableSegment, sectionFinder, siteHost } from "./sections.js";

export interface ReadSiteOptions {
  allowPrivate: boolean;
  /** Each request (ms). */
  timeoutMs?: number;
  /** The whole reading (ms): after it, what was read is kept and the note `stopped` says so. */
  budgetMs?: number;
  profile?: SiteProfile;
}

export interface SiteReading {
  site: SiteRead;
  /** The site's pages its sitemaps list (at most MAX_SITEMAP_URLS), for the proposals. */
  urls: string[];
  facts: SuggestedFacts;
}

/** The address cannot be read at all: refused by the outbound guard (a private network, a reserved address). */
export class SiteRefused extends Error {}

/** Sitemap files read at most (an index and its files). */
export const MAX_SITEMAP_FILES = 20;
/** Pages of the sitemaps counted at most. */
export const MAX_SITEMAP_URLS = 20_000;
/** A first path segment of the sitemap with fewer pages than this is not a section of its own. */
const MIN_SECTION_PAGES = 3;
/** Usual addresses asked for at most. */
const MAX_PROBES = 6;
/** Sections kept at most. */
const MAX_SECTIONS = 40;
/** First segments that are not sections: languages, feeds, tags, authors, pages of lists, the system's own folders. */
const NOT_A_SECTION = /^(?:[a-z]{2}(?:-[a-z]{2})?|feed|rss|tag|tags|category|categories|author|page|pagina|search|cerca|wp-[\w-]+|sites|themes|modules|files|uploads|media|static|assets|node|user|login)$/i;

/** robots.txt rules that close everything: what is not known may not be read. */
const CLOSED: Robots = { allow: [], disallow: ["/"], sitemaps: [] };
const HTML_ACCEPT = "text/html,application/xhtml+xml;q=0.9,*/*;q=0.5";
const XML_ACCEPT = "application/xml,text/xml;q=0.9,*/*;q=0.5";

/** Reads `address` (any page of the site; its origin's home page is read). */
export async function readSite(address: string, o: ReadSiteOptions): Promise<SiteReading> {
  const profile = o.profile ?? PUBLIC_BODY_PROFILE;
  const budgetMs = o.budgetMs ?? 45_000;
  const budget = AbortSignal.timeout(budgetMs);
  const opts = { allowPrivate: o.allowPrivate, timeoutMs: o.timeoutMs ?? 10_000, signal: budget };
  const notes: SiteReadNote[] = [];
  const stopped = () => budget.aborted;
  const typed = new URL(address);
  let origin = typed.origin;

  // A private or reserved address is refused before any request (a name that resolves to one, at its first request).
  const why = refusedBeforeLookup(typed, o.allowPrivate);
  if (why) throw new SiteRefused(why);
  const robotsOf = async (at: string): Promise<{ robots: Robots; problem: "unreachable" | "unknown" | null }> => {
    try {
      return { robots: await fetchRobots(at, opts), problem: null };
    } catch (err) {
      // A server error or 429: the rules are unknown, so no page is read, as a crawl would not read one. No answer at
      // all: the site cannot be read now.
      return { robots: CLOSED, problem: err instanceof RobotsUnreachable ? "unknown" : "unreachable" };
    }
  };
  const first = await robotsOf(origin);
  let robots = first.robots;
  const problem = first.problem;

  let home: HomeRead | null = null;
  if (problem === "unreachable") notes.push({ code: "home_unread", params: { status: null } });
  else if (problem === "unknown") notes.push({ code: "robots_unknown", params: {} });
  else if (!robotsAllows(robots, "/")) notes.push({ code: "robots_closed", params: {} });
  else {
    try {
      const res = await safeFetch(`${origin}/`, { ...opts, accept: HTML_ACCEPT });
      if (res.status >= 400) notes.push({ code: "home_unread", params: { status: res.status } });
      else {
        const landed = new URL(res.url);
        if (landed.origin !== origin) {
          origin = landed.origin;
          ({ robots } = await robotsOf(origin));
        }
        if (/html/i.test(res.contentType) || /^\s*</.test(res.body)) home = readHome(res.body, res.url);
        else notes.push({ code: "home_unread", params: { status: res.status } });
      }
    } catch (err) {
      const blocked = blockedBy(err);
      if (blocked && /blocked address/i.test(blocked.message)) throw new SiteRefused(blocked.message);
      notes.push({ code: "home_unread", params: { status: null } });
    }
  }
  const site = siteHost(new URL(origin).host);
  if (home && !home.menu.length) notes.push({ code: "no_menu", params: {} });

  // The sitemaps: those robots.txt lists, else the usual addresses.
  const listed = robots.sitemaps.filter((u) => /^https?:\/\//i.test(u)).slice(0, 3);
  const roots = listed.length ? listed : [`${origin}/sitemap.xml`, `${origin}/sitemap_index.xml`];
  const listedPages = new Set<string>();
  let sitemapUrl: string | null = null;
  let cut = false;
  for (const root of roots) {
    if (stopped()) break;
    const read = await readSitemap(root, site, opts, MAX_SITEMAP_URLS - listedPages.size, stopped);
    if (read.failed && listed.length) notes.push({ code: "sitemap_unread", params: { url: root } });
    if (read.found) sitemapUrl ??= root;
    for (const u of read.urls) listedPages.add(u);
    cut ||= read.cut;
    // The usual addresses: the first that is a sitemap is enough.
    if (!listed.length && read.found) break;
  }
  if (!sitemapUrl && !stopped()) notes.push({ code: "no_sitemap", params: {} });
  if (cut) notes.push({ code: "sitemap_cut", params: { limit: MAX_SITEMAP_URLS } });
  const urls = [...listedPages];

  const sections = buildSections(home, urls, origin, site, profile);
  // The usual sections no link and no sitemap names: their usual addresses.
  let probes = 0;
  for (const rule of profile.kinds) {
    if (sections.some((s) => s.kind === rule.kind)) continue;
    for (const path of rule.paths.slice(0, 2)) {
      if (probes >= MAX_PROBES || stopped() || !robotsAllows(robots, path)) break;
      probes++;
      const found = await probe(`${origin}${path}`, path, opts);
      if (found) {
        sections.push({ key: path, label: found.label || readableSegment(path.split("/").at(-1)!), url: found.url, kind: rule.kind, found: ["address"], pages: null, otherSite: false });
        break;
      }
    }
  }
  if (stopped()) notes.push({ code: "stopped", params: { seconds: Math.round(budgetMs / 1000) } });
  countPages(sections, urls, site, !!sitemapUrl);
  return {
    site: { origin, name: home?.name ?? null, sitemap: sitemapUrl ? { url: sitemapUrl, pages: urls.length } : null, sections: sections.slice(0, MAX_SECTIONS), notes, readAt: new Date().toISOString() },
    urls,
    facts: home?.facts ?? { name: null, address: null, phones: [], emails: [], website: `${origin}/` },
  };
}

/**
 * The sections, in this order: the main menu's first level; the usual sections found among the other links (deeper
 * menu levels, the footer, the page), on this site or another; the sitemap's first segments with enough pages that
 * belong to no section yet. Each once, by path.
 */
export function buildSections(home: HomeRead | null, urls: string[], origin: string, site: string, profile: SiteProfile): SiteSection[] {
  const sections: SiteSection[] = [];
  const byKey = new Map<string, SiteSection>();
  const add = (link: PageLink, found: SiteSectionFound, otherSite: boolean, kind: SiteSection["kind"]) => {
    const key = pathKey(link.url);
    if (!key || key === "/") return;
    const id = otherSite ? `${hostOf(link.url)}${key}` : key;
    const known = byKey.get(id);
    if (known) {
      if (!known.found.includes(found)) known.found.push(found);
      known.kind ??= kind;
      return;
    }
    const section: SiteSection = { key, label: link.label, url: link.url, kind, found: [found], pages: null, otherSite };
    byKey.set(id, section);
    sections.push(section);
  };
  for (const link of home?.menu ?? []) add(link, "menu", false, kindOf(link.label, pathKey(link.url), profile)?.kind ?? null);
  for (const rule of profile.kinds) {
    if (sections.some((s) => s.kind === rule.kind)) continue;
    // The menu's deeper levels first, then the footer, then the rest of the page.
    const order = { menu: 0, footer: 1, page: 2 } as const;
    const candidates = (home?.links ?? []).filter((l) => kindOf(l.label, pathKey(l.url), profile)?.kind === rule.kind).sort((a, b) => order[a.place] - order[b.place]);
    // A section on another site counts only when the menu or the footer leads to it, not a link in a page's text.
    const link = candidates.find((l) => hostOf(l.url) === site || l.place !== "page");
    if (link) add(link, link.place, hostOf(link.url) !== site, rule.kind);
  }
  // The sitemap's first segments with enough pages of their own.
  const find = sectionFinder(sections, site);
  const bySegment = new Map<string, string[]>();
  for (const u of urls) {
    if (find(u)) continue;
    const key = pathKey(u);
    const segment = key?.split("/").filter(Boolean)[0];
    if (!segment || NOT_A_SECTION.test(segment) || /\.\w{2,4}$/.test(segment)) continue;
    const list = bySegment.get(segment);
    if (list) list.push(u);
    else bySegment.set(segment, [u]);
  }
  const fromSitemap = [...bySegment.entries()].filter(([, list]) => list.length >= MIN_SECTION_PAGES).sort((a, b) => b[1].length - a[1].length || (a[0] < b[0] ? -1 : 1));
  for (const [segment, list] of fromSitemap) {
    const key = `/${segment}`;
    // Its first page: the segment's own page when listed, else the shortest address.
    const landing = list.find((u) => pathKey(u) === key) ?? [...list].sort((a, b) => a.length - b.length)[0]!;
    const label = readableSegment(segment);
    add({ url: list.some((u) => pathKey(u) === key) ? landing : `${origin}${key}`, label, place: "page", level: 0 }, "sitemap", false, kindOf(label, key, profile)?.kind ?? null);
  }
  return sections;
}

/** Counts the sitemap's pages of each section (each page in its closest section), and marks those it lists as found there. */
function countPages(sections: SiteSection[], urls: string[], site: string, hasSitemap: boolean): void {
  if (!hasSitemap) return;
  const find = sectionFinder(sections, site);
  for (const s of sections) if (!s.otherSite) s.pages = 0;
  for (const u of urls) {
    const s = find(u);
    if (!s || s.pages === null) continue;
    s.pages++;
    if (!s.found.includes("sitemap")) s.found.push("sitemap");
  }
}

/**
 * Reads a sitemap and the files its index lists, breadth first, up to MAX_SITEMAP_FILES files and `room` pages of the
 * site (`site`, siteHost). `found`: it is a sitemap (a `urlset` or a `sitemapindex`); `failed`: it could not be read.
 */
async function readSitemap(
  root: string,
  site: string,
  opts: { allowPrivate: boolean; timeoutMs: number; signal: AbortSignal },
  room: number,
  stopped: () => boolean,
): Promise<{ urls: string[]; found: boolean; failed: boolean; cut: boolean }> {
  const urls = new Set<string>();
  const pending = [root];
  const seen = new Set<string>();
  let found = false;
  let failed = false;
  let cut = false;
  while (pending.length && seen.size < MAX_SITEMAP_FILES && !stopped()) {
    const file = pending.shift()!;
    if (seen.has(file)) continue;
    seen.add(file);
    // A compressed sitemap is not read (its pages are counted by the sync that reads it).
    if (/\.gz$/i.test(new URL(file).pathname)) {
      if (file === root) failed = true;
      continue;
    }
    let body: string;
    try {
      const res = await safeFetch(file, { ...opts, accept: XML_ACCEPT, maxBytes: 20 * 1024 * 1024 });
      if (res.status >= 400) {
        if (file === root) failed = true;
        continue;
      }
      body = res.body;
    } catch {
      if (file === root) failed = true;
      continue;
    }
    if (!/<(?:urlset|sitemapindex)[\s>]/i.test(body)) {
      if (file === root) failed = true;
      continue;
    }
    found = true;
    const parsed = parseSitemap(body);
    pending.push(...parsed.sitemaps.filter((u) => /^https?:\/\//i.test(u)));
    for (const raw of parsed.urls) {
      const u = normalizeUrl(raw);
      if (!u || hostOf(u) !== site) continue;
      if (urls.size >= room) {
        cut = true;
        break;
      }
      urls.add(u);
    }
    if (cut) break;
  }
  if (pending.some((p) => !seen.has(p))) cut = true;
  return { urls: [...urls], found, failed, cut };
}

/**
 * Asks for a usual address: found when it answers a page that stays at that address or under it (a redirect to the
 * home page is no section). Its label: the page's first heading, when short.
 */
async function probe(url: string, path: string, opts: { allowPrivate: boolean; timeoutMs: number; signal: AbortSignal }): Promise<{ url: string; label: string } | null> {
  try {
    const res = await safeFetch(url, { ...opts, accept: HTML_ACCEPT, maxBytes: 2 * 1024 * 1024 });
    const landed = pathKey(res.url);
    if (res.status >= 400 || !landed || !(landed === path || landed.startsWith(`${path}/`))) return null;
    if (!/html/i.test(res.contentType)) return null;
    const h1 = parse(res.body).querySelector("h1")?.text.replace(/\s+/g, " ").trim() ?? "";
    return { url: res.url, label: h1.length <= 80 ? h1 : "" };
  } catch {
    return null;
  }
}
