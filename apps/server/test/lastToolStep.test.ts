/**
 * The last step of a tool loop (1.0.52). Its transcript holds the model's tool calls and their results, and Anthropic's
 * API refuses such a request without the tools defined (400 "Requests which include `tool_use` or `tool_result` blocks
 * must define tools."): the router then went on to the quotes, so a question that took every search step got quotes
 * instead of the model's answer. The last step keeps the tools defined with none to be called. The real Anthropic
 * adapter talks to a fake API that applies that rule and keeps searching while it may; the quotes come after it in the
 * alias, as on a server with one model. Adapters: how each provider is told that no tool may be called (Anthropic:
 * tool_choice none with the tools; the others: no tools, as before).
 * The preview and widget parts need TEST_DATABASE_URL (the schema is dropped and recreated); skipped otherwise.
 */
import { createServer, type ServerResponse } from "node:http";
import type { AddressInfo } from "node:net";
import { afterAll, beforeAll, beforeEach, describe, expect, it } from "vitest";
import { generateAdminKey } from "../src/auth/adminKey.js";
import { loadConfig } from "../src/config.js";
import { createSql, type Sql } from "../src/db/pool.js";
import { migrate } from "../src/db/migrate.js";
import { createTenant, insertAdminKey } from "../src/db/store.js";
import { createApp } from "../src/http/app.js";
import type { Services } from "../src/http/env.js";
import { createLogger } from "../src/lib/log.js";
import { AnthropicChat } from "../src/models/anthropic.js";
import { GeminiChat } from "../src/models/gemini.js";
import { OpenAICompatibleChat } from "../src/models/openaiCompatible.js";
import { ModelRegistry } from "../src/models/registry.js";
import { ModelError, type ChatChunk, type ChatModel, type ChatRequest } from "../src/models/types.js";
import { HANDOFF_TOOL, PAST_STEP_CALLS, SEARCH_TOOL, STEP_CALLS } from "../src/runs/tools.js";
import { createServices } from "../src/services.js";

const DB = process.env.TEST_DATABASE_URL;
const ORIGIN = "https://www.comune.example";
const ANSWER = "Va fatta la denuncia, poi si chiede una nuova carta in Comune.";
const REFUSAL = "Requests which include `tool_use` or `tool_result` blocks must define tools.";

type Block = { type: string; [k: string]: unknown };
type Body = { messages: { role: string; content: string | Block[] }[]; tools?: { name: string }[]; tool_choice?: { type: string } };

/** What the fake API was sent, and how many requests it refused. */
const api = { bodies: [] as Body[], refused: 0 };
const sse = (res: ServerResponse, type: string, data: object) => res.write(`event: ${type}\ndata: ${JSON.stringify({ type, ...data })}\n\n`);
const hasToolBlocks = (b: Body) => b.messages.some((m) => Array.isArray(m.content) && m.content.some((c) => c.type === "tool_use" || c.type === "tool_result"));

/**
 * Anthropic's Messages API as far as this needs: it refuses tool blocks without tools (400, as the real one does), and
 * a model that has a search tool it may call searches again, a thinking block before each call, like a model that does
 * not find what it looks for. Without a tool to call it answers.
 */
