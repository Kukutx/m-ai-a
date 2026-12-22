/**
 * A call that acts elsewhere (an action, an MCP tool, a page tool) ends done, not done, or unknown. Unknown: the
 * request may have reached the other side but no clear answer came back. The model is told so, the server does not
 * send it again in the answer, and the answer's journal (its message's tool calls) keeps what was done or may have
 * been, also when the answer is cut short. Against local HTTP endpoints; the runs against Postgres (TEST_DATABASE_URL).
 */
import { createServer, type IncomingMessage, type Server, type ServerResponse } from "node:http";
import type { AddressInfo } from "node:net";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { callAction, writes, type ActionRow } from "../src/actions/actions.js";
import { generateAdminKey } from "../src/auth/adminKey.js";
import { loadConfig } from "../src/config.js";
import { createSql, type Sql } from "../src/db/pool.js";
import { migrate } from "../src/db/migrate.js";
import { createTenant, insertAdminKey } from "../src/db/store.js";
import { createApp } from "../src/http/app.js";
import type { Services } from "../src/http/env.js";
import { FetchBlockedError } from "../src/knowledge/safeFetch.js";
import { createLogger } from "../src/lib/log.js";
import { callMayHaveRun, McpClient, McpOutcomeUnknown, McpRpcError } from "../src/mcp/client.js";
import { mcpProblem } from "../src/mcp/servers.js";
import { ModelRegistry } from "../src/models/registry.js";
import type { ChatChunk, ChatModel, ChatRequest } from "../src/models/types.js";
import { interruptedNote } from "../src/runs/executor.js";
import { mayHaveArrived, NOT_REPEATED } from "../src/runs/outcome.js";
import { createServices } from "../src/services.js";

const DB = process.env.TEST_DATABASE_URL;
const ORIGIN = "https://shop.example";

const listen = async (handler: (rq: IncomingMessage, rs: ServerResponse, body: string) => void): Promise<{ server: Server; base: string }> => {
  const server = createServer((rq, rs) => {
    let body = "";
    rq.on("data", (c) => (body += c));
    rq.on("end", () => handler(rq, rs, body));
  });
  await new Promise<void>((r) => server.listen(0, "127.0.0.1", r));
  return { server, base: `http://127.0.0.1:${(server.address() as AddressInfo).port}` };
};

/** A port nobody listens on: opened, then closed. */
const closedPort = async (): Promise<string> => {
  const { server, base } = await listen(() => undefined);
  await new Promise((r) => server.close(r));
  return base;
};

/** Answers by path: /ok 200, /fail 500, /missing 404, /slow never (the caller times out), /drop closes the connection. */
const behave = (rq: IncomingMessage, rs: ServerResponse) => {
  const path = rq.url ?? "";
  if (path.startsWith("/ok")) rs.writeHead(200, { "content-type": "application/json" }).end(JSON.stringify({ ok: path }));
  else if (path.startsWith("/fail")) rs.writeHead(500).end("internal error");
  else if (path.startsWith("/missing")) rs.writeHead(404).end("no such order");
  else if (path.startsWith("/drop")) rq.socket.destroy();
  // /slow: no answer.
};

