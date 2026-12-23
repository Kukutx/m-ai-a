/**
 * Website crawling: start from one page and follow links, for sites without a
 * sitemap. Stays on the start page's origin and under its folder
 * (https://x.example/help/ crawls /help/...), honours robots.txt for `*` and
 * our own agent, and skips assets that cannot hold an answer.
 */
import { blockedBy, DEFAULT_USER_AGENT, fetchUserAgent, hostOf, safeFetch, type SafeFetchOptions } from "./safeFetch.js";

export const CRAWLER_AGENT = "m-ai-a";
/** Rules sites wrote for our name before 1.0.45 apply to us as well (robots.txt and meta tags), until 1.0.48. */
export const OLD_CRAWLER_AGENT = "embed-assistant"; // alias until 1.0.48

/** Names robots.txt rules may use for us: ours, and the product name of FETCH_USER_AGENT when set (its text before "/"). */
export function crawlerNames(ua = fetchUserAgent()): string[] {
  const product = ua.split(/[\s/]/)[0]!.toLowerCase();
  return ua !== DEFAULT_USER_AGENT && product && product !== CRAWLER_AGENT ? [CRAWLER_AGENT, product] : [CRAWLER_AGENT];
}

const ASSET = /\.(png|jpe?g|gif|webp|avif|svg|ico|bmp|tiff?|css|js|mjs|map|woff2?|ttf|otf|eot|zip|gz|tgz|rar|7z|tar|dmg|exe|msi|apk|mp[34]|m4a|wav|ogg|webm|mov|avi|xml|rss|atom|ics|json)$/i;
/** Query parameters that only track a visit; dropped so one page is fetched once. */
const TRACKING = /^(utm_\w+|gclid|fbclid|msclkid|mc_cid|mc_eid|ref|_ga)$/i;

export interface Robots {
  allow: string[];
  disallow: string[];
  sitemaps: string[];
  /** Allow rules of the group that applies that were not read: longer than ROBOTS_RULE_MAX_CHARS, or after the first ROBOTS_MAX_RULES. Absent when none. */
  skipped?: { tooLong: number; overLimit: number };
}

/**
 * The product token a `User-agent` line names: its value up to a slash or a space ("m-ai-a/1.0" names m-ai-a),
 * lower-cased; RFC 9309 matches it whole, case aside.
 */
const productToken = (value: string): string => value.split(/[\s/]/)[0]!.toLowerCase();

/**
 * The rules of the most specific group that applies to us: our User-Agent's name (FETCH_USER_AGENT),
 * else `m-ai-a` (or its old name), else `*`. A group applies when a `User-agent` line names one of these
 * exactly, case aside (RFC 9309): "m" or an empty line is not our name, nor is "m-ai-a-other". Groups naming
 * the same of these are combined; groups naming different ones are not, so a site's rules for this server are
 * not narrowed by those for every m-ai-a.
 */
