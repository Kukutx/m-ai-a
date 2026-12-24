/**
 * Evaluations: suites of questions with expectations, run against an
 * assistant to measure answer quality and catch regressions after a change of
 * instructions, model, knowledge or guardrails.
 *
 * A run is a background job (`run_eval`). It answers each case with
 * answerOnce (no conversations, no side effects), scores it with
 * deterministic checks and, for cases with a reference answer, a model judge,
 * and stores one result per case. A crashed worker resumes where it stopped.
 */
import type { EvalCase, EvalCaseInput, EvalOutcome, EvalResult, EvalRun, EvalSuite, GuardrailKind } from "@m-ai-a/protocol";
import type { Logger } from "pino";
import type { Sql } from "../db/pool.js";
import { getAssistant, inTransaction } from "../db/store.js";
import { held, type JobRow } from "../knowledge/jobs.js";
import { queryTokens, searchTokens } from "../knowledge/tokenize.js";
import { badRequest } from "../lib/errors.js";
import { newId } from "../lib/ids.js";
import { metrics } from "../lib/metrics.js";
import { iso, isoOrNull } from "../lib/time.js";
import { unansweredAnswer } from "../insights/unanswered.js";
import type { ModelRegistry } from "../models/registry.js";
import { getVersion, rowAtVersion } from "../assistants/versions.js";
import { auxAlias, helperModels } from "../runs/assist.js";
import { answerOnce, testLocale, type AnswerInput, type AnswerResult } from "../runs/answer.js";
import { forModel } from "../runs/visitorText.js";
import { citedAnswer } from "../runs/prompt.js";
import { evalLimits } from "../config.js";

type Tx = Sql | import("postgres").TransactionSql<{}>;

export const MAX_CASES_PER_SUITE = 500;
/** A judged answer passes at 4 of 5. */
const JUDGE_PASS = 0.75;
/** A judge's score from 1 to 5 as a share of the way up, and whether it passes. */
const share = (score: number) => (score - 1) / 4;
const passes = (score: number) => share(score) >= JUDGE_PASS;
const LEXICAL_PASS = 0.6;

// ---------------------------------------------------------------------------
// Rows and mappers
// ---------------------------------------------------------------------------

export interface SuiteRow {
  id: string;
  tenant_id: string;
  assistant_id: string;
  name: string;
  description: string;
  created_at: Date;
  updated_at: Date;
  case_count?: string;
}

export interface CaseRow {
  id: string;
  suite_id: string;
  tenant_id: string;
  question: string;
  expected_answer: string | null;
  must_include: string[];
  must_not_include: string[];
  expected_sources: string[];
  expected_outcome: EvalOutcome | null;
  access: string[];
  tags: string[];
  history: { role: "user" | "assistant"; content: string }[];
  created_at: Date;
  updated_at: Date;
}

export interface RunRow {
  id: string;
  tenant_id: string;
  suite_id: string;
  assistant_id: string;
  assistant_version: number;
  pinned_version: boolean;
  status: EvalRun["status"];
  judge: boolean;
  total: number;
  error: string | null;
  created_by: string | null;
  created_at: Date;
  started_at: Date | null;
  finished_at: Date | null;
  completed?: string;
  passed?: string;
  score?: number | null;
  input_tokens?: string;
  output_tokens?: string;
}

interface ResultRow {
  run_id: string;
  case_id: string;
  question: string;
  answer: string;
  citations: EvalResult["citations"];
  outcome: EvalOutcome;
  guardrail: GuardrailKind | null;
  passed: boolean;
  score: number;
  checks: EvalResult["checks"];
  latency_ms: number;
  input_tokens: number;
  output_tokens: number;
  error: string | null;
  prev_passed?: boolean | null;
  prev_score?: number | null;
}

export const toEvalCase = (r: CaseRow): EvalCase => ({
  id: r.id,
  question: r.question,
  expectedAnswer: r.expected_answer,
  mustInclude: r.must_include,
  mustNotInclude: r.must_not_include,
  expectedSources: r.expected_sources,
  expectedOutcome: r.expected_outcome,
  access: r.access,
  tags: r.tags,
  history: r.history ?? [],
  createdAt: iso(r.created_at),
  updatedAt: iso(r.updated_at),
});

export const toEvalRun = (r: RunRow): EvalRun => ({
  id: r.id,
  suiteId: r.suite_id,
  assistantId: r.assistant_id,
  assistantVersion: r.assistant_version,
  pinnedVersion: r.pinned_version,
  status: r.status,
  total: r.total,
  completed: Number(r.completed ?? 0),
  passed: Number(r.passed ?? 0),
  score: r.score === null || r.score === undefined ? null : Math.round(Number(r.score) * 1000) / 1000,
  judge: r.judge,
  inputTokens: Number(r.input_tokens ?? 0),
  outputTokens: Number(r.output_tokens ?? 0),
  error: r.error,
  createdBy: r.created_by,
  createdAt: iso(r.created_at),
  startedAt: isoOrNull(r.started_at),
  finishedAt: isoOrNull(r.finished_at),
});

export const toEvalSuite = (r: SuiteRow, lastRun: RunRow | null): EvalSuite => ({
  id: r.id,
  name: r.name,
  description: r.description,
  assistantId: r.assistant_id,
  caseCount: Number(r.case_count ?? 0),
  lastRun: lastRun ? toEvalRun(lastRun) : null,
  createdAt: iso(r.created_at),
  updatedAt: iso(r.updated_at),
});

