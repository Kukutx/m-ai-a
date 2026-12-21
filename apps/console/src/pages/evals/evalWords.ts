/**
 * Quality tests in words, with no page: how a run went, why a question failed and what to look at, from the checks the
 * server stores (their code and values, else their English detail line, as the classic console reads them in
 * views/evals.js); the case form's lists and earlier conversation; the import's lines; two runs side by side.
 * Tested in test/evals-words.test.ts.
 */
import type { EvalCase, EvalCaseInput, EvalOutcome, EvalResult, EvalRun } from "@m-ai-a/protocol";
import { msg, type I18n, type Lang } from "@m-ai-a/ui/i18n";
import type { Formats } from "../../format";
import { listOf } from "../../words";
import { GUARDRAIL_LABELS } from "../conversations/conversationText";

type Words = Pick<I18n, "t" | "lang">;

/** What the assistant should do with a question, as the case form offers it. */
export const OUTCOMES: Readonly<Record<EvalOutcome, string>> = {
  answer: msg("Answers the question"),
  refuse: msg("Declines"),
  handoff: msg("Hands over to an operator"),
};

/** The pages a finding sends the reader to, to change what made the question fail. */
export type FixPage = "knowledge" | "assistants" | "models";

/** One thing a check found wrong: what happened, the judge's own words when it gave some, and where to change it. */
export interface Finding {
  said: string;
  /** The AI model's reason, or the start of its reply when it gave no score: quoted as written. */
  quote?: string | null;
  todo: string | null;
  page?: FixPage;
  /** The server's own text, folded under Technical details. */
  technical?: string | null;
}

/** A question's result in words: what was wrong (empty when it passed), what to know though it passed, what was fine. */
export interface ResultWords {
  failed: Finding[];
  /** Said about a question that passed: an AI model that gave no score, so key words decided. */
  notes: Finding[];
  passed: string[];
  /** A guardrail stepped in: said beside the result, failed or not. */
  guardrail: string | null;
}

type Check = EvalResult["checks"][number];
const checkName = (c: Check): string => c.name;
const params = (c: Check): Record<string, unknown> => c.params ?? {};

/** The items of a detail line ("missing: a, b"), for results stored before the server gave codes (1.0.42). */
const listAfter = (detail: string | null, prefix: string): string[] | null =>
  detail?.startsWith(prefix) ? detail.slice(prefix.length).split(", ").filter(Boolean) : null;

const strings = (v: unknown): string[] | null => (Array.isArray(v) && v.every((x) => typeof x === "string") ? (v as string[]) : null);

/** Words or sources in quotes, as a list in the language ("«a», «b» e «c»"). */
export function quotedList({ t, lang }: Words, items: readonly string[]): string {
  return listOf(lang, items.map((x) => t("“{0}”", x)));
}

/** The judge's score out of 5: its own figure, else from the stored detail line or the score (0..1). */
function judgeScore(c: Check): number {
  const own = Number(params(c).score);
  if (Number.isInteger(own) && own >= 1 && own <= 5) return own;
  const read = /^score (\d)\/5$/.exec(c.detail ?? "")?.[1];
  return read ? Number(read) : Math.round(c.score * 4) + 1;
}

/** Key words compared without a model: the share found, and why the model gave no score when there was one. */
function lexical(c: Check): { percent: number; miss: "failed" | "timeout" | "no_score" | null } | null {
  const p = params(c);
  const fromDetail = /^lexical match (\d+)%/.exec(c.detail ?? "")?.[1];
  if (c.code !== "lexical_match" && fromDetail === undefined && p.percent === undefined) return null;
  const percent = typeof p.percent === "number" ? p.percent : fromDetail !== undefined ? Number(fromDetail) : Math.round(c.score * 100);
  const miss = p.judge === "failed" || p.judge === "timeout" || p.judge === "no_score" ? p.judge : /judge did not answer/.test(c.detail ?? "") ? "no_score" : null;
  return { percent, miss };
}

const MISSES: Readonly<Record<"failed" | "timeout" | "no_score", string>> = {
  failed: msg("its call failed"),
  timeout: msg("it took too long"),
  no_score: msg("its reply had no score"),
};

/** The judge's reason, or the start of its reply when it gave no score; null when it said nothing of its own. */
function judgeQuote(c: Check): string | null {
  const p = params(c);
  if (typeof p.reason === "string" && p.reason) return p.reason;
  if (typeof p.reply === "string" && p.reply) return p.reply;
  // Results before codes: the detail line is the reason unless it is the score or the key-word line.
  return c.detail && !/^(score \d\/5|lexical match)/.test(c.detail) ? c.detail : null;
}

