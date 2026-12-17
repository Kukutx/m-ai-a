/**
 * Spike (L9): a run that asks the visitor parks (journal row plus its conversation with the model), frees its slot and
 * goes on when answered, with the same run id and event sequence, also on a new executor after a restart. Each scenario
 * runs twice on the same server: once waiting in its slot (as today), once parked with a restart before the answer.
 * The events, the stored answer, the run's row, the calls made outside and the model calls must be the same.
 * Against Postgres (TEST_DATABASE_URL; its schema is dropped and recreated), with stub models only.
 */
import { createServer, type Server } from "node:http";
import type { AddressInfo } from "node:net";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { generateAdminKey } from "../src/auth/adminKey.js";
import { loadConfig, type Config } from "../src/config.js";
import { createSql, type Sql } from "../src/db/pool.js";
import { migrate } from "../src/db/migrate.js";
import { createTenant, insertAdminKey } from "../src/db/store.js";
import { createApp } from "../src/http/app.js";
import type { Services } from "../src/http/env.js";
import { createLogger } from "../src/lib/log.js";
import { approveMcpTools } from "../src/mcp/approval.js";
import { ModelRegistry } from "../src/models/registry.js";
import type { ChatChunk, ChatModel, ChatRequest } from "../src/models/types.js";
import { createServices } from "../src/services.js";

const DB = process.env.TEST_DATABASE_URL;
const ORIGIN = "https://shop.example";

const INPUTS: Record<string, Record<string, unknown>> = {
  cancel_order: { orderId: "A-42", reason: "changed mind" },
  get_order_status: { orderId: "A-42" },
  get_cart: {},
  handoff_to_human: { reason: "wants a person" },
  desk__lookup: { id: "42" },
};

/**
 * A model that follows the plan written in the question: «steps: a | b,c» calls `a` in its first step, then `b` and
 * `c` together, then answers with what the tools returned. Each step first writes a short line.
 */
class StepModel implements ChatModel {
  readonly id = "steps";
  readonly provider = "test";
  readonly model = "steps";
  calls = 0;
  available() {
    return true;
  }
  async *stream(req: ChatRequest): AsyncIterable<ChatChunk> {
    this.calls++;
    const plan = (/steps: (.*)$/.exec(req.question)?.[1] ?? "").split("|").map((s) => s.trim()).filter(Boolean);
    const lastUser = req.messages.map((m) => m.role).lastIndexOf("user");
    const step = req.messages.slice(lastUser).filter((m) => m.role === "assistant" && m.toolCalls?.length).length;
    const names = plan[step]?.split(",").map((s) => s.trim()) ?? [];
    if (names.length && names.every((n) => req.tools?.some((t) => t.name === n))) {
      yield { type: "text", text: `Step ${step + 1}.` };
      for (const n of names) yield { type: "tool_call", call: { id: `tu_${n}_${step}`, name: n, input: INPUTS[n] ?? {} } };
    } else {
      const last = req.messages.at(-1)!;
      const got = last.role === "tool" ? last.results.map((r) => `${r.isError ? "ERR " : ""}${r.content}`).join(" | ") : "nothing";
      yield { type: "text", text: `Done: ${got} [1]` };
    }
    yield { type: "usage", inputTokens: 10, outputTokens: 5 };
  }
}

/** Helper calls: the question's rewrite, follow-ups, summaries. */
class FastModel implements ChatModel {
  readonly id = "fast-test";
  readonly provider = "test";
  readonly model = "fast";
  calls = 0;
  available() {
    return true;
  }
  async *stream(req: ChatRequest): AsyncIterable<ChatChunk> {
    this.calls++;
    const sys = req.system;
    if (/standalone search query/.test(sys)) yield { type: "text", text: "refund policy duration" };
    else if (/follow-up questions/.test(sys)) yield { type: "text", text: "1. How do I request a refund?\n- What about exchanges?\n" };
    else if (/Summarize a support conversation/.test(sys)) yield { type: "text", text: "- Visitor wants a person" };
    else yield { type: "text", text: "?" };
    yield { type: "usage", inputTokens: 2, outputTokens: 1 };
  }
}