const toEvalResult = (r: ResultRow): EvalResult => ({
  caseId: r.case_id,
  question: r.question,
  answer: r.answer,
  citations: r.citations,
  outcome: r.outcome,
  guardrail: r.guardrail,
  passed: r.passed,
  score: Math.round(r.score * 1000) / 1000,
  checks: r.checks,
  latencyMs: r.latency_ms,
  inputTokens: r.input_tokens,
  outputTokens: r.output_tokens,
  error: r.error,
  previous: r.prev_passed === null || r.prev_passed === undefined ? null : { passed: r.prev_passed, score: Math.round(Number(r.prev_score ?? 0) * 1000) / 1000 },
});

// ---------------------------------------------------------------------------
// Store
// ---------------------------------------------------------------------------

/**
 * How many questions a run counts: while it is not completed, those it started with; once completed, those its results
 * are of. Deleting a question deletes its results in every run, so `passed` and `score` are of the questions left: the
 * total beside them is too, or a run that passed 10 of 10 reads as 7 of 10.
 */
export const runTotal = (sql: Tx) => sql`CASE WHEN r.status = 'completed' THEN (SELECT count(*)::int FROM eval_results x WHERE x.run_id = r.id) ELSE r.total END`;

/** Run columns with aggregates over its results (`total` after `r.*`, whose own it replaces). */
const RUN_SELECT = (sql: Sql) => sql`
  r.*, ${runTotal(sql)} AS total,
  (SELECT count(*) FROM eval_results x WHERE x.run_id = r.id) AS completed,
  (SELECT count(*) FILTER (WHERE x.passed) FROM eval_results x WHERE x.run_id = r.id) AS passed,
  (SELECT avg(x.score) FROM eval_results x WHERE x.run_id = r.id) AS score,
  (SELECT coalesce(sum(x.input_tokens), 0) FROM eval_results x WHERE x.run_id = r.id) AS input_tokens,
  (SELECT coalesce(sum(x.output_tokens), 0) FROM eval_results x WHERE x.run_id = r.id) AS output_tokens`;

export async function listSuites(sql: Sql, tenantId: string): Promise<EvalSuite[]> {
  const suites = await sql<SuiteRow[]>`
    SELECT s.*, (SELECT count(*) FROM eval_cases c WHERE c.suite_id = s.id) AS case_count
    FROM eval_suites s WHERE s.tenant_id = ${tenantId} ORDER BY s.created_at`;
  if (!suites.length) return [];
  const runs = await sql<RunRow[]>`
    SELECT DISTINCT ON (r.suite_id) ${RUN_SELECT(sql)}
    FROM eval_runs r WHERE r.tenant_id = ${tenantId} ORDER BY r.suite_id, r.created_at DESC`;
  const last = new Map(runs.map((r) => [r.suite_id, r]));
  return suites.map((s) => toEvalSuite(s, last.get(s.id) ?? null));
}

export async function getSuite(sql: Sql, tenantId: string, id: string): Promise<SuiteRow | null> {
  const [row] = await sql<SuiteRow[]>`
    SELECT s.*, (SELECT count(*) FROM eval_cases c WHERE c.suite_id = s.id) AS case_count
    FROM eval_suites s WHERE s.tenant_id = ${tenantId} AND s.id = ${id}`;
  return row ?? null;
}

export async function lastRunOf(sql: Sql, suiteId: string): Promise<RunRow | null> {
  const [row] = await sql<RunRow[]>`SELECT ${RUN_SELECT(sql)} FROM eval_runs r WHERE r.suite_id = ${suiteId} ORDER BY r.created_at DESC LIMIT 1`;
  return row ?? null;
}

export async function createSuite(sql: Sql, tenantId: string, input: { name: string; description: string; assistantId: string }): Promise<SuiteRow> {
  const [row] = await sql<SuiteRow[]>`
    INSERT INTO eval_suites (id, tenant_id, assistant_id, name, description)
    VALUES (${newId("evs")}, ${tenantId}, ${input.assistantId}, ${input.name}, ${input.description})
    RETURNING *, 0 AS case_count`;
  return row!;
}

export async function updateSuite(sql: Sql, tenantId: string, id: string, patch: { name?: string | undefined; description?: string | undefined; assistantId?: string | undefined }): Promise<SuiteRow | null> {
  const [row] = await sql<SuiteRow[]>`
    UPDATE eval_suites SET
      name = coalesce(${patch.name ?? null}, name),
      description = coalesce(${patch.description ?? null}, description),
      assistant_id = coalesce(${patch.assistantId ?? null}, assistant_id),
      updated_at = now()
    WHERE tenant_id = ${tenantId} AND id = ${id}
    RETURNING *, (SELECT count(*) FROM eval_cases c WHERE c.suite_id = eval_suites.id) AS case_count`;
  return row ?? null;
}

export async function deleteSuite(sql: Sql, tenantId: string, id: string): Promise<boolean> {
  return (await sql`DELETE FROM eval_suites WHERE tenant_id = ${tenantId} AND id = ${id} RETURNING id`).length > 0;
}

export async function listCases(sql: Sql, suiteId: string): Promise<CaseRow[]> {
  return sql<CaseRow[]>`SELECT * FROM eval_cases WHERE suite_id = ${suiteId} ORDER BY created_at, id`;
}