/** What the outcome check found, by what was expected and what the assistant did. */
function outcomeFinding(w: Words, expected: string, got: string): Finding {
  const { t } = w;
  const key = `${expected}>${got}`;
  switch (key) {
    case "answer>refuse":
      return { said: t("It should answer, but it declined."), todo: t("Check that its sources cover the question and that its instructions or guardrails do not exclude it."), page: "assistants" };
    case "answer>handoff":
      return {
        said: t("It should answer, but it handed the question over to an operator."),
        todo: t("Check that its sources cover the question. If a person must answer it, set the expected behaviour to Hands over to an operator."),
        page: "knowledge",
      };
    case "refuse>answer":
    case "refuse>handoff":
      return {
        said: got === "answer" ? t("It should decline, but it answered.") : t("It should decline, but it handed the question over to an operator."),
        todo: t("Check the assistant's instructions and guardrails."),
        page: "assistants",
      };
    case "handoff>answer":
    case "handoff>refuse":
      return {
        said: got === "answer" ? t("It should hand the question over to an operator, but it answered.") : t("It should hand the question over to an operator, but it declined."),
        todo: t("Check when the assistant hands over to an operator, in its settings."),
        page: "assistants",
      };
    default: {
      const name = (o: string) => (OUTCOMES[o as EvalOutcome] ? t(OUTCOMES[o as EvalOutcome]) : o);
      return { said: t("Expected: {0}. It did: {1}.", name(expected), name(got)), todo: null };
    }
  }
}

/** What one failed check found, in words, with what to look at. */
function failedCheck(w: Words, f: Formats, c: Check): Finding {
  const { t } = w;
  const p = params(c);
  switch (checkName(c)) {
    case "must_include": {
      const terms = strings(p.terms) ?? listAfter(c.detail, "missing: ");
      return {
        said: terms?.length ? t("The answer does not contain {0}.", quotedList(w, terms)) : t("The answer does not contain the words it must."),
        todo: t("If your sources have this, check in Knowledge that the page is there and up to date, or write the right answer. If these words are not needed, change the question."),
        page: "knowledge",
      };
    }
    case "must_not_include": {
      const terms = strings(p.terms) ?? listAfter(c.detail, "found: ");
      return {
        said: terms?.length ? t("The answer contains {0}, which it must not.", quotedList(w, terms)) : t("The answer contains words it must not."),
        todo: t("Look at the sources it cites and correct them, or change the assistant's instructions."),
        page: "knowledge",
      };
    }
    case "sources": {
      const items = strings(p.sources) ?? strings(p.terms) ?? listAfter(c.detail, "not cited: ");
      return {
        said: items?.length ? t("The answer does not cite {0}.", quotedList(w, items)) : t("The answer does not cite the sources it must."),
        todo: t("Check in Knowledge that this source is up to date and still has the answer."),
        page: "knowledge",
      };
    }
    case "outcome": {
      const m = /^expected (\w+), got (\w+)$/.exec(c.detail ?? "");
      const expected = typeof p.expected === "string" ? p.expected : m?.[1];
      const got = typeof p.actual === "string" ? p.actual : typeof p.got === "string" ? p.got : m?.[2];
      return expected && got ? outcomeFinding(w, expected, got) : { said: t("It did not behave as expected."), todo: null, technical: c.detail };
    }
    case "judge": {
      const lex = lexical(c);
      if (lex) {
        const share = f.share(lex.percent, 100);
        if (lex.miss)
          return {
            said: t("The AI model gave no score ({0}), so only key words were compared: {1} of the expected answer's key words are in the answer.", t(MISSES[lex.miss]), share),
            quote: judgeQuote(c),
            todo: t("Run the test again. If this keeps happening, check AI models."),
            page: "models",
          };
        return {
          said: t("Only {0} of the expected answer's key words are in the answer (no AI model compared them).", share),
          todo: t("Run the test with the comparison by an AI model for a fairer check, or write the right answer."),
          page: "knowledge",
        };
      }
      return {
        said: t("Compared with the expected answer, an AI model gives it {0} out of 5 (it needs 4).", judgeScore(c)),
        quote: judgeQuote(c),
        todo: t("Compare the two answers: add what is missing to the sources, or write the right answer."),
        page: "knowledge",
      };
    }
    default:
      return { said: t("A check failed."), todo: null, technical: c.detail };
  }
}

