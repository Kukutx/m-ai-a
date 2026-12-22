import { parse, type HTMLElement, type Node, NodeType, TextNode } from "node-html-parser";
import { eventRangeOf } from "./eventDates.js";
import { withoutLinkTargets } from "./tokenize.js";

export interface ExtractedPage {
  title: string;
  text: string;
  canonical: string | null;
  links: string[];
  /** `<meta name="robots">` asks crawlers not to index the page / not to follow its links. */
  noindex: boolean;
  nofollow: boolean;
  /** Publication / last-update dates the page declares in its metadata (ISO 8601), if any. */
  published: string | null;
  modified: string | null;
  /** When the page is one event (schema.org Event markup): its first and last day (YYYY-MM-DD); end null for one day. */
  eventStart: string | null;
  eventEnd: string | null;
}

/** The base address of HTML that has none (a Word file, an API field, an uploaded page): its relative links lead nowhere. */
export const NO_BASE_URL = "https://invalid.local/";

/**
 * How much of a page's HTML is read. Reading takes memory for what the parser builds of it: about 1 KB per element
 * (a start tag), 0.5 KB per text between two tags or comments, and 25 bytes per character, so a larger page is read up
 * to these (see cutHtml). The inside of comments and of script, style and noscript elements, which the parser skips
 * or drops, takes none and is not counted.
 */
export const HTML_LIMITS = { chars: 8 * 1024 * 1024, elements: 100_000, texts: 200_000 };

/** A whole number with thousands separators (8,388,608), the same on every runtime. */
const thousands = (n: number) => String(n).replace(/\B(?=(\d{3})+$)/g, ",");

/** HTML_LIMITS, as messages about a page too large to read whole give them. */
export const HTML_LIMITS_TEXT = `more than ${thousands(HTML_LIMITS.chars)} characters of HTML (scripts, styles, comments and noscript aside), ${thousands(HTML_LIMITS.elements)} elements or ${thousands(HTML_LIMITS.texts)} texts`;

/** Tag names match in any case on a page that writes some in capitals (see extractPage). */
const anyCase = (html: string) => /<\/?[A-Z]/.test(html);

/**
 * The beginning of `html` within `limits`, as node-html-parser reads it, ending before a tag or a comment (or inside a
 * text longer than the rest, never inside a character reference); `cut` when something was left out.
 */
export function cutHtml(html: string, limits = HTML_LIMITS): { html: string; cut: boolean } {
  const lowerCase = anyCase(html);
  let end = readableEnd(html, limits, lowerCase);
  // The beginning alone has no capitals: it is parsed with tag names as written, and measured so.
  if (end < html.length && lowerCase && !anyCase(html.slice(0, end))) end = readableEnd(html.slice(0, end), limits, false);
  return end < html.length ? { html: html.slice(0, end), cut: true } : { html, cut: false };
}