/** A small MCP server (2026-07-28, stateless) with one tool. */
function fakeMcp() {
  const calls: string[] = [];
  const server: Server = createServer((rq, rs) => {
    let raw = "";
    rq.on("data", (c) => (raw += c));
    rq.on("end", () => {
      const m = JSON.parse(raw) as { id?: string; method: string; params?: { name?: string } };
      const reply = (result: unknown) => rs.writeHead(200, { "content-type": "application/json" }).end(JSON.stringify({ jsonrpc: "2.0", id: m.id, result }));
      if (m.method === "server/discover") return reply({ supportedVersions: ["2026-07-28"], capabilities: { tools: {} }, _meta: { "io.modelcontextprotocol/serverInfo": { name: "desk", version: "1" } } });
      if (m.method === "tools/list") return reply({ tools: [{ name: "lookup", description: "Find a case by its number.", inputSchema: { type: "object", properties: { id: { type: "string" } } } }] });
      if (m.method === "tools/call") {
        calls.push(String(m.params?.name));
        return reply({ content: [{ type: "text", text: `case: ${m.params?.name}` }], isError: false });
      }
      rs.writeHead(404, { "content-type": "application/json" }).end(JSON.stringify({ jsonrpc: "2.0", id: m.id ?? null, error: { code: -32601, message: "Method not found" } }));
    });
  });
  return { calls, server };
}

type Mode = "plain" | "parked";
interface Answer {
  body?: Record<string, unknown>;
  /** Pause the widget before answering (resumed once the run ended). */
  pause?: boolean;
  /** Stop the run instead of answering. */
  cancel?: boolean;
}

