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
import { pauses } from "./crawl.js";
import { extractDocument } from "./extract.js";
import { passageMatcher } from "./relevance.js";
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
function fitTo(query: string): (title: string, heading: string | null, content: string) => number {
  const match = passageMatcher(query);
  return (title, heading, content) => {
    const named = match({ title, heading, content }, null).topic ?? 0;
    // The share of the query's words found anywhere in the passage (title, heading or text).
    const anywhere = match({ title: `${title} ${heading ?? ""} ${content}`, heading: null, content: "" }, null).topic ?? 0;
    return Math.round((0.5 * named + anywhere) * 1e4) / 1e4;
  };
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

/** A list item's first line: «- », «– », «* », «+ », «• », «1. », «1) » or «a) », then its text. */
const LIST_ITEM = /^\s*(?:[-–*+•]|\d{1,3}[.)]|[a-z]\))[^\S\n]+\S/u;
/** A longer lead-in is not carried: a passage grows by at most this and a line end. */
const LEAD_IN_CHARS = 200;
/** A line that ends a sentence or a list item: the lines of a lead-in come after it. */
const ENDS_SENTENCE = /[.!?;:]$/u;

/** A passage of a page as chunkText cuts it (`section`: its section's place, as two sections can share a heading). */
type Piece = { heading: string | null; content: string; section?: number | undefined };

/** A passage's lead-in, and whether the next passage may have it too. */
type LeadIn = { text: string; goesOn: boolean } | null;

/**
 * The sentence that introduces a list («Per chi lavora all'estero, la domanda deve essere:») when the cut between two
 * passages of one section of a page left it in the first, after nothing but the list's first items if any, and the
 * list going on at the start of the next: carried to the top of the next, so its items keep who or what they are for.
 * Its last line ends in ":"; text with hard line breaks (a PDF's) has the sentence over several lines, and as many of
 * them as fit are taken. A list longer than a passage keeps it in each later passage that starts with one of its items,
 * while the passages between hold nothing but list. One that starts inside an item (chunkText cuts a long list between
 * sentences, else at a space) has none, nor have those after it.
 *
 * Nested lists are written flat, so a line that ends in ":" after an item of the section may introduce a list inside
 * that item, whether it is an item itself, its second paragraph or line, or a paragraph between two lists. It is a
 * lead-in only as the last line before the cut: once items follow it, nobody can tell which are its own and which the
 * outer list's, and a wrong lead-in is worse than none.
 *
 * Give it a page's passages one after the other: it returns each one's lead-in, or null.
 */
export function leadIns(): (passage: Piece) => string | null {
  let previous: Piece | undefined;
  let lead: LeadIn = null;
  // Whether an item stands before the previous passage, in its section.
  let listed = false;
  return (passage) => {
    const before = previous && previous.heading === passage.heading && previous.section === passage.section ? previous : null;
    const lines = before ? before.content.trimEnd().split("\n").map((l) => l.trim()) : [];
    lead = before && LIST_ITEM.test(passage.content) ? leadInOf(lines, listed, lead?.goesOn ? lead : null) : null;
    listed = before !== null && (listed || lines.some(inItem));
    previous = passage;
    return lead?.text ?? null;
  };
}

/** Whether a line begins an item, also one whose dash stands alone (its text is in a block of its own, below it). */
const inItem = (line: string) => line === "-" || LIST_ITEM.test(line);