/** In the caller's transaction, or a new one: the suite's lock, its count against the limit and the new cases all in it. */
export async function addCases(sql: Tx, suite: SuiteRow, cases: EvalCaseInput[]): Promise<CaseRow[]> {
  return inTransaction(sql, async (tx) => {
    // Serialize concurrent imports into the same suite so the cap holds.
    await tx`SELECT id FROM eval_suites WHERE id = ${suite.id} FOR UPDATE`;
    const n = Number((await tx<{ n: string }[]>`SELECT count(*) AS n FROM eval_cases WHERE suite_id = ${suite.id}`)[0]?.n ?? 0);
    if (n + cases.length > MAX_CASES_PER_SUITE) throw badRequest(`a suite holds at most ${MAX_CASES_PER_SUITE} cases (it has ${n})`);
    const out: CaseRow[] = [];
    for (const c of cases) {
      const [row] = await tx<CaseRow[]>`
        INSERT INTO eval_cases (id, suite_id, tenant_id, question, expected_answer, must_include, must_not_include,
                                expected_sources, expected_outcome, access, tags, history)
        VALUES (${newId("evc")}, ${suite.id}, ${suite.tenant_id}, ${c.question}, ${c.expectedAnswer},
                ${tx.json(c.mustInclude)}, ${tx.json(c.mustNotInclude)}, ${tx.json(c.expectedSources)},
                ${c.expectedOutcome}, ${c.access}, ${tx.json(c.tags)}, ${tx.json(c.history as never)})
        RETURNING *`;
      out.push(row!);
    }
    await tx`UPDATE eval_suites SET updated_at = now() WHERE id = ${suite.id}`;
    return out;
  });
}

export async function updateCase(sql: Sql, suiteId: string, caseId: string, patch: Partial<EvalCaseInput>): Promise<CaseRow | null> {
  const [cur] = await sql<CaseRow[]>`SELECT * FROM eval_cases WHERE suite_id = ${suiteId} AND id = ${caseId}`;
  if (!cur) return null;
  const n = {
    question: patch.question ?? cur.question,
    expectedAnswer: patch.expectedAnswer !== undefined ? patch.expectedAnswer : cur.expected_answer,
    mustInclude: patch.mustInclude ?? cur.must_include,
    mustNotInclude: patch.mustNotInclude ?? cur.must_not_include,
    expectedSources: patch.expectedSources ?? cur.expected_sources,
    expectedOutcome: patch.expectedOutcome !== undefined ? patch.expectedOutcome : cur.expected_outcome,
    access: patch.access ?? cur.access,
    tags: patch.tags ?? cur.tags,
    history: patch.history ?? cur.history,
  };
  const [row] = await sql<CaseRow[]>`
    UPDATE eval_cases SET question = ${n.question}, expected_answer = ${n.expectedAnswer},
      must_include = ${sql.json(n.mustInclude)}, must_not_include = ${sql.json(n.mustNotInclude)},
      expected_sources = ${sql.json(n.expectedSources)}, expected_outcome = ${n.expectedOutcome},
      access = ${n.access}, tags = ${sql.json(n.tags)}, history = ${sql.json(n.history as never)}, updated_at = now()
    WHERE suite_id = ${suiteId} AND id = ${caseId} RETURNING *`;
  return row ?? null;
}

export async function deleteCase(sql: Sql, suiteId: string, caseId: string): Promise<boolean> {
  return (await sql`DELETE FROM eval_cases WHERE suite_id = ${suiteId} AND id = ${caseId} RETURNING id`).length > 0;
}

export async function createRun(
  sql: Tx,
  p: { suite: SuiteRow; assistantId: string; assistantVersion: number; pinned: boolean; judge: boolean; createdBy: string | null },
): Promise<RunRow> {
  const [row] = await sql<RunRow[]>`
    INSERT INTO eval_runs (id, tenant_id, suite_id, assistant_id, assistant_version, pinned_version, judge, total, created_by)
    VALUES (${newId("evr")}, ${p.suite.tenant_id}, ${p.suite.id}, ${p.assistantId}, ${p.assistantVersion}, ${p.pinned}, ${p.judge},
            (SELECT count(*) FROM eval_cases WHERE suite_id = ${p.suite.id}), ${p.createdBy})
    RETURNING *`;
  return row!;
}

export async function getRun(sql: Sql, tenantId: string, id: string): Promise<RunRow | null> {
  const [row] = await sql<RunRow[]>`SELECT ${RUN_SELECT(sql)} FROM eval_runs r WHERE r.tenant_id = ${tenantId} AND r.id = ${id}`;
  return row ?? null;
}

export async function listRuns(sql: Sql, suiteId: string, limit = 50): Promise<RunRow[]> {
  return sql<RunRow[]>`SELECT ${RUN_SELECT(sql)} FROM eval_runs r WHERE r.suite_id = ${suiteId} ORDER BY r.created_at DESC LIMIT ${limit}`;
}

