/** Evaluation suites: questions with expectations, run against an assistant to score answers and catch regressions. */
import type { Context, Hono } from "hono";
import {
  EvalCase,
  EvalCaseList,
  EvalCasePatch,
  EvalCasesInput,
  EvalCaseTry,
  EvalCaseTryInput,
  EvalGenerated,
  EvalGenerateInput,
  EvalRun,
  EvalRunDetail,
  EvalRunInput,
  EvalRunList,
  EvalSuggestion,
  EvalSuite,
  EvalSuiteInput,
  EvalSuiteList,
  EvalSuitePatch,
} from "@m-ai-a/protocol";
import { validateAssistantRefs } from "../../assistants/refs.js";
import { getVersion } from "../../assistants/versions.js";
import { getAssistant } from "../../db/store.js";
import {
  addCases,
  createSuite,
  deleteCase,
  deleteSuite,
  getRun,
  getSuite,
  lastRunOf,
  listCases,
  listRuns,
  listSuites,
  runResults,
  toEvalCase,
  toEvalRun,
  toEvalSuite,
  updateCase,
  updateSuite,
  type CaseRow,
  type ResultRow,
  type SuiteRow,
} from "../../evals/evals.js";
import { generateQuestions } from "../../evals/generate.js";
import { startRun } from "../../evals/start.js";
import { suggestFix } from "../../evals/suggest.js";
import { draftAssistant, tryCase } from "../../evals/tryCase.js";
import { badRequest, conflictBecause, notFound } from "../../lib/errors.js";
import { redactPii } from "../../lib/pii.js";
import { param, REVISION_CHECK, route } from "../define.js";
import type { AppEnv, Services } from "../env.js";

