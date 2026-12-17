/**
 * Official public websites outside the organisation's own sources (1.0.50). When a question is about a rule, a fee or
 * a procedure that a national or regional body sets and the site does not publish (or not up to date), the model may
 * search the official websites the assistant lists (OfficialSources): a provider's web search finds the pages (only
 * their addresses and titles are used), this server reads them like any page, under the same address checks, and
 * gives the model the passages that fit the question, each marked with the site it comes from. Nothing is stored in
 * the index: a page is read when it is asked about, so it is as current as the site.
 */
import { createHash } from "node:crypto";
import { domainToUnicode } from "node:url";
import { parse } from "tldts";
import type { EmbeddingModel, SourcePassage, WebResult } from "../models/types.js";
import { chunkText } from "./chunk.js";
import { extractDocument } from "./extract.js";
import { passageMatch } from "./relevance.js";
import { FetchBlockedError, safeFetch, type FetchedDocument } from "./safeFetch.js";

/**
 * How much one search reads and gives: results asked of the search, pages read, passages of a long page, passages and
 * characters in all (about 2,500 tokens). A short page is given whole, as a person would read it: its words need not
 * be the query's ("costo" and «la somma di € 16,79»).
 */
export const OFFICIAL_LIMITS = {
  results: 6,
  pages: 3,
  perPage: 3,
  passages: 8,
  chars: 9000,
  /** A page with no more text than this is given whole. */
  wholePage: 5000,
  /** A larger page (or PDF) is not read. */
  pageBytes: 4 * 1024 * 1024,
  pageTimeoutMs: 8000,
  /** A passage longer than this is cut. */
  passageChars: 1600,
  /** Passages of one long page compared in meaning with the query: those whose words fit best (the first ones on a tie). */
  compared: 40,
} as const;

/**
 * Hosts where anyone can have a site that the public suffix list does not name as such (it names github.io,
 * blogspot.com, netlify.app…): never official, as a whole or under a listed domain. Blogger in any country
 * (blogspot.it, blogspot.de…) counts too (platformOf).
 */
export const PLATFORM_HOSTS: readonly string[] = [
  "wordpress.com", "sites.google.com", "docs.google.com", "drive.google.com", "blogspot.com", "blogspot.it", "weebly.com",
  "weeblysite.com", "medium.com", "netlify.app", "vercel.app", "pages.dev", "github.io",
];

/**
 * Public suffixes under which, by their registry's own rules, only public bodies can register a name: listed whole,
 * an official website covers every name registered under them. Any other public suffix is refused (refusedDomains),
 * since which names under an ending belong to a government cannot be told from its letters (go.it is Gorizia's
 * geographic ending, as roma.it is Rome's). Add one only with its registry's source.
 * - gov.it: AgID's rules (Determinazioni 36/2018 and 130/2022), with the registry run for AgID by IIT-CNR (nic.it)
 *   since July 2022: the public administrations of the list of L. 196/2009 art. 1 c. 3, and since 130/2022 some other
 *   public bodies; public bodies only (https://www.agid.gov.it/it/piattaforme/registrazione-al-dominio-govit).
 * - gov.uk: Cabinet Office, only listed public sector bodies
 *   (https://www.gov.uk/guidance/check-if-your-organisation-can-get-a-govuk-domain-name).
 * - gouv.fr: Afnic naming charter art. 2.5, reserved to the French government
 *   (https://www.afnic.fr/wp-media/uploads/2026/07/afnic-charte-de-nommage-06-07-2026.pdf).
 * - gob.es: Orden ITC/1542/2005, Spanish public administrations and the public-law bodies under them
 *   (https://www.boe.es/eli/es/o/2005/05/19/itc1542).
 * - govt.nz: moderated, reserved to statutory entities and government programmes
 *   (https://dns.govt.nz/standards-and-guidance/technology-and-architecture/domain-names/policy-for-moderation-and-registration-of-govt-nz-internet-domain-names).
 * - go.jp: JPRS, Japanese government authorities and the bodies under their jurisdiction
 *   (https://jprs.co.jp/en/jpdomain.html).
 */
