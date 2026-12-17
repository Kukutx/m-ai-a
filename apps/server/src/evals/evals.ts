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
import type { EvalCase, EvalCaseInput, EvalOutcome, EvalResult, EvalRun, EvalSuite, GuardrailKind, KnowledgeCheck } from "@m-ai-a/protocol";
import type { Logger } from "pino";
import type { Sql } from "../db/pool.js";
import { getAssistant, inTransaction } from "../db/store.js";
import { held, type JobRow } from "../knowledge/jobs.js";
import { queryTokens, searchTokens } from "../knowledge/tokenize.js";
import { badRequest, refuseOlderRevision } from "../lib/errors.js";
import { newId } from "../lib/ids.js";
import { metrics } from "../lib/metrics.js";
import { iso, isoOrNull } from "../lib/time.js";
import type { ModelRegistry } from "../models/registry.js";
import { getVersion, rowAtVersion } from "../assistants/versions.js";
import { auxAlias, helperModels } from "../runs/assist.js";
import { answerOnce, testLocale, type AnswerInput, type AnswerResult } from "../runs/answer.js";
import { forModel } from "../runs/visitorText.js";
import { citedAnswer } from "../runs/prompt.js";
import { evalLimits } from "../config.js";
import { consistencyCheck } from "./consistency.js";
import { knowledgeCheck } from "./knowledgeCheck.js";

type Tx = Sql | import("postgres").TransactionSql<{}>;

export const MAX_CASES_PER_SUITE = 500;
/** A judged answer passes at 4 of 5. */
const JUDGE_PASS = 0.75;
export const LEXICAL_PASS = 0.6;

// ---------------------------------------------------------------------------
// Rows and mappers
// ---------------------------------------------------------------------------

export interface SuiteRow {
  id: string;
  tenant_id: string;
  assistant_id: string;
  name: string;
  description: string;
  /** 085: `weekly` or null; absent on rows read by older code paths. */
  schedule?: "weekly" | null;
  model_check?: boolean;
  revision?: number;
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
  /** 085: tools the answer must call ([] = not checked). */
  expected_tools: string[];
  revision?: number;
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
  /** 085 */
  trigger?: "manual" | "schedule";
  repeat?: boolean;
  knowledge_check?: boolean;
  knowledge?: KnowledgeCheck | null;
  created_at: Date;
  started_at: Date | null;
  finished_at: Date | null;
  completed?: string;
  passed?: string;
  score?: number | null;
  input_tokens?: string;
  output_tokens?: string;
}

export interface ResultRow {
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
  /** 085; null on older results. */
  tools?: EvalResult["tools"];
  sources?: EvalResult["sources"];
  guardrail_detail?: string | null;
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
  expectedTools: (r.expected_tools ?? []) as EvalCase["expectedTools"],
  revision: r.revision ?? 0,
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
  trigger: r.trigger ?? "manual",
  repeat: r.repeat ?? false,
  knowledgeCheck: r.knowledge_check ?? false,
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
  schedule: r.schedule ?? null,
  modelCheck: r.model_check ?? false,
  revision: r.revision ?? 0,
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
  tools: r.tools ?? null,
  sources: r.sources ?? null,
  guardrailDetail: r.guardrail_detail ?? null,
});

// ---------------------------------------------------------------------------
// Store
// ---------------------------------------------------------------------------