/** The lead-in for a list that goes on after `lines`, a passage that had `carried` itself (see leadIns). */
function leadInOf(lines: string[], listed: boolean, carried: LeadIn): LeadIn {
  const last = lines.length - 1;
  let end = last;
  if (LIST_ITEM.test(lines[end]!) && lines[end]!.endsWith(":")) return lines[end]!.length <= LEAD_IN_CHARS ? { text: lines[end]!, goesOn: false } : null;
  while (end >= 0 && (!lines[end] || LIST_ITEM.test(lines[end]!))) if (lines[end--]!.endsWith(":")) return null;
  let text = lines[end] ?? "";
  if (text.length > 1 && text.length <= LEAD_IN_CHARS && text.endsWith(":")) {
    const inList = listed || lines.slice(0, end).some(inItem);
    if (inList && end < last) return null;
    for (let i = end - 1; i >= 0; i--) {
      const line = lines[i]!;
      if (!line || ENDS_SENTENCE.test(line) || LIST_ITEM.test(line) || line.length + 1 + text.length > LEAD_IN_CHARS) break;
      text = `${line}\n${text}`;
    }
    return { text, goesOn: !inList };
  }
  const onlyList = lines.join("\n").split(/\n{2,}/).every((p) => LIST_ITEM.test(p));
  return onlyList && !lines.some((l) => l.endsWith(":")) ? carried : null;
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
    /** Pages the organization left out of its answers (leftOutAddresses): not read, nor used when another address leads there. */
    leftOut?: ((address: string) => boolean) | null;
  },
): Promise<SourcePassage[]> {
  const read = o.read ?? readOfficialPage;
  const seen = new Set<string>();
  const pages: { url: URL; title: string }[] = [];
  for (const r of results) {
    const url = officialUrl(servedAddress(r.url), o.domains);
    if (!url || seen.has(url.href) || o.leftOut?.(url.href)) continue;
    seen.add(url.href);
    pages.push({ url, title: r.title.trim() });
    if (pages.length >= OFFICIAL_LIMITS.pages) break;
  }
  const read_ = await Promise.allSettled(
    pages.map(async (p) => {
      const doc = await read(p.url.href, { domains: o.domains, signal: o.signal });
      if (doc.status < 200 || doc.status >= 300) throw new Error(`HTTP ${doc.status}`);
      const final = officialUrl(doc.url, o.domains);
      if (!final) throw new FetchBlockedError("an address outside the official websites");
      if (o.leftOut?.(final.href)) throw new Error("a page left out of the answers");
      const text = await extractDocument(doc.bytes, { contentType: doc.contentType, name: final.pathname, baseUrl: final.href, signal: o.signal });
      return { url: final, title: text.title?.trim() || p.title || shownHost(final.hostname), doc: text };
    }),
  );
  type Candidate = { url: URL; title: string; doc: { published?: string | null; modified?: string | null }; heading: string | null; content: string; leadIn: string | null; fit: number; whole: boolean };
  const candidates: Candidate[] = [];
  const fit = fitTo(query);
  // A long page has thousands of passages: the others' requests have their turn meanwhile, and a stopped answer ends.
  const pause = pauses();
  for (const [i, r] of read_.entries()) {
    if (r.status === "rejected") {
      o.onSkip?.(pages[i]!.url.href, r.reason);
      continue;
    }
    const { url, title, doc } = r.value;
    if (!doc.text.trim()) {
      o.onSkip?.(url.href, "no text");
      continue;
    }
    // Short or long by its whole text: a long page with many small sections is not given as a short one.
    const whole = doc.text.length <= OFFICIAL_LIMITS.wholePage;
    const chunks = chunkText(doc.text, title);
    const leadIn = leadIns();
    const all: { c: (typeof chunks)[number]; at: number; leadIn: string | null; fit: number }[] = [];
    for (const [at, c] of chunks.entries()) {
      all.push({ c, at, leadIn: leadIn(c), fit: fit(title, c.heading, c.content) });
      const turn = pause();
      if (turn) {
        await turn;
        o.signal.throwIfAborted();
      }
    }
    const kept = whole ? all : all.sort((a, b) => b.fit - a.fit || a.at - b.at).slice(0, OFFICIAL_LIMITS.compared).sort((a, b) => a.at - b.at);
    for (const { c, leadIn, fit: f } of kept) candidates.push({ url, title, doc, heading: c.heading, content: c.content, leadIn, fit: f, whole });
  }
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
  // Pages by their best passage; a page none of whose passages fits (by words, without a model) is left out.
  const byPage = new Map<string, { at: number[]; best: number; whole: boolean }>();
  candidates.forEach((c, i) => {
    const p = byPage.get(c.url.href) ?? { at: [], best: -Infinity, whole: c.whole };
    p.at.push(i);
    if (similar || c.fit > 0) p.best = Math.max(p.best, score(i));
    byPage.set(c.url.href, p);
  });
  const found: SourcePassage[] = [];
  let chars = 0;
  for (const p of [...byPage.values()].filter((x) => x.best > -Infinity).sort((a, b) => b.best - a.best)) {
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
      // A list's lead-in left in the passage before goes first (the total of all passages counts it).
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