export const GOVERNMENT_SUFFIXES: ReadonlySet<string> = new Set(["gov.it", "gov.uk", "gouv.fr", "gob.es", "govt.nz", "go.jp"]);

/** A host as visitors read it: an internationalised name in its own letters (xn--mnchen-3ya.de: münchen.de). */
export const shownHost = (host: string): string => domainToUnicode(host) || host.toLowerCase();

/** Labels of a host name, lower case, without a trailing dot. */
const labelsOf = (host: string) => host.toLowerCase().replace(/\.$/, "").split(".");

/** `host` is `domain` or under it, label by label. */
const under = (host: string, domain: string) => {
  const h = labelsOf(host);
  const d = labelsOf(domain);
  return h.length >= d.length && h.slice(h.length - d.length).join(".") === d.join(".");
};

/**
 * A host's place in the public suffix list (ICANN and private sections): its public suffix and its registrable
 * domain. Null for what is not on a public suffix the list knows (intranet.local, metadata.google.internal,
 * localhost), an IP address, or a public suffix itself.
 */
export function publicHost(host: string): { host: string; suffix: string; domain: string; isPrivate: boolean } | null {
  const h = labelsOf(host).join(".");
  const p = parse(h, { allowPrivateDomains: true });
  if (p.isIp || !p.domain || !p.publicSuffix || (!p.isIcann && !p.isPrivate)) return null;
  return { host: h, suffix: p.publicSuffix, domain: p.domain, isPrivate: !!p.isPrivate };
}

/** The platform where anyone can have a site that `host` is, or is on (PLATFORM_HOSTS, Blogger in any country); null when none. */
export function platformOf(host: string): string | null {
  const listed = PLATFORM_HOSTS.find((x) => under(host, x));
  if (listed) return listed;
  const p = parse(labelsOf(host).join("."), { allowPrivateDomains: true });
  return p.domainWithoutSuffix === "blogspot" && p.domain ? p.domain : null;
}

/**
 * The domain of `domains` that `host` is, or is under, label by label; null when none. Decided with the public suffix
 * list: the host must be on a public suffix it knows, and a listed domain covers only the registrable domain it names
 * (its subdomains included). A government's own suffix listed whole (GOVERNMENT_SUFFIXES: gov.it) covers the names
 * registered right under it, at any depth; any other public suffix listed (go.it, saved before it was refused) covers
 * nothing. A site under a platform's ending inside a listed domain (bucket.s3.amazonaws.com under amazonaws.com, or
 * x.service.gov.uk under gov.uk) is never covered, nor a platform where anyone can have a site (a Google Site or Doc
 * under google.com).
 */
export function officialDomainOf(host: string, domains: readonly string[]): string | null {
  const p = publicHost(host);
  if (!p || platformOf(p.host)) return null;
  for (const d of domains) {
    if (!under(p.host, d)) continue;
    // A public suffix listed has no registrable domain (null): it covers nothing, but for a government's own.
    const listed = parse(d, { allowPrivateDomains: true });
    if (listed.domain !== null ? listed.domain === p.domain : GOVERNMENT_SUFFIXES.has(d) && p.suffix === d) return d;
  }
  return null;
}

/** The address of an official page, when it may be read: https, on one of the domains, no user name or password. */
export function officialUrl(raw: string, domains: readonly string[]): URL | null {
  let u: URL;
  try {
    u = new URL(raw);
  } catch {
    return null;
  }
  if (u.protocol !== "https:" || u.username || u.password || !officialDomainOf(u.hostname, domains)) return null;
  u.hash = "";
  return u;
}

/**
 * A search result's address as the website serves it. Search indexes rewrite some addresses: Normattiva's
 * `N2Ls?urn:nir:stato:legge:1990-08-07;241~art2` comes back as `N2Ls?urn%3Anir%3A…1990-08-07=&241%7Eart2%21vig=` (the
 * URN cut at its ";", its parts reordered or encoded), which opens an error page, and on `normattiva.it`, a host
 * with no address of its own. Other addresses are kept as they are.
 */
