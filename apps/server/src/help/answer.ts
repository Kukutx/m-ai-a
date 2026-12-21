/**
 * The console's help assistant: a question about using the console, answered from the shipped guide by the
 * organisation's own model connection (never the server's own models), with the guide's parts it used as sources.
 * Without a connection that answers, the caller shows the parts the search found.
 */
import type { ModelRegistry } from "../models/registry.js";
import { searchGuide, type Guide, type GuideHit, type GuideSection } from "./guide.js";

/** The alias the help call asks for: on the organisation's own connections every alias reaches them (ownConnections). */
export const HELP_ALIAS = "standard";
/** Parts given to the model, and the most text of them. */
const MAX_PARTS = 6;
const MAX_CHARS = 12_000;
/** A part longer than this is cut for the model (the panel shows it whole). */
const PART_CHARS = 3_000;

const LANGUAGE_NAMES: Record<string, string> = { it: "Italian", en: "English", zh: "Simplified Chinese" };

export type HelpOutcome =
  | { answer: string; sources: GuideSection[]; more: GuideSection[] }
  | { answer: null; reason: "no_model" | "no_match" | "timeout" | "failed" | "empty"; sources: []; more: GuideSection[] };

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

/** The parts numbered for the model, cut to fit. */
export function helpPrompt(question: string, hits: GuideHit[]): { prompt: string; given: GuideSection[] } {
  const given: GuideSection[] = [];
  const parts: string[] = [];
  let total = 0;
  for (const { section } of hits.slice(0, MAX_PARTS)) {
    const text = section.content.length > PART_CHARS ? `${section.content.slice(0, PART_CHARS)}…` : section.content;
    if (total + text.length > MAX_CHARS && given.length) break;
    total += text.length;
    given.push(section);
    parts.push(`[${given.length}] ${[section.guide, ...section.path].join(" › ")}\n${text}`);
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
 * organisation's view with only its own connections (ModelRegistry.ownConnections).
 */
export async function answerHelp(
  guide: Guide,
  models: ModelRegistry,
  q: { question: string; lang: string; page: string | null },
  opts: { timeoutMs: number; signal?: AbortSignal },
): Promise<HelpOutcome> {
  const hits = searchGuide(guide, q.question, q.lang, { page: q.page, limit: MAX_PARTS });
  const found = hits.map((h) => h.section);
  if (!hits.length) return { answer: null, reason: "no_match", sources: [], more: [] };
  if (!models.hasLanguageModel(HELP_ALIAS)) return { answer: null, reason: "no_model", sources: [], more: found };
  const { prompt, given } = helpPrompt(q.question, hits);
  const r = await models.completeWithReason(HELP_ALIAS, {
    system: helpSystem(q.lang, q.page),
    prompt,
    maxOutputTokens: 900,
    timeoutMs: opts.timeoutMs,
    ...(opts.signal ? { signal: opts.signal } : {}),
  });
  if (r.text === null) return { answer: null, reason: r.reason, sources: [], more: found };
  const sources = citedParts(r.text, given);
  return { answer: renumber(r.text, given, sources).replace(/[ \t]+\n/g, "\n").trim(), sources, more: found.filter((s) => !sources.includes(s)) };
}