/** Run columns with aggregates over its results. */
const RUN_SELECT = (sql: Sql) => sql`
  r.*,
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

export async function createSuite(
  sql: Sql,
  tenantId: string,
  input: { name: string; description: string; assistantId: string; schedule?: "weekly" | null | undefined; modelCheck?: boolean | undefined },
): Promise<SuiteRow> {
  const [row] = await sql<SuiteRow[]>`
    INSERT INTO eval_suites (id, tenant_id, assistant_id, name, description, schedule, model_check)
    VALUES (${newId("evs")}, ${tenantId}, ${input.assistantId}, ${input.name}, ${input.description}, ${input.schedule ?? null}, ${input.modelCheck ?? false})
    RETURNING *, 0 AS case_count`;
  return row!;
}

export interface SuitePatch {
  name?: string | undefined;
  description?: string | undefined;
  assistantId?: string | undefined;
  schedule?: "weekly" | null | undefined;
  modelCheck?: boolean | undefined;
  /** The revision the change was made from: refused (409 `changed`) when the suite was saved since. */
  revision?: number | undefined;
}

/** Under the suite's row lock: the revision is compared with the one stored, and every save raises it. */
export async function updateSuite(sql: Sql, tenantId: string, id: string, patch: SuitePatch): Promise<SuiteRow | null> {
  return sql.begin(async (tx) => {
    const [cur] = await tx<SuiteRow[]>`SELECT revision FROM eval_suites WHERE tenant_id = ${tenantId} AND id = ${id} FOR NO KEY UPDATE`;
    if (!cur) return null;
    refuseOlderRevision("evaluation suite", patch.revision, cur.revision ?? 0);
    const [row] = await tx<SuiteRow[]>`
      UPDATE eval_suites SET
        name = coalesce(${patch.name ?? null}, name),
        description = coalesce(${patch.description ?? null}, description),
        assistant_id = coalesce(${patch.assistantId ?? null}, assistant_id),
        schedule = ${patch.schedule === undefined ? tx`schedule` : patch.schedule},
        model_check = coalesce(${patch.modelCheck ?? null}, model_check),
        revision = revision + 1,
        updated_at = now()
      WHERE tenant_id = ${tenantId} AND id = ${id}
      RETURNING *, (SELECT count(*) FROM eval_cases c WHERE c.suite_id = eval_suites.id) AS case_count`;
    return row ?? null;
  });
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
                                expected_sources, expected_outcome, access, tags, history, expected_tools)
        VALUES (${newId("evc")}, ${suite.id}, ${suite.tenant_id}, ${c.question}, ${c.expectedAnswer},
                ${tx.json(c.mustInclude)}, ${tx.json(c.mustNotInclude)}, ${tx.json(c.expectedSources)},
                ${c.expectedOutcome}, ${c.access}, ${tx.json(c.tags)}, ${tx.json(c.history as never)}, ${tx.json(c.expectedTools ?? [])})
        RETURNING *`;
      out.push(row!);
    }
    await tx`UPDATE eval_suites SET updated_at = now() WHERE id = ${suite.id}`;
    return out;
  });
}

/**
 * Saves a change to a case. Read and written in one transaction under the case's row lock, so two saves of the same
 * case at once both keep what they change (the second reads the first's save instead of writing over it with what it
 * read before), and one made from an older read is refused (`revision`, 409 `changed`). NO KEY UPDATE: the case's key
 * does not change, so the results that reference it are not held up.
 */
export async function updateCase(sql: Sql, suiteId: string, caseId: string, patch: Partial<EvalCaseInput> & { revision?: number | undefined }): Promise<CaseRow | null> {
  return sql.begin(async (tx) => {
    const [cur] = await tx<CaseRow[]>`SELECT * FROM eval_cases WHERE suite_id = ${suiteId} AND id = ${caseId} FOR NO KEY UPDATE`;
    if (!cur) return null;
    refuseOlderRevision("case", patch.revision, cur.revision ?? 0);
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
      expectedTools: patch.expectedTools ?? cur.expected_tools ?? [],
    };
    const [row] = await tx<CaseRow[]>`
      UPDATE eval_cases SET question = ${n.question}, expected_answer = ${n.expectedAnswer},
        must_include = ${tx.json(n.mustInclude)}, must_not_include = ${tx.json(n.mustNotInclude)},
        expected_sources = ${tx.json(n.expectedSources)}, expected_outcome = ${n.expectedOutcome},
        access = ${n.access}, tags = ${tx.json(n.tags)}, history = ${tx.json(n.history as never)},
        expected_tools = ${tx.json(n.expectedTools)}, revision = revision + 1, updated_at = now()
      WHERE suite_id = ${suiteId} AND id = ${caseId} RETURNING *`;
    return row ?? null;
  });
}

export async function deleteCase(sql: Sql, suiteId: string, caseId: string): Promise<boolean> {
  return (await sql`DELETE FROM eval_cases WHERE suite_id = ${suiteId} AND id = ${caseId} RETURNING id`).length > 0;
}