export function servedAddress(raw: string): string {
  let u: URL;
  try {
    u = new URL(raw);
  } catch {
    return raw;
  }
  const host = u.hostname.toLowerCase();
  if (host !== "normattiva.it" && host !== "www.normattiva.it") return raw;
  u.hostname = "www.normattiva.it";
  const query = u.search.slice(1);
  if (u.pathname === "/uri-res/N2Ls" && query && !query.startsWith("urn:nir:")) {
    let parts: string[];
    try {
      parts = query.split("&").map((x) => decodeURIComponent(x).replace(/=$/, "")).filter(Boolean);
    } catch {
      return u.href;
    }
    const urn = parts.find((x) => x.startsWith("urn:nir:"));
    const rest = parts.filter((x) => x !== urn);
    // Only the cut URN as seen ("<authority>:<type>:<date>" and "<number>[~art…][!vig=…]"): anything else is left alone.
    if (urn && /^urn:nir:[a-z.]+:[a-z.]+:\d{4}-\d{2}-\d{2}$/.test(urn) && rest.length === 1 && /^\d+[\w~:]*(?:!vig=?[\d-]*)?$/.test(rest[0]!)) {
      // An empty "!vig=" asks for the text in force today, as no date does.
      return `${u.origin}/uri-res/N2Ls?${urn};${rest[0]!.replace(/!vig=?$/, "")}`;
    }
  }
  return u.href;
}

/** A page's id among the passages of an answer (citations carry it; it names no document of the index). */
export const officialDocumentId = (url: string): string => `web_${createHash("sha256").update(url).digest("hex").slice(0, 32)}`;

/** Query parameters that hold the words of a site's own search. */
const SEARCH_PARAMS = new Set(["q", "query", "search", "s", "keys", "keyword", "keywords", "searchtext", "searchterm", "search_api_fulltext", "fulltext", "testo", "cerca", "ricerca"]);
/** A site's own search as the first part of its path, after a language or two: /ricerca/…, /cerca, /it/it/ricerca.html. */
const SEARCH_PATH = /^\/(?:[a-z]{2}\/){0,2}(?:ricerca|cerca|search|risultati-ricerca|search-results|suche|recherche|buscar)(?:\.[a-z]{2,5})?(?:\/|$)/i;

/**
 * A page of a site's own search results (Normattiva's /ricerca/…, ARERA's /cerca?…, any address with search words in
 * its query): a list of other pages, never read. Its words were someone's search, not what the site says.
 */
export function isSearchPage(u: URL): boolean {
  for (const [k, v] of u.searchParams) if (v.trim() && SEARCH_PARAMS.has(k.toLowerCase())) return true;
  return SEARCH_PATH.test(u.pathname);
}

/** Session ids some servers write into addresses (`;jsessionid=…`, `?PHPSESSID=…`). */
const SESSION_PARAM = /^(?:jsessionid|phpsessid|sessionid)$/i;

/** The address without a session id: copies of one page (one PDF) that differ only by it are one page. */
export function withoutSession(u: URL): URL {
  const v = new URL(u.href);
  v.pathname = v.pathname.replace(/;(?:jsessionid|phpsessid)=[^/;]*/gi, "");
  const pairs = v.search.slice(1).split("&");
  const kept = pairs.filter((p) => !SESSION_PARAM.test(p.split("=")[0]!));
  // Only when one was there: the other pairs keep their exact text (Normattiva's URNs).
  if (kept.length !== pairs.length) v.search = kept.length ? `?${kept.join("&")}` : "";
  return v;
}

/** Language codes a site puts at the start of its paths (/en/, /it/it/). */
const PATH_LANGUAGES = new Set(["it", "en", "de", "fr", "es", "pt", "nl", "sl", "hr", "ro", "pl", "el", "uk", "ru", "ar", "zh", "ja", "sq", "cs", "sk", "hu", "bg", "sv", "da", "fi", "et", "lv", "lt", "mt"]);

/** The language of a page by its address: the first part of its path when that is a language code, else null. */
export function pathLanguage(u: URL): string | null {
  const first = u.pathname.split("/")[1]?.toLowerCase() ?? "";
  return PATH_LANGUAGES.has(first) ? first : null;
}