describe("what may have reached the other side", () => {
  it("tells failures before the request was sent from those after", () => {
    const wrapped = (code: string) => new TypeError("fetch failed", { cause: Object.assign(new Error(code), { code }) });
    for (const code of ["ECONNREFUSED", "ENOTFOUND", "EAI_AGAIN", "UND_ERR_CONNECT_TIMEOUT", "CERT_HAS_EXPIRED"]) expect(mayHaveArrived(wrapped(code)), code).toBe(false);
    for (const code of ["ECONNRESET", "UND_ERR_SOCKET", "UND_ERR_HEADERS_TIMEOUT", "UND_ERR_BODY_TIMEOUT", "EPIPE"]) expect(mayHaveArrived(wrapped(code)), code).toBe(true);
    // Refused by the guard before the request, or at the address lookup; an answer too large came after it.
    expect(mayHaveArrived(new FetchBlockedError("blocked address"))).toBe(false);
    expect(mayHaveArrived(new TypeError("fetch failed", { cause: new FetchBlockedError("blocked address") }))).toBe(false);
    expect(mayHaveArrived(new FetchBlockedError("response exceeds 1048576 bytes", false, true))).toBe(true);
    expect(mayHaveArrived(new DOMException("The operation was aborted due to timeout", "TimeoutError"))).toBe(true);
    expect(mayHaveArrived(new Error("something else"))).toBe(true);
  });

  it("reads an MCP tool call as possibly run unless the server refused it", () => {
    expect(callMayHaveRun(new McpRpcError(-32602, "invalid params", 200))).toBe(false);
    expect(callMayHaveRun(new McpRpcError(-32601, "HTTP 404", 404))).toBe(false);
    expect(callMayHaveRun(new McpRpcError(-32603, "HTTP 403", 403))).toBe(false);
    expect(callMayHaveRun(new McpRpcError(-32603, "internal error", 200))).toBe(true);
    expect(callMayHaveRun(new McpRpcError(-32603, "HTTP 502", 502))).toBe(true);
    expect(callMayHaveRun(new McpRpcError(-32000, "server error", 200))).toBe(true);
    expect(callMayHaveRun(new TypeError("fetch failed", { cause: Object.assign(new Error("refused"), { code: "ECONNREFUSED" }) }))).toBe(false);
  });

  it("says what an answer cut short did, and what it may have done", () => {
    expect(interruptedNote([{ name: "book", isError: false, outcome: "done" }, { name: "refund", isError: true, outcome: "unknown" }, { name: "lookup", isError: true, outcome: "not_done" }])).toBe(
      "[This answer was cut short before it was finished. Already done: book. Outcome unknown, so not to be repeated by itself: refund.]",
    );
    expect(interruptedNote([{ name: "book", isError: false, outcome: "done" }, { name: "book", isError: false, outcome: "done" }])).toBe("[This answer was cut short before it was finished. Already done: book.]");
  });
});

describe("an action's outcome", () => {
  let server: Server;
  let base: string;
  beforeAll(async () => ({ server, base } = await listen(behave)));
  afterAll(() => server?.close());

  const row = (method: string, url: string): ActionRow =>
    ({
      id: "act_1",
      tenant_id: "ten_1",
      name: "act",
      title: "Act",
      description: "d",
      parameters: { type: "object", properties: {} },
      method,
      url,
      headers: null,
      header_names: [],
      confirm: false,
      require_user: false,
      timeout_ms: 1000,
      enabled: true,
    }) as unknown as ActionRow;
  const call = (method: string, url: string) => callAction(row(method, url), {}, { key: Buffer.alloc(32), signingSecret: null, caller: { subjectKind: "anonymous", subjectId: "v1" } as never, allowPrivate: true });

  it("is unknown for a write that got a server error, no answer in time, or a dropped connection", async () => {
    for (const path of ["/fail", "/slow", "/drop"]) {
      for (const method of ["POST", "PUT", "PATCH", "DELETE"]) {
        const r = await call(method, `${base}${path}`);
        expect(r, `${method} ${path}`).toMatchObject({ isError: true, unknown: true });
      }
    }
  });

  it("is a plain failure for a read, a refusal, or a site nobody answered", async () => {
    for (const path of ["/fail", "/slow", "/drop"]) expect((await call("GET", `${base}${path}`)).unknown, `GET ${path}`).toBeUndefined();
    expect(await call("POST", `${base}/missing`)).toMatchObject({ isError: true, status: 404 });
    expect((await call("POST", `${base}/missing`)).unknown).toBeUndefined();
    const nobody = await call("POST", `${await closedPort()}/ok`);
    expect(nobody.isError).toBe(true);
    expect(nobody.unknown).toBeUndefined();
    expect(await call("POST", `${base}/ok`)).toMatchObject({ isError: false, status: 200 });
    expect(writes("GET")).toBe(false);
    for (const m of ["POST", "PUT", "PATCH", "DELETE"]) expect(writes(m)).toBe(true);
  });
});

