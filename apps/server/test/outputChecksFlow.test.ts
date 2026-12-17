/**
 * The output checks in widget answers (postgres): what the visitor saw while the answer streamed (message.delta) is
 * what is stored, with the checks applied to both. With a scripted model: no test calls a real one. Runs once the run
 * executor calls the stage (runs/executor.ts); skipped before.
 */
import { readFileSync } from "node:fs";
import { afterAll, beforeAll, beforeEach, describe, expect, it } from "vitest";
import { generateAdminKey } from "../src/auth/adminKey.js";
import { loadConfig } from "../src/config.js";
import { createSql, type Sql } from "../src/db/pool.js";
import { migrate } from "../src/db/migrate.js";
import { createTenant, insertAdminKey } from "../src/db/store.js";
import { createApp } from "../src/http/app.js";
import type { Services } from "../src/http/env.js";
import { createLogger } from "../src/lib/log.js";
import { ModelRegistry } from "../src/models/registry.js";
import type { ChatChunk, ChatModel, ChatRequest } from "../src/models/types.js";
import { retryLine } from "../src/runs/outputChecks/language.js";
import { createServices } from "../src/services.js";

const DB = process.env.TEST_DATABASE_URL;
const WIRED = readFileSync(new URL("../src/runs/executor.ts", import.meta.url), "utf8").includes("outputChecks(");
const ORIGIN = "https://comune.example";

/** Writes the answers it is given, one per call, in pieces of a few characters. */
class FlowModel implements ChatModel {
  readonly id = "flow";
  readonly provider = "test";
  readonly model = "flow";
  answers: string[] = [];
  requests: ChatRequest[] = [];
  available() {
    return true;
  }
  async *stream(req: ChatRequest): AsyncIterable<ChatChunk> {
    if (/follow-up|standalone|grade answers|safety classifier/.test(req.system)) return;
    this.requests.push(req);
    const text = this.answers[this.requests.length - 1] ?? "";
    for (const piece of text.match(/[\s\S]{1,7}/gu) ?? []) yield { type: "text", text: piece };
    yield { type: "usage", inputTokens: 10, outputTokens: 10 };
  }
}

