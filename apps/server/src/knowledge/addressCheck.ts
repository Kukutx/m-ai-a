/**
 * A look at a source's address before it is saved (1.0.59, POST /v1/admin/sources/check-address): what a sync of it
 * would meet, with the codes of a failed sync, how many pages there are and in which folders. It reads what a sync
 * reads first, by the same rules and the same guard: a website's robots.txt, start page and sitemaps, or the sitemap
 * or llms.txt given; then a few pages, to tell whether they have text. Nothing is saved.
 */
import { SOURCE_MAX_PAGES, type SourceAddressCheck, type SourceSyncError } from "@m-ai-a/protocol";
import { isLlmsTxt } from "./apiSyncState.js";
import { crawl, CRAWLER_AGENT, crawlScope, fetchRobots, inScope, landedScope, normalizeUrl, pauses, RobotsUnreachable, robotsAllows, SiteUnreachable, type Robots } from "./crawl.js";
import { extractDocument, readLlmsTxt, UnsupportedDocumentError } from "./extract.js";
import { collectSitemapUrls, CRAWL_ACCEPT } from "./ingest.js";
import { holdsStart } from "./leftOut.js";
import { MIN_PAGE_TEXT } from "./pageSignals.js";
import { safeFetch, type FetchedDocument } from "./safeFetch.js";
import { sectionsOfSite } from "./sourcePages.js";
import { pageErrorOf, syncErrorOf } from "./syncErrors.js";

/** Pages looked at at most; pages are counted up to SOURCE_MAX_PAGES. */
const LOOKED_MAX = 20;
/** Requests one check sends at most, redirects and sitemap files included. */
export const CHECK_MAX_REQUESTS = 60;
/**
 * A person waits for it, and proxies cut a request after a minute: no sitemap file is waited for after `sitemaps`, no
 * page is asked for after `pages`, and at `all` it answers with what it knows: no page is read on, and no address is
 * looked up in the site's rules. Tests shorten them.
 */
export const CHECK_MS = { sitemaps: 25_000, pages: 35_000, all: 45_000, request: 12_000 };

const none = (): SourceAddressCheck => ({ problems: [], landed: null, pages: 0, more: false, closed: 0, looked: { pages: 0, text: 0, javascript: 0, noindex: 0 }, sections: [] });

/** `n` of the items, spread over the list. */
const spread = <T>(items: readonly T[], n: number): T[] => (items.length <= n ? [...items] : Array.from({ length: n }, (_, i) => items[Math.floor((i * items.length) / n)]!));

/** The problem that ends a check. */
class Stands extends Error {
  constructor(readonly problem: SourceSyncError) {
    super(problem.code);
  }
}