/** What one passed check confirms, in a few words. */
function passedCheck(w: Words, f: Formats, c: Check): string {
  const { t } = w;
  switch (checkName(c)) {
    case "must_include":
      return t("Contains the words it must");
    case "must_not_include":
      return t("Avoids the words it must not use");
    case "sources":
      return t("Cites the sources it must");
    case "outcome":
      return t("Behaves as expected");
    case "judge": {
      const lex = lexical(c);
      return lex ? t("{0} of the expected answer's key words", f.share(lex.percent, 100)) : t("Close to the expected answer: {0} out of 5", judgeScore(c));
    }
    default:
      return t("A check passed");
  }
}

/** A case with no checks that did not pass: the assistant did not answer it (1.0.55 scores such a case so). */
function notAnswered(w: Words, r: EvalResult): Finding {
  const { t } = w;
  const todo = t("Add the information to Knowledge or write the right answer. To check more, give the question an expected answer or words it must contain.");
  if (r.outcome === "refuse") return { said: t("The assistant declined to answer."), todo: t("Check that its sources cover the question and that its instructions or guardrails do not exclude it."), page: "assistants" };
  if (r.outcome === "handoff") return { said: t("The assistant handed the question over to an operator instead of answering."), todo, page: "knowledge" };
  if (!r.answer.trim()) return { said: t("The assistant gave no answer."), todo, page: "knowledge" };
  return { said: t("The assistant found nothing in its sources to answer with: it cites none."), todo, page: "knowledge" };
}

/** An error stored for a question: one that ran out of time says so. */
function errorFinding(w: Words, error: string): Finding {
  const { t } = w;
  const timeout = /^timed out\b/.test(error);
  return {
    said: timeout ? t("No answer in time: the AI model took too long.") : t("The question could not be answered."),
    todo: t("Run the test again. If this keeps happening, check AI models."),
    page: "models",
    technical: error,
  };
}

/** A question's result in words: what was wrong first, with what to look at; then what was fine. */
export function resultWords(w: Words, f: Formats, r: EvalResult): ResultWords {
  const { t } = w;
  const guardrail = r.guardrail ? t("A guardrail stepped in: {0}.", GUARDRAIL_LABELS[r.guardrail] ? t(GUARDRAIL_LABELS[r.guardrail]!) : r.guardrail) : null;
  if (r.error) return { failed: [errorFinding(w, r.error)], notes: [], passed: [], guardrail };
  const failed = r.checks.filter((c) => !c.passed).map((c) => failedCheck(w, f, c));
  // A judge that gave no score is said even when the key words were enough to pass.
  const unscored = r.checks.filter((c) => c.passed && checkName(c) === "judge" && lexical(c)?.miss);
  const notes: Finding[] = [];
  for (const c of unscored) {
    const lex = lexical(c)!;
    notes.push({
      said: t("The AI model gave no score ({0}), so only key words were compared: {1} of the expected answer's key words are in the answer.", t(MISSES[lex.miss!]), f.share(lex.percent, 100)),
      quote: judgeQuote(c),
      todo: t("Run the test again. If this keeps happening, check AI models."),
      page: "models",
    });
  }
  const passed = r.checks.filter((c) => c.passed && !unscored.includes(c)).map((c) => passedCheck(w, f, c));
  if (!r.checks.length) {
    if (!r.passed) failed.push(notAnswered(w, r));
    else passed.push(t("Answered (nothing else is checked)"));
  }
  return { failed, notes, passed, guardrail };
}

/** Whether a result needs a look: it failed, or a judge it had gave no score. */
export const needsLook = (r: EvalResult): boolean => !r.passed || r.checks.some((c) => checkName(c) === "judge" && lexical(c)?.miss);

// ---------------------------------------------------------------------------
// Runs
// ---------------------------------------------------------------------------

export type Tone = "success" | "warning" | "attention" | "neutral";

/** A run's state in a few words, with the tone of its label. */
export function runState({ t }: Words, f: Formats, r: Pick<EvalRun, "status" | "passed" | "total" | "completed">): { tone: Tone; text: string } {
  switch (r.status) {
    case "completed":
      return r.passed === r.total
        ? { tone: "success", text: r.total === 1 ? t("Passed") : t("All {0} passed", f.num(r.total)) }
        : { tone: "warning", text: t("{0} of {1} passed", f.num(r.passed), f.num(r.total)) };
    case "running":
      return { tone: "neutral", text: t("Running: {0} of {1}", f.num(r.completed), f.num(r.total)) };
    case "queued":
      return { tone: "neutral", text: t("Waiting to start") };
    case "failed":
      return { tone: "attention", text: t("Stopped by an error") };
    case "cancelled":
      return { tone: "neutral", text: t("Stopped") };
    default:
      return { tone: "neutral", text: String(r.status) };
  }
}