describe.skipIf(!DB || !WIRED)("output checks in widget answers (postgres)", () => {
  let sql: Sql;
  let s: Services;
  let app: ReturnType<typeof createApp>;
  let token: string;
  const model = new FlowModel();

  const req = (method: string, path: string, opts: { token?: string; body?: unknown } = {}) =>
    app.request(path, {
      method,
      headers: { origin: ORIGIN, ...(opts.token ? { authorization: `Bearer ${opts.token}` } : {}), ...(opts.body !== undefined ? { "content-type": "application/json" } : {}) },
      body: opts.body !== undefined ? JSON.stringify(opts.body) : undefined,
    });
  const json = async (res: Response | Promise<Response>, status?: number) => {
    const r = await res;
    const text = await r.text();
    if (status !== undefined) expect(r.status, text).toBe(status);
    return text ? JSON.parse(text) : null;
  };
  /** The answer as stored, and what was sent of it before the end (message.delta). */
  const ask = async (content: string) => {
    const conv = (await json(req("POST", "/v1/conversations", { token, body: {} }), 201)).id as string;
    const r = await json(req("POST", `/v1/conversations/${conv}/runs`, { token, body: { content } }), 202);
    for (let i = 0; i < 200; i++) {
      const run = await json(req("GET", `/v1/runs/${r.run.id}`, { token }));
      if (run.status !== "queued" && run.status !== "running") break;
      await new Promise((ok) => setTimeout(ok, 25));
    }
    const raw = await (await req("GET", `/v1/runs/${r.run.id}/events`, { token })).text();
    const events = raw.split("\n\n").map((x) => x.split("\n").find((l) => l.startsWith("data: "))).filter(Boolean).map((l) => JSON.parse(l!.slice(6)));
    const streamed = events.filter((e) => e.type === "message.delta").map((e) => e.data.text).join("");
    const msgs = await json(req("GET", `/v1/conversations/${conv}/messages`, { token }));
    return { message: msgs.items.at(-1) as { content: string; status: string }, streamed };
  };

  beforeAll(async () => {
    sql = createSql(DB!, 5);
    await sql.unsafe("DROP SCHEMA IF EXISTS public CASCADE; CREATE SCHEMA public;");
    await migrate(sql);
    const cfg = loadConfig({ SECRET_KEY: "test-secret-key-0123456789abcdefghijkl", DATABASE_URL: DB, LOG_LEVEL: "silent", SERVE_WIDGET: "false", SERVE_CONSOLE: "false", RATE_LIMIT_RUNS_PER_MINUTE: "1000" });
    const models = new ModelRegistry({ deployments: [], aliases: { standard: [] } });
    models.register(model, ["standard"]);
    s = createServices(cfg, { sql, log: createLogger("silent"), models });
    app = createApp(s);
    const tenantId = await createTenant(sql, "Comune");
    const k = generateAdminKey();
    await insertAdminKey(sql, tenantId, "ci", k.hash, k.prefix);
    const admin = (method: string, path: string, body?: unknown, status?: number) => json(req(method, `/v1/admin${path}`, { token: k.key, body }), status);
    const a = await admin("POST", "/assistants", { name: "Comune", followUps: false, queryRewrite: false, mainLanguage: "it" }, 201);
    const w = await admin("POST", "/widgets", { assistantId: a.id, name: "Portale", allowedOrigins: [ORIGIN] }, 201);
    token = (await json(req("POST", "/v1/sessions", { body: { widgetId: w.widget.id, anonymousId: "checks-test-abcdefghijklmnop" } }), 201)).token;
  });

  beforeEach(() => {
    model.requests = [];
    model.answers = [];
  });

  afterAll(async () => {
    if (!sql) return;
    try {
      await s?.executor.shutdown(1000);
    } finally {
      await sql.end({ timeout: 5 });
    }
  });

  it("asks once more for an answer in another language than the question's: only the new one is shown and stored", async () => {
    model.answers = [
      "La carta d'identità elettronica si richiede all'Ufficio Anagrafe del Comune, su appuntamento. Porta una fototessera recente e il documento scaduto.",
      "You apply for the electronic identity card at the Ufficio Anagrafe of the town hall, by appointment. Bring a recent photo and your old card.",
    ];
    const { message, streamed } = await ask("Where do I apply for the electronic identity card and what do I need to bring?");
    expect(model.requests).toHaveLength(2);
    const last = model.requests[1]!.messages.at(-1)!;
    expect(last.role === "user" && last.content.endsWith(retryLine("en"))).toBe(true);
    expect(message.content).toBe(model.answers[1]);
    expect(streamed).toBe(message.content);
    expect(streamed).not.toContain("fototessera");
  });

  it("shows an answer in the question's language as it comes, asking once", async () => {
    model.answers = ["La carta d'identità si richiede all'Ufficio Anagrafe, su appuntamento. Porta una fototessera recente."];
    const { message, streamed } = await ask("Dove si richiede la carta d'identità e cosa devo portare?");
    expect(model.requests).toHaveLength(1);
    expect(message.content).toBe(model.answers[0]);
    expect(streamed).toBe(message.content);
  });

  it("leaves out a link to an address nobody gave, in what streams and in what is stored", async () => {
    model.answers = ["Puoi prenotare sul [portale](https://falso.example/prenota) del Comune o su https://falso.example/altro. Porta un documento."];
    const { message, streamed } = await ask("Dove prenoto la carta d'identità?");
    expect(message.content).toBe("Puoi prenotare sul portale del Comune o su. Porta un documento.");
    expect(streamed).toBe(message.content);
  });
});