export async function checkAddress(type: "website" | "url" | "sitemap", url: string, o: { allowPrivate: boolean; ms?: typeof CHECK_MS }): Promise<SourceAddressCheck> {
  const ms = o.ms ?? CHECK_MS;
  const since = performance.now();
  const all = AbortSignal.timeout(ms.all);
  let sent = 0;
  const opts = {
    allowPrivate: o.allowPrivate,
    timeoutMs: ms.request,
    signal: all,
    onRequest: () => {
      if (++sent > CHECK_MAX_REQUESTS) throw new Error("the check sent as many requests as it may");
    },
  };
  const result = none();
  const { looked } = result;

  const get = async (address: string): Promise<FetchedDocument> => safeFetch(address, { ...opts, maxBytes: 20 * 1024 * 1024, accept: CRAWL_ACCEPT });
  /** The address given itself: without its answer there is nothing to look at. */
  const first = async (address: string): Promise<FetchedDocument> => {
    let res: FetchedDocument;
    try {
      res = await get(address);
    } catch (err) {
      throw new Stands(pageErrorOf(err, address, null) ?? { code: "no_pages", params: { failed: 1 } });
    }
    if (res.status >= 400) throw new Stands({ code: "http_status", params: { status: res.status, url: res.url } });
    return res;
  };
  const robotsOf = async (origin: string): Promise<Robots> => {
    try {
      return await fetchRobots(origin, opts);
    } catch (err) {
      const code = err instanceof RobotsUnreachable || err instanceof SiteUnreachable ? syncErrorOf(err, { url: origin }) : null;
      throw new Stands(code ?? { code: "no_pages", params: { failed: 1 } });
    }
  };

  let scriptUrl: string | null = null;
  let failed = 0;
  /** Reads one page as a sync does and counts what it gives; returns its links. */
  const look = async (res: FetchedDocument): Promise<string[]> => {
    const page = await extractDocument(res.bytes, { contentType: res.contentType, name: res.url, baseUrl: res.url, signal: all }).catch((err: unknown) => {
      if (err instanceof UnsupportedDocumentError) return null;
      throw err;
    });
    looked.pages++;
    if (!page) return [];
    if (page.noindex) looked.noindex++;
    else if (page.text.trim().length >= MIN_PAGE_TEXT) looked.text++;
    else if (page.needsJavaScript) {
      looked.javascript++;
      scriptUrl ??= res.url;
    }
    return page.links ?? [];
  };
  /** The same for the address given: one that cannot be read ends the check. */
  const lookFirst = (res: FetchedDocument): Promise<string[]> =>
    look(res).catch(() => {
      throw new Stands({ code: "no_pages", params: { failed: 1 } });
    });
  /** The same for a page among others: one that fails, or comes too late, is not looked at. */
  const visit = async (address: string): Promise<string[]> => {
    if (performance.now() - since > ms.pages) {
      result.more = true;
      return [];
    }
    try {
      const res = await get(address);
      if (res.status < 400) return await look(res);
    } catch {
      // Counted below, as a page that answers an error.
    }
    failed++;
    return [];
  };
  /** Why the pages looked at give nothing, as the sync that reads them says it; null when one has text. */
  const nothing = (): SourceSyncError | null => {
    if (looked.text) return null;
    if (!looked.pages) return failed ? { code: "no_pages", params: { failed } } : null;
    if (scriptUrl) return { code: "needs_javascript", params: { url: scriptUrl } };
    return looked.noindex ? { code: "noindex", params: { pages: looked.noindex } } : { code: "no_pages", params: { failed: 0 } };
  };

  const website = async (): Promise<void> => {
    let start = url;
    let scope = crawlScope(start);
    let robots = await robotsOf(scope.origin);
    let res = await first(start);
    const to = landedScope(start, res.url);
    if (to.origin !== scope.origin || to.prefix !== scope.prefix) {
      // The address leads elsewhere: the source should start there. The same path on the other site, when that leads to
      // the same page (it still says how much of the site to read), else the page it led to.
      const same = new URL(new URL(start).pathname + new URL(start).search, to.origin).toString();
      const there = to.prefix === scope.prefix && normalizeUrl(same) !== normalizeUrl(res.url) ? await get(same).catch(() => null) : null;
      start = there && there.status < 400 && normalizeUrl(there.url) === normalizeUrl(res.url) ? same : res.url;
      result.landed = start;
      if (there && start === same) res = there;
      const before = scope.origin;
      scope = crawlScope(start);
      if (scope.origin !== before) robots = await robotsOf(scope.origin);
    }
    const startUrl = normalizeUrl(start)!;
    const found = new Set([startUrl]);
    const closed = new Set<string>();
    const pause = pauses();
    /** Whether a sync may read this address; counts it. */
    const reads = (address: string | null): boolean => {
      if (performance.now() - since > ms.all) {
        result.more = true;
        return false;
      }
      if (!address || !inScope(address, scope)) return false;
      if (!robotsAllows(robots, new URL(address).pathname + new URL(address).search)) {
        closed.add(address);
        return false;
      }
      if (found.size < SOURCE_MAX_PAGES) found.add(address);
      else if (!found.has(address)) result.more = true;
      return true;
    };
    const late = AbortSignal.timeout(Math.max(1, Math.round(ms.sitemaps - (performance.now() - since))));
    for (const sitemap of robots.sitemaps.slice(0, 5)) {
      try {
        const r = await collectSitemapUrls(sitemap, SOURCE_MAX_PAGES, { ...opts, signal: AbortSignal.any([all, late]) }, { skipGone: true, accept: (u) => reads(normalizeUrl(u)) });
        if (r.more || r.filesLeft) result.more = true;
      } catch {
        result.more = true;
      }
    }
    const listed = [...found].slice(1);
    const startLinks = await lookFirst(res);
    const { more } = await crawl([startUrl, ...spread(listed, LOOKED_MAX / 2)], { maxPages: LOOKED_MAX, accept: (u) => u === startUrl || reads(u) }, async (address) => {
      const links = address === startUrl ? startLinks : await visit(address);
      // Counted here: the crawl keeps only as many as it may visit.
      for (const l of links) {
        const turn = pause();
        if (turn) await turn;
        reads(normalizeUrl(l));
      }
      return links;
    });
    // A page found and not looked at may lead to others.
    if (more || found.size > looked.pages + failed) result.more = true;
    result.pages = found.size;
    result.closed = closed.size;
    result.sections = sectionsOfSite([...found]).filter((f) => !holdsStart(f.folder, { type, url: start }));
    // The start page is read as the address typed in; a site that closes everything else gives no more than that.
    const problem = found.size === 1 && (closed.size || !robotsAllows(robots, scope.prefix)) ? ({ code: "robots_closed", params: { url: `${scope.origin}/robots.txt`, reader: CRAWLER_AGENT } } as const) : nothing();
    if (problem) result.problems.push(problem);
  };

  const sitemap = async (): Promise<void> => {
    let pages: string[];
    try {
      if (isLlmsTxt(url)) {
        const res = await safeFetch(url, { ...opts, accept: "text/markdown,text/plain,*/*;q=0.5" });
        if (res.status >= 400) throw new Stands({ code: "http_status", params: { status: res.status, url: res.url } });
        pages = await readLlmsTxt(res.body, res.url, all);
      } else {
        const r = await collectSitemapUrls(url, SOURCE_MAX_PAGES, opts);
        pages = r.urls;
        result.more = r.more || r.filesLeft;
      }
    } catch (err) {
      if (err instanceof Stands) throw err;
      throw new Stands(syncErrorOf(err, { url }) ?? { code: "no_pages", params: { failed: 1 } });
    }
    if (!pages.length) throw new Stands({ code: "list_empty", params: { listedBy: isLlmsTxt(url) ? "llms_txt" : "sitemap" } });
    result.pages = pages.length;
    result.sections = sectionsOfSite(pages);
    const queue = spread(pages, LOOKED_MAX / 2);
    await Promise.all(Array.from({ length: 4 }, async () => {
      for (let u = queue.shift(); u; u = queue.shift()) await visit(u);
    }));
    const problem = nothing();
    if (problem) result.problems.push(problem);
  };

  try {
    if (type === "website") await website();
    else if (type === "sitemap") await sitemap();
    else {
      await lookFirst(await first(url));
      const problem = nothing();
      if (problem) result.problems.push(problem);
      else result.pages = 1;
    }
  } catch (err) {
    if (!(err instanceof Stands)) throw err;
    return { ...none(), landed: result.landed, problems: [err.problem] };
  }
  return result;
}
