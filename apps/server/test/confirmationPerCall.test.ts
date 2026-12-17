/**
 * A visitor's answer to a tool.input_required event covers that one call (plan §44 D1, decision rule 9 point 2).
 * An OpenAI-compatible provider that sends no tool-call id gets `call_${index}` from the adapter, and the index starts
 * again at each step, so every step's first call is `call_0`; two ids that differ only in characters the executor drops
 * (`call.7`, `call:7`) or only before their last 40 characters also become one public call id. Today the answer is looked
 * up by (run, call id), so a later step's call with another tool or other arguments finds the earlier approval or page
 * result and runs without asking. Each case: the real OpenAI-compatible adapter against a fake Chat Completions API,
 * real actions against a local endpoint, the public API as the widget uses it.
 * Needs TEST_DATABASE_URL (the schema is dropped and recreated); skipped otherwise.
 */
import { createServer, type Server } from "node:http";
import type { AddressInfo } from "node:net";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { generateAdminKey } from "../src/auth/adminKey.js";
import { loadConfig } from "../src/config.js";
import { createSql, type Sql } from "../src/db/pool.js";
import { migrate } from "../src/db/migrate.js";
import { createTenant, insertAdminKey } from "../src/db/store.js";
import { createApp } from "../src/http/app.js";
import type { Services } from "../src/http/env.js";
import { createLogger } from "../src/lib/log.js";
import { OpenAICompatibleChat } from "../src/models/openaiCompatible.js";
import { ModelRegistry } from "../src/models/registry.js";
import { createServices } from "../src/services.js";

const DB = process.env.TEST_DATABASE_URL;
const ORIGIN = "https://www.comune.example";

type Call = { id?: string; name: string; args: Record<string, unknown> };
const BOOK = { name: "prenota", args: { giorno: "lunedì" } };
const LONG = "k".repeat(40);

/** The tool call of each step, by the word in the question; after the last step the model answers in text. */
const STEPS: Record<string, Call[]> = {
  // No ids: the adapter names both `call_0`.
  "noid-tool": [BOOK, { name: "annulla", args: { prenotazione: "P-1" } }],
  "noid-args": [BOOK, { name: "prenota", args: { giorno: "martedì" } }],
  // Ids that differ only in a character the executor drops.
  "clean-tool": [{ ...BOOK, id: "call.7" }, { id: "call:7", name: "annulla", args: { prenotazione: "P-1" } }],
  // Ids that differ only before their last 40 characters.
  "tail-tool": [{ ...BOOK, id: `a-${LONG}` }, { id: `b-${LONG}`, name: "annulla", args: { prenotazione: "P-1" } }],
  // Control: distinct ids, asked twice today too.
  "distinct-tool": [{ ...BOOK, id: "call_a1" }, { id: "call_b2", name: "annulla", args: { prenotazione: "P-1" } }],
  // Page tools: the second call must wait for the page's own result.
  "noid-page": [
    { name: "leggi_modulo", args: { campo: "nome" } },
    { name: "leggi_modulo", args: { campo: "codice" } },
  ],
};
const ANSWER = "Fatto.";

type Body = { messages: { role: string; content: unknown; tool_calls?: unknown[] }[]; tools?: { function: { name: string } }[] };
/** What the fake Chat Completions API was sent, per scenario. */
const sent = new Map<string, Body[]>();
/** The scenario's answer steps: the requests that offered tools (a helper call, if any, offers none). */
const steps = (key: string) => (sent.get(key) ?? []).filter((b) => b.tools?.length);

const scenarioOf = (b: Body) => {
  const users = b.messages.filter((m) => m.role === "user").map((m) => JSON.stringify(m.content));
  return Object.keys(STEPS).find((k) => users.some((u) => u.includes(`[${k}]`))) ?? null;
};