export function evalRoutes(app: Hono<AppEnv>, s: Services): void {
  const { sql } = s;
  const T = "Admin: evaluations";
  const tid = (c: Context<AppEnv>) => c.get("tenantId");

  async function suiteOr404(c: Context<AppEnv>): Promise<SuiteRow> {
    const suite = await getSuite(sql, tid(c), param(c, "id"));
    if (!suite) throw notFound("evaluation suite");
    return suite;
  }
  async function assistantOr400(c: Context<AppEnv>, id: string) {
    const a = await getAssistant(sql, tid(c), id);
    if (!a) throw badRequest(`assistant ${id} not found`);
    return a;
  }

  route(app, { method: "get", path: "/v1/admin/evals", tag: T, summary: "List evaluation suites", auth: "admin", response: { status: 200, schema: EvalSuiteList } },
    async (c) => c.json({ items: await listSuites(sql, tid(c)) }));

  route(app, {
      method: "post", path: "/v1/admin/evals", tag: T, summary: "Create an evaluation suite",
      description:
        "A suite belongs to an assistant. Add cases, then start a run to score the assistant's answers. " +
        "`schedule: weekly` runs it by itself every 7 days with the knowledge check (uses model tokens; off by default).",
      auth: "admin", body: EvalSuiteInput, response: { status: 201, schema: EvalSuite },
    },
    async (c, { body }) => {
      await assistantOr400(c, body.assistantId);
      return c.json(toEvalSuite(await createSuite(sql, tid(c), body), null), 201);
    });

  route(app, { method: "get", path: "/v1/admin/evals/{id}", tag: T, summary: "Get an evaluation suite", auth: "admin", response: { status: 200, schema: EvalSuite } },
    async (c) => {
      const suite = await suiteOr404(c);
      return c.json(toEvalSuite(suite, await lastRunOf(sql, suite.id)));
    });

  route(app, {
      method: "patch", path: "/v1/admin/evals/{id}", tag: T, summary: "Update an evaluation suite",
      description: REVISION_CHECK, auth: "admin", body: EvalSuitePatch, response: { status: 200, schema: EvalSuite },
    },
    async (c, { body }) => {
      if (body.assistantId) await assistantOr400(c, body.assistantId);
      const suite = await updateSuite(sql, tid(c), param(c, "id"), body);
      if (!suite) throw notFound("evaluation suite");
      return c.json(toEvalSuite(suite, await lastRunOf(sql, suite.id)));
    });

  route(app, { method: "delete", path: "/v1/admin/evals/{id}", tag: T, summary: "Delete an evaluation suite with its cases and runs", auth: "admin", response: { status: 204 } },
    async (c) => {
      if (!(await deleteSuite(sql, tid(c), param(c, "id")))) throw notFound("evaluation suite");
      return c.body(null, 204);
    });

  // ------------------------------------------------------------------ cases
  route(app, { method: "get", path: "/v1/admin/evals/{id}/cases", tag: T, summary: "List the cases of a suite", auth: "admin", response: { status: 200, schema: EvalCaseList } },
    async (c) => {
      const suite = await suiteOr404(c);
      return c.json({ items: (await listCases(sql, suite.id)).map(toEvalCase) });
    });

  route(app, {
      method: "post", path: "/v1/admin/evals/{id}/cases", tag: T, summary: "Add cases (one or an import of up to 500)",
      auth: "admin", body: EvalCasesInput, response: { status: 201, schema: EvalCaseList },
    },
    async (c, { body }) => {
      const suite = await suiteOr404(c);
      // Questions copied from visitors are masked: roles that only read configuration see the cases.
      const cases = body.cases.map(({ fromVisitor, ...k }) => (fromVisitor ? { ...k, question: redactPii(k.question) } : k));
      return c.json({ items: (await addCases(sql, suite, cases)).map(toEvalCase) }, 201);
    });

  route(app, {
      method: "patch", path: "/v1/admin/evals/{id}/cases/{caseId}", tag: T, summary: "Update a case",
      description: `${REVISION_CHECK} Two saves of the same case at once both keep what they change.`,
      auth: "admin", body: EvalCasePatch, response: { status: 200, schema: EvalCase },
    },
    async (c, { body }) => {
      const suite = await suiteOr404(c);
      const row = await updateCase(sql, suite.id, param(c, "caseId"), body);
      if (!row) throw notFound("case");
      return c.json(toEvalCase(row));
    });

  route(app, { method: "delete", path: "/v1/admin/evals/{id}/cases/{caseId}", tag: T, summary: "Delete a case", auth: "admin", response: { status: 204 } },
    async (c) => {
      const suite = await suiteOr404(c);
      if (!(await deleteCase(sql, suite.id, param(c, "caseId")))) throw notFound("case");
      return c.body(null, 204);
    });

  // ------------------------------------------------------------------ runs
  route(app, {
      method: "post", path: "/v1/admin/evals/{id}/runs", tag: T, summary: "Run the suite",
      description:
        "Answers every case in the background (no conversations are created and no actions, MCP or page tools run; a handoff is only recorded), " +
        "then scores it. Pass `version` to evaluate a saved version from the assistant's history, or another `assistantId` to compare a different assistant on the same cases. " +
        "`repeat` asks each case twice and compares the two answers (twice the tokens); `knowledgeCheck` adds the run's `knowledge` report, and runs alone on a suite without cases. " +
        "One run of a suite at a time: 409 `already_running`. Uses model tokens.",
      auth: "admin", body: EvalRunInput, response: { status: 202, schema: EvalRun },
    },
    async (c, { body }) => {
      const suite = await suiteOr404(c);
      if (!Number(suite.case_count) && !body.knowledgeCheck) throw badRequest("the suite has no cases");
      const a = await assistantOr400(c, body.assistantId ?? suite.assistant_id);
      if (body.version !== undefined) {
        const saved = await getVersion(sql, a.tenant_id, a.id, body.version);
        if (!saved) throw badRequest(`version ${body.version} is not in the history of assistant ${a.id}`);
        if (!s.models.forTenant(a.tenant_id).hasAlias(saved.config.modelAlias)) throw badRequest(`version ${body.version} uses the model alias "${saved.config.modelAlias}", which is no longer configured`);
      }
      const actor = c.get("actor");
      const run = await startRun(sql, {
        suite,
        assistant: a,
        version: body.version,
        judge: body.judge,
        repeat: body.repeat,
        knowledgeCheck: body.knowledgeCheck,
        createdBy: actor.name ?? actor.email ?? actor.id,
        trigger: "manual",
      });
      return c.json(toEvalRun(run!), 202);
    });

  route(app, { method: "get", path: "/v1/admin/evals/{id}/runs", tag: T, summary: "List runs of a suite (latest first)", auth: "admin", response: { status: 200, schema: EvalRunList } },
    async (c) => {
      const suite = await suiteOr404(c);
      return c.json({ items: (await listRuns(sql, suite.id)).map(toEvalRun) });
    });

  route(app, {
      method: "get", path: "/v1/admin/eval-runs/{id}", tag: T, summary: "Get a run with per-case results",
      description:
        "Each result includes the same case's outcome in the previous completed run (`previous`), to spot regressions. " +
        "`knowledge`: the knowledge check, when the run was asked for one.",
      auth: "admin", response: { status: 200, schema: EvalRunDetail },
    },
    async (c) => {
      const run = await getRun(sql, tid(c), param(c, "id"));
      if (!run) throw notFound("evaluation run");
      return c.json({ ...toEvalRun(run), ...(await runResults(sql, run)) });
    });

  route(app, { method: "post", path: "/v1/admin/eval-runs/{id}/cancel", tag: T, summary: "Cancel a run in progress", auth: "admin", response: { status: 200, schema: EvalRun } },
    async (c) => {
      await sql`UPDATE eval_runs SET status = 'cancelled', finished_at = now() WHERE tenant_id = ${tid(c)} AND id = ${param(c, "id")} AND status IN ('queued', 'running')`;
      const run = await getRun(sql, tid(c), param(c, "id"));
      if (!run) throw notFound("evaluation run");
      return c.json(toEvalRun(run));
    });

  // ------------------------------------------------------------------ help with failing cases (1.0.55)
  route(app, {
      method: "post", path: "/v1/admin/eval-runs/{id}/results/{caseId}/suggestion", tag: T, summary: "Suggest a fix for a failed case",
      description:
        "Why the case failed and what to change (a source, a page, the instructions, a verified answer, a setting), by rules on the result and the " +
        "assistant's knowledge now; a model writes the text of the change when the assistant has one (`drafted`). Nothing is changed: try it with " +
        "POST /v1/admin/evals/{id}/cases/{caseId}/try, then save it. 409 `passed` for a case that passed. Up to 30 a minute per tenant.",
      auth: "admin", response: { status: 200, schema: EvalSuggestion },
    },
    async (c) => {
      await s.limiter.hit(`eval-help:${tid(c)}`, 30, 60);
      const run = await getRun(sql, tid(c), param(c, "id"));
      if (!run) throw notFound("evaluation run");
      const [result] = await sql<ResultRow[]>`SELECT * FROM eval_results WHERE run_id = ${run.id} AND case_id = ${param(c, "caseId")}`;
      if (!result) throw notFound("result");
      if (result.passed) throw conflictBecause("the case passed in this run: there is nothing to fix", "passed");
      const [testCase] = await sql<CaseRow[]>`SELECT * FROM eval_cases WHERE suite_id = ${run.suite_id} AND id = ${result.case_id}`;
      if (!testCase) throw notFound("case");
      const assistant = await getAssistant(sql, tid(c), run.assistant_id);
      if (!assistant) throw notFound("assistant");
      return c.json(await suggestFix({ sql, models: s.models, log: s.log }, { runId: run.id, result, testCase, assistant }));
    });

  route(app, {
      method: "post", path: "/v1/admin/evals/{id}/cases/{caseId}/try", tag: T, summary: "Try a case on unsaved changes",
      description:
        "Answers the case with the suite's assistant changed by `draft` (as POST /v1/admin/assistants/preview) and scores it as a run would. " +
        "Nothing is saved. Uses model tokens; counts toward the preview's 60 questions a minute per tenant.",
      auth: "admin", body: EvalCaseTryInput, response: { status: 200, schema: EvalCaseTry },
    },
    async (c, { body }) => {
      await s.limiter.hit(`preview:${tid(c)}`, 60, 60);
      const suite = await suiteOr404(c);
      const [testCase] = await sql<CaseRow[]>`SELECT * FROM eval_cases WHERE suite_id = ${suite.id} AND id = ${param(c, "caseId")}`;
      if (!testCase) throw notFound("case");
      const base = await assistantOr400(c, suite.assistant_id);
      const draft = Object.fromEntries(Object.entries(body.draft).filter(([, v]) => v !== undefined)) as typeof body.draft;
      await validateAssistantRefs(sql, s.models, tid(c), draft);
      const signal = AbortSignal.any([c.req.raw.signal, AbortSignal.timeout(120_000)]);
      const deps = { sql, models: s.models, log: s.log, ...(s.officialReader ? { officialReader: s.officialReader } : {}) };
      return c.json(await tryCase(deps, { tenantId: tid(c), assistant: draftAssistant(base, draft), testCase, judge: body.judge, signal }));
    });

  route(app, {
      method: "post", path: "/v1/admin/evals/{id}/generate", tag: T, summary: "Write test questions from the assistant's sources",
      description:
        "A model reads passages of the assistant's sources (`sourceId`: one of them), pages the suite does not test first, and proposes a question " +
        "for each, with the answer the passage gives and its page as the expected source. Nothing is saved: add the ones to keep with POST …/cases. " +
        "409 `no_model` when the assistant has no language model. Uses model tokens; up to 30 a minute per tenant.",
      auth: "admin", body: EvalGenerateInput, response: { status: 200, schema: EvalGenerated },
    },
    async (c, { body }) => {
      await s.limiter.hit(`eval-help:${tid(c)}`, 30, 60);
      const suite = await suiteOr404(c);
      const a = await assistantOr400(c, suite.assistant_id);
      if (body.sourceId !== undefined && !a.source_ids.includes(body.sourceId))
        throw badRequest("the source is not one of the assistant's", [
          { path: "sourceId", message: "not a source of the suite's assistant", code: "custom", reason: "unknown_source", missing: [body.sourceId] },
        ]);
      const items = await generateQuestions(
        { sql, models: s.models, log: s.log },
        { tenantId: tid(c), assistant: a, suiteId: suite.id, sourceIds: body.sourceId ? [body.sourceId] : a.source_ids, count: body.count, signal: c.req.raw.signal },
      );
      return c.json({ items });
    });
}
