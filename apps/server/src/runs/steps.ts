/**
 * What an answer did, or may have done, elsewhere (an action, an MCP tool, a page tool), from the calls saved on its
 * message: said to the visitor (stepsLine) and to the models, also when the answer was cut short.
 */
import type { Sql } from "../db/pool.js";
import type { Messages } from "../i18n/languages/types.js";
import type { ToolOutcome } from "./outcome.js";

/** One tool call of an answer, as saved on its message (`tool_calls`). */
export interface ToolLogEntry {
  name: string;
  isError: boolean;
  declined?: true;
  /** For calls that act elsewhere (an action, an MCP tool, a page tool). */
  outcome?: ToolOutcome;
  /** The step as the visitor saw it, for calls that act elsewhere and do not only read. */
  title?: string;
  /** Beside `title`: its arguments, as a keyed digest (argsMac), to know the same call in a later answer. */
  args?: string;
  /**
   * Beside `args`: a model has finished an answer that knew of this call, this one or one to the same question sent again,
   * so that answer tells the person; whether it reached them is not known. Missing in answers older versions saved: read as not told (callsBefore, executor.ts).
   */
  told?: true;
  /** While such a call is under way (left when the run ended first): it holds the conversation (ask.ts), and its step has no end yet. */
  callId?: string;
  /** On the last entry: the server's line on the steps (stepsLine), as it stands at the end of the answer's text. */
  line?: string;
}

const outcomesOf = (calls: readonly ToolLogEntry[]): string => {
  const names = (o: ToolOutcome) => [...new Set(calls.filter((c) => c.outcome === o).map((c) => c.name))].join(", ");
  const done = names("done");
  const unknown = names("unknown");
  return (done ? ` Already done: ${done}.` : "") + (unknown ? ` Outcome unknown, so not to be repeated by itself: ${unknown}.` : "");
};

/** For the model, in place of an answer cut short after it acted elsewhere: what it did, and what may have been done. */
export const interruptedNote = (calls: readonly ToolLogEntry[]): string => `[This answer was cut short before it was finished.${outcomesOf(calls)}]`;

/** An answer's text without the server's line on the steps at its end. */
export function withoutStepsLine(text: string, calls: readonly ToolLogEntry[]): string {
  const line = calls.at(-1)?.line;
  return line && text.endsWith(line) ? text.slice(0, -line.length).trimEnd() : text;
}

/** For the model, after an earlier complete answer: its calls that write. The text may not say them (quotes or a refusal in its place). */
export function writesNote(calls: readonly ToolLogEntry[]): string {
  const outcomes = outcomesOf(calls.filter((c) => c.title));
  return outcomes && `[Calls of this answer to other systems.${outcomes}]`;
}

/**
 * For the visitor, under an answer that no model finished after it acted elsewhere: the steps done, and those that may
 * have been. Empty when there are none.
 */
export function stepsLine(t: Pick<Messages, "stepsDone" | "stepsUnknown" | "stepsAgain">, calls: readonly ToolLogEntry[]): string {
  const line = (outcome: ToolOutcome, text: string) => {
    // A title is plain text: nothing in it is read as Markdown (a link, say).
    const titles = calls.flatMap((c) => (c.outcome === outcome && c.title ? [c.title.replace(/[[\]<>*_`\\]+/g, " ").replace(/\s+/g, " ").trim()] : []));
    return titles.length ? [text.replace("{steps}", () => [...new Set(titles)].join(", "))] : [];
  };
  const said = [...line("done", t.stepsDone), ...line("unknown", t.stepsUnknown)];
  return said.length ? [...said, t.stepsAgain].join(" ") : "";
}

/**
 * SQL, on `messages`: an answer cut short after it did, or may have done, something the visitor is told of (stepsLine).
 * Whoever reads the conversation for a person is given what it did, never its unfinished words.
 */
export const cutAfterSteps = (sql: Sql) => sql`
  (role = 'assistant' AND status IN ('failed', 'cancelled')
    AND jsonb_path_exists(tool_calls, '$[*] ? (@.title != "" && (@.outcome == "done" || @.outcome == "unknown"))'))`;