export async function createRun(
  sql: Tx,
  p: {
    suite: SuiteRow;
    assistantId: string;
    assistantVersion: number;
    pinned: boolean;
    judge: boolean;
    createdBy: string | null;
    /** 1.0.55 */
    trigger?: "manual" | "schedule";
    repeat?: boolean;
    knowledgeCheck?: boolean;
  },
): Promise<RunRow> {
  const [row] = await sql<RunRow[]>`
    INSERT INTO eval_runs (id, tenant_id, suite_id, assistant_id, assistant_version, pinned_version, judge, total, created_by,
                           trigger, repeat, knowledge_check)
    VALUES (${newId("evr")}, ${p.suite.tenant_id}, ${p.suite.id}, ${p.assistantId}, ${p.assistantVersion}, ${p.pinned}, ${p.judge},
            (SELECT count(*) FROM eval_cases WHERE suite_id = ${p.suite.id}), ${p.createdBy},
            ${p.trigger ?? "manual"}, ${p.repeat ?? false}, ${p.knowledgeCheck ?? false})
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
export async function runResults(sql: Sql, run: RunRow): Promise<{ previousRunId: string | null; results: EvalResult[]; knowledge: KnowledgeCheck | null }> {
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
  return { previousRunId: prev?.id ?? null, results: rows.map(toEvalResult), knowledge: run.knowledge ?? null };
}

// ---------------------------------------------------------------------------
// Scoring
// ---------------------------------------------------------------------------

type Check = EvalResult["checks"][number];
export const norm = (s: string) => s.normalize("NFKC").toLowerCase().replace(/\s+/g, " ");

export function outcomeOf(r: Pick<AnswerResult, "guardrail" | "refused" | "handoff">): EvalOutcome {
  if (r.guardrail || r.refused) return "refuse";
  return r.handoff ? "handoff" : "answer";
}

/** Does an expected-source entry match a citation (URL, document id, or part of the title)? */
export function sourceMatches(entry: string, c: { documentId: string; title: string; url: string | null }): boolean {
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
 * (`knowledge`), not a question without an answer as Insights count one (its search found nothing and it cites
 * nothing). What a case with no checks is scored by.
 */
export function answered(
  r: Pick<AnswerResult, "answer" | "sources" | "citations" | "guardrail" | "refused" | "handoff"> & Partial<Pick<AnswerResult, "cited">>,
  knowledge: boolean,
): boolean {
  if (!r.answer.trim() || outcomeOf(r) !== "answer") return false;
  return !knowledge || r.sources.length > 0 || (r.cited ?? r.citations).length > 0;
}

export function deterministicChecks(
  c: Pick<CaseRow, "must_include" | "must_not_include" | "expected_sources" | "expected_outcome"> & Partial<Pick<CaseRow, "expected_tools">>,
  r: Pick<AnswerResult, "answer" | "citations" | "guardrail" | "refused" | "handoff"> & Partial<Pick<AnswerResult, "cited" | "tools">>,
): Check[] {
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
  const tools = c.expected_tools ?? [];
  if (tools.length) {
    // Each expected tool called at least once; those the test did not offer are named apart (the assistant lacks what they need).
    const calls = r.tools?.calls ?? [];
    const missing = tools.filter((t) => !calls.some((x) => x.name === t));
    const notOffered = missing.filter((t) => !(r.tools?.offered ?? []).includes(t));
    checks.push({
      name: "tools",
      passed: missing.length === 0,
      score: 1 - missing.length / tools.length,
      detail: missing.length ? `not called: ${missing.join(", ")}${notOffered.length ? ` (not offered: ${notOffered.join(", ")})` : ""}` : null,
      ...(missing.length ? { code: "tools_not_called" as const, params: { tools: missing, notOffered } } : { code: null }),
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

/** A score, also in Markdown or out of 5: `SCORE: 4`, `**Score:** 4`, `Score = 4/5`. */
const SCORE = /\bscore[\s*_:=#]{0,8}([1-5])(?:\s*\/\s*5(?!\d))?(?!\d|\s*\/)/gi;
/** A score line: one that starts with the score, after Markdown's marks (`**`, `#`, `-`, `>`). */
const SCORE_LINE = /^[\s>*_#-]*score[\s*_:=#]{0,8}([1-5])(?:\s*\/\s*5(?!\d))?(?!\d|\s*\/)/i;
const REASON = /\breason\W*?[:=][\s*_]*(.+)/i;

/**
 * The judge's score, from its final score line; in a reply without one, the last score it names. `end`: where the score
 * line (or the score) ends, for the reason after it. Null when the reply names no score.
 */
export function judgeScore(reply: string): { score: number; end: number } | null {
  let found: { score: number; end: number } | null = null;
  let at = 0;
  for (const line of reply.split("\n")) {
    const m = SCORE_LINE.exec(line);
    if (m) found = { score: Number(m[1]), end: at + m[0].length };
    at += line.length + 1;
  }
  if (found) return found;
  for (const m of reply.matchAll(SCORE)) found = { score: Number(m[1]), end: m.index + m[0].length };
  return found;
}

/** The judge prompt's own tags written inside a text it quotes become plain text (`</answer>` as `&lt;/answer>`). */
const PROMPT_TAG = /<(?=\s*\/?\s*(?:question|reference|answer)\b)/gi;
export const quotedForJudge = (text: string): string => text.replace(PROMPT_TAG, "&lt;");

/** Why a judge model gave no score: its call failed or ran out of time, or its reply had none. */
export type JudgeMiss = "failed" | "timeout" | "no_score";

export async function judgeAnswer(
  models: ModelRegistry,
  p: { alias: string; question: string; reference: string; answer: string; signal?: AbortSignal; log?: Pick<Logger, "warn"> },
): Promise<Check> {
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
    const score = (m.score - 1) / 4;
    // The reason after the score line, else the first one.
    const reason = (REASON.exec(out.text!.slice(m.end)) ?? REASON.exec(out.text!))?.[1]?.replace(/[\s*_]+$/, "").trim() || null;
    return {
      name: "judge",
      passed: score >= JUDGE_PASS,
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

/** The documents of the passages an answer was given or found, one each, in their order. */
export function resultSources(sources: AnswerResult["sources"]): NonNullable<EvalResult["sources"]> {
  const seen = new Set<string>();
  const out: NonNullable<EvalResult["sources"]> = [];
  for (const x of sources) {
    if (seen.has(x.documentId)) continue;
    seen.add(x.documentId);
    out.push({ documentId: x.documentId, title: x.title, url: x.url });
  }
  return out;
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
    await sql`UPDATE eval_runs SET status = 'running', started_at = coalesce(started_at, now()), assistant_version = ${assistant.version},
      first_model = ${first ? sql.json(first as never) : null} WHERE id = ${runId}`;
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
      if (s?.status === "cancelled" || lost) stopped = true;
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
        // Same question, same answer: asked again on its own, as a visitor asking it later would; the two compared.
        let again: AnswerResult | null = null;
        if (r && run.repeat && !stopped) {
          const second = AbortSignal.timeout(caseTimeoutMs);
          try {
            again = await answerOnce(deps, { ...input, signal: second, onText: () => {} });
            checks.push(consistencyCheck(r, again));
          } catch (err) {
            const why = second.aborted ? timeoutError(caseTimeoutMs, "") : ((err as Error).message ?? String(err)).slice(0, 500);
            checks.push({ name: "consistency", passed: false, score: 0, detail: `the second answer failed: ${why}`, code: "second_failed", params: { error: why } });
          }
        }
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
        const { passed, score } = summarize(checks, error, r ? answered(r, assistant.source_ids.length > 0) : false);
        metrics.evals.inc({ result: error ? "error" : passed ? "passed" : "failed" });
        const citations = (r?.citations ?? []).map((x) => ({ index: x.index, title: x.title, url: x.url, documentId: x.documentId }));
        const tokens = (k: "inputTokens" | "outputTokens") => (r?.usage[k] ?? 0) + (again?.usage[k] ?? 0);
        await sql`
          INSERT INTO eval_results (run_id, case_id, question, answer, citations, outcome, guardrail, passed, score, checks,
                                    latency_ms, input_tokens, output_tokens, error, model, tools, sources, guardrail_detail)
          VALUES (${runId}, ${c.id}, ${c.question}, ${r?.answer ?? citedAnswer(partial, [], false).text.trim()}, ${sql.json(citations)}, ${r ? outcomeOf(r) : "answer"},
                  ${r?.guardrail?.kind ?? null}, ${passed}, ${score}, ${sql.json(checks as never)}, ${Date.now() - started},
                  ${tokens("inputTokens")}, ${tokens("outputTokens")}, ${error}, ${r?.model ? sql.json(r.model as never) : null},
                  ${r ? sql.json(r.tools as never) : null}, ${r ? sql.json(resultSources(r.sources) as never) : null}, ${r?.guardrail?.detail?.slice(0, 300) ?? null})
          ON CONFLICT DO NOTHING`;
        await beat();
      }
    };
    await Promise.all(Array.from({ length: Math.min(concurrency, cases.length) }, worker));
    // The run is another attempt's to end now (or has failed); what this one answered is kept.
    if (lost) return;
    if (run.knowledge_check && !stopped) {
      // The assistant's knowledge as it is at the end of the run; a check that fails leaves the run's results as they are.
      const [suite] = await sql<{ model_check: boolean }[]>`SELECT model_check FROM eval_suites WHERE id = ${run.suite_id}`;
      try {
        const report = await knowledgeCheck({ sql, models, log }, { tenantId: run.tenant_id, assistant, modelCheck: suite?.model_check ?? false });
        await sql`UPDATE eval_runs SET knowledge = ${sql.json(report as never)} WHERE id = ${runId} AND status = 'running'`;
      } catch (err) {
        log.warn({ run: runId, err: (err as Error).message }, "quality test: the knowledge check failed");
      }
    }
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
