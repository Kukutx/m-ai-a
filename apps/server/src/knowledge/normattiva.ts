/**
 * Italian national law from Normattiva (1.0.54), the provider `normattiva` of law texts (lawTexts.ts).
 *
 * Where the text comes from, in this order:
 * 1. a local copy of chosen acts (Akoma Ntoso files of Normattiva's ready-made collections, text in force), when the
 *    server has one (`LAW_TEXTS_DIR`) and it holds the act: long articles are whole there (the other two stop at comma 100);
 * 2. the open-data API (`atto/dettaglio-atto-urn`), the text in force of one article;
 * 3. the article's own public page by URN (`/uri-res/N2Ls?urn:…!vig=<today>`), the address the visitor's link opens,
 *    read only when robots.txt allows it; never a search page.
 * The act is found by kind, number and year with the API's advanced search (`ricerca/avanzata`), never by free text,
 * whose results come in date order. A source that fails (an error, a time limit, a 5xx) is never read as «no such act»
 * or «repealed»: only a text read says that.
 */
import { open, readdir, readFile, stat } from "node:fs/promises";
import { join } from "node:path";
import { decodeEntities } from "./connectors/jsonApi.js";
import { DayCache, Spacing, SpacingBusy, type LawArticleRequest, type LawArticleText, type LawComma, type LawProvider, type LawRead, type LawReadFailure, type LawReadOptions, type LawReference, type SpacingTurn } from "./lawTexts.js";
import { safeFetch } from "./safeFetch.js";

export const NORMATTIVA_API = "https://api.normattiva.it/t/normattiva.api/bff-opendata/v1/api/v1";
export const NORMATTIVA_SITE = "https://www.normattiva.it";

/** Act kinds: how the API's search names them, the URN's authority and type, and how they are usually written. */
export const NORMATTIVA_KINDS = {
  legge: { search: "LEGGE", urn: "stato:legge", written: "legge (L.)" },
  "decreto.legislativo": { search: "DECRETO LEGISLATIVO", urn: "stato:decreto.legislativo", written: "decreto legislativo (D.Lgs.)" },
  "decreto.legge": { search: "DECRETO-LEGGE", urn: "stato:decreto.legge", written: "decreto-legge (D.L.)" },
  dpr: { search: "DECRETO DEL PRESIDENTE DELLA REPUBBLICA", urn: "presidente.repubblica:decreto", written: "decreto del Presidente della Repubblica (D.P.R.)" },
  dpcm: { search: "DECRETO DEL PRESIDENTE DEL CONSIGLIO DEI MINISTRI", urn: "presidente.consiglio.ministri:decreto", written: "decreto del Presidente del Consiglio dei ministri (D.P.C.M.)" },
  "regio.decreto": { search: "REGIO DECRETO", urn: "stato:regio.decreto", written: "regio decreto (R.D.)" },
  "legge.costituzionale": { search: "LEGGE COSTITUZIONALE", urn: "stato:legge.costituzionale", written: "legge costituzionale" },
} as const;
export type NormattivaKind = keyof typeof NORMATTIVA_KINDS;
const KIND_BY_URN = new Map<string, NormattivaKind>(Object.entries(NORMATTIVA_KINDS).map(([k, v]) => [v.urn, k as NormattivaKind]));

/** How much is read and given. */
export const NORMATTIVA_LIMITS = {
  /** Requests to Normattiva (API and site together) are at least this far apart. */
  gapMs: 2000,
  /** A request that would wait longer than this for its turn is not queued: the text could not be read now. */
  queueWaitMs: 12_000,
  timeoutMs: 8000,
  apiBytes: 3 * 1024 * 1024,
  /** An article page carries the whole act's index before the article (1.5 MB for the highway code). */
  pageBytes: 4 * 1024 * 1024,
  /** After a 5xx of the API, it is not asked again for this long (the public page is read instead). */
  apiPauseMs: 5 * 60_000,
  /** The text given for one article when no commi are asked: a long article gives its first commi and their numbers. */
  articleChars: 9000,
  /** Commi asked in one request. */
  commi: 12,
  /** Articles read in the day are kept whole (any commi asked later come from them), up to this many characters in all. */
  cacheChars: 10_000_000,
  /** A local copy older than this is not used (its text is not known to be in force). */
  localMaxAgeDays: 45,
  localFileBytes: 64 * 1024 * 1024,
} as const;

/** Kinds of act whose URNs the article API refuses (400), checked on 17 December 2026: DPR 445/2000, DPCM 194/2014. */
const API_REFUSES = new Set<NormattivaKind>(["dpr", "dpcm"]);

// ---------------------------------------------------------------------------------------------------------------
// Names, URNs, links

/** The Latin suffixes of an inserted article or comma (bis, ter … vicies semel). */
const LATIN_SUFFIX = String.raw`(?:bis|ter|quater|quinquies|sexies|septies|octies|novies|nonies|decies|undecies|duodecies|terdecies|quaterdecies|quinquiesdecies|sexiesdecies|septiesdecies|octiesdecies|noviesdecies|novodecies|vicies(?:[\s-]?(?:semel|bis|ter|quater|quinquies|sexies|septies|octies|novies))?|tricies)`;
const ARTICLE_SHAPE = new RegExp(String.raw`^\d{1,4}(?:[\s-]?${LATIN_SUFFIX})?$`, "i");

/**
 * What is wrong with a request before anything is sent; null when it can be asked. Only an act's kind, number and
 * year and an article's number leave the server, each in the shape an act has (a year from 1800 to next year, a
 * number of at most 5 digits, an article of at most 4 digits with a Latin suffix, an annex from 1 to 20): digits
 * from a conversation (a phone number, a tax code) never reach the source.
 */
export function lawRequestProblem(req: Pick<LawArticleRequest, "act" | "article" | "annex">, today: string): string | null {
  const year = req.act.year;
  const latest = Number(today.slice(0, 4)) + 1;
  if (!Number.isInteger(year) || year < 1800 || year > latest) return `give the act's year (1800 to ${latest})`;
  if (!/^\d{1,5}$/.test(req.act.number.trim())) return "give the act's number as a number of at most 5 digits (e.g. 241)";
  if (!ARTICLE_SHAPE.test(req.article.trim())) return "give the article as a number of at most 4 digits, with its suffix if any (e.g. 3 or 204-bis)";
  if (req.annex !== null && (!Number.isInteger(req.annex) || req.annex < 1 || req.annex > 20)) return "give the annex as a number from 1 to 20";
  return null;
}

/** An article's number as a URN writes it: "204-bis" → "204bis". */
const urnArticle = (a: string) => a.toLowerCase().replace(/[\s-]+/g, "");
/** An article or comma as the answer check compares it: lower case, no spaces or dashes ("204 bis" = "204-bis"). */
export const articleKey = (a: string) => urnArticle(a).replace(/^0+(?=\d)/, "");

