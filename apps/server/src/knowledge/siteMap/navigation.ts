/**
 * What a site's home page says about the site: its name, the main menu's sections, the other links (sub-menus,
 * footer, page) and the organisation's facts its footer shows. Read from the page's structure (landmarks, lists,
 * links, metadata), never from a template's or vendor's class names; the page reader (html.ts) drops menus and
 * footers, so this reads them on its own.
 */
import type { SuggestedFacts } from "@m-ai-a/protocol";
import { parse, type HTMLElement } from "node-html-parser";
import { hostOf, pathKey, siteHost } from "./sections.js";

/** A link of the home page. `place`: the main menu (`level` 0 for its first level), the footer, or elsewhere on the page. */
export interface PageLink {
  url: string;
  label: string;
  place: "menu" | "footer" | "page";
  level: number;
}

export interface HomeRead {
  name: string | null;
  /** The main menu's first level, links to pages of this site, in order. */
  menu: PageLink[];
  /** The page's other links: deeper menu levels, the footer, the rest. */
  links: PageLink[];
  facts: SuggestedFacts;
}

/** As html.ts reads a page (a browser's tree), with script text kept for the page's structured data. */
const OPTIONS = { lowerCaseTagName: true, closeAllByClosing: true, parseNoneClosedTags: true, blockTextElements: { script: true, style: false, noscript: false, pre: true } };

/** Menus that are not the site's sections: breadcrumbs, pages of a list, skip links, languages, social profiles. */
const NOT_SECTIONS = /breadcrumb|briciol|pagination|paginazion|pager|skip|salta|lingu|language|social|share|condivid/i;
/** Words a menu that is the main one uses in its name. */
const MAIN_MENU = /main|princip|primar|menu|navigazione|navigation/i;
const ASSET = /\.(png|jpe?g|gif|webp|svg|ico|css|js|pdf|docx?|xlsx?|odt|zip|xml|rss|ics|json)$/i;
/** Words of a home page's title that are not the site's name. */
const NOT_A_NAME = /^(home( ?page)?|pagina iniziale|benvenut[aeio]?\b.*|welcome\b.*|startseite|accueil|inicio|portale istituzionale)$/i;

const tag = (el: HTMLElement): string => (el.tagName ?? "").toLowerCase();
const clean = (text: string): string => text.replace(/[\s\u00a0]+/g, " ").trim();
const attr = (el: HTMLElement, name: string): string => el.getAttribute(name)?.trim() ?? "";

/** The element and its ancestors, up to the page. */
function* lineage(el: HTMLElement | null): Generator<HTMLElement> {
  for (let e = el; e && tag(e); e = e.parentNode as HTMLElement | null) yield e;
}

const isFooter = (el: HTMLElement): boolean => tag(el) === "footer" || attr(el, "role") === "contentinfo";
const inFooter = (el: HTMLElement): boolean => [...lineage(el)].some(isFooter);
const isHeader = (el: HTMLElement): boolean => tag(el) === "header" || attr(el, "role") === "banner";

/** How an element names itself: its label, id and class. */
const selfName = (el: HTMLElement): string => `${attr(el, "aria-label")} ${attr(el, "id")} ${attr(el, "class")}`;

/** A link's words: its text, else its label or title. */
function linkLabel(a: HTMLElement): string {
  const text = clean(a.text);
  return (text || clean(attr(a, "aria-label")) || clean(attr(a, "title"))).slice(0, 120);
}

/** The address a link leads to, when it is a page (not a fragment, a script, an e-mail or a file). */
function linkTarget(a: HTMLElement, base: string): string | null {
  const href = attr(a, "href");
  if (!href || href.startsWith("#") || /^(javascript|mailto|tel|sms|data):/i.test(href)) return null;
  let url: URL;
  try {
    url = new URL(href, base);
  } catch {
    return null;
  }
  if (url.protocol !== "http:" && url.protocol !== "https:") return null;
  if (ASSET.test(url.pathname)) return null;
  url.hash = "";
  return url.toString();
}

/** How many list items hold the link inside the menu: 1 for the first level of a list menu, 0 without lists. */
function depthIn(a: HTMLElement, menu: HTMLElement): number {
  let n = 0;
  for (const e of lineage(a)) {
    if (e === menu) break;
    if (tag(e) === "li") n++;
  }
  return n;
}