/** The language a page says it is in: `<html lang>` in its first bytes, else its address (pathLanguage); null when neither says. */
export function pageLanguage(u: URL, doc: { bytes: Uint8Array; contentType: string }): string | null {
  if (/html/i.test(doc.contentType)) {
    const head = Buffer.from(doc.bytes.subarray(0, 16_384)).toString("latin1");
    const m = /<html\b[^>]*?\slang\s*=\s*["']?([a-z]{2,3})\b/i.exec(head);
    if (m) return m[1]!.toLowerCase();
  }
  return pathLanguage(u);
}

/** How much of a page is searched for its alternates: its head, up to this many bytes (portals put scripts there). */
const HEAD_BYTES = 131_072;

/**
 * The versions of a page in other languages that it lists in its head (`<link rel="alternate" hreflang="it"
 * href="…">`, as multilingual sites write them), by language code (`it` for `it-IT`); the first one of each.
 */
export function pageAlternates(doc: { bytes: Uint8Array; contentType: string }, base: URL): Map<string, URL> {
  const out = new Map<string, URL>();
  if (!/html/i.test(doc.contentType)) return out;
  const text = Buffer.from(doc.bytes.subarray(0, HEAD_BYTES)).toString("utf8");
  const end = text.search(/<\/head\s*>/i);
  for (const [tag] of (end >= 0 ? text.slice(0, end) : text).matchAll(/<link\b[^>]*>/gi)) {
    const attr: Record<string, string> = {};
    for (const m of tag.matchAll(/\s([a-z-]+)\s*=\s*(?:"([^"]*)"|'([^']*)'|([^\s"'>]+))/gi)) attr[m[1]!.toLowerCase()] = m[2] ?? m[3] ?? m[4] ?? "";
    if (!attr.rel?.toLowerCase().split(/\s+/).includes("alternate") || !attr.href) continue;
    const lang = /^([a-z]{2,3})(?:[-_]|$)/i.exec(attr.hreflang ?? "")?.[1]?.toLowerCase();
    if (!lang || out.has(lang)) continue;
    try {
      out.set(lang, new URL(attr.href.replace(/&amp;/g, "&"), base));
    } catch {
      // An address that does not read as one is no alternate.
    }
  }
  return out;
}

/**
 * Local offices of national bodies, by the registrable domain they are under: an embassy, a consulate or a cultural
 * institute abroad (ambatene.esteri.it, consmonaco.esteri.it, iiclondra.esteri.it), the questura of one city
 * (questure.poliziadistato.it). A visitor asking a national rule wants the national page: these come after it. Add one
 * with a page that shows it.
 */
const LOCAL_OFFICES: Readonly<Record<string, RegExp>> = {
  "esteri.it": /^(?:amb|cons|iic)[a-z]/,
  "poliziadistato.it": /^questure$/,
};

/** True for a page of a local office of a national body (LOCAL_OFFICES). */
export function isLocalOffice(u: URL): boolean {
  const p = publicHost(u.hostname);
  const rule = p && LOCAL_OFFICES[p.domain];
  if (!p || !rule || p.host === p.domain) return false;
  return rule.test(p.host.slice(0, -p.domain.length - 1).split(".").at(-1)!);
}

/** A page older than this (by the date it declares, or the search's) comes after newer ones: rules and fees change. */
export const OLD_PAGE_DAYS = 730;

/**
 * The day a search result says its page is from (`age`, as the provider wrote it: «April 30, 2025», «2025-04-30»,
 * «3 months ago»), YYYY-MM-DD; null when it says nothing that reads as a day.
 */
export function ageDay(age: string | null | undefined, now: Date): string | null {
  const a = age?.trim();
  if (!a) return null;
  const rel = /^(\d{1,4})\s+(day|week|month|year)s?\s+ago$/i.exec(a);
  if (rel) {
    const d = new Date(now);
    const n = Number(rel[1]);
    const unit = rel[2]!.toLowerCase();
    if (unit === "day") d.setUTCDate(d.getUTCDate() - n);
    else if (unit === "week") d.setUTCDate(d.getUTCDate() - 7 * n);
    else if (unit === "month") d.setUTCMonth(d.getUTCMonth() - n);
    else d.setUTCFullYear(d.getUTCFullYear() - n);
    return d.toISOString().slice(0, 10);
  }
  // An absolute date with a four-digit year (English month names or ISO); anything else is not trusted.
  if (!/\b(?:19|20)\d{2}\b/.test(a)) return null;
  const t = Date.parse(/^\d{4}-\d{2}-\d{2}$/.test(a) ? `${a}T00:00:00Z` : /^\d{4}-\d{2}-\d{2}T/.test(a) ? (/(?:Z|[+-]\d{2}:?\d{2})$/i.test(a) ? a : `${a}Z`) : `${a} UTC`);
  return Number.isFinite(t) && t <= now.getTime() + 86_400_000 ? new Date(t).toISOString().slice(0, 10) : null;
}

/** Reads one official page. Every request, redirects included, must stay on https and on the domains. */
export type OfficialPageReader = (url: string, o: { domains: readonly string[]; signal: AbortSignal }) => Promise<FetchedDocument>;

export const readOfficialPage: OfficialPageReader = (url, o) =>
  safeFetch(url, {
    // Public websites only: never an address of the server's own network, whatever the server allows elsewhere.
    allowPrivate: false,
    maxBytes: OFFICIAL_LIMITS.pageBytes,
    timeoutMs: OFFICIAL_LIMITS.pageTimeoutMs,
    maxRedirects: 3,
    signal: o.signal,
    accept: "text/html,application/xhtml+xml,application/pdf;q=0.9,text/plain;q=0.8",
    onRequest: (u) => {
      if (u.protocol !== "https:" || !officialDomainOf(u.hostname, o.domains)) throw new FetchBlockedError("an address outside the official websites");
    },
  });

/** How well a passage fits the query, 0 to 1: its words in the page title or section heading count most, in the text too. */
function fit(query: string, title: string, heading: string | null, content: string): number {
  const named = passageMatch(query, { title, heading, content }, null).topic ?? 0;
  // The share of the query's words found anywhere in the passage (title, heading or text).
  const anywhere = passageMatch(query, { title: `${title} ${heading ?? ""} ${content}`, heading: null, content: "" }, null).topic ?? 0;
  return Math.round((0.5 * named + anywhere) * 1e4) / 1e4;
}

/** How close in meaning each text is to the query (cosine, about 0 to 1), in their order; null when it cannot say. */
export type MeaningScorer = (query: string, texts: string[], signal: AbortSignal) => Promise<number[] | null>;

const cosine = (a: number[], b: number[]) => {
  let dot = 0;
  let na = 0;
  let nb = 0;
  for (let i = 0; i < Math.min(a.length, b.length); i++) {
    dot += a[i]! * b[i]!;
    na += a[i]! * a[i]!;
    nb += b[i]! * b[i]!;
  }
  return na && nb ? dot / Math.sqrt(na * nb) : 0;
};

/**
 * The embedding model's comparison: a page in another language than the query, or in other words ("costo" and «la
 * somma di € 16,79»), still gives the passage that answers. None without an embedding model.
 */
export function embeddingScorer(model: EmbeddingModel | null): MeaningScorer | undefined {
  if (!model) return undefined;
  return async (query, texts, signal) => {
    const v = await model.embed([query, ...texts], AbortSignal.any([signal, AbortSignal.timeout(10_000)]));
    if (v.length !== texts.length + 1 || !v[0]?.length) return null;
    return texts.map((_, i) => cosine(v[0]!, v[i + 1] ?? []));
  };
}

const clip = (s: string, n: number) => (s.length > n ? `${s.slice(0, n).replace(/\s+\S*$/, "")}…` : s);

/** A list item's first line: «- », «– », «* », «+ », «• », «1. », «1) » or «a) ». */
const LIST_ITEM = /^\s*(?:[-–*+•]|\d{1,3}[.)]|[a-z]\))\s+\S/u;
/** A longer lead-in is not carried: a passage grows by at most this. */
const LEAD_IN_CHARS = 200;
/** A line that ends a sentence or a list item: the lines of a lead-in come after it. */
const ENDS_SENTENCE = /[.!?;:]$/u;