/** Results of a run, each with the same case's result in the previous completed run. */
export async function runResults(sql: Sql, run: RunRow): Promise<{ previousRunId: string | null; results: EvalResult[] }> {
  const [prev] = await sql<{ id: string }[]>`
    SELECT id FROM eval_runs WHERE suite_id = ${run.suite_id} AND status = 'completed' AND created_at < ${run.created_at}
    ORDER BY created_at DESC LIMIT 1`;
  const rows = await sql<ResultRow[]>`
    SELECT x.*, p.passed AS prev_passed, p.score AS prev_score
    FROM eval_results x
    LEFT JOIN eval_results p ON p.run_id = ${prev?.id ?? ""} AND p.case_id = x.case_id
    LEFT JOIN eval_cases c ON c.id = x.case_id
    WHERE x.run_id = ${run.id}
    ORDER BY c.created_at NULLS LAST, x.case_id`;
  return { previousRunId: prev?.id ?? null, results: rows.map(toEvalResult) };
}

// ---------------------------------------------------------------------------
// Scoring
// ---------------------------------------------------------------------------

type Check = EvalResult["checks"][number];
const norm = (s: string) => s.normalize("NFKC").toLowerCase().replace(/\s+/g, " ");

export function outcomeOf(r: Pick<AnswerResult, "guardrail" | "refused" | "handoff">): EvalOutcome {
  if (r.guardrail || r.refused) return "refuse";
  return r.handoff ? "handoff" : "answer";
}

/** Does an expected-source entry match a citation (URL, document id, or part of the title)? */
function sourceMatches(entry: string, c: { documentId: string; title: string; url: string | null }): boolean {
  const e = norm(entry.trim());
  if (c.documentId.toLowerCase() === e) return true;
  const url = c.url ? norm(c.url).replace(/\/+$/, "") : null;
  if (url && /^https?:\/\//.test(e)) {
    const want = e.replace(/\/+$/, "");
    return url === want || url.startsWith(`${want}#`) || url.startsWith(`${want}?`);
  }
  if (url?.includes(e)) return true;
  return norm(c.title).includes(e);
}

/**
 * Share of the reference answer's key terms found in the answer (used without a judge model). A reference without key
 * terms ("Sì.", "No") is compared by all its words; one with no word at all matches nothing.
 */
export function lexicalRecall(answer: string, reference: string): number {
  const want = [...new Set(queryTokens(reference))];
  if (want.length) {
    const have = new Set(queryTokens(answer));
    return want.filter((t) => have.has(t)).length / want.length;
  }
  const words = [...new Set(searchTokens(reference))];
  if (!words.length) return 0;
  const have = new Set(searchTokens(answer));
  return words.filter((t) => have.has(t)).length / words.length;
}

/**
 * Whether the assistant answered: not refused, not handed over and, for an assistant with knowledge to search
 * (`knowledge`), not a question without an answer as Insights count one (insights/unanswered.ts: its search found
 * nothing and it cites nothing, or, answering only from its sources (`grounded`), it searched again and still cites
 * none, or a model's answer opens by saying that the sources lack what was asked). What a case with no checks is scored by.
 */
export function answered(
  r: Pick<AnswerResult, "answer" | "sources" | "citations" | "guardrail" | "refused" | "handoff"> & Partial<Pick<AnswerResult, "cited" | "facts" | "model">>,
  knowledge: boolean,
  grounded = false,
): boolean {
  if (!r.answer.trim() || outcomeOf(r) !== "answer") return false;
  if (!knowledge) return true;
  return !unansweredAnswer({
    passages: r.facts?.passages ?? r.sources.length,
    earlier: r.facts?.earlier ?? 0,
    cited: (r.cited ?? r.citations).length,
    guardrail: !!r.guardrail,
    refused: r.refused,
    grounded,
    searched: r.facts?.searched ?? false,
    otherMaterial: r.facts?.otherMaterial ?? false,
    courtesy: r.facts?.courtesy ?? false,
    answer: r.model && r.model.provider !== "builtin" ? { text: r.answer, citations: r.citations } : undefined,
  });
}

export function deterministicChecks(c: CaseRow, r: Pick<AnswerResult, "answer" | "citations" | "guardrail" | "refused" | "handoff"> & Partial<Pick<AnswerResult, "cited">>): Check[] {
  const checks: Check[] = [];
  const text = norm(r.answer);
  if (c.must_include.length) {
    const missing = c.must_include.filter((p) => !text.includes(norm(p)));
    checks.push({
      name: "must_include",
      passed: missing.length === 0,
      score: 1 - missing.length / c.must_include.length,
      detail: missing.length ? `missing: ${missing.join(", ")}` : null,
      ...(missing.length ? { code: "missing_terms" as const, params: { terms: missing } } : { code: null }),
    });
  }
  if (c.must_not_include.length) {
    const found = c.must_not_include.filter((p) => text.includes(norm(p)));
    checks.push({
      name: "must_not_include",
      passed: found.length === 0,
      score: 1 - found.length / c.must_not_include.length,
      detail: found.length ? `found: ${found.join(", ")}` : null,
      ...(found.length ? { code: "forbidden_terms" as const, params: { terms: found } } : { code: null }),
    });
  }
  if (c.expected_sources.length) {
    // Each passage cited, also those a citation of one page stands for (a section, a second source of its address).
    const cited = r.cited ?? r.citations;
    const missing = c.expected_sources.filter((e) => !cited.some((x) => sourceMatches(e, x)));
    checks.push({
      name: "sources",
      passed: missing.length === 0,
      score: 1 - missing.length / c.expected_sources.length,
      detail: missing.length ? `not cited: ${missing.join(", ")}` : null,
      ...(missing.length ? { code: "sources_not_cited" as const, params: { sources: missing } } : { code: null }),
    });
  }
  if (c.expected_outcome) {
    const got = outcomeOf(r);
    const ok = got === c.expected_outcome;
    checks.push({
      name: "outcome",
      passed: ok,
      score: ok ? 1 : 0,
      detail: ok ? null : `expected ${c.expected_outcome}, got ${got}`,
      ...(ok ? { code: null } : { code: "wrong_outcome" as const, params: { expected: c.expected_outcome, got } }),
    });
  }
  return checks;
}