/** Chat Completions as far as this needs: one tool call per step, with or without an id, streamed; then text. */
const chatApi = createServer((rq, res) => {
  let raw = "";
  rq.on("data", (c: Buffer) => (raw += c.toString("utf8")));
  rq.on("end", () => {
    const body = JSON.parse(raw) as Body;
    const key = scenarioOf(body);
    const offered = new Set((body.tools ?? []).map((t) => t.function.name));
    if (key) sent.set(key, [...(sent.get(key) ?? []), body]);
    // Steps already taken: the assistant turns with tool calls in the transcript.
    const step = body.messages.filter((m) => m.role === "assistant" && m.tool_calls?.length).length;
    const call = key ? STEPS[key]![step] : undefined;
    const chunk = (o: object) => res.write(`data: ${JSON.stringify({ id: "chatcmpl-x", object: "chat.completion.chunk", ...o })}\n\n`);
    res.writeHead(200, { "content-type": "text/event-stream" });
    if (call && offered.has(call.name)) {
      const tc = { index: 0, ...(call.id ? { id: call.id } : {}), type: "function", function: { name: call.name, arguments: JSON.stringify(call.args) } };
      chunk({ choices: [{ index: 0, delta: { role: "assistant", content: null, tool_calls: [tc] }, finish_reason: null }] });
      chunk({ choices: [{ index: 0, delta: {}, finish_reason: "tool_calls" }] });
    } else {
      chunk({ choices: [{ index: 0, delta: { role: "assistant", content: ANSWER }, finish_reason: null }] });
      chunk({ choices: [{ index: 0, delta: {}, finish_reason: "stop" }] });
    }
    chunk({ choices: [], usage: { prompt_tokens: 10, completion_tokens: 5 } });
    res.end("data: [DONE]\n\n");
  });
});