/** The list (or the menu itself) that holds a first-level link. */
function listOf(a: HTMLElement, menu: HTMLElement): HTMLElement {
  for (const e of lineage(a)) {
    if (e === menu) return menu;
    if (tag(e) === "ul" || tag(e) === "ol") return e;
  }
  return menu;
}

interface MenuChoice {
  el: HTMLElement;
  first: PageLink[];
  deeper: PageLink[];
  score: number;
}

/**
 * The main menu: among the page's navigation landmarks outside the footer that are not breadcrumbs, page lists or
 * language and social menus, the one whose first list has the most links to pages of this site (2 to 20), with a
 * preference for one in the page's header or named as the main menu. Its first list only: a second list in the same
 * menu (topics, utility links) is not the site's sections.
 */
function mainMenu(root: HTMLElement, base: string, site: string): MenuChoice | null {
  let best: MenuChoice | null = null;
  for (const nav of root.querySelectorAll("nav, [role=navigation]")) {
    if (inFooter(nav) || NOT_SECTIONS.test(selfName(nav))) continue;
    // A menu inside another one is read with it.
    if ([...lineage(nav.parentNode as HTMLElement | null)].some((e) => tag(e) === "nav" || attr(e, "role") === "navigation")) continue;
    const anchors = nav.querySelectorAll("a[href]").filter((a) => linkTarget(a, base));
    if (!anchors.length) continue;
    const depths = anchors.map((a) => depthIn(a, nav));
    const top = Math.min(...depths);
    const topAnchors = anchors.filter((_, i) => depths[i] === top);
    const firstList = listOf(topAnchors[0]!, nav);
    const first: PageLink[] = [];
    const deeper: PageLink[] = [];
    const seen = new Set<string>();
    for (const a of anchors) {
      const url = linkTarget(a, base)!;
      const key = pathKey(url);
      const label = linkLabel(a);
      if (!label || !key) continue;
      const isFirst = depthIn(a, nav) === top && listOf(a, nav) === firstList;
      if (isFirst && hostOf(url) === site && key !== "/" && !seen.has(key)) {
        seen.add(key);
        first.push({ url, label, place: "menu", level: 0 });
      } else if (!isFirst) {
        deeper.push({ url, label, place: "menu", level: 1 });
      }
    }
    if (first.length < 2 || first.length > 20) continue;
    const score = first.length + ([...lineage(nav)].some(isHeader) ? 5 : 0) + (MAIN_MENU.test(selfName(nav)) ? 5 : 0);
    if (!best || score > best.score) best = { el: nav, first, deeper, score };
  }
  return best;
}

/** The site's name: its metadata, its structured data, else the part of the page's title that is not «Home». */
function siteName(root: HTMLElement, ld: Record<string, unknown>[]): string | null {
  const meta = (sel: string) => clean(root.querySelector(sel)?.getAttribute("content") ?? "");
  const fromMeta = meta("meta[property='og:site_name']") || meta("meta[name='application-name']");
  if (fromMeta) return fromMeta.slice(0, 200);
  const org = ld.find((x) => typeof x.name === "string" && /organization|governmentorganization|localbusiness|website/i.test(String(x["@type"] ?? "")));
  if (org) return clean(String(org.name)).slice(0, 200);
  const title = clean(root.querySelector("title")?.text ?? "");
  const parts = title.split(/\s+[|–—-]\s+|\s*::\s*/).map(clean).filter((p) => p && !NOT_A_NAME.test(p));
  return parts[0]?.slice(0, 200) ?? null;
}

/** The page's structured data (JSON-LD), flattened one level (`@graph`); what does not parse is left out. */
function structuredData(root: HTMLElement): Record<string, unknown>[] {
  const out: Record<string, unknown>[] = [];
  for (const s of root.querySelectorAll("script")) {
    if (!/ld\+json/i.test(attr(s, "type"))) continue;
    try {
      const data: unknown = JSON.parse(s.rawText);
      const items = Array.isArray(data) ? data : [data];
      for (const item of items) {
        if (!item || typeof item !== "object") continue;
        const graph = (item as { "@graph"?: unknown })["@graph"];
        if (Array.isArray(graph)) out.push(...graph.filter((g): g is Record<string, unknown> => !!g && typeof g === "object"));
        else out.push(item as Record<string, unknown>);
      }
    } catch {
      // Not JSON: left out.
    }
  }
  return out;
}

