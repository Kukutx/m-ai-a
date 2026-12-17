/**
 * A look at a source's address before it is saved (POST /v1/admin/sources/check-address): what a sync of it would
 * meet, said with the codes of a failed sync (SourceSyncError) so the console words it the same way. It reads what a
 * sync reads first: a website's robots.txt and start page (where it lands, and the robots.txt there), a single page,
 * or a sitemap or llms.txt. Nothing is saved.
 */
import type { SourceAddressCheck, SourceSyncError } from "@m-ai-a/protocol";
import { crawlScope, fetchRobots, inScope, landedScope, normalizeUrl, robotsAllows, RobotsUnreachable, type Robots } from "./crawl.js";
import { extractDocument, parseLlmsTxt, UnsupportedDocumentError } from "./extract.js";
import { parseSitemap } from "./html.js";
import { CRAWL_ACCEPT, MIN_PAGE_TEXT } from "./ingest.js";
import { isHtml, needsJavaScript } from "./pageSignals.js";
import { MAX_REDIRECTS, safeFetch, type FetchedDocument } from "./safeFetch.js";
import { syncErrorOf } from "./syncErrors.js";
import { isLlmsTxt } from "./apiSyncState.js";

export interface AddressCheckOptions {
  allowPrivate: boolean;
  /** Ends the check (its time limit): the request under way stops, and the caller says so. */
  signal: AbortSignal;
  /** A website source read with its owner's permission: robots.txt does not close it. */
  ownerPermission?: boolean;
}

/** A check that could not be told apart from a failed sync's codes: the caller says it in the server's words. */
export class AddressCheckFailed extends Error {}

/** Problems found, most important first; `landed` is where the address leads when that is elsewhere. */
export async function checkSourceAddress(type: "website" | "url" | "sitemap", url: string, o: AddressCheckOptions): Promise<SourceAddressCheck> {
  const opts = { allowPrivate: o.allowPrivate, signal: o.signal };
  /** A request that got no answer, or that the guard refused, as a failed sync says it. */
  const failed = (err: unknown, at: string): SourceAddressCheck => {
    if (o.signal.aborted) throw err;
    const code = syncErrorOf(err, { url: at });
    if (!code) throw new AddressCheckFailed((err as Error).message);
    return { landed: null, problems: [code] };
  };
  const robotsOf = async (origin: string): Promise<Robots | SourceAddressCheck> => {
    try {
      return await fetchRobots(origin, opts);
    } catch (err) {
      // robots.txt that cannot be read without a status (it redirects to an address this server does not call).
      if (err instanceof RobotsUnreachable && !err.status) throw new AddressCheckFailed(err.message);
      return failed(err, origin);
    }
  };
  const isCheck = (r: Robots | SourceAddressCheck): r is SourceAddressCheck => "problems" in r;

  let robots: Robots | null = null;
  if (type === "website") {
    const r = await robotsOf(crawlScope(url).origin);
    if (isCheck(r)) return r;
    robots = r;
  }
  let res: FetchedDocument;
  try {
    res = await safeFetch(url, { ...opts, maxBytes: 20 * 1024 * 1024, accept: type === "sitemap" ? "application/xml,text/xml,text/markdown,text/plain,*/*;q=0.5" : CRAWL_ACCEPT });
  } catch (err) {
    return failed(err, url);
  }
  const landedAt = (u: string) => (u !== url && normalizeUrl(u) !== normalizeUrl(url) ? u : null);
  if (res.status >= 400) return { landed: landedAt(res.url), problems: [{ code: "http_status", params: { status: res.status, url: res.url } }] };

  if (type === "sitemap") {
    const llms = isLlmsTxt(url);
    const sitemap = llms ? null : parseSitemap(res.body);
    const listed = sitemap ? sitemap.urls.length + sitemap.sitemaps.length : parseLlmsTxt(res.body, res.url).length;
    return { landed: landedAt(res.url), problems: listed ? [] : [{ code: "list_empty", params: { listedBy: llms ? "llms_txt" : "sitemap" } }] };
  }

  const scope = type === "website" ? landedScope(url, res.url) : null;
  if (scope && robots && scope.origin !== crawlScope(url).origin) {
    const r = await robotsOf(scope.origin);
    if (isCheck(r)) return { ...r, landed: landedAt(res.url) };
    robots = r;
  }
  if (o.ownerPermission) robots = robots && { ...robots, allow: [], disallow: [] };

  // The page itself; one that only forwards (a meta refresh) leads on, as a crawl follows it, within the site.
  let page = await readPage(res);
  for (let hops = 0; page && !hasText(page) && page.forward && hops < MAX_REDIRECTS; hops++) {
    const to = normalizeUrl(page.forward);
    if (!to || new URL(to).origin !== new URL(res.url).origin) break;
    try {
      res = await safeFetch(to, { ...opts, maxBytes: 20 * 1024 * 1024, accept: CRAWL_ACCEPT });
    } catch (err) {
      return { ...failed(err, to), landed: landedAt(to) };
    }
    if (res.status >= 400) return { landed: landedAt(res.url), problems: [{ code: "http_status", params: { status: res.status, url: res.url } }] };
    page = await readPage(res);
  }

  const problems: SourceSyncError[] = [];
  if (!page) problems.push({ code: "no_pages", params: { failed: 0 } });
  else if (page.noindex) problems.push({ code: "noindex", params: { pages: 1 } });
  else if (!hasText(page)) problems.push(isHtml(res.contentType) && needsJavaScript(res.body) ? { code: "needs_javascript", params: { url: res.url } } : { code: "no_pages", params: { failed: 0 } });

  // A website whose robots.txt closes every page of the folder the start page links to (or the folder itself, when
  // it links to none there) is read no further than its start page.
  if (scope && robots && page) {
    const own = [...new Set((page.links ?? []).map((l) => normalizeUrl(l, res.url)).filter((l): l is string => !!l && inScope(l, scope) && l !== normalizeUrl(res.url)))];
    const allows = (u: string) => robotsAllows(robots!, new URL(u).pathname + new URL(u).search);
    const closed = own.length ? !own.some(allows) : !robotsAllows(robots, scope.prefix);
    if (closed) problems.push({ code: "robots_closed", params: { url: `${scope.origin}/robots.txt` } });
  }
  return { landed: landedAt(res.url), problems };
}

type Page = Awaited<ReturnType<typeof extractDocument>>;

/** The page as a sync reads it; null for a kind of file a sync skips (an image, an archive). */
async function readPage(res: FetchedDocument): Promise<Page | null> {
  return extractDocument(res.bytes, { contentType: res.contentType, name: res.url, baseUrl: res.url }).catch((err: unknown) => {
    if (err instanceof UnsupportedDocumentError) return null;
    throw err;
  });
}

/** A page a sync stores (see ingest.ts). */
const hasText = (page: Page): boolean => page.text.trim().length >= MIN_PAGE_TEXT;