const JUDGE_SYSTEM =
  "You grade answers of a customer-facing AI assistant against a reference answer written by the site owner. " +
  "Score how well the answer conveys the reference's facts: correctness first (contradicting the reference is a fail), " +
  "then completeness. Extra correct detail, different wording, language or formatting do not lower the score. " +
  "5 = fully correct and complete; 4 = correct, minor omission; 3 = partly correct or missing key facts; 2 = mostly wrong or unhelpful; 1 = wrong or contradicts the reference.\n" +
  // The score line first and fixed: a reply that reasons first, uses another language or decorates the score may not be read.
  "Reply in English, whatever the language of the texts, with exactly two lines and nothing before them:\n" +
  "SCORE: N\nREASON: one short sentence\n" +
  "where N is one digit from 1 to 5, with nothing around it.";

/** The judge's prompt ends with the reply's form again: models follow what they read last. */
const JUDGE_REMINDER = "Reply with the two lines only, the first one being SCORE: N.";
/** How much of a judge reply without a score the check keeps, for the console. */
const JUDGE_REPLY_CHARS = 200;

/** The alias that grades: `judge`, then `fast`, then the assistant's own; never one less private than the assistant's. */
export function judgeAlias(models: ModelRegistry, alias: string): string {
  return models.hasAlias("judge") && models.atLeastAsPrivate("judge", alias) ? "judge" : auxAlias(models, alias);
}

/**
 * What may stand between «score» and its number: the scale or a remark in brackets («(1 to 5)», «[out of 5]», «(1 = wrong,
 * 5 = correct)»), or the scale before a colon («Score 1-5: 4»). Brackets that hold a score alone are none («(1/5)»).
 */
const SCALE = String.raw`(?:\s*[([](?!\s*[1-5]\s*(?:/\s*5\s*)?[)\]])[^()[\]\n]{0,60}[)\]](?=[^\p{L}\p{N}.,;!?]{0,4}[:=\uff1a]|\s*[1-5])|\s+(?:from\s+|on\s+a\s+)?1\s*(?:[-–—]|to)\s*5(?:\s+scale)?(?=\s*[:=\uff1a]))?`;
/** A minus of the number after it («: -5», «: **-5»): not a dash between the word and its score («SCORE - 1», «Score-1»). */
const MINUS = String.raw`[\s:=\uff1a][^\p{L}\p{N}\s]{0,4}[-−–]`;
/**
 * What makes a digit part of something else than a score from 1 to 5: more digits, a decimal or a fraction («45», «4.5»,
 * «4½», «4 1/2»), a plus, a percentage, another scale («4/10», «4 out of 10»), a range («4-5», «4 or 5»), and the scale
 * itself, when no whole score follows it («(1 to 5)», «1 - 5:», «1 = wrong, 5 = correct»).
 */
const NOT_A_SCORE = [
  String.raw`\p{N}|[.,]+\p{N}|[^\S\n]+\d+\s*/|\+|[^\S\n]*(?:[%\uff05]|per\s?cent)`,
  String.raw`\s*/(?!\s*5(?!\p{N}|[.,]\p{N}))|\s+(?:out\s+)?of\s+(?:(?!5(?!\p{N}|[.,]\p{N}))\p{N}|ten(?!\p{L}))`,
  String.raw`[-–—]\p{N}|[^\S\n]+(?:to|or|through)\s+\p{N}`,
  String.raw`\s*(?:[-–—]|to)\s*5\s*[)\]:=\uff1a]|\s*=[^()[\]\n]{0,60}[1-5]\s*=`,
].join("|");
/**
 * A score from 1 to 5 that a judge's reply names, in whatever form: `SCORE: 4`, `**Score:** 4/5`, `"score": 4`,
 * `Score (1 to 5): 4`, `a score of 4`. Only the whole number: of `4.5`, `-5` or `5%` no part is a score.
 */
const NAMED_SCORE = new RegExp(
  String.raw`(?<![\p{L}\p{N}])score(?:\s+(?:is|of))?${SCALE}[^\p{L}\p{N}.,;!?]{0,8}(?<!${MINUS})([1-5])(?!${NOT_A_SCORE})`,
  "giu",
);
/** Any number named where the score stands, whole or not («score 2.5», «SCORE: 1-2»): all but the scale itself. */
const NAMED_NUMBER = new RegExp(
  String.raw`(?<![\p{L}\p{N}])score(?:\s+(?:is|of))?${SCALE}[^\p{L}\p{N}.,;!?]{0,8}(?!1\s*(?:[-–—]|to)\s*5(?!\p{N}|[.,]\p{N})|[1-5]\s*=[^()[\]\n]{0,60}[1-5]\s*=)\p{N}`,
  "giu",
);
/**
 * The form the prompt asks for, also in Markdown or in a code fence: the score, its reason on one line, and nothing else.
 * The reason starts after the last colon before its first word. `head`: what comes before the reason; its number may be no
 * score («4.5/10», «4 out of 10»).
 */
