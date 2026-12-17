/**
 * The sections of a site and the pages that belong to each: pure functions shared by reading a site, proposing its
 * sources, the coverage check and the generated lists. A section is an address path (`/servizi`); a page belongs to it
 * when its path is under that one, or when the page's first path segment is another form of the section's last one
 * (`/servizio/carta-identita` belongs to `/servizi`, `/ufficio/anagrafe` to `/amministrazione/uffici`): content systems
 * often list a section's items under the singular of its name.
 */
import type { SiteSection } from "@m-ai-a/protocol";
import type { SectionKindRule, SiteProfile } from "./profile.js";

/** A host compared as people mean it: lower case, without a leading `www.`. */
export const siteHost = (host: string): string => host.toLowerCase().replace(/^www\./, "");

/** The host of an address as siteHost gives it; null when it is not an address. */
export function hostOf(url: string): string | null {
  try {
    return siteHost(new URL(url).host);
  } catch {
    return null;
  }
}

/**
 * The path of an address as sections compare it: decoded where it can be, lower case, without a final slash or an
 * index file (`/servizi/index.html` is `/servizi`); `/` for the home page. Null when it is not an address.
 */
export function pathKey(url: string): string | null {
  let path: string;
  try {
    path = new URL(url).pathname;
  } catch {
    return null;
  }
  try {
    path = decodeURIComponent(path);
  } catch {
    // Kept as it is: a broken escape is still a path.
  }
  path = path.toLowerCase().replace(/\/index\.(?:html?|php|aspx?)$/, "/").replace(/\/+$/, "");
  return path || "/";
}

/** Whether `path` is `key` or under it. */
export const under = (path: string, key: string): boolean => key === "/" || path === key || path.startsWith(`${key}/`);

const stripAccents = (s: string): string => s.normalize("NFD").replace(/\p{M}+/gu, "");

/**
 * One form for the forms of a word in an address segment, word by word: `servizi` and `servizio` give `serviz`,
 * `notizie` and `notizia` `notiz`, `luoghi` and `luogo` `luog`, `services` and `service` `servic`. A word is cut only
 * when at least three letters stay.
 */
export function fold(segment: string): string {
  return stripAccents(segment.toLowerCase())
    .split(/[-_.\s]+/)
    .filter(Boolean)
    .map((w) => {
      const plural = w.length > 4 && w.endsWith("s") && !w.endsWith("ss") ? w.slice(0, -1) : w;
      const stem = plural.replace(/h?[aeiou]+$/, "");
      return stem.length >= 3 ? stem : plural;
    })
    .join("-");
}

/** A link's text as kinds compare it: no accents, lower case, single spaces, no closing arrows or punctuation. */
export const normalLabel = (text: string): string =>
  stripAccents(text)
    .toLowerCase()
    .replace(/[\s\u00a0]+/g, " ")
    .replace(/[\s›»>→:.,;!]+$/u, "")
    .trim();

/** An address segment made readable as a label: `vivere-il-comune` gives «Vivere il comune». */
export function readableSegment(segment: string): string {
  let s = segment;
  try {
    s = decodeURIComponent(segment);
  } catch {
    // As it is.
  }
  s = s.replace(/\.(?:html?|php|aspx?)$/i, "").replace(/[-_]+/g, " ").trim();
  return s ? s.charAt(0).toUpperCase() + s.slice(1) : segment;
}

/** The kind of section a link names, by its words or its address; null for none. */
export function kindOf(label: string, path: string | null, profile: SiteProfile): SectionKindRule | null {
  const words = normalLabel(label);
  for (const rule of profile.kinds) if (rule.labels.some((re) => re.test(words))) return rule;
  if (path) for (const rule of profile.kinds) if (rule.paths.includes(path)) return rule;
  return null;
}

/** The first segment of a path (`/servizio/cie` gives `servizio`); null for the home page. */
const firstSegment = (path: string): string | null => path.split("/").filter(Boolean)[0] ?? null;
const lastSegment = (key: string): string => key.split("/").filter(Boolean).at(-1) ?? "";

/**
 * How closely a page belongs to a section: the length of the section's path when the page is under it, a little less
 * when only its first segment is another form of the section's last one (and that segment is not a section's own
 * first segment), or -1.
 */
function closeness(host: string, path: string, section: SiteSection, site: string, firstSegments: Set<string>): number {
  const own = section.otherSite ? hostOf(section.url) : site;
  if (host !== own) return -1;
  if (under(path, section.key)) return section.key.length;
  const first = firstSegment(path);
  if (!first || firstSegments.has(first)) return -1;
  const last = lastSegment(section.key);
  return last && fold(first) === fold(last) ? section.key.length - 0.5 : -1;
}

/** The first segments of the sections' own paths on the site: a page under one of them belongs there, not to a lookalike. */
const ownFirstSegments = (sections: readonly SiteSection[]): Set<string> =>
  new Set(sections.filter((s) => !s.otherSite).map((s) => firstSegment(s.key)).filter((x): x is string => !!x));

/**
 * Finds, for many addresses, the section each belongs to: the closest one (the longest path it is under, so a page of
 * `/amministrazione/uffici` belongs to that section rather than to `/amministrazione`). `site`: the host the sections
 * not marked `otherSite` are on (siteHost).
 */
export function sectionFinder(sections: readonly SiteSection[], site: string): (url: string) => SiteSection | null {
  const firsts = ownFirstSegments(sections);
  return (url) => {
    const host = hostOf(url);
    const path = pathKey(url);
    if (!host || !path) return null;
    let best: SiteSection | null = null;
    let score = -1;
    for (const s of sections) {
      const c = closeness(host, path, s, site, firsts);
      if (c > score) [best, score] = [s, c];
    }
    return best;
  };
}

/** Whether a page belongs to a section or to one nested in it (a crawl of the section's folder would read it, or its lookalike). */
export function belongsUnder(url: string, section: SiteSection, sections: readonly SiteSection[], site: string): boolean {
  const host = hostOf(url);
  const path = pathKey(url);
  if (!host || !path) return false;
  return closeness(host, path, section, site, ownFirstSegments(sections)) >= 0;
}