/** A passage of a page as chunkText cuts it (`section`: its section's place, as two sections can share a heading). */
type Piece = { heading: string | null; content: string; section?: number | undefined };
const startsList = (p: Piece) => LIST_ITEM.test(p.content.split("\n").find((l) => l.trim()) ?? "");
const sameSection = (a: Piece, b: Piece) => a.heading === b.heading && a.section === b.section;

/**
 * The sentence that introduces a list («Per chi lavora all'estero, la domanda deve essere:») when the cut between two
 * passages of one section of a page left it in the first, after nothing but the list's first items if any, and the
 * list going on at the start of the next: carried to the top of the next, so its items keep who or what they are for.
 * Its last line ends in ":"; text with hard line breaks (a PDF's) has the sentence over several lines, and as many of
 * them as fit are taken. Null for anything else.
 */
export function leadInOf(previous: Piece | undefined, passage: Piece): string | null {
  if (!previous || !sameSection(previous, passage) || !startsList(passage)) return null;
  const lines = previous.content.trimEnd().split("\n").map((l) => l.trim());
  let end = lines.length - 1;
  // An item that ends in ":" introduces the items under it.
  while (end >= 0 && (!lines[end] || (LIST_ITEM.test(lines[end]!) && !lines[end]!.endsWith(":")))) end--;
  let lead = lines[end] ?? "";
  if (lead.length <= 1 || lead.length > LEAD_IN_CHARS || !lead.endsWith(":")) return null;
  for (let i = end - 1; i >= 0; i--) {
    const line = lines[i]!;
    if (!line || ENDS_SENTENCE.test(line) || LIST_ITEM.test(line) || line.length + 1 + lead.length > LEAD_IN_CHARS) break;
    lead = `${line}\n${lead}`;
  }
  return lead;
}

