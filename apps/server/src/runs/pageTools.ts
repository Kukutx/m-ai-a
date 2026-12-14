/**
 * Whole pages for an answer, as numbered sources: the page the visitor is on (when the question is about it, see
 * visitorPageUse), and pages the model opens with `open_page` when the passages it has are a slice of a longer page (a
 * listing, a long table, fees).
 * The loading (which pages, who may read them) is in knowledge/pages.ts; here only the numbering and the tool's text.
 */
import type { SourcePassage } from "../models/types.js";
import { type IndexedPage, PAGES_PER_ANSWER, pagePassage } from "../knowledge/pages.js";
import { queryTokens, searchTokens, termMatches } from "../knowledge/tokenize.js";
import { sourcesBlock, type PromptClock } from "./prompt.js";

/** Most sources one answer holds, as for the search tool. */
const SOURCES_MAX = 30;
/** A question with at most this many search words may have no subject of its own ("quanto costa?", "how do I apply?"). */
const NO_SUBJECT_WORDS = 2;

/**
 * A question with no subject of its own: at most NO_SUBJECT_WORDS search words, none of them in the title or heading of
 * a passage found for it ("quanto costa?" finds no page called so; "chi è il sindaco?" finds the mayor's page).
 */
export function withoutSubject(question: string, found: readonly SourcePassage[]): boolean {
  const words = queryTokens(question);
  if (words.length > NO_SUBJECT_WORDS) return false;
  const named = new Set(found.flatMap((s) => searchTokens(`${s.title} ${s.heading ?? ""}`)));
  return !words.some((w) => termMatches(w, named));
}

/**
 * How the visitor's page is given with a question: always its title and outline (in the page context); whole, as a
 * numbered source, only when the search found it for this question or the question has no subject of its own and is
 * not a follow-up (a follow-up's subject is the conversation's). Most questions are asked from a home page.
 */
export function visitorPageUse(page: IndexedPage, found: readonly SourcePassage[], query: string, followUp: boolean): "whole" | "outline" {
  if (found.some((s) => s.documentId === page.documentId)) return "whole";
  return !followUp && withoutSubject(query, found) ? "whole" : "outline";
}

/**
 * Adds the visitor's page to the sources found for the question, as the last one. Its passages found already go (all
 * of them when the page fits whole; when it is cut, those it holds), the others keep their order, and the sources are
 * numbered again from 1: nothing is cited yet. Returns the page's number.
 */
export function withVisitorPage(sources: SourcePassage[], page: IndexedPage): number {
  const held = (s: SourcePassage) => !page.truncated || page.text.includes(s.content.trim());
  const kept = sources.filter((s) => s.documentId !== page.documentId || !held(s));
  const all = [...kept, pagePassage(page, kept.length + 1)];
  sources.splice(0, sources.length, ...all);
  sources.forEach((s, i) => {
    s.index = i + 1;
    if (s.copies) s.copies = s.copies.map((c) => ({ ...c, index: i + 1 }));
  });
  return sources.length;
}

/**
 * The `open_page` tool's work for one answer: the page at an address, appended as a new numbered source (earlier
 * numbers stay valid), at most `pages` pages and `max` sources in all. A page given whole already is not added again.
 */
export function pageOpener(
  sources: SourcePassage[],
  load: (url: string) => Promise<IndexedPage | null>,
  opts: { pages?: number; max?: number; now?: PromptClock } = {},
) {
  const pages = opts.pages ?? PAGES_PER_ANSWER;
  const max = opts.max ?? SOURCES_MAX;
  let opened = 0;
  return async (url: string): Promise<{ text: string; fresh: SourcePassage[] }> => {
    if (opened >= pages) return { text: `No more pages can be opened for this answer (at most ${pages}). Answer with the sources you have.`, fresh: [] };
    if (sources.length >= max) return { text: "No more sources fit in this answer. Answer with the sources you have.", fresh: [] };
    const page = await load(url);
    if (!page) {
      return {
        text: "This address is not a page of this site's sources, or it cannot be read here. Open only an address that a source gives as its url, or search instead.",
        fresh: [],
      };
    }
    const whole = pagePassage(page, 0).content;
    const given = sources.find((s) => s.documentId === page.documentId && s.content === whole);
    if (given) return { text: `This page is already source [${given.index}]: use it.`, fresh: [] };
    opened++;
    const fresh = pagePassage(page, sources.length + 1);
    sources.push(fresh);
    const cut = page.truncated ? "\n(Only the first part of this page fits: for the rest, give the user the page's link.)" : "";
    return { text: `${sourcesBlock([fresh], opts.now)}${cut}`, fresh: [fresh] };
  };
}