export function actKeyOf(kind: string, number: string | number, year: number | string): string {
  return `${kind}:${String(number).toLowerCase().replace(/\s+/g, "")}:${year}`;
}

/** The act's URN (`urn:nir:stato:legge:1990-08-07;241`), with the annex (`:1`) of an act approved by a decree. */
export function actUrn(kind: NormattivaKind, date: string, number: string, annex: number | null = null): string {
  return `urn:nir:${NORMATTIVA_KINDS[kind].urn}:${date};${number}${annex ? `:${annex}` : ""}`;
}

/** The address that opens the article in the version in force on `day` (the visitor's link: what was read). */
export function articleLink(actUrnValue: string, article: string, day: string): string {
  return `${NORMATTIVA_SITE}/uri-res/N2Ls?${actUrnValue}~art${urnArticle(article)}!vig=${day}`;
}

/** An article URN of the configuration (`urn:nir:stato:legge:1990-08-07;241~art22`) as a request; null when it is not one. */
export function parseArticleUrn(ref: string): (LawArticleRequest & { date: string }) | null {
  const m = /^urn:nir:([a-z.]+:[a-z.]+):(\d{4})-(\d{2})-(\d{2});([0-9a-z]+)(?::(\d+))?~art([0-9]+[a-z]*)$/i.exec(ref.trim());
  if (!m) return null;
  const kind = KIND_BY_URN.get(m[1]!.toLowerCase());
  if (!kind) return null;
  const article = m[7]!.toLowerCase().replace(/^(\d+)([a-z]+)$/, "$1-$2");
  return { act: { kind, number: m[5]!.toLowerCase(), year: Number(m[2]) }, article, annex: m[6] ? Number(m[6]) : null, commi: [], date: `${m[2]}-${m[3]}-${m[4]}` };
}

/** The act and article a link to the site opens («…/uri-res/N2Ls?urn:nir:stato:legge:1990-08-07;241~art2!vig=…»);
 * article null for the act's link; null for any other address. */