/**
 * The lead-in of each passage of a page (leadInOf). A list longer than a passage keeps it in every passage it goes on
 * in: one that starts with a list item, after a passage of the same section that had it and holds nothing but list.
 */
export function leadIns(pieces: readonly Piece[]): (string | null)[] {
  const out: (string | null)[] = [];
  for (const [at, p] of pieces.entries()) {
    const before = pieces[at - 1];
    const carried = out[at - 1] ?? null;
    const goesOn = !!before && !!carried && sameSection(before, p) && startsList(p) && before.content.split(/\n{2,}/).every((x) => LIST_ITEM.test(x));
    out.push(leadInOf(before, p) ?? (goesOn ? carried : null));
  }
  return out;
}

/**
 * A passage as given, with its list's lead-in (if any) at the top: cut from its end at the passage's length plus the
 * lead-in's, so the lead-in never pushes the list's last item out and is never cut itself.
 */
export function withLeadIn(leadIn: string | null, content: string): string {
  return leadIn ? clip(`${leadIn}\n${content}`, OFFICIAL_LIMITS.passageChars + leadIn.length + 1) : clip(content, OFFICIAL_LIMITS.passageChars);
}

/**
 * The passages of the pages a search found that fit the query, best first (at most OFFICIAL_LIMITS.passages, and
 * OFFICIAL_LIMITS.perPage of one page), numbered 0: the caller numbers them after the sources it has. With `meaning`
 * they are ranked by meaning first and their words second; without it (or when it fails) by their words, and a
 * passage none of whose words fits is left out. A page that cannot be read (refused, too large, not a page, no text)
 * is left out; none is an error.
 *
 * A site's own search results are never read, and copies of a page that differ only by a session id are one page.
 * Pages in another language than the answer's (`language`), pages of a national body's local office, and pages older
 * than OLD_PAGE_DAYS (by the date they declare, else the search's) come after the others, in that order of weight:
 * they are read and given only when the others leave room. A page without a date of its own carries the search's. A
 * page in another language that lists its version in the answer's language (hreflang) is read in that version, so the
 * other language's page is given only where the answer's language has none.
 */
