/**
 * A quality-test case with no checks passes when the assistant answered it, as Insights count a question with an answer:
 * scored by the runner (runEvalJob) with the assistant's knowledge and whether it answers only from its sources.
 * Against Postgres (TEST_DATABASE_URL), with a scripted model.
 */
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { generateAdminKey } from "../src/auth/adminKey.js";
import { loadConfig } from "../src/config.js";
import { createSql, type Sql } from "../src/db/pool.js";
import { migrate } from "../src/db/migrate.js";
import { createTenant, insertAdminKey } from "../src/db/store.js";
import { runEvalJob } from "../src/evals/evals.js";
import { createApp } from "../src/http/app.js";
import type { Services } from "../src/http/env.js";
import { JobWorker } from "../src/knowledge/jobs.js";
import { createLogger } from "../src/lib/log.js";
import { ModelRegistry } from "../src/models/registry.js";
import type { ChatChunk, ChatModel, ChatRequest } from "../src/models/types.js";
import { SEARCH_TOOL } from "../src/runs/tools.js";
import { createServices } from "../src/services.js";

const DB = process.env.TEST_DATABASE_URL;

/** "cite": cites the first passage; "search": searches again, then answers citing nothing; "plain": answers citing nothing; anything else: says it found nothing. */
class Scripted implements ChatModel {
  readonly id = "scripted";
  readonly provider = "test";
  readonly model = "scripted";
  available() {
    return true;
  }
  async *stream(req: ChatRequest): AsyncIterable<ChatChunk> {
    const step = req.messages.filter((m) => m.role === "tool").length;
    if (req.question.startsWith("search") && step === 0) {
      yield { type: "tool_call", call: { id: "call_1", name: SEARCH_TOOL, input: { query: "registry office" } } };
    } else if (req.question.startsWith("cite") && req.sources.length) {
      yield { type: "text", text: `The registry office opens on Tuesday at 8 [${req.sources[0]!.index}].` };
    } else if (/^(?:search|plain)/.test(req.question)) {
      yield { type: "text", text: "The registry office is on the ground floor." };
    } else {
      yield { type: "text", text: "I'm sorry, I could not find that." };
    }
    yield { type: "usage", inputTokens: 10, outputTokens: 5 };
  }
}

describe.skipIf(!DB)("a case with no checks in a run (postgres)", () => {
  let sql: Sql;
  let s: Services;
  let app: ReturnType<typeof createApp>;
  let adminKey: string;
  const admin = async (method: string, path: string, body?: unknown, status?: number) => {
    const r = await app.request(`/v1/admin${path}`, {
      method,
      headers: { authorization: `Bearer ${adminKey}`, ...(body !== undefined ? { "content-type": "application/json" } : {}) },
      body: body !== undefined ? JSON.stringify(body) : undefined,
    });
    const text = await r.text();
    if (status !== undefined) expect(r.status, text).toBe(status);
    return text ? JSON.parse(text) : null;
  };
  /** Runs the suite's cases and gives each question with whether it passed. */
  const run = async (assistantId: string, questions: string[]) => {
    const suite = await admin("POST", "/evals", { name: `Suite ${assistantId}`, assistantId }, 201);
    await admin("POST", `/evals/${suite.id}/cases`, { cases: questions.map((question) => ({ question })) }, 201);
    const started = await admin("POST", `/evals/${suite.id}/runs`, {}, 202);
    const worker = new JobWorker(sql, s.log, { ingest_source: async () => {}, deliver_webhook: async () => {}, run_eval: (job) => runEvalJob({ sql, models: s.models, log: s.log }, job) });
    while (await worker.tick(["run_eval"])) {}
    const done = await admin("GET", `/eval-runs/${started.id}`, undefined, 200);
    expect(done.status).toBe("completed");
    return Object.fromEntries(done.results.map((r: { question: string; passed: boolean }) => [r.question, r.passed]));
  };
  const own = { modelAlias: "scripted", followUps: false, queryRewrite: false, guardrails: { moderation: false, promptInjection: false } };

  beforeAll(async () => {
    sql = createSql(DB!, 5);
    await sql.unsafe("DROP SCHEMA IF EXISTS public CASCADE; CREATE SCHEMA public;");
    await migrate(sql);
    const cfg = loadConfig({ SECRET_KEY: "test-secret-key-0123456789abcdefghijkl", DATABASE_URL: DB, LOG_LEVEL: "silent", SERVE_WIDGET: "false", SERVE_CONSOLE: "false" });
    const models = new ModelRegistry({ deployments: [{ id: "extractive", provider: "builtin-extractive" }], aliases: { standard: ["extractive"] } });
    models.register(new Scripted(), ["scripted"]);
    s = createServices(cfg, { sql, log: createLogger("silent"), models });
    app = createApp(s);
    const tenantId = await createTenant(sql, "Answered");
    const k = generateAdminKey();
    await insertAdminKey(sql, tenantId, "ci", k.hash, k.prefix);
    adminKey = k.key;
  });

  afterAll(async () => {
    if (!sql) return;
    try {
      await s?.executor.shutdown(1000);
    } finally {
      await sql.end({ timeout: 5 });
    }
  });

  it("passes an answer, not a question without one, for an assistant with knowledge that answers only from it", async () => {
    const src = await admin("POST", "/sources", { name: "Offices", type: "manual" }, 201);
    await admin("PUT", `/sources/${src.id}/documents`, { title: "Registry office", content: "The registry office opens on Tuesday at 8." }, 200);
    const a = await admin("POST", "/assistants", { name: "Grounded", ...own, sourceIds: [src.id], groundedOnly: true, agenticSearch: true }, 201);
    expect(
      await run(a.id, [
        "cite: when does the registry office open?",
        "plain: when does the registry office open?",
        "apology: when does the registry office open?",
        "search again: when does the registry office open?",
        "apology: zxqv wyrmk",
        "Grazie mille!",
      ]),
    ).toEqual({
      // Found and cited.
      "cite: when does the registry office open?": true,
      // Found, cites nothing: not by itself a question without an answer (a greeting cites nothing either).
      "plain: when does the registry office open?": true,
      // Found, and the answer opens by saying that it is not there (1.0.59).
      "apology: when does the registry office open?": false,
      // Answering only from its sources, it searched again and still cites none: it did not know.
      "search again: when does the registry office open?": false,
      // Its search found nothing, and it cites nothing.
      "apology: zxqv wyrmk": false,
      // A thank-you asks nothing: Insights do not count it either.
      "Grazie mille!": true,
    });
    // Not only from its sources: searching again and citing nothing is not counted against it.
    const loose = await admin("POST", "/assistants", { name: "Loose", ...own, sourceIds: [src.id], groundedOnly: false, agenticSearch: true }, 201);
    // Saying that it is not there is.
    expect(await run(loose.id, ["search again: when does the registry office open?", "apology: when does the registry office open?"])).toEqual({
      "search again: when does the registry office open?": true,
      "apology: when does the registry office open?": false,
    });
  });

  it("passes any answer of an assistant without knowledge, which answers from its instructions", async () => {
    const a = await admin("POST", "/assistants", { name: "Instructions", ...own }, 201);
    expect(await run(a.id, ["apology: zxqv wyrmk"])).toEqual({ "apology: zxqv wyrmk": true });
  });
});
