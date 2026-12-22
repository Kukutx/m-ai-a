/**
 * A call that acts elsewhere (an action, an MCP tool, a page tool) ends done, not done, or unknown. Unknown: the
 * request may have reached the other side but no clear answer came back. The model is told so, the server does not
 * send it again in the answer, and the answer's journal (its message's tool calls) keeps what was done or may have
 * been, also when the answer is cut short. Against local HTTP endpoints; the runs against Postgres (TEST_DATABASE_URL).
 */
import { readFileSync } from "node:fs";
import { createServer, type IncomingMessage, type Server, type ServerResponse } from "node:http";
import { createServer as createTcp, type AddressInfo, type Server as TcpServer, type Socket } from "node:net";
import { createServer as createTls } from "node:tls";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { callAction, writes, type ActionRow } from "../src/actions/actions.js";
import { generateAdminKey } from "../src/auth/adminKey.js";
import { createLoginCode, createUser, redeemLoginCode } from "../src/auth/console.js";
import { loadConfig } from "../src/config.js";
import { createSql, type Sql } from "../src/db/pool.js";
import { migrate } from "../src/db/migrate.js";
import { createTenant, getWidget, insertAdminKey, type ConversationRow } from "../src/db/store.js";
import { createApp } from "../src/http/app.js";
import type { Services } from "../src/http/env.js";
import { messages } from "../src/i18n/messages.js";
import { createLogger } from "../src/lib/log.js";
import { callMayHaveRun, McpClient, McpOutcomeUnknown, McpRpcError, modelToolName } from "../src/mcp/client.js";
import { mcpProblem } from "../src/mcp/servers.js";
import { ModelRegistry } from "../src/models/registry.js";
import type { ChatChunk, ChatModel, ChatRequest } from "../src/models/types.js";
import { startAnswer } from "../src/runs/ask.js";
import { interruptedNote, stepsLine, withoutStepsLine, writesNote } from "../src/runs/executor.js";
import { HELD, NOT_REPEATED, pageDoesNotKnow } from "../src/runs/outcome.js";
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

/**
 * Addresses where a TLS connection is never made, so nothing of a request can be sent: the server says nothing (as when
 * packets are dropped: the call ends at its own time limit), closes, offers only TLS 1.1, or shares no cipher.
 */
const noConnection = async (): Promise<{ urls: Record<string, string>; close: () => void }> => {
  const open = new Set<Socket>();
  const servers: Record<string, TcpServer> = {
    silent: createTcp((c) => void open.add(c.on("error", () => {}))),
    closed: createTcp((c) => void c.destroy()),
    old: createTls({ minVersion: "TLSv1", maxVersion: "TLSv1.1" }),
    cipher: createTls({ minVersion: "TLSv1.2", maxVersion: "TLSv1.2", ciphers: "ECDHE-RSA-AES128-GCM-SHA256" }),
  };
  const urls: Record<string, string> = {};
  for (const [name, server] of Object.entries(servers)) {
    server.on("tlsClientError", () => {});
    await new Promise<void>((r) => server.listen(0, "127.0.0.1", r));
    urls[name] = `https://127.0.0.1:${(server.address() as AddressInfo).port}`;
  }
  const close = () => {
    for (const c of open) c.destroy();
    for (const s of Object.values(servers)) s.close();
  };
  return { urls, close };
};

/** Larger than what an action reads of an answer (1 MB). */
const TOO_LARGE = 1024 * 1024 + 1;

/**
 * Answers by path: /ok 200, /fail 500, /missing 404, /slow never (the caller times out), /drop closes the connection,
 * /large 200 with too long an answer that says its size, /chunks the same without saying it, /3xx that redirect (/3xxbare: without an address).
 */
const behave = (rq: IncomingMessage, rs: ServerResponse) => {
  const path = rq.url ?? "";
  if (path.startsWith("/ok")) rs.writeHead(200, { "content-type": "application/json" }).end(JSON.stringify({ ok: path }));
  else if (path.startsWith("/fail")) rs.writeHead(500).end("internal error");
  else if (path.startsWith("/missing")) rs.writeHead(404).end("no such order");
  else if (path.startsWith("/drop")) rq.socket.destroy();
  else if (/^\/3\d\d/.test(path)) rs.writeHead(Number(path.slice(1, 4)), path.endsWith("bare") ? {} : { location: "/ok" }).end("moved");
  else if (path.startsWith("/large")) rs.writeHead(200, { "content-length": TOO_LARGE }).end("x".repeat(TOO_LARGE));
  else if (path.startsWith("/chunks")) {
    rs.writeHead(200);
    rs.write("x".repeat(TOO_LARGE - 1));
    rs.end("xx");
  }
  // /slow: no answer.
};

/** An MCP server with the tools `tools`, whose calls the server answers as `call` says. */
const mcpAnswering = (tools: Record<string, unknown>[], call: (name: string | undefined, rs: ServerResponse) => void) => (rq: IncomingMessage, rs: ServerResponse, body: string) => {
  const m = JSON.parse(body) as { id: string; method: string; params: { name?: string } };
  const reply = (result: Record<string, unknown>) => rs.writeHead(200, { "content-type": "application/json" }).end(JSON.stringify({ jsonrpc: "2.0", id: m.id, result }));
  if (m.method === "server/discover") return reply({ supportedVersions: ["2026-07-28"] });
  if (m.method === "tools/list") return reply({ tools });
  return call(m.params.name, rs);
};

