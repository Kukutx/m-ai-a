/**
 * The answer in the visitor's language. When the question clearly shows its language (the same reading that tells the
 * model «Answer in …»), the start of each answer the model writes is held until its language can be told. In another
 * language, the model is asked once more, with the instruction repeated, before anything of it is shown; what the
 * second answer says is shown as it comes. A question in the language the answers drift to (the assistant's main
 * language) is not held: an answer drifts to the language of its sources and instructions, not away from it.
 */
import { englishName } from "../../i18n/answerLanguages.js";
import { textLanguage } from "../../i18n/messages.js";
import type { RoutedChunk } from "../../models/registry.js";
import type { ChatRequest, ChatTurn } from "../../models/types.js";

/** The language an answer must be in: the one the question clearly shows (as the model is told), or null. */
export const expectedLanguage = (question: string, locales: readonly (string | null | undefined)[]): string | null => textLanguage(question, ...locales);

/** CJK characters count as this many letters: one says about as much as a short word's letters. */
const CJK_WEIGHT = 3;
/** Letters (CJK weighted) before the language is judged, while the first sentence goes on. */
export const LANGUAGE_MIN = 40;
/** Letters of the next sentence or line that are read too: where an answer switches, from a first line in the visitor's language to the sources'. */
export const LANGUAGE_NEXT = 20;
/** Letters held at most: then the language is judged as it is, whatever comes. */
export const LANGUAGE_MOST = 160;
/** A sentence or line is judged on its own from this many letters. */
const UNIT_LETTERS = 30;

const CJK = /[\u3040-\u30ff\u3400-\u9fff\uf900-\ufaff\uac00-\ud7af]/u;
const weight = (s: string): number => {
  let n = 0;
  for (const m of s.matchAll(/\p{L}/gu)) n += CJK.test(m[0]) ? CJK_WEIGHT : 1;
  return n;
};

/**
 * What an answer's language is read from: its words, without code, link targets, addresses, source numbers, Markdown
 * marks, and text in quotes (a quotation may be in the sources' language).
 */