/** node-html-parser 9.0.7's start or end tag (its kMarkupPattern but the comment), tried where a `<` is. */
const PARSER_TAG = /<(\/?)([a-zA-Z][-.:0-9_a-zA-Z@\xB7\xC0-\xD6\xD8-\xF6\u00F8-\u03A1\u03A3-\u03D9\u03DB-\u03EF\u03F7-\u03FF\u0400-\u04FF\u0500-\u052F\u1D00-\u1D2B\u1D6B-\u1D77\u1D79-\u1D9A\u1E00-\u1E9B\u1F00-\u1F15\u1F18-\u1F1D\u1F20-\u1F45\u1F48-\u1F4D\u1F50-\u1F57\u1F59\u1F5B\u1F5D\u1F5F-\u1F7D\u1F80-\u1FB4\u1FB6-\u1FBC\u1FBE\u1FC2-\u1FC4\u1FC6-\u1FCC\u1FD0-\u1FD3\u1FD6-\u1FDB\u1FE0-\u1FEC\u1FF2-\u1FF4\u1FF6-\u1FFC\u2126\u212A-\u212B\u2132\u214E\u2160-\u2188\u2C60-\u2C7F\uA722-\uA787\uA78B-\uA78E\uA790-\uA7AD\uA7B0-\uA7B7\uA7F7-\uA7FF\uAB30-\uAB5A\uAB5C-\uAB5F\uAB64-\uAB65\uFB00-\uFB06\uFB13-\uFB17\uFF21-\uFF3A\uFF41-\uFF5A\x37F-\u1FFF\u200C-\u200D\u203F-\u2040\u2070-\u218F\u2C00-\u2FEF\u3001-\uD7FF\uF900-\uFDCF\uFDF0-\uFFFD]*)((?:\s+[^>]*?(?:(?:'[^']*')|(?:"[^"]*"))?)*)\s*(\/?)>/uy;
/** Elements the parser reads as one raw text up to the end tag as written: dropped, or kept as one text (pre). */
const RAW_TEXT = /^(?:script|style|noscript|pre)$/i;
/** The element the parser reads a page in. */
const FRAME = "documentfragmentcontainer";

/**
 * Where `html` must end for what the parser builds of it to stay within `limits`; its length when all of it does. As
 * node-html-parser 9.0.7 reads it (base_parse, in BROWSER_LIKE's options): each start tag is an element, each run of
 * characters between two tags, comments or CDATA sections is a text, and a raw-text element ends at its end tag.
 */
function readableEnd(html: string, limits: typeof HTML_LIMITS, lowerCase: boolean): number {
  const data = `<${FRAME}>${html}</${FRAME}>`;
  const offset = FRAME.length + 2;
  const page = (at: number) => Math.min(Math.max(at - offset, 0), html.length);
  const cdata = data.includes("<![CDATA[");
  // A comment or CDATA section ends at the first end after it: one with none after it is text (and so all later ones).
  const lastCommentEnd = data.lastIndexOf("-->");
  const lastCdataEnd = cdata ? data.lastIndexOf("]]>") : -1;
  let lower: string | undefined;
  let chars = 0;
  let elements = 0;
  let texts = 0;
  /** Counts the characters from `from` to `to`; where the page must end when they pass the limit, else -1. */
  const count = (from: number, to: number, divisible: boolean): number => {
    if (chars + (to - from) <= limits.chars) {
      chars += to - from;
      return -1;
    }
    if (!divisible) return page(from);
    let end = from + (limits.chars - chars);
    // Not inside a character reference, nor between the halves of a character.
    const amp = data.lastIndexOf("&", end - 1);
    if (amp >= from && /^#?[a-zA-Z0-9]*$/.test(data.slice(amp + 1, end))) end = amp;
    else if (end > from && /[\uDC00-\uDFFF]/.test(data[end]!) && /[\uD800-\uDBFF]/.test(data[end - 1]!)) end--;
    return page(end);
  };
  /** Where the text since the last markup starts (none before the first). */
  let textStart = -1;
  for (let at = data.indexOf("<"); at !== -1; ) {
    let markupEnd = -1;
    let tag: RegExpExecArray | null = null;
    if (data.startsWith("<!--", at) && at + 4 <= lastCommentEnd) markupEnd = data.indexOf("-->", at + 4) + 3;
    else if (cdata && data.startsWith("<![CDATA[", at) && at + 9 <= lastCdataEnd) markupEnd = data.indexOf("]]>", at + 9) + 3;
    else {
      PARSER_TAG.lastIndex = at;
      tag = PARSER_TAG.exec(data);
      if (tag) markupEnd = PARSER_TAG.lastIndex;
    }
    if (markupEnd === -1) {
      at = data.indexOf("<", at + 1);
      continue;
    }
    if (textStart > -1 && at > textStart) {
      if (++texts > limits.texts) return page(textStart);
      const end = count(textStart, at, true);
      if (end !== -1) return end;
    }
    textStart = markupEnd;
    let next = markupEnd;
    if (!tag) {
      // A CDATA section is a text; a comment is skipped.
      if (data[at + 2] === "[") {
        if (++texts > limits.texts) return page(at);
        const end = count(at, markupEnd, false);
        if (end !== -1) return end;
      }
    } else if (tag[2] !== FRAME) {
      if (!tag[1] && ++elements > limits.elements) return page(at);
      const end = count(at, markupEnd, false);
      if (end !== -1) return end;
      if (!tag[1] && RAW_TEXT.test(tag[2]!)) {
        // Its end tag as written, or on a page with capital tags in any case of A to Z (as the patched parser reads).
        const close = `</${lowerCase ? tag[2]!.toLowerCase() : tag[2]}>`;
        const closeAt = lowerCase ? (lower ??= data.replace(/[A-Z]+/g, (s) => s.toLowerCase())).indexOf(close, markupEnd) : data.indexOf(close, markupEnd);
        const textEnd = closeAt === -1 ? data.length - FRAME.length - 3 : closeAt;
        if (/^pre$/i.test(tag[2]!) && /\S/.test(data.slice(markupEnd, textEnd))) {
          if (++texts > limits.texts) return page(markupEnd);
          const end = count(markupEnd, textEnd, true);
          if (end !== -1) return end;
        }
        // Without its end tag, it holds the rest of the page.
        if (closeAt === -1) return html.length;
        next = textStart = closeAt + close.length;
      }
    }
    at = data.indexOf("<", next);
  }
  return html.length;
}

/**
 * Chrome and controls, not content: by tag, and by the ARIA roles that mean the same (a feedback block written as
 * `<div role="form">`, a `<div role="navigation">`). ARIA menus and toolbars hold commands (share, print, options).
 */
const DROP = [
  "script,style,noscript,svg,canvas,iframe,form,nav,footer,header,aside,template,[aria-hidden=true],[hidden]",
  ...["form", "navigation", "search", "complementary", "banner", "contentinfo", "menu", "menubar", "toolbar"].map((r) => `[role=${r}]`),
].join(",");

const TEXT_ELEMENTS = { blockTextElements: { script: false, style: false, noscript: false, pre: true } };
/**
 * As a browser builds the page: an end tag also closes the elements left open inside it, and an element
 * still open at the end of the page stays. By default the parser skips an end tag that does not match the
 * innermost open element and at the end unwraps every element still open, so one `<div>` left unclosed
 * inside `<main>` made the page lose its `<main>` and `<body>`.
 * (node-html-parser 9.0.7 then read the same end tag again: when the element left innermost had the same name,
 * it closed that one too and stopped; otherwise it closed everything up to the next ancestor of that name and
 * read the tag again. patches/node-html-parser@9.0.7.patch fixes it. With these options the patch also makes
 * `</body>` and `</html>` close nothing, as in a browser: what follows a stray one, before the page's end, stays
 * in the element it was in. And an element still open at the end holds the rest of the page: its range runs to
 * the end.)
 */
const BROWSER_LIKE = { ...TEXT_ELEMENTS, closeAllByClosing: true, parseNoneClosedTags: true };

/** Readable text (markdown-ish, keeps headings, lists and the address of links) from an HTML page. */
export function extractPage(html: string, baseUrl: string): ExtractedPage {
  // Tag names match in any case, as in a browser (`</p>` closes `<P>`). That makes parsing several times slower,
  // so only on a page that writes some in capitals.
  const options = anyCase(html) ? { ...BROWSER_LIKE, lowerCaseTagName: true } : BROWSER_LIKE;
  try {
    return readPage(parse(html, options), html, baseUrl);
  } catch (err) {
    // Thousands of elements each left open (a legacy page's <font> on every line) nest that deep in a browser-like
    // tree, deeper than the reader's walk can go: such a page is read as the parser lays it out by default.
    if (!(err instanceof RangeError)) throw err;
    return readPage(parse(html, TEXT_ELEMENTS), html, baseUrl);
  }
}

function readPage(root: HTMLElement, html: string, baseUrl: string): ExtractedPage {
  // The parser decodes character references in attribute values and in `text`.
  const meta = (sel: string) => root.querySelector(sel)?.getAttribute("content")?.trim() ?? "";
  const h1 = root.querySelector("h1")?.text.replace(/\s+/g, " ").trim() ?? "";
  const title =
    meta("meta[property='og:title']") ||
    pageTitle(root.querySelector("title")?.text.replace(/\s+/g, " ").trim() ?? "", h1, meta("meta[property='og:site_name']") || meta("meta[name='application-name']")) ||
    h1 ||
    baseUrl;
  const canonicalHref = root.querySelector("link[rel='canonical']")?.getAttribute("href");
  const robots = root
    .querySelectorAll("meta[name]")
    .filter((m) => /^(robots|m-ai-a|embed-assistant)$/i.test(m.getAttribute("name") ?? "")) // alias until 1.0.48
    .map((m) => (m.getAttribute("content") ?? "").toLowerCase())
    .join(",");
  const links = root
    .querySelectorAll("a[href]")
    .filter((a) => !/\bnofollow\b/i.test(a.getAttribute("rel") ?? ""))
    .map((a) => resolve(a.getAttribute("href")!, baseUrl))
    .filter((u): u is string => u !== null);

  const dates = pageDates(html, meta);
  // Read before the walk below removes parts of the tree.
  const event = pageEvent(root, html, dates.published);
  const ctx = linkContext(root, baseUrl);
  // Before the pager goes with the page's navigation.
  let totals = unfilteredListing(root, baseUrl);
  const stated = totals ? statedCounts(root) : [];
  const lang = root.querySelector("html")?.getAttribute("lang") ?? undefined;
  const main = contentRoot(root, html);
  // Every table of the content, those in hidden tab or accordion panels or a script's template too (DROP removes them
  // below), and every list of links with the elements around it (a hidden one is cut off from them by DROP).
  const allTables = totals ? main.querySelectorAll("table") : [];
  // A count line only for a table shown as it is: no part of it styled, hidden or classed (but for striping), and no
  // style block of the page hiding table parts.
  const unseen = new Set(allTables.filter((t) => !plainLayout(t)));
  if (totals && hidesTableParts(html)) totals = false;
  const allLists = totals
    ? main
        .querySelectorAll("ul, ol")
        .map((list) => ({ list, items: itemLinks(list) }))
        .filter((l) => l.items.length >= 2)
        .map((l) => ({ ...l, around: outer(l.list), content: inContent(l.list, main) }))
    : [];
  removeAll(selectInside(main, DROP));
  dropPageIndexes(main, baseUrl);
  // One list split into several tables (A-L and M-Z, one a year, one a tab): any other table of the content with the
  // same columns, or none named and as many, or that lists things itself (a header and links in most rows), whatever
  // its own rows, columns, panel or place (around this one or inside it), may be another part; a total for one part
  // would read as the list's.
  if (totals) {
    const listed = main.querySelectorAll("table").filter((t) => !unseen.has(t) && tableTotal(t, lang, stated, baseUrl) !== null);
    if (listed.length > 1 || listed.some((t) => allTables.some((o) => sameList(t, o) || (o !== t && listLike(o))))) totals = false;
    // A list of links beside it (the rest as "M-Z" items, cards in a list) may be another part too.
    if (listed.some((t) => { const r = region(t, main); return allLists.some((l) => l.content && !l.around.includes(t) && l.around.includes(r)); })) totals = false;
    // Tabs or filters as links, anywhere in the content: one to this page marked current, another to a page of its own.
    if (allLists.some((l) => l.content && tabsHere(l.items, baseUrl))) totals = false;
    // The rest of the list as links anywhere in the content (a sidebar, a menu of the content, another section):
    // two links or more under the folder the table's rows link to.
    if (listed.some((t) => { const rows = rowLinks(t, baseUrl); return allLists.some((l) => !l.around.includes(t) && l.items.filter(({ a }) => { const p = pathOf(a, baseUrl); return p !== null && !rows.paths.has(p) && rows.folders.has(folderOf(p)); }).length >= 2); })) totals = false;
  }
  const out = new Written();
  walk(main, out, { ...ctx, lang, totals, stated, unseen, pageUrl: baseUrl });
  // A run of spaces is matched from its start only: tried from each of its spaces, a long run took quadratic time.
  const text = out
    .text()
    .replace(/(?<![ \t])[ \t]+\n/g, "\n")
    .replace(/\n{3,}/g, "\n\n")
    .replace(/[ \t]{2,}/g, " ")
    .trim();
  return {
    title: title.slice(0, 500),
    text,
    canonical: canonicalHref ? resolve(canonicalHref, baseUrl) : null,
    links,
    noindex: /\b(noindex|none)\b/.test(robots),
    nofollow: /\b(nofollow|none)\b/.test(robots),
    ...dates,
    eventStart: event?.start ?? null,
    eventEnd: event?.end ?? null,
  };
}

/** schema.org types of an event: Event and its subtypes (MusicEvent, ExhibitionEvent…), and Festival. */
const EVENT_TYPE = /(?:Event|^Festival)$/;

/**
 * The days of the one event a page describes, from schema.org markup: JSON-LD, microdata (`itemprop="startDate"`) or
 * microformats (`dt-start`). A page with several events (a listing, a calendar) describes none of them alone: null.
 */
function pageEvent(root: HTMLElement, html: string, published: string | null) {
  const o = { reference: published };
  const events: Record<string, unknown>[] = [];
  for (const body of jsonLdBlocks(html)) {
    let data: unknown;
    try {
      data = JSON.parse(body);
    } catch {
      continue;
    }
    const collect = (v: unknown, depth: number) => {
      if (depth > 4 || !v || typeof v !== "object") return;
      if (Array.isArray(v)) return v.forEach((x) => collect(x, depth + 1));
      const e = v as Record<string, unknown>;
      const types = [e["@type"]].flat().filter((t): t is string => typeof t === "string").map((t) => t.replace(/^(?:https?:\/\/schema\.org\/|schema:)/i, ""));
      if (types.some((t) => EVENT_TYPE.test(t)) && e.startDate !== undefined) events.push(e);
      if (e["@graph"]) collect(e["@graph"], depth + 1);
    };
    collect(data, 0);
  }
  if (events.length > 1) return null;
  if (events[0]) return eventRangeOf(events[0].startDate, events[0].endDate, o);
  // Microdata and microformats: the value in `content` or `datetime`, else the element's text.
  const one = (sel: string) => {
    const all = root.querySelectorAll(sel);
    if (all.length !== 1) return all.length ? null : undefined;
    const el = all[0]!;
    return el.getAttribute("content") ?? el.getAttribute("datetime") ?? el.text;
  };
  for (const [start, end] of [
    ["[itemprop=startDate]", "[itemprop=endDate]"],
    [".h-event .dt-start", ".h-event .dt-end"],
  ] as const) {
    const s = one(start);
    if (s === null) return null;
    if (s !== undefined) return eventRangeOf(s, one(end), o);
  }
  return null;
}

const PUBLISHED_META = [
  "meta[property='article:published_time']",
  "meta[name='article:published_time']",
  "meta[itemprop='datePublished']",
  "meta[name='dcterms.date']",
  "meta[name='dcterms.created']",
  "meta[name='DC.date']",
  "meta[name='dc.date']",
  "meta[name='date']",
  "meta[name='publish_date']",
];
const MODIFIED_META = [
  "meta[property='article:modified_time']",
  "meta[name='article:modified_time']",
  "meta[property='og:updated_time']",
  "meta[itemprop='dateModified']",
  "meta[name='dcterms.modified']",
  "meta[name='last-modified']",
];

/**
 * Dates the page declares about itself: Open Graph / Dublin Core / schema.org
 * meta tags and JSON-LD. Dates in the body text stay in the text; these tell
 * the model when the page was written, so it can judge whether it is current.
 */
function pageDates(html: string, meta: (sel: string) => string): { published: string | null; modified: string | null } {
  let published = firstDate(PUBLISHED_META.map(meta));
  let modified = firstDate(MODIFIED_META.map(meta));
  if (!published || !modified) {
    // Script bodies are not kept by the parser, so JSON-LD is read from the raw HTML.
    for (const body of jsonLdBlocks(html)) {
      const found = jsonLdDates(body);
      if (!found.published && !found.modified) continue;
      // The first block that describes the page wins; later blocks are other entities.
      published ??= found.published;
      modified ??= found.modified;
      break;
    }
  }
  return { published, modified: modified && modified !== published ? modified : null };
}

/**
 * The bodies of `<script … type="application/ld+json" …>` blocks in order, tags in any case: what the tag holds up
 * to its first `>`, then up to the first `</script>`. A scan, linear in the page: a pattern that backtracks took
 * quadratic time on scripts left unclosed or tags without an end.
 */
function* jsonLdBlocks(html: string): Generator<string> {
  const open = /<script\b/gi;
  const type = /type\s*=\s*["']?application\/ld\+json/gi;
  const close = /<\/script>/gi;
  // The end of the tag and the next `type=` from it on, kept while the next tags start before them.
  let end = -1;
  let typeAt = -1;
  for (let m = open.exec(html); m; m = open.exec(html)) {
    const from = open.lastIndex;
    if (end < from) end = html.indexOf(">", from);
    // Without an end here, no later tag has one either.
    if (end === -1) return;
    if (typeAt < from) {
      type.lastIndex = from;
      typeAt = type.exec(html)?.index ?? Infinity;
    }
    if (typeAt >= end) continue;
    close.lastIndex = end + 1;
    const found = close.exec(html);
    // Nor has a later block a `</script>`.
    if (!found) return;
    yield html.slice(end + 1, found.index);
    open.lastIndex = close.lastIndex;
  }
}

/** schema.org types that describe a page's own content (not the site, publisher or author). */
const PAGE_TYPES = /^(Article|NewsArticle|BlogPosting|Report|ScholarlyArticle|TechArticle|LiveBlogPosting|SocialMediaPosting|WebPage|AboutPage|FAQPage|QAPage|ItemPage|CollectionPage|ContactPage|Event|Product|Recipe|HowTo|Course|JobPosting|Dataset|CreativeWork|Question)$/;

/**
 * Dates of the entity that describes the page itself. Both dates come from that one
 * entity, so a site-wide WebSite or Organization date never lends freshness to an old article.
 */
function jsonLdDates(json: string): { published: string | null; modified: string | null } {
  const none = { published: null, modified: null };
  let data: unknown;
  try {
    data = JSON.parse(json);
  } catch {
    return none;
  }
  const entities: Record<string, unknown>[] = [];
  const collect = (v: unknown, depth: number) => {
    if (depth > 4 || !v || typeof v !== "object") return;
    if (Array.isArray(v)) return v.forEach((x) => collect(x, depth + 1));
    const o = v as Record<string, unknown>;
    entities.push(o);
    if (o["@graph"]) collect(o["@graph"], depth + 1);
  };
  collect(data, 0);
  // "Article", "schema:Article" and "https://schema.org/Article" are the same type.
  const types = (o: Record<string, unknown>) =>
    [o["@type"]]
      .flat()
      .filter((t): t is string => typeof t === "string")
      .map((t) => t.replace(/^(?:https?:\/\/schema\.org\/|schema:)/i, ""));
  // Prefer a content type (an Article over its WebPage, both over untyped objects); typed others
  // such as WebSite or Organization never describe the page.
  const rank = (o: Record<string, unknown>) => {
    const t = types(o);
    if (t.some((x) => PAGE_TYPES.test(x) && !/Page$/.test(x))) return 0;
    if (t.some((x) => PAGE_TYPES.test(x))) return 1;
    return t.length === 0 ? 2 : 3;
  };
  const dates = (o: Record<string, unknown>) => ({
    published: typeof o.datePublished === "string" ? normalizeDate(o.datePublished) : null,
    modified: typeof o.dateModified === "string" ? normalizeDate(o.dateModified) : null,
  });
  const page = entities
    .map((o) => ({ rank: rank(o), ...dates(o) }))
    .filter((c) => c.rank < 3 && (c.published || c.modified))
    .sort((a, b) => a.rank - b.rank)[0];
  return page ? { published: page.published, modified: page.modified } : none;
}

const firstDate = (values: string[]): string | null => {
  for (const v of values) {
    const d = normalizeDate(v);
    if (d) return d;
  }
  return null;
};

/** An ISO 8601 date or date-time (as declared, keeping its offset), or null if it does not parse. */
export function normalizeDate(raw: string): string | null {
  const v = raw.trim();
  const m = /^(\d{4})-(\d{2})-(\d{2})(?:[T ](\d{2}):(\d{2})(?::(\d{2})(?:\.\d+)?)?\s*(Z|[+-]\d{2}:?\d{2})?)?$/.exec(v);
  if (!m) return null;
  const [, y, mo, d, hh, mm, ss, tz] = m;
  const date = new Date(Date.UTC(Number(y), Number(mo) - 1, Number(d)));
  if (date.getUTCMonth() !== Number(mo) - 1 || Number(y) < 1990 || Number(y) > 2200) return null;
  if (!hh) return `${y}-${mo}-${d}`;
  if (Number(hh) > 23 || Number(mm) > 59 || Number(ss ?? 0) > 59) return null;
  if (tz && tz !== "Z") {
    const o = /^[+-](\d{2}):?(\d{2})$/.exec(tz)!;
    if (Number(o[1]) > 14 || Number(o[2]) > 59) return null;
  }
  const offset = tz ? (tz === "Z" ? "Z" : tz.replace(/^([+-]\d{2})(\d{2})$/, "$1:$2")) : "";
  return `${y}-${mo}-${d}T${hh}:${mm}:${ss ?? "00"}${offset}`;
}

const TITLE_SEPARATOR = /\s+[|\u2013\u2014\u00b7:•»-]{1,2}\s+/g;

/**
 * The page's own name from its `<title>`, without the site name that most sites add
 * ("Shipping times | Example Store" becomes "Shipping times"): the part that matches the
 * page's h1, else the title without a leading or trailing site name.
 */
export function pageTitle(title: string, h1: string, siteName: string): string {
  const seps = [...title.matchAll(TITLE_SEPARATOR)];
  if (!seps.length) return title;
  const same = (a: string, b: string) => a.trim().localeCompare(b.trim(), undefined, { sensitivity: "base" }) === 0;
  const bounds = [0, ...seps.flatMap((m) => [m.index!, m.index! + m[0].length]), title.length];
  const parts: string[] = [];
  for (let i = 0; i < bounds.length; i += 2) parts.push(title.slice(bounds[i], bounds[i + 1]));
  if (h1) {
    const match = parts.find((x) => same(x, h1));
    if (match) return match.trim();
  }
  if (siteName) {
    const first = seps[0]!;
    const last = seps.at(-1)!;
    if (same(parts.at(-1)!, siteName)) return title.slice(0, last.index).trim();
    if (same(parts[0]!, siteName)) return title.slice(first.index! + first[0].length).trim();
  }
  return title;
}

/**
 * A lone `<article>` with less than this share of the page's readable text is one card or one block, not the
 * content. Measured on 31 public pages of 18 sites (portals, ministries, news, docs, wikis): the content area of
 * a page holds 60 to 100% of its text, the first `<article>` of the portal pages whose `<main>` was lost 6 to 8%.
 */
const ARTICLE_SHARE_MIN = 0.25;

/**
 * The element that holds the page's content: its main landmark (`<main>`, `role="main"`), which the page itself
 * declares; else its `<article>` when it has only one (of several, the first is one card or one section) and that
 * holds a fair share of the page's text; else the body.
 */
function contentRoot(root: HTMLElement, html: string): HTMLElement {
  const body = root.querySelector("body") ?? root;
  const landmark = root.querySelector("main") ?? root.querySelector("[role=main]");
  if (landmark) return closedEarly(landmark, html) ? body : landmark;
  const articles = root.querySelectorAll("article");
  if (articles.length !== 1) return body;
  const skip = new Set(root.querySelectorAll(DROP));
  return readableLength(articles[0]!, skip) < ARTICLE_SHARE_MIN * readableLength(body, skip) ? body : articles[0]!;
}

/**
 * Whether the end tag of an element around `<main>` (a stray `</div>`) closed it before its own `</main>`, as a
 * browser does too: what follows is then outside `<main>`, though the page shows it as content, so the body is read.
 * A `<main>` the page never closes holds the rest of the page, as in a browser, so it is not closed early.
 */
function closedEarly(landmark: HTMLElement, html: string): boolean {
  if (landmark.tagName !== "MAIN") return false;
  const end = /<\/main[\s>]/gi;
  end.lastIndex = landmark.range[0];
  const found = end.exec(html);
  return found !== null && found.index >= landmark.range[1];
}

/** Characters of text (without spaces) outside the elements in `skip`. */
function readableLength(node: Node, skip: Set<HTMLElement>): number {
  if (node.nodeType === NodeType.TEXT_NODE) return node.rawText.replace(/\s+/g, "").length;
  if (node.nodeType !== NodeType.ELEMENT_NODE || skip.has(node as HTMLElement)) return 0;
  let n = 0;
  for (const child of node.childNodes) n += readableLength(child, skip);
  return n;
}

interface LinkContext {
  /** What relative links resolve against (the page, or its `<base href>`); null when the HTML has no address. */
  base: URL | null;
  /** The page itself: links to it are in-page anchors. */
  page: URL | null;
  /** Inside a link: a link in it is not a link of its own. */
  inLink: boolean;
  /** The page's language (`<html lang>`), for the words of a table's total. */
  lang?: string | undefined;
  /** A table's total is written: the page is a listing's own unfiltered address (unfilteredListing). */
  totals?: boolean | undefined;
  /** The counts of items the page states ("57 risultati", "11 di 57"): a table of another number of rows is a part. */
  stated?: number[] | undefined;
  /** Tables whose parts were not plain before hidden elements were dropped (plainLayout): no count line. */
  unseen?: Set<HTMLElement> | undefined;
  /** The page's address, for a table's links. */
  pageUrl?: string | undefined;
}

function linkContext(root: HTMLElement, baseUrl: string): LinkContext {
  const url = (s: string | undefined, against?: URL | null) => {
    try {
      return s ? (against ? new URL(s, against) : new URL(s)) : null;
    } catch {
      return null;
    }
  };
  const page = baseUrl === NO_BASE_URL ? null : url(baseUrl);
  return { base: url(root.querySelector("base[href]")?.getAttribute("href")?.trim(), page) ?? page, page, inLink: false };
}

/** A link's target, kept in the text: a web page or file (http, https), an e-mail address, a phone number. */
type LinkTarget = { kind: "web" | "mail"; href: string; shown: string } | { kind: "tel"; number: string };

/** Longer addresses (tracking or session data) are left out. */
const LINK_MAX = 2000;

function linkTarget(a: HTMLElement, ctx: LinkContext): LinkTarget | null {
  // The parser decodes entities in attribute values.
  const href = (a.getAttribute("href") ?? "").trim();
  if (!href || /^#(?![/!])/.test(href) || href.length > LINK_MAX) return null;
  let u: URL;
  try {
    u = ctx.base ? new URL(href, ctx.base) : new URL(href);
  } catch {
    // A relative address without a page to resolve it against.
    return null;
  }
  if (u.protocol === "http:" || u.protocol === "https:") {
    // An address with a user name or password is not given out.
    if (u.username || u.password) return null;
    const p = ctx.page;
    // The page itself or one of its sections; `#/…` and `#!…` are routes of a single-page app.
    if (p && u.origin === p.origin && u.pathname === p.pathname && u.search === p.search && !/^#[/!]/.test(u.hash)) return null;
    // The host stays as it is (an IPv6 address has brackets); the rest is made safe for Markdown.
    return { kind: "web", href: u.origin + markdownSafe(u.href.slice(u.origin.length)), shown: u.href };
  }
  if (u.protocol === "mailto:") {
    // Every recipient a plain address, or no link: without one it is a share button ("send this page by e-mail").
    // The query (subject, body) is left out.
    const recipients = (safeDecode(u.pathname) ?? "").split(",").map((r) => r.trim());
    if (!recipients.every((r) => MAIL_ADDRESS.test(r))) return null;
    const address = recipients.join(",");
    return { kind: "mail", href: `mailto:${markdownSafe(address)}`, shown: address };
  }
  if (u.protocol === "tel:") {
    const number = (safeDecode(u.pathname) ?? "").replace(/\s+/g, " ").trim();
    if (!/^\+?[\d ().\-/]+$/.test(number) || (number.match(/\d/g)?.length ?? 0) < 3) return null;
    return { kind: "tel", number };
  }
  return null;
}

/** One e-mail address, with nothing that could end a link, start markup or hide text. */
const MAIL_ADDRESS = /^[^\s\p{Cc}@()[\]<>|`"',;:\\]+@[^\s\p{Cc}@()[\]<>|`"',;:\\]+\.[^\s\p{Cc}@()[\]<>|`"',;:\\.]+$/u;

/** Characters that would end a Markdown link or a table cell early, or hide in it, percent-encoded. */
const markdownSafe = (s: string) => s.replace(/[()[\]<>|`\s\p{Cc}]/gu, (c) => encodeURIComponent(c).replace(/[()]/g, (p) => `%${p.charCodeAt(0).toString(16).toUpperCase()}`));

function safeDecode(s: string): string | null {
  try {
    return decodeURIComponent(s);
  } catch {
    return null;
  }
}

/**
 * A link in the text: `[text](address)`, as answers write links and the widget shows them; a phone number
 * after its text, since the widget does not open `tel:` links. Text that already is the address stays as it is.
 */
function asLink(text: string, target: LinkTarget): string {
  if (target.kind === "tel") {
    const digits = (s: string) => s.replace(/\D/g, "");
    const own = digits(text);
    return own.length >= 3 && digits(target.number).endsWith(own) ? text : `${text} (${target.number})`;
  }
  const bare = (s: string) => s.toLowerCase().replace(/^(?:https?:\/\/|mailto:)?(?:www\.)?/, "").replace(/\/$/, "");
  if (bare(text) === bare(target.shown) || /[[\]]/.test(text)) return text;
  return `[${text}](${target.href})`;
}

const BLOCK_INSIDE = "p,div,section,article,ul,ol,li,table,tr,blockquote,dl,dt,dd,figure,main,pre,h1,h2,h3,h4,h5,h6";
/** Text of a block link (a card) that names it when it has no heading. */
const LINK_LABEL_MAX = 100;

/** Appends the node's text to `out`; returns how many headings it holds. */
function walk(node: Node, out: Written, ctx: LinkContext): number {
  if (node.nodeType === NodeType.TEXT_NODE) {
    out.push(node.text.replace(/\s+/g, " "));
    return 0;
  }
  if (node.nodeType !== NodeType.ELEMENT_NODE) return 0;
  const el = node as HTMLElement;
  const tag = el.tagName?.toLowerCase() ?? "";
  const h = /^h([1-6])$/.exec(tag);
  if (h) {
    const text = plain(el.text);
    // An empty heading is not a heading (a "#####" line would stay in the text).
    if (!text) return 0;
    out.heading(`\n\n${"#".repeat(out.outline.level(Number(h[1]), el))} ${text}\n\n`);
    // The address of a link in the heading (a card's page, a file) goes on a line of its own under it.
    if (!ctx.inLink) {
      const lines = selectInside(el, "a").flatMap((a) => {
        const target = linkTarget(a, ctx);
        const label = plain(a.text);
        const line = target && label ? asLink(label, target) : "";
        return line && line !== label ? [line] : [];
      });
      if (lines.length) out.push(`${lines.join("\n\n")}\n\n`);
    }
    return 1;
  }
  if (tag === "pre") {
    out.push(`\n\n${el.text.replace(/\u00a0/g, " ")}\n\n`);
    return 0;
  }
  if (tag === "br") {
    out.push("\n");
    return 0;
  }
  const target = tag === "a" && !ctx.inLink ? linkTarget(el, ctx) : null;
  if (target && !el.querySelector(BLOCK_INSIDE)) {
    const inner = new Written();
    for (const child of el.childNodes) walk(child, inner, { ...ctx, inLink: true });
    const raw = inner.text();
    const text = raw.replace(/\s+/g, " ").trim();
    // Spaces at its edges stay outside the brackets.
    out.push(text ? `${/^\s/.test(raw) ? " " : ""}${asLink(text, target)}${/\s$/.test(raw) ? " " : ""}` : /\s/.test(raw) ? " " : "");
    return 0;
  }
  if (tag === "li") out.push("\n- ");
  // A table that lists things (a catalogue of services, offices, documents) states how many rows this page lists and
  // how they group: "how many are there?" is answered from this line as what the page lists, not from the few rows a
  // search returns.
  const total = tag === "table" && ctx.totals && !ctx.unseen?.has(el) ? tableTotal(el, ctx.lang, ctx.stated, ctx.pageUrl) : null;
  if (total) out.push(`\n\n${total}\n\n`);
  const block = /^(p|div|section|article|ul|ol|table|tr|blockquote|dl|dt|dd|figure|main)$/.test(tag);
  if (block) out.push("\n\n");
  if (tag === "td" || tag === "th") out.push(" | ");
  const start = out.pieces.length;
  let headings = 0;
  const within = target ? { ...ctx, inLink: true } : ctx;
  for (const child of el.childNodes) headings += walk(child, out, within);
  if (headings) out.outline.leave(el);
  if (headings === 1) out.kickerAfterHeading(start);
  if (block) out.push("\n\n");
  if (target) {
    // A link around blocks (a card): its address after them, named by its heading or its short text.
    const label = plain(el.querySelector("h1,h2,h3,h4,h5,h6")?.text ?? "") || plain(el.text);
    const line = label && label.length <= LINK_LABEL_MAX ? asLink(label, target) : "";
    if (line && line !== label) out.push(`\n\n${line}\n\n`);
  }
  return headings;
}

/** Fewer data rows than this: a small table, read row by row. */
const TABLE_TOTAL_MIN = 5;
/** A column groups the rows when it has at most this many values (a category, a state), shown with their counts. */
const GROUP_MAX = 30;
/**
 * Row counts that are one page's worth of a longer list: a table of that many rows may be the first page of a list
 * whose pager the page's scripts draw, so it states no total.
 */
const PAGE_SIZES = new Set([10, 12, 15, 20, 24, 25, 30, 50, 100]);
/** Query parameters that turn the pages of a listing ("?page=2", "?start=20", a portlet's "…_cur=2"). */
const PAGE_PARAM = /^(page|pagina|pag|pg|p|paged|start|offset|from|cur|delta)$|_(cur|page|delta)$/i;
/** The end of an address that may be a later page of a listing ("/page/2", "/pagina/3", "/2"). */
const PAGE_PATH = /\/(?:(?:page|pagina|pag|p|seite|strona)\/)?\d{1,3}\/?$/i;
/** What a link adds to a listing's path for a later page ("/page/2", "/pagina/3"). */
const PAGE_SUFFIX = /^\/(?:page|pagina|pag|p|seite|strona)\/\d{1,4}$/i;
/** A pager by its class or id ("pagination", "wp-pagenavi", "lfr-pagination", "page-numbers", "load-more"). */
const PAGER_CLASS = /(?:^|[-_])(?:pagination|paginazione|paginacion|paginierung|paginate|paging|pager|pagenavi|page-?numbers|page-?nav|load-?more|show-?more|carica-?altri|infinite-?scroll)(?:$|[-_])/i;
/** A pager by its label ("Paginazione", "Navigazione pagine", "Page navigation"). */
const PAGER_LABEL =
  /paginat|paginaz|paginac|paginaç|paginier|paginare|paginacij|pager|seitennavigation|navigazione (?:delle |tra le )?pagine|pages? navigation|navigation des pages|navegaci[oó]n de p[aá]ginas|navega[cç][aã]o de p[aá]ginas|пагінац|分页|ページ送り|ページネーション|ترقيم/iu;
/** A carousel, whose dots and arrows turn slides, not pages. */
const CAROUSEL = /swiper|splide|slick|owl-|glide|carousel|slider|slideshow|flickity/i;
/** A link's or button's words for the page after or before ("Successiva", "Pagina precedente", "Next"), whole. */
const PAGER_WORD = new RegExp(
  `^(?:(?:pagina|page|seite|página|pagină)\\s+)?(?:${[
    "successiv[ao]", "seguente", "precedente", "avanti", "indietro", "inizio", "fine", "prim[ao]", "ultim[ao]",
    "next", "prev(?:ious)?", "first", "last", "older(?: posts| entries)?", "newer(?: posts| entries)?",
    "weiter", "zurück", "nächste", "vorherige", "erste", "letzte", "suivante?", "précédente?", "première", "dernière",
    "siguiente", "anterior", "primera", "última", "próxim[ao]", "seguinte", "primeira",
    "următoare(?:a)?", "anterioar[ăa]", "naslednja", "naprej", "prejšnja", "tjetra", "e mëparshme", "наступна", "попередня",
    "下一页", "上一页", "次へ", "前へ", "次のページ", "前のページ", "التالي", "السابق",
  ].join("|")})(?:\\s+(?:pagina|page|seite|página|pagină))?$`,
  "iu",
);
/** The arrows a pager's links may hold alone ("»", "›"), stripped around its words. */
const PAGER_ARROWS = /^[\s«»‹›<>←→|]+|[\s«»‹›<>←→|]+$/gu;
/** A page's number as a pager writes it ("2", "Pagina 2", "第2页"); `word`: with a word that says it is a page. */
const PAGE_NUMBER = /^(?:(?<word>pagina|pag\.?|page|p\.|seite|página|pagină|stran|faqja|сторінка|第)\s*)?\d{1,4}(?:\s*页)?$/iu;
/** A control that shows more of the list, or all of it elsewhere ("Carica altri", "Load more", "Vedi tutti"). */
const MORE_WORDS =
  /^(?:(?:carica|mostra|visualizza|vedi)\s+(?:altr[ieoa]|ancora|di più|più|tutt[ieoa])|altri risultati|(?:load|show|see|view)\s+(?:more|all)|more results|(?:mehr|weitere|alle)\s+(?:laden|anzeigen|ergebnisse)|(?:voir|afficher|charger)\s+(?:plus|tout)|plus de résultats|(?:cargar|ver|mostrar)\s+(?:más|tod[oa]s)|(?:carregar|ver|mostrar)\s+(?:mais|tod[oa]s)|(?:încarcă|afișează|arată)\s+(?:mai mult|tot)|(?:naloži|prikaži)\s+(?:več|vse)|(?:ngarko|shfaq|shiko)\s+(?:më shumë|të gjitha)|(?:показати|завантажити)\s+(?:більше|ще|всі)|加载更多|显示更多|查看更多|查看全部|もっと見る|さらに表示|すべて表示|(?:عرض|تحميل)\s+(?:المزيد|الكل))/iu;
/** "Pagina 1 di 5", "Page 1 of 5", "Risultati 1-10 di 57", "Showing 1 to 10 of 57", "10 per pagina": a list shown a page at a time. */
const PAGE_OF =
  /(?<![\p{L}\p{N}])(?:(?:pagina|page|seite|página|pagină|stran|faqja|сторінка)\s+\d+\s*(?:di|of|von|de|sur|din|od|nga|з|\/)\s*\d+|\d+\s*(?:[-–—]|to)\s*\d+\s+(?:di|su|of|von|de|sur|din|od|nga|з)\s+\d+|(?:elementi|risultati|voci|righe|items|results|entries|rows|einträge|ergebnisse|éléments|résultats|elementos|resultados|itens|elemente|rezultate|rezultati)\s+(?:per|pro|par|por|pe)\s+(?:pagina|page|seite|página|pagină))(?![\p{L}\p{N}])/iu;

/**
 * A count of items the page states, in one of its groups: "11 di 57" (57), "Showing 11 of 57", "Visualizzati 11 servizi
 * su 57", "57 servizi trovati", "57 risultati", "57 elementi", "Risultati: 57", "Trovati 57 servizi", "Sono presenti 57
 * servizi", "Totale: 57". A heading's "Servizi (57)" is read apart (statedCounts).
 */
const STATED_COUNT = new RegExp(
  [
    String.raw`(?<![\p{L}\p{N}.,/])\d{1,6}\s+(?:\p{L}+\s+)?(?:di|su|of|von|aus|de|sur|din|od|nga|з|із)\s+(\d{1,6})(?![\p{L}\p{N}])`,
    String.raw`(?<![\p{L}\p{N}.,/])(\d{1,6})\s+(?:\p{L}+\s+)?(?:risultat[io]|trovat[ieoa]|results?|found|treffer|ergebnisse|gefunden|résultats?|trouvé[es]{0,2}|resultados?|encontrad[oa]s|rezultate|găsite|zadetk[oi]v|najden\p{L}*|результат\p{L}*|знайден\p{L}*|elementi|voci|items|entries|einträge|éléments|elementos|itens|elemente|postavk\p{L}*|zëra|позиці\p{L}*|елемент\p{L}*)(?![\p{L}])`,
    String.raw`(?<![\p{L}])(?:risultati|results|trovati|treffer|ergebnisse|résultats|resultados|rezultate|zadetki)\s*:\s*(\d{1,6})(?![\p{N}])`,
    // "Trovati 57 servizi", "Sono presenti 57 servizi", "Showing 57": the number read, not taken, so "Mostrati 11 di 57" reads on.
    String.raw`(?<![\p{L}])(?:trovat[ieoa]|presenti|visualizzat[ieoa]|mostrat[ieoa]|found|showing|displaying|gefunden|angezeigt|trouvé[es]{0,2}|affiché[es]{0,2}|encontrad[oa]s|mostrando|exibindo|găsite|afișate|najdenih|prikazan\p{L}*|знайдено|показано)\s+(?=(\d{1,6})(?![\p{N}]|[.,]\d))`,
    // "Totale: 57", "Totale servizi: 57", "Numero di servizi: 57", "合计：57" (not an amount: "Totale: 16,00 €").
    String.raw`(?<![\p{L}])(?:(?:totale|totali|total|gesamt|insgesamt|totaal|ukupno|skupaj|gjithsej|всього|усього|合计|总计|合計|総計)(?:\s+\p{L}+)?|(?:numero|número|nombre|number|anzahl|numărul|število|numri|кількість)\s+(?:\p{L}+\s+)?\p{L}+)\s*[:：]?\s*(\d{1,6})(?![\p{N}]|[.,]\d|\s*(?:€|\$|£|%|eur(?:o|os)?(?![\p{L}])))`,
    // "Ci sono 57 servizi", "There are 57", "Es gibt 57", "Il y a 57", "Hay 57", "Se encontraron 57", "Elenco dei 57 servizi".
    String.raw`(?<![\p{L}])(?:sono|there\s+are|es\s+gibt|il\s+y\s+a|hay|se\s+encontraron|existem|há|exist[ăa]|(?:elenco|lista|list)\s+(?:de[il]|degli|delle|of|of\s+the|de|des|der|die))\s+(\d{1,6})(?![\p{N}]|[.,]\d)`,
    // "共57项", "57 services".
    String.raw`共\s*(\d{1,6})\s*[项條条个個件]|(?<![\p{L}\p{N}.,/])(\d{1,6})\s+(?:servizi|services|servicios|serviços|dienstleistungen|dienste|servicii|storitev|shërbime|послуг)(?![\p{L}])`,
  ].join("|"),
  "giu",
);

/** The text a page shows, each text of it apart (minified pages join "Stato civile" and "Pagina 1 di 5" with no space). */
function visibleText(root: HTMLElement): string {
  const out: string[] = [];
  const stack: Node[] = [root];
  while (stack.length) {
    const n = stack.pop()!;
    if (n.nodeType === NodeType.TEXT_NODE) out.push(n.text);
    else if (n.nodeType === NodeType.ELEMENT_NODE) for (let i = n.childNodes.length - 1; i >= 0; i--) stack.push(n.childNodes[i]!);
  }
  return plain(out.join(" "));
}

/** An element's words, those of its inline parts (three deep) included: no block in it, so no heading left open. */
function inlineWords(el: HTMLElement): string {
  let out = "";
  const visit = (n: Node, depth: number): boolean => {
    if (n.nodeType === NodeType.TEXT_NODE) out += n.text;
    else if (n.nodeType === NodeType.ELEMENT_NODE && depth < 3 && /^(span|small|strong|b|em|i|a|sup|abbr|mark)$/i.test((n as HTMLElement).tagName ?? "")) {
      for (const c of n.childNodes) if (!visit(c, depth + 1)) return false;
    } else out += " ";
    return true;
  };
  for (const c of el.childNodes) visit(c, 0);
  return plain(out);
}

/** The counts of items the page states (STATED_COUNT): a table with another number of rows is a part of the list. */
export function statedCounts(root: HTMLElement): number[] {
  const counts: number[] = [];
  for (const m of visibleText(root).matchAll(STATED_COUNT)) {
    // "11 di 57": the first may not exceed the second ("2015 de 1" is a date).
    if (m[1] !== undefined && Number(/\d+/u.exec(m[0])![0]) > Number(m[1])) continue;
    counts.push(Number(m.slice(1).find((g) => g !== undefined)));
  }
  // A heading or a tab that ends with its count: "Servizi (57)", "Servizi <span class="badge">57</span>", "Archiviati
  // (46)". Its own words and those of its inline parts only, a few: a heading left open holds the rest of the page.
  for (const h of root.querySelectorAll("h1, h2, h3, h4, h5, h6, [role=tab]")) {
    const words = inlineWords(h);
    const m = /\((\d{1,6})\)$/u.exec(words);
    // A badge: the last part, an inline element of a number only ("Bandi 2026" as text is no count).
    const last = h.childNodes.filter((n) => n.nodeType === NodeType.ELEMENT_NODE || n.text.trim()).at(-1);
    const badge = last && last.nodeType === NodeType.ELEMENT_NODE && /^(span|small|strong|b|em|sup|mark)$/i.test((last as HTMLElement).tagName) ? /^\(?(\d{1,6})\)?$/u.exec(inlineWords(last as HTMLElement)) : null;
    if (m) counts.push(Number(m[1]));
    else if (badge) counts.push(Number(badge[1]));
  }
  return counts;
}

/** Whether an element is in a row of a table's body (a row's own link), not in its head or foot. */
function inBodyRow(el: HTMLElement): boolean {
  const row = el.closest("tr");
  const part = (row?.parentNode as HTMLElement | null)?.tagName?.toLowerCase() ?? "";
  return !!row && part !== "thead" && part !== "tfoot";
}

/** Words of a filter's choice of everything ("Tutti", "All"): no filter. */
const ALL_CHOICE = /^[\p{P}\s]*(?:tutt[ieoa]|qualsiasi|qualunque|seleziona|scegli|all|any|everything|(?:show|view|see)\s+all|select|choose|alle|jede|tous|toutes|n'importe|beliebig|tod[oa]s|cualquier[a]?|qualquer|toate|oricare|vse|katero|të gjitha|çdo|всі|усі|будь|全部|所有|すべて|الكل)(?![\p{L}])|^[\p{P}\s]*$/iu;
/** Whether an element is a filter with a value chosen: a select's other option, a checked box, a search box with words. */
function filtered(el: HTMLElement, tag: string, attr: (name: string) => string): boolean {
  if (tag !== "select" && tag !== "input") return false;
  if (el.hasAttribute("disabled") || el.closest("header, footer, nav, dialog, [role=dialog], [role=banner], [role=contentinfo], [role=navigation]") || /cookie|consens/i.test(el.closest("form")?.getAttribute("id") ?? "")) return false;
  if (tag === "select") {
    // An order or a language is no filter of the list.
    if (/^(?:ordin\p{L}*|sort\p{L}*|order\p{L}*|lang\p{L}*|lingua|idioma|sprache|langue)$/iu.test(attr("name"))) return false;
    const options = el.querySelectorAll("option");
    const chosen = options.find((o) => o.hasAttribute("selected"));
    return !!chosen && chosen !== options[0] && !ALL_CHOICE.test(plain(chosen.text));
  }
  const type = attr("type").toLowerCase();
  if ((type === "radio" || type === "checkbox") && el.hasAttribute("checked") && el.closest("form")) {
    const label = plain(el.closest("label")?.text ?? (attr("id") ? el.closest("form")?.querySelector(`label[for="${attr("id")}"]`)?.text ?? "" : ""));
    return !ALL_CHOICE.test(label || attr("value"));
  }
  // Words searched, not a prompt left as its value ("Cerca...").
  const value = attr("value").trim();
  const words = value !== "" && value !== attr("placeholder").trim() && !/^(?:cerca|ricerca|search|suche|recherche|buscar|pesquisar|caut[ăa]|i[šs]či|k[ëe]rko|пошук)\b/iu.test(value);
  return (type === "search" || ((type === "" || type === "text") && /^(q|s|query|search|cerca|ricerca|keys?|testo|parol\p{L}*|keywords?|text)$/iu.test(attr("name")))) && words;
}

/** Small numbers one after another as an element's plain words ("1 2 3", "<span>1</span><span>2</span>"). */
function numberRun(el: HTMLElement): boolean {
  const kids = el.childNodes;
  if (kids.length > 40) return false;
  const words: string[] = [];
  for (const c of kids) {
    if (c.nodeType === NodeType.ELEMENT_NODE) {
      // A child of plain words, or of a few such parts ("<li><span>2</span></li>").
      const inner = c.childNodes.filter((g) => g.nodeType === NodeType.ELEMENT_NODE);
      if (inner.length > 3 || inner.some((g) => g.childNodes.some((x) => x.nodeType === NodeType.ELEMENT_NODE))) return false;
    }
    words.push(plain(c.text));
    // A few short words only: page numbers are.
    if (words.at(-1)!.length > 40 || words.length > 40) return false;
  }
  const nums = words.join(" ").split(/\s+/).filter((w) => w && !/^[«»‹›<>←→…|·.-]+$/u.test(w));
  if (nums.length < 2 || !nums.every((w) => /^\d{1,3}$/u.test(w))) return false;
  return nums.some((w, i) => i > 0 && Number(w) === Number(nums[i - 1]) + 1);
}

/** Whether an element is in a carousel (by its or an outer element's class, or a label that says slide). */
function inCarousel(el: HTMLElement): boolean {
  for (let e: HTMLElement | null = el; e?.tagName; e = e.parentNode as HTMLElement | null) {
    if (CAROUSEL.test(e.getAttribute("class") ?? "") || /carousel|slide/i.test(`${e.getAttribute("aria-roledescription") ?? ""} ${e.getAttribute("aria-label") ?? ""}`)) return true;
  }
  return false;
}

/**
 * A listing's own unfiltered address: no query (a filter, a search, a sort or a later page), no later page in its path,
 * and nothing on the page that turns or extends its pages: a link or element named next or previous, a pager by its
 * class, id or label (a blog's page navigation, a portlet's pager, "Navigazione pagine"), a same-site link to this path with a page
 * number in its path or a number in its query, a link to "/<path>/2" or a bare page number outside a table's body rows, a current
 * page's number, a link to the page after or before, the first or the last ("Successiva", "Indietro", "»"), a page-jump
 * list, a "load more" or "see all" control, or a "Pagina 1 di 5" line. Only there is a table's
 * row count how many there are; a table on a filtered page or on one page of several is a part of the list. In doubt,
 * it is not one: a total stated for a part is a wrong count stated with confidence.
 */
export function unfilteredListing(root: HTMLElement, baseUrl: string): boolean {
  let page: URL;
  try {
    page = new URL(baseUrl);
  } catch {
    return false;
  }
  if (page.search || PAGE_PATH.test(page.pathname)) return false;
  // The page's text: the parser keeps none of its scripts' and styles' (TEXT_ELEMENTS).
  if (PAGE_OF.test(visibleText(root))) return false;
  const path = page.pathname.replace(/\/+$/, "");
  /** Page numbers to click, by the element around them: two in one are a pager's run. */
  const numbers = new Map<HTMLElement | null, number>();
  const heads = new Map<HTMLElement | null, boolean>();
  const headed = (table: HTMLElement | null) => {
    if (!heads.has(table)) heads.set(table, !!table && !!tableHead(table).names.replace(/\|/g, ""));
    return heads.get(table)!;
  };
  for (const el of root.querySelectorAll("*")) {
    const tag = el.tagName.toLowerCase();
    const attr = (name: string) => el.getAttribute(name) ?? "";
    if (/\b(next|prev)\b/i.test(attr("rel"))) return false;
    // What can be clicked: a link (with an address or not), a button, an element acting as one.
    const clickable = tag === "button" || (tag === "input" && /^(button|submit)$/i.test(attr("type"))) || /^button$/i.test(attr("role")) || el.hasAttribute("onclick");
    const control = tag === "a" || clickable || /^tab$/i.test(attr("role"));
    const named = `${attr("class")} ${attr("id")}`.split(/\s+/).some((c) => PAGER_CLASS.test(c) && !CAROUSEL.test(c)) || PAGER_LABEL.test(attr("aria-label"));
    if (named && !inCarousel(el)) return false;
    // A page-jump list: its options are page numbers, or it is named so.
    // A filter with a value chosen (a year, «In corso», a checked box, words searched): the page shows a part.
    if (filtered(el, tag, attr)) return false;
    if (tag === "select") {
      const options = el.querySelectorAll("option").map((o) => plain(o.text));
      if (/pag|seite/i.test(`${attr("name")} ${attr("id")} ${attr("class")} ${attr("aria-label")}`) || (options.filter((o) => /^\d{1,3}$/.test(o)).length >= 2 && options.filter((o) => /^\d{1,3}$/.test(o)).length * 2 >= options.length)) return false;
    }
    const current = /^(page|true)$/i.test(attr("aria-current"));
    // Page numbers as plain text side by side ("1 2 3", a script's pager of spans).
    if (!control && !current) {
      if (numberRun(el) && !inBodyRow(el) && !el.closest("sup") && !inCarousel(el)) return false;
      continue;
    }
    const text = plain(tag === "input" ? attr("value") : el.text);
    const label = plain(attr("aria-label") || attr("title"));
    if (control && (MORE_WORDS.test(text) || MORE_WORDS.test(label))) return false;
    // A button "Altri servizi" shows more of the list (a link of that name leads to other pages).
    if (clickable && /^altri\s+\p{L}+$/iu.test(text)) return false;
    if (tag === "a" && control) {
      const href = attr("href");
      const target = resolve(href, baseUrl);
      if (target) {
        const u = new URL(target);
        if (u.origin === page.origin) {
          const to = u.pathname.replace(/\/+$/, "");
          // This list with a number in the query (its page, a portlet's "_cur") or a later page in the path.
          if (to === path && [...u.searchParams].some(([k, v]) => /^\d+$/.test(v) || (PAGE_PARAM.test(k) && v !== ""))) return false;
          if (to.startsWith(`${path}/`) && PAGE_SUFFIX.test(to.slice(path.length))) return false;
          // "/servizi/2", but not a row's own page in a table's body.
          if (to.startsWith(`${path}/`) && /^\/\d{1,3}$/.test(to.slice(path.length)) && !inBodyRow(el)) return false;
        } else if (!/^\s*(#|javascript:)/i.test(href)) continue;
      } else if (!/^\s*(#|javascript:)/i.test(href)) continue;
    }
    const arrows = /^[\s«»‹›<>←→]+$/u.test(text) && text !== "";
    const word = (s: string) => PAGER_WORD.test(s.replace(PAGER_ARROWS, ""));
    if (control && (arrows || word(text) || (!text && word(label))) && !inCarousel(el)) return false;
    const number = PAGE_NUMBER.exec(text);
    if (!number || el.closest("sup") || inCarousel(el)) continue;
    // "Pagina 2", or the number of the page shown, is a pager by itself.
    if (number.groups?.word || current) return false;
    // So is a bare page number to click ("2"), wherever it leads: not a row's own link in a table's body. A year to click
    // ("2024": a tab, an archive, a filter) shows a part of the list.
    if (control && /^(?:\d{1,3}|(?:19|20)\d\d)$/u.test(text) && !inBodyRow(el)) return false;
    // Two page numbers in one element are a pager's run, in a table's row too (a layout table).
    const around = el.closest("tr, ul, ol, nav, p, div, section, footer, header, aside, form");
    // Not the numbers of a list's own row ("Atto 12", "2024"): a body row of a table with a header.
    if (around && /^tr$/i.test(around.tagName) && inBodyRow(el) && headed(around.closest("table"))) continue;
    const seen = (numbers.get(around) ?? 0) + 1;
    if (seen >= 2) return false;
    numbers.set(around, seen);
  }
  return true;
}

/**
 * The words of a table's count line, by language (English for any other): what this page lists ({n} its rows), never
 * how many there are in all (another page, a filter or a year may list more). Where a noun's case or plural would
 * follow the number, the count closes the words.
 */
export const TOTAL_WORDS: Record<string, { line: string; by: string }> = {
  it: { line: "In questa pagina sono elencate {n} voci", by: "Per" },
  en: { line: "This page lists {n} items", by: "By" },
  de: { line: "Auf dieser Seite aufgeführte Einträge: {n}", by: "" },
  fr: { line: "Cette page liste {n} éléments", by: "Par" },
  es: { line: "Esta página enumera {n} elementos", by: "Por" },
  pt: { line: "Esta página lista {n} itens", by: "Por" },
  ro: { line: "Elemente listate pe această pagină: {n}", by: "După" },
  sl: { line: "Število postavk na tej strani: {n}", by: "" },
  sq: { line: "Numri i zërave në këtë faqe: {n}", by: "" },
  uk: { line: "Кількість позицій на цій сторінці: {n}", by: "" },
  ar: { line: "عدد العناصر في هذه الصفحة: {n}", by: "" },
  ja: { line: "このページの件数: {n}件", by: "" },
  zh: { line: "本页列出{n}项", by: "按" },
};

/** A first cell that makes a row a total or subtotal, not an item ("Totale", "Gesamt", "合计"…). */
const TOTAL_ROW =
  /^(?:sub)?(?:tot(?:ale|ali|al|als|\.)?|gesamt|insgesamt|summe|zwischensumme|somma|totaal|ukupno|skupaj|gjithsej|totalul|всього|усього|разом|合计|总计|小计|合計|総計|小計|المجموع|الإجمالي|الاجمالي)(?![\p{L}])/iu;
/** A table's column names as its header row gives them ("nome|categoria"; "" without one) and its most cells in a row. */
function tableHead(table: HTMLElement): { names: string; width: number } {
  const rows = table.querySelectorAll("tr").filter((tr) => tr.closest("table") === table);
  const cellsOf = (tr: HTMLElement) => tr.childNodes.filter((n): n is HTMLElement => n.nodeType === NodeType.ELEMENT_NODE && /^(td|th)$/i.test((n as HTMLElement).tagName));
  const head =
    rows.find((tr) => (tr.parentNode as HTMLElement | null)?.tagName?.toLowerCase() === "thead") ??
    rows.find((tr) => {
      const c = cellsOf(tr).filter((x) => plain(x.text));
      return c.length > 0 && c.every((x) => x.tagName.toLowerCase() === "th");
    });
  return { names: head ? cellsOf(head).map((c) => plain(c.text).toLowerCase()).join("|") : "", width: Math.max(0, ...rows.map((r) => cellsOf(r).length)) };
}

/** Where lists of links are no part of the content: menus, the page's head and foot, sidebars, forms. */
const NOT_CONTENT = "template, noscript, nav, footer, header, aside, form, [role=navigation], [role=menu], [role=menubar], [role=toolbar], [role=banner], [role=contentinfo], [role=complementary], [role=search], [role=form], [class*=breadcrumb]";

/** Each item of a list with a link to a page (not "#", mail, phone or a script) in it, two levels deep at most: its first. */
function itemLinks(list: HTMLElement): { a: HTMLElement; li: HTMLElement }[] {
  const first = (el: HTMLElement, depth: number): HTMLElement | null => {
    for (const n of el.childNodes) {
      if (n.nodeType !== NodeType.ELEMENT_NODE) continue;
      const c = n as HTMLElement;
      if (/^a$/i.test(c.tagName)) {
        if (!/^\s*(#|mailto:|tel:|javascript:|$)/i.test(c.getAttribute("href") ?? "#")) return c;
      } else if (depth < 2 && !/^(ul|ol)$/i.test(c.tagName)) {
        const a = first(c, depth + 1);
        if (a) return a;
      }
    }
    return null;
  };
  const out: { a: HTMLElement; li: HTMLElement }[] = [];
  for (const n of list.childNodes) {
    if (n.nodeType !== NodeType.ELEMENT_NODE || !/^li$/i.test((n as HTMLElement).tagName)) continue;
    const a = first(n as HTMLElement, 0);
    if (a) out.push({ a, li: n as HTMLElement });
  }
  return out;
}

/** Whether a list is content: no menu, head, foot, sidebar, form or breadcrumb inside the content root holds it (a page-wide form around the root does not count). */
function inContent(list: HTMLElement, main: HTMLElement): boolean {
  const n = list.closest(NOT_CONTENT);
  return !n || !nestedIn(n, main);
}

/** A link's path on the page's site, without a final slash; null for another site. */
function pathOf(a: HTMLElement, baseUrl: string): string | null {
  const target = resolve(a.getAttribute("href") ?? "", baseUrl);
  if (!target) return null;
  const u = new URL(target);
  return u.origin === new URL(baseUrl).origin ? u.pathname.replace(/\/+$/, "") || "/" : null;
}

/** Tabs or filters: one link to this page marked current, another to a page of its own. */
function tabsHere(items: { a: HTMLElement; li: HTMLElement }[], baseUrl: string): boolean {
  const here = new URL(baseUrl).pathname.replace(/\/+$/, "") || "/";
  const marked = (a: HTMLElement, li: HTMLElement) => !/^(|false)$/i.test(a.getAttribute("aria-current") ?? "") || /\b(active|selected|current)\b/i.test(`${a.getAttribute("class") ?? ""} ${li.getAttribute("class") ?? ""}`);
  return items.some(({ a, li }) => pathOf(a, baseUrl) === here && marked(a, li)) && items.some(({ a }) => { const p = pathOf(a, baseUrl); return p !== null && p !== here; });
}

/** A path's folder ("/servizi/x/" for "/servizi/x/s1"). */
function folderOf(path: string): string {
  return path.slice(0, path.lastIndexOf("/") + 1);
}

/** The pages a table's rows link to and their folders ("/servizi/x/"), the site's root left out. */
function rowLinks(table: HTMLElement, baseUrl: string): { paths: Set<string>; folders: Set<string> } {
  const paths = new Set(
    table
      .querySelectorAll("a[href]")
      .filter((a) => a.closest("table") === table)
      .map((a) => pathOf(a, baseUrl))
      .filter((p): p is string => p !== null),
  );
  return { paths, folders: new Set([...paths].map(folderOf).filter((f) => f.length > 1)) };
}

/** The elements around one, innermost first. */
function outer(el: HTMLElement): HTMLElement[] {
  const out: HTMLElement[] = [];
  for (let e = el.parentNode as HTMLElement | null; e; e = e.parentNode as HTMLElement | null) out.push(e);
  return out;
}

/** The part of the content a table is in: the first element around it that holds something else too. */
function region(table: HTMLElement, main: HTMLElement): HTMLElement {
  let r = table.parentNode as HTMLElement | null;
  while (r && r !== main && r.parentNode && r.childNodes.filter((n) => n.nodeType === NodeType.ELEMENT_NODE).length === 1) r = r.parentNode as HTMLElement;
  return r ?? main;
}

/** Whether `inner` is inside `outer`. */
function nestedIn(inner: HTMLElement, outer: HTMLElement): boolean {
  for (let e = inner.parentNode as HTMLElement | null; e; e = e.parentNode as HTMLElement | null) if (e === outer) return true;
  return false;
}

/** A table that lists things: two rows or more that link to a page, or a header row and a link in most other rows. */
function listLike(table: HTMLElement): boolean {
  const rows = table.querySelectorAll("tr").filter((tr) => tr.closest("table") === table && tr.querySelector("td"));
  const linked = rows.filter((tr) => tr.querySelectorAll("a[href]").some((a) => a.closest("table") === table && !/^\s*(#|mailto:|tel:|javascript:)/i.test(a.getAttribute("href")!)));
  return linked.length >= 2 || (linked.length > 0 && linked.length * 2 >= rows.length && !!tableHead(table).names.replace(/\|/g, ""));
}

/** Whether `other` is another part of the list `table` is: the same column names, or none named and as many columns. */
function sameList(table: HTMLElement, other: HTMLElement): boolean {
  if (other === table) return false;
  // A table inside the other is its own.
  if (nestedIn(other, table) || nestedIn(table, other)) return false;
  const a = tableHead(table);
  const b = tableHead(other);
  return b.width > 0 && (a.names === b.names || (!b.names && b.width === a.width));
}

/** A cell that says there is no value ("-", "—", "n.d.", "/"). */
const PLACEHOLDER = /^(?:[-–—/.]+|n\.?\s?[dac]\.?|n\/[dac]|nd|na|tbd)$/iu;

/** A value that is a number, an amount, a date or a time as a whole ("16,00 €", "01/02/2026", "9:00-12:00", "12 marzo 2026"). */
function numberLike(v: string): boolean {
  if (!/\d/u.test(v)) return false;
  const bare = v.replace(/[€$£]|(?<![\p{L}])(?:eur|euro|chf|usd|ore|h)(?![\p{L}])/giu, "");
  return /^[\d\s.,:;/\-–—+%()°'’]*$/u.test(bare) || /^\d{1,2}\s+\p{L}+\.?\s+\d{2,4}$/u.test(v);
}

/** Classes that only style a table, its parts or rows (striping, borders, a CMS's names): anything else may hide. */
const PLAIN_CLASS = /^(?:odd|even|first|last|alt|alternate|striped|riga|pari|dispari|row-\d+|views-row(?:-[\w-]+)?|views-table|cols-\d+|table(?:-(?:striped|hover|bordered|borderless|sm|condensed|light|dark|responsive))?|sticky-enabled|responsive-enabled|wp-block-table|has-fixed-layout|tabella)$/i;

/** Whether a table and its own parts and rows carry no style, no hidden or aria-hidden, and only plain classes. */
function plainLayout(table: HTMLElement): boolean {
  const parts = [table, ...table.querySelectorAll("thead, tbody, tfoot, tr").filter((e) => e.closest("table") === table)];
  return parts.every((e) => !e.hasAttribute("style") && !e.hasAttribute("hidden") && !e.hasAttribute("aria-hidden") && (e.getAttribute("class") ?? "").split(/\s+/).every((c) => !c || PLAIN_CLASS.test(c)));
}

/** Whether a style block of the page hides table parts (a rule naming a table, its part or rows, with display: none or visibility: hidden or collapse). */
function hidesTableParts(html: string): boolean {
  for (const block of html.matchAll(/<style\b[^>]*>([\s\S]*?)<\/style>/gi))
    for (const rule of block[1]!.matchAll(/([^{}]+)\{([^{}]*)\}/g))
      if (/(?:^|[\s,>~+(])(?:table|thead|tbody|tfoot|tr)(?![\w-])/i.test(rule[1]!) && /\b(?:display\s*:\s*none|visibility\s*:\s*(?:hidden|collapse))/i.test(rule[2]!)) return true;
  return false;
}

/** Files a row may link to beside its item (a form, an attachment). */
const FILE_LINK = /\.(?:pdf|docx?|xlsx?|pptx?|od[tsp]|rtf|zip|rar|7z|p7m|csv|txt|xml|jpe?g|png|gif|svg)$/i;

/** Whether each row has exactly one link to a page of the site that no other row links to (its item); its other links go to pages every row shares (an office) or to its item's page ("Scheda"), or to files. */
function oneItemPerRow(data: HTMLElement[], own: (el: HTMLElement) => boolean, baseUrl: string): boolean {
  const origin = new URL(baseUrl).origin;
  const pages = data.map((tr) => {
    const out = new Set<string>();
    for (const a of tr.querySelectorAll("a[href]")) {
      const href = a.getAttribute("href")!.trim();
      if (!own(a) || /^(#|mailto:|tel:|javascript:)/i.test(href)) continue;
      let u: URL;
      try {
        u = new URL(href, baseUrl);
      } catch {
        continue;
      }
      if (u.origin === origin && !FILE_LINK.test(u.pathname)) out.add((u.pathname.replace(/\/+$/, "") || "/") + u.search);
    }
    return out;
  });
  const rows = new Map<string, number>();
  for (const set of pages) for (const p of set) rows.set(p, (rows.get(p) ?? 0) + 1);
  return pages.every((set) => [...set].filter((p) => rows.get(p) === 1).length === 1);
}

/** The days of the week, whole or short (an opening-hours table has them as rows or columns). */
const WEEKDAY =
  /^(?:lun(?:edì|edi)?|mar(?:tedì|tedi)?|mer(?:coledì|coledi)?|gio(?:vedì|vedi)?|ven(?:erdì|erdi)?|sab(?:ato)?|dom(?:enica)?|mon(?:day)?|tue(?:s|sday)?|wed(?:nesday)?|thu(?:rs|rsday)?|fri(?:day)?|sat(?:urday)?|sun(?:day)?|montag|dienstag|mittwoch|donnerstag|freitag|samstag|sonntag|lundi|mardi|mercredi|jeudi|vendredi|samedi|dimanche|lunes|martes|mi[ée]rcoles|jueves|viernes|s[áa]bado|domingo|segunda|ter[çc]a|quarta|quinta|sexta|luni|mar[țt]i|miercuri|joi|vineri|s[âa]mb[ăa]t[ăa]|duminic[ăa]|ponedeljek|torek|sreda|[čc]etrtek|petek|sobota|nedelja|e h[ëe]n[ëe]|e mart[ëe]|e m[ëe]rkur[ëe]|e enjte|e premte|e shtun[ëe]|e diel|понеділок|вівторок|середа|четвер|п['’]ятниця|субота|неділя)(?![\p{L}])|^(?:星期|周|週)[一二三四五六日天]|^[月火水木金土日]曜|^(?:ال)?(?:اثنين|ثلاثاء|أربعاء|خميس|جمعة|سبت|أحد)/iu;

/**
 * "In questa pagina sono elencate 129 voci (Nome, Categoria, Stato). Per categoria: Autorizzazioni (14), Ambiente (9).
 * Per stato: Servizio attivo (129)." for a table that is clearly a list of items; null for any other, and whenever its shape leaves the
 * count in doubt. A list here: one row of column names (a head with one row, or a first row of header cells), then at
 * least TABLE_TOTAL_MIN rows of as many cells, no cell spanning rows or columns (section rows, merged cells, a grouped
 * head), no total row, no days of the week (opening hours), not a page's worth of rows (PAGE_SIZES), no count the page
 * states otherwise (`stated`: "Mostrati 11 di 57"), no row headed otherwise or empty where its column is filled (a
 * section, an item to come), and every row linking to a page of its own. Rows without text are left out; the rows of a
 * table inside it are its own; a foot's rows are not counted. Each row has exactly one link to a page of the site no
 * other row links to (its item; oneItemPerRow). readPage writes it only for a table shown as it is (plainLayout).
 * A column groups the rows when every row has a value, its
 * values repeat and none is a number, an amount, a date or a time, so the groups add up to the total.
 */
export function tableTotal(table: HTMLElement, lang: string | undefined, stated: number[] = [], baseUrl = "https://page.invalid/"): string | null {
  const own = (el: HTMLElement) => el.closest("table") === table;
  const cells = (tr: HTMLElement) => tr.childNodes.filter((n): n is HTMLElement => n.nodeType === NodeType.ELEMENT_NODE && /^(td|th)$/i.test((n as HTMLElement).tagName));
  const part = (tr: HTMLElement) => (tr.parentNode as HTMLElement | null)?.tagName?.toLowerCase() ?? "";
  // A row without text or anything in it (a spacer) is no item.
  const rows = table.querySelectorAll("tr").filter((tr) => own(tr) && part(tr) !== "tfoot" && (plain(tr.text) || tr.querySelector("img, a[href], input")));
  if (rows.some((tr) => cells(tr).some((c) => Number(c.getAttribute("colspan") ?? 1) > 1 || Number(c.getAttribute("rowspan") ?? 1) > 1))) return null;
  const headerRow = (tr: HTMLElement) => {
    const c = cells(tr).filter((x) => plain(x.text));
    return c.length > 0 && c.every((x) => x.tagName.toLowerCase() === "th");
  };
  // The header: the head's row, else the first row whose cells with text are all headers (an empty corner may be a td).
  const inHead = rows.filter((tr) => part(tr) === "thead");
  if (inHead.length > 1) return null;
  const at = inHead.length ? rows.indexOf(inHead[0]!) : rows.findIndex(headerRow);
  if (at < 0) return null;
  const head = rows[at]!;
  const data = rows.slice(at + 1).filter((tr) => part(tr) !== "thead");
  // Rows before the header, a second header row, or rows of another shape: not one list.
  if (rows.slice(0, at).some((tr) => part(tr) !== "thead") || headerRow(data[0] ?? head)) return null;
  const width = cells(head).length;
  if (data.length < TABLE_TOTAL_MIN || PAGE_SIZES.has(data.length) || data.some((tr) => cells(tr).length !== width)) return null;
  // The page states another count: the table is a part of the list ("Mostrati 11 di 57").
  if (stated.some((n) => n !== data.length)) return null;
  // One item a row: exactly one link to a page of the site that no other row links to.
  if (!oneItemPerRow(data, own, baseUrl)) return null;
  // A row headed otherwise than the first (a section's heading, "Altri servizi") is no item.
  const kind = (tr: HTMLElement) => cells(tr)[0]!.tagName.toLowerCase();
  if (data.some((tr) => headerRow(tr) || kind(tr) !== kind(data[0]!))) return null;
  const names = cells(head).map((c) => plain(c.text));
  const shown = names.filter(Boolean);
  // A table without column names lays out a page (contacts, a form), it does not list things.
  if (!shown.length) return null;
  // A placeholder ("-", "n.d.") is no value.
  const values = data.map((tr) => cells(tr).map((c) => plain(c.text).slice(0, 80)).map((v) => (PLACEHOLDER.test(v) ? "" : v)));
  // A cell empty where its column is otherwise filled: a row of another kind (a section, an item to come).
  for (let col = 0; col < width; col++) {
    const empty = values.filter((v) => !v[col]).length;
    if (empty && empty * 5 <= data.length) return null;
  }
  if (values.some((v) => TOTAL_ROW.test(v[0] ?? "") || TOTAL_ROW.test(v.find(Boolean) ?? ""))) return null;
  // Opening hours: days as rows or as columns.
  if (names.filter((n) => WEEKDAY.test(n)).length >= 3 || names.some((_, col) => values.filter((v) => WEEKDAY.test(v[col] ?? "")).length >= 3)) return null;
  // Every row links to a page of its own.
  const links = data.map((tr) => tr.querySelectorAll("a[href]").find((a) => own(a) && !/^\s*(#|mailto:|tel:|javascript:)/i.test(a.getAttribute("href")!))?.getAttribute("href")?.trim()).filter((h): h is string => !!h);
  if (links.length !== data.length || new Set(links).size !== links.length) return null;
  const w = TOTAL_WORDS[(lang ?? "").toLowerCase().split(/[-_]/)[0]!] ?? TOTAL_WORDS.en!;
  const parts = [`${w.line.replace("{n}", String(data.length))} (${shown.join(", ")}).`];
  for (let col = 0; col < names.length; col++) {
    if (!names[col]) continue;
    const column = values.map((v) => v[col] ?? "");
    // Groups add up to the total: every row has a value, and none is a number, an amount, a date or a time.
    if (column.some((v) => !v || numberLike(v))) continue;
    const counts = new Map<string, number>();
    for (const v of column) counts.set(v, (counts.get(v) ?? 0) + 1);
    // A grouping column: few values, and some repeat (names and links are each their own).
    if (counts.size === 0 || counts.size > GROUP_MAX || counts.size >= data.length) continue;
    const list = [...counts].sort((a, b) => b[1] - a[1] || a[0].localeCompare(b[0])).map(([v, n]) => `${v} (${n})`);
    parts.push(`${w.by ? `${w.by} ${names[col]!.toLowerCase()}` : names[col]}: ${list.join(", ")}.`);
  }
  return parts.join(" ");
}

/** Fewer links to the page's sections than this are a short list, not an index of the page. */
const PAGE_INDEX_MIN = 3;

/**
 * An in-page index (a list of links, most of them to sections of the same page, as on Designers
 * Italia service pages, which add a few actions at the end, or a wiki's contents box) repeats the
 * section titles. Left in, it outranks the sections it points to, and its own heading becomes the
 * parent of every later section. It is dropped with its heading: an element just before it that
 * holds only a heading, or the element around it when nothing but a heading is left there. A list
 * with text besides its links, or with links mostly to other pages, stays, and so do tabs (their
 * labels are the panes' only titles). A bare heading right before the list stays too: without
 * fixed words it cannot be told from the section heading the list belongs to. Some templates write
 * the index as paragraphs, one link each: a run of them is dropped the same way, and the
 * paragraphs after it that link elsewhere (booking, a report form) stay.
 */
function dropPageIndexes(main: HTMLElement, baseUrl: string): void {
  // Either rule needs PAGE_INDEX_MIN links to sections of the page or more: a page with fewer (a link to its top) is
  // left as it is, with no tree built.
  let found = 0;
  if (!someElement(main, (el) => el.tagName === "A" && samePageSection(el.getAttribute("href"), baseUrl) && ++found === PAGE_INDEX_MIN)) return;
  const paragraphs = dropIndexLists(main, baseUrl) ?? new PageTree(main, baseUrl);
  for (const run of sectionLinkRuns(paragraphs, baseUrl)) paragraphs.drop(run);
  paragraphs.apply();
}

/** Drops the lists that are in-page indexes; returns the tree when there were none, so it still is the page's. */
function dropIndexLists(main: HTMLElement, baseUrl: string): PageTree | null {
  const tree = new PageTree(main, baseUrl);
  const { elements } = tree;
  for (let at = 1; at < elements.length; at++) if (/^[UO]L$/.test(elements[at]!.tagName) && isPageIndex(tree, at)) tree.drop([at]);
  return tree.apply() ? null : tree;
}

/**
 * Runs of sibling paragraphs that each hold one link to a section of this page and nothing else, where most links,
 * at least PAGE_INDEX_MIN, lead to a section whose heading repeats their words (as the list rule goes by most
 * links). A list of questions linked to their answers, footnotes, or anchors with no section hold words found
 * nowhere else: none of their links has such a section, and they stay. Runs are given by position in the tree.
 */
function sectionLinkRuns(tree: PageTree, baseUrl: string): number[][] {
  const { elements, last } = tree;
  const targets = new Map<string, number>();
  for (let at = 1; at < elements.length; at++) {
    const el = elements[at]!;
    const key = el.getAttribute("id") ?? (el.tagName === "A" ? el.getAttribute("name") : undefined);
    if (key !== undefined && !targets.has(key)) targets.set(key, at);
  }
  const isItem = (at: number) => {
    if (elements[at]!.tagName !== "P") return false;
    // Its one link leads to a section of this page and opens no pane.
    const { links, sections, toggles, textOutsideLinks } = tree.facts(at);
    return links === 1 && sections === 1 && !toggles && !textOutsideLinks;
  };
  // The words of each heading, read once however many links lead to it, and only those of the links (a heading left
  // open holds the rest of the page). A heading that holds others is read from the page's text, once for all of them.
  const headingWords = new Map<number, (word: string) => boolean>();
  let wanted: Set<string> | null = null;
  let nested: HeadingWords | null = null;
  const namesItsSection = (at: number) => {
    const a = tree.firstLink(at)!;
    const target = targets.get(safeDecode(new URL(a.getAttribute("href")!, baseUrl).hash.slice(1)) ?? "");
    if (target === undefined) return false;
    const heading = sectionHeading(tree, target);
    let there = headingWords.get(heading);
    if (!there) {
      // The words looked for: those of every link in the runs.
      const looked = (wanted ??= new Set(candidates.flatMap((run) => run.flatMap((item) => words(tree.firstLink(item)!.text)))));
      if (heading === -1) there = () => false;
      else if (tree.firstHeading(heading) === -1) {
        const own = new Set(words(elements[heading]!.text).filter((word) => looked.has(word)));
        there = (word) => own.has(word);
      } else {
        nested ??= new HeadingWords(elements[0]!, looked);
        const el = elements[heading]!;
        const all = nested;
        there = (word) => all.has(el, word);
      }
      headingWords.set(heading, there);
    }
    return repeats(a.text, there);
  };
  // Runs long enough to hold enough links that name their section.
  const candidates: number[][] = [];
  for (let parent = 0; parent < elements.length; parent++) {
    let run: number[] = [];
    const children = elements[parent]!.childNodes;
    // The position of the next element child.
    let next = parent + 1;
    for (let i = 0; i <= children.length; i++) {
      const child = children[i];
      if (child && child.nodeType !== NodeType.ELEMENT_NODE) {
        if (!child.rawText.trim()) continue;
      } else if (child) {
        const at = next;
        next = last[at]! + 1;
        if (isItem(at)) {
          run.push(at);
          continue;
        }
      }
      if (run.length >= PAGE_INDEX_MIN) candidates.push(run);
      run = [];
    }
  }
  return candidates.filter((run) => {
    const named = run.filter(namesItsSection).length;
    return named >= PAGE_INDEX_MIN && named * 2 > run.length;
  });
}

const HEADING = /^H[1-6]$/;

/**
 * The heading of the section an anchor points to (by position, -1 for none): the anchor itself, a heading in it, or
 * the heading right after it.
 */
function sectionHeading(tree: PageTree, target: number): number {
  const { elements } = tree;
  if (HEADING.test(elements[target]!.tagName)) return target;
  const inside = tree.firstHeading(target);
  if (inside !== -1) return inside;
  // An empty anchor element placed just before its heading.
  if (tree.hasText(target)) return -1;
  const next = tree.nextElement(target);
  return next !== -1 && HEADING.test(elements[next]!.tagName) ? next : -1;
}

/**
 * Words of three letters or more, case and accents aside (split at each other character: a pattern of a whole run
 * could overflow the stack).
 */
const words = (s: string) => stripAccents(s.toLowerCase()).split(/[^\p{L}\p{N}]/u).filter((w) => w.length >= 3);

/** Every word of `label` is a word of the heading (`there`). */
function repeats(label: string, there: (word: string) => boolean): boolean {
  const own = words(label);
  return own.length > 0 && own.every(there);
}

/**
 * Where the page's text can be cut without changing its words: before a character that is no letter, number or mark,
 * and neither cased nor (when the text has a capital sigma, whose small form depends on the letters around it)
 * case-ignorable, as "." and "'" are; written ("#" and ";" where no character reference can hold them), or as a
 * character reference (`&nbsp;`, or an "&" that starts none: the decoder reads each "&" on its own).
 */
const WORD_CUT = /[^\p{L}\p{N}\p{M}\p{Cased}\p{Case_Ignorable}&#;\uD800-\uDFFF]|#(?<!&#)|;(?<!&#?[0-9A-Za-z]*;)/gu;
const WORD_CUT_NO_SIGMA = /[^\p{L}\p{N}\p{M}\p{Cased}&#;\uD800-\uDFFF]|#(?<!&#)|;(?<!&#?[0-9A-Za-z]*;)/gu;
const CUT_CHAR = /^[^\p{L}\p{N}\p{M}\p{Cased}\p{Case_Ignorable}]$/u;
const CUT_CHAR_NO_SIGMA = /^[^\p{L}\p{N}\p{M}\p{Cased}]$/u;
/** All the decoder may read as one character reference from an "&", whatever follows. */
const REFERENCE = /&(?:#[xX][0-9a-fA-F]*;?|#[0-9]*;?|[0-9A-Za-z]*;?)/y;
/**
 * What headings may read in all (their ends, or the whole of one in no range) beyond twice the page's text; past it
 * they add no word.
 */
const READ_MORE = 8 * 1024 * 1024;
/** The longest beginning of a character reference read where a heading ends inside it; a longer one is no cut. */
const SHORT_REFERENCE = 64;
/** Pieces of the page's text read at once for its words: about this long, ending at a cut. */
const PIECE = 4096;
/** A run of letters and numbers at least this long, within a heading's first or last part, is read shortened. */
const LONG_RUN = 512;
/** No letter or number: what ends a run. (A pattern that matched a whole run overflowed the stack on megabytes.) */
const NOT_WORD = /[^\p{L}\p{N}]/gu;
/** The digits of a numeric character reference, after its "&#". */
const DIGITS = /[xX][0-9a-fA-F]*|[0-9]*/y;
const KEEP = 128;
const MODIFIER = /^\p{Lm}$/u;

/**
 * Words (`words`) of headings that hold other headings, in time proportional to the page: the text of a heading is a
 * range of the page's text, so each piece of that text is read once, and a heading only reads where its range starts
 * and ends within a piece (a long run of letters there shortened, as it holds no word looked for).
 */
class HeadingWords {
  private readonly text: string;
  private readonly wanted: Set<string>;
  private readonly range = new Map<HTMLElement, [number, number]>();
  /** Where the pieces start, and the last one ends. */
  private readonly cuts: number[] = [0];
  /** The pieces that hold each word looked for, in order. */
  private readonly pieces = new Map<string, number[]>();
  /** The words looked for in a heading's first and last part, by heading, and by part. */
  private readonly ends = new Map<HTMLElement, Set<string>>();
  private readonly parts = new Map<string, string[]>();
  /**
   * Runs of letters and numbers (LONG_RUN or longer) in order: where each starts and ends, and how many digits of a
   * numeric character reference (`&#x0003A3`, which may be long) it starts with. And the longest word looked for.
   */
  private readonly runStarts: number[] = [];
  private readonly runEnds: number[] = [];
  private readonly runDigits: number[] = [];
  private readonly longest: number;
  /** What headings may still read. */
  private budget = 0;

  constructor(main: HTMLElement, wanted: Set<string>) {
    this.wanted = wanted;
    let longest = 0;
    for (const w of wanted) longest = Math.max(longest, w.length);
    this.longest = longest;
    // The text as `rawText` gives it, with each heading's range.
    const parts: string[] = [];
    let length = 0;
    const open: { el: HTMLElement; next: number; start: number }[] = [{ el: main, next: 0, start: 0 }];
    while (open.length) {
      const top = open[open.length - 1]!;
      const child = top.el.childNodes[top.next++];
      if (!child) {
        open.pop();
        if (HEADING.test(top.el.tagName)) this.range.set(top.el, [top.start, length]);
      } else if (child.nodeType !== NodeType.ELEMENT_NODE) {
        parts.push(child.rawText);
        length += child.rawText.length;
      } else if (/^br$/i.test(child.rawTagName)) {
        parts.push("\n");
        length++;
      } else open.push({ el: child as HTMLElement, next: 0, start: length });
    }
    const text = (this.text = parts.join(""));
    this.budget = 2 * text.length + READ_MORE;
    const sigma = decode(text).includes("\u03A3");
    const cutAt = sigma ? WORD_CUT : WORD_CUT_NO_SIGMA;
    const cutChar = sigma ? CUT_CHAR : CUT_CHAR_NO_SIGMA;
    const known = new Map<string, boolean>();
    const standsForCut = (ref: string) => {
      let cuts = known.get(ref);
      if (cuts === undefined) {
        cuts = cutChar.test(String.fromCodePoint(decode(ref).codePointAt(0)!));
        if (ref.length <= SHORT_REFERENCE) known.set(ref, cuts);
      }
      return cuts;
    };
    // Where headings end: one that ends inside a reference reads only its beginning, which is read when short (a longer
    // one counts as no cut, which only makes a piece longer).
    const ends = [...new Set([...this.range.values()].map(([, end]) => end))].sort((x, y) => x - y);
    // The next cut before a written character, and before a reference, found so far.
    let beforeChar = -1;
    let beforeReference = -1;
    for (let from = 0; from < text.length; ) {
      const least = from + PIECE;
      let to = text.length;
      if (least < text.length) {
        if (beforeChar < least) {
          cutAt.lastIndex = least;
          beforeChar = cutAt.exec(text)?.index ?? text.length;
        }
        if (beforeReference < least) {
          beforeReference = text.length;
          for (let at = text.indexOf("&", least); at !== -1; at = text.indexOf("&", at + 1)) {
            REFERENCE.lastIndex = at;
            const ref = REFERENCE.exec(text)![0];
            let cuts = standsForCut(ref);
            for (let i = upperBound(ends, at); cuts && i < ends.length && ends[i]! < at + ref.length; i++) {
              const length = ends[i]! - at;
              cuts = length <= SHORT_REFERENCE && standsForCut(ref.slice(0, length));
            }
            if (cuts) {
              beforeReference = at;
              break;
            }
          }
        }
        to = Math.min(beforeChar, beforeReference);
      }
      const piece = this.cuts.length - 1;
      for (const word of words(decode(text.slice(from, to)))) {
        if (!wanted.has(word)) continue;
        let at = this.pieces.get(word);
        if (!at) this.pieces.set(word, (at = []));
        if (at[at.length - 1] !== piece) at.push(piece);
      }
      this.cuts.push(to);
      from = to;
    }
    NOT_WORD.lastIndex = 0;
    for (let start = 0, other = NOT_WORD.exec(text); ; other = NOT_WORD.exec(text)) {
      const end = other ? other.index : text.length;
      if (end - start >= LONG_RUN) {
        this.runStarts.push(start);
        this.runEnds.push(end);
        DIGITS.lastIndex = start;
        this.runDigits.push(start >= 2 && text.startsWith("&#", start - 2) ? DIGITS.exec(text)![0].length : 0);
      }
      if (!other) break;
      start = NOT_WORD.lastIndex;
    }
  }

  /** `word` is a word of the heading's text (`words(heading.text)`). */
  has(heading: HTMLElement, word: string): boolean {
    // A heading in no range (inside a <br>) is read whole, within the budget.
    const [start, end] = this.range.get(heading) ?? [0, -1];
    const { cuts } = this;
    // The pieces whole within the range, from `first` to `last`.
    const first = upperBound(cuts, start - 1);
    const last = upperBound(cuts, end) - 2;
    let ends = this.ends.get(heading);
    if (!ends) {
      ends = new Set(
        end === -1
          ? this.whole(heading)
          : first > last
            ? this.part(start, end)
            : [...this.part(start, cuts[first]!), ...this.part(cuts[last + 1]!, end)],
      );
      this.ends.set(heading, ends);
    }
    if (ends.has(word)) return true;
    const at = this.pieces.get(word);
    if (!at || first > last) return false;
    const i = upperBound(at, first - 1);
    return i < at.length && at[i]! <= last;
  }

  /**
   * The words looked for in the text from `start` to `end`, read once (headings left open end together), within the
   * budget: past it (pages made to be read slowly) none, so that fewer links count as naming their section.
   */
  private part(start: number, end: number): string[] {
    const key = `${start} ${end}`;
    let found = this.parts.get(key);
    if (!found) {
      found = [];
      const text = this.budget > 0 ? this.shortened(start, end) : "";
      if (text.length > this.budget) this.budget = 0;
      else if (text) {
        this.budget -= text.length;
        found = [...new Set(words(decode(text)).filter((w) => this.wanted.has(w)))];
      }
      this.parts.set(key, found);
    }
    return found;
  }

  /** The words looked for in the whole text of a heading in no range, within the same budget. */
  private whole(heading: HTMLElement): string[] {
    if (this.budget <= 0) return [];
    const text = heading.text;
    if (text.length > this.budget) {
      this.budget = 0;
      return [];
    }
    this.budget -= text.length;
    return words(text).filter((w) => this.wanted.has(w));
  }

  /**
   * The text from `start` to `end` with the middle of each long run of letters and numbers in it written as a word
   * longer than any looked for: that run is one word too long to be looked for either way, and its ends, which decide
   * the character references and small letters around it, stay.
   */
  private shortened(start: number, end: number): string {
    const { runStarts, runEnds, text, longest } = this;
    const out: string[] = [];
    let from = start;
    for (let i = upperBound(runEnds, start); i < runStarts.length && runStarts[i]! < end; i++) {
      const a = Math.max(runStarts[i]!, start);
      const b = Math.min(runEnds[i]!, end);
      // Kept: a character reference begun before the run, and past the first and the last letter that is no modifier
      // (what a final sigma next to the run looks at).
      let head = a === runStarts[i] ? a + this.runDigits[i]! : a;
      while (head < b && MODIFIER.test(String.fromCodePoint(text.codePointAt(head)!))) head += text.codePointAt(head)! > 0xffff ? 2 : 1;
      let tail = b;
      while (tail > head && MODIFIER.test(text.slice(tail - charBefore(text, tail), tail))) tail -= charBefore(text, tail);
      head += KEEP;
      tail -= KEEP;
      if (tail - head < 4 * longest + 4) continue;
      // Not between the halves of a character.
      if (/[\uDC00-\uDFFF]/.test(text[head]!)) head++;
      if (/[\uDC00-\uDFFF]/.test(text[tail]!)) tail++;
      out.push(text.slice(from, head), "z".repeat(longest + 1));
      from = tail;
    }
    out.push(text.slice(from, end));
    return out.join("");
  }
}

/** The text of raw HTML text, as `.text` decodes it. */
const decode = (raw: string) => new TextNode(raw).text;

/** The length of the character that ends at `end`: 2 for one outside the first 65,536, written as two halves. */
const charBefore = (text: string, end: number) => (/[\uDC00-\uDFFF]/.test(text[end - 1]!) ? 2 : 1);

/** The position of the first number above `value` in an ascending list. */
function upperBound(list: number[], value: number): number {
  let lo = 0;
  let hi = list.length;
  while (lo < hi) {
    const mid = (lo + hi) >> 1;
    if (list[mid]! <= value) lo = mid + 1;
    else hi = mid;
  }
  return lo;
}

const stripAccents = (s: string) => s.normalize("NFD").replace(/\p{M}/gu, "");

function isPageIndex(tree: PageTree, at: number): boolean {
  if (tree.elements[at]!.getAttribute("role") === "tablist") return false;
  const { links, sections, toggles, textOutsideLinks } = tree.facts(at);
  return !toggles && sections >= PAGE_INDEX_MIN && sections * 2 > links && !textOutsideLinks;
}

/** A tab or a collapsible's button (Bootstrap and the like), not a link to a section. */
const togglesPane = (a: HTMLElement) => a.getAttribute("role") === "tab" || a.hasAttribute("data-toggle") || a.hasAttribute("data-bs-toggle");

/** `#id`, or this page's own address with `#id`; not a route of a single-page app (`#/…`, `#!…`). */
function samePageSection(href: string | undefined, baseUrl: string): boolean {
  if (!href?.includes("#")) return false;
  try {
    const u = new URL(href, baseUrl);
    const page = new URL(baseUrl);
    return /^#[^/!]/.test(u.hash) && u.origin === page.origin && u.pathname === page.pathname && u.search === page.search;
  } catch {
    return false;
  }
}

/** An element's text (`.text`, already decoded) on one line. */
const plain = (s: string) => s.replace(/\s+/g, " ").trim();

/** Calls `found` on the elements under `root` in document order until it returns true; whether it did. */
function someElement(root: HTMLElement, found: (el: HTMLElement) => boolean): boolean {
  // The open elements, and the next child to read in each.
  const path = [root];
  const next = [0];
  while (path.length) {
    const top = path.length - 1;
    const k = next[top]!;
    const child = path[top]!.childNodes[k];
    if (!child) {
      path.pop();
      next.pop();
      continue;
    }
    next[top] = k + 1;
    if (child.nodeType !== NodeType.ELEMENT_NODE) continue;
    if (found(child as HTMLElement)) return true;
    path.push(child as HTMLElement);
    next.push(0);
  }
  return false;
}

// What a PageTree knows of each element besides its counts, one bit each.
const TOGGLES = 1; // a link in it opens a pane
const OUTSIDE = 2; // text outside its links
const TEXT = 4; // text anywhere in it
const OWN_TEXT = 8; // text of its own, outside its child elements
const SUBHEADING = 16; // a heading h2 to h6

/**
 * The content root and the elements under it in document order, with what the index rules ask of each one's subtree
 * (its links, its text outside them, its first heading), counted in one pass: asking each list, paragraph or anchor
 * again (`querySelectorAll`, `.text`) took quadratic time on a page with many of them, or nested ones. Positions index
 * typed arrays, with no map from element to position, to keep a large page's memory low. Removals are kept aside,
 * each in logarithmic time, and made at the end.
 * Text counts node by node (a text node with more than spaces), not as `.text` joins and decodes it: a character
 * reference split by a tag or a comment (`<div><h2>Indice&amp</h2>;</div>`) is text here, so a heading line or an
 * index can stay that joined text would drop. No text is lost.
 * The facts and lookups describe the tree as built, while `drop` sees the removals so far: right for the lists, taken
 * in document order, as an earlier drop never changes the subtree of a later list.
 */
class PageTree {
  readonly elements: HTMLElement[];
  /** Parent, last element of the subtree, previous element sibling, by position. */
  readonly up: Int32Array;
  readonly last: Int32Array;
  private readonly prevElement: Int32Array;
  private readonly links: Int32Array;
  private readonly sections: Int32Array;
  private readonly flags: Uint8Array;
  /** Positions of the headings h1 to h6, in order. */
  private readonly headings: number[] = [];
  private removals: Removals | null = null;

  constructor(main: HTMLElement, baseUrl: string) {
    let n = 1;
    someElement(main, () => {
      n++;
      return false;
    });
    this.elements = new Array<HTMLElement>(n);
    this.up = new Int32Array(n);
    this.last = new Int32Array(n);
    this.prevElement = new Int32Array(n);
    this.links = new Int32Array(n);
    this.sections = new Int32Array(n);
    this.flags = new Uint8Array(n);
    this.elements[0] = main;
    this.up[0] = -1;
    this.prevElement[0] = -1;
    let count = 1;
    // The open elements' positions, the next child to read in each, and the last element child read there.
    const path = [0];
    const next = [0];
    const lastChild = [-1];
    while (path.length) {
      const top = path.length - 1;
      const at = path[top]!;
      const k = next[top]!;
      const child = this.elements[at]!.childNodes[k];
      if (!child) {
        // Its subtree ends here, and its counts go to its parent.
        this.last[at] = count - 1;
        path.pop();
        next.pop();
        lastChild.pop();
        if (top > 0) this.addTo(path[top - 1]!, at, baseUrl);
        continue;
      }
      next[top] = k + 1;
      if (child.nodeType === NodeType.TEXT_NODE) {
        if (/\S/.test(child.text)) this.flags[at] = this.flags[at]! | OWN_TEXT | TEXT | OUTSIDE;
        continue;
      }
      if (child.nodeType !== NodeType.ELEMENT_NODE) continue;
      const el = child as HTMLElement;
      const c = count++;
      this.elements[c] = el;
      this.up[c] = at;
      this.prevElement[c] = lastChild[top]!;
      lastChild[top] = c;
      if (HEADING.test(el.tagName)) {
        this.headings.push(c);
        if (el.tagName !== "H1") this.flags[c] = SUBHEADING;
      }
      path.push(c);
      next.push(0);
      lastChild.push(-1);
    }
  }

  /** Adds what the element at `at` holds to its parent's counts. */
  private addTo(parent: number, at: number, baseUrl: string): void {
    const el = this.elements[at]!;
    const isLink = el.tagName === "A";
    const own = this.flags[at]!;
    let flags = this.flags[parent]! | (own & TEXT);
    if (own & TOGGLES || (isLink && togglesPane(el))) flags |= TOGGLES;
    if (!isLink && own & OUTSIDE) flags |= OUTSIDE;
    this.flags[parent] = flags;
    this.links[parent] = this.links[parent]! + this.links[at]! + (isLink ? 1 : 0);
    this.sections[parent] = this.sections[parent]! + this.sections[at]! + (isLink && samePageSection(el.getAttribute("href"), baseUrl) ? 1 : 0);
  }

  /** Links in the element (`querySelectorAll("a")`), those to a section of this page, any that opens a pane, and text outside links. */
  facts(at: number): { links: number; sections: number; toggles: boolean; textOutsideLinks: boolean } {
    const flags = this.flags[at]!;
    return { links: this.links[at]!, sections: this.sections[at]!, toggles: !!(flags & TOGGLES), textOutsideLinks: !!(flags & OUTSIDE) };
  }

  /**
   * The first link in the element (`querySelector("a")`), found by reading its subtree: asked of the paragraphs of
   * runs, which never hold one another (each holds one link, a run three).
   */
  firstLink(at: number): HTMLElement | null {
    for (let i = at + 1; i <= this.last[at]!; i++) if (this.elements[i]!.tagName === "A") return this.elements[i]!;
    return null;
  }

  /** The first heading in the element (`querySelector("h1,…,h6")`), or -1. */
  firstHeading(at: number): number {
    const { headings } = this;
    let lo = 0;
    let hi = headings.length;
    while (lo < hi) {
      const mid = (lo + hi) >> 1;
      if (headings[mid]! <= at) lo = mid + 1;
      else hi = mid;
    }
    return lo < headings.length && headings[lo]! <= this.last[at]! ? headings[lo]! : -1;
  }

  /** The element holds more than spaces. */
  hasText(at: number): boolean {
    return !!(this.flags[at]! & TEXT);
  }

  /** The next element sibling (`nextElementSibling`), or -1. */
  nextElement(at: number): number {
    const next = this.last[at]! + 1;
    return next < this.elements.length && this.up[next] === this.up[at] ? next : -1;
  }

  /**
   * Drops the items (one list, or a run of paragraphs, all siblings) and their heading, as `remove()` would one by one:
   * the element just before them when it holds only a heading, else their parent when only a heading is left in it.
   */
  drop(items: number[]): void {
    const r = (this.removals ??= new Removals(this.flags));
    const first = items[0]!;
    // Inside what an earlier drop took out: whatever happens there is never read.
    if (r.gone(first)) return;
    const before = r.previousElement(first, this.prevElement);
    const holder = this.up[first]!;
    for (const at of items) this.remove(at);
    if (before !== -1 && this.onlyHeading(before)) this.remove(before);
    else if (this.onlyHeading(holder)) this.remove(holder);
  }

  private remove(at: number): void {
    const r = this.removals!;
    if (r.removed[at]) return;
    r.removed[at] = 1;
    r.order.push(this.elements[at]!);
    // The content root is still what is read when it leaves its parent.
    if (at !== 0) r.clear(at, this.last[at]!);
  }

  /** The element's whole text is one heading inside it, below the page's title (h2 to h6). */
  private onlyHeading(at: number): boolean {
    const r = this.removals!;
    const end = this.last[at]!;
    if (r.subheadings.sum(at + 1, end) !== 1) return false;
    const heading = r.subheadings.find(r.subheadings.prefix(at) + 1);
    return r.text.sum(at, end) === r.text.sum(heading, this.last[heading]!);
  }

  /** Makes the drops; whether there were any. */
  apply(): boolean {
    const order = this.removals?.order ?? [];
    removeAll(order);
    return order.length > 0;
  }
}

/** Removals from a PageTree: what is left of each subtree, counted by position. */
class Removals {
  readonly removed: Uint8Array;
  readonly order: HTMLElement[] = [];
  /** Elements with text of their own; headings h2 to h6. */
  readonly text: Fenwick;
  readonly subheadings: Fenwick;
  /** The next position still in the tree, at or after each one (a removed subtree points past itself). */
  private readonly live: Int32Array;
  /** For a removed element, an earlier sibling to look at instead (-2: its previous sibling). */
  private readonly skip: Int32Array;

  constructor(flags: Uint8Array) {
    const n = flags.length;
    this.removed = new Uint8Array(n);
    this.text = new Fenwick(flags, OWN_TEXT);
    this.subheadings = new Fenwick(flags, SUBHEADING);
    this.live = new Int32Array(n + 1);
    for (let i = 0; i <= n; i++) this.live[i] = i;
    this.skip = new Int32Array(n).fill(-2);
  }

  private nextLive(i: number): number {
    let j = i;
    while (this.live[j] !== j) j = this.live[j]!;
    for (let k = i; this.live[k] !== k; ) {
      const next = this.live[k]!;
      this.live[k] = j;
      k = next;
    }
    return j;
  }

  gone(at: number): boolean {
    return this.nextLive(at) !== at;
  }

  /** Takes positions `from`..`to` out of the counts, each position once. */
  clear(from: number, to: number): void {
    for (let i = this.nextLive(from); i <= to; i = this.nextLive(i + 1)) {
      this.text.zero(i);
      this.subheadings.zero(i);
      this.live[i] = i + 1;
    }
  }

  /** `previousElementSibling` after the removals so far. */
  previousElement(at: number, prevElement: Int32Array): number {
    let j = prevElement[at]!;
    const path: number[] = [];
    while (j !== -1 && this.removed[j]) {
      path.push(j);
      j = this.skip[j] === -2 ? prevElement[j]! : this.skip[j]!;
    }
    for (const k of path) this.skip[k] = j;
    return j;
  }
}

/** Counts by position (0 or 1 each: the positions whose flags have `bit`) with prefix sums, updates and search in logarithmic time. */
class Fenwick {
  private readonly tree: Int32Array;
  private readonly values: Uint8Array;

  constructor(flags: Uint8Array, bit: number) {
    const n = flags.length;
    this.values = new Uint8Array(n);
    this.tree = new Int32Array(n + 1);
    for (let i = 1; i <= n; i++) {
      const v = flags[i - 1]! & bit ? 1 : 0;
      this.values[i - 1] = v;
      this.tree[i] = this.tree[i]! + v;
      const j = i + (i & -i);
      if (j <= n) this.tree[j] = this.tree[j]! + this.tree[i]!;
    }
  }

  zero(i: number): void {
    if (!this.values[i]) return;
    this.values[i] = 0;
    for (let j = i + 1; j < this.tree.length; j += j & -j) this.tree[j] = this.tree[j]! - 1;
  }

  /** Sum of positions 0..i. */
  prefix(i: number): number {
    let s = 0;
    for (let j = i + 1; j > 0; j -= j & -j) s += this.tree[j]!;
    return s;
  }

  sum(from: number, to: number): number {
    return this.prefix(to) - this.prefix(from - 1);
  }

  /** The position where the prefix sum reaches k. */
  find(k: number): number {
    let pos = 0;
    let left = k;
    for (let step = 1 << Math.floor(Math.log2(this.tree.length)); step > 0; step >>= 1) {
      if (pos + step < this.tree.length && this.tree[pos + step]! < left) {
        pos += step;
        left -= this.tree[pos]!;
      }
    }
    return pos;
  }
}

/**
 * `el.querySelectorAll(selector)` for a selector without combinators: the same elements in the same order. Asked of
 * an element with a parent, the selector engine checks every match's ancestors up to `el`, matches × depth in all;
 * with the parent set aside for the query, it does not.
 */
function selectInside(el: HTMLElement, selector: string): HTMLElement[] {
  const parent = el.parentNode;
  el.parentNode = null;
  try {
    return el.querySelectorAll(selector);
  } finally {
    el.parentNode = parent;
  }
}

/** Removes the elements, each parent's children filtered once (`remove()` filters them for every element). */
function removeAll(elements: HTMLElement[]): void {
  if (!elements.length) return;
  const gone = new Set<Node>(elements);
  const parents = new Set<HTMLElement>();
  for (const el of elements) if (el.parentNode) parents.add(el.parentNode);
  for (const p of parents) p.childNodes = p.childNodes.filter((c) => !gone.has(c));
  for (const el of elements) el.parentNode = null;
}

/** A label above a card's heading ("Release notes 20/11/2026") is a few words, not a sentence. */
const KICKER_MAX = 80;

/**
 * Cards on listing pages often put a category or date above their heading. Left in place, that
 * label ends the previous card's section and the card loses it, so the chunker gives one card's
 * date to its neighbour. For an element with a single heading, a short label before the heading
 * moves to just after it. A link's address does not count in its length.
 */
export function kickerAfterHeading(text: string): string {
  const m = HEADING_LINE.exec(text);
  if (!m || m.index === 0) return text;
  const label = kickerLabel(text.slice(0, m.index));
  return label === null ? text : `${m[0]}\n${label}\n\n${text.slice(m.index + m[0].length)}`;
}

/** The first line that reads as a heading. */
const HEADING_LINE = /\n#{1,6} [^\n]*\n/;

/** The label that `before` (the text before the heading line) holds, or null when it is no label. */
function kickerLabel(before: string): string | null {
  const label = before.trim();
  const shown = withoutLinkTargets(label);
  return !label || shown.length > KICKER_MAX || /[.!?。！？]\s/.test(`${shown} `) || label.includes("\n#") ? null : label;
}

/** How a target's munch that enters the word ends: at a ")" of the word (then the length of the rest), or not. */
interface Entry {
  /** It ends at a ")" of the word. */
  closes: boolean;
  /** It took no character of the word (the ")" is the word's first). */
  empty: boolean;
  /** withoutLinkTargets' length of the word after that ")". */
  after: number;
}

const FAIL: Entry = { closes: false, empty: true, after: 0 };

/**
 * `withoutLinkTargets(word).length` for a word (text without spaces) that grows at its start, in time proportional to
 * what is added. A target is `](` then characters other than parentheses and spaces or `(…)` groups of them, then `)`:
 * where it can end depends only on where it enters the word, so the word keeps three ways in.
 */
class WordShown {
  length = 0;
  private first = "";
  /** Entering the word outside a group, inside a group, and outside a group at its second character. */
  private atStart: Entry = FAIL;
  private inGroup: { closes: boolean; then: Entry } = { closes: false, then: FAIL };
  private atSecond: Entry = FAIL;

  add(x: string): void {
    const n = x.length;
    if (!n) return;
    // The next parenthesis at or after each position (n: none in x).
    const paren = new Int32Array(n + 1);
    paren[n] = n;
    for (let q = n - 1; q >= 0; q--) paren[q] = x[q] === "(" || x[q] === ")" ? q : paren[q + 1]!;
    // Where the munch from each position ends: a ")" in x (its index), -1 failing, n entering the word.
    // `took[q]`: it took a character before ending.
    const end = new Int32Array(n + 1);
    const took = new Uint8Array(n + 1);
    end[n] = n;
    for (let q = n - 1; q >= 0; q--) {
      const c = x[q];
      if (c === ")") end[q] = q;
      else if (c === "(") {
        const g = paren[q + 1]!;
        if (g === n) {
          // The group goes on into the word.
          end[q] = this.inGroup.closes ? n + 1 : -1;
          took[q] = 1;
        } else if (x[g] === ")") {
          end[q] = end[g + 1]!;
          took[q] = 1;
        } else end[q] = -1;
      } else {
        end[q] = end[q + 1]!;
        took[q] = 1;
      }
    }
    // The munch from q: where it ends and the length after it, or null when it ends at no ")".
    const munch = (q: number): { inX: number } | { after: number } | null => {
      if (q === n + 1) return this.atSecond.closes && !this.atSecond.empty ? { after: this.atSecond.after } : null;
      const e = end[q]!;
      if (e === -1) return null;
      if (e === n) return this.atStart.closes && (took[q] || !this.atStart.empty) ? { after: this.atStart.after } : null;
      if (e === n + 1) return this.inGroup.then.closes ? { after: this.inGroup.then.after } : null;
      return took[q] ? { inX: e } : null;
    };
    // Length from position i on: the replace scan of x, then the word.
    const from = (i: number): number => {
      let kept = 0;
      for (let q = i; q < n; ) {
        if (x[q] === "]" && (q + 1 < n ? x[q + 1] === "(" : this.first === "(")) {
          const m = munch(q + 2);
          if (m) {
            kept++;
            if ("after" in m) return kept + m.after;
            q = m.inX + 1;
            continue;
          }
        }
        kept++;
        q++;
      }
      return kept + this.length;
    };
    const entry = (q: number, before: boolean): Entry => {
      // `before`: the munch already took characters ahead of x.
      if (q === n) return this.atStart.closes ? { ...this.atStart, empty: this.atStart.empty && !before } : FAIL;
      const e = end[q]!;
      if (e === -1) return FAIL;
      if (e === n) return this.atStart.closes ? { closes: true, empty: false, after: this.atStart.after } : FAIL;
      if (e === n + 1) return this.inGroup.then.closes ? { closes: true, empty: false, after: this.inGroup.then.after } : FAIL;
      return { closes: true, empty: !took[q] && !before, after: from(e + 1) };
    };
    const g = paren[0]!;
    const inGroup = g === n ? this.inGroup : x[g] === ")" ? { closes: true, then: entry(g + 1, true) } : { closes: false, then: FAIL };
    const atSecond = n >= 2 ? entry(1, false) : this.atStart.closes && !this.atStart.empty ? this.atStart : FAIL;
    const atStart = entry(0, false);
    this.length = from(0);
    this.atStart = atStart;
    this.inGroup = inGroup;
    this.atSecond = atSecond;
    this.first = x[0]!;
  }
}

/**
 * `kickerLabel(text) !== null` for a text that grows at its start, in time proportional to what is added: the label is
 * its first word, then the rest (from the first space on), which a link target never runs into.
 */
class LabelCheck {
  /** No visible character yet. */
  private blank = true;
  /** The spaces in front of the label. */
  private spaces = "";
  private word = new WordShown();
  /** withoutLinkTargets' length of the rest. */
  private rest = 0;
  /** A sentence end or a line that starts with "#" in the label. */
  private sentence = false;
  private first = "";

  get isLabel(): boolean {
    return !this.blank && !this.sentence && this.word.length + this.rest <= KICKER_MAX;
  }

  add(x: string): void {
    const visible = x.search(/\S/);
    if (visible === -1) {
      this.spaces = x + this.spaces;
      return;
    }
    let body = x.slice(visible);
    if (this.blank) {
      body = body.trimEnd();
      this.sentence = /[.!?。！？]\s/.test(`${body} `) || body.includes("\n#");
    } else {
      const joint = body + this.spaces + this.first;
      this.sentence ||= /[.!?。！？]\s/.test(joint) || joint.includes("\n#");
    }
    const firstSpace = body.search(/\s/);
    if (this.blank) {
      if (firstSpace !== -1) this.rest = withoutLinkTargets(body.slice(firstSpace)).length;
    } else if (firstSpace === -1 && !this.spaces) {
      // It joins the first word.
      this.word.add(body);
    } else {
      const lastWord = /\S*$/.exec(body)!.index;
      const joins = !this.spaces && lastWord < body.length;
      const middle = firstSpace === -1 ? "" : body.slice(firstSpace, joins ? lastWord : body.length);
      if (joins) this.word.add(body.slice(lastWord));
      this.rest += withoutLinkTargets(middle).length + (joins ? 0 : this.spaces.length) + this.word.length;
    }
    if (this.blank || firstSpace !== -1 || this.spaces) {
      this.word = new WordShown();
      this.word.add(firstSpace === -1 ? body : body.slice(0, firstSpace));
    }
    this.blank = false;
    this.first = body[0]!;
    this.spaces = x.slice(0, visible);
  }
}

/** A place in `Written`: a piece and an offset in it. */
type Place = [piece: number, offset: number];

/** The single heading of the element just read and the text before its line, kept as the reader goes up. */
interface Section {
  /** The piece where the element's text starts. */
  start: number;
  /** The text from there to the heading line, the first 7 characters from there, and of the line. */
  before: string;
  head: string;
  lineHead: string;
  /** Where the line starts, and just after its line end. */
  line: Place;
  end: Place;
  /** The pieces from here to the line's are emptied. */
  emptied: number;
  /** Whether `before` is a label. */
  check: LabelCheck;
}

/**
 * The level a heading is written at. A card's heading often has the level of the heading of the section it sits in
 * («Allegati», then a card «Allegato» with the file's link, both h5): written at that level, the section heading had
 * no text of its own and the card stood as a section beside it, so the words «Allegati» and the file ended up in
 * different passages. A heading inside an element that follows a heading of its own level in the same element (the
 * section's heading is a child of that element, the card's is deeper) is written one level below it: the card is
 * part of that section, and so are the card's own sub-headings, one level below it. Only while the section heading has
 * no text of its own before that element: a section with its text, and then other sections each in an element of its
 * own (a row of columns, `<section>` blocks), are sections side by side. A heading that is a child of the same element
 * as the earlier one is a new section, as before, and so is any heading once the element that holds the section's
 * heading has been read to its end.
 */
class CardOutline {
  /** Section headings whose element is still being read: their level (as written), the heading and its element. */
  private open: { level: number; heading: HTMLElement; parent: Node | null }[] = [];
  /** Cards being read: the section element's child that holds the card, and the card heading's level before it moved. */
  private cards: { el: Node; level: number }[] = [];
  /** Every element found to hold a card. */
  private held = new Set<Node>();

  level(original: number, heading: HTMLElement): number {
    // A card's sub-headings move with its heading.
    const level = this.cards.some((c) => original > c.level) ? Math.min(original + 1, 6) : original;
    const parent = heading.parentNode;
    const section = this.open.find((s) => s.level === level);
    const card = section && section.parent !== parent ? cardOf(section, heading, this.held, original, level) : null;
    // A card: inside a later element of the section heading's own element. Not below level 6 (none is written).
    const written = card ? Math.min(level + 1, 6) : level;
    if (card && !this.cards.some((c) => c.el === card)) this.cards.push({ el: card, level });
    if (card) this.held.add(card);
    // A heading ends the sections of its level and below; a card's heading heads its sub-headings.
    this.open = this.open.filter((s) => s.level < written);
    this.open.push({ level: written, heading, parent });
    return written;
  }

  /** The element has been read to its end: its section headings are closed, and so is the card it holds. */
  leave(el: HTMLElement): void {
    if (this.open.some((s) => s.parent === el)) this.open = this.open.filter((s) => s.parent !== el);
    if (this.cards.some((c) => c.el === el)) this.cards = this.cards.filter((c) => c.el !== el);
  }
}

/**
 * The child of the section heading's element that holds the heading, when the heading is that section's card: no text
 * between the section heading and it, other than the section's cards before it, and the heading opens it (at most a
 * label before it inside it, as `kickerAfterHeading` moves, or the cards before it). Not a card at level 5 or 6 when it
 * holds deeper headings: there is no level below for them, and written at the card's they would close it.
 */
function cardOf(section: { heading: HTMLElement; parent: Node | null }, heading: HTMLElement, cards: Set<Node>, original: number, level: number): Node | null {
  let el: Node = heading;
  while (el.parentNode && el.parentNode !== section.parent) el = el.parentNode;
  if (el.parentNode !== section.parent) return null;
  const siblings = section.parent!.childNodes;
  const from = siblings.indexOf(section.heading);
  const to = siblings.indexOf(el);
  if (from < 0 || to <= from) return null;
  if (!siblings.slice(from + 1, to).every((n) => cards.has(n) || !plain(n.text))) return null;
  if (!cards.has(el) && !opens(el, heading)) return null;
  if (level >= 5 && el.nodeType === NodeType.ELEMENT_NODE && selectInside(el as HTMLElement, "h1,h2,h3,h4,h5,h6").some((h) => Number(h.tagName.slice(1)) > original)) return null;
  return el;
}

/** Whether the heading opens the element that holds it: before it inside it, no text or only a label. */
function opens(el: Node, heading: Node): boolean {
  const before: string[] = [];
  for (let n = heading; n !== el && n.parentNode; n = n.parentNode) {
    const kin = n.parentNode.childNodes;
    for (const k of kin.slice(0, kin.indexOf(n)).reverse()) before.unshift(plain(k.text));
  }
  const text = plain(before.join(" "));
  return !text || kickerLabel(text) !== null;
}

/**
 * Text in pieces, as the page is read. Moving a label after a heading (`kickerAfterHeading`, for each element that holds
 * one heading) works on the text before the heading line only, so that nested elements do not join and copy the text
 * again at each level: the pieces before the line are emptied and the label is put at the line's end by `text()`.
 */
class Written {
  readonly pieces: string[] = [];
  readonly outline = new CardOutline();
  /** Characters dropped from the start of a piece (made when first needed: a link's text is written apart too). */
  private cut: Map<number, number> | null = null;
  /** Labels to put in a piece at an offset, the one moved last first. */
  private labels: Map<number, Map<number, string[]>> | null = null;
  private section: Section | null = null;

  push(s: string): void {
    this.pieces.push(s);
  }

  /** A heading's text: `\n\n## Title\n\n`. */
  heading(s: string): void {
    const at = this.pieces.length;
    this.pieces.push(s);
    // The line is s without its first and last "\n".
    const check = new LabelCheck();
    check.add("\n");
    this.section = { start: at, before: "\n", head: s.slice(0, 7), lineHead: s.slice(1, Math.min(8, s.length - 1)), line: [at, 1], end: [at, s.length - 1], emptied: at, check };
  }

  /** `kickerAfterHeading` on the text from piece `start` on, which holds one heading. */
  kickerAfterHeading(start: number): void {
    const s = this.section!;
    const region = this.pieces.slice(start, s.start).join("");
    if (region) {
      const at = region.concat(s.head).search(/\n#{1,6} /);
      if (at !== -1 && at < region.length) {
        // A line that reads as a heading comes before: it is the line now.
        const nl = region.indexOf("\n", at + 1);
        const inBefore = nl === -1 ? s.before.indexOf("\n") : -1;
        const lineLength = nl !== -1 ? nl + 1 - at : region.length - at + (inBefore !== -1 ? inBefore + 1 : s.before.length + 1);
        s.lineHead = region.slice(at, at + 7).concat(s.head).slice(0, Math.min(7, lineLength));
        s.end = nl !== -1 ? this.after(start, nl) : inBefore !== -1 ? this.after(s.start, inBefore) : [s.line[0], s.line[1] + 1];
        s.line = this.place(start, at);
        s.emptied = s.line[0];
        s.before = region.slice(0, at);
        s.check = new LabelCheck();
        s.check.add(s.before);
      } else {
        s.before = region.concat(s.before);
        s.check.add(region);
      }
      s.head = region.concat(s.head).slice(0, 7);
    }
    s.start = start;
    if (!s.check.isLabel) return;
    const label = s.before.trim();
    for (let i = start; i < s.emptied; i++) this.pieces[i] = "";
    if (s.line[1]) (this.cut ??= new Map()).set(s.line[0], s.line[1]);
    this.labels ??= new Map();
    let at = this.labels.get(s.end[0]);
    if (!at) this.labels.set(s.end[0], (at = new Map()));
    let here = at.get(s.end[1]);
    if (!here) at.set(s.end[1], (here = []));
    here.push(label);
    s.emptied = start;
    s.before = "";
    s.check = new LabelCheck();
    s.head = (s.lineHead.length < 7 ? `${s.lineHead}\n${label}\n\n` : s.lineHead).slice(0, 7);
  }

  /** The place of character `i` of the text from piece `from` on (before any label put in it). */
  private place(from: number, i: number): Place {
    for (let p = from, n = 0; ; p++) {
      const skip = this.cut?.get(p) ?? 0;
      const length = this.pieces[p]!.length - skip;
      if (i < n + length) return [p, skip + i - n];
      n += length;
    }
  }

  /** The place just after that character. */
  private after(from: number, i: number): Place {
    const [p, offset] = this.place(from, i);
    return [p, offset + 1];
  }

  text(): string {
    const { cut, labels } = this;
    if (!labels) return this.pieces.join("");
    return this.pieces
      .map((piece, i) => {
        let from = cut?.get(i) ?? 0;
        const at = labels.get(i);
        if (!at) return from ? piece.slice(from) : piece;
        let s = "";
        for (const offset of [...at.keys()].sort((a, b) => a - b)) {
          s += piece.slice(from, offset);
          const moved = at.get(offset)!;
          for (let j = moved.length - 1; j >= 0; j--) s += `\n${moved[j]}\n\n`;
          from = offset;
        }
        return s + piece.slice(from);
      })
      .join("");
  }
}

function resolve(href: string, base: string): string | null {
  try {
    const u = new URL(href, base);
    if (u.protocol !== "http:" && u.protocol !== "https:") return null;
    u.hash = "";
    return u.toString();
  } catch {
    return null;
  }
}

const XML_ENTITIES: Record<string, string> = { amp: "&", lt: "<", gt: ">", quot: '"', apos: "'" };

/** XML text: its five named references and numeric ones, each ended by ";" (an address's "&sect=2" is text). */
function decodeXml(s: string): string {
  return s.replace(/&(?:#x([0-9a-f]+)|#(\d+)|(amp|lt|gt|quot|apos));/gi, (m, hex: string | undefined, dec: string | undefined, name: string | undefined) => {
    if (name) return XML_ENTITIES[name.toLowerCase()] ?? m;
    const code = hex ? parseInt(hex, 16) : Number(dec);
    return code > 0 && code < 0x110000 ? String.fromCodePoint(code) : m;
  });
}

/** <loc> entries from a sitemap or sitemap index. */
export function parseSitemap(xml: string): { urls: string[]; sitemaps: string[] } {
  const isIndex = /<sitemapindex[\s>]/i.test(xml);
  // A CDATA section is read the same way: generators escape "&" in it too, as 1.0.45 read them.
  const locs = sitemapLocs(xml).map((raw) => decodeXml(raw).trim());
  return isIndex ? { urls: [], sitemaps: locs } : { urls: locs, sitemaps: [] };
}

/**
 * What each `<loc>` holds, tags in any case: text up to the `</loc>` with no tag in between, or a CDATA section
 * that ends where only spaces are left before `</loc>`. A scan, linear in the file: a pattern that backtracks
 * would take minutes on a malformed file.
 */
function sitemapLocs(xml: string): string[] {
  const open = /<loc>/gi;
  const space = /\s*/y;
  const cdata = /<!\[CDATA\[/iy;
  const close = /\s*<\/loc>/iy;
  const closesAt = (i: number) => {
    close.lastIndex = i;
    return close.test(xml) ? close.lastIndex : -1;
  };
  const locs: string[] = [];
  // From here on no CDATA section has an end before </loc>: found once, not searched again.
  let noCdataEnd = Infinity;
  for (let m = open.exec(xml); m; m = open.exec(xml)) {
    const start = open.lastIndex;
    space.lastIndex = start;
    space.test(xml);
    cdata.lastIndex = space.lastIndex;
    if (cdata.test(xml)) {
      const from = cdata.lastIndex;
      if (from >= noCdataEnd) continue;
      let e = xml.indexOf("]]>", from);
      let after = -1;
      while (e !== -1 && (after = closesAt(e + 3)) === -1) e = xml.indexOf("]]>", e + 1);
      if (e === -1) {
        noCdataEnd = from;
        continue;
      }
      locs.push(xml.slice(from, e));
      open.lastIndex = after;
      continue;
    }
    const tag = xml.indexOf("<", start);
    const after = tag === -1 ? -1 : closesAt(tag);
    if (after === -1) continue;
    locs.push(xml.slice(start, tag));
    open.lastIndex = after;
  }
  return locs;
}