export function linkedArticle(url: string): { actKey: string; article: string | null } | null {
  let u = url;
  try {
    u = decodeURIComponent(url);
  } catch {
    // Not encoded as an address should be: read as written.
  }
  if (!/^https?:\/\/(?:www\.)?normattiva\.it\//i.test(u)) return null;
  const urn = /urn:nir:[^!@\s()[\]]+/i.exec(u)?.[0];
  if (!urn) return null;
  const whole = !/~art/i.test(urn);
  const p = parseArticleUrn(whole ? `${urn}~art1` : urn);
  return p ? { actKey: actKeyOf(p.act.kind, p.act.number, p.act.year), article: whole ? null : p.article } : null;
}

/** The article a link to the site opens, as a request (its annex included); null for an act's link or any other address. */
export function linkedRequest(url: string): LawArticleRequest | null {
  let u = url;
  try {
    u = decodeURIComponent(url);
  } catch {
    // Not encoded as an address should be: read as written.
  }
  if (!/^https:\/\/(?:www\.)?normattiva\.it\//i.test(u)) return null;
  const urn = /urn:nir:[^!@\s()[\]]+~art[0-9a-z]+/i.exec(u)?.[0];
  const p = urn ? parseArticleUrn(urn) : null;
  return p ? { act: p.act, article: p.article, annex: p.annex, commi: [] } : null;
}

// ---------------------------------------------------------------------------------------------------------------
// Text of an article (the API's HTML, the public page's article block, the local copy's XML)

/** Text of an HTML or XML fragment: tags out (a line break for `<br>` and block ends), entities decoded, amendment marks out. */
export function plainText(fragment: string): string {
  const text = decodeEntities(
    fragment
      .replace(/<br\s*\/?>/gi, "\n")
      .replace(/<\/(p|div|li|point|list|intro|content)>/gi, "\n")
      .replace(/<[^<>]*>/g, " "),
  );
  return withoutMarks(text);
}

/** Amendment marks `((…))` and the replacement character out; spaces and blank lines folded. */
export function withoutMarks(text: string): string {
  return text
    .replace(/\(\(\s*/g, "")
    .replace(/\s*\)\)/g, "")
    .replace(/[ \t\u00A0]+/g, " ")
    .replace(/ *\n */g, "\n")
    .replace(/\n{2,}/g, "\n")
    .trim();
}

/**
 * An article's heading as said: `(( (Motivazione del provvedimento) ))` → `Motivazione del provvedimento`; a code's
 * markers of the rule's kind (`(R)`, `(L)`) and the sources it was taken from (`( legge n. 10 del 1977, art. 1 ; …`) out.
 */
export const headingText = (raw: string): string | null => {
  let t = plainText(raw)
    .replace(/^\(?\s*(?:L|R|L-R)\s*\)\s*/, "")
    .split("\n")[0]!
    .trim();
  t = t.replace(/^\((.*)\)\.?$/s, "$1").replace(/\.$/, "").trim();
  return t || null;
};

/**
 * Where each `div` of a text ends: the index of a `<div` → the index after its matching end tag. One pass with a
 * stack, so a page of many blocks that never end is read in linear time; a block that never ends has no entry.
 */
function divEnds(html: string): Map<number, number> {
  const ends = new Map<number, number>();
  const open: number[] = [];
  const tag = /<(\/?)div\b[^>]*>/gi;
  for (let m = tag.exec(html); m; m = tag.exec(html)) {
    if (!m[1]) open.push(m.index);
    else if (open.length) ends.set(open.pop()!, m.index + m[0].length);
  }
  return ends;
}

/** The div starting at `from` (an index of `<div`), through its matching end tag; null when it does not end. */
function divAt(html: string, from: number, ends = divEnds(html)): string | null {
  const end = ends.get(from);
  return end === undefined ? null : html.slice(from, end);
}

export interface ParsedArticle {
  /** "Art. 3" as the text numbers it, as an article key ("3", "204bis"). */
  num: string | null;
  heading: string | null;
  commi: LawComma[];
  /** An article without numbered commi: its text. */
  text: string | null;
}

/** The article in Normattiva's article HTML (`bodyTesto`: the API's `articoloHtml` and the public page's block). */
export function articleFromHtml(html: string): ParsedArticle {
  const numRaw = /class="article-num-akn"[^>]*>([\s\S]*?)<\/h2>/i.exec(html)?.[1];
  const num = numRaw ? /art\.?\s*([0-9]+(?:[\s-]*[a-z]+)?)/i.exec(plainText(numRaw))?.[1] ?? null : null;
  const ends = divEnds(html);
  const headingStart = html.search(/<div class="article-heading-akn"/i);
  const heading = headingStart >= 0 ? headingText(divAt(html, headingStart, ends) ?? "") : null;
  const commi: LawComma[] = [];
  const starts = [...html.matchAll(/<div class="art-comma-div-akn"/gi)].map((m) => m.index);
  for (const [i, start] of starts.entries()) {
    // A comma ends at its end tag or where the next comma starts, whichever comes first: a block that never ends, or
    // blocks nested in one another, never run over the rest of the page again.
    const div = html.slice(start, Math.min(ends.get(start) ?? Number.POSITIVE_INFINITY, starts[i + 1] ?? html.length));
    const n = /class="comma-num-akn"[^>]*>([\s\S]*?)<\/span>/i.exec(div)?.[1];
    const body = div.replace(/<span class="comma-num-akn"[^>]*>[\s\S]*?<\/span>/i, "");
    const text = plainText(body);
    const numText = n ? plainText(n).replace(/\.$/, "").trim() : "";
    if (text) commi.push({ num: numText, text });
  }
  let text: string | null = null;
  let head = heading;
  let n = num;
  if (!commi.length) {
    // No numbered commi (a code's article, a one-paragraph article): the block's text after the number and the heading.
    const rest = withoutNotes(html).replace(/<h2 class="article-num-akn"[\s\S]*?<\/h2>/i, "").replace(/<div class="article-heading-akn"[\s\S]*?<\/div>/i, "");
    let body = plainText(rest.replace(/<h2[^>]*>[\s\S]*?<\/h2>/gi, ""));
    // «Art. 107.\nForma della celebrazione.\nNel giorno…»: the number and the heading as the text writes them.
    const lead = /^Art\.?\s*(\d+(?:[\s-]*[a-z]+)?)\.?\s*\n/i.exec(body);
    if (lead) {
      n ??= lead[1]!;
      body = body.slice(lead[0].length);
      const line = /^([^\n]{2,160})\n/.exec(body)?.[1];
      if (line && !head && /^\(?[A-ZÀ-Þ]/.test(line) && !/^\d/.test(line) && line.split(" ").length <= 20) {
        head = headingText(line);
        body = body.slice(line.length + 1);
      }
    }
    text = body.trim() || null;
  }
  return { num: n ? articleKey(n) : null, heading: head, commi, text };
}

/** An article's block without its update notes («AGGIORNAMENTO (n)», `art_aggiornamento-akn`): notes are not the rule. */
function withoutNotes(html: string): string {
  const ends = divEnds(html);
  let out = "";
  let at = 0;
  for (const m of html.matchAll(/<div class="art_aggiornamento-akn"/gi)) {
    // Inside a note already taken out.
    if (m.index < at) continue;
    out += html.slice(at, m.index);
    const end = ends.get(m.index);
    // A note that never ends takes the rest with it.
    if (end === undefined) return out;
    at = end;
  }
  return out + html.slice(at);
}

/** The public page's article block and its validity dates (`Testo in vigore dal: 27-11-2026 al: 31-12-2026`). */
export function articleFromPage(page: string): (ParsedArticle & { from: string | null; to: string | null }) | null {
  const start = page.search(/<div class="bodyTesto"/i);
  if (start < 0) return null;
  const block = divAt(page, start);
  if (!block) return null;
  const date = (id: string) => {
    const m = new RegExp(`id="${id}"[^>]*>(?:&nbsp;|\\s)*(\\d{1,2})-(\\d{1,2})-(\\d{4})`, "i").exec(page);
    return m ? `${m[3]}-${m[2]!.padStart(2, "0")}-${m[1]!.padStart(2, "0")}` : null;
  };
  return { ...articleFromHtml(block), from: date("artInizio"), to: date("artFine") };
}

/** `20050308` → `2005-03-08`; "0" and anything else → null. */
const apiDate = (v: unknown): string | null => {
  const s = String(v ?? "");
  return /^\d{8}$/.test(s) && s !== "99999999" ? `${s.slice(0, 4)}-${s.slice(4, 6)}-${s.slice(6, 8)}` : null;
};

export interface ApiArticle {
  title: string;
  subject: string;
  html: string;
  from: string | null;
  to: string | null;
}

/**
 * The item in force on `day` of an `atto/dettaglio-atto-urn` answer: the act comes either as `data.atto` or as items of
 * `data.lista` (one of them can be the Gazzetta's republication with notes, starting on «0»). Chosen by its validity
 * dates, never by position; null when no item is in force that day (`future` when one starts later).
 */
export function apiArticleInForce(body: unknown, day: string): { article: ApiArticle | null; future: string | null } {
  const data = (body as { data?: { atto?: unknown; lista?: unknown } } | null)?.data;
  const items = [data?.atto, ...(Array.isArray(data?.lista) ? data.lista : [])].filter((x): x is Record<string, unknown> => !!x && typeof x === "object");
  let best = null as ApiArticle | null;
  let future = null as string | null;
  for (const it of items) {
    const from = apiDate(it.articoloDataInizioVigenza);
    if (!from || typeof it.articoloHtml !== "string") continue;
    const end = String(it.articoloDataFineVigenza ?? "");
    const to = end === "99999999" ? null : apiDate(end);
    if (from > day) {
      future = future && future < from ? future : from;
      continue;
    }
    if (to && to < day) continue;
    if (!best || (best.from ?? "") < from)
      best = { title: String(it.titolo ?? "").trim(), subject: String(it.sottoTitolo ?? "").replace(/\s+/g, " ").trim(), html: it.articoloHtml, from, to };
  }
  return { article: best, future };
}

/** Whether a text says the article or comma is repealed («ARTICOLO ABROGATO DAL…», «COMMA ABROGATO…»). */
export const repealedText = (text: string, what: "articolo" | "comma") => new RegExp(`^\\W*${what}\\s+abrogat`, "i").test(text.trim());

const AMENDS = /\b(?:è|e'|sono)\s+(?:sostituit|inserit|aggiunt|abrogat|soppress)|sono apportate le seguenti modificazioni/i;
/** An article that only changes other acts (its heading says so and its commi are amendments). */
export function amendingOnly(a: ParsedArticle): boolean {
  if (!a.heading || !/modific/i.test(a.heading) || !a.commi.length) return false;
  return a.commi.filter((c) => AMENDS.test(c.text)).length * 2 > a.commi.length;
}

// ---------------------------------------------------------------------------------------------------------------
// Local copy (Akoma Ntoso files of the ready-made collections, text in force)

interface LocalAct {
  file: string;
  /** The day the copy was made (downloaded.txt, else the folder's date). */
  day: string;
  /** The day from which the act's version in the file is in force (`…_VIGENZA_2026-11-27_…`). */
  inForce: string;
}

/** The first bytes of a file (where an Akoma Ntoso file names its act), without reading the rest. */
async function fileHead(path: string, bytes = 8192): Promise<string> {
  const f = await open(path, "r");
  try {
    const buf = Buffer.alloc(bytes);
    const { bytesRead } = await f.read(buf, 0, bytes, 0);
    return buf.subarray(0, bytesRead).toString("utf8");
  } finally {
    await f.close();
  }
}

/** The commi of an article in an Akoma Ntoso text (`<article eId="art_1">…<paragraph eId="art_1__para_738">`), with its notes. */
export function articleFromAkn(xml: string, article: string): ParsedArticle | null {
  const id = urnArticle(article);
  const open = new RegExp(`<article eId="art_(?:${id}|${id.replace(/^(\d+)([a-z]+)$/, "$1-$2")})"[^>]*>`, "i").exec(xml);
  if (!open) return null;
  const end = xml.indexOf("</article>", open.index);
  const body = xml.slice(open.index + open[0].length, end < 0 ? undefined : end);
  const heading = /<heading>([\s\S]*?)<\/heading>/i.exec(body.slice(0, 2000))?.[1];
  const commi: LawComma[] = [];
  const notes = new Map<string, string>();
  const para = /<paragraph(?:\s+eId="[^"]*")?[^>]*>([\s\S]*?)<\/paragraph>/gi;
  for (let m = para.exec(body); m; m = para.exec(body)) {
    const inner = m[1]!;
    const n = /^\s*<num>([\s\S]*?)<\/num>/i.exec(inner)?.[1];
    if (n) {
      const text = plainText(inner.replace(/^\s*<num>[\s\S]*?<\/num>/i, ""));
      commi.push({ num: plainText(n).replace(/\.$/, ""), text });
      continue;
    }
    // The unnumbered paragraph at the end: «AGGIORNAMENTO (n)» notes.
    const all = plainText(inner);
    for (const block of all.split(/\n(?=AGGIORNAMENTO \(\d+\))/)) {
      const k = /^AGGIORNAMENTO \((\d+)\)\n?([\s\S]*)$/.exec(block.trim());
      if (k) notes.set(k[1]!, k[2]!.trim());
    }
  }
  for (const c of commi) {
    const refs = [...c.text.matchAll(/\((\d{1,3})\)/g)].map((m) => m[1]!).filter((r) => notes.has(r));
    if (refs.length) c.notes = [...new Set(refs)].map((r) => `AGGIORNAMENTO (${r}) ${notes.get(r)!}`);
  }
  const whole = commi.length ? "" : plainText(body.replace(/<num>[\s\S]*?<\/num>/i, "").replace(/<heading>[\s\S]*?<\/heading>/i, ""));
  // Its update notes («-------- AGGIORNAMENTO (n) …») are not the rule.
  const text = commi.length ? null : whole.replace(/\n?-{4,}\s*\n\s*AGGIORNAMENTO \(\d+\)[\s\S]*$|\n\s*AGGIORNAMENTO \(\d+\)[\s\S]*$/, "").trim() || null;
  return { num: articleKey(article), heading: heading ? headingText(heading) : null, commi, text };
}

/**
 * Akoma Ntoso files of Normattiva's collections in a folder (and its subfolders), found by the act's URN. Only text in
 * force is used: a file whose name does not say `VIGENZA_` (an original text) is refused.
 */
export class LocalLawCopy {
  private index: Promise<Map<string, LocalAct>> | null = null;
  constructor(private readonly dir: string, private readonly now: () => Date = () => new Date()) {}

  private load(): Promise<Map<string, LocalAct>> {
    return (this.index ??= (async () => {
      const found = new Map<string, LocalAct>();
      // The day the copy was downloaded: written next to it (downloaded.txt, YYYY-MM-DD) by whoever made it; else the
      // folder's own date. The files' dates are the collection's, not the copy's.
      const said = (await readFile(join(this.dir, "downloaded.txt"), "utf8").catch(() => "")).trim();
      const folder = await stat(this.dir).catch(() => null);
      const day = /^\d{4}-\d{2}-\d{2}$/.test(said) ? said : (folder?.mtime.toISOString().slice(0, 10) ?? "1970-01-01");
      const walk = async (d: string, depth: number): Promise<void> => {
        if (depth > 3) return;
        for (const e of await readdir(d, { withFileTypes: true }).catch(() => [])) {
          const p = join(d, e.name);
          if (e.isDirectory()) await walk(p, depth + 1);
          else if (/\.xml$/i.test(e.name) && /_VIGENZA_\d{4}-\d{2}-\d{2}/i.test(e.name)) {
            const info = await stat(p).catch(() => null);
            if (!info || info.size > NORMATTIVA_LIMITS.localFileBytes) continue;
            const urn = /<FRBRalias name="urn:nir" value="([^"]+)"/.exec(await fileHead(p).catch(() => ""))?.[1]?.toLowerCase();
            const inForce = /_VIGENZA_(\d{4}-\d{2}-\d{2})/i.exec(e.name)![1]!;
            // Two files of one act (two collections): the newer version wins.
            if (urn && !((found.get(urn)?.inForce ?? "") > inForce)) found.set(urn, { file: p, day, inForce });
          }
        }
      };
      await walk(this.dir, 0);
      return found;
    })());
  }

  /** The act's file, when the copy has it and it is recent enough. */
  async act(urn: string): Promise<(LocalAct & { stale: boolean }) | null> {
    const hit = (await this.load()).get(urn.toLowerCase());
    if (!hit) return null;
    const age = (this.now().getTime() - Date.parse(`${hit.day}T00:00:00Z`)) / 86_400_000;
    return { ...hit, stale: age > NORMATTIVA_LIMITS.localMaxAgeDays };
  }

  readonly readFile = (file: string) => readFile(file, "utf8");
}

// ---------------------------------------------------------------------------------------------------------------
// The provider

/** One HTTP call as the provider makes it (tests replace it with recorded answers). */
export type NormattivaFetch = (req: { url: string; method: "GET" | "POST"; body?: unknown; maxBytes: number; signal?: AbortSignal | undefined }) => Promise<{ status: number; body: string }>;

export const normattivaFetch: NormattivaFetch = async (req) => {
  const r = await safeFetch(req.url, {
    allowPrivate: false,
    method: req.method,
    maxBytes: req.maxBytes,
    timeoutMs: NORMATTIVA_LIMITS.timeoutMs,
    maxRedirects: req.method === "GET" ? 2 : 0,
    accept: req.method === "POST" ? "application/json" : "text/html,text/plain;q=0.9",
    ...(req.body !== undefined ? { body: JSON.stringify(req.body), headers: { "content-type": "application/json" } } : {}),
    ...(req.signal ? { signal: req.signal } : {}),
    // A redirect may only stay on Normattiva's own hosts.
    onRequest: (url) => {
      if (url.protocol !== "https:" || !/(^|\.)normattiva\.it$/.test(url.hostname)) throw new Error(`redirect off Normattiva: ${url.hostname}`);
    },
  });
  return { status: r.status, body: r.body };
};

/** Whether robots.txt lets anyone read `path` (the `User-agent: *` group; the longest matching rule wins). */
export function robotsAllow(robots: string, path: string): boolean {
  let applies = false;
  let best: { len: number; allow: boolean } | null = null;
  let inGroupHeader = false;
  for (const raw of robots.split(/\r?\n/)) {
    const line = raw.replace(/#.*/, "").trim();
    const m = /^([a-z-]+)\s*:\s*(.*)$/i.exec(line);
    if (!m) continue;
    const field = m[1]!.toLowerCase();
    const value = m[2]!.trim();
    if (field === "user-agent") {
      if (!inGroupHeader) applies = false;
      inGroupHeader = true;
      if (value === "*") applies = true;
      continue;
    }
    inGroupHeader = false;
    if (!applies || (field !== "allow" && field !== "disallow") || !value) continue;
    const rule = value.replace(/\*/g, "");
    if (path.startsWith(rule) && (!best || rule.length >= best.len)) best = { len: rule.length, allow: field === "allow" };
  }
  return best ? best.allow : true;
}

export interface NormattivaOptions {
  fetch?: NormattivaFetch;
  /** A folder with Akoma Ntoso files of Normattiva's collections (text in force), read first. */
  localDir?: string | null | undefined;
  spacing?: Spacing;
  now?: () => Date;
  log?: { warn(o: object, msg: string): void; debug?(o: object, msg: string): void } | undefined;
}

const DAY_MS = 86_400_000;

/** `p`, or the reason `signal` gives when it stops first (the wait for an answer another read asked for). */
function until<T>(p: Promise<T>, signal: AbortSignal | undefined): Promise<T> {
  if (!signal) return p;
  signal.throwIfAborted();
  return new Promise<T>((resolve, reject) => {
    const stop = () => reject(signal.reason);
    signal.addEventListener("abort", stop, { once: true });
    p.then(
      (v) => {
        signal.removeEventListener("abort", stop);
        resolve(v);
      },
      (err: unknown) => {
        signal.removeEventListener("abort", stop);
        reject(err);
      },
    );
  });
}

/** What an article read holds besides its text. */
type ReadBase = Omit<LawArticleText, "heading" | "commi" | "text" | "missing" | "repealed" | "more" | "kind">;

export function normattivaProvider(o: NormattivaOptions = {}): LawProvider {
  const fetcher = o.fetch ?? normattivaFetch;
  const spacing = o.spacing ?? new Spacing(NORMATTIVA_LIMITS.gapMs, Date.now, NORMATTIVA_LIMITS.queueWaitMs);
  const now = o.now ?? (() => new Date());
  const local = o.localDir ? new LocalLawCopy(o.localDir, now) : null;
  const acts = new DayCache<{ date: string; number: string; title: string } | LawReadFailure>();
  // An article read is kept whole for the day, whatever commi were asked: the commi asked later are taken from it.
  const texts = new DayCache<{ article: ParsedArticle; base: ReadBase } | (LawRead & { ok: false })>(500, Date.now, {
    weigh: (v) => ("article" in v ? v.article.commi.reduce((n, c) => n + c.text.length + (c.notes?.join("").length ?? 0), v.article.text?.length ?? 0) : 0),
    most: NORMATTIVA_LIMITS.cacheChars,
  });
  let apiPausedUntil = 0;
  let robots: { at: number; text: string | null } | null = null;
  // Asked once at a time in each queue (its lane and tenant): reads of that queue that need the same act, or robots.txt,
  // while it is being asked wait for that answer. A read never waits for a request in another tenant's queue or lane.
  const findingActs = new Map<string, Promise<{ date: string; number: string; title: string } | LawReadFailure>>();
  const readingRobots = new Map<string, Promise<void>>();
  const queueOf = (who: SpacingTurn | undefined) => `${who?.test ? "t" : "v"}:${who?.key ?? ""}`;

  /**
   * One request, in its turn in the queue (whose: `turn.who`); `turn.onRequest` hears it leave. Null, with nothing
   * sent, when `skip` says at its turn that it is no longer worth sending (the API paused meanwhile).
   */
  async function call(req: Parameters<NormattivaFetch>[0], turn: Pick<LawReadOptions, "who" | "onRequest">): Promise<{ status: number; body: string }>;
  async function call(req: Parameters<NormattivaFetch>[0], turn: Pick<LawReadOptions, "who" | "onRequest">, skip: () => boolean): Promise<{ status: number; body: string } | null>;
  async function call(req: Parameters<NormattivaFetch>[0], turn: Pick<LawReadOptions, "who" | "onRequest">, skip?: () => boolean) {
    await spacing.take(req.signal, turn.who);
    if (skip?.()) return null;
    turn.onRequest?.();
    try {
      return await fetcher(req);
    } catch (err) {
      req.signal?.throwIfAborted();
      o.log?.warn({ err: (err as Error)?.message ?? String(err), url: req.url.replace(/\?.*$/, "") }, "normattiva request failed");
      return { status: 0, body: "" };
    }
  }

  /**
   * The act's date, number and title; a failure when it is not exactly one act. Asked once per queue: a read of the same
   * queue that needs it while it is being asked waits for that answer (and asks again itself if the read that asked was
   * stopped).
   */
  async function findAct(kind: NormattivaKind, number: string, year: number, o: LawReadOptions) {
    const key = actKeyOf(kind, number, year);
    const flight = `${queueOf(o.who)}|${key}`;
    for (;;) {
      const known = acts.get(key);
      if (known) return known;
      const asked = findingActs.get(flight);
      if (!asked) break;
      try {
        return await until(asked, o.signal);
      } catch (err) {
        o.signal?.throwIfAborted();
        if (err instanceof SpacingBusy) throw err;
      }
    }
    const asking = searchAct(kind, number, year, o).finally(() => findingActs.delete(flight));
    findingActs.set(flight, asking);
    return asking;
  }

  /** The act from the API's advanced search, kept for the day (an hour for «not found»). */
  async function searchAct(kind: NormattivaKind, number: string, year: number, o: LawReadOptions) {
    const key = actKeyOf(kind, number, year);
    const r = await call({
      url: `${NORMATTIVA_API}/ricerca/avanzata`,
      method: "POST",
      body: { denominazioneAtto: NORMATTIVA_KINDS[kind].search, numeroProvvedimento: Number.parseInt(number, 10), annoProvvedimento: year, orderType: "recente", paginazione: { paginaCorrente: 1, numeroElementiPerPagina: 10 } },
      maxBytes: NORMATTIVA_LIMITS.apiBytes,
      signal: o.signal,
    }, o);
    if (r.status !== 200) return { outcome: "unavailable", detail: `the search of acts did not answer (${r.status || "no connection"})` } as LawReadFailure;
    let list: Record<string, unknown>[] = [];
    try {
      list = (JSON.parse(r.body) as { listaAtti?: Record<string, unknown>[] }).listaAtti ?? [];
    } catch {
      return { outcome: "unavailable", detail: "the search of acts gave an unreadable answer" } as LawReadFailure;
    }
    const same = list.filter(
      (a) => String(a.denominazioneAtto ?? "").toUpperCase() === NORMATTIVA_KINDS[kind].search && String(a.numeroProvvedimento ?? a.numeroAtto) === String(Number.parseInt(number, 10)) && Number(a.annoProvvedimento) === year,
    );
    let found: { date: string; number: string; title: string } | LawReadFailure;
    if (!same.length) found = { outcome: "not_found", detail: `no ${NORMATTIVA_KINDS[kind].written} n. ${number} of ${year} is in Normattiva` };
    else if (same.length > 1) found = { outcome: "ambiguous", detail: `${same.length} acts match`, candidates: same.slice(0, 5).map((a) => String(a.descrizioneAtto ?? "")) };
    else {
      const a = same[0]!;
      const date = `${a.annoProvvedimento}-${String(a.meseProvvedimento).padStart(2, "0")}-${String(a.giornoProvvedimento).padStart(2, "0")}`;
      found = { date, number: String(a.numeroProvvedimento ?? number), title: String(a.descrizioneAtto ?? "").trim() };
    }
    // An act that exists stays found for a day; «not found» for an hour (an act just published may come in later).
    acts.set(key, found, "outcome" in found ? 60 * 60_000 : DAY_MS);
    return found;
  }

  /** Whether robots.txt lets the article's page be read; robots.txt is asked once at a time per queue, kept a day (10 minutes when it failed). */
  const pageAllowed = async (o: LawReadOptions): Promise<boolean> => {
    const stale = () => !robots || Date.now() - robots.at > DAY_MS || (robots.text === null && Date.now() - robots.at > 10 * 60_000);
    const queue = queueOf(o.who);
    while (stale()) {
      const asked = readingRobots.get(queue);
      if (asked) {
        try {
          await until(asked, o.signal);
        } catch (err) {
          o.signal?.throwIfAborted();
          if (err instanceof SpacingBusy) throw err;
        }
        continue;
      }
      const reading = (async () => {
        const r = await call({ url: `${NORMATTIVA_SITE}/robots.txt`, method: "GET", maxBytes: 256 * 1024, signal: o.signal }, o);
        const text = r.status === 200 ? r.body : r.status === 404 ? "" : null;
        // Another queue may have read it meanwhile: a failure never replaces a fresh answer, it fills only an empty or
        // expired one.
        if (text === null && robots !== null && robots.text !== null && !stale()) return;
        robots = { at: Date.now(), text };
      })().finally(() => readingRobots.delete(queue));
      readingRobots.set(queue, reading);
      await reading;
    }
    return robots!.text !== null && robotsAllow(robots!.text, "/uri-res/N2Ls");
  };

  /** What was read, as given: the commi asked (or the first ones of a long article), notes, the article's state. */
  function given(req: LawArticleRequest, a: ParsedArticle, base: ReadBase): LawRead {
    const all = a.commi;
    const whole = all.map((c) => c.text).join("\n") || a.text || "";
    if (repealedText(whole, "articolo") || (all.length > 0 && all.every((c) => repealedText(c.text, "comma"))))
      return { ok: false, outcome: "repealed", detail: `art. ${req.article} is repealed${base.inForceFrom ? ` (text in force from ${base.inForceFrom})` : ""}: ${whole.slice(0, 200)}`, link: base.link };
    const asked = req.commi.map(articleKey);
    let commi: LawComma[];
    let missing: string[] = [];
    let more: LawArticleText["more"] = null;
    if (asked.length) {
      commi = all.filter((c) => asked.includes(articleKey(c.num)));
      missing = req.commi.filter((n) => !commi.some((c) => articleKey(c.num) === articleKey(n)));
    } else {
      commi = [];
      let size = 0;
      for (const c of all) {
        if (commi.length && size + c.text.length > NORMATTIVA_LIMITS.articleChars) break;
        commi.push(c);
        size += c.text.length;
      }
      if (commi.length < all.length) more = { total: all.length, numbers: all.map((c) => c.num) };
    }
    // A repealed comma is said as such, never given as the rule.
    const repealed = commi.filter((c) => repealedText(c.text, "comma")).map((c) => c.num);
    commi = commi.filter((c) => !repealed.includes(c.num));
    const text = all.length ? null : a.text ? a.text.slice(0, NORMATTIVA_LIMITS.articleChars) : null;
    return { ok: true, ...base, heading: a.heading, commi, text, missing, repealed, more, kind: amendingOnly(a) ? "amending" : "rule" };
  }

  async function read(req: LawArticleRequest, opts: LawReadOptions): Promise<LawRead> {
    try {
      return await readArticle(req, opts);
    } catch (err) {
      // Too many readings wait already: said as a source that did not answer now, never as «no such act».
      if (err instanceof SpacingBusy) return { ok: false, outcome: "unavailable", detail: "too many readings wait for Normattiva now" };
      throw err;
    }
  }

  async function readArticle(req: LawArticleRequest, opts: LawReadOptions): Promise<LawRead> {
    const kind = req.act.kind as NormattivaKind;
    if (!(kind in NORMATTIVA_KINDS)) return { ok: false, outcome: "refused", detail: `unknown kind of act "${req.act.kind}"` };
    const number = req.act.number.trim().toLowerCase();
    const wrong = lawRequestProblem({ ...req, act: { ...req.act, number } }, opts.today);
    if (wrong) return { ok: false, outcome: "refused", detail: wrong };
    const act = await findAct(kind, number, req.act.year, opts);
    if ("outcome" in act) return { ok: false, ...act };
    const urn = actUrn(kind, act.date, act.number, req.annex);
    // The article of the day, whatever commi are asked: they are taken from it (a follow-up asks other commi, or the
    // same in another order, and still comes from here).
    const cacheKey = `${urn}~art${urnArticle(req.article)}|${opts.today}`;
    const cached = texts.get(cacheKey);
    if (cached) return "article" in cached ? given(req, cached.article, cached.base) : cached;
    const link = articleLink(urn, req.article, opts.today);
    const base = { provider: "normattiva", actKey: actKeyOf(kind, act.number, req.act.year), actTitle: act.title, actSubject: "", article: req.article, annex: req.annex, link };
    // A text or a definite answer of the source is kept for the day; a source that did not answer is asked again later.
    const keep = (r: LawRead) => {
      if (!r.ok && r.outcome !== "unavailable") texts.set(cacheKey, r, DAY_MS);
      return r;
    };
    const keepText = (a: ParsedArticle, b: ReadBase): LawRead => {
      texts.set(cacheKey, { article: a, base: b }, DAY_MS);
      return given(req, a, b);
    };
    const wrongArticle = (a: ParsedArticle) => a.num !== null && a.num !== articleKey(req.article);
    const notThere = (): LawRead => ({ ok: false, outcome: "not_found", detail: `${act.title} has no art. ${req.article}${req.annex ? ` in annex ${req.annex}` : ""}` });

    // 1. The local copy.
    if (local && !req.annex) {
      const copy = await local.act(actUrn(kind, act.date, act.number));
      if (copy && !copy.stale) {
        const xml = await local.readFile(copy.file).catch(() => null);
        const a = xml ? articleFromAkn(xml, req.article) : null;
        if (a) {
          const subject = xml ? decodeEntities(/property="eli:title"[^>]*content="([^"]*)"|content="([^"]*)"[^>]*property="eli:title"/.exec(xml.slice(0, 20000))?.slice(1).find(Boolean) ?? "").replace(/\s*\(\w+\)\s*$/, "").trim() : "";
          // The file's date is the act's version, not the article's: the article is said in force on the copy's day.
          return keepText(a, { ...base, actSubject: subject, inForceFrom: null, readOn: copy.day, via: "local" });
        }
        if (xml) return keep(notThere());
      }
    }
    let lastFailure = "Normattiva did not answer";
    // 2. The API.
    // The API refuses the URNs of decrees of the President of the Republic and of the President of the Council of
    // Ministers (400, «urn assente o non valido»): their page is read at once.
    if (!API_REFUSES.has(kind) && Date.now() >= apiPausedUntil) {
      // Not sent when the API failed for another read while this one waited for its turn.
      const r = await call({ url: `${NORMATTIVA_API}/atto/dettaglio-atto-urn`, method: "POST", body: { urn: `${urn}~art${urnArticle(req.article)}` }, maxBytes: NORMATTIVA_LIMITS.apiBytes, signal: opts.signal }, opts, () => Date.now() < apiPausedUntil);
      if (!r) lastFailure = "the API did not answer another reading just before";
      else if (r.status === 200) {
        let parsed: unknown = null;
        try {
          parsed = JSON.parse(r.body);
        } catch {
          /* unreadable: the page is read instead */
        }
        const { article, future } = parsed ? apiArticleInForce(parsed, opts.today) : { article: null, future: null };
        if (article) {
          const a = articleFromHtml(article.html);
          if (wrongArticle(a)) return keep(notThere());
          return keepText(a, { ...base, actTitle: article.title || base.actTitle, actSubject: article.subject, inForceFrom: article.from, readOn: opts.today, via: "api" });
        }
        // Only a later version came (the API's default is not always today's): today's is read from the page.
        lastFailure = future ? `the API gave only a version from ${future}` : "the API gave no version in force today";
      } else {
        lastFailure = `the API answered ${r.status || "nothing"}`;
        if (r.status === 0 || r.status >= 500) apiPausedUntil = Date.now() + NORMATTIVA_LIMITS.apiPauseMs;
      }
    }
    // 3. The article's own public page, in the version in force today.
    if (await pageAllowed(opts)) {
      const r = await call({ url: link, method: "GET", maxBytes: NORMATTIVA_LIMITS.pageBytes, signal: opts.signal }, opts);
      const a = r.status === 200 ? articleFromPage(r.body) : null;
      if (a) {
        if (wrongArticle(a)) return keep(notThere());
        if (a.from && a.from > opts.today) return keep({ ok: false, outcome: "not_in_force", detail: `art. ${req.article} comes into force on ${a.from}`, link });
        if (a.to && a.to < opts.today) lastFailure = "the page gave a version no longer in force";
        else {
          const subject = decodeEntities(/<h3[^>]*class="[^"]*preambolo[^"]*"[^>]*>([\s\S]*?)<\/h3>/i.exec(r.body)?.[1]?.replace(/<[^>]+>/g, " ") ?? "").replace(/\s+/g, " ").trim();
          return keepText(a, { ...base, actSubject: subject, inForceFrom: a.from, readOn: opts.today, via: "page" });
        }
      } else lastFailure = `${lastFailure}; the article's page answered ${r.status || "nothing"}${r.status === 200 ? " without the article" : ""}`;
    } else lastFailure = `${lastFailure}; the article's page may not be read now (robots.txt)`;
    o.log?.warn({ urn: `${urn}~art${urnArticle(req.article)}`, why: lastFailure }, "law article not read");
    return { ok: false, outcome: "unavailable", detail: lastFailure };
  }

  return {
    id: "normattiva",
    site: "normattiva.it",
    country: "IT",
    timeZone: "Europe/Rome",
    authority: "published in the Gazzetta Ufficiale (Normattiva's texts are not official)",
    gapMs: spacing.gapMs,
    kinds: Object.entries(NORMATTIVA_KINDS).map(([id, k]) => ({ id, written: k.written })),
    read,
    references: italianLawReferences,
    parseRef: (ref) => parseArticleUrn(ref),
    linkRef: linkedArticle,
    linkRequest: linkedRequest,
  };
}

// ---------------------------------------------------------------------------------------------------------------
// References to Italian acts in a text (the answer check)

const MONTHS = ["gennaio", "febbraio", "marzo", "aprile", "maggio", "giugno", "luglio", "agosto", "settembre", "ottobre", "novembre", "dicembre"];
const KIND_WORDS: [NormattivaKind, string][] = [
  ["decreto.legislativo", String.raw`d\.?\s?lgs\.?|d\.?\s?leg\.?vo|decreto\s+legislativo`],
  ["decreto.legge", String.raw`d\.?\s?l\.(?!\s?gs)|decreto[\s-]+legge|dl(?=\s)`],
  ["dpr", String.raw`d\.?\s?p\.?\s?r\.?|decreto\s+del\s+presidente\s+della\s+repubblica`],
  ["dpcm", String.raw`d\.?\s?p\.?\s?c\.?\s?m\.?|decreto\s+del\s+presidente\s+del\s+consiglio\s+dei\s+ministri`],
  ["regio.decreto", String.raw`r\.?\s?d\.?|regio\s+decreto`],
  ["legge.costituzionale", String.raw`legge\s+costituzionale`],
  ["legge", String.raw`legge|l\.`],
  // «decreto 36/2023» without its kind (legislative, law-decree, presidential): the answer check matches it against
  // the decrees the run read, then those its own and cited pages name; when none fits exactly, against its shape «36/2023».
  ["decreto" as NormattivaKind, String.raw`decreto`],
];
/** Acts usually named by their name (an apostrophe may be typographic). */
const NAMED_ACTS: [RegExp, string][] = [
  [/\bcodice\s+della\s+strada\b|\bc\.\s?d\.\s?s\.?(?=\W)/i, actKeyOf("decreto.legislativo", 285, 1992)],
  [/\bTUEL\b|\btesto\s+unico\s+(?:delle\s+leggi\s+sull['’]ordinamento\s+)?(?:degli|sugli)\s+enti\s+locali\b/i, actKeyOf("decreto.legislativo", 267, 2000)],
  [/\bcodice\s+dell['’]amministrazione\s+digitale\b|\bCAD\b/i, actKeyOf("decreto.legislativo", 82, 2005)],
  [/\bcodice\s+(?:in\s+materia\s+di\s+protezione\s+dei\s+dati\s+personali|(?:della\s+)?privacy)\b/i, actKeyOf("decreto.legislativo", 196, 2003)],
  [/\btesto\s+unico\s+(?:sull['’]|dell['’])?immigrazione\b/i, actKeyOf("decreto.legislativo", 286, 1998)],
  [/\bcodice\s+civile\b|\bc\.\s?c\.(?=\W)/i, actKeyOf("regio.decreto", 262, 1942)],
  [/\bcodice\s+penale\b|\bc\.\s?p\.(?=\W)/i, actKeyOf("regio.decreto", 1398, 1930)],
  [/\btesto\s+unico\s+(?:(?:in\s+materia\s+di|sulla|della)\s+)?documentazione\s+amministrativa\b/i, actKeyOf("dpr", 445, 2000)],
  [/\bcodice\s+dei\s+contratti\s+pubblici\b/i, actKeyOf("decreto.legislativo", 36, 2023)],
  [/\btesto\s+unico\s+(?:dell['’])?edilizia\b/i, actKeyOf("dpr", 380, 2001)],
  [/\blegge\s+(?:generale\s+)?sul\s+procedimento\s+amministrativo\b/i, actKeyOf("legge", 241, 1990)],
  [/\b(?:nuovo\s+)?regolamento\s+anagrafico\b/i, actKeyOf("dpr", 223, 1989)],
  [/\bdecreto\s+(?:legislativo\s+)?(?:sulla\s+)?trasparenza\b/i, actKeyOf("decreto.legislativo", 33, 2013)],
];

/** Words after an act's common name that make it another act (a local, regional or other-subject one). */
const OTHER_ACT_AFTER_NAME = /^\s*(?:comunale|provinciale|regionale|dell['’]AIRE|sul\s+lavoro|delle\s+condizioni|della\s+Regione|delle\s+Regioni|della\s+Provincia)\b/i;

const ART = String.raw`\b(?:art(?:icol[oi])?\.?)\s*(\d{1,4}(?:[\s-]?(?:bis|ter|quater|quinquies|sexies|septies|octies|novies|decies))?)\b`;
const COMMA = String.raw`(?:,?\s*(?:comma|co\.|c\.)\s*(\d{1,4}(?:[\s-]?(?:bis|ter|quater|quinquies|sexies))?))?`;

/** Act and article references in Italian text («art. 46 del D.P.R. 445/2000», «legge 7 agosto 1990, n. 241, art. 22»). */
export function italianLawReferences(text: string): LawReference[] {
  const acts: { key: string; start: number; end: number }[] = [];
  for (const [kind, words] of KIND_WORDS) {
    // «L. 241/1990», «legge n. 104 del 1992», «legge 7 agosto 1990, n. 241», «D.Lgs. n. 33 del 14 marzo 2013».
    const re = new RegExp(
      String.raw`(?<![\p{L}.])(?:${words})\s*(?:(?:n\.|nr\.|numero)\s*)?(?:(\d{1,4})\s*\/\s*(\d{4})|(\d{1,4})\s+del(?:l')?\s*(?:(?:\d{1,2}°?\s+(?:${MONTHS.join("|")})\s+)?(\d{4}))|(\d{1,2})°?\s+(?:${MONTHS.join("|")})\s+(\d{4})\s*,?\s*(?:n\.|nr\.|numero)\s*(\d{1,4}))`,
      "giu",
    );
    for (const m of text.matchAll(re)) {
      if (acts.some((a) => m.index < a.end && m.index + m[0].length > a.start)) continue;
      const number = m[1] ?? m[3] ?? m[7];
      const year = m[2] ?? m[4] ?? m[6];
      if (number && year) acts.push({ key: actKeyOf(kind, Number(number), Number(year)), start: m.index, end: m.index + m[0].length });
    }
  }
  for (const [re, key] of NAMED_ACTS)
    for (const m of text.matchAll(new RegExp(re.source, re.flags.includes("g") ? re.flags : `${re.flags}g`)))
      // «regolamento anagrafico comunale», «decreto trasparenza sul lavoro»: another act of a similar name, not known here.
      if (!OTHER_ACT_AFTER_NAME.test(text.slice(m.index + m[0].length)) && !acts.some((a) => m.index < a.end && m.index + m[0].length > a.start))
        acts.push({ key, start: m.index, end: m.index + m[0].length });
  acts.sort((a, b) => a.start - b.start);
  const out: LawReference[] = [];
  const used = new Set<number>();
  for (const m of text.matchAll(new RegExp(ART + COMMA, "giu"))) {
    const start = m.index;
    const end = start + m[0].length;
    // The act it belongs to: right after («art. 46 del D.P.R. 445/2000») or right before («D.P.R. 445/2000, art. 46»).
    const after = acts.find((a) => a.start >= end && /^[\s,]*(?:(?:comma|c\.)\s*\d+[a-z-]*\s*,?\s*)?(?:del|della|dello|dell['’]|d\.|,)?\s*(?:\S+\s+){0,2}$/i.test(text.slice(end, a.start)) && a.start - end <= 40);
    const before = [...acts].reverse().find((a) => a.end <= start && start - a.end <= 6 && /^[\s,(]*$/.test(text.slice(a.end, start)));
    const act = after ?? before ?? null;
    if (act) used.add(acts.indexOf(act));
    // «Il comma 9 dell'art. 3»: the comma written before the article.
    const back = m[2] ? null : /(?:comm[ai]|co\.)\s+(\d{1,4}(?:[\s-]?(?:bis|ter|quater|quinquies|sexies))?)\s*,?\s*(?:dell['’]|dello\s|del\s|della\s)\s*$/i.exec(text.slice(Math.max(0, start - 40), start));
    // «art. 3 dello Statuto del contribuente», «art. 7 del regolamento»: an act this reader does not know (its name kept).
    // «della stessa legge», «della legge,» with no name: the act the text speaks of, not another.
    const unknown = act
      ? null
      : /^\s*(?:,?\s*(?:comma|c\.)\s*\d+[a-z-]*\s*,?)?\s*(?:(?:dello|della|delle|degli|dei|del)\s+|dell['’])(?!(?:stess|medesim|citat|predett|suddett|present)\w*|legge(?=\s*(?:[,.;:)\]]|$|\s+(?:e|ed|o|che|con|per|in|nel|nei|a|al|ai)\b)))([^\s.,;:()\[\]]+(?:\s+[^\s.,;:()\[\]]+){0,4})/i.exec(text.slice(end, end + 60));
    const unknownAct = !!unknown;
    const from = back ? start - back[0].length : start;
    out.push({ actKey: act?.key ?? null, article: articleKey(m[1]!), comma: m[2] ? articleKey(m[2]) : back ? articleKey(back[1]!) : null, ...(unknown ? { unknownAct, actName: unknown[1]! } : {}), start: Math.min(from, act?.start ?? from), end: Math.max(end, act?.end ?? end) });
  }
  acts.forEach((a, i) => {
    if (!used.has(i)) out.push({ actKey: a.key, article: null, comma: null, start: a.start, end: a.end });
  });
  return out.sort((a, b) => a.start - b.start);
}