describe.skipIf(!DB)("a confirmation or a page result covers one call (postgres)", () => {
  let sql: Sql;
  let s: Services;
  let app: ReturnType<typeof createApp>;
  let actions: Server;
  let adminKey: string;
  let widgetId: string;
  /** Requests the actions' endpoint received. */
  const hits: { url: string; body: string }[] = [];

  const req = (method: string, path: string, opts: { token?: string; body?: unknown; origin?: string | null } = {}) =>
    app.request(path, {
      method,
      headers: {
        ...(opts.token ? { authorization: `Bearer ${opts.token}` } : {}),
        ...(opts.body !== undefined ? { "content-type": "application/json" } : {}),
        ...(opts.origin === null ? {} : { origin: opts.origin ?? ORIGIN }),
      },
      body: opts.body !== undefined ? JSON.stringify(opts.body) : undefined,
    });
  const json = async (res: Response | Promise<Response>, status?: number) => {
    const r = await res;
    const text = await r.text();
    if (status !== undefined) expect(r.status, text).toBe(status);
    return text ? JSON.parse(text) : null;
  };
  const admin = (method: string, path: string, body: unknown, status: number) => json(req(method, `/v1/admin${path}`, { token: adminKey, body, origin: null }), status);
  const sleep = (ms: number) => new Promise((r) => setTimeout(r, ms));

  /** The n-th (1-based) event of a type, waiting for it. */
  const nthEvent = async (runId: string, type: string, n: number, timeoutMs = 8000) => {
    const deadline = Date.now() + timeoutMs;
    while (Date.now() < deadline) {
      const rows = await sql<{ data: Record<string, any> }[]>`SELECT data FROM run_events WHERE run_id = ${runId} AND type = ${type} ORDER BY seq`;
      if (rows[n - 1]) return rows[n - 1]!.data;
      await sleep(50);
    }
    throw new Error(`timed out waiting for ${type} #${n}`);
  };
  const ended = async (runId: string) => {
    const [r] = await sql<{ finished_at: Date | null }[]>`SELECT finished_at FROM runs WHERE id = ${runId}`;
    return Boolean(r?.finished_at);
  };
  /** Waits until the run ends or `ms` pass: time for anything the run would do without the visitor. */
  const settle = async (runId: string, ms = 2000) => {
    const deadline = Date.now() + ms;
    while (Date.now() < deadline && !(await ended(runId))) await sleep(50);
  };
  const untilEnded = async (runId: string, ms = 8000) => {
    await settle(runId, ms);
    expect(await ended(runId), "the run ended").toBe(true);
    return sql<{ type: string; data: Record<string, any> }[]>`SELECT type, data FROM run_events WHERE run_id = ${runId} ORDER BY seq`;
  };

  /** A new visitor asks the scenario's question; the run's id and token. */
  const start = async (key: string, extra: Record<string, unknown> = {}) => {
    const token = (await json(req("POST", "/v1/sessions", { body: { widgetId, anonymousId: `d1-${key}-abcdefghijklmnop` } }), 201)).token as string;
    const conv = (await json(req("POST", "/v1/conversations", { token, body: {} }), 201)).id as string;
    const run = await json(req("POST", `/v1/conversations/${conv}/runs`, { token, body: { content: `Per favore [${key}]`, ...extra } }), 202);
    return { token, runId: run.run.id as string };
  };
  const answer = (runId: string, token: string, body: Record<string, unknown>) => req("POST", `/v1/runs/${runId}/tool-results`, { token, body });

  beforeAll(async () => {
    await new Promise<void>((r) => chatApi.listen(0, "127.0.0.1", r));
    actions = createServer((rq, rs) => {
      let body = "";
      rq.on("data", (c) => (body += c));
      rq.on("end", () => {
        hits.push({ url: rq.url!, body });
        rs.writeHead(200, { "content-type": "application/json" }).end(JSON.stringify({ ok: true, url: rq.url }));
      });
    });
    await new Promise<void>((r) => actions.listen(0, "127.0.0.1", r));
    const base = `http://127.0.0.1:${(actions.address() as AddressInfo).port}`;

    sql = createSql(DB!, 5);
    await sql.unsafe("DROP SCHEMA IF EXISTS public CASCADE; CREATE SCHEMA public;");
    await migrate(sql);
    const cfg = loadConfig({
      SECRET_KEY: "test-secret-key-0123456789abcdefghijkl",
      DATABASE_URL: DB,
      LOG_LEVEL: "silent",
      SERVE_WIDGET: "false",
      SERVE_CONSOLE: "false",
      OUTBOUND_ALLOW_PRIVATE_NETWORKS: "true",
      RATE_LIMIT_RUNS_PER_MINUTE: "1000",
    });
    const models = new ModelRegistry({ deployments: [{ id: "extractive", provider: "builtin-extractive" }], aliases: { standard: ["extractive"] } });
    const port = (chatApi.address() as AddressInfo).port;
    models.register(new OpenAICompatibleChat({ id: "compat", model: "m", baseUrl: `http://127.0.0.1:${port}/v1`, requiresKey: false }), ["compat"]);
    s = createServices(cfg, { sql, log: createLogger("silent"), models });
    await s.bus.listen();
    app = createApp(s);
    const tenantId = await createTenant(sql, "Comune");
    const k = generateAdminKey();
    await insertAdminKey(sql, tenantId, "d1", k.hash, k.prefix);
    adminKey = k.key;

    const book = await admin("POST", "/actions", {
      name: "prenota",
      title: "Prenoto l'appuntamento",
      description: "Prenota un appuntamento allo sportello.",
      method: "POST",
      url: `${base}/prenota`,
      parameters: { type: "object", properties: { giorno: { type: "string" } }, required: ["giorno"] },
      confirm: true,
    }, 201);
    const cancel = await admin("POST", "/actions", {
      name: "annulla",
      title: "Annullo la prenotazione",
      description: "Annulla una prenotazione.",
      method: "POST",
      url: `${base}/annulla/{prenotazione}`,
      parameters: { type: "object", properties: { prenotazione: { type: "string" } }, required: ["prenotazione"] },
      confirm: true,
    }, 201);
    const a = await admin("POST", "/assistants", { name: "Sportello", modelAlias: "compat", actionIds: [book.id, cancel.id], followUps: false, queryRewrite: false }, 201);
    widgetId = (await admin("POST", "/widgets", { assistantId: a.id, name: "Portale", allowedOrigins: [ORIGIN] }, 201)).widget.id;
  });

  afterAll(async () => {
    await new Promise<void>((r) => chatApi.close(() => r()));
    actions?.close();
    if (!sql) return;
    try {
      await s?.executor.shutdown(1000);
    } finally {
      await sql.end({ timeout: 5 });
    }
  });

  /**
   * The visitor approves the first step's action; the second step's call (another tool or other arguments) must be
   * asked again under its own call id, and nothing of it may run before the visitor answers; a refusal is then taken.
   */
  const secondIsAskedAgain = async (key: string) => {
    hits.length = 0;
    const [one, two] = STEPS[key]!;
    const { token, runId } = await start(key);
    const first = await nthEvent(runId, "tool.input_required", 1);
    expect(first).toMatchObject({ kind: "confirmation", name: one!.name, input: one!.args });
    expect(hits).toHaveLength(0);
    await json(answer(runId, token, { callId: first.callId, approved: true }), 204);

    const second = await nthEvent(runId, "tool.input_required", 2);
    expect(second).toMatchObject({ kind: "confirmation", name: two!.name, input: two!.args });
    await settle(runId);
    // Only the approved call was made: the second waits for its own answer.
    expect(hits.map((h) => h.url), "actions called before the second confirmation").toEqual(["/prenota"]);
    expect(await ended(runId), "the run went on without the second confirmation").toBe(false);
    expect(second.callId).not.toBe(first.callId);

    // The visitor declines the second: accepted, and it never runs.
    const declined = await answer(runId, token, { callId: second.callId, approved: false });
    expect(declined.status, await declined.text()).toBe(204);
    const evs = await untilEnded(runId);
    expect(evs.filter((e) => e.type === "tool.input_required")).toHaveLength(2);
    expect(hits.map((h) => h.url)).toEqual(["/prenota"]);
  };

  it("control: distinct ids from the provider, the second step is asked again", () => secondIsAskedAgain("distinct-tool"));
  it("no ids from the provider, another tool in the second step", () => secondIsAskedAgain("noid-tool"));
  it("no ids from the provider, the same tool with other arguments in the second step", () => secondIsAskedAgain("noid-args"));
  it("ids that differ only in characters the server drops", () => secondIsAskedAgain("clean-tool"));
  it("ids that differ only before their last 40 characters", () => secondIsAskedAgain("tail-tool"));

  it("a page tool's second call waits for the page's own result", async () => {
    const key = "noid-page";
    const [one, two] = STEPS[key]!;
    const tool = { name: "leggi_modulo", description: "Legge un campo del modulo aperto nella pagina", parameters: { type: "object", properties: { campo: { type: "string" } }, required: ["campo"] } };
    const { token, runId } = await start(key, { clientTools: [tool] });
    const first = await nthEvent(runId, "tool.input_required", 1);
    expect(first).toMatchObject({ kind: "client", name: one!.name, input: one!.args });
    await json(answer(runId, token, { callId: first.callId, output: { valore: "Mario" } }), 204);

    const second = await nthEvent(runId, "tool.input_required", 2);
    expect(second).toMatchObject({ kind: "client", name: two!.name, input: two!.args });
    await settle(runId);
    // The model is not called again before the page answered the second call.
    expect(steps(key).length, "model calls before the page answered the second call").toBe(2);
    expect(second.callId).not.toBe(first.callId);

    const answered = await answer(runId, token, { callId: second.callId, output: { valore: "X-9" } });
    expect(answered.status, await answered.text()).toBe(204);
    await untilEnded(runId);
    const last = steps(key).at(-1)!;
    const results = last.messages.filter((m) => m.role === "tool").map((m) => String(m.content));
    expect(results).toHaveLength(2);
    expect(results[1]).toContain("X-9");
  });
});