function readable(text: string): string {
  return text
    .replace(/```[\s\S]*?(?:```|$)|`[^`\n]*`/gu, " ")
    .replace(/\]\((?:[^()\s]|\([^()\s]*\))+(?:\s+"[^"]*")?\)/gu, "]")
    .replace(/https?:\/\/\S+|[\p{L}\p{N}._%+-]+@[\p{L}\p{N}.-]+\.\p{L}{2,}/gu, " ")
    .replace(/\[\d{1,2}\]/gu, " ")
    .replace(/[*_#>|[\]]/gu, " ");
}

const QUOTED = /«[^»\n]*»|“[^”\n]*”|"[^"\n]*"|„[^“\n]*“/gu;

/** Sentences and lines judged on their own: not a list item, a heading or a label, which may name things as the sources do. */
function ownUnits(text: string): string[] {
  const out: string[] = [];
  for (const line of text.split("\n")) {
    if (/^\s*(?:[-*+•]|\d{1,2}[.)])\s/u.test(line) || /^\s*#/u.test(line) || /^\s*\*\*[^*]+\*\*:?\s*$/u.test(line)) continue;
    for (const s of line.split(/(?<=[.!?])\s+|(?<=[。！？])/u)) out.push(readable(s.replace(QUOTED, " ")));
  }
  return out;
}

export interface LanguageVerdict {
  verdict: "right" | "wrong" | "unsure" | "wait";
  /** «wrong»: the language found instead. */
  found?: string;
}

/**
 * How the start of an answer reads against the expected language: «wait» while too little came (`final`: nothing
 * more comes), «wrong» when it, or one of its sentences long enough, is clearly in another language, «right» when it
 * is clearly in the expected one, else «unsure». Another language must lead the expected one clearly (textLanguage
 * with it as the near language).
 */
export function languageVerdict(text: string, expected: string, final: boolean): LanguageVerdict {
  const plain = readable(text);
  const letters = weight(plain);
  if (!final && letters < LANGUAGE_MOST) {
    if (letters < LANGUAGE_MIN) return { verdict: "wait" };
    // The next sentence or line must have begun, with enough of it to read.
    const cut = /[.!?](?=\s)|[。！？]|\n/gu;
    let after = -1;
    for (let m = cut.exec(text); m; m = cut.exec(text)) {
      if (weight(readable(text.slice(0, m.index + 1))) >= 10) {
        after = m.index + 1;
        break;
      }
    }
    if (after < 0 || weight(readable(text.slice(after))) < LANGUAGE_NEXT) return { verdict: "wait" };
  }
  // Read on its prose, without list items, labels and quotations, which may name things as the sources do; on
  // everything when it is mostly those.
  const units = ownUnits(text);
  const prose = units.join(" ");
  const whole = textLanguage(weight(prose) >= LANGUAGE_MIN ? prose : plain, expected);
  if (whole && whole !== expected) return { verdict: "wrong", found: whole };
  for (const u of units) {
    if (weight(u) < UNIT_LETTERS) continue;
    const l = textLanguage(u, expected);
    if (l && l !== expected) return { verdict: "wrong", found: l };
  }
  return { verdict: whole === expected ? "right" : "unsure" };
}

/** What the model is told when it answered in another language: the language again, and what may stay as written. */
export function retryLine(expected: string): string {
  const name = englishName(expected);
  return `(Write the whole answer in ${name}, the language of the question, also what you take from sources in another language. Names of offices, services and documents may stay as the sources write them.)`;
}

/** The request again, with `line` after the last turn's text (the question, or a tool's result). */
export function withLine(messages: readonly ChatTurn[], line: string): ChatTurn[] {
  const out = [...messages];
  const last = out.at(-1);
  if (last?.role === "user") out[out.length - 1] = { ...last, content: `${last.content}\n\n${line}` };
  else if (last?.role === "tool" && last.results.length) {
    const results = [...last.results];
    const r = results[results.length - 1]!;
    results[results.length - 1] = { ...r, content: `${r.content}\n\n${line}` };
    out[out.length - 1] = { ...last, results };
  }
  return out;
}

/** What the language check did in a run, for the log and the run's report. */
export interface LanguageReport {
  expected: string | null;
  /** Whether answers were held for the check (the question is not in the main language). */
  held: boolean;
  /** The language the answer was found in, when another one: the model was asked once more. */
  retriedFrom: string | null;
  /** Longest time the start of an answer was held (ms), from its first text to its release, and how many characters. */
  heldMs: number;
  heldChars: number;
  /** With a retry: from the first text of the answer set aside to the first text of the new one (ms). */
  retryMs: number;
}

export interface LanguageGuard {
  readonly report: LanguageReport;
  /** The deployment that answered is the built-in quotes mode (as the router reported it last). */
  readonly builtin: boolean;
  stream(models: { stream(alias: string, req: ChatRequest): AsyncIterable<RoutedChunk> }, alias: string, req: ChatRequest): AsyncGenerator<RoutedChunk>;
}

/**
 * The check of a run's answers: `expected` (expectedLanguage), held unless it is `main`. One retry per run; the text of
 * a model call that calls a tool is not the answer, so it is shown as it is.
 */
export function languageGuard(expected: string | null, main: string | null, now: () => number = Date.now): LanguageGuard {
  const report: LanguageReport = { expected, held: !!expected && expected !== main, retriedFrom: null, heldMs: 0, heldChars: 0, retryMs: 0 };
  let builtin = false;
  return {
    report,
    get builtin() {
      return builtin;
    },
    async *stream(models, alias, req) {
      if (!report.held || report.retriedFrom !== null) {
        for await (const c of models.stream(alias, req)) {
          builtin = c.builtin;
          yield c;
        }
        return;
      }
      const queue: RoutedChunk[] = [];
      let text = "";
      let first = 0;
      let open = true;
      let wrong: string | null = null;
      const release = function* (): Generator<RoutedChunk> {
        if (first) {
          report.heldMs = Math.max(report.heldMs, now() - first);
          report.heldChars = Math.max(report.heldChars, text.length);
        }
        open = false;
        yield* queue.splice(0);
      };
      for await (const c of models.stream(alias, req)) {
        builtin = c.builtin;
        if (!open) {
          yield c;
          continue;
        }
        // Quotes from the sources, and usage: as they come.
        if (c.builtin || c.chunk.type === "usage") {
          if (c.builtin) yield* release();
          yield c;
          continue;
        }
        queue.push(c);
        // Text before a tool call is not the answer.
        if (c.chunk.type === "tool_call") {
          yield* release();
          continue;
        }
        if (c.chunk.type !== "text") continue;
        first ||= now();
        text += c.chunk.text;
        const v = languageVerdict(text, expected!, false);
        if (v.verdict === "wait") continue;
        if (v.verdict === "wrong") {
          wrong = v.found ?? "other";
          break;
        }
        yield* release();
      }
      if (open && wrong === null) {
        const v = text.trim() ? languageVerdict(text, expected!, true) : { verdict: "unsure" as const };
        if (v.verdict !== "wrong") {
          yield* release();
          return;
        }
        wrong = v.found ?? "other";
      }
      if (wrong === null) return;
      // Nothing of it was shown: asked once more, with the language repeated.
      report.retriedFrom = wrong;
      report.heldChars = Math.max(report.heldChars, text.length);
      let again = true;
      for await (const c of models.stream(alias, { ...req, messages: withLine(req.messages, retryLine(expected!)) })) {
        builtin = c.builtin;
        if (again && c.chunk.type === "text") {
          again = false;
          report.retryMs = now() - first;
          report.heldMs = Math.max(report.heldMs, report.retryMs);
        }
        yield c;
      }
    },
  };
}
