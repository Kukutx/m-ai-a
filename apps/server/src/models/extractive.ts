import { messages } from "../i18n/messages.js";
import { answerPart } from "../knowledge/answerText.js";
import { quotablePassages } from "../knowledge/relevance.js";
import type { ChatChunk, ChatModel, ChatRequest, SourcePassage } from "./types.js";

/** What an assistant's answers that only quote passages judge them by: its own floor, else the installation's. */
export function quoteSettingsOf(
  style: { quotesMinRelevance?: number | null | undefined },
  models: { quotesMinRelevance: number; quotesMinSimilarity: number },
): Pick<ChatRequest, "quotesFloor" | "quotesMinSimilarity"> {
  return { quotesFloor: style.quotesMinRelevance ?? models.quotesMinRelevance, quotesMinSimilarity: models.quotesMinSimilarity };
}

/** The passages an answer that only quotes may quote for a request, in order (the checks of suggested questions make the same call). */
export function quotedPassages(req: Pick<ChatRequest, "sources" | "question" | "quotesQuery" | "quotesFloor" | "quotesMinSimilarity">): SourcePassage[] {
  return quotablePassages(req.sources, { query: req.quotesQuery ?? req.question, floor: req.quotesFloor ?? 0, minSimilarity: req.quotesMinSimilarity ?? 0 });
}

/**
 * Built-in, offline "model": answers by quoting the best matching passages.
 * It never invents text, needs no API key and keeps the product usable when
 * every LLM provider is down or not configured yet. Replies in the run's language.
 */
export class ExtractiveChat implements ChatModel {
  readonly provider = "builtin";
  readonly model = "extractive";
  constructor(readonly id = "extractive") {}

  available(): boolean {
    return true;
  }

  async *stream(req: ChatRequest): AsyncIterable<ChatChunk> {
    // Passages that fit the question too weakly are not quoted: an unrelated question gets the "nothing found" text.
    const fitting = quotedPassages(req);
    const best = fitting[0];
    // A verified answer ranked first is the team's own answer to this question: quote only that.
    const top = best?.verified ? [best] : fitting.slice(0, 3);
    const t = messages(req.language);
    let text: string;
    if (best?.verified) {
      text = `${answerPart(best)} [${best.index}]`;
    } else if (top.length === 0) {
      text = t.extractiveNothing;
    } else {
      const parts = top.map((s) => {
        const excerpt = summarize(s.content, 420);
        return `**${s.heading ?? s.title}** [${s.index}]\n\n${excerpt}`;
      });
      text = `${t.extractiveIntro}\n\n${parts.join("\n\n")}`;
    }
    // What it cites, as a copy may stand in for a passage under its number.
    yield { type: "sources", sources: top };
    // Stream in small pieces so the client experience matches real models.
    const tokens = text.match(/\S+\s*|\s+/g) ?? [text];
    for (const t of tokens) {
      if (req.signal.aborted) return;
      yield { type: "text", text: t };
    }
    yield { type: "usage", inputTokens: 0, outputTokens: 0 };
  }
}

/** A Markdown link, `[text](address)`, as the page reader writes links; group 1 is its text. */
const LINK = /\[([^\]\n]*)\]\((?:[^()\s]|\([^()\s]*\))+\)/g;

/**
 * Words that end with a dot inside a sentence, lowercase and without their dots: abbreviations of laws and
 * references (Italian «art. 46», «lett. b», «n. 445», «D.Lgs. 33/2013»), titles and common short forms of
 * the languages the chat speaks most. A dotted form («D.P.R.», «s.p.a.», «z.B.», «e.g.») is caught by its
 * inner dots, a single letter («L. 241», «c. 2») by its length.
 */
const ABBREVIATIONS = new Set([
  // Italian
  "co", "lett", "nn", "nr", "cfr", "ecc", "sig", "sigg", "sigra", "dott", "dottssa", "prof", "avv", "ing", "geom", "rag", "arch",
  "sen", "tel", "ca", "ss", "seg", "segg", "rif", "prot", "reg", "cod", "vd", "fraz", "loc", "dlgs", "dpr", "dpcm", "racc",
  // English
  "etc", "mr", "mrs", "ms", "dr", "vs", "approx", "inc", "ltd", "jr", "sr", "dept", "ext", "ref", "cf",
  // German
  "bzw", "usw", "ggf", "abs", "str", "evtl", "inkl", "zzgl", "vgl", "bspw", "hr", "fr",
  // French
  "mme", "mlle", "env", "tél",
  // Spanish and Portuguese
  "núm", "pág", "sra", "srta", "dra", "ej", "aprox", "ud", "uds", "avda",
]);