const anthropicApi = createServer((rq, res) => {
  let raw = "";
  rq.on("data", (c: Buffer) => (raw += c.toString("utf8")));
  rq.on("end", () => {
    const body = JSON.parse(raw) as Body;
    api.bodies.push(body);
    if (hasToolBlocks(body) && !body.tools?.length) {
      api.refused++;
      res.writeHead(400, { "content-type": "application/json" }).end(JSON.stringify({ type: "error", error: { type: "invalid_request_error", message: REFUSAL } }));
      return;
    }
    const n = api.bodies.length;
    res.writeHead(200, { "content-type": "text/event-stream" });
    sse(res, "message_start", { message: { id: `msg_${n}`, type: "message", role: "assistant", content: [], model: "claude-t", stop_reason: null, stop_sequence: null, usage: { input_tokens: 100, output_tokens: 1 } } });
    const search = body.tools?.some((t) => t.name === SEARCH_TOOL) && body.tool_choice?.type !== "none";
    if (search) {
      sse(res, "content_block_start", { index: 0, content_block: { type: "thinking", thinking: "", signature: "" } });
      sse(res, "content_block_delta", { index: 0, delta: { type: "signature_delta", signature: `sig_${n}` } });
      sse(res, "content_block_stop", { index: 0 });
      sse(res, "content_block_start", { index: 1, content_block: { type: "tool_use", id: `toolu_${n}`, name: SEARCH_TOOL, input: {} } });
      sse(res, "content_block_delta", { index: 1, delta: { type: "input_json_delta", partial_json: JSON.stringify({ query: `carta d'identità smarrita ${n}` }) } });
      sse(res, "content_block_stop", { index: 1 });
      sse(res, "message_delta", { delta: { stop_reason: "tool_use", stop_sequence: null }, usage: { output_tokens: 20 } });
    } else {
      sse(res, "content_block_start", { index: 0, content_block: { type: "text", text: "" } });
      sse(res, "content_block_delta", { index: 0, delta: { type: "text_delta", text: ANSWER } });
      sse(res, "content_block_stop", { index: 0 });
      sse(res, "message_delta", { delta: { stop_reason: "end_turn", stop_sequence: null }, usage: { output_tokens: 20 } });
    }
    sse(res, "message_stop", {});
    res.end();
  });
});

/** A provider that calls a tool even when none may be called: it searches, then asks for a person on the last step. */
class IgnoresChoice implements ChatModel {
  readonly id = "ignores";
  readonly provider = "test";
  readonly model = "ignores";
  available() {
    return true;
  }
  async *stream(req: ChatRequest): AsyncIterable<ChatChunk> {
    if (!req.tools?.length) yield { type: "text", text: "ok" };
    else if (req.toolChoice === "none") {
      yield { type: "text", text: ANSWER };
      yield { type: "tool_call", call: { id: "handoff", name: HANDOFF_TOOL, input: {} } };
    } else yield { type: "tool_call", call: { id: `search_${req.messages.length}`, name: SEARCH_TOOL, input: { query: "carta d'identità" } } };
    yield { type: "usage", inputTokens: 1, outputTokens: 1 };
  }
}

/** A model going round in circles: forty searches in one step, then an answer; what it read is kept. */
class ManyCalls implements ChatModel {
  readonly id = "many";
  readonly provider = "test";
  readonly model = "many";
  read: { content: string; isError: boolean }[] = [];
  available() {
    return true;
  }
  async *stream(req: ChatRequest): AsyncIterable<ChatChunk> {
    const last = req.messages.at(-1)!;
    if (last.role === "tool") {
      this.read = last.results.map((r) => ({ content: r.content, isError: r.isError }));
      yield { type: "text", text: ANSWER };
    } else if (!req.tools?.length) yield { type: "text", text: "ok" };
    else for (let i = 0; i < 40; i++) yield { type: "tool_call", call: { id: `s_${i}`, name: SEARCH_TOOL, input: { query: `carta d'identità ${i}` } } };
    yield { type: "usage", inputTokens: 1, outputTokens: 1 };
  }
}

/** A gateway whose refusal repeats the key it was called with. */
class QuotesItsKey implements ChatModel {
  readonly id = "leaky";
  readonly provider = "test";
  readonly model = "leaky";
  available() {
    return true;
  }
  // eslint-disable-next-line require-yield
  async *stream(): AsyncIterable<ChatChunk> {
    throw new ModelError("refused: Authorization: Bearer abcdef0123456789abcdef", false);
  }
}

/** The requests of the answer (the ones offered the search tool), in order. */
const answerSteps = () => api.bodies.filter((b) => b.tools?.some((t) => t.name === SEARCH_TOOL) || hasToolBlocks(b));