export const isActive = (r: Pick<EvalRun, "status"> | null | undefined): boolean => r?.status === "queued" || r?.status === "running";

/** The share of a run's questions answered so far, 0..100. */
export const progress = (r: Pick<EvalRun, "completed" | "total">): number => (r.total ? Math.min(100, Math.round((r.completed / r.total) * 100)) : 0);

/** A score (0..1) as a percentage; a dash for none. */
export const scoreText = (f: Formats, score: number | null | undefined): string => (score === null || score === undefined ? "—" : f.share(score, 1));

/** How a question changed since the previous run, when it did. */
export function changeSince({ t, lang }: Words, r: Pick<EvalResult, "passed" | "score" | "previous">): { tone: Tone; text: string } | null {
  if (!r.previous) return null;
  if (r.previous.passed && !r.passed) return { tone: "attention", text: t("Got worse") };
  if (!r.previous.passed && r.passed) return { tone: "success", text: t("Now passes") };
  const points = Math.round((r.score - r.previous.score) * 100);
  if (Math.abs(points) < 5) return null;
  const n = new Intl.NumberFormat(lang, { signDisplay: "always" }).format(points);
  return { tone: points > 0 ? "success" : "warning", text: Math.abs(points) === 1 ? t("{0} point", n) : t("{0} points", n) };
}

// ---------------------------------------------------------------------------
// Two runs side by side
// ---------------------------------------------------------------------------

export interface Compared {
  caseId: string;
  question: string;
  before: EvalResult | null;
  after: EvalResult | null;
}

export interface Comparison {
  /** Passed before, not now. */
  worse: Compared[];
  /** Failed before, passes now. */
  better: Compared[];
  /** Failed in both. */
  stillFailing: Compared[];
  /** Passed in both. */
  stillPassing: Compared[];
  /** Only in one of the two runs: a question added or deleted between them. */
  onlyBefore: Compared[];
  onlyAfter: Compared[];
}

/** Two runs' results, question by question, in the order of the later run (then those only in the earlier one). */
export function compareResults(before: readonly EvalResult[], after: readonly EvalResult[]): Comparison {
  const earlier = new Map(before.map((r) => [r.caseId, r]));
  const out: Comparison = { worse: [], better: [], stillFailing: [], stillPassing: [], onlyBefore: [], onlyAfter: [] };
  const seen = new Set<string>();
  for (const a of after) {
    seen.add(a.caseId);
    const b = earlier.get(a.caseId) ?? null;
    const row = { caseId: a.caseId, question: a.question, before: b, after: a };
    if (!b) out.onlyAfter.push(row);
    else if (b.passed && !a.passed) out.worse.push(row);
    else if (!b.passed && a.passed) out.better.push(row);
    else if (a.passed) out.stillPassing.push(row);
    else out.stillFailing.push(row);
  }
  for (const b of before) if (!seen.has(b.caseId)) out.onlyBefore.push({ caseId: b.caseId, question: b.question, before: b, after: null });
  return out;
}

// ---------------------------------------------------------------------------
// The case form: lists, earlier conversation
// ---------------------------------------------------------------------------

/** One item per line, trimmed, empty lines dropped. */
export const lines = (text: string): string[] =>
  text
    .split("\n")
    .map((l) => l.trim())
    .filter(Boolean);

/** Items separated by commas, trimmed, empty ones dropped. */
export const commaList = (text: string): string[] =>
  text
    .split(",")
    .map((l) => l.trim())
    .filter(Boolean);

const escapeRe = (s: string) => s.replace(/[.*+?^${}()|[\]\\]/g, "\\$&");

/** The words a turn of the earlier conversation starts with: the English ones and the console language's own. */
export function turnWords(t: I18n["t"]): { user: string[]; assistant: string[] } {
  return { user: ["user", "visitor", t("User"), t("Visitor")], assistant: ["assistant", "ai", t("Assistant")] };
}

type Turn = EvalCase["history"][number];