const EMAIL = /[A-Za-z0-9._%+-]+@[A-Za-z0-9-]+(?:\.[A-Za-z0-9-]+)*\.[A-Za-z]{2,}/g;
const IS_EMAIL = /^[A-Za-z0-9._%+-]+@[A-Za-z0-9-]+(?:\.[A-Za-z0-9-]+)*\.[A-Za-z]{2,}$/;
/** A telephone number after its label: «Tel.», «Telefono», «Centralino», «Phone». */
const LABELLED_PHONE = /(?:\btel(?:efono)?\b\.?|\bphone\b|\bcentralino\b|\bnumero verde\b|\btelephone\b)\s*[:.]?\s*(\+?\d[\d\s./-]{4,18}\d)/gi;

const unique = (list: string[], max: number): string[] => [...new Set(list)].slice(0, max);

/** The organisation's facts shown on the page: e-mail addresses, telephone numbers and address, from its footer first. */
function pageFacts(root: HTMLElement, pageUrl: string, name: string | null, ld: Record<string, unknown>[]): SuggestedFacts {
  const footers = root.querySelectorAll("footer, [role=contentinfo]").filter((f) => ![...lineage(f.parentNode as HTMLElement | null)].some(isFooter));
  const scope = footers.length ? footers : [root];
  const text = scope.map((f) => f.text).join("\n");
  const links = scope.flatMap((f) => f.querySelectorAll("a[href]"));
  const mails = links.map((a) => attr(a, "href")).filter((h) => /^mailto:/i.test(h)).map((h) => decodeSafe(h.slice(7).split("?")[0]!).trim().toLowerCase());
  const phones = links.map((a) => attr(a, "href")).filter((h) => /^tel:/i.test(h)).map((h) => decodeSafe(h.slice(4)).replace(/\s+/g, " ").trim());
  const labelled = [...text.matchAll(LABELLED_PHONE)].map((m) => m[1]!.replace(/\s+/g, " ").trim());
  const address =
    clean(scope.flatMap((f) => f.querySelectorAll("address"))[0]?.text ?? "") ||
    postalAddress(ld) ||
    clean(scope.flatMap((f) => f.querySelectorAll("[itemprop=address]"))[0]?.text ?? "");
  let website: string | null = null;
  try {
    website = `${new URL(pageUrl).origin}/`;
  } catch {
    website = null;
  }
  return {
    name,
    address: address ? address.slice(0, 300) : null,
    phones: unique([...phones, ...labelled].filter((p) => p.replace(/\D/g, "").length >= 6), 5),
    emails: unique([...mails, ...[...text.matchAll(EMAIL)].map((m) => m[0].toLowerCase())].filter((e) => IS_EMAIL.test(e)), 5),
    website,
  };
}

function decodeSafe(s: string): string {
  try {
    return decodeURIComponent(s);
  } catch {
    return s;
  }
}

/** A schema.org postal address in the structured data, as one line. */
function postalAddress(ld: Record<string, unknown>[]): string {
  for (const item of ld) {
    const a = item.address;
    if (typeof a === "string") return clean(a);
    if (a && typeof a === "object") {
      const x = a as Record<string, unknown>;
      const line = [x.streetAddress, [x.postalCode, x.addressLocality].filter(Boolean).join(" "), x.addressRegion].filter((v) => typeof v === "string" && v.trim()).join(", ");
      if (line) return clean(line);
    }
  }
  return "";
}

/** Reads the home page: `pageUrl` is its address after redirects (links resolve against it, or against its `<base>`). */
export function readHome(html: string, pageUrl: string): HomeRead {
  const root = parse(html, OPTIONS);
  const baseHref = root.querySelector("base[href]")?.getAttribute("href");
  let base = pageUrl;
  try {
    if (baseHref) base = new URL(baseHref, pageUrl).toString();
  } catch {
    base = pageUrl;
  }
  const site = siteHost(new URL(pageUrl).host);
  const ld = structuredData(root);
  const name = siteName(root, ld);
  const menu = mainMenu(root, base, site);
  const inMenu = new Set(menu ? menu.el.querySelectorAll("a[href]") : []);
  const links: PageLink[] = [...(menu?.deeper ?? [])];
  for (const a of root.querySelectorAll("a[href]")) {
    if (inMenu.has(a)) continue;
    const url = linkTarget(a, base);
    const label = linkLabel(a);
    if (!url || !label) continue;
    links.push({ url, label, place: inFooter(a) ? "footer" : "page", level: 0 });
  }
  return { name, menu: menu?.first ?? [], links, facts: pageFacts(root, pageUrl, name, ld) };
}
