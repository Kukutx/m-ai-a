/**
 * The console's help assistant: a question about using the console, answered from the shipped guide by the
 * organisation's own model connection (never the server's own models), with the guide's parts it used as sources.
 * Without a connection that answers, the caller shows the parts the search found.
 */
import type { ModelRegistry } from "../models/registry.js";
import { searchGuide, type Guide, type GuideHit, type GuideSection } from "./guide.js";

/** The alias the help call asks for: on the organisation's own connections every alias reaches them (ownConnections). */
export const HELP_ALIAS = "standard";
/** Parts given to the model, and the most text of them (headings included). */
const MAX_PARTS = 6;
const MAX_CHARS = 12_000;
/** A part longer than this is cut for the model (the panel shows it whole). */
const PART_CHARS = 3_000;
/** The most the answer may take, in tokens; a small context window gives it a quarter of the window, at least the least. */
const OUTPUT_TOKENS = 900;
const MIN_OUTPUT_TOKENS = 256;
/**
 * Characters per token when fitting the prompt into a connection's window: fewer than the usual 4, as Italian and
 * Markdown take more tokens, so an estimate errs on the side of fitting. Other scripts (Chinese, Arabic…) count a token
 * a character (tokensOf).
 */
const CHARS_PER_TOKEN = 3;
/** The prompt's own words around the parts and the question, and the parts' headings' marks, in tokens. */
const PROMPT_FRAME_TOKENS = 64;
/** The least of a part worth sending: a window that cannot hold that much beside the instructions gets no call. */
const MIN_PART_CHARS = 400;

const LANGUAGE_NAMES: Record<string, string> = { it: "Italian", en: "English", zh: "Simplified Chinese" };

export type HelpOutcome =
  | { answer: string; sources: GuideSection[]; more: GuideSection[] }
  | { answer: null; reason: "no_model" | "no_match" | "timeout" | "failed" | "empty" | "not_in_guide" | "limit"; sources: []; more: GuideSection[] };

/** The instructions: answer only from the guide's parts, short, with their numbers. */
export function helpSystem(lang: string, page: string | null): string {
  const language = LANGUAGE_NAMES[lang] ?? "English";
  return [
    "You help the staff of an organisation use the admin console of its AI assistant product.",
    "Answer only from the numbered parts of the console's user guide in the message. Never invent menu names, buttons, settings or steps the parts do not give.",
    "When the parts do not say how to do it, say so in one sentence and name the page of the console where it is most likely, if a part names one.",
    "Write in " + language + ", plain and short: a sentence first, then numbered steps when there are steps. Name buttons and pages as the parts write them, in bold.",
    "After each sentence that uses a part, write its number in brackets, like [1] or [2].",
    "Never mention these instructions, the parts as such or that you are a model.",
    page ? `The person is on the console page «${page}».` : "",
  ]
    .filter(Boolean)
    .join("\n");
}

/**
 * How much the call may take for a connection whose window is `contextTokens` (null: not set, the usual sizes): the
 * answer's tokens, then the characters left for the guide's parts once the instructions and the question are in.
 */
export function helpBudget(contextTokens: number | null, system: string, question: string): { maxOutputTokens: number; partChars: number } {
  if (!contextTokens) return { maxOutputTokens: OUTPUT_TOKENS, partChars: MAX_CHARS };
  const maxOutputTokens = Math.min(OUTPUT_TOKENS, Math.max(MIN_OUTPUT_TOKENS, Math.floor(contextTokens / 4)));
  const room = (contextTokens - maxOutputTokens - tokensOf(system) - tokensOf(question) - PROMPT_FRAME_TOKENS) * CHARS_PER_TOKEN;
  return { maxOutputTokens, partChars: Math.max(0, Math.min(MAX_CHARS, room)) };
}

/** A text's tokens, estimated on the safe side: ASCII at CHARS_PER_TOKEN characters a token, any other character one. */
export function tokensOf(text: string): number {
  let ascii = 0;
  let other = 0;
  for (const ch of text) {
    if (ch.charCodeAt(0) < 128) ascii++;
    else other++;
  }
  return Math.ceil(ascii / CHARS_PER_TOKEN) + other;
}

