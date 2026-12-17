/** Evaluation suites: questions with expectations, run against an assistant to score answers and catch regressions. */
import type { Context, Hono } from "hono";
import {
  EvalCase,
  EvalCaseList,
  EvalCasePatch,
  EvalCasesInput,
  EvalRun,
  EvalRunDetail,
  EvalRunInput,
  EvalRunList,
  EvalSuite,
  EvalSuiteInput,
  EvalSuiteList,
  EvalSuitePatch,
} from "@m-ai-a/protocol";
import { getVersion } from "../../assistants/versions.js";
import { getAssistant } from "../../db/store.js";
import {
  addCases,
  createRun,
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
  type SuiteRow,
} from "../../evals/evals.js";
import { enqueueJob } from "../../knowledge/jobs.js";
import { badRequest, conflictBecause, notFound } from "../../lib/errors.js";
import { auditBody } from "../../lib/audit.js";
import { redactPii } from "../../lib/pii.js";
import { countVisitorDataChecks, visitorDetails, withoutVisitorDataIn, type VisitorDetails } from "../../knowledge/visitorData.js";
import { param, route } from "../define.js";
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
      description: "A suite belongs to an assistant. Add cases, then start a run to score the assistant's answers.",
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

  route(app, { method: "patch", path: "/v1/admin/evals/{id}", tag: T, summary: "Update an evaluation suite", auth: "admin", body: EvalSuitePatch, response: { status: 200, schema: EvalSuite } },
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
      // Questions copied from visitors are masked: roles that only read configuration see the cases. From a visitor's
      // conversation, what the visitor wrote about themselves is masked in every text of the case too.
      // Each case from a conversation counts as a check of what is masked (one per case, before anything is read).
      await countVisitorDataChecks(s.limiter, tid(c), c.get("actor").id, body.cases.filter((k) => k.conversationId).length);
      const details = new Map<string, VisitorDetails>();
      const cases = [];
      for (const { fromVisitor, conversationId, ...k } of body.cases) {
        const x = fromVisitor ? { ...k, question: redactPii(k.question) } : k;
        if (!conversationId) {
          cases.push(x);
          continue;
        }
        let d = details.get(conversationId);
        if (!d) {
          const read = await visitorDetails(sql, tid(c), conversationId, c.get("actor"));
          if (!read) throw notFound("conversation");
          details.set(conversationId, (d = read));
        }
        // The texts of a case are one check.
        const texts = [x.question, ...x.mustInclude, ...x.mustNotInclude, ...x.history.map((h) => h.content), ...(x.expectedAnswer === null ? [] : [x.expectedAnswer])];
        const out = withoutVisitorDataIn(texts, d).texts;
        const next = (n: number) => out.splice(0, n);
        cases.push({
          ...x,
          question: next(1)[0]!,
          mustInclude: next(x.mustInclude.length),
          mustNotInclude: next(x.mustNotInclude.length),
          history: x.history.map((h) => ({ ...h, content: next(1)[0]! })),
          expectedAnswer: x.expectedAnswer === null ? null : next(1)[0]!,
        });
      }
      // The audit log keeps the cases as saved, masked as they were, not the texts as sent.
      c.set("auditChanges", auditBody({ cases: cases.map((k, i) => ({ ...k, ...(body.cases[i]!.fromVisitor ? { fromVisitor: true } : {}), ...(body.cases[i]!.conversationId ? { conversationId: body.cases[i]!.conversationId } : {}) })) }));
      return c.json({ items: (await addCases(sql, suite, cases, body.cases.map((k) => !!k.conversationId))).map(toEvalCase) }, 201);
    });

  route(app, { method: "patch", path: "/v1/admin/evals/{id}/cases/{caseId}", tag: T, summary: "Update a case", auth: "admin", body: EvalCasePatch, response: { status: 200, schema: EvalCase } },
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
        "then scores it. Pass `version` to evaluate a saved version from the assistant's history, or another `assistantId` to compare a different assistant on the same cases. Uses model tokens.",
      auth: "admin", body: EvalRunInput, response: { status: 202, schema: EvalRun },
    },
    async (c, { body }) => {
      const suite = await suiteOr404(c);
      if (!Number(suite.case_count)) throw badRequest("the suite has no cases");
      const a = await assistantOr400(c, body.assistantId ?? suite.assistant_id);
      if (body.version !== undefined) {
        const saved = await getVersion(sql, a.tenant_id, a.id, body.version);
        if (!saved) throw badRequest(`version ${body.version} is not in the history of assistant ${a.id}`);
        if (!s.models.forTenant(a.tenant_id).hasAlias(saved.config.modelAlias)) throw badRequest(`version ${body.version} uses the model alias "${saved.config.modelAlias}", which is no longer configured`);
      }
      const actor = c.get("actor");
      // One run of a suite at a time: the suite's row is held from the check to the new run's job, so a second start
      // (another tab or admin) waits, then finds this run. NO KEY UPDATE (the key does not change): the foreign-key check
      // of a row that references the suite, such as a case, does not wait for it. The assistant first, as the new run's
      // foreign key would take it: deleting it takes the assistant, then its suites, so the two never wait for each other.
      const run = await sql.begin(async (tx) => {
        const [kept] = await tx`SELECT 1 FROM assistants WHERE tenant_id = ${a.tenant_id} AND id = ${a.id} FOR KEY SHARE`;
        if (!kept) throw badRequest(`assistant ${a.id} not found`);
        const [locked] = await tx`SELECT 1 FROM eval_suites WHERE tenant_id = ${suite.tenant_id} AND id = ${suite.id} FOR NO KEY UPDATE`;
        if (!locked) throw notFound("evaluation suite");
        const active = await tx`SELECT 1 FROM eval_runs WHERE suite_id = ${suite.id} AND status IN ('queued', 'running') LIMIT 1`;
        if (active.length) throw conflictBecause("a run of this suite is already in progress", "already_running");
        const created = await createRun(tx, {
          suite,
          assistantId: a.id,
          assistantVersion: body.version ?? a.version,
          pinned: body.version !== undefined,
          judge: body.judge,
          createdBy: actor.name ?? actor.email ?? actor.id,
        });
        await enqueueJob(tx, suite.tenant_id, "run_eval", { runId: created.id });
        return created;
      });
      return c.json(toEvalRun(run), 202);
    });

  route(app, { method: "get", path: "/v1/admin/evals/{id}/runs", tag: T, summary: "List runs of a suite (latest first)", auth: "admin", response: { status: 200, schema: EvalRunList } },
    async (c) => {
      const suite = await suiteOr404(c);
      return c.json({ items: (await listRuns(sql, suite.id)).map(toEvalRun) });
    });

  route(app, {
      method: "get", path: "/v1/admin/eval-runs/{id}", tag: T, summary: "Get a run with per-case results",
      description: "Each result includes the same case's outcome in the previous completed run (`previous`), to spot regressions.",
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
}