describe("an MCP tool call's outcome", () => {
  let server: Server;
  let base: string;
  beforeAll(async () => {
    ({ server, base } = await listen((rq, rs, body) => {
      const m = JSON.parse(body) as { id: string; method: string; params: { name?: string } };
      const reply = (x: Record<string, unknown>, status = 200) => rs.writeHead(status, { "content-type": "application/json" }).end(JSON.stringify({ jsonrpc: "2.0", id: m.id, ...x }));
      if (m.method === "server/discover") return reply({ result: { supportedVersions: ["2026-07-28"] } });
      const name = m.params.name;
      if (name === "ok") reply({ result: { content: [{ type: "text", text: "done" }] } });
      else if (name === "boom") rs.writeHead(500).end();
      else if (name === "bad_args") reply({ error: { code: -32602, message: "invalid params" } });
      else if (name === "crash") reply({ error: { code: -32603, message: "internal error" } });
      else if (name === "denied") rs.writeHead(403).end();
      else if (name === "drop") rq.socket.destroy();
      // slow: no answer.
    }));
  });
  afterAll(() => server?.close());

  const client = (url = `${base}/mcp`) => new McpClient({ url, headers: {}, allowPrivate: true, clientVersion: "test", timeoutMs: 1000 });

  it("is unknown when the server may have run it, and an error when it refused it or was never reached", async () => {
    const c = client();
    expect((await c.callTool("ok", {})).content?.[0]).toMatchObject({ text: "done" });
    for (const name of ["boom", "crash", "slow", "drop"]) await expect(c.callTool(name, {}), name).rejects.toBeInstanceOf(McpOutcomeUnknown);
    for (const name of ["bad_args", "denied"]) {
      const err = await c.callTool(name, {}).catch((e: unknown) => e);
      expect(err, name).toBeInstanceOf(McpRpcError);
    }
    const nobody = await client(`${await closedPort()}/mcp`).callTool("ok", {}).catch((e: unknown) => e);
    expect(nobody).toBeInstanceOf(Error);
    expect(nobody).not.toBeInstanceOf(McpOutcomeUnknown);
  });

  it("names the cause of an unknown outcome where a person reads it (the console's tool test)", async () => {
    const err = await client().callTool("boom", {}).catch((e: unknown) => e);
    expect(err).toBeInstanceOf(McpOutcomeUnknown);
    expect(mcpProblem(err, true)).toMatchObject({ code: "http_error" });
    const crash = await client().callTool("crash", {}).catch((e: unknown) => e);
    expect(mcpProblem(crash, true)).toMatchObject({ code: "bad_response" });
  });

  it("does not count a call as unknown when renewing an expired legacy session fails before it is sent again", async () => {
    let initializes = 0;
    const legacy = await listen((rq, rs, body) => {
      const m = JSON.parse(body) as { id?: string; method: string };
      if (m.method === "server/discover") return rs.writeHead(400, { "content-type": "application/json" }).end("{}");
      if (m.method === "notifications/initialized") return rs.writeHead(202).end();
      if (m.method === "initialize") {
        // The first session works; renewing it fails.
        if (++initializes > 1) return rs.writeHead(503).end();
        return rs
          .writeHead(200, { "content-type": "application/json", "mcp-session-id": "s1" })
          .end(JSON.stringify({ jsonrpc: "2.0", id: m.id, result: { protocolVersion: "2025-06-18", capabilities: { tools: {} }, serverInfo: { name: "x", version: "1" } } }));
      }
      // The session expired: the server ran nothing.
      rs.writeHead(404).end();
    });
    try {
      const err = await client(`${legacy.base}/mcp`).callTool("ok", {}).catch((e: unknown) => e);
      expect(initializes).toBe(2);
      expect(err).toBeInstanceOf(Error);
      expect(err).not.toBeInstanceOf(McpOutcomeUnknown);
    } finally {
      legacy.server.close();
    }
  });
});

/** Scripted by the question; each step's calls are in one batch. A question starting "fail after" fails the model on its second step. */
class ScriptedModel implements ChatModel {
  readonly id = "scripted";
  readonly provider = "test";
  readonly model = "scripted";
  available() {
    return true;
  }
  async *stream(req: ChatRequest): AsyncIterable<ChatChunk> {
    const step = req.messages.filter((m) => m.role === "tool").length;
    const q = req.question;
    let n = 0;
    const call = (name: string, orderId = "A-1") => ({ type: "tool_call" as const, call: { id: `call_${step}_${n++}`, name, input: { orderId } } });
    if (q.startsWith("retry") && step < 2) yield call("refund");
    else if (q.startsWith("read") && step < 2) yield call("lookup");
    else if (q.startsWith("other order") && step < 2) yield call("refund", step === 0 ? "A-1" : "A-2");
    else if (q.startsWith("batch") && step === 0) {
      yield call("book");
      yield call("slow_book");
    } else if (q.startsWith("fail after") && step === 0) {
      yield call("book");
      yield call("refund");
      yield call("lookup");
    } else if (q.startsWith("fail after")) throw new Error("model down");
    else if (q.startsWith("what happened")) {
      yield { type: "text", text: `Seen: ${req.messages.filter((m) => m.role === "assistant").map((m) => ("content" in m ? m.content : "")).join(" || ")}` };
    } else {
      // Every result of the answer, in order.
      const results = req.messages.flatMap((m) => (m.role === "tool" ? m.results.map((r) => r.content) : []));
      yield { type: "text", text: results.length ? `Done: ${results.join(" | ")}` : "Hello." };
    }
    yield { type: "usage", inputTokens: 10, outputTokens: 5 };
  }
}