describe.skipIf(!DB)("a question that waits holds nothing (spike, postgres)", () => {
  let sql: Sql;
  let cfg: Config;
  let models: ModelRegistry;
  const model = new StepModel();
  const fast = new FastModel();
  /** The server instance in use; a restart replaces it. */
  let s: Services;
  let app: ReturnType<typeof createApp>;
  const all: Services[] = [];
  let hitServer: Server;
  let base: string;
  const hits: string[] = [];
  const mcp = fakeMcp();
  let adminKey: string;
  let tenantId: string;
  const widgets: Record<string, string> = {};
  let restarts = 0;

  const start = async () => {
    s = createServices(cfg, { sql, log: createLogger("silent"), models });
    await s.bus.listen();
    app = createApp(s);
    all.push(s);
  };
  /** A deploy: the executor stops (as at shutdown), a new one starts with nothing in memory. */
  const restart = async () => {
    await s.executor.shutdown(2000);
    await start();
    restarts++;
  };
  const req = (method: string, path: string, opts: { token?: string; body?: unknown; admin?: boolean } = {}) =>
    app.request(path, {
      method,
      headers: {
        ...(opts.token ? { authorization: `Bearer ${opts.token}` } : {}),
        ...(opts.body !== undefined ? { "content-type": "application/json" } : {}),
        ...(opts.admin ? {} : { origin: ORIGIN }),
      },
      body: opts.body !== undefined ? JSON.stringify(opts.body) : undefined,
    });
  const json = async (res: Response | Promise<Response>, status?: number) => {
    const r = await res;
    const text = await r.text();
    if (status !== undefined) expect(r.status, text).toBe(status);
    return text ? JSON.parse(text) : null;
  };
  const admin = async (method: string, path: string, body?: unknown) => {
    const r = await req(method, `/v1/admin${path}`, { token: adminKey, body, admin: true });
    const text = await r.text();
    if (r.status >= 300) throw new Error(`${method} ${path}: ${r.status} ${text}`);
    return text ? JSON.parse(text) : null;
  };
  const until = async <T>(f: () => Promise<T | null | undefined | false>, what: string, ms = 10_000): Promise<T> => {
    const deadline = Date.now() + ms;
    while (Date.now() < deadline) {
      const v = await f();
      if (v) return v;
      await new Promise((r) => setTimeout(r, 25));
    }
    throw new Error(`timed out: ${what}`);
  };
  const events = (runId: string) => sql<{ seq: number; type: string; data: Record<string, any> }[]>`SELECT seq, type, data FROM run_events WHERE run_id = ${runId} ORDER BY seq`;

  /** Ids and times differ between two runs: replaced by their order of appearance and a mark. */
  const normalize = (v: unknown, ids: Map<string, string>): unknown => {
    if (typeof v === "string") {
      if (/^\d{4}-\d{2}-\d{2}T\d{2}:\d{2}/.test(v)) return "<time>";
      if (/^[a-z]{2,8}_[A-Za-z0-9_-]{6,}$/.test(v)) {
        if (!ids.has(v)) ids.set(v, `<id${ids.size + 1}>`);
        return ids.get(v);
      }
      return v;
    }
    if (Array.isArray(v)) return v.map((x) => normalize(x, ids));
    if (v && typeof v === "object") return Object.fromEntries(Object.entries(v).map(([k, x]) => [k, normalize(x, ids)]));
    return v;
  };

  /** Asks `question` in a new conversation, answers each question the run puts as given, and returns what can be compared. */
  const drive = async (mode: Mode, widget: string, question: string, answers: Answer[], extra: Record<string, unknown> = {}) => {
    s.executor.parkQuestions = mode === "parked";
    const before = { model: model.calls, fast: fast.calls, hits: hits.length, mcp: mcp.calls.length, parked: 0 };
    const token = (await json(req("POST", "/v1/sessions", { body: { widgetId: widget, anonymousId: "parked-runs-abcdefghijklmnop" } }), 201)).token as string;
    const conv = (await json(req("POST", "/v1/conversations", { token, body: {} }), 201)).id as string;
    const runId = (await json(req("POST", `/v1/conversations/${conv}/runs`, { token, body: { content: question, ...extra } }), 202)).run.id as string;
    for (const [i, a] of answers.entries()) {
      const asked = await until(async () => (await events(runId)).filter((e) => e.type === "tool.input_required")[i], `question ${i + 1} of ${question}`);
      if (mode === "parked") {
        await until(async () => (await sql`SELECT 1 FROM runs WHERE id = ${runId} AND parked_at IS NOT NULL`).length > 0, "parked");
        before.parked++;
        // Parked: nothing of the run is in memory; the slot is free.
        await until(async () => s.executor.activeCount === 0, "slot freed");
        await restart();
        s.executor.parkQuestions = true;
      }
      if (a.pause) await admin("POST", `/widgets/${widget}/pause`, { mode: "notice" });
      if (a.cancel) await json(req("POST", `/v1/runs/${runId}/cancel`, { token }), 202);
      else await json(req("POST", `/v1/runs/${runId}/tool-results`, { token, body: { callId: asked.data.callId, ...a.body } }), 204);
    }
    const run = await until(async () => (await sql`SELECT * FROM runs WHERE id = ${runId} AND finished_at IS NOT NULL`)[0], `end of ${question}`);
    // The last event is written after the row; a moment for it.
    await until(async () => (await events(runId)).some((e) => /^run\.(completed|failed|cancelled)$/.test(e.type)), "final event");
    if (answers.some((a) => a.pause)) await admin("POST", `/widgets/${widget}/resume`);
    const evs = await events(runId);
    const [message] = await sql`SELECT content, citations, tool_calls, status, answer_mode, suggestions FROM messages WHERE id = ${run.assistant_message_id}`;
    const [offer] = await sql`SELECT reason, offer_only FROM handoff_proposals WHERE message_id = ${run.assistant_message_id}`;
    const ids = new Map<string, string>();
    return {
      seqs: evs.map((e) => e.seq),
      events: evs.map((e) => normalize({ type: e.type, data: e.data }, ids)),
      message: normalize(message, ids),
      offer: offer ?? null,
      run: {
        status: run.status,
        error_code: run.error_code,
        input_tokens: run.input_tokens,
        output_tokens: run.output_tokens,
        unanswered: run.unanswered,
        source_count: run.source_count,
        deployment_id: run.deployment_id,
        retrieval_query: run.retrieval_query,
        parked_at: run.parked_at,
      },
      hits: hits.slice(before.hits),
      mcp: mcp.calls.slice(before.mcp),
      modelCalls: model.calls - before.model,
      helperCalls: fast.calls - before.fast,
      parks: before.parked,
    };
  };

  /** Runs a scenario waiting in its slot and parked (with a restart at each question), and checks they match. */
  const same = async (widget: string, question: string, answers: Answer[], extra: Record<string, unknown> = {}) => {
    const plain = await drive("plain", widget, question, answers, extra);
    const parked = await drive("parked", widget, question, answers, extra);
    expect(parked.parks).toBe(answers.length);
    expect(plain.seqs).toEqual(plain.seqs.map((_, i) => i + 1));
    expect(parked.seqs).toEqual(parked.seqs.map((_, i) => i + 1));
    expect(parked.events).toEqual(plain.events);
    expect(parked.message).toEqual(plain.message);
    expect(parked.offer).toEqual(plain.offer);
    expect({ ...parked.run, parked_at: null }).toEqual({ ...plain.run, parked_at: null });
    expect(parked.hits).toEqual(plain.hits);
    expect(parked.mcp).toEqual(plain.mcp);
    // No model call more than without parking (the spike's bar is at most one).
    expect(parked.modelCalls - plain.modelCalls).toBe(0);
    expect(parked.helperCalls - plain.helperCalls).toBe(0);
    measures.push({ question, events: plain.events.length, modelCalls: plain.modelCalls, helperCalls: plain.helperCalls, parks: parked.parks });
    return { plain, parked };
  };
  const measures: { question: string; events: number; modelCalls: number; helperCalls: number; parks: number }[] = [];

  beforeAll(async () => {
    hitServer = createServer((rq, rs) => {
      let body = "";
      rq.on("data", (c) => (body += c));
      rq.on("end", () => {
        hits.push(`${rq.method} ${rq.url}`);
        if (rq.url!.startsWith("/orders/") && rq.method === "GET") rs.writeHead(200, { "content-type": "application/json" }).end(JSON.stringify({ status: "shipped" }));
        else if (rq.url!.endsWith("/cancel")) rs.writeHead(200, { "content-type": "application/json" }).end(JSON.stringify({ cancelled: true }));
        else rs.writeHead(404).end("nope");
      });
    });
    await new Promise<void>((r) => hitServer.listen(0, "127.0.0.1", r));
    base = `http://127.0.0.1:${(hitServer.address() as AddressInfo).port}`;
    await new Promise<void>((r) => mcp.server.listen(0, "127.0.0.1", r));
    const mcpUrl = `http://127.0.0.1:${(mcp.server.address() as AddressInfo).port}/mcp`;

    sql = createSql(DB!, 8);
    await sql.unsafe("DROP SCHEMA IF EXISTS public CASCADE; CREATE SCHEMA public;");
    await migrate(sql);
    cfg = loadConfig({
      SECRET_KEY: "test-secret-key-0123456789abcdefghijkl",
      DATABASE_URL: DB,
      LOG_LEVEL: "silent",
      SERVE_WIDGET: "false",
      SERVE_CONSOLE: "false",
      OUTBOUND_ALLOW_PRIVATE_NETWORKS: "true",
      RATE_LIMIT_RUNS_PER_MINUTE: "1000",
    });
    models = new ModelRegistry({ deployments: [{ id: "extractive", provider: "builtin-extractive" }], aliases: { standard: ["extractive"] } });
    models.register(model, ["agent"]);
    models.register(fast, ["fast"]);
    await start();
    tenantId = await createTenant(sql, "Parked runs");
    const k = generateAdminKey();
    await insertAdminKey(sql, tenantId, "test", k.hash, k.prefix);
    adminKey = k.key;

    const src = await admin("POST", "/sources", { name: "Docs", type: "manual" });
    await admin("PUT", `/sources/${src.id}/documents`, { title: "Orders", content: "An order can be cancelled until it ships. Steps: ask the shop." });
    const status = await admin("POST", "/actions", {
      name: "get_order_status",
      title: "Checking your order",
      description: "Look up the shipping status of an order by its id.",
      method: "GET",
      url: `${base}/orders/{orderId}`,
      parameters: { type: "object", properties: { orderId: { type: "string", minLength: 1 } }, required: ["orderId"] },
    });
    const cancel = await admin("POST", "/actions", {
      name: "cancel_order",
      title: "Cancelling your order",
      description: "Cancel an order.",
      method: "POST",
      url: `${base}/orders/{orderId}/cancel`,
      parameters: { type: "object", properties: { orderId: { type: "string" }, reason: { type: "string" } }, required: ["orderId"] },
      confirm: true,
    });
    const server = await admin("POST", "/mcp-servers", { name: "desk", title: "Help desk", url: mcpUrl, confirm: true });
    const lookup = (await admin("GET", `/mcp-servers/${server.id}/tools`)).tools.find((t: { name: string }) => t.name === "lookup");
    await approveMcpTools(sql, tenantId, server.id, [{ name: "lookup", digest: lookup.current.digest, confirm: true }], "owner@example.com");

    const assistant = async (name: string, handoff: Record<string, unknown>) =>
      (await admin("POST", "/assistants", { name, modelAlias: "agent", sourceIds: [src.id], actionIds: [status.id, cancel.id], mcpServerIds: [server.id], handoff })).id as string;
    const widget = async (assistantId: string) => (await admin("POST", "/widgets", { assistantId, name: "Shop", allowedOrigins: [ORIGIN] })).widget.id as string;
    const handoff = { enabled: true, message: "Our team will email you.", url: "https://shop.example/contact", label: null };
    widgets.shop = await widget(await assistant("Shop", { ...handoff, confirm: false }));
    widgets.askFirst = await widget(await assistant("Shop, asking first", { ...handoff, confirm: true }));
  });

  afterAll(async () => {
    hitServer?.close();
    mcp.server.close();
    if (!sql) return;
    try {
      for (const x of all) await x.executor.shutdown(1000);
      // The measures, for the report.
      console.log(`PARK-MEASURES ${JSON.stringify({ restarts, measures })}`);
    } finally {
      await sql.end({ timeout: 5 });
    }
  });

  it("agent: an action the visitor approves", async () => {
    const { parked } = await same(widgets.shop!, "Please cancel it. steps: cancel_order", [{ body: { approved: true } }]);
    expect(parked.hits).toEqual(["POST /orders/A-42/cancel"]);
    expect(parked.run.status).toBe("completed");
  });

  it("agent: an action the visitor declines", async () => {
    const { parked } = await same(widgets.shop!, "Please cancel it. steps: cancel_order", [{ body: { approved: false } }]);
    expect(parked.hits).toEqual([]);
  });

  it("agent: a tool of the page", async () => {
    const tools = { clientTools: [{ name: "get_cart", description: "Items in the visitor's cart", parameters: { type: "object", properties: {} } }] };
    const { parked } = await same(widgets.shop!, "What is in my cart? steps: get_cart", [{ body: { output: { items: 2, total: "19.90 EUR" } } }], tools);
    expect(String((parked.message as { content: string }).content)).toContain("19.90 EUR");
  });

  it("agent: a call made before the question in the same step, and a second question in the next step", async () => {
    const tools = { clientTools: [{ name: "get_cart", description: "Items in the visitor's cart", parameters: { type: "object", properties: {} } }] };
    const { parked } = await same(widgets.shop!, "Check and cancel. steps: get_order_status,cancel_order | get_cart", [{ body: { approved: true } }, { body: { output: { items: 1 } } }], tools);
    expect(parked.hits).toEqual(["GET /orders/A-42", "POST /orders/A-42/cancel"]);
    expect(parked.parks).toBe(2);
  });

  it("widgetPause: the visitor approves after a pause; the action is not performed, the run stops", async () => {
    const { parked } = await same(widgets.shop!, "Please cancel it. steps: cancel_order", [{ body: { approved: true }, pause: true }]);
    expect(parked.hits).toEqual([]);
    expect(parked.run).toMatchObject({ status: "cancelled", error_code: "widget_paused" });
  });

  it("mcpApproval: a tool of an MCP server the visitor approves", async () => {
    const { parked } = await same(widgets.shop!, "Find the case. steps: desk__lookup", [{ body: { approved: true } }]);
    expect(parked.mcp).toEqual(["lookup"]);
  });

  it("handoffConfirm: the offer of a person made before the question, then an action approved", async () => {
    const { parked } = await same(widgets.askFirst!, "Cancel and a person. steps: handoff_to_human | cancel_order", [{ body: { approved: true } }]);
    expect(parked.offer).not.toBeNull();
    expect(parked.events.map((e) => (e as { type: string }).type)).toContain("handoff.proposed");
  });

  it("handoffConfirm: an action approved, then the offer of a person", async () => {
    const { parked } = await same(widgets.askFirst!, "A person after. steps: cancel_order | handoff_to_human", [{ body: { approved: true } }]);
    expect(parked.offer).not.toBeNull();
  });

  it("a stop while the question waits ends the run as stopped, as before", async () => {
    const { parked } = await same(widgets.shop!, "Please cancel it. steps: cancel_order", [{ cancel: true }]);
    expect(parked.run.status).toBe("cancelled");
    expect(parked.hits).toEqual([]);
  });

  it("a question past its expiry (from the row) goes on as not confirmed, without an answer", async () => {
    s.executor.parkQuestions = true;
    const token = (await json(req("POST", "/v1/sessions", { body: { widgetId: widgets.shop, anonymousId: "parked-runs-abcdefghijklmnop" } }), 201)).token as string;
    const conv = (await json(req("POST", "/v1/conversations", { token, body: {} }), 201)).id as string;
    const runId = (await json(req("POST", `/v1/conversations/${conv}/runs`, { token, body: { content: "Please cancel it. steps: cancel_order" } }), 202)).run.id as string;
    await until(async () => (await sql`SELECT 1 FROM runs WHERE id = ${runId} AND parked_at IS NOT NULL`).length > 0, "parked");
    // Not due yet: nothing goes on.
    expect(await s.executor.resumeDue()).toBe(0);
    await sql`UPDATE run_inputs SET expires_at = now() - interval '1 second' WHERE run_id = ${runId}`;
    await restart();
    expect(await s.executor.resumeDue()).toBe(1);
    await until(async () => (await sql`SELECT 1 FROM runs WHERE id = ${runId} AND finished_at IS NOT NULL`).length > 0, "end");
    const [m] = await sql<{ content: string }[]>`SELECT m.content FROM messages m JOIN runs r ON r.assistant_message_id = m.id WHERE r.id = ${runId}`;
    expect(m!.content).toContain("did not confirm the action in time");
    // A late answer is refused: the question is closed.
    const callId = (await events(runId)).find((e) => e.type === "tool.input_required")!.data.callId as string;
    await json(req("POST", `/v1/runs/${runId}/tool-results`, { token, body: { callId, approved: true } }), 409);
  });

  it("a parked run is not reaped as lost, and holds no place", async () => {
    s.executor.parkQuestions = true;
    const token = (await json(req("POST", "/v1/sessions", { body: { widgetId: widgets.shop, anonymousId: "parked-runs-abcdefghijklmnop" } }), 201)).token as string;
    const conv = (await json(req("POST", "/v1/conversations", { token, body: {} }), 201)).id as string;
    const runId = (await json(req("POST", `/v1/conversations/${conv}/runs`, { token, body: { content: "Please cancel it. steps: cancel_order" } }), 202)).run.id as string;
    await until(async () => (await sql`SELECT 1 FROM runs WHERE id = ${runId} AND parked_at IS NOT NULL`).length > 0, "parked");
    await sql`UPDATE runs SET heartbeat_at = now() - interval '1 hour' WHERE id = ${runId}`;
    expect(await s.executor.reapStale(1000)).toBe(0);
    await until(async () => s.executor.activeCount === 0, "slot freed");
    expect(s.executor.queuedCount).toBe(0);
    // The visitor still sees it as running (the widget follows it after a reload).
    expect((await json(req("GET", `/v1/conversations/${conv}`, { token }), 200)).activeRunId).toBe(runId);
    const callId = (await events(runId)).find((e) => e.type === "tool.input_required")!.data.callId as string;
    await json(req("POST", `/v1/runs/${runId}/tool-results`, { token, body: { callId, approved: true } }), 204);
    await until(async () => (await sql`SELECT 1 FROM runs WHERE id = ${runId} AND status = 'completed'`).length > 0, "completed");
  });
});