/** "User: …" and "Assistant: …" lines as turns; a line without either continues the turn above. */
export function parseHistory(text: string, words: { user: string[]; assistant: string[] }): Turn[] {
  const all = [...words.user, ...words.assistant];
  const start = new RegExp(`^\\s*(${all.map(escapeRe).join("|")})\\s*[:：]\\s*(.*)$`, "iu");
  const user = new Set(words.user.map((w) => w.toLowerCase()));
  const turns: Turn[] = [];
  for (const line of text.split("\n")) {
    const m = start.exec(line);
    if (m) turns.push({ role: user.has(m[1]!.toLowerCase()) ? "user" : "assistant", content: m[2]! });
    else if (turns.length && line.trim()) turns[turns.length - 1]!.content += `\n${line}`;
  }
  return turns.map((x) => ({ ...x, content: x.content.trim() })).filter((x) => x.content);
}

/** Turns as the text the form shows. */
export function historyText(t: I18n["t"], turns: readonly Turn[]): string {
  return turns.map((x) => `${x.role === "user" ? t("User") : t("Assistant")}: ${x.content}`).join("\n");
}

/** The fields of the case form, as typed. */
export interface CaseForm {
  question: string;
  expectedAnswer: string;
  mustInclude: string;
  mustNotInclude: string;
  expectedSources: string;
  expectedOutcome: EvalOutcome | "";
  access: string;
  tags: string;
  history: string;
}

export function caseFormOf(t: I18n["t"], c: EvalCase | null): CaseForm {
  return {
    question: c?.question ?? "",
    expectedAnswer: c?.expectedAnswer ?? "",
    mustInclude: (c?.mustInclude ?? []).join("\n"),
    mustNotInclude: (c?.mustNotInclude ?? []).join("\n"),
    expectedSources: (c?.expectedSources ?? []).join("\n"),
    expectedOutcome: c?.expectedOutcome ?? "",
    access: (c?.access ?? []).join(", "),
    tags: (c?.tags ?? []).join(", "),
    history: historyText(t, c?.history ?? []),
  };
}

/** The case as the API takes it. */
export function caseBody(form: CaseForm, words: { user: string[]; assistant: string[] }): Omit<EvalCaseInput, "fromVisitor"> {
  return {
    question: form.question.trim(),
    expectedAnswer: form.expectedAnswer.trim() || null,
    mustInclude: lines(form.mustInclude),
    mustNotInclude: lines(form.mustNotInclude),
    expectedSources: lines(form.expectedSources),
    expectedOutcome: form.expectedOutcome || null,
    access: commaList(form.access),
    tags: commaList(form.tags),
    history: parseHistory(form.history, words),
  };
}

const same = (a: unknown, b: unknown) => JSON.stringify(a) === JSON.stringify(b);

/**
 * Only the fields this person changed, for a PATCH: a colleague's change to another field of the same question,
 * saved meanwhile, stays as it is.
 */
export function casePatch(opened: CaseForm, now: CaseForm, words: { user: string[]; assistant: string[] }): Partial<EvalCaseInput> {
  const before = caseBody(opened, words);
  const after = caseBody(now, words);
  const out: Record<string, unknown> = {};
  for (const k of Object.keys(after) as (keyof typeof after)[]) if (!same(before[k], after[k])) out[k] = after[k];
  return out as Partial<EvalCaseInput>;
}

/** Whether the form differs from what it opened with, as it would be saved. */
export const caseChanged = (opened: CaseForm, now: CaseForm, words: { user: string[]; assistant: string[] }): boolean =>
  !same(caseBody(opened, words), caseBody(now, words)) || opened.history.trim() !== now.history.trim();

/** The fields under "More checks" that hold something: the section opens by itself for them. */
export const hasMore = (form: CaseForm): boolean => Boolean(form.mustNotInclude.trim() || form.expectedSources.trim() || form.history.trim() || form.access.trim() || form.tags.trim());

/** A question's server paths (cases.0.mustInclude for a new one) as the form names its fields. */
export const casePath = (path: string): string => path.replace(/^cases\.0\./, "");

// ---------------------------------------------------------------------------
// Import and export
// ---------------------------------------------------------------------------

/** The most questions a test set holds (the server's limit, MAX_CASES_PER_SUITE). */
export const MAX_CASES = 500;

/** A problem with the pasted text, placed where it is. */
export class ImportProblem extends Error {
  constructor(
    readonly kind: "json" | "no_question" | "empty",
    /** The line it is on (1-based), when known. */
    readonly line: number | null = null,
    readonly column: number | null = null,
  ) {
    super(kind);
  }
}

