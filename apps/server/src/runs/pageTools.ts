/**
 * The `read_source_page` tool's work for one answer: a page of the assistant's own sources, whole, as a new numbered source,
 * when the passages the model has are a slice of a longer page (a listing, a long table, fees). Which pages may be
 * read, and how, is in knowledge/pages.ts; here only the choice of page, the limits and the tool's text.
 */
import type { SourcePassage, ToolDef } from "../models/types.js";
import { type IndexedPage, type PageRef, PAGES_PER_ANSWER, pagePassage } from "../knowledge/pages.js";
import { sourcesBlock, type PromptClock } from "./prompt.js";

export const SOURCE_PAGE_TOOL = "read_source_page";

export const sourcePageToolDef: ToolDef = {
  name: SOURCE_PAGE_TOOL,
  description:
    "Read a whole page of this site's sources and get it back as a new numbered source you can cite. Give the number of a source you have (or the url a source gives). " +
    "Use it when a source is only a part of a longer page that holds the answer: a list or table (how many there are, all of them), " +
    "or a page's fees, documents needed, deadlines, opening hours, steps or requirements. Only pages of this site's sources can be opened, at most 3 per answer; " +
    "a long page comes in parts, and the result says when there are more.",
  parameters: {
    type: "object",
    properties: {
      source: { type: "integer", minimum: 1, description: "The number (index) of a source you have: its whole page is opened." },
      url: { type: "string", minLength: 8, maxLength: 2048, description: "Or the page's address, as a source's url gives it." },
      part: { type: "integer", minimum: 1, maximum: 50, description: "For a long page, the part to read: 1 (the default) is the start." },
    },
    additionalProperties: false,
  },
};

/** Most sources one answer holds, as for the search tool (knowledgeSearch). */
const SOURCES_MAX = 30;

export const NOT_A_PAGE =
  "This is not a page of this site's sources, or it cannot be read here. Open only a source's number or the url a source gives, or search instead.";

/** A whole number from a tool's argument (the model may write 3 or "3"); null otherwise. */
const wholeNumber = (v: unknown): number | null => {
  const n = typeof v === "string" && v.trim() !== "" ? Number(v) : v;
  return typeof n === "number" && Number.isInteger(n) && n >= 1 ? n : null;
};

/**
 * Opens pages for one answer. Each page part opened is appended to `sources` with the next number (earlier numbers
 * stay valid); at most `pages` parts and `max` sources in all. A part given already is not added again. Refusals and
 * pages that are not found do not count towards the limit, and read nothing.
 */
export function pageOpener(
  sources: SourcePassage[],
  load: (ref: PageRef, part: number) => Promise<IndexedPage | null>,
  opts: { pages?: number; max?: number; now?: PromptClock } = {},
) {
  const pages = opts.pages ?? PAGES_PER_ANSWER;
  const max = opts.max ?? SOURCES_MAX;
  let opened = 0;
  return async (input: Record<string, unknown>): Promise<{ text: string; fresh: SourcePassage[] }> => {
    if (opened >= pages) return { text: `No more pages can be opened for this answer (at most ${pages}). Answer with the sources you have.`, fresh: [] };
    if (sources.length >= max) return { text: "No more sources fit in this answer. Answer with the sources you have.", fresh: [] };
    const part = wholeNumber(input.part) ?? 1;
    const number = wholeNumber(input.source);
    let ref: PageRef;
    if (number !== null) {
      const given = sources.find((s) => s.index === number);
      if (!given) return { text: `There is no source [${number}]. Give the number of a source you have, or its url.`, fresh: [] };
      // An official website's passage is not in the index (it was read for this answer): there is no page of it here.
      if (given.official) return { text: NOT_A_PAGE, fresh: [] };
      ref = { documentId: given.documentId };
    } else if (typeof input.url === "string" && input.url.trim()) ref = { url: input.url };
    else return { text: "Give the number of a source you have, or the url a source gives.", fresh: [] };
    // Counted before the page is read, so calls run side by side cannot pass the limit; given back when none is added.
    opened++;
    const page = await load(ref, part).catch((e: unknown) => {
      opened--;
      throw e;
    });
    const refused = (text: string) => {
      opened--;
      return { text, fresh: [] };
    };
    if (!page || page.parts === 0) return refused(NOT_A_PAGE);
    if (!page.text) return refused(`This page has ${page.parts} part${page.parts === 1 ? "" : "s"}: ask for a part from 1 to ${page.parts}.`);
    const already = sources.find((s) => !s.chunkId && s.documentId === page.documentId && s.content === page.text);
    if (already) return refused(`This page${page.parts > 1 ? `'s part ${page.part}` : ""} is already source [${already.index}]: use it.`);
    if (sources.length >= max) return refused("No more sources fit in this answer. Answer with the sources you have.");
    const fresh = pagePassage(page, sources.length + 1);
    sources.push(fresh);
    const rest =
      page.part < page.parts
        ? `\n(This is part ${page.part} of ${page.parts} of the page. When the answer may be in the rest, open part ${page.part + 1}; otherwise give the user the page's link for the rest.)`
        : "";
    return { text: `${sourcesBlock([fresh], opts.now)}${rest}`, fresh: [fresh] };
  };
}
