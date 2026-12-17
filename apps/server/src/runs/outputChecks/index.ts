/**
 * The checks of an answer before the visitor sees it, as one stage for every answer (a widget's run, a preview, an
 * evaluation):
 *
 * 1. Language (language.ts): the answer is in the language the question clearly shows; else the model is asked once
 *    more, before anything of the first answer is shown.
 * 2. National law texts (lawCheck.ts, unchanged): a sentence that names a law the run did not read, or a number its law
 *    passages do not state, goes.
 * 3. Links (links.ts): only to addresses the model was given; a made-up one leads to the page it meant, or goes.
 * 4. Source numbers (marks.ts): a number points to a passage that states its sentence's numbers.
 *
 * While the answer streams, each check holds back only what it may still change (see LawHold and CheckedText), so
 * what was shown is never replaced: the text stored at the end starts with it. Text the server writes itself (a
 * refusal, a guardrail's answer) and answers that only quote passages are not checked.
 */
import { baseLanguage } from "@m-ai-a/protocol";
import type { Logger } from "pino";
import type { LawProvider } from "../../knowledge/lawTexts.js";
import type { RoutedChunk } from "../../models/registry.js";
import type { ChatRequest, SourcePassage } from "../../models/types.js";
import { LawHold, lawChecked, lawUnitVerdict } from "../lawCheck.js";
import { expectedLanguage, languageGuard, type LanguageReport } from "./language.js";
import { givenTexts, linkScope, type LinkScope, type ModelInput } from "./links.js";
import { markPages } from "./marks.js";
import { CheckedText, newMemo, type TextChanges, type TextScope } from "./text.js";

export type { ModelInput } from "./links.js";

export interface OutputChecksOptions {
  /** The visitor's question as the model got it: the answer must be in the language it clearly shows. */
  question: string;
  /** The locales the question is read with (page, session, widget), as for the model's «Answer in …» line. */
  locales: readonly (string | null | undefined)[];
  /**
   * The language answers drift to, when they do (a code or a locale): the assistant's main language, else the
   * widget's. A question in it is not held for the language check.
   */
  main: string | null | undefined;
  /** The passages the answer cites from, as they are now (a tool may add some). */
  sources: () => readonly SourcePassage[];
  /** What the model was given besides the passages (links from there count). */
  given: () => ModelInput;
  /** With national law texts on: the provider, and the language of the server's notice. */
  law?: { provider: Pick<LawProvider, "references" | "site">; language: string | null | undefined } | null;
  /** Where what the checks changed is logged (counts only, never the text). */
  log?: Pick<Logger, "info"> | undefined;
}

export interface OutputReport {
  language: LanguageReport;
  /** Parts of the answer the law check took out. */
  lawDropped: number;
  text: TextChanges;
}

export interface OutputChecks {
  /**
   * The model's answer as the router streams it (`models.stream(alias, req)`), with the language check: the start of
   * an answer may be held, and asked for once more.
   */
  stream(models: { stream(alias: string, req: ChatRequest): AsyncIterable<RoutedChunk> }, alias: string, req: ChatRequest): AsyncGenerator<RoutedChunk>;
  /** A piece of the answer as it came; returns what may be shown now. */
  take(piece: string): string;
  /** At the end of the answer: what is left to show, or "" when the end decides it (`held`; final gives it). */
  rest(): string;
  /** Some of the answer waits for the check at the end: final's text replaces what was shown (message.completed). */
  readonly held: boolean;
  /** The answer as stored: checked whole. It starts with what was shown of it. */
  final(text: string): string;
  report(): OutputReport;
}

/** The checks of one answer (one run): create it once per run, before its first model call. */
export function outputChecks(o: OutputChecksOptions): OutputChecks {
  const language = languageGuard(expectedLanguage(o.question, o.locales), baseLanguage(o.main));
  const law = o.law ?? null;
  const lawHold = law ? new LawHold((unit) => lawUnitVerdict(unit, { sources: o.sources(), provider: law.provider })) : null;
  let lawDropped = 0;

  // What links and numbers are checked against, read again only when passages or given texts were added.
  let links: { n: number; given: number; scope: LinkScope } | null = null;
  let marks: { n: number; of: readonly SourcePassage[]; scope: ReturnType<typeof markPages> } | null = null;
  const scope: TextScope = {
    links() {
      const sources = o.sources();
      const texts = givenTexts(o.given());
      const size = texts.reduce((a, t) => a + t.length, 0);
      if (!links || links.n !== sources.length || links.given !== size) links = { n: sources.length, given: size, scope: linkScope(sources, texts) };
      return links.scope;
    },
    marks() {
      const sources = o.sources();
      if (!marks || marks.of !== sources || marks.n !== sources.length) marks = { n: sources.length, of: sources, scope: markPages(sources) };
      return marks.scope;
    },
  };
  const memo = newMemo();
  let shown = new CheckedText(scope, memo);
  /** Quotes came: what streams goes as it is (the stream's own check was given out first). */
  let quoted = false;
  // Each model call (a step of the run) is read on its own, as the answer stored after a tool call is only the last
  // step's text: what the step before still held goes out first.
  let calls = 0;
  let readCall = 0;
  const step = (): string => {
    if (readCall === calls) return "";
    const before = readCall ? shown.end() : "";
    if (readCall) shown = new CheckedText(scope, memo);
    readCall = calls;
    return before;
  };
  /** What the check at the end changed (before it: what streamed changed, in the current step). */
  let text: TextChanges | null = null;

  const logged = (r: OutputReport) => {
    const t = r.text;
    const changed = r.language.retriedFrom !== null || lawDropped > 0 || t.linksRemoved + t.linksReplaced + t.marksMoved > 0;
    if (changed) o.log?.info({ checks: { retriedFrom: r.language.retriedFrom, retryMs: r.language.retryMs, lawDropped, ...t } }, "output checks changed the answer");
  };
  const report = (): OutputReport => ({ language: language.report, lawDropped, text: text ?? shown.changes });

  return {
    stream(models, alias, req) {
      calls++;
      return language.stream(models, alias, req);
    },
    take(piece) {
      const passed = lawHold ? lawHold.take(piece) : piece;
      if (quoted) return passed;
      const before = step();
      if (language.builtin) {
        quoted = true;
        return before + shown.end() + passed;
      }
      return before + shown.take(passed);
    },
    rest() {
      const passed = lawHold ? lawHold.rest() : "";
      if (quoted) return passed;
      const before = step();
      if (language.builtin) return before + shown.end() + passed;
      const out = before + shown.take(passed);
      return lawHold?.held ? out : out + shown.end();
    },
    get held() {
      return lawHold?.held ?? false;
    },
    final(answer) {
      let s = answer;
      if (law) {
        const checked = lawChecked(s, { sources: o.sources(), provider: law.provider, language: law.language });
        lawDropped = checked.dropped.length;
        s = checked.text;
      }
      const checked = CheckedText.checked(s, scope, memo);
      text = checked.changes;
      logged(report());
      return checked.text;
    },
    report,
  };
}