/** Abbreviations that are words too («art», «all», «no», «est»): only before a number («art. 46», «all. 2», «No. 5»). */
const BEFORE_NUMBER = new Set(["art", "artt", "no", "nos", "num", "pag", "pagg", "pp", "cap", "vol", "fig", "ch", "sec", "par", "all", "est", "int", "sc", "al", "ex", "av"]);

/** German months: «am 1. März» is a date, not the end of a sentence. */
const GERMAN_MONTH = /^(?:januar|jänner|februar|märz|april|mai|juni|juli|august|september|oktober|november|dezember)\b/i;

/**
 * Whether the full stop at `i` (followed by a space) ends a sentence: not after an abbreviation, a single letter, a
 * dotted short form or a list's number («Servono: 1. Il modulo»), nor after a short word that a lowercase one follows
 * («ecc. e», «es. la»).
 */
function endsSentence(text: string, i: number): boolean {
  const next = text.slice(i + 2);
  const before = text.slice(0, i);
  const start = before.lastIndexOf(" ") + 1;
  // Without what opens it and an elided article («(art.», «dell'art.»).
  const word = before.slice(start).replace(/^[([«"'“‘]+/u, "").replace(/^\p{L}*[ld]['’](?=\p{L}{2})/iu, "");
  if (!word) return false;
  // A short word before a lowercase one: an abbreviation inside the sentence («ecc. e», «es. la», «cfr. il»).
  if (/^\p{L}{1,4}$/u.test(word) && /^\p{Ll}/u.test(next)) return false;
  if (/^\p{L}$/u.test(word)) return false;
  const bare = word.toLowerCase().replace(/\./g, "");
  if (ABBREVIATIONS.has(bare) || (BEFORE_NUMBER.has(bare) && /^\d/.test(next))) return false;
  // D.Lgs, d.p.r, s.p.a, z.B, e.g: short pieces of letters with dots between them (not an address such as example.org).
  if (!/[@/]/.test(word) && /^\p{L}{1,4}(?:\.\p{L}{1,4})+$/u.test(word)) return false;
  if (/^\d{1,2}$/.test(word)) {
    if (GERMAN_MONTH.test(next)) return false;
    // A list's number: at the start, after «:» or «;», or after a sentence that ended.
    const prev = before.slice(0, Math.max(start - 1, 0)).trimEnd();
    if (!prev || /[:;]$/.test(prev) || (prev.endsWith(".") && endsSentence(prev + " " + word, prev.length - 1))) return false;
  }
  return true;
}

/** Where the last sentence of `text` ends: the index of its full stop (or 。), -1 when none does. */
export function lastSentenceEnd(text: string): number {
  for (let i = text.length - 1; i >= 0; i--) {
    if (text[i] === "。") return i;
    if (text[i] === "." && text[i + 1] === " " && endsSentence(text, i)) return i;
  }
  return -1;
}

export function summarize(content: string, max: number): string {
  const clean = content.replace(/\s+/g, " ").trim();
  if (clean.length <= max) return clean;
  const cut = clean.slice(0, max);
  const stop = lastSentenceEnd(cut);
  let excerpt = stop > max * 0.5 ? cut.slice(0, stop + 1) : cut.replace(/\s+\S*$/, "");
  // Never half a link: the whole link when its text fits (the address does not count), else its text only.
  // A word trim drops the whole last word, also a link in it, so there the raw cut is the limit.
  const reach = stop > max * 0.5 ? excerpt.length : max;
  for (const m of clean.matchAll(LINK)) {
    const start = m.index;
    const end = start + m[0].length;
    if (start >= reach) break;
    if (excerpt.length >= end) continue;
    if (start + 1 + m[1]!.length <= max) excerpt = clean.slice(0, end);
    else if (start < excerpt.length) excerpt = clean.slice(0, start) + excerpt.slice(start + 1);
    break;
  }
  return `${excerpt} …`;
}