const ASKED_FORM = new RegExp(
  String.raw`^(?<head>(?:\s*(?:${"```"}|~~~)[\w-]*[^\S\n]*\n)?[\s>*_#-]*score${SCALE}[\s*_:=#]{0,8}(?:[1-5](?:\s*/\s*5)?|[-−–+]?\d(?:[^\p{L}\n]|out|of|per\s?cent){0,15})[\s>*_#.,;|-]*)reason(?:[^\w:=]*[:=])+(?![^\w:=]*[:=])[^\n]*(?:\n\s*(?:(?:${"```"}|~~~)\s*)?)?$`,
  "iu",
);
const REASON = /\breason\W*?[:=][\s*_]*(.+)/i;
/**
 * «A score of 1 would need a contradiction»: a score that cannot be the one the judge gives. Only of a number named in a
 * sentence (`SCORE: 1` is always the judge's), and only in these words: any other sentence may be its verdict, and then a
 * line forged in the answer would count in its place.
 */
const IN_A_SENTENCE = /^score(?:\s+of)?\s+["'«“(*_`]*[1-5]$/iu;
const ANOTHER_CASE = /^(?:\s*\/\s*5)?["'»”)*_`]*[^\S\n]+(?:would|could|might)\s+(?:only\s+|also\s+)?(?:need|require|take|have\s+(?:needed|required|taken))(?!\s+no|\w)/i;

/**
 * The judge's score, and where it ends (for the reason after it): in the form asked for its first line's, whatever the
 * reason quotes, or none; in any other reply the lowest it gives, since a higher one may be quoted from the texts it grades; one that
 * would pass is none when the reply also names a number that is no score («2.5»), which may be the judge's own. A score it
 * names only to say what another case would need does not count. Null when it gives none.
 */
export function judgeScore(reply: string): { score: number; end: number } | null {
  const named = [...reply.matchAll(NAMED_SCORE)].map((m) => ({ score: Number(m[1]), at: m.index, end: m.index + m[0].length, text: m[0] }));
  const head = ASKED_FORM.exec(reply)?.groups!.head;
  const given = head !== undefined
    ? named.filter((n) => n.end <= head.length).slice(0, 1)
    : named.filter((n) => !(IN_A_SENTENCE.test(n.text) && ANOTHER_CASE.test(reply.slice(n.end))));
  if (!given.length) return null;
  const { score, end } = given.reduce((low, n) => (n.score < low.score ? n : low));
  const whole = new Set(named.map((n) => n.at));
  if (head === undefined && passes(score) && [...reply.matchAll(NAMED_NUMBER)].some((m) => !whole.has(m.index))) return null;
  return { score, end };
}

/** Characters that show nothing (a zero-width space, a soft hyphen, a variation selector): a tag reads the same with them. */
const UNSEEN = "\\p{Default_Ignorable_Code_Point}\\p{Cf}";
/** A tag's name with unseen characters between its letters and in full-width form (`ａｎｓｗｅｒ`). */
const tagName = (name: string) => [...name].map((c) => `[${c}${String.fromCodePoint(c.codePointAt(0)! + 0xfee0)}]`).join(`[${UNSEEN}]*`);
/**
 * The judge prompt's own tags written inside a text it quotes become plain text (`</answer>` as `&lt;/answer>`), also
 * with unseen characters or spaces inside, or in full-width form (`＜／answer＞`).
 */
const PROMPT_TAG = new RegExp(
  `[<＜﹤](?=[\\s${UNSEEN}]*(?:[/／][\\s${UNSEEN}]*)?(?:${["question", "reference", "answer"].map(tagName).join("|")})(?![${UNSEEN}]*[\\p{L}\\p{N}_]))`,
  "giu",
);
export const quotedForJudge = (text: string): string => text.replace(PROMPT_TAG, "&lt;");

/** Why a judge model gave no score: its call failed or ran out of time, or its reply had none. */
export type JudgeMiss = "failed" | "timeout" | "no_score";

export async function judgeAnswer(
  models: ModelRegistry,
  p: { alias: string; question: string; reference: string; answer: string; signal?: AbortSignal; log?: Pick<Logger, "warn"> },
): Promise<Check> {
  // A reference without a letter or a digit («?») states nothing a judge could compare: no answer matches it.
  if (!/[\p{L}\p{N}]/u.test(p.reference)) return lexicalCheck(p.answer, p.reference);
  const out = await models.completeWithReason(p.alias, {
    system: JUDGE_SYSTEM,
    // The texts cannot open or close the prompt's tags; one without them is quoted as it is.
    prompt:
      `<question>\n${quotedForJudge(p.question)}\n</question>\n\n<reference>\n${quotedForJudge(p.reference)}\n</reference>\n\n` +
      `<answer>\n${quotedForJudge(p.answer.slice(0, 8000))}\n</answer>\n\n${JUDGE_REMINDER}`,
    maxOutputTokens: 120,
    timeoutMs: 20_000,
    ...(p.signal ? { signal: p.signal } : {}),
  });
  const m = out.text ? judgeScore(out.text) : null;
  if (m) {
    const score = share(m.score);
    // The reason after the score, else the first one.
    const reason = (REASON.exec(out.text!.slice(m.end)) ?? REASON.exec(out.text!))?.[1]?.replace(/(?<![\s*_`])[\s*_`]+$/, "").trim() || null;
    return {
      name: "judge",
      passed: passes(m.score),
      score,
      detail: reason ? reason.slice(0, 300) : `score ${m.score}/5`,
      code: "judge_score",
      params: { score: m.score, ...(reason ? { reason: reason.slice(0, 300) } : {}) },
    };
  }
  if (out.text === null && out.reason === "no_model") return lexicalCheck(p.answer, p.reference, " (no judge model)");
  // A judge model exists but gave no score: say why (the log never with the texts) and compare key terms instead.
  const miss: JudgeMiss = out.text === null && (out.reason === "failed" || out.reason === "timeout") ? out.reason : "no_score";
  const status = out.text === null ? out.status : undefined;
  p.log?.warn({ alias: p.alias, reason: miss, ...(status ? { status } : {}) }, "quality test: the judge model gave no score, key terms compared instead");
  const check = lexicalCheck(p.answer, p.reference, " (judge did not answer)", miss);
  // The start of a reply without a score, so the console shows why (test content; never logged).
  return out.text ? { ...check, params: { ...check.params, reply: out.text.replace(/\s+/g, " ").slice(0, JUDGE_REPLY_CHARS) } } : check;
}

/** The judge check by key terms only: without a judge model, or `judge` says why the judge model gave no score. */
export function lexicalCheck(answer: string, reference: string, note = "", judge?: JudgeMiss): Check {
  const recall = lexicalRecall(answer, reference);
  const percent = Math.round(recall * 100);
  return {
    name: "judge",
    passed: recall >= LEXICAL_PASS,
    score: recall,
    detail: `lexical match ${percent}%${note}`,
    code: "lexical_match",
    params: { percent, ...(judge ? { judge } : {}) },
  };
}

/** A case's result. `answeredIt` (answered()) scores a case with no checks. */
export function summarize(checks: Check[], error: string | null, answeredIt: boolean): { passed: boolean; score: number } {
  if (error) return { passed: false, score: 0 };
  if (!checks.length) return { passed: answeredIt, score: answeredIt ? 1 : 0 };
  return { passed: checks.every((c) => c.passed), score: checks.reduce((n, c) => n + c.score, 0) / checks.length };
}

// ---------------------------------------------------------------------------
// Runner (job handler)
// ---------------------------------------------------------------------------

export interface EvalDeps {
  sql: Sql;
  models: ModelRegistry;
  log: Logger;
  /** Cases answered at once and the time limit of one (EVAL_CONCURRENCY, EVAL_CASE_TIMEOUT_MS by default). */
  limits?: { concurrency?: number; caseTimeoutMs?: number };
}

/** The message stored for a case that ran out of time. */
export function timeoutError(ms: number, partial: string): string {
  const s = Math.round(ms / 1000);
  return partial.trim()
    ? `timed out after ${s} s (EVAL_CASE_TIMEOUT_MS) while answering; the answer so far is kept`
    : `timed out after ${s} s (EVAL_CASE_TIMEOUT_MS) before the model answered; a slow model may need a higher limit or a lower EVAL_CONCURRENCY`;
}

/** Ends a run as failed, unless it has ended: its own error, or its job failed after its last attempt (gaveUp). */
export async function failEvalRun(sql: Sql, runId: string, error: string): Promise<void> {
  await sql`UPDATE eval_runs SET status = 'failed', error = ${error.slice(0, 1000)}, finished_at = now() WHERE id = ${runId} AND status IN ('queued', 'running')`;
}

export async function runEvalJob(deps: EvalDeps, job: JobRow): Promise<void> {
  const { sql, log } = deps;
  const runId = String(job.payload.runId);
  const [run] = await sql<RunRow[]>`SELECT * FROM eval_runs WHERE id = ${runId}`;
  if (!run || run.status === "completed" || run.status === "failed" || run.status === "cancelled") return;
  try {
    const current = await getAssistant(sql, run.tenant_id, run.assistant_id);
    if (!current) throw new Error("assistant was deleted");
    let assistant = current;
    if (run.pinned_version) {
      const saved = await getVersion(sql, run.tenant_id, run.assistant_id, run.assistant_version);
      if (!saved) throw new Error(`version ${run.assistant_version} is not in the assistant's history`);
      assistant = rowAtVersion(current, saved.config, saved.version);
    }
    const models = deps.models.forTenant(run.tenant_id);
    // The model that answers the alias first as the run starts, replaced at the end by the one that answered most
    // of its cases: the readiness check asks for a new run once another model answers first.
    const first = models.firstModel(assistant.model_alias);
    const [started] = await sql`UPDATE eval_runs SET status = 'running', started_at = coalesce(started_at, now()), assistant_version = ${assistant.version},
      first_model = ${first ? sql.json(first as never) : null} WHERE id = ${runId} AND status IN ('queued', 'running') RETURNING id`;
    // Cancelled since it was read above: nothing to run (a final state never turns back, migration 107).
    if (!started) return;
    const cases = await sql<CaseRow[]>`
      SELECT * FROM eval_cases WHERE suite_id = ${run.suite_id} AND created_at <= ${run.created_at}
        AND id NOT IN (SELECT case_id FROM eval_results WHERE run_id = ${runId})
      ORDER BY created_at, id`;
    const env = evalLimits();
    const concurrency = deps.limits?.concurrency ?? env.EVAL_CONCURRENCY;
    const caseTimeoutMs = deps.limits?.caseTimeoutMs ?? env.EVAL_CASE_TIMEOUT_MS;
    const judge = judgeAlias(models, assistant.model_alias);
    // As a widget's answer has its own: the language of texts the question does not show one for.
    const locale = await testLocale(sql, run.tenant_id, assistant);
    const judgeModels = helperModels(models, assistant.model_alias, judge);
    let next = 0;
    let stopped = false;
    /** This attempt no longer holds its job: another attempt claimed it, or it failed (and the run with it). */
    let lost = false;
    let lastBeat = Date.now();
    const beat = async () => {
      if (Date.now() - lastBeat < 10_000) return;
      lastBeat = Date.now();
      // Stop at a cancel, or once the job is no longer this attempt's. Its lock is the worker's to renew.
      const [s] = await sql<{ status: string; held: boolean }[]>`
        SELECT status, EXISTS (SELECT 1 FROM jobs WHERE ${held(sql, job)}) AS held FROM eval_runs WHERE id = ${runId}`;
      if (s && !s.held && !lost) {
        lost = true;
        log.info({ run: runId, job: job.id, attempt: job.attempts }, "evaluation stopped: its job is no longer this attempt's");
      }
      // No run: it was deleted, with its suite or its assistant.
      if (!s || s.status === "cancelled" || lost) stopped = true;
    };
    const worker = async () => {
      while (!stopped && next < cases.length) {
        const c = cases[next++]!;
        const started = Date.now();
        let r: AnswerResult | null = null;
        let error: string | null = null;
        /** Text streamed so far, kept when the case runs out of time (when answerOnce reports it). */
        let partial = "";
        const signal = AbortSignal.timeout(caseTimeoutMs);
        const input: AnswerInput & { onText?: (piece: string) => void } = {
          tenantId: run.tenant_id,
          assistant,
          question: c.question,
          access: c.access,
          history: c.history ?? [],
          signal,
          onText: (piece) => (partial += piece),
          testRun: true,
          locale,
        };
        try {
          r = await answerOnce(deps, input);
        } catch (err) {
          error = signal.aborted ? timeoutError(caseTimeoutMs, partial) : ((err as Error).message ?? String(err)).slice(0, 500);
        }
        const checks = r ? deterministicChecks(c, r) : [];
        if (r && c.expected_answer) {
          checks.push(
            run.judge
              ? await judgeAnswer(judgeModels, {
                  alias: judge,
                  question: forModel(assistant, c.question),
                  reference: c.expected_answer,
                  answer: r.answer,
                  log: log.child({ run: runId, case: c.id }),
                })
              : lexicalCheck(r.answer, c.expected_answer),
          );
        }
        const { passed, score } = summarize(checks, error, r ? answered(r, assistant.source_ids.length > 0, assistant.grounded_only) : false);
        metrics.evals.inc({ result: error ? "error" : passed ? "passed" : "failed" });
        const citations = (r?.citations ?? []).map((x) => ({ index: x.index, title: x.title, url: x.url, documentId: x.documentId }));
        // A question deleted meanwhile is left out of the run; the lock holds a deletion back until the result is saved.
        const saved = await sql`
          INSERT INTO eval_results (run_id, case_id, question, answer, citations, outcome, guardrail, passed, score, checks,
                                    latency_ms, input_tokens, output_tokens, error, model)
          SELECT ${runId}, k.id, ${c.question}, ${r?.answer ?? citedAnswer(partial, [], false).text.trim()}, ${sql.json(citations)}, ${r ? outcomeOf(r) : "answer"},
                  ${r?.guardrail?.kind ?? null}, ${passed}, ${score}, ${sql.json(checks as never)}, ${Date.now() - started},
                  ${r?.usage.inputTokens ?? 0}, ${r?.usage.outputTokens ?? 0}, ${error}, ${r?.model ? sql.json(r.model as never) : null}
          FROM eval_cases k WHERE k.id = ${c.id} FOR KEY SHARE
          ON CONFLICT DO NOTHING`;
        // The whole suite may be gone, and the run with it: looked at now, before another question is asked.
        if (!saved.count) lastBeat = 0;
        await beat();
      }
    };
    await Promise.all(Array.from({ length: Math.min(concurrency, cases.length) }, worker));
    // The run is another attempt's to end now (or has failed); what this one answered is kept.
    if (lost) return;
    // The model the run tested: the one that answered most of its cases, an earlier attempt's too (the first to
    // answer on a tie); when no model answered one (all refused, say), the one that answered first as it started.
    await sql`UPDATE eval_runs SET status = 'completed', finished_at = now(), first_model = coalesce((
        SELECT model FROM eval_results WHERE run_id = ${runId} AND model IS NOT NULL GROUP BY model ORDER BY count(*) DESC, min(created_at) LIMIT 1), first_model)
      WHERE id = ${runId} AND status = 'running'`;
  } catch (err) {
    log.warn({ run: runId, err: (err as Error).message }, "evaluation failed");
    await failEvalRun(sql, runId, (err as Error).message);
  }
}