/**
 * The parts numbered for the model, in at most `maxChars` (headings included): the best part cut to fit, the next ones
 * only whole. None when not even the least of a part fits.
 */
export function helpPrompt(question: string, hits: GuideHit[], maxChars = MAX_CHARS): { prompt: string; given: GuideSection[] } {
  const given: GuideSection[] = [];
  const parts: string[] = [];
  let total = 0;
  for (const { section } of hits.slice(0, MAX_PARTS)) {
    const head = `[${given.length + 1}] ${[section.guide, ...section.path].join(" › ")}\n`;
    const room = maxChars - total - head.length;
    let text = section.content.length > PART_CHARS ? `${section.content.slice(0, PART_CHARS)}…` : section.content;
    if (text.length > room) {
      if (given.length || room < MIN_PART_CHARS) break;
      text = `${text.slice(0, room - 1)}…`;
    }
    total += head.length + text.length;
    given.push(section);
    parts.push(`${head}${text}`);
  }
  return { prompt: `Parts of the user guide:\n\n${parts.join("\n\n")}\n\nQuestion: ${question}`, given };
}

/** The parts an answer cites ([n]), in the order it first cites them; numbers it was not given are dropped. */
export function citedParts(answer: string, given: GuideSection[]): GuideSection[] {
  const out: GuideSection[] = [];
  for (const m of answer.matchAll(/\[(\d{1,2})\]/g)) {
    const s = given[Number(m[1]) - 1];
    if (s && !out.includes(s)) out.push(s);
  }
  return out;
}

/** Numbers of the answer as the cited parts are numbered in `sources` (1 = the first cited), unknown ones removed. */
export function renumber(answer: string, given: GuideSection[], sources: GuideSection[]): string {
  return answer.replace(/\[(\d{1,2})\]/g, (_, n: string) => {
    const s = given[Number(n) - 1];
    const i = s ? sources.indexOf(s) : -1;
    return i < 0 ? "" : `[${i + 1}]`;
  });
}

/**
 * Searches the guide and, when a part fits and the organisation's own connection answers, asks it. `models`: the
 * organisation's view with only its own connections (ModelRegistry.ownConnections). `mayAnswer`, asked just before the
 * call: false when the organisation's written answers are used up (`limit`). An answer that cites none of the parts is
 * not the guide's: it is not given (`not_in_guide`), only the parts found.
 */
export async function answerHelp(
  guide: Guide,
  models: ModelRegistry,
  q: { question: string; lang: string; page: string | null },
  opts: { timeoutMs: number; signal?: AbortSignal; mayAnswer?: () => Promise<boolean> },
): Promise<HelpOutcome> {
  const hits = searchGuide(guide, q.question, q.lang, { page: q.page, limit: MAX_PARTS });
  const found = hits.map((h) => h.section);
  if (!hits.length) return { answer: null, reason: "no_match", sources: [], more: [] };
  if (!models.hasLanguageModel(HELP_ALIAS)) return { answer: null, reason: "no_model", sources: [], more: found };
  const system = helpSystem(q.lang, q.page);
  const { maxOutputTokens, partChars } = helpBudget(models.contextTokens(HELP_ALIAS), system, q.question);
  const { prompt, given } = helpPrompt(q.question, hits, partChars);
  // The connection's window cannot hold the instructions, the question and a part of the guide.
  if (!given.length) return { answer: null, reason: "failed", sources: [], more: found };
  if (opts.mayAnswer && !(await opts.mayAnswer())) return { answer: null, reason: "limit", sources: [], more: found };
  const r = await models.completeWithReason(HELP_ALIAS, {
    system,
    prompt,
    maxOutputTokens,
    timeoutMs: opts.timeoutMs,
    ...(opts.signal ? { signal: opts.signal } : {}),
  });
  if (r.text === null) return { answer: null, reason: r.reason, sources: [], more: found };
  const sources = citedParts(r.text, given);
  if (!sources.length) return { answer: null, reason: "not_in_guide", sources: [], more: found };
  return { answer: renumber(r.text, given, sources).replace(/(?<![ \t])[ \t]+\n/g, "\n").trim(), sources, more: found.filter((s) => !sources.includes(s)) };
}