describe("what may have reached the other side", () => {
  it("knows the widget's own words for a page tool it cannot answer for, and no other error of the page", () => {
    const widget = readFileSync(new URL("../../../packages/widget/src/chat/controller.ts", import.meta.url), "utf8");
    const interrupted = /PAGE_TOOL_INTERRUPTED = "([^"]+)"/.exec(widget)?.[1];
    const late = /reject\(new Error\("([^"]+)"\)\), 60_000/.exec(widget)?.[1];
    expect([interrupted, late].map(pageDoesNotKnow)).toEqual([true, true]);
    for (const x of ["no cart here", 'The tool "x" is not available on this page.', "", null, { error: "timed out" }]) expect(pageDoesNotKnow(x)).toBe(false);
  });

  it("reads an MCP tool call as possibly run unless the server refused it", () => {
    expect(callMayHaveRun(new McpRpcError(-32602, "invalid params", 200))).toBe(false);
    expect(callMayHaveRun(new McpRpcError(-32601, "HTTP 404", 404))).toBe(false);
    expect(callMayHaveRun(new McpRpcError(-32603, "HTTP 403", 403))).toBe(false);
    expect(callMayHaveRun(new McpRpcError(-32603, "internal error", 200))).toBe(true);
    expect(callMayHaveRun(new McpRpcError(-32603, "HTTP 502", 502))).toBe(true);
    expect(callMayHaveRun(new McpRpcError(-32000, "server error", 200))).toBe(true);
    // A redirect: 307 and 308 say to send it again elsewhere, 301 and 302 say nothing of what was done.
    for (const status of [307, 308]) expect(callMayHaveRun(new McpRpcError(-32603, `HTTP ${status}`, status)), String(status)).toBe(false);
    for (const status of [301, 302]) expect(callMayHaveRun(new McpRpcError(-32603, `HTTP ${status}`, status)), String(status)).toBe(true);
  });

  it("says what an answer cut short did, and what it may have done", () => {
    expect(interruptedNote([{ name: "book", isError: false, outcome: "done" }, { name: "refund", isError: true, outcome: "unknown" }, { name: "lookup", isError: true, outcome: "not_done" }])).toBe(
      "[This answer was cut short before it was finished. Already done: book. Outcome unknown, so not to be repeated by itself: refund.]",
    );
    expect(interruptedNote([{ name: "book", isError: false, outcome: "done" }, { name: "book", isError: false, outcome: "done" }])).toBe("[This answer was cut short before it was finished. Already done: book.]");
  });

  it("says it to the visitor in the chat's language, by the steps' titles: writes only, nothing read as Markdown", () => {
    const calls = [
      { name: "book", isError: false, outcome: "done" as const, title: "Prenota un appuntamento" },
      { name: "book", isError: false, outcome: "done" as const, title: "Prenota un appuntamento" },
      { name: "refund", isError: true, outcome: "unknown" as const, title: "Rimborso [qui](https://example.com) *ora*" },
      { name: "lookup", isError: false, outcome: "done" as const },
      { name: "cancel", isError: true, outcome: "not_done" as const, title: "Annulla" },
    ];
    expect(stepsLine(messages("it"), calls)).toBe("Già eseguito: Prenota un appuntamento. Non è noto se sia stato eseguito: Rimborso qui (https://example.com) ora; è bene verificare. Per ripeterlo, chiederlo con altre parole.");
    expect(stepsLine(messages("en"), calls.slice(0, 1))).toBe("Already done: Prenota un appuntamento. To have it done again, ask in other words.");
    expect(stepsLine(messages("en"), calls.slice(3))).toBe("");
  });

  it("gives the model an earlier answer without the server's line, only when the text ends with it, and with what its journal says", () => {
    const line = "Already done: Booking.";
    const calls = [{ name: "book", isError: false, outcome: "done" as const, title: "Booking", line }];
    expect(withoutStepsLine(`I found nothing.\n\n${line}`, calls)).toBe("I found nothing.");
    expect(withoutStepsLine(line, calls)).toBe("");
    expect(withoutStepsLine(`${line} And more.`, calls)).toBe(`${line} And more.`);
    expect(withoutStepsLine(`I found nothing.\n\n${line}`, [{ name: "book", isError: false }])).toBe(`I found nothing.\n\n${line}`);
    expect(writesNote(calls)).toBe("[Calls of this answer to other systems. Already done: book.]");
    expect(writesNote([{ name: "lookup", isError: false, outcome: "done" }, { name: "book", isError: true, outcome: "not_done", title: "Booking" }])).toBe("");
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
    for (const path of ["/fail", "/slow", "/drop", "/large", "/chunks"]) {
      for (const method of ["POST", "PUT", "PATCH", "DELETE"]) {
        const r = await call(method, `${base}${path}`);
        expect(r, `${method} ${path}`).toMatchObject({ isError: true, unknown: true });
      }
    }
  });

  it("is a plain failure for a read, a refusal, or a site nobody answered", async () => {
    for (const path of ["/fail", "/slow", "/drop", "/large", "/chunks"]) expect((await call("GET", `${base}${path}`)).unknown, `GET ${path}`).toBeUndefined();
    expect(await call("POST", `${base}/missing`)).toMatchObject({ isError: true, status: 404 });
    expect((await call("POST", `${base}/missing`)).unknown).toBeUndefined();
    const nobody = await call("POST", `${await closedPort()}/ok`);
    expect(nobody.isError).toBe(true);
    expect(nobody.unknown).toBeUndefined();
    expect(await call("POST", `${base}/ok`)).toMatchObject({ isError: false, status: 200 });
    expect(writes("GET")).toBe(false);
    // Sent on no connection, whatever ended the wait first: the action's own time limit, or the server.
    const { urls, close } = await noConnection();
    try {
      for (const [name, url] of Object.entries(urls)) {
        const r = await call("POST", `${url}/ok`);
        expect(r, name).toMatchObject({ isError: true, status: 0 });
        expect(r.unknown, name).toBeUndefined();
      }
    } finally {
      close();
    }
    for (const m of ["POST", "PUT", "PATCH", "DELETE"]) expect(writes(m)).toBe(true);
  });

  it("is unknown when no answer comes on a connection kept open, although none was made for the call", async () => {
    let connections = 0;
    const kept = await listen(behave);
    kept.server.on("connection", () => connections++);
    try {
      expect(await call("POST", `${kept.base}/ok`)).toMatchObject({ isError: false });
      await new Promise((r) => setTimeout(r, 100));
      expect(await call("POST", `${kept.base}/slow`)).toMatchObject({ isError: true, unknown: true });
      expect(connections).toBe(1);
    } finally {
      kept.server.closeAllConnections();
      kept.server.close();
    }
  });

  it("after a redirect answered to a write is done at 303, not done at 307 and 308, unknown otherwise; a read follows it", async () => {
    for (const method of ["POST", "PUT", "PATCH", "DELETE"]) {
      const other = await call(method, `${base}/303`);
      expect(other, method).toMatchObject({ isError: false, status: 303 });
      expect(other.unknown, method).toBeUndefined();
      for (const status of [307, 308]) {
        const r = await call(method, `${base}/${status}`);
        expect(r, `${method} ${status}`).toMatchObject({ isError: true, status, output: `HTTP ${status}: the address answered with a redirect, which is not followed; the request was not carried out` });
        expect(r.unknown, `${method} ${status}`).toBeUndefined();
      }
      for (const status of [300, 301, 302]) expect(await call(method, `${base}/${status}`), `${method} ${status}`).toMatchObject({ isError: true, status, unknown: true });
    }
    for (const status of [301, 302, 303, 307, 308]) expect(await call("GET", `${base}/${status}`), `GET ${status}`).toMatchObject({ isError: false, status: 200 });
    // One that names no address: for a read it is an answer like any other.
    expect(await call("GET", `${base}/300bare`)).toMatchObject({ isError: false, status: 300, output: "moved" });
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

  it("is an error when the connection for the call is never made", async () => {
    const { urls, close } = await noConnection();
    try {
      for (const [name, url] of Object.entries(urls)) {
        // Known from before: the call is the first request on a connection of its own.
        const c = Object.assign(client(`${url}/mcp`), { era: "modern", protocolVersion: "2026-07-28" });
        const err = await c.callTool("ok", {}).catch((e: unknown) => e);
        expect(err, name).toBeInstanceOf(Error);
        expect(err, name).not.toBeInstanceOf(McpOutcomeUnknown);
      }
    } finally {
      close();
    }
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
  /** Runs once, while the model writes its first step: before the call it asks for. */
  before: (() => Promise<void>) | null = null;
  /** Counts the details a model writes anew each time. */
  noted = 0;
  available() {
    return true;
  }
  async *stream(req: ChatRequest): AsyncIterable<ChatChunk> {
    const step = req.messages.filter((m) => m.role === "tool").length;
    // «yes, …» is the same request in other words.
    const q = req.question.replace(/^yes, /, "");
    const before = this.before;
    this.before = null;
    await before?.();
    let n = 0;
    const call = (name: string, orderId = "A-1") => ({ type: "tool_call" as const, call: { id: `call_${step}_${n++}`, name, input: { orderId } } });
    const page = req.tools?.find((t) => t.name === "open_form");
    if (q.startsWith("on the page")) {
      if (page && step < 2) yield call("open_form");
      else yield { type: "text", text: `Done: ${req.messages.flatMap((m) => (m.role === "tool" ? m.results.map((r) => r.content) : [])).join(" | ")}` };
    } else if (q.startsWith("desk books") && step < 2) yield call(modelToolName("desk", "book"));
    else if (q.startsWith("desk reads") && step < 2) yield call(modelToolName("desk", "read"));
    else if (q.startsWith("desk asks") && step === 0) yield call(modelToolName("desk", "read_asking"));
    else if (q.startsWith("desk hangs") && step === 0) yield call(modelToolName("desk", "hang"));
    else if (q.startsWith("just book") && step === 0) yield call("book");
    else if (q.startsWith("ask to book") && step === 0) yield call("book_asking");
    else if (q.startsWith("ask to refund") && step === 0) yield call("refund_asking");
    else if (q.startsWith("book, then") && step === 0) yield call("book");
    else if (q.startsWith("book, then a term")) {
      yield { type: "text", text: "It went as you asked. " };
      yield { type: "text", text: "All of it is forbidden." };
    } else if (q.startsWith("book, then half")) {
      yield { type: "text", text: "It went as" };
      yield { type: "refusal" };
    } else if (q.startsWith("book, then refuse")) yield { type: "refusal" };
    else if (q.startsWith("book, then nothing")) yield { type: "text", text: "" };
    else if (q.startsWith("fail noting") && step === 0) yield call("book", `N-${++this.noted}`);
    else if (q.startsWith("fail noting") && this.noted === 1) throw new Error("model down");
    else if (q.startsWith("slow read") && step === 0) yield call("slow_lookup");
    else if (q.startsWith("retry") && step < 2) yield call("refund");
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
  /** A second server on the same database. */
  let other: Services;
  let otherApp: ReturnType<typeof createApp>;
  const model = new ScriptedModel();
  let server: Server;
  let base: string;
  const hits: string[] = [];
  let adminKey: string;
  let widgetId: string;
  let visitors = 0;
  /** A widget whose assistant quotes its sources when its model fails, and one with a term its answers may not hold. */
  let chainWidget: string;
  let termWidget: string;
  let askingId: string;
  let desk: Server;
  const deskCalls: string[] = [];

  const req = (method: string, path: string, opts: { token?: string; body?: unknown; origin?: string | null; through?: ReturnType<typeof createApp> } = {}) =>
    (opts.through ?? app).request(path, {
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
  const visitor = async (widget = widgetId) => {
    const anonymousId = `tool-outcomes-${String(++visitors).padStart(4, "0")}-abcdefgh`;
    const token = (await json(req("POST", "/v1/sessions", { body: { widgetId: widget, anonymousId } }), 201)).token as string;
    const conv = (await json(req("POST", "/v1/conversations", { token, body: {} }), 201)).id as string;
    return { token, conv };
  };
  const ask = async (v: { token: string; conv: string }, question: string, more: Record<string, unknown> = {}) =>
    (await json(req("POST", `/v1/conversations/${v.conv}/runs`, { token: v.token, body: { content: question, ...more } }), 202)).run.id as string;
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
  /** What each step ended with, as clients are told, and as the console's answer details say it. */
  const steps = async (runId: string) => {
    const rows = await sql<{ data: { name: string; isError: boolean; outcome?: string } }[]>`SELECT data FROM run_events WHERE run_id = ${runId} AND type = 'tool.completed' ORDER BY seq`;
    const told = rows.map(({ data }) => ({ name: data.name, isError: data.isError, ...(data.outcome !== undefined ? { outcome: data.outcome } : {}) }));
    const [c] = await sql<{ conversation_id: string }[]>`SELECT conversation_id FROM runs WHERE id = ${runId}`;
    const trace = (await json(admin("GET", `/conversations/${c!.conversation_id}/runs`), 200)).items.find((x: { runId: string }) => x.runId === runId);
    expect(trace.tools.map((x: { name: string; isError: boolean; outcome?: string }) => ({ name: x.name, isError: x.isError, ...(x.outcome !== undefined ? { outcome: x.outcome } : {}) }))).toEqual(told);
    return told;
  };
  type Entry = { name: string; isError: boolean; outcome?: string; title?: string; args?: string; callId?: string; line?: string };
  const answer = async (runId: string) => {
    const id = (await waitEvent(runId, "message.started")).messageId as string;
    return (await sql<{ content: string; status: string; tool_calls: Entry[] }[]>`SELECT content, status, tool_calls FROM messages WHERE id = ${id}`)[0]!;
  };
  const journal = async (runId: string) =>
    (await answer(runId)).tool_calls.map(({ name, isError, outcome }) => ({ name, isError, ...(outcome !== undefined ? { outcome } : {}) }));
  /** Approves, or declines, the action the run asks about. */
  const answerCard = async (v: { token: string }, runId: string, approved: boolean) => {
    const { callId } = await waitEvent(runId, "tool.input_required");
    await json(req("POST", `/v1/runs/${runId}/tool-results`, { token: v.token, body: { callId, approved } }), 204);
    return completed(runId);
  };
  const cards = (runId: string) => sql`SELECT 1 FROM run_events WHERE run_id = ${runId} AND type = 'tool.input_required'`.then((r) => r.length);
  /** Waits for the site to have the request for `path`. */
  const reached = async (path: string) => {
    const deadline = Date.now() + 8000;
    while (!hits.includes(path) && Date.now() < deadline) await new Promise((r) => setTimeout(r, 25));
    expect(hits).toContain(path);
  };
  const lastEvents = async (runId: string, n: number) =>
    [...(await sql<{ type: string; data: Record<string, any> }[]>`SELECT type, data FROM run_events WHERE run_id = ${runId} ORDER BY seq DESC LIMIT ${n}`)].reverse().map(({ type, data }) => ({ type, data }));
  const AGAIN = "To have it done again, ask in other words.";
  const BOOKED = `Already done: book. ${AGAIN}`;
  const BOOKED_NOT_REFUND = `Already done: book. It is not known whether this was done: refund; please check. ${AGAIN}`;
  const BOOKED_NOT_SLOW = `Already done: book. It is not known whether this was done: slow book; please check. ${AGAIN}`;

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
    const models = new ModelRegistry({ deployments: [{ id: "extractive", provider: "builtin-extractive" }], aliases: { standard: ["extractive"], chain: ["extractive"] } });
    models.register(model, ["scripted", "chain"]);
    // The page has 1.5 s to answer for a page tool.
    s = createServices(cfg, { sql, log: createLogger("silent"), models, inputTimeoutMs: 1500 });
    await s.bus.listen();
    app = createApp(s);
    other = createServices(cfg, { sql, log: createLogger("silent"), models, inputTimeoutMs: 1500 });
    otherApp = createApp(other);

    const tenantId = await createTenant(sql, "Outcomes");
    const k = generateAdminKey();
    await insertAdminKey(sql, tenantId, "test", k.hash, k.prefix);
    adminKey = k.key;
    const action = async (name: string, method: string, path: string, timeoutMs = 1000, confirm = false) =>
      (
        await json(
          admin("POST", "/actions", {
            name,
            title: name,
            description: `${name}.`,
            method,
            url: `${base}${path}/{orderId}`,
            parameters: { type: "object", properties: { orderId: { type: "string" } }, required: ["orderId"] },
            confirm,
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
      await action("slow_lookup", "GET", "/slow", 2500),
      await action("refund_asking", "POST", "/fail", 1000, true),
      (askingId = await action("book_asking", "POST", "/ok", 1000, true)),
    ];
    // An MCP server that fails every call. A person let two of its tools run without asking: one it marks read-only.
    const tool = (name: string, readOnlyHint: boolean) => ({ name, description: name, inputSchema: { type: "object", properties: { orderId: { type: "string" } } }, annotations: { readOnlyHint } });
    const deskServer = await listen(
      mcpAnswering([tool("book", false), tool("read", true), tool("read_asking", true), tool("hang", false)], (name, rs) => {
        deskCalls.push(name ?? "");
        if (name !== "hang") rs.writeHead(502).end();
      }),
    );
    desk = deskServer.server;
    const mcp = await json(admin("POST", "/mcp-servers", { name: "desk", title: "Desk", url: `${deskServer.base}/mcp` }), 201);
    const person = await createUser(sql, tenantId, { email: "admin@example.com", name: "Admin", role: "admin" });
    const token = (await redeemLoginCode(sql, await createLoginCode(sql, person!.id), 1, { ip: null, userAgent: null }))!.token;
    const tools = mcp.tools.map((t: { name: string; digest: string }) => ({ name: t.name, digest: t.digest, confirm: t.name === "read_asking" }));
    await json(req("POST", `/v1/admin/mcp-servers/${mcp.id}/approve`, { token, body: { tools }, origin: null }), 200);
    const a = await json(admin("POST", "/assistants", { name: "Orders", modelAlias: "scripted", actionIds: ids, mcpServerIds: [mcp.id] }), 201);
    const widget = async (assistantId: string) => (await json(admin("POST", "/widgets", { assistantId, name: "Shop", allowedOrigins: [ORIGIN] }), 201)).widget.id as string;
    widgetId = await widget(a.id);
    chainWidget = await widget((await json(admin("POST", "/assistants", { name: "Chain", modelAlias: "chain", actionIds: ids }), 201)).id);
    termWidget = await widget((await json(admin("POST", "/assistants", { name: "Term", modelAlias: "scripted", actionIds: ids, guardrails: { blockedTerms: ["forbidden"] } }), 201)).id);
  });

  afterAll(async () => {
    server?.close();
    desk?.closeAllConnections();
    desk?.close();
    if (!sql) return;
    try {
      await s?.executor.shutdown(5000);
      await other?.executor.shutdown(5000);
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
    // The step itself says so to clients and to the console; the call that was not sent again is no step.
    expect(await steps(runId)).toEqual([{ name: "refund", isError: true, outcome: "unknown" }]);
  });

  it("does the same for a tool of an MCP server; one that only reads may be tried again", async () => {
    deskCalls.length = 0;
    const book = modelToolName("desk", "book");
    const runId = await ask(await visitor(), "desk books it");
    const text = await completed(runId);
    expect(deskCalls).toEqual(["book"]);
    expect(text).toContain("Outcome unknown: the request was sent, but no clear answer came back (HTTP 502).");
    expect(text).toContain(NOT_REPEATED);
    expect(await journal(runId)).toEqual([
      { name: book, isError: true, outcome: "unknown" },
      { name: book, isError: true, outcome: "not_done" },
    ]);
    expect(await steps(runId)).toEqual([{ name: book, isError: true, outcome: "unknown" }]);

    deskCalls.length = 0;
    const read = modelToolName("desk", "read");
    const reading = await ask(await visitor(), "desk reads it");
    expect(await completed(reading)).toBe("Done: Tool failed: HTTP 502 | Tool failed: HTTP 502");
    expect(deskCalls).toEqual(["read", "read"]);
    expect(await steps(reading)).toEqual([
      { name: read, isError: true },
      { name: read, isError: true },
    ]);
  });

  it("does not take an MCP server's word that a tool only reads when a person left it asking", async () => {
    deskCalls.length = 0;
    const v = await visitor();
    const runId = await ask(v, "desk asks first");
    const { callId } = await waitEvent(runId, "tool.input_required");
    await json(req("POST", `/v1/runs/${runId}/tool-results`, { token: v.token, body: { callId, approved: true } }), 204);
    expect(await completed(runId)).toMatch(/^Done: Outcome unknown/);
    expect(deskCalls).toEqual(["read_asking"]);
  });

  describe("a page tool", () => {
    const clientTools = [{ name: "open_form", description: "Opens the form", parameters: { type: "object", properties: { orderId: { type: "string" } } } }];
    /** Asks, answers the page's first call with `said` (or not at all), and gives the finished run. */
    const onPage = async (said: Record<string, unknown> | null) => {
      const v = await visitor();
      const runId = await ask(v, "on the page", { clientTools });
      const { callId } = await waitEvent(runId, "tool.input_required");
      // Written before the page is asked: it may act at once, and never answer.
      expect((await answer(runId)).tool_calls).toMatchObject([{ callId, name: "open_form", title: "open form", isError: true, outcome: "unknown" }]);
      if (said) await json(req("POST", `/v1/runs/${runId}/tool-results`, { token: v.token, body: { callId, ...said } }), 204);
      return { runId, text: await completed(runId) };
    };
    const calls = (runId: string) => sql`SELECT 1 FROM run_events WHERE run_id = ${runId} AND type = 'tool.input_required'`.then((r) => r.length);

    it("is unknown when the page was closed meanwhile, when its tool still ran at the widget's limit, or when nobody answered", async () => {
      for (const said of [{ output: "The page that asked for this tool was closed or reloaded: whether the tool ran is unknown.", isError: true }, { output: "timed out", isError: true }, null]) {
        const { runId, text } = await onPage(said);
        expect(text, JSON.stringify(said)).toMatch(/^Done: Outcome unknown.*Do not call it again by yourself/);
        expect(text).toContain(NOT_REPEATED);
        expect(await calls(runId)).toBe(1);
        expect(await steps(runId)).toEqual([{ name: "open_form", isError: true, outcome: "unknown" }]);
        expect((await journal(runId)).map((x) => x.outcome)).toEqual(["unknown", "not_done"]);
      }
    });

    it("failed when the page says why, and may be asked for again", async () => {
      const { runId, text } = await onPage({ output: "no such order", isError: true });
      expect(text).toMatch(/^Done: no such order \| /);
      expect(await calls(runId)).toBe(2);
      expect((await steps(runId))[0]).toEqual({ name: "open_form", isError: true });
      expect((await journal(runId))[0]).toEqual({ name: "open_form", isError: true, outcome: "not_done" });
    });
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

  it("journals nothing for a read under way: cut short, it did nothing", async () => {
    hits.length = 0;
    const runId = await ask(await visitor(), "slow read");
    const deadline = Date.now() + 8000;
    while (!hits.includes("/slow/A-1") && Date.now() < deadline) await new Promise((r) => setTimeout(r, 25));
    expect(await journal(runId)).toEqual([]);
    await completed(runId);
    expect(await journal(runId)).toEqual([{ name: "slow_lookup", isError: true, outcome: "not_done" }]);
  });

  it("asks first for a new action that writes, unless told otherwise; an existing action keeps its setting", async () => {
    const make = async (name: string, extra: Record<string, unknown>) =>
      json(admin("POST", "/actions", { name, title: name, description: `${name}.`, url: `${base}/ok/{orderId}`, ...extra }), 201);
    expect((await make("default_method", {})).confirm).toBe(true);
    for (const method of ["POST", "PUT", "PATCH", "DELETE"]) expect((await make(`writes_${method.toLowerCase()}`, { method })).confirm, method).toBe(true);
    expect((await make("reads", { method: "GET" })).confirm).toBe(false);
    expect((await make("post_that_reads", { method: "POST", confirm: false })).confirm).toBe(false);
    expect((await make("get_that_asks", { method: "GET", confirm: true })).confirm).toBe(true);
  });

  it("keeps a saved action's setting, except where a read becomes a write", async () => {
    let n = 0;
    /** An action saved with `stored`, then changed with `change`: whether it asks. */
    const after = async (stored: { method: string; confirm: boolean }, change: Record<string, unknown>) => {
      const a = await json(admin("POST", "/actions", { name: `kept_${++n}`, title: "Kept", description: "Kept.", url: `${base}/ok/{orderId}`, ...stored }), 201);
      expect(a.confirm).toBe(stored.confirm);
      const r = await json(admin("PATCH", `/actions/${a.id}`, { ...change, revision: a.revision }), 200);
      expect((await json(admin("GET", `/actions/${a.id}`), 200)).confirm).toBe(r.confirm);
      return r.confirm;
    };
    // As 1.0.55 saved it: a write that was not set to ask goes on without asking, whatever else changes.
    expect(await after({ method: "POST", confirm: false }, { title: "Renamed" })).toBe(false);
    expect(await after({ method: "POST", confirm: false }, { method: "DELETE" })).toBe(false);
    expect(await after({ method: "GET", confirm: false }, { title: "Renamed" })).toBe(false);
    expect(await after({ method: "GET", confirm: true }, { method: "POST" })).toBe(true);
    expect(await after({ method: "POST", confirm: true }, { method: "GET" })).toBe(true);
    // «Do not ask» was said of a read: said again with the new method, it holds.
    expect(await after({ method: "GET", confirm: false }, { method: "POST" })).toBe(true);
    expect(await after({ method: "GET", confirm: false }, { method: "POST", confirm: false })).toBe(false);
  });

  it("gives the model of a later question what an answer cut short did, and what it may have done", async () => {
    const v = await visitor();
    const failed = await ask(v, "fail after acting");
    // The visitor too: in the text of the error, and in the answer as it is kept.
    expect((await waitEvent(failed, "run.failed")).message).toMatch(new RegExp(`^\\S.*\\. ${BOOKED_NOT_REFUND}$`));
    expect(await answer(failed)).toMatchObject({ status: "failed", content: BOOKED_NOT_REFUND });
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

  describe("an answer no model finished after it acted", () => {
    it("says what was done, and what may have been, when quotes stand in for the model; the next question's model reads its journal", async () => {
      hits.length = 0;
      const v = await visitor(chainWidget);
      const runId = await ask(v, "fail after acting");
      const text = await completed(runId);
      // Under what the quotes say, not in its place.
      expect(text).toMatch(new RegExp(`^\\S[^]*\\n\\n${BOOKED_NOT_REFUND}$`));
      expect(await answer(runId)).toMatchObject({ status: "complete", content: text });
      expect((await answer(runId)).tool_calls.at(-1)!.line).toBe(BOOKED_NOT_REFUND);
      const next = await completed(await ask(v, "what happened?"));
      expect(next).toContain("[Calls of this answer to other systems. Already done: book. Outcome unknown, so not to be repeated by itself: refund.]");
      // The visitor's line is the server's: the model does not read it as its own words.
      expect(next).not.toContain(AGAIN);
      expect(hits).toEqual(["/ok/A-1", "/fail/A-1", "/fail/A-1"]);
    });

    it("says it when a blocked term replaces the answer, when the model refuses, and when it writes nothing", async () => {
      const term = await visitor(termWidget);
      const replaced = await completed(await ask(term, "book, then a term"));
      expect(replaced).not.toContain("forbidden");
      expect(replaced).toMatch(new RegExp(`^\\S[^]*\\n\\n${BOOKED}$`));
      expect(await completed(await ask(term, "what happened?"))).toContain("[Calls of this answer to other systems. Already done: book.]");
      const refused = await completed(await ask(await visitor(), "book, then refuse"));
      expect(refused).toMatch(new RegExp(`^\\S[^]*\\n\\n${BOOKED}$`));
      expect(await completed(await ask(await visitor(), "book, then half a refusal"))).toBe(`It went as\n\n${BOOKED}`);
      expect(await completed(await ask(await visitor(), "book, then nothing"))).toBe(BOOKED);
    });

    it("adds nothing to an answer the model finished; the next question's model still reads its journal", async () => {
      const { webhook } = await json(admin("POST", "/webhooks", { url: `${base}/hooks`, events: ["message.completed"] }), 201);
      const v = await visitor();
      const runId = await ask(v, "just book");
      expect(await completed(runId)).toBe('Done: {"ok":"/ok/A-1"}');
      expect((await answer(runId)).tool_calls).toEqual([{ name: "book", title: "book", args: expect.stringMatching(/^[0-9a-f]{64}$/), isError: false, outcome: "done" }]);
      // The export and webhooks say what became of the call, not what the server keeps for itself.
      let sent: { payload: { body: string } } | undefined;
      for (const end = Date.now() + 5000; !sent && Date.now() < end; await new Promise((r) => setTimeout(r, 25))) {
        [sent] = await sql<{ payload: { body: string } }[]>`SELECT payload FROM jobs WHERE type = 'deliver_webhook' AND payload->>'body' LIKE ${`%${runId}%`}`;
      }
      expect(JSON.parse(sent!.payload.body).data.tools).toEqual([{ name: "book", isError: false, outcome: "done" }]);
      await admin("DELETE", `/webhooks/${webhook.id}`);
      const exported = (await (await admin("GET", "/conversations/export?days=1")).text()).split("\n").filter(Boolean).map((l) => JSON.parse(l));
      expect(exported.find((c) => c.id === v.conv).messages.at(-1).tools).toEqual([{ name: "book", isError: false, outcome: "done" }]);
      expect(await completed(await ask(v, "what happened?"))).toBe('Seen: Done: {"ok":"/ok/A-1"}\n\n[Calls of this answer to other systems. Already done: book.]');
    });
  });

  describe("the same question sent again (the widget's «Try again»)", () => {
    it("does not make again a call done or perhaps done by an answer cut short, however often; asked in other words, it does", async () => {
      const v = await visitor();
      hits.length = 0;
      await waitEvent(await ask(v, "fail after acting"), "run.failed");
      expect(hits).toEqual(["/ok/A-1", "/fail/A-1", "/fail/A-1"]);
      for (const time of ["second", "third"]) {
        hits.length = 0;
        const runId = await ask(v, "fail after acting");
        // Cut short again: it still says what the first one did.
        expect((await waitEvent(runId, "run.failed")).message, time).toContain(BOOKED_NOT_REFUND);
        // Only the read.
        expect(hits, time).toEqual(["/fail/A-1"]);
        expect(await journal(runId), time).toEqual([
          { name: "book", isError: false, outcome: "done" },
          { name: "refund", isError: true, outcome: "unknown" },
          { name: "lookup", isError: true, outcome: "not_done" },
        ]);
      }
      // Another visitor's same question is a question of its own.
      hits.length = 0;
      await waitEvent(await ask(await visitor(), "fail after acting"), "run.failed");
      expect(hits).toEqual(["/ok/A-1", "/fail/A-1", "/fail/A-1"]);
      hits.length = 0;
      await waitEvent(await ask(v, "yes, fail after acting"), "run.failed");
      expect(hits).toEqual(["/ok/A-1", "/fail/A-1", "/fail/A-1"]);
    });

    it("holds an action that asks too: no question is put to the visitor until they ask for it in other words", async () => {
      hits.length = 0;
      const v = await visitor();
      expect(await answerCard(v, await ask(v, "ask to refund"), true)).toContain("Outcome unknown");
      const again = await ask(v, "ask to refund");
      expect(await completed(again)).toBe(`Done: ${HELD.unknown}`);
      expect(await cards(again)).toBe(0);
      expect(hits).toEqual(["/fail/A-1"]);
      expect(await answerCard(v, await ask(v, "yes, ask to refund"), true)).toContain("Outcome unknown");
      expect(hits).toEqual(["/fail/A-1", "/fail/A-1"]);
    });

    it("holds a tool of an MCP server the same way", async () => {
      deskCalls.length = 0;
      const v = await visitor();
      await completed(await ask(v, "desk books it"));
      expect(await completed(await ask(v, "desk books it"))).toContain(HELD.unknown);
      expect(deskCalls).toEqual(["book"]);
      await completed(await ask(v, "yes, desk books it"));
      expect(deskCalls).toEqual(["book", "book"]);
    });

    it("asks the visitor before the same tool with other details, also where the action does not ask", async () => {
      for (const approved of [false, true]) {
        hits.length = 0;
        model.noted = 0;
        const v = await visitor();
        await waitEvent(await ask(v, "fail noting"), "run.failed");
        expect(hits).toEqual(["/ok/N-1"]);
        const text = await answerCard(v, await ask(v, "fail noting"), approved);
        expect(text).toContain(approved ? '{"ok":"/ok/N-2"}' : "The user declined this action.");
        expect(hits).toEqual(approved ? ["/ok/N-1", "/ok/N-2"] : ["/ok/N-1"]);
      }
    });

    it("does not perform the same tool with other details where nobody can be asked, until it is asked for in other words", async () => {
      hits.length = 0;
      model.noted = 0;
      const v = await visitor();
      await waitEvent(await ask(v, "fail noting"), "run.failed");
      const [conv] = await sql<ConversationRow[]>`SELECT * FROM conversations WHERE id = ${v.conv}`;
      const widget = (await getWidget(sql, conv!.tenant_id, widgetId))!;
      // As a channel asks (channels/core.ts).
      const askAsText = async (content: string) => {
        const subject = { id: conv!.subject_id, kind: "anonymous" as const, name: null, email: null };
        const r = await startAnswer(s, { widget, conv: conv!, content, subject, access: ["public"], locale: "en", limits: { subject: `${widgetId}:text`, address: "text" }, textOnly: true });
        if (!("run" in r)) throw new Error("not a new run");
        return completed(r.run.id);
      };
      expect(await askAsText("fail noting")).toContain(HELD.other);
      expect(hits).toEqual(["/ok/N-1"]);
      expect(await askAsText("yes, fail noting")).toContain('{"ok":"/ok/N-3"}');
      expect(hits).toEqual(["/ok/N-1", "/ok/N-3"]);
    });

    it("makes again what an answer the model finished did: the visitor read it, and asks once more", async () => {
      hits.length = 0;
      const v = await visitor();
      await completed(await ask(v, "just book"));
      const again = await ask(v, "just book");
      await completed(again);
      expect(await cards(again)).toBe(0);
      expect(hits).toEqual(["/ok/A-1", "/ok/A-1"]);
    });
  });

  describe("an answer stopped, or its server lost, while a call is under way", () => {
    it("ends the step as unknown, says so to the visitor, and tells the next question's model", async () => {
      deskCalls.length = 0;
      const v = await visitor();
      const runId = await ask(v, "desk hangs");
      const { callId } = await waitEvent(runId, "tool.started");
      const deadline = Date.now() + 8000;
      while (!deskCalls.includes("hang") && Date.now() < deadline) await new Promise((r) => setTimeout(r, 25));
      await json(req("POST", `/v1/runs/${runId}/cancel`, { token: v.token }), 202);
      await waitEvent(runId, "run.cancelled");
      const name = modelToolName("desk", "hang");
      const line = `It is not known whether this was done: Desk: hang; please check. ${AGAIN}`;
      const { messageId } = await waitEvent(runId, "message.started");
      expect(await lastEvents(runId, 3)).toEqual([
        { type: "tool.completed", data: { callId, name, isError: true, outcome: "unknown" } },
        { type: "message.delta", data: { messageId, text: line } },
        { type: "run.cancelled", data: { message: line } },
      ]);
      expect(await steps(runId)).toEqual([{ name, isError: true, outcome: "unknown" }]);
      expect(await answer(runId)).toMatchObject({ status: "cancelled", content: line });
      expect(await completed(await ask(v, "what happened?"))).toContain(`[This answer was cut short before it was finished. Outcome unknown, so not to be repeated by itself: ${name}.]`);
    });

    it("stopped through another server, holds the conversation until a call that writes has ended; the next model knows of it", async () => {
      hits.length = 0;
      const v = await visitor();
      const runId = await ask(v, "batch");
      await reached("/slow/A-1");
      expect((await json(req("POST", `/v1/runs/${runId}/cancel`, { token: v.token, through: otherApp }), 202)).status).toBe("cancelled");
      const again = () => req("POST", `/v1/conversations/${v.conv}/runs`, { token: v.token, body: { content: "what happened?" }, through: otherApp });
      expect((await json(again(), 409)).error.details).toMatchObject({ reason: "run_active" });
      await waitEvent(runId, "run.cancelled");
      const next = (await json(again(), 202)).run.id as string;
      expect(await completed(next)).toContain("[This answer was cut short before it was finished. Already done: book. Outcome unknown, so not to be repeated by itself: slow_book.]");
      expect((await answer(runId)).content).toBe(BOOKED_NOT_SLOW);
      expect(hits).toEqual(["/ok/A-1", "/slow/A-1"]);
    });

    it("stopped through another server with no such call under way, lets the next question in at once, with what was done", async () => {
      hits.length = 0;
      const v = await visitor();
      const runId = await ask(v, "slow read");
      await reached("/slow/A-1");
      await json(req("POST", `/v1/runs/${runId}/cancel`, { token: v.token, through: otherApp }), 202);
      const next = (await json(req("POST", `/v1/conversations/${v.conv}/runs`, { token: v.token, body: { content: "what happened?" }, through: otherApp }), 202)).run.id as string;
      expect(await completed(next)).toBe("Seen: ");

      // Stopped but not ended yet, a call of it done: its message is still being written.
      const w = await visitor();
      const booked = await ask(w, "just book");
      await completed(booked);
      await sql`UPDATE messages SET status = 'streaming' WHERE id = ${(await waitEvent(booked, "message.started")).messageId}`;
      expect(await completed(await ask(w, "what happened?"))).toContain("[This answer was cut short before it was finished. Already done: book.]");
    });

    it("stopped through another server before its call, does not make it", async () => {
      hits.length = 0;
      const v = await visitor();
      let started!: (id: string) => void;
      const id = new Promise<string>((r) => (started = r));
      model.before = async () => void (await json(req("POST", `/v1/runs/${await id}/cancel`, { token: v.token, through: otherApp }), 202));
      const runId = await ask(v, "just book");
      started(runId);
      expect(await waitEvent(runId, "run.cancelled")).toEqual({});
      expect(hits).toEqual([]);
      expect((await answer(runId)).tool_calls).toEqual([]);
    });

    it("its server lost: the server that ends the run says it, and ends the step as unknown", async () => {
      hits.length = 0;
      const v = await visitor();
      const runId = await ask(v, "batch");
      await reached("/slow/A-1");
      await sql`UPDATE runs SET heartbeat_at = now() - interval '1 minute' WHERE id = ${runId}`;
      expect(await other.executor.reapStale()).toBe(1);
      const [step, end] = await lastEvents(runId, 2);
      expect(step).toMatchObject({ type: "tool.completed", data: { name: "slow_book", isError: true, outcome: "unknown" } });
      expect(end).toMatchObject({ type: "run.failed", data: { code: "executor_lost" } });
      expect(end!.data.message).toMatch(new RegExp(`^\\S.*\\. ${BOOKED_NOT_SLOW}$`));
      expect(await answer(runId)).toMatchObject({ status: "failed", content: BOOKED_NOT_SLOW });
      expect(await steps(runId)).toEqual([
        { name: "book", isError: false },
        { name: "slow_book", isError: true, outcome: "unknown" },
      ]);
    });
  });

  it("counts as not done an action changed before the visitor is asked, or while they are", async () => {
    hits.length = 0;
    let n = 0;
    const change = async () => {
      const { revision } = await json(admin("GET", `/actions/${askingId}`), 200);
      await json(admin("PATCH", `/actions/${askingId}`, { title: `Changed ${++n}`, revision }), 200);
    };
    const v = await visitor();
    model.before = change;
    const before = await ask(v, "ask to book");
    expect(await completed(before)).toContain("changed by the organization during this conversation");
    expect(await journal(before)).toEqual([{ name: "book_asking", isError: true, outcome: "not_done" }]);

    const during = await ask(v, "ask to book");
    await waitEvent(during, "tool.input_required");
    await change();
    expect(await answerCard(v, during, true)).toContain("changed by the organization during this conversation");
    expect(await journal(during)).toEqual([{ name: "book_asking", isError: true, outcome: "not_done" }]);
    expect(hits).toEqual([]);
  });
});