export function parseRobots(txt: string): Robots {
  const groups: { agents: string[]; allow: string[]; disallow: string[] }[] = [];
  const sitemaps: string[] = [];
  let current: (typeof groups)[number] | null = null;
  let lastWasAgent = false;
  for (const raw of txt.split(/\r?\n/)) {
    const line = raw.replace(/#.*/, "").trim();
    const m = /^([a-z-]+)\s*:\s*(?!\s)(.*)$/i.exec(line);
    if (!m) continue;
    const key = m[1]!.toLowerCase();
    const value = m[2]!.trim();
    if (key === "sitemap") {
      if (value) sitemaps.push(value);
      continue;
    }
    if (key === "user-agent") {
      if (!lastWasAgent || !current) groups.push((current = { agents: [], allow: [], disallow: [] }));
      current.agents.push(value.toLowerCase());
      lastWasAgent = true;
      continue;
    }
    lastWasAgent = false;
    if (!current) continue;
    if (key === "allow" && value) current.allow.push(value);
    if (key === "disallow" && value) current.disallow.push(value);
  }
  // Most specific first: the operator's name, then ours, then any crawler.
  const names = crawlerNames().reverse();
  const alike = (name: string) => (name === CRAWLER_AGENT ? [CRAWLER_AGENT, OLD_CRAWLER_AGENT] : [name]);
  const naming = (name: string) => groups.filter((g) => g.agents.some((a) => alike(name).includes(productToken(a))));
  const chosen = names.map(naming).find((list) => list.length) ?? groups.filter((g) => g.agents.includes("*"));
  const allows = chosen.flatMap((g) => g.allow);
  const short = allows.filter((path) => path.length <= ROBOTS_RULE_MAX_CHARS);
  const allow = short.slice(0, ROBOTS_MAX_RULES);
  const skipped = { tooLong: allows.length - short.length, overLimit: short.length - allow.length };
  return { allow, disallow: chosen.flatMap((g) => g.disallow), sitemaps, ...(skipped.tooLong || skipped.overLimit ? { skipped } : {}) };
}

/**
 * Limits on the Allow rules parseRobots reads from the group that applies: those longer than ROBOTS_RULE_MAX_CHARS (as
 * written; an address rarely passes 2,000 characters) and those after the first ROBOTS_MAX_RULES are skipped and
 * counted in `skipped`, which the sync logs. Skipping an Allow rule can only forbid more. Every Disallow rule is read,
 * whatever its length and number, so that no page the site forbids is read: matching takes linear time, and
 * fetchRobots reads at most 512 KiB (RFC 9309 asks for at least 500 KiB).
 */
export const ROBOTS_RULE_MAX_CHARS = 2048;
export const ROBOTS_MAX_RULES = 2000;

/**
 * Whether a robots.txt rule matches a path and query (RFC 9309, 2.2.3): from the path's start, `*` stands for any run
 * of characters and a `$` that ends the rule for the path's end; any other character, a `$` elsewhere too, for itself.
 * In linear time, without backtracking: each part between `*`s is taken at its first place after the part before
 * (the first place leaves the most room for the rest), and with `$` the last part must end the path after them.
 */
export function robotsRuleMatches(rule: string, path: string): boolean {
  const anchored = rule.endsWith("$");
  const parts = (anchored ? rule.slice(0, -1) : rule).split("*");
  const first = parts[0]!;
  if (!path.startsWith(first)) return false;
  if (parts.length === 1) return !anchored || path.length === first.length;
  let at = first.length;
  const last = parts.length - 1;
  for (let i = 1; i < last; i++) {
    const part = parts[i]!;
    if (!part) continue;
    const found = path.indexOf(part, at);
    if (found < 0) return false;
    at = found + part.length;
  }
  const tail = parts[last]!;
  return anchored ? path.length - tail.length >= at && path.endsWith(tail) : path.indexOf(tail, at) >= 0;
}

/** Each site's rules once, the longest first and Allow before a Disallow of the same length; `searched`: the characters of those with a `*`. */
interface OrderedRules {
  rules: { rule: string; allow: boolean }[];
  searched: number;
}
const ORDERED = new WeakMap<Robots, OrderedRules>();
function orderedRules(robots: Robots): OrderedRules {
  let ordered = ORDERED.get(robots);
  if (!ordered) {
    const of = (list: string[], allow: boolean) => [...new Set(list)].map((rule) => ({ rule, allow }));
    // The sort keeps the order of rules of one length.
    const rules = [...of(robots.allow, true), ...of(robots.disallow, false)].sort((a, b) => b.rule.length - a.rule.length);
    ordered = { rules, searched: rules.reduce((n, r) => (r.rule.includes("*") ? n + r.rule.length : n), 0) };
    ORDERED.set(robots, ordered);
  }
  return ordered;
}

/**
 * Comparisons of characters at most to match one address: the characters of the rules with a `*` times those of the
 * address, as each part of a rule may be tried at each place. 50 KiB of such rules leave room for an address of 7,800
 * characters, a whole file of them for one of 760; past it the address counts as closed, since leaving a rule out may
 * only forbid more.
 */
export const ROBOTS_MATCH_MAX = 400_000_000;

/** Longest matching rule wins; Allow wins a tie (RFC 9309). A path no rule matches is allowed. */
export function robotsAllows(robots: Robots, pathAndQuery: string): boolean {
  const { rules, searched } = orderedRules(robots);
  if (searched * pathAndQuery.length > ROBOTS_MATCH_MAX) return false;
  return rules.find((r) => robotsRuleMatches(r.rule, pathAndQuery))?.allow ?? true;
}

/**
 * For a long loop: a function that gives a promise to wait for when the loop has worked for `ms` since the last one
 * (the event loop's turn), else null.
 */
export function pauses(ms = 20): () => Promise<void> | null {
  let since = performance.now();
  return () => {
    if (performance.now() - since < ms) return null;
    return new Promise((resolve) =>
      setImmediate(() => {
        since = performance.now();
        resolve();
      }),
    );
  };
}

/** Takes the query parameters whose name fits `names` out of an address; one without any keeps its exact spelling. */
export function dropParams(u: URL, names: RegExp): void {
  const params = [...u.searchParams];
  const kept = params.filter(([k]) => !names.test(k));
  if (kept.length < params.length) u.search = new URLSearchParams(kept).toString();
}

/** One spelling per page: no fragment, no tracking parameters. Null for non-web links. */
export function normalizeUrl(href: string, base?: string): string | null {
  let u: URL;
  try {
    u = new URL(href, base);
  } catch {
    return null;
  }
  if (u.protocol !== "http:" && u.protocol !== "https:") return null;
  u.hash = "";
  dropParams(u, TRACKING);
  return u.toString();
}

/** The folder a crawl stays in: the start URL's directory on its origin. */
export function crawlScope(start: string): { origin: string; prefix: string } {
  const u = new URL(start);
  return { origin: u.origin, prefix: u.pathname.slice(0, u.pathname.lastIndexOf("/") + 1) };
}

export function inScope(url: string, scope: { origin: string; prefix: string }): boolean {
  const u = new URL(url);
  return u.origin === scope.origin && u.pathname.startsWith(scope.prefix) && !ASSET.test(u.pathname);
}

/**
 * The folder a website crawl stays in once its start page answered from `landed`, after its own redirects: on the
 * origin it landed on (`www.` added or removed, `https`, another name), under the folder typed in when the page
 * landed inside it (a home page that moved into a subfolder: the address typed in still says how much of the site to
 * read), else under the folder of the page it landed on.
 */
export function landedScope(start: string, landed: string): { origin: string; prefix: string } {
  const typed = crawlScope(start);
  const to = crawlScope(landed);
  return { origin: to.origin, prefix: new URL(landed).pathname.startsWith(typed.prefix) ? typed.prefix : to.prefix };
}

/** robots.txt answered a server error or 429, or sends to an address never called: the site's rules are unknown. */
export class RobotsUnreachable extends Error {
  constructor(
    message: string,
    /** The HTTP status robots.txt answered (1.0.52). */
    readonly status?: number,
  ) {
    super(message);
  }
}

/** The site did not answer at all (no connection, no answer in time, a certificate not verified): nothing may be read. */
export class SiteUnreachable extends Error {
  constructor(
    message: string,
    /** The site's origin, and why it gave no answer, as a code (1.0.52; see noAnswerReason). */
    readonly origin?: string,
    readonly reason?: NoAnswerReason,
  ) {
    super(message);
  }
}

/**
 * Why a request got no answer, as a code for clients to word (SourceSyncError `site_unreachable`): no answer in
 * time, the connection refused, the name not found or not looked up for now, the connection closed, no route to
 * it, its TLS certificate or secure connection, or another cause.
 */
export type NoAnswerReason = "timeout" | "refused" | "not_found" | "lookup_failed" | "closed" | "no_route" | "tls" | "other";

/** Network error codes (Node, undici): in plain words, and as a code. */
const NO_ANSWER = new Map<string, [string, NoAnswerReason]>([
  ["ETIMEDOUT", ["no answer in time", "timeout"]],
  ["UND_ERR_CONNECT_TIMEOUT", ["no answer in time", "timeout"]],
  ["UND_ERR_HEADERS_TIMEOUT", ["no answer in time", "timeout"]],
  ["UND_ERR_BODY_TIMEOUT", ["no answer in time", "timeout"]],
  ["ERR_TLS_HANDSHAKE_TIMEOUT", ["no answer in time", "timeout"]],
  ["ECONNREFUSED", ["the connection was refused", "refused"]],
  ["ENOTFOUND", ["the name was not found", "not_found"]],
  ["EAI_AGAIN", ["the name could not be looked up for now", "lookup_failed"]],
  ["ECONNRESET", ["the connection was closed", "closed"]],
  ["UND_ERR_SOCKET", ["the connection was closed", "closed"]],
  ["EHOSTUNREACH", ["the network does not reach it", "no_route"]],
  ["ENETUNREACH", ["the network does not reach it", "no_route"]],
]);
/** Certificate checks that failed (Node's TLS and OpenSSL codes). */
const CERTIFICATE = /^(?:CERT_|ERR_TLS_|UNABLE_TO_|DEPTH_ZERO_SELF_SIGNED_CERT$|SELF_SIGNED_CERT_IN_CHAIN$|HOSTNAME_MISMATCH$)/;

/** Why a request got no answer: its words and its code (see whyNoAnswer). */
function noAnswer(err: unknown): [string, NoAnswerReason] {
  const chain: { code: string; name: string }[] = [];
  for (let e = err, depth = 0; e && depth < 5; e = (e as { cause?: unknown }).cause, depth++) {
    const x = e as { code?: unknown; name?: unknown };
    chain.push({ code: typeof x.code === "string" ? x.code : "", name: typeof x.name === "string" ? x.name : "" });
  }
  const known = chain.find((l) => NO_ANSWER.has(l.code));
  if (known) return NO_ANSWER.get(known.code)!;
  if (chain.some((l) => l.name === "TimeoutError" || l.name === "AbortError")) return ["no answer in time", "timeout"];
  if (chain.some((l) => CERTIFICATE.test(l.code))) return ["its TLS certificate could not be verified", "tls"];
  if (chain.some((l) => l.code.startsWith("ERR_SSL_"))) return ["the secure connection could not be set up", "tls"];
  const other = chain.find((l) => /^[A-Z][A-Z0-9_]{2,}$/.test(l.code));
  return [other ? `no connection: ${other.code}` : "no connection", "other"];
}

/**
 * Why a request got no answer, in plain words. Read from the error codes and names of the error and its causes
 * (fetch keeps the network error in a cause), never from message text: a host name such as ssl.invalid or
 * timeout.invalid is in the message. A code without words follows "no connection".
 */
export const whyNoAnswer = (err: unknown): string => noAnswer(err)[0];

/** The same, as a code (NoAnswerReason). */
export const noAnswerReason = (err: unknown): NoAnswerReason => noAnswer(err)[1];

/** How much of a robots.txt is read: RFC 9309 asks for at least 500 KiB; the rest of a longer file is left out. */
export const ROBOTS_MAX_BYTES = 512 * 1024;

/**
 * The site's robots.txt rules. One the site does not have (a 4xx) sets none (RFC 9309, "unavailable"), as one the
 * guard refuses on the site's own host (the start page is refused the same, with the guard's words) and one that
 * redirects too many times. One that redirects to another host the guard refuses (a private address) cannot be read,
 * so its rules are unknown: it throws RobotsUnreachable, as one that answers a server error or 429 (RFC 9309,
 * "unreachable": nothing may be crawled); a site that does not answer at all throws SiteUnreachable, with its cause. A
 * file longer than ROBOTS_MAX_BYTES is read up to there, its last line cut off (RFC 9309, 2.5).
 */
export async function fetchRobots(origin: string, opts: Pick<SafeFetchOptions, "allowPrivate" | "timeoutMs" | "signal" | "onRequest">): Promise<Robots> {
  let res: Awaited<ReturnType<typeof safeFetch>>;
  try {
    res = await safeFetch(`${origin}/robots.txt`, { ...opts, accept: "text/plain,*/*;q=0.5", maxBytes: ROBOTS_MAX_BYTES, keepBeginning: true });
  } catch (err) {
    const blocked = blockedBy(err);
    if (blocked) {
      if (blocked.host && blocked.host !== hostOf(new URL(origin))) throw new RobotsUnreachable("robots.txt redirects to an address this server does not call");
      return { allow: [], disallow: [], sitemaps: [] };
    }
    // Nothing answered: the address or the site is the problem, not its robots.txt.
    const [words, reason] = noAnswer(err);
    throw new SiteUnreachable(`the site does not answer at ${origin} (${words}), so no page was read and nothing changed`, origin, reason);
  }
  // 429 asks to come back later, as a server error does.
  if (res.status >= 500 || res.status === 429) throw new RobotsUnreachable(`robots.txt answered HTTP ${res.status}`, res.status);
  if (res.status >= 400) return { allow: [], disallow: [], sitemaps: [] };
  // A cut file: its last line may be cut in the middle (a Disallow of "/a" out of "/admin"), so it is left out.
  return parseRobots(res.truncated ? res.body.slice(0, Math.max(0, res.body.lastIndexOf("\n"))) : res.body);
}

/**
 * Visit pages from `seeds` with `concurrency` requests at a time, up to `maxPages`, in an order that does not
 * depend on how fast pages answer, so two crawls of an unchanged site read the same pages: the seeds in their
 * order first (the start page, then the pages of the site's sitemaps in sitemap order), then level by level the
 * pages linked from the level before, each level by address. `visit` fetches and stores one page and returns its
 * links; it handles its own page errors, so an error it throws ends the crawl. Returns how many pages were visited,
 * and `more` when it stopped at `maxPages` with pages found that it did not visit.
 */
export async function crawl(
  seeds: string[],
  o: { maxPages: number; concurrency?: number; accept: (url: string) => boolean },
  visit: (url: string) => Promise<string[]>,
): Promise<{ visited: number; more: boolean }> {
  const concurrency = o.concurrency ?? 4;
  const queued = new Set<string>();
  const pause = pauses();
  /** The addresses of `urls` not queued yet that the crawl may visit, in order; at most 5 times maxPages are kept. */
  const enqueue = async (urls: (string | null)[]): Promise<string[]> => {
    const level: string[] = [];
    for (const u of urls) {
      const turn = pause();
      if (turn) await turn;
      if (!u || queued.has(u) || queued.size >= o.maxPages * 5 || !o.accept(u)) continue;
      queued.add(u);
      level.push(u);
    }
    return level;
  };
  let level = await enqueue(seeds.map((s) => normalizeUrl(s)));
  let visited = 0;
  while (level.length) {
    const batch = level.slice(0, o.maxPages - visited);
    const links = await visitAll(batch, concurrency, visit);
    visited += batch.length;
    if (batch.length < level.length) return { visited, more: true };
    const found = new Set<string>();
    for (const [i, url] of batch.entries()) {
      for (const l of links[i]!) {
        const turn = pause();
        if (turn) await turn;
        const u = normalizeUrl(l, url);
        if (u) found.add(u);
      }
    }
    // Code-unit order, the same on every server whatever its locale.
    level = await enqueue([...found].sort((a, b) => (a < b ? -1 : a > b ? 1 : 0)));
    if (visited >= o.maxPages) return { visited, more: level.length > 0 };
  }
  return { visited, more: false };
}

/**
 * Visits `urls` in their order, `concurrency` at a time, and returns the links of each, by position. After the
 * first error a visit throws, no new visit starts, and it rejects with that error once those under way settle.
 */
function visitAll(urls: string[], concurrency: number, visit: (url: string) => Promise<string[]>): Promise<string[][]> {
  const links: string[][] = new Array(urls.length);
  let next = 0;
  let inFlight = 0;
  let failure: { error: unknown } | null = null;
  return new Promise((resolve, reject) => {
    const pump = () => {
      while (!failure && inFlight < concurrency && next < urls.length) {
        const i = next++;
        inFlight++;
        visit(urls[i]!)
          .then((l) => {
            links[i] = l;
          })
          .catch((error: unknown) => {
            failure ??= { error };
          })
          .finally(() => {
            inFlight--;
            pump();
          });
      }
      if (inFlight === 0 && (failure || next >= urls.length)) {
        if (failure) reject(failure.error);
        else resolve(links);
      }
    };
    pump();
  });
}
