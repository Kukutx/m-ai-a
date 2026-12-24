/**
 * Outside texts as markdown-ish text, with their title and dates. It runs in the reader's worker (parse.ts), with a time
 * limit. Pure: no files, no network, no settings.
 */
import { toStorableText } from "@m-ai-a/protocol";
import { pdfPageHeading } from "./chunk.js";
import { decodeText } from "./decode.js";
import type { ExtractedDocument } from "./extract.js";
import { cutHtml, extractPage, NO_BASE_URL, normalizeDate } from "./html.js";
import { MIN_PAGE_TEXT, needsJavaScript } from "./pageSignals.js";

/** A document to read: a file's bytes, or what the parser of a PDF or Word file gave. */
export type DocumentTask =
  | { kind: "html" | "markdown" | "text"; bytes: Uint8Array; contentType: string; name: string; baseUrl: string | undefined }
  | { kind: "pdf"; pages: string[]; totalPages: number; title: string | null; name: string }
  | { kind: "docx"; html: string; name: string };
/** What the worker reads: a document, or the addresses an llms.txt file lists. */
export type ReadTask = DocumentTask | { kind: "links"; text: string; baseUrl: string };
export type ReadResult<T extends ReadTask> = T extends { kind: "links" } ? string[] : ExtractedDocument;

/** Reads one task. A document's text and title come without what no database stores (NUL, unpaired surrogates). */
export function readTask(task: ReadTask): ExtractedDocument | string[] {
  if (task.kind === "links") return parseLlmsTxt(task.text, task.baseUrl);
  const doc = readDocument(task);
  return { ...doc, title: toStorableText(doc.title), text: toStorableText(doc.text) };
}

function readDocument(task: DocumentTask): ExtractedDocument {
  switch (task.kind) {
    case "html": {
      const { baseUrl } = task;
      // A larger page would take more memory than the server has: its beginning is read.
      const { html, cut } = cutHtml(decodeText(task.bytes, { contentType: task.contentType, html: true }));
      const page = extractPage(html, baseUrl ?? NO_BASE_URL);
      return {
        title: page.title === (baseUrl ?? NO_BASE_URL) ? titleOf(page.text, task.name) : page.title,
        text: page.text,
        canonical: baseUrl ? page.canonical : null,
        links: page.nofollow ? [] : page.links,
        noindex: page.noindex,
        nofollow: page.nofollow,
        published: page.published,
        modified: page.modified,
        eventStart: page.eventStart,
        eventEnd: page.eventEnd,
        ...(cut ? { truncated: true } : {}),
        ...(page.text.trim().length < MIN_PAGE_TEXT && needsJavaScript(html) ? { needsJavaScript: true } : {}),
      };
    }
    case "markdown": {
      const { title, body, published, modified } = frontMatter(decodeText(task.bytes, { contentType: task.contentType }).replace(/^\uFEFF/, ""));
      return { title: title ?? titleOf(body, task.name), text: body.trim(), published, modified };
    }
    case "text": {
      const text = decodeText(task.bytes, { contentType: task.contentType }).replace(/^\uFEFF/, "").trim();
      return { title: titleOf(text, task.name), text };
    }
    case "pdf": {
      const pages = task.pages.map(tidyLines);
      const title = task.title?.trim() ? task.title.trim().slice(0, 500) : titleOf("", task.name);
      // Page markers become headings, so citations can point people to the right page.
      const numbered = pages.map((p, i) => ({ p, n: i + 1 })).filter((x) => x.p);
      const text = task.totalPages > 1 ? numbered.map((x) => `## ${pdfPageHeading(x.n)}\n\n${x.p}`).join("\n\n") : (numbered[0]?.p ?? "");
      return { title, text, ...(task.totalPages > pages.length ? { truncated: true } : {}) };
    }
    case "docx": {
      // Read as a page is (HTML_LIMITS): the parser's heap bounds the conversion, not the reading of what it gives.
      const { html, cut } = cutHtml(`<main>${task.html}</main>`);
      const page = extractPage(html, NO_BASE_URL);
      return { title: titleOf(page.text, task.name), text: page.text, ...(cut ? { truncated: true } : {}) };
    }
  }
}

/** Title from the first markdown heading, else from the name. */
function titleOf(text: string, name: string): string {
  // The line's own indent, then the heading.
  const h = /^[^\S\n\r\u2028\u2029]*#\s+(.+)$/m.exec(text);
  if (h) return h[1]!.trim().slice(0, 500);
  let base = name.split(/[?#]/)[0]!.split("/").filter(Boolean).pop() ?? name;
  try {
    base = decodeURIComponent(base);
  } catch {
    /* a % that encodes nothing («sconto 20%.txt»): the name as written */
  }
  return base.replace(/\.[a-z0-9]+$/i, "").replace(/[-_]+/g, " ").trim().slice(0, 500) || "Untitled";
}

/** Strip YAML front matter, keeping its title and dates if any. */
function frontMatter(md: string): { title: string | null; body: string; published: string | null; modified: string | null } {
  const m = /^---\r?\n([\s\S]*?)\r?\n---\r?\n/.exec(md);
  if (!m) return { title: null, body: md, published: null, modified: null };
  const field = (names: string) => {
    const [, space, value] = new RegExp(`^(?:${names}):(\\s*)(\\S.*)$`, "m").exec(m[1]!) ?? [];
    // On the name's own line, or on the next one when that is indented and not a list.
    if (!value || (/[\n\r]/.test(space!) && (/[\n\r]$/.test(space!) || /^-(?:\s|$)/.test(value)))) return null;
    const f = value.trimEnd();
    // Quotes with nothing between them are no value; else one at each end goes, unless it is all there is.
    return /^(["'])\1$/.test(f) ? null : f.replace(/^["'](?=.)/, "").replace(/(?<=.)["']$/, "").trim() || null;
  };
  const date = (names: string) => {
    const v = field(names);
    return v ? normalizeDate(v) : null;
  };
  return { title: field("title"), body: md.slice(m[0].length), published: date("date|published|pubDate"), modified: date("updated|lastmod|modified|last_modified") };
}

/** Text without spaces at the end of its lines, and with one empty line at most between two. */
export const tidyLines = (text: string): string => text.replace(/(?<![ \t])[ \t]+\n/g, "\n").replace(/\n{3,}/g, "\n\n").trim();

/**
 * Links listed in an llms.txt file (https://llmstxt.org): markdown links,
 * resolved against the file's URL, in order, without duplicates.
 */
export function parseLlmsTxt(md: string, baseUrl: string): string[] {
  const out = new Set<string>();
  // Neither a link's text holds a `[` nor its address a `](`: another link starts there.
  for (const m of md.matchAll(/\[[^[\]]*\]\(\s*<?((?:(?!\]\()[^)\s>])+)>?(?:\s+"[^"]*")?\s*\)/g)) {
    try {
      const u = new URL(m[1]!, baseUrl);
      if (u.protocol !== "http:" && u.protocol !== "https:") continue;
      u.hash = "";
      out.add(u.toString());
    } catch {
      /* skip */
    }
  }
  return [...out];
}