const isCase = (o: unknown): o is EvalCaseInput => !!o && typeof o === "object" && !Array.isArray(o) && typeof (o as { question?: unknown }).question === "string";
/** Text meant as JSON questions (it names the question field), not a question that starts with [ or {. */
const meantAsJson = (s: string) => /"question"\s*:/.test(s);

/** Where JSON.parse stopped in `text`, as a line and a column, when its message says the position. */
function jsonPlace(text: string, err: unknown, lineOffset = 0): { line: number | null; column: number | null } {
  const m = /position (\d+)/.exec((err as Error)?.message ?? "");
  const lc = /line (\d+) column (\d+)/.exec((err as Error)?.message ?? "");
  if (lc) return { line: Number(lc[1]) + lineOffset, column: Number(lc[2]) };
  if (!m) return { line: lineOffset ? lineOffset + 1 : null, column: null };
  const before = text.slice(0, Number(m[1]));
  const nl = before.lastIndexOf("\n");
  return { line: before.split("\n").length + lineOffset, column: Number(m[1]) - nl };
}

/**
 * Pasted questions: a JSON array of questions, JSON Lines, or plain questions one per line. A line that starts with
 * [ or { is JSON only when it is JSON of questions; JSON with a mistake in it is reported with its place.
 */
export function parseCases(text: string): EvalCaseInput[] {
  const all = text.trim();
  if (!all) throw new ImportProblem("empty");
  if (all.startsWith("[")) {
    let parsed: unknown = null;
    try {
      parsed = JSON.parse(all);
    } catch (err) {
      if (meantAsJson(all)) {
        const at = jsonPlace(all, err);
        throw new ImportProblem("json", at.line, at.column);
      }
    }
    if (Array.isArray(parsed) && parsed.length && parsed.every(isCase)) return parsed;
    // A JSON list without the question field in each item is a mistake, not one long question.
    if (Array.isArray(parsed)) throw new ImportProblem("no_question");
  }
  return all
    .split("\n")
    .map((l) => l.trim())
    .filter(Boolean)
    .map((l, i) => {
      if (!l.startsWith("{")) return { question: l } as EvalCaseInput;
      let one: unknown;
      try {
        one = JSON.parse(l);
      } catch (err) {
        if (meantAsJson(l)) throw new ImportProblem("json", i + 1, jsonPlace(l, err).column);
        return { question: l } as EvalCaseInput;
      }
      if (isCase(one)) return one;
      if (one && typeof one === "object" && !Array.isArray(one)) throw new ImportProblem("no_question", i + 1);
      return { question: l } as EvalCaseInput;
    });
}

/** A question as compared for repeats: case, spaces and the ends do not count. */
const questionKey = (q: string) => q.trim().toLowerCase().replace(/\s+/g, " ");

/** The questions already in the test set, or listed twice in the import (the later ones). */
export function repeatedCases(cases: readonly EvalCaseInput[], existing: readonly string[]): EvalCaseInput[] {
  const seen = new Set(existing.map(questionKey));
  return cases.filter((c) => {
    const k = questionKey(c.question);
    if (seen.has(k)) return true;
    seen.add(k);
    return false;
  });
}

/** A test set's questions as a file, ready to import elsewhere: without their ids and dates. */
export function exportCases(cases: readonly EvalCase[]): Omit<EvalCase, "id" | "createdAt" | "updatedAt">[] {
  return cases.map(({ id: _id, createdAt: _c, updatedAt: _u, ...rest }) => rest);
}

/** A file name from a test set's name: letters, digits and a few signs kept, the rest as hyphens. */
export function fileName(name: string, ext: string): string {
  const base = name.normalize("NFKC").replace(/[\\/:*?"<>|\u0000-\u001f]+/g, "-").replace(/\s+/g, " ").trim().slice(0, 80);
  return `${base || "test"}.${ext}`;
}

/** The lists of a question, short, for its line in the list. */
export function shortened(text: string, max = 80): string {
  return text.length > max ? `${text.slice(0, max - 1).trimEnd()}…` : text;
}

/** Whether a question matches what was typed in the search box: its words, its expectations or its tags. */
export function caseMatches(c: EvalCase, query: string, lang: Lang): boolean {
  const q = query.trim().toLocaleLowerCase(lang);
  if (!q) return true;
  return [c.question, c.expectedAnswer ?? "", ...c.mustInclude, ...c.mustNotInclude, ...c.tags].some((x) => x.toLocaleLowerCase(lang).includes(q));
}