export async function officialPassages(
  results: WebResult[],
  query: string,
  o: {
    domains: readonly string[];
    signal: AbortSignal;
    read?: OfficialPageReader;
    meaning?: MeaningScorer;
    onSkip?: (url: string, why: unknown) => void;
    /** The answer's language (a code: «it», «en-GB»). */
    language?: string | null | undefined;
    now?: Date;
  },
): Promise<SourcePassage[]> {
  const read = o.read ?? readOfficialPage;
  const now = o.now ?? new Date();
  const answerIn = o.language?.toLowerCase().split(/[-_]/)[0] || null;
  /** In another language than the answer's: only when both are known. */
  const otherLanguage = (lang: string | null) => !!answerIn && !!lang && lang !== answerIn;
  const seen = new Set<string>();
  const listed: { url: URL; title: string; day: string | null }[] = [];
  for (const r of results) {
    const official = officialUrl(servedAddress(r.url), o.domains);
    if (!official) continue;
    if (isSearchPage(official)) {
      o.onSkip?.(official.href, "a search results page");
      continue;
    }
    const url = withoutSession(official);
    if (seen.has(url.href)) continue;
    seen.add(url.href);
    listed.push({ url, title: r.title.trim(), day: ageDay(r.age, now) });
  }
  /** Older than OLD_PAGE_DAYS on `day` (YYYY-MM-DD or an ISO time); false without a day. */
  const isOld = (day: string | null | undefined) => !!day && now.getTime() - Date.parse(day) > OLD_PAGE_DAYS * 86_400_000;
  // Weight: another language 4, a local office 2, old 1; the lower, the sooner. Before reading, by what the address and
  // the search say; after, by what the page says.
  const before = (p: (typeof listed)[number]) => (otherLanguage(pathLanguage(p.url)) ? 4 : 0) + (isLocalOffice(p.url) ? 2 : 0) + (isOld(p.day) ? 1 : 0);
  const pages = listed
    .map((p, i) => ({ p, i }))
    .sort((a, b) => before(a.p) - before(b.p) || a.i - b.i)
    .slice(0, OFFICIAL_LIMITS.pages)
    .map((x) => x.p);
  const read_ = await Promise.allSettled(
    pages.map(async (p) => {
      /** The page at `url`, as read: refused when it is not a page of the official websites or is a search's results. */
      const readPage = async (url: URL) => {
        const doc = await read(url.href, { domains: o.domains, signal: o.signal });
        if (doc.status < 200 || doc.status >= 300) throw new Error(`HTTP ${doc.status}`);
        const final = officialUrl(doc.url, o.domains);
        if (!final) throw new FetchBlockedError("an address outside the official websites");
        if (isSearchPage(final)) throw new Error("a search results page");
        return { doc, final };
      };
      let { doc, final } = await readPage(p.url);
      // A page in another language that lists its version in the answer's: that version is read instead (the same
      // page, in the visitor's language); when it cannot be read, the page as found.
      let swapped = false;
      const alternate = otherLanguage(pageLanguage(final, doc)) ? pageAlternates(doc, final).get(answerIn!) : undefined;
      const target = alternate && officialUrl(alternate.href, o.domains);
      if (target && !isSearchPage(target)) {
        const other = await readPage(withoutSession(target)).catch((err: unknown) => {
          if (o.signal.aborted) throw err;
          o.onSkip?.(target.href, err);
          return null;
        });
        if (other && !otherLanguage(pageLanguage(other.final, other.doc))) {
          ({ doc, final } = other);
          swapped = true;
        }
      }
      const text = await extractDocument(doc.bytes, { contentType: doc.contentType, name: final.pathname, baseUrl: final.href, signal: o.signal });
      // The search's title and date are of the page it found, not of its version read instead.
      const published = text.published ?? (text.modified || swapped ? null : p.day);
      const day = text.modified ?? published;
      const weight = (otherLanguage(pageLanguage(final, doc)) ? 4 : 0) + (isLocalOffice(final) ? 2 : 0) + (isOld(day) ? 1 : 0);
      return { url: final, title: text.title?.trim() || (swapped ? "" : p.title) || shownHost(final.hostname), doc: { ...text, published }, weight };
    }),
  );
  type Candidate = {
    url: URL;
    title: string;
    doc: { published?: string | null; modified?: string | null };
    heading: string | null;
    content: string;
    leadIn: string | null;
    fit: number;
    whole: boolean;
    weight: number;
  };
  const candidates: Candidate[] = [];
  // A page reached from two results (a redirect, a version in the answer's language) is given once.
  const given = new Set<string>();
  read_.forEach((r, i) => {
    if (r.status === "rejected") return o.onSkip?.(pages[i]!.url.href, r.reason);
    const { url, title, doc, weight } = r.value;
    if (given.has(url.href)) return o.onSkip?.(pages[i]!.url.href, "the same page as another result");
    given.add(url.href);
    if (!doc.text.trim()) return o.onSkip?.(url.href, "no text");
    // Short or long by its whole text: a long page with many small sections is not given as a short one.
    const whole = doc.text.length <= OFFICIAL_LIMITS.wholePage;
    const chunks = chunkText(doc.text, title);
    const leads = leadIns(chunks);
    const all = chunks.map((c, at) => ({ c, at, leadIn: leads[at] ?? null, fit: fit(query, title, c.heading, c.content) }));
    const kept = whole ? all : [...all].sort((a, b) => b.fit - a.fit || a.at - b.at).slice(0, OFFICIAL_LIMITS.compared).sort((a, b) => a.at - b.at);
    for (const { c, leadIn, fit: f } of kept) candidates.push({ url, title, doc, heading: c.heading, content: c.content, leadIn, fit: f, whole, weight });
  });
  let similar: number[] | null = null;
  if (o.meaning && candidates.length) {
    similar = await o
      .meaning(query, candidates.map((c) => [c.title, c.heading, c.content].filter(Boolean).join("\n").slice(0, 2000)), o.signal)
      .catch((err: unknown) => {
        if (o.signal.aborted) throw err;
        return null;
      });
    if (similar && similar.length !== candidates.length) similar = null;
  }
  const score = (i: number) => (similar ? similar[i]! + 0.25 * candidates[i]!.fit : candidates[i]!.fit);
  // Pages by their weight, then their best passage; a page none of whose passages fits (by words, without a model) is
  // left out.
  const byPage = new Map<string, { at: number[]; best: number; whole: boolean; weight: number }>();
  candidates.forEach((c, i) => {
    const p = byPage.get(c.url.href) ?? { at: [], best: -Infinity, whole: c.whole, weight: c.weight };
    p.at.push(i);
    if (similar || c.fit > 0) p.best = Math.max(p.best, score(i));
    byPage.set(c.url.href, p);
  });
  const found: SourcePassage[] = [];
  let chars = 0;
  for (const p of [...byPage.values()].filter((x) => x.best > -Infinity).sort((a, b) => a.weight - b.weight || b.best - a.best)) {
    // A short page whole, in its order, its sections joined up to a passage's length; of a long one, the passages that
    // fit best.
    const chosen: { heading: string | null; content: string; i: number }[] = [];
    if (p.whole) {
      for (const i of p.at) {
        const c = candidates[i]!;
        const last = chosen.at(-1);
        const part = last && c.heading && c.heading !== last.heading ? `${c.heading.split(" › ").at(-1)}\n${c.content}` : c.content;
        if (last && last.content.length + part.length + 2 <= OFFICIAL_LIMITS.passageChars) last.content += `\n\n${part}`;
        else chosen.push({ heading: c.heading, content: c.content, i });
      }
    } else {
      for (const i of p.at.filter((x) => similar || candidates[x]!.fit > 0).sort((a, b) => score(b) - score(a)).slice(0, OFFICIAL_LIMITS.perPage))
        chosen.push({ heading: candidates[i]!.heading, content: candidates[i]!.content, i });
    }
    for (const x of chosen) {
      const c = candidates[x.i]!;
      // A list's lead-in left in the passage before goes first (the total of all passages still applies).
      const content = withLeadIn(c.leadIn, x.content);
      if (found.length >= OFFICIAL_LIMITS.passages || chars + content.length > OFFICIAL_LIMITS.chars) break;
      chars += content.length;
      found.push({
        index: 0,
        documentId: officialDocumentId(c.url.href),
        title: c.title,
        url: c.url.href,
        heading: x.heading,
        content,
        published: c.doc.published ?? null,
        modified: c.doc.modified ?? null,
        official: c.url.hostname,
      });
    }
  }
  return found;
}