describe("how each provider is told that no tool may be called", () => {
  const tools = [{ name: SEARCH_TOOL, description: "Search", parameters: { type: "object", properties: {} } }];
  const req = (o: Partial<ChatRequest>): ChatRequest => ({
    system: "s",
    messages: [{ role: "user", content: "q" }],
    question: "q",
    sources: [],
    maxOutputTokens: 100,
    signal: new AbortController().signal,
    ...o,
  });
  /** The body the adapter sends (the fake answers 500: only the request matters). */
  const sent = async (m: (f: typeof fetch) => ChatModel, r: ChatRequest) => {
    let body: Record<string, unknown> = {};
    const f = (async (_url: string, init: RequestInit) => {
      body = JSON.parse(String(init.body)) as Record<string, unknown>;
      return new Response('{"error":{"message":"down"}}', { status: 500, headers: { "content-type": "application/json" } });
    }) as unknown as typeof fetch;
    try {
      for await (const _ of m(f).stream(r));
    } catch {
      // expected: the fake answers 500
    }
    return body;
  };
  const anthropic = (f: typeof fetch) => new AnthropicChat({ id: "a", model: "claude-t", apiKey: "sk-test", serverFallback: false, fetch: f } as never);
  const openai = (f: typeof fetch) => new OpenAICompatibleChat({ id: "o", model: "m", baseUrl: "https://api.example.com/v1", requiresKey: false, fetch: f });
  const gemini = (f: typeof fetch) => new GeminiChat({ id: "g", model: "gemini-2.5-flash", backend: { kind: "gemini", apiKey: "AIzaSyTestKey000000000000000000000000000" }, fetch: f });

  it("Anthropic: the tools, with tool_choice none", async () => {
    const last = await sent(anthropic, req({ tools, toolChoice: "none" }));
    expect((last.tools as unknown[]).length).toBe(1);
    expect(last.tool_choice).toEqual({ type: "none" });
    const other = await sent(anthropic, req({ tools }));
    expect((other.tools as unknown[]).length).toBe(1);
    expect(other.tool_choice).toBeUndefined();
  });

  it("OpenAI-compatible and Gemini: no tools", async () => {
    for (const m of [openai, gemini]) {
      const last = await sent(m, req({ tools, toolChoice: "none" }));
      // The request was sent (its transcript is there), without the tools.
      expect(last.messages ?? last.contents).toBeDefined();
      expect(last.tools).toBeUndefined();
      expect(last.tool_choice).toBeUndefined();
      expect(last.toolConfig).toBeUndefined();
      expect((await sent(m, req({ tools }))).tools).toHaveLength(1);
    }
  });
});