describe.skipIf(!DB)("tool outcomes in a run (postgres)", () => {
  let sql: Sql;
  let s: Services;
  let app: ReturnType<typeof createApp>;
  let server: Server;
  let base: string;
  const hits: string[] = [];
  let adminKey: string;
  let widgetId: string;
  let visitors = 0;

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
  const admin = (method: string, path: string, body?: unknown) => req(method, `/v1/admin${path}`, { token: adminKey, body, origin: null });
  const json = async (res: Response | Promise<Response>, status?: number) => {
    const r = await res;
    const text = await r.text();
    if (status !== undefined) expect(r.status, text).toBe(status);
    return text ? JSON.parse(text) : null;
  };
  const visitor = async () => {
    const anonymousId = `tool-outcomes-${String(++visitors).padStart(4, "0")}-abcdefgh`;
    const token = (await json(req("POST", "/v1/sessions", { body: { widgetId, anonymousId } }), 201)).token as string;
    const conv = (await json(req("POST", "/v1/conversations", { token, body: {} }), 201)).id as string;
    return { token, conv };
  };
  const ask = async (v: { token: string; conv: string }, question: string) =>
    (await json(req("POST", `/v1/conversations/${v.conv}/runs`, { token: v.token, body: { content: question } }), 202)).run.id as string;
  const waitEvent = async (runId: string, type: string, timeoutMs = 10_000) => {
    const deadline = Date.now() + timeoutMs;
    while (Date.now() < deadline) {
      const rows = await sql<{ data: Record<string, any> }[]>`SELECT data FROM run_events WHERE run_id = ${runId} AND type = ${type} ORDER BY seq LIMIT 1`;
      if (rows[0]) return rows[0].data;
      await new Promise((r) => setTimeout(r, 50));
    }
    throw new Error(`timed out waiting for ${type}`);
  };
  const completed = async (runId: string): Promise<string> => {
    await waitEvent(runId, "run.completed");
    return (await waitEvent(runId, "message.completed")).message.content;
  };
  const journal = async (runId: string) => {
    const id = (await waitEvent(runId, "message.started")).messageId as string;
    return (await sql<{ tool_calls: { name: string; isError: boolean; outcome?: string }[] }[]>`SELECT tool_calls FROM messages WHERE id = ${id}`)[0]!.tool_calls;
  };

  beforeAll(async () => {
    ({ server, base } = await listen((rq, rs) => {
      hits.push(rq.url!);
      behave(rq, rs);
    }));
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
    });
    const models = new ModelRegistry({ deployments: [{ id: "extractive", provider: "builtin-extractive" }], aliases: { standard: ["extractive"] } });
    models.register(new ScriptedModel(), ["scripted"]);
    s = createServices(cfg, { sql, log: createLogger("silent"), models });
    await s.bus.listen();
    app = createApp(s);

    const tenantId = await createTenant(sql, "Outcomes");
    const k = generateAdminKey();
    await insertAdminKey(sql, tenantId, "test", k.hash, k.prefix);
    adminKey = k.key;
    const action = async (name: string, method: string, path: string, timeoutMs = 1000) =>
      (
        await json(
          admin("POST", "/actions", {
            name,
            title: name,
            description: `${name}.`,
            method,
            url: `${base}${path}/{orderId}`,
            parameters: { type: "object", properties: { orderId: { type: "string" } }, required: ["orderId"] },
            confirm: false,
            timeoutMs,
          }),
          201,
        )
      ).id as string;
    const ids = [
      await action("refund", "POST", "/fail"),
      await action("lookup", "GET", "/fail"),
      await action("book", "POST", "/ok"),
      await action("slow_book", "POST", "/slow", 2500),
    ];
    const a = await json(admin("POST", "/assistants", { name: "Orders", modelAlias: "scripted", actionIds: ids }), 201);
    widgetId = (await json(admin("POST", "/widgets", { assistantId: a.id, name: "Shop", allowedOrigins: [ORIGIN] }), 201)).widget.id;
  });

  afterAll(async () => {
    server?.close();
    if (!sql) return;
    try {
      await s?.executor.shutdown(5000);
    } finally {
      await sql.end({ timeout: 5 });
    }
  });

  it("tells the model an unknown outcome, and does not send the same call again in the answer", async () => {
    hits.length = 0;
    const runId = await ask(await visitor(), "retry the refund");
    const text = await completed(runId);
    expect(hits).toEqual(["/fail/A-1"]);
    expect(text).toContain("Outcome unknown: the request was sent, but no clear answer came back (HTTP 500: internal error).");
    expect(text).toContain("Do not call it again by yourself.");
    expect(text).toContain(NOT_REPEATED);
    expect(await journal(runId)).toEqual([
      { name: "refund", isError: true, outcome: "unknown" },
      { name: "refund", isError: true, outcome: "not_done" },
    ]);
  });

  it("sends the same action with other arguments, and lets a failed read be tried again", async () => {
    hits.length = 0;
    expect(await completed(await ask(await visitor(), "other order"))).toMatch(/^Done: Outcome unknown/);
    expect(hits).toEqual(["/fail/A-1", "/fail/A-2"]);
    hits.length = 0;
    const runId = await ask(await visitor(), "read the order");
    const text = await completed(runId);
    expect(hits).toEqual(["/fail/A-1", "/fail/A-1"]);
    expect(text).not.toContain("Outcome unknown");
    expect(await journal(runId)).toEqual([
      { name: "lookup", isError: true, outcome: "not_done" },
      { name: "lookup", isError: true, outcome: "not_done" },
    ]);
  });

  it("journals each call as it starts and ends, so an answer cut short keeps what was done", async () => {
    hits.length = 0;
    const runId = await ask(await visitor(), "batch");
    // The second call of the batch is under way: the first is journaled as done, the second as unknown.
    const deadline = Date.now() + 8000;
    while (!hits.includes("/slow/A-1") && Date.now() < deadline) await new Promise((r) => setTimeout(r, 25));
    expect(await journal(runId)).toEqual([
      { name: "book", isError: false, outcome: "done" },
      { name: "slow_book", isError: true, outcome: "unknown" },
    ]);
    expect(await completed(runId)).toContain("Outcome unknown");
    expect(await journal(runId)).toEqual([
      { name: "book", isError: false, outcome: "done" },
      { name: "slow_book", isError: true, outcome: "unknown" },
    ]);
  });

  it("asks first for a new action that writes, unless told otherwise; an existing action keeps its setting", async () => {
    const make = async (name: string, extra: Record<string, unknown>) =>
      json(admin("POST", "/actions", { name, title: name, description: `${name}.`, url: `${base}/ok/{orderId}`, ...extra }), 201);
    expect((await make("default_method", {})).confirm).toBe(true);
    for (const method of ["POST", "PUT", "PATCH", "DELETE"]) expect((await make(`writes_${method.toLowerCase()}`, { method })).confirm, method).toBe(true);
    expect((await make("reads", { method: "GET" })).confirm).toBe(false);
    expect((await make("post_that_reads", { method: "POST", confirm: false })).confirm).toBe(false);
    expect((await make("get_that_asks", { method: "GET", confirm: true })).confirm).toBe(true);
    // Saved again with another method: the stored setting stays.
    const kept = await make("kept", { method: "GET" });
    expect((await json(admin("PATCH", `/actions/${kept.id}`, { method: "POST", revision: kept.revision }), 200)).confirm).toBe(false);
  });

  it("gives the model of a later question what an answer cut short did, and what it may have done", async () => {
    const v = await visitor();
    const failed = await ask(v, "fail after acting");
    await waitEvent(failed, "run.failed");
    expect(await journal(failed)).toEqual([
      { name: "book", isError: false, outcome: "done" },
      { name: "refund", isError: true, outcome: "unknown" },
      { name: "lookup", isError: true, outcome: "not_done" },
    ]);
    const next = await completed(await ask(v, "what happened?"));
    expect(next).toContain("[This answer was cut short before it was finished. Already done: book. Outcome unknown, so not to be repeated by itself: refund.]");
    // An answer cut short that did nothing elsewhere is still left out.
    const quiet = await visitor();
    await sql`UPDATE messages SET status = 'failed' WHERE id = ${(await waitEvent(await ask(quiet, "hello"), "message.completed")).message.id}`;
    expect(await completed(await ask(quiet, "what happened?"))).toBe("Seen: ");
  });
});
