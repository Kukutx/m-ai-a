/**
 * The language of a preview's and an evaluation's texts when the question does not show one (1.0.52): as a widget's answer takes its
 * widget's, a preview takes the assistant's main language, else that of its first widget that has one; else none, as a
 * widget without a language (the installation's default then applies to the texts).
 * Before, it took the installation's default always, so a short Italian question could get English texts (the
 * official-website clause). Needs TEST_DATABASE_URL (the schema is dropped and recreated); skipped otherwise.
 */
import { afterAll, beforeAll, beforeEach, describe, expect, it } from "vitest";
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
import { testLocale } from "../src/runs/answer.js";
import { createServices } from "../src/services.js";

const DB = process.env.TEST_DATABASE_URL;
/** Shows no language of its own. */
const QUESTION = "ok?";

/** Records the language each answer is asked in. */
class Recorder implements ChatModel {
  readonly id = "recorder";
  readonly provider = "test";
  readonly model = "recorder";
  languages: (string | undefined)[] = [];
  available() {
    return true;
  }
  async *stream(req: ChatRequest): AsyncIterable<ChatChunk> {
    this.languages.push(req.language);
    yield { type: "text", text: "Risposta." };
    yield { type: "usage", inputTokens: 1, outputTokens: 1 };
  }
}

describe.skipIf(!DB)("the language of a preview (postgres)", () => {
  let sql: Sql;
  let s: Services;
  let app: ReturnType<typeof createApp>;
  let adminKey: string;
  let tenantId: string;
  const model = new Recorder();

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
  const previewLanguage = async (body: Record<string, unknown>) => {
    model.languages = [];
    await admin("POST", "/assistants/preview", { draft: {}, question: QUESTION, ...body }, 200);
    return model.languages.at(-1);
  };

  beforeAll(async () => {
    sql = createSql(DB!, 5);
    await sql.unsafe("DROP SCHEMA IF EXISTS public CASCADE; CREATE SCHEMA public;");
    await migrate(sql);
    const cfg = loadConfig({ SECRET_KEY: "test-secret-key-0123456789abcdefghijkl", DATABASE_URL: DB, LOG_LEVEL: "silent", SERVE_WIDGET: "false", SERVE_CONSOLE: "false", DEFAULT_LANGUAGE: "en" });
    const models = new ModelRegistry({ deployments: [], aliases: { standard: [] } });
    models.register(model, ["standard"]);
    s = createServices(cfg, { sql, log: createLogger("silent"), models });
    app = createApp(s);
    tenantId = await createTenant(sql, "Comune");
    const k = generateAdminKey();
    await insertAdminKey(sql, tenantId, "ci", k.hash, k.prefix);
    adminKey = k.key;
  });

  beforeEach(() => {
    model.languages = [];
  });

  afterAll(async () => {
    if (!sql) return;
    try {
      await s?.executor.shutdown(1000);
    } finally {
      await sql.end({ timeout: 5 });
    }
  });

  let assistantId = "";

  it("takes the assistant's widget's language, then its own main language", async () => {
    const a = await admin("POST", "/assistants", { name: "Comune", followUps: false, queryRewrite: false }, 201);
    // No widget: no locale, the installation's language for the texts.
    expect(await testLocale(sql, tenantId, { id: a.id, main_language: null })).toBeNull();
    expect(await previewLanguage({ assistantId: a.id })).toBe("en");
    // The first widget that has a language.
    await admin("POST", "/widgets", { assistantId: a.id, name: "Senza lingua", allowedOrigins: ["https://senza.example"] }, 201);
    expect(await testLocale(sql, tenantId, { id: a.id, main_language: null })).toBeNull();
    await admin("POST", "/widgets", { assistantId: a.id, name: "Portale", allowedOrigins: ["https://www.comune.example"], defaultLocale: "it-IT" }, 201);
    await admin("POST", "/widgets", { assistantId: a.id, name: "Altro", allowedOrigins: ["https://altro.example"], defaultLocale: "de" }, 201);
    expect(await previewLanguage({ assistantId: a.id })).toBe("it");
    expect(await testLocale(sql, tenantId, { id: a.id, main_language: null })).toBe("it");
    // Its main language first, also as a draft.
    expect(await previewLanguage({ assistantId: a.id, draft: { mainLanguage: "fr" } })).toBe("fr");
    // A question that shows its language keeps it.
    model.languages = [];
    await admin("POST", "/assistants/preview", { assistantId: a.id, draft: {}, question: "How much does the identity card cost?" }, 200);
    expect(model.languages.at(-1)).toBe("en");
    assistantId = a.id;
  });

  it("takes the same in an evaluation", async () => {
    const suite = await admin("POST", "/evals", { name: "Lingua", assistantId }, 201);
    await admin("POST", `/evals/${suite.id}/cases`, { cases: [{ question: QUESTION }] }, 201);
    await admin("POST", `/evals/${suite.id}/runs`, {}, 202);
    const worker = new JobWorker(sql, s.log, {
      ingest_source: async () => {},
      deliver_webhook: async () => {},
      run_eval: (job) => runEvalJob({ sql, models: s.models, log: s.log, limits: { concurrency: 1, caseTimeoutMs: 5000 } }, job),
    });
    while (await worker.tick(["run_eval"])) {}
    // The case's answer (a judge asks in no language).
    expect(model.languages.filter(Boolean)).toEqual(["it"]);
  });

  it("passes no locale for an assistant not saved yet: the installation's language for the texts", async () => {
    expect(await testLocale(sql, tenantId, { id: "ast_preview", main_language: null })).toBeNull();
    expect(await previewLanguage({ draft: { name: "Nuovo" } })).toBe("en");
    expect(await previewLanguage({ draft: { name: "Nuovo", mainLanguage: "it" } })).toBe("it");
  });
});