describe.skipIf(!DB)("the last step of a tool loop (postgres)", () => {
  let sql: Sql;
  let s: Services;
  let app: ReturnType<typeof createApp>;
  let adminKey: string;
  let token: string;
  let assistantId: string;
  let sourceId: string;
  let ignoring: { assistantId: string; token: string };
  let circling: { assistantId: string; token: string };
  let leaking: { assistantId: string; token: string };
  const many = new ManyCalls();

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
  const admin = (method: string, path: string, body?: unknown, status?: number) => json(req(method, `/v1/admin${path}`, { token: adminKey, body }), status);

  beforeAll(async () => {
    await new Promise<void>((r) => anthropicApi.listen(0, "127.0.0.1", r));
    const port = (anthropicApi.address() as AddressInfo).port;
    sql = createSql(DB!, 5);
    await sql.unsafe("DROP SCHEMA IF EXISTS public CASCADE; CREATE SCHEMA public;");
    await migrate(sql);
    const cfg = loadConfig({ SECRET_KEY: "test-secret-key-0123456789abcdefghijkl", DATABASE_URL: DB, LOG_LEVEL: "silent", SERVE_WIDGET: "false", SERVE_CONSOLE: "false", RATE_LIMIT_RUNS_PER_MINUTE: "1000" });
    // One language model, then the quotes: what answers when the model refuses the request.
    const models = new ModelRegistry({ deployments: [{ id: "extractive", provider: "builtin-extractive" }], aliases: { standard: ["extractive"] } });
    models.register(new AnthropicChat({ id: "claude-t", model: "claude-t", apiKey: "sk-test", baseUrl: `http://127.0.0.1:${port}`, serverFallback: false }), ["standard"]);
    models.register(new IgnoresChoice(), ["ignores"]);
    models.register(many, ["many"]);
    models.register(new QuotesItsKey(), ["leaky"]);
    s = createServices(cfg, { sql, log: createLogger("silent"), models });
    app = createApp(s);
    const tenantId = await createTenant(sql, "Comune");
    const k = generateAdminKey();
    await insertAdminKey(sql, tenantId, "ci", k.hash, k.prefix);
    adminKey = k.key;
    const src = await admin("POST", "/sources", { name: "Sito", type: "manual" }, 201);
    sourceId = src.id;
    await admin("PUT", `/sources/${src.id}/documents`, { title: "Carta d'identità", content: "La carta d'identità elettronica si chiede all'ufficio anagrafe del Comune, su appuntamento." }, 200);
    const a = await admin("POST", "/assistants", { name: "Comune", sourceIds: [src.id], agenticSearch: true, followUps: false, queryRewrite: false }, 201);
    assistantId = a.id;
    const w = await admin("POST", "/widgets", { assistantId, name: "Portale", allowedOrigins: [ORIGIN] }, 201);
    token = (await json(req("POST", "/v1/sessions", { body: { widgetId: w.widget.id, anonymousId: "last-step-test-abcdefghijklmnop" } }), 201)).token;
    const handoff = { enabled: true, message: "Un operatore ti risponderà al più presto.", url: null, label: null, confirm: false };
    const other = await admin("POST", "/assistants", { name: "Altro", modelAlias: "ignores", sourceIds: [src.id], agenticSearch: true, followUps: false, queryRewrite: false, handoff }, 201);
    const ow = await admin("POST", "/widgets", { assistantId: other.id, name: "Altro", allowedOrigins: [ORIGIN] }, 201);
    ignoring = { assistantId: other.id, token: (await json(req("POST", "/v1/sessions", { body: { widgetId: ow.widget.id, anonymousId: "last-step-ignores-abcdefghijklmnop" } }), 201)).token };
  });

  /** An assistant on `alias`, with a widget and a session of its own. */
  const assistantOn = async (alias: string) => {
    const a = await admin("POST", "/assistants", { name: alias, modelAlias: alias, sourceIds: [sourceId], agenticSearch: true, followUps: false, queryRewrite: false }, 201);
    const w = await admin("POST", "/widgets", { assistantId: a.id, name: alias, allowedOrigins: [ORIGIN] }, 201);
    return { assistantId: a.id as string, token: (await json(req("POST", "/v1/sessions", { body: { widgetId: w.widget.id, anonymousId: `step-${alias}-abcdefghijklmnop` } }), 201)).token as string };
  };

  /** Asks in a new conversation of the widget whose session is `t`; the run's status and the answer. */
  const ask = async (t: string, content: string) => {
    const conv = (await json(req("POST", "/v1/conversations", { token: t, body: {} }), 201)).id as string;
    const r = await json(req("POST", `/v1/conversations/${conv}/runs`, { token: t, body: { content } }), 202);
    let run: { status: string } = { status: "queued" };
    for (let i = 0; i < 400 && (run.status === "queued" || run.status === "running"); i++) {
      await new Promise((ok) => setTimeout(ok, 25));
      run = await json(req("GET", `/v1/runs/${r.run.id}`, { token: t }));
    }
    const msgs = await json(req("GET", `/v1/conversations/${conv}/messages`, { token: t }));
    return { status: run.status, message: msgs.items.at(-1) as { content: string; handoff?: unknown } };
  };

  beforeEach(() => {
    api.bodies = [];
    api.refused = 0;
  });

  afterAll(async () => {
    await new Promise<void>((r) => anthropicApi.close(() => r()));
    if (!sql) return;
    try {
      await s?.executor.shutdown(1000);
    } finally {
      await sql.end({ timeout: 5 });
    }
  });

  it("a preview that took every search step is the model's answer, not quotes", async () => {
    const p = await admin("POST", "/assistants/preview", { assistantId, draft: {}, question: "Ho perso la carta d'identità, come faccio?" }, 200);
    expect(api.refused).toBe(0);
    expect(p.answer).toBe(ANSWER);
    const steps = answerSteps();
    // Three searches, then the answer: the tools still defined, none to be called.
    expect(steps).toHaveLength(4);
    expect(steps.slice(0, 3).every((b) => b.tool_choice === undefined)).toBe(true);
    expect(steps[3]!.tools?.map((t) => t.name)).toContain(SEARCH_TOOL);
    expect(steps[3]!.tool_choice).toEqual({ type: "none" });
    // The model's own turns go back as they came, thinking included.
    const replayed = steps[3]!.messages.filter((m) => m.role === "assistant").map((m) => (m.content as Block[]).map((c) => c.type).join(","));
    expect(replayed).toEqual(["thinking,tool_use", "thinking,tool_use", "thinking,tool_use"]);
  });

  it("a widget answer that took every search step is the model's answer, not quotes", async () => {
    const { status, message } = await ask(token, "Mi hanno rubato la carta d'identità, cosa devo fare?");
    expect(status).toBe("completed");
    expect(api.refused).toBe(0);
    expect(message.content).toBe(ANSWER);
    const steps = answerSteps();
    // Five searches, then the answer.
    expect(steps).toHaveLength(6);
    expect(steps[5]!.tools?.map((t) => t.name)).toContain(SEARCH_TOOL);
    expect(steps[5]!.tool_choice).toEqual({ type: "none" });
    // The same deployment reads its own turns back as it wrote them, thinking included.
    const replayed = steps[5]!.messages.filter((m) => m.role === "assistant").map((m) => (m.content as Block[]).map((c) => c.type).join(","));
    expect(replayed).toEqual(Array(5).fill("thinking,tool_use"));
  });

  it("runs no tool a provider calls on the last step all the same", async () => {
    const p = await admin("POST", "/assistants/preview", { assistantId: ignoring.assistantId, draft: {}, question: "Ho perso la carta d'identità, come faccio?" }, 200);
    expect(p.answer).toBe(ANSWER);
    expect(p.handoff).toBe(false);
    const { status, message } = await ask(ignoring.token, "Ho perso la carta d'identità, come faccio?");
    expect(status).toBe("completed");
    expect(message.content).toBe(ANSWER);
    // The searches ran, the request for a person did not.
    const [row] = await sql<{ tool_calls: { name: string }[] | null }[]>`
      SELECT m.tool_calls FROM messages m JOIN conversations c ON c.id = m.conversation_id
      WHERE c.assistant_id = ${ignoring.assistantId} AND m.role = 'assistant' ORDER BY m.created_at DESC LIMIT 1`;
    expect(row!.tool_calls?.map((t) => t.name)).toEqual(Array(5).fill(SEARCH_TOOL));
  });

  it("runs only so many of the calls a model writes in one step, and answers the others", async () => {
    circling = await assistantOn("many");
    const { status, message } = await ask(circling.token, "Ho perso la carta d'identità, come faccio?");
    expect(status).toBe("completed");
    expect(message.content).toBe(ANSWER);
    // Every call has its result, as the providers ask; only the first ones were run.
    const checkRead = () => {
      expect(many.read).toHaveLength(40);
      expect(many.read.slice(0, STEP_CALLS).some((r) => r.content === PAST_STEP_CALLS)).toBe(false);
      expect(many.read.slice(STEP_CALLS).every((r) => r.isError && r.content === PAST_STEP_CALLS)).toBe(true);
    };
    checkRead();
    const [row] = await sql<{ tool_calls: { name: string }[] | null }[]>`
      SELECT m.tool_calls FROM messages m JOIN conversations c ON c.id = m.conversation_id
      WHERE c.assistant_id = ${circling.assistantId} AND m.role = 'assistant'`;
    expect(row!.tool_calls).toHaveLength(STEP_CALLS);
    many.read = [];
    const p = await admin("POST", "/assistants/preview", { assistantId: circling.assistantId, draft: {}, question: "Ho perso la carta d'identità, come faccio?" }, 200);
    expect(p.answer).toBe(ANSWER);
    checkRead();
  });

  it("stores why an answer failed without the key the other server repeated", async () => {
    leaking = await assistantOn("leaky");
    expect((await ask(leaking.token, "Ho perso la carta d'identità, come faccio?")).status).toBe("failed");
    const [run] = await sql<{ error_message: string }[]>`
      SELECT r.error_message FROM runs r JOIN conversations c ON c.id = r.conversation_id WHERE c.assistant_id = ${leaking.assistantId}`;
    expect(run!.error_message).toContain("refused");
    expect(run!.error_message).not.toContain("abcdef0123456789");
  });
});
