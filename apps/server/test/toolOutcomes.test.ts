/**
 * A call that acts elsewhere (an action, an MCP tool, a page tool) ends done, not done, or unknown. Unknown: the
 * request may have reached the other side but no clear answer came back. The model is told so, the server does not
 * send it again in the answer, and the answer's journal (its message's tool calls) keeps what was done or may have
 * been, also when the answer is cut short; the same question sent again does not repeat it. Against local HTTP endpoints; the runs against Postgres (TEST_DATABASE_URL).
 */
import { readFileSync } from "node:fs";
import { createServer, type IncomingMessage, type Server, type ServerResponse } from "node:http";
import { createServer as createTcp, type AddressInfo, type Server as TcpServer, type Socket } from "node:net";
import { createServer as createTls } from "node:tls";
import type { TransactionSql } from "postgres";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { callAction, writes, type ActionRow } from "../src/actions/actions.js";
import { generateAdminKey } from "../src/auth/adminKey.js";
import { createLoginCode, createUser, redeemLoginCode } from "../src/auth/console.js";
import { loadConfig } from "../src/config.js";
import { createSql, type Sql } from "../src/db/pool.js";
import { migrate } from "../src/db/migrate.js";
import { createTenant, finishMessage, getWidget, insertAdminKey, type ConversationRow } from "../src/db/store.js";
import { createApp } from "../src/http/app.js";
import type { Services } from "../src/http/env.js";
import { messages } from "../src/i18n/messages.js";
import { createLogger } from "../src/lib/log.js";
import { callMayHaveRun, McpClient, McpOutcomeUnknown, McpRpcError, modelToolName } from "../src/mcp/client.js";
import { mcpProblem } from "../src/mcp/servers.js";
import { ModelRegistry } from "../src/models/registry.js";
import type { ChatChunk, ChatModel, ChatRequest } from "../src/models/types.js";
import { startAnswer } from "../src/runs/ask.js";
import { callsBefore, RunInterrupted } from "../src/runs/executor.js";
import { interruptedNote, stepsLine, withoutStepsLine, writesNote } from "../src/runs/steps.js";
import { argsMac, digestOf } from "../src/runs/inputs.js";
import { HELD, NOT_REPEATED, pageDoesNotKnow } from "../src/runs/outcome.js";
import { createServices } from "../src/services.js";
import { DEFAULT_LAW_SOURCES } from "@m-ai-a/protocol";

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

  it("counts a short reply sent twice, to two different questions, as the same words: the card asks about the second request", () => {
    const calls = [{ name: "book", title: "Book", isError: false, outcome: "done" as const, args: "desk", told: true as const }];
    // «ok» booked the desk; its answer asked about a parking place; now «ok» again. Newest first.
    const rows = [{ id: "m2", role: "assistant", content: "Desk booked. A parking place too?", status: "complete", tool_calls: calls }, { id: "m1", role: "user", content: "ok", tool_calls: null }];
    const before = callsBefore({ content: "ok" }, rows);
    expect(before.held.size).toBe(0);
    expect([...before.tools]).toEqual([["book", { held: false, unknown: true }]]);
  });

  it("on a channel, counts an answer cut short as told of only once the finished answer after it had gone out", () => {
    const calls = [{ name: "book", title: "Book", isError: false, outcome: "done" as const, args: "desk", told: true as const }];
    const held = (sent: { cut: boolean; finished: boolean }, author_name: string | null = null) =>
      callsBefore({ content: "book" }, [
        { id: "m4", role: "assistant", content: "It was booked already.", status: "complete", sent: sent.finished, author_name, tool_calls: [] },
        { id: "m3", role: "user", content: "book", tool_calls: null },
        { id: "m2", role: "assistant", content: "", status: "failed", sent: sent.cut, tool_calls: calls },
        { id: "m1", role: "user", content: "book", tool_calls: null },
      ]).held.size;
    expect([held({ cut: true, finished: true }), held({ cut: true, finished: false }), held({ cut: false, finished: true }), held({ cut: false, finished: false })]).toEqual([0, 1, 1, 1]);
    // A reply of the team does not tell of it.
    expect(held({ cut: true, finished: true }, "a person")).toBe(1);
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

  it("knows the same arguments again, whatever the order of their names, only in the same conversation and with the installation's secret", () => {
    const [key, other] = [Buffer.alloc(32, 1), Buffer.alloc(32, 2)];
    const mac = argsMac(key, "cnv_1", { phone: "000 1234567", when: { day: 1, hour: 9 } });
    expect(mac).toMatch(/^[0-9a-f]{64}$/);
    expect(argsMac(key, "cnv_1", { when: { hour: 9, day: 1 }, phone: "000 1234567" })).toBe(mac);
    for (const changed of [argsMac(other, "cnv_1", { phone: "000 1234567", when: { day: 1, hour: 9 } }), argsMac(key, "cnv_2", { phone: "000 1234567", when: { day: 1, hour: 9 } }), argsMac(key, "cnv_1", { phone: "000 1234568", when: { day: 1, hour: 9 } })]) {
      expect(changed).not.toBe(mac);
    }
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

/** What a model does once in place of its words: it fails, or writes a term its answers may not hold. */
type Instead = "down" | "forbidden" | null;

/** Scripted by the question; each step's calls are in one batch. A question starting "fail after" fails the model on its second step. */
class ScriptedModel implements ChatModel {
  readonly id = "scripted";
  readonly provider = "test";
  readonly model = "scripted";
  /** Runs once, while the model writes its first step: before the call it asks for. */
  before: (() => Promise<void>) | null = null;
  /** Runs once, after the words that end an answer with calls: before the answer is stored. */
  after: (() => Promise<void>) | null = null;
  /** Once, before it calls anything (`start`), or after its first calls (`end`). */
  start: Instead = null;
  end: Instead = null;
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
    // Not in the helper calls, which have no tools.
    if (req.tools?.length) {
      const instead = step ? this.end : this.start;
      if (step) this.end = null;
      else this.start = null;
      if (instead === "down") throw new Error("model down");
      if (instead) {
        yield { type: "text", text: "All of it is forbidden." };
        return;
      }
    }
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
    else if (q.startsWith("one form") && step === 0 && page) yield call("open_form");
    // Files alone: the words the server gives the model for them (filesOnly).
    else if ((q.startsWith("just book") || q.includes("without a question")) && step === 0) yield call("book");
    else if (q.startsWith("just refund") && step === 0) yield call("refund");
    else if (q.startsWith("find") && step === 0) yield call("find", q === "find noting" ? `N-${++this.noted}` : undefined);
    else if (q.startsWith("refund noting") && step === 0) yield call("refund", `N-${++this.noted}`);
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
    else if (q.startsWith("book, then a law")) yield { type: "text", text: "It went as you asked. Secondo l'art. 10-bis della legge 241/1990 hai 30 giorni per rispondere." };
    else if (q.startsWith("book, then nothing")) yield { type: "text", text: "" };
    else if (q.startsWith("book, then slowly")) {
      // The second piece is sent by the timer, before the answer ends.
      yield { type: "text", text: "It went" };
      yield { type: "text", text: " as you asked." };
      await new Promise((r) => setTimeout(r, 600));
    }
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
    if (step && req.tools?.length) {
      const after = this.after;
      this.after = null;
      await after?.();
    }
    yield { type: "usage", inputTokens: 10, outputTokens: 5 };
  }
}

/**
 * `sql` for a server that, while `loss.next`, loses its connection as an answer is stored as complete: the database
 * stores it (a transaction a moment later), the server gets an error. While `loss.reading`, also as it then reads
 * what was stored. While `loss.ending`, as it stores that a run failed or was stopped; `loss.completing`, that it completed.
 */
const losingItsConnection = (sql: Sql, loss: { next: boolean; reading: boolean; ending: boolean; completing: boolean }): Sql => {
  const lose = () => {
    loss.next = false;
    return Object.assign(new Error("write CONNECTION_CLOSED"), { code: "CONNECTION_CLOSED" });
  };
  const complete = (row: unknown) => loss.next && (row as { role?: string } | undefined)?.role === "assistant" && (row as { status?: string }).status === "complete";
  const begin = (work: (tx: unknown) => Promise<unknown>) =>
    new Promise((resolve, reject) => {
      sql
        .begin(async (tx) => {
          const row = await work(tx);
          if (complete(row)) {
            reject(lose());
            await new Promise((r) => setTimeout(r, 300));
          }
          return row;
        })
        .then((row) => {
          // Of a run's transactions, only the one that ends it without an answer gives null, and the one that completes it true.
          if (!(loss.ending && row === null) && !(loss.completing && row === true)) return resolve(row);
          if (row) loss.completing = false;
          else loss.ending = false;
          reject(lose());
        }, reject);
    });
  return new Proxy(sql, {
    get: (target, name) => (name === "begin" ? begin : Reflect.get(target, name)),
    apply: (target, self, args: [TemplateStringsArray, ...unknown[]]) => {
      const text = Array.isArray(args[0]) ? args[0].join("") : "";
      if (loss.reading && /FROM messages [^]*FOR SHARE/.test(text)) {
        loss.reading = false;
        return Promise.reject(new Error("write CONNECTION_CLOSED"));
      }
      const query = Reflect.apply(target as never, self, args) as Promise<unknown[]>;
      // Other queries are parts of a query too, so they stay as they are.
      if (!loss.next || !text.includes("UPDATE messages SET content")) return query;
      return query.then((rows) => {
        if (complete(rows[0])) throw lose();
        return rows;
      });
    },
  });
};

describe.skipIf(!DB)("tool outcomes in a run (postgres)", () => {
  let sql: Sql;
  let s: Services;
  let app: ReturnType<typeof createApp>;
  /** A second server on the same database. */
  let other: Services;
  let otherApp: ReturnType<typeof createApp>;
  /** One that can lose its connection as it stores an answer. */
  let losing: Services;
  let losingApp: ReturnType<typeof createApp>;
  const loss = { next: false, reading: false, ending: false, completing: false };
  /** What the first server logs, from warnings up. */
  const logs: { msg: string; run?: string }[] = [];
  const model = new ScriptedModel();
  const env = {
    SECRET_KEY: "test-secret-key-0123456789abcdefghijkl",
    DATABASE_URL: DB,
    LOG_LEVEL: "silent",
    SERVE_WIDGET: "false",
    SERVE_CONSOLE: "false",
    OUTBOUND_ALLOW_PRIVATE_NETWORKS: "true",
  };
  let server: Server;
  let base: string;
  const hits: string[] = [];
  let adminKey: string;
  let widgetId: string;
  let visitors = 0;
  /** A widget whose assistant quotes its sources when its model fails, and one with a term its answers may not hold. */
  let chainWidget: string;
  let termWidget: string;
  /** One whose assistant reads law texts, so that its answers are checked for laws they did not read; one that takes files. */
  let lawWidget: string;
  let filesWidget: string;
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
  const waitEvent = async (runId: string, type: string, nth = 0) => {
    const deadline = Date.now() + 10_000;
    while (Date.now() < deadline) {
      const rows = await sql<{ data: Record<string, any> }[]>`SELECT data FROM run_events WHERE run_id = ${runId} AND type = ${type} ORDER BY seq OFFSET ${nth} LIMIT 1`;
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
  type Entry = { name: string; isError: boolean; outcome?: string; title?: string; args?: string; told?: true; callId?: string; line?: string };
  const answer = async (runId: string) => {
    const id = (await waitEvent(runId, "message.started")).messageId as string;
    return (await sql<{ content: string; status: string; tool_calls: Entry[] }[]>`SELECT content, status, tool_calls FROM messages WHERE id = ${id}`)[0]!;
  };
  const journal = async (runId: string) =>
    (await answer(runId)).tool_calls.map(({ name, isError, outcome }) => ({ name, isError, ...(outcome !== undefined ? { outcome } : {}) }));
  /** Approves, or declines, the action the run asks about; gives what the card was sent. */
  const decide = async (v: { token: string }, runId: string, approved: boolean) => {
    const asked = await waitEvent(runId, "tool.input_required");
    expect(asked.kind).toBe("confirmation");
    await json(req("POST", `/v1/runs/${runId}/tool-results`, { token: v.token, body: { callId: asked.callId, approved } }), 204);
    return asked;
  };
  const answerCard = async (v: { token: string }, runId: string, approved: boolean) => {
    await decide(v, runId, approved);
    return completed(runId);
  };
  /** The sentence on the card of a request sent before that may have been done. */
  const MAYBE = messages("en").stepMaybeDone;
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
    const cfg = loadConfig(env);
    const models = new ModelRegistry({ deployments: [{ id: "extractive", provider: "builtin-extractive" }], aliases: { standard: ["extractive"], chain: ["extractive"] } });
    models.register(model, ["scripted", "chain"]);
    // The page has 1.5 s to answer for a page tool.
    s = createServices(cfg, { sql, log: createLogger("warn", { write: (line: string) => void logs.push(JSON.parse(line)) }), models, inputTimeoutMs: 1500 });
    await s.bus.listen();
    app = createApp(s);
    other = createServices(cfg, { sql, log: createLogger("silent"), models, inputTimeoutMs: 1500 });
    otherApp = createApp(other);
    losing = createServices(cfg, { sql: losingItsConnection(sql, loss), log: createLogger("silent"), models, inputTimeoutMs: 1500 });
    losingApp = createApp(losing);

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
      await action("find", "GET", "/ok"),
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
    lawWidget = await widget((await json(admin("POST", "/assistants", { name: "Law", modelAlias: "scripted", actionIds: ids, lawSources: { ...DEFAULT_LAW_SOURCES, enabled: true } }), 201)).id);
    filesWidget = await widget(a.id);
    await json(admin("PATCH", `/widgets/${filesWidget}`, { features: { attachments: true } }), 200);
  });

  afterAll(async () => {
    server?.close();
    desk?.closeAllConnections();
    desk?.close();
    if (!sql) return;
    try {
      await s?.executor.shutdown(5000);
      await other?.executor.shutdown(5000);
      await losing?.executor.shutdown(5000);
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

    it("says it when part of the model's words is taken out: that part may have said what was done", async () => {
      const text = await completed(await ask(await visitor(lawWidget), "book, then a law"));
      expect(text).toContain("It went as you asked.");
      expect(text).not.toContain("30 giorni");
      expect(text.endsWith(`\n\n${BOOKED}`)).toBe(true);
    });

    it("adds nothing to an answer the model finished; the next question's model still reads its journal", async () => {
      const { webhook } = await json(admin("POST", "/webhooks", { url: `${base}/hooks`, events: ["message.completed"] }), 201);
      const v = await visitor();
      const runId = await ask(v, "just book");
      expect(await completed(runId)).toBe('Done: {"ok":"/ok/A-1"}');
      expect((await answer(runId)).tool_calls).toEqual([{ name: "book", title: "book", args: expect.stringMatching(/^[0-9a-f]{64}$/), told: true, isError: false, outcome: "done" }]);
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

    it("keeps a call's arguments as a digest nobody can compute from the values, gone with the conversation", async () => {
      const kept: string[] = [];
      for (const v of [await visitor(), await visitor()]) {
        const runId = await ask(v, "just book");
        await completed(runId);
        kept.push((await answer(runId)).tool_calls[0]!.args!);
        await json(req("DELETE", `/v1/conversations/${v.conv}`, { token: v.token }), 204);
        expect(await sql`SELECT 1 FROM messages WHERE conversation_id = ${v.conv}`).toHaveLength(0);
      }
      expect(kept[0]).not.toBe(kept[1]);
      expect(kept).not.toContain(digestOf({ orderId: "A-1" }));
    });
  });

  describe("the same question sent again (the widget's «Try again»)", () => {
    it("does not make again a call done or perhaps done by an answer cut short, however often; asked in other words, it does, on the card where the outcome is unknown", async () => {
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
      const other = await ask(v, "yes, fail after acting");
      expect(await decide(v, other, true)).toMatchObject({ name: "refund", note: MAYBE });
      await waitEvent(other, "run.failed");
      expect(await cards(other)).toBe(1);
      expect(hits).toEqual(["/ok/A-1", "/fail/A-1", "/fail/A-1"]);
    });

    it("does not either after a press no model answered: quotes in its place, or a blocked term", async () => {
      for (const [widget, question, instead, reads] of [[chainWidget, "fail after acting", "down", ["/fail/A-1"]], [termWidget, "book, then a term", "forbidden", []]] as const) {
        hits.length = 0;
        const v = await visitor(widget);
        await completed(await ask(v, question));
        expect(hits, question).toContain("/ok/A-1");
        hits.length = 0;
        model.start = instead;
        const second = await ask(v, question);
        await completed(second);
        expect(hits, question).toEqual([]);
        expect((await answer(second)).tool_calls, question).toEqual([]);
        // The model is back.
        const third = await ask(v, question);
        await completed(third);
        expect(hits, question).toEqual(reads);
        expect((await journal(third))[0], question).toEqual({ name: "book", isError: false, outcome: "done" });
      }
    });

    it("holds an action that asks too: no question is put to the visitor until a model has told them", async () => {
      hits.length = 0;
      const v = await visitor();
      model.end = "down";
      const first = await ask(v, "ask to refund");
      expect(await decide(v, first, true)).not.toHaveProperty("note");
      await waitEvent(first, "run.failed");
      expect((await answer(first)).tool_calls[0]).not.toHaveProperty("told");
      const again = await ask(v, "ask to refund");
      expect(await completed(again)).toBe(`Done: ${HELD.unknown}`);
      expect(await cards(again)).toBe(0);
      expect(hits).toEqual(["/fail/A-1"]);
      // Told by that answer, for the one before it too.
      expect((await answer(first)).tool_calls[0]).toMatchObject({ told: true });
      const once = await ask(v, "ask to refund");
      expect(await decide(v, once, true)).toMatchObject({ name: "refund_asking", note: MAYBE });
      expect(await completed(once)).toContain("Outcome unknown");
      expect(hits).toEqual(["/fail/A-1", "/fail/A-1"]);
    });

    it("holds a tool of an MCP server the same way", async () => {
      deskCalls.length = 0;
      const v = await visitor();
      model.end = "down";
      await waitEvent(await ask(v, "desk books it"), "run.failed");
      expect(await completed(await ask(v, "desk books it"))).toContain(HELD.unknown);
      expect(deskCalls).toEqual(["book"]);
      const told = await ask(v, "desk books it");
      expect(await decide(v, told, true)).toMatchObject({ note: MAYBE });
      await completed(told);
      expect(deskCalls).toEqual(["book", "book"]);
    });

    it("once told of an outcome nobody knows, asks on the card before the same call, whatever the words and the action's setting, until it is known", async () => {
      hits.length = 0;
      const v = await visitor();
      expect(await completed(await ask(v, "just refund"))).toContain("Outcome unknown");
      expect(hits).toEqual(["/fail/A-1"]);
      for (const words of ["just refund", "yes, just refund", "just refund"]) {
        const declined = await ask(v, words);
        expect(await decide(v, declined, false), words).toMatchObject({ name: "refund", note: MAYBE });
        expect(await completed(declined), words).toContain("The user declined this action.");
      }
      expect(hits).toEqual(["/fail/A-1"]);
      const allowed = await ask(v, "just refund");
      await decide(v, allowed, true);
      await completed(allowed);
      expect(hits).toEqual(["/fail/A-1", "/fail/A-1"]);
      // Known now: in other words, as the action is set.
      await sql`UPDATE messages SET tool_calls = jsonb_set(tool_calls, '{0,outcome}', '"done"') WHERE id = ${(await waitEvent(allowed, "message.started")).messageId}`;
      const known = await ask(v, "yes, just refund");
      await completed(known);
      expect(await cards(known)).toBe(0);
      expect(hits).toHaveLength(3);
    });

    it("asks the visitor before the same tool with other details, also where the action does not ask", async () => {
      for (const approved of [false, true]) {
        hits.length = 0;
        model.noted = 0;
        const v = await visitor();
        await waitEvent(await ask(v, "fail noting"), "run.failed");
        expect(hits).toEqual(["/ok/N-1"]);
        const again = await ask(v, "fail noting");
        // The one before is known to be done.
        expect(await decide(v, again, approved)).not.toHaveProperty("note");
        expect(await completed(again)).toContain(approved ? '{"ok":"/ok/N-2"}' : "The user declined this action.");
        expect(hits).toEqual(approved ? ["/ok/N-1", "/ok/N-2"] : ["/ok/N-1"]);
      }
      // Its outcome unknown, and the visitor told: the card says so for the new details too.
      model.noted = 0;
      const v = await visitor();
      await completed(await ask(v, "refund noting"));
      const other = await ask(v, "refund noting");
      expect(await decide(v, other, false)).toMatchObject({ input: { orderId: "N-2" }, note: MAYBE });
      // Ended before the next test, whose scripted failure its model would take.
      await completed(other);
    });

    /** The time in the database, in words: a parameter that is a time loses its microseconds. */
    const clock = async () => (await sql<{ at: string }[]>`SELECT clock_timestamp()::text AS at`)[0]!.at;
    /** The channel sends what the conversation holds so far. */
    const deliver = async (v: { conv: string }) => {
      await sql`
        INSERT INTO channel_threads (id, tenant_id, widget_id, address) SELECT 'thr_' || id, tenant_id, widget_id, id FROM conversations WHERE id = ${v.conv}
        ON CONFLICT DO NOTHING`;
      await sql`
        INSERT INTO channel_outbound (id, tenant_id, widget_id, thread_id, conversation_id, source, kind, text, state, sent_at)
        SELECT 'cout_' || m.id, m.tenant_id, t.widget_id, t.id, m.conversation_id, 'msg:' || m.id, 'answer', 'x', 'sent', clock_timestamp()
        FROM messages m JOIN channel_threads t ON t.id = 'thr_' || m.conversation_id WHERE m.conversation_id = ${v.conv} AND m.role = 'assistant'
        ON CONFLICT DO NOTHING`;
    };
    /**
     * Asks as a channel does (channels/core.ts): nobody can be asked on a card there. The answers before had gone out,
     * unless `sent` is false; `pieces`: when each of the messages asked as this question arrived.
     */
    const askAsText = async (v: { conv: string }, content: string, { sent = true, pieces = [] }: { sent?: boolean; pieces?: string[] } = {}) => {
      if (sent) await deliver(v);
      const [conv] = await sql<ConversationRow[]>`SELECT * FROM conversations WHERE id = ${v.conv}`;
      const widget = (await getWidget(sql, conv!.tenant_id, widgetId))!;
      const subject = { id: conv!.subject_id, kind: "anonymous" as const, name: null, email: null };
      const r = await startAnswer(s, { widget, conv: conv!, content, subject, access: ["public"], locale: "en", limits: { subject: v.conv, address: "text" }, textOnly: true,
        inTx: async (tx, { run }) => {
          for (const [i, at] of pieces.entries()) {
            await tx`
              INSERT INTO channel_inbound (id, tenant_id, widget_id, thread_id, provider_message_id, kind, sent_at, state, run_id, created_at)
              VALUES (${`${run.id}_${i}`}, ${conv!.tenant_id}, ${widgetId}, ${`thr_${v.conv}`}, ${`${run.id}_${i}`}, 'text', ${at}::text::timestamptz, 'asked', ${run.id}, ${at}::text::timestamptz)`;
          }
        },
      });
      if (!("run" in r)) throw new Error("not a new run");
      return completed(r.run.id);
    };

    it("does not perform the same tool with other details where nobody can be asked, until it is asked for in other words", async () => {
      hits.length = 0;
      model.noted = 0;
      const v = await visitor();
      await waitEvent(await ask(v, "fail noting"), "run.failed");
      expect(await askAsText(v, "fail noting")).toContain(HELD.other);
      expect(hits).toEqual(["/ok/N-1"]);
      expect(await askAsText(v, "yes, fail noting")).toContain('{"ok":"/ok/N-3"}');
      expect(hits).toEqual(["/ok/N-1", "/ok/N-3"]);
    });

    it("where nobody can be asked, makes again a call whose outcome is unknown once a model has told the person: their words answer it", async () => {
      hits.length = 0;
      model.noted = 0;
      const v = await visitor();
      model.end = "down";
      await waitEvent(await ask(v, "just refund"), "run.failed");
      expect(await askAsText(v, "just refund")).toContain(HELD.unknown);
      expect(hits).toEqual(["/fail/A-1"]);
      expect(await askAsText(v, "just refund")).toContain("Outcome unknown: the request was sent");
      expect(hits).toEqual(["/fail/A-1", "/fail/A-1"]);
      // With other details too.
      await askAsText(v, "refund noting");
      expect(await askAsText(v, "refund noting")).toContain("Outcome unknown: the request was sent");
      expect(hits.slice(2)).toEqual(["/fail/N-1", "/fail/N-2"]);
    });

    it("neither holds nor asks about what only reads: its result is needed again", async () => {
      for (const [words, first, second] of [["find it", "A-1", "A-1"], ["find noting", "N-1", "N-2"]] as const) {
        hits.length = 0;
        model.noted = 0;
        const v = await visitor();
        model.end = "down";
        await waitEvent(await ask(v, words), "run.failed");
        const again = await ask(v, words);
        expect(await completed(again), words).toBe(`Done: {"ok":"/ok/${second}"}`);
        expect(await cards(again), words).toBe(0);
        expect(hits, words).toEqual([`/ok/${first}`, `/ok/${second}`]);
      }
    });

    it("knows the calls of an answer cut short by the restart that changed SECRET_KEY", async () => {
      hits.length = 0;
      const v = await visitor();
      model.end = "down";
      await waitEvent(await ask(v, "just book"), "run.failed");
      const cfg = loadConfig({ ...env, SECRET_KEY: "another-secret-key-0123456789abcdefghijkl", SECRET_KEY_PREVIOUS: env.SECRET_KEY });
      const later = createServices(cfg, { sql, log: createLogger("silent"), models: s.models, inputTimeoutMs: 1500 });
      try {
        const { run } = await json(req("POST", `/v1/conversations/${v.conv}/runs`, { token: v.token, body: { content: "just book" }, through: createApp(later) }), 202);
        expect(await completed(run.id)).toContain(HELD.done);
        expect(hits).toEqual(["/ok/A-1"]);
      } finally {
        await later.executor.shutdown(5000);
      }
    });

    it("asks on the card before making again what an answer the model finished did: nobody knows that it reached the visitor", async () => {
      hits.length = 0;
      const v = await visitor();
      // The visitor's stream was lost: the answer was stored, and nobody read it.
      const first = await ask(v, "just book");
      await completed(first);
      expect((await answer(first)).tool_calls[0]).toMatchObject({ outcome: "done", told: true });
      for (const time of ["second", "third"]) {
        const again = await ask(v, "just book");
        expect(await decide(v, again, false), time).toMatchObject({ name: "book", input: { orderId: "A-1" }, note: MAYBE });
        expect(await completed(again), time).toContain("The user declined this action.");
        expect(await cards(again), time).toBe(1);
        expect(hits, time).toEqual(["/ok/A-1"]);
      }
      // They did read it, and want it once more: one card, and Yes does it.
      const meant = await ask(v, "just book");
      expect(await answerCard(v, meant, true)).toBe('Done: {"ok":"/ok/A-1"}');
      expect(await cards(meant)).toBe(1);
      expect(hits).toEqual(["/ok/A-1", "/ok/A-1"]);
      // In other words: as the action is set.
      const other = await ask(v, "yes, just book");
      await completed(other);
      expect(await cards(other)).toBe(0);
      expect(hits).toHaveLength(3);
    });

    it("does so for the same tool with other details too: they may be the same thing in other words", async () => {
      hits.length = 0;
      model.noted = 1;
      const v = await visitor();
      expect(await completed(await ask(v, "fail noting"))).toContain("/ok/N-2");
      const again = await ask(v, "fail noting");
      expect(await decide(v, again, false)).toMatchObject({ input: { orderId: "N-3" }, note: MAYBE });
      await completed(again);
      expect(hits).toEqual(["/ok/N-2"]);
    });

    it("where nobody can be asked, makes again what an answer the model finished did once it had gone out; until then not, whatever the words", async () => {
      hits.length = 0;
      const v = await visitor();
      expect(await askAsText(v, "just book")).toBe('Done: {"ok":"/ok/A-1"}');
      for (const words of ["just book", "yes, just book", "just book\njust book"]) expect(await askAsText(v, words, { sent: false }), words).toContain(HELD.done);
      expect(hits).toEqual(["/ok/A-1"]);
      for (const words of ["just book", "yes, just book"]) expect(await askAsText(v, words), words).toBe('Done: {"ok":"/ok/A-1"}');
      expect(hits).toHaveLength(3);

      // Other details: held for the same words, another request in other words.
      hits.length = 0;
      model.noted = 1;
      const w = await visitor();
      await askAsText(w, "fail noting");
      expect(await askAsText(w, "fail noting", { sent: false })).toContain(HELD.other);
      expect(await askAsText(w, "yes, fail noting", { sent: false })).toContain("/ok/N-4");
      expect(hits).toEqual(["/ok/N-2", "/ok/N-4"]);
    });

    it("on a channel, an answer sent in several texts counts only once all of them had gone out", async () => {
      hits.length = 0;
      const v = await visitor();
      await askAsText(v, "just book");
      await deliver(v);
      await sql`
        INSERT INTO channel_outbound (id, tenant_id, widget_id, thread_id, conversation_id, source, kind, text, state)
        SELECT id || '_2', tenant_id, widget_id, thread_id, conversation_id, source || '#2', kind, text, 'failed' FROM channel_outbound WHERE conversation_id = ${v.conv}`;
      expect(await askAsText(v, "just book")).toContain(HELD.done);
      expect(hits).toEqual(["/ok/A-1"]);
    });

    it("on a channel, a question of several messages came before the answer when its first message did", async () => {
      hits.length = 0;
      const v = await visitor();
      await askAsText(v, "just book");
      const early = await clock();
      await deliver(v);
      expect(await askAsText(v, "just book\nthank you", { pieces: [early, await clock()] })).toContain(HELD.done);
      expect(hits).toEqual(["/ok/A-1"]);
      await deliver(v);
      expect(await askAsText(v, "just book\nthank you", { pieces: [await clock(), await clock()] })).toContain("/ok/A-1");
      expect(hits).toHaveLength(2);
    });

    it("knows files sent without words by what is in them: the same file is the same question, another file is not", async () => {
      const upload = async (v: { token: string; conv: string }, text: string) => {
        const res = await app.request(`/v1/conversations/${v.conv}/attachments?name=request.txt`, { method: "POST", headers: { authorization: `Bearer ${v.token}`, origin: ORIGIN, "content-type": "text/plain" }, body: text });
        return (await json(res, 201)).id as string;
      };
      for (const [words, second, booked] of [["", "Form A", 1], ["", "Form B", 2], ["just book", "Form A", 1], ["just book", "Form B", 2], ["just book", null, 2]] as const) {
        hits.length = 0;
        const v = await visitor(filesWidget);
        model.end = "down";
        await waitEvent(await ask(v, words, { attachmentIds: [await upload(v, "Form A")] }), "run.failed");
        expect(hits).toEqual(["/ok/A-1"]);
        const text = await completed(await ask(v, words, second === null ? {} : { attachmentIds: [await upload(v, second)] }));
        expect(hits.length, `${words} ${second}`).toBe(booked);
        expect(text.includes(HELD.done), `${words} ${second}`).toBe(booked === 1);
      }
    });

    describe("a page tool", () => {
      const clientTools = [{ name: "open_form", description: "Opens the form", parameters: { type: "object", properties: { orderId: { type: "string" } } } }];
      /** The page's answer to the run's only question, which is never the card. */
      const page = async (v: { token: string }, runId: string, output: string, isError = false) => {
        const asked = await waitEvent(runId, "tool.input_required");
        expect(asked).toMatchObject({ kind: "client", name: "open_form" });
        await json(req("POST", `/v1/runs/${runId}/tool-results`, { token: v.token, body: { callId: asked.callId, output, isError } }), 204);
      };
      /** What the widget answers for a page that was left while its tool ran. */
      const LEFT = "The page that asked for this tool was closed or reloaded: whether the tool ran is unknown.";

      it("that was done runs again on the same question: its result is on the page only", async () => {
        const v = await visitor();
        model.end = "down";
        const first = await ask(v, "one form", { clientTools });
        await page(v, first, "opened");
        await waitEvent(first, "run.failed");
        const again = await ask(v, "one form", { clientTools });
        await page(v, again, "opened");
        expect(await completed(again)).toBe("Done: opened");
        expect(await journal(again)).toEqual([{ name: "open_form", isError: false, outcome: "done" }]);
      });

      it("that leaves the page, so that its outcome is never known, runs each time it is asked for, without the card", async () => {
        const v = await visitor();
        for (const words of ["one form", "one form, please", "one form once more", "one form once more"]) {
          const runId = await ask(v, words, { clientTools });
          await page(v, runId, LEFT, true);
          expect(await completed(runId), words).toContain("Outcome unknown");
          expect(await cards(runId), words).toBe(1);
          expect(await steps(runId), words).toEqual([{ name: "open_form", isError: true, outcome: "unknown" }]);
        }
      });

      it("whose outcome is unknown is held on the same question until a model has told the visitor", async () => {
        const v = await visitor();
        model.end = "down";
        const first = await ask(v, "one form", { clientTools });
        await page(v, first, LEFT, true);
        await waitEvent(first, "run.failed");
        const again = await ask(v, "one form", { clientTools });
        expect(await completed(again)).toContain(`Done: ${HELD.unknown}`);
        expect(await cards(again)).toBe(0);
        const told = await ask(v, "one form", { clientTools });
        await page(v, told, "opened");
        expect(await completed(told)).toBe("Done: opened");
      });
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
      const { messageId } = await waitEvent(booked, "message.started");
      await sql.begin(async (tx) => {
        // A finished answer does not turn back by itself (107_final_states.sql).
        await tx`SET LOCAL session_replication_role = replica`;
        await tx`UPDATE messages SET status = 'streaming' WHERE id = ${messageId}`;
      });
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

  describe("an answer the database does not store, or stores without the server hearing so", () => {
    /** While `work` runs, `does` (PL/pgSQL) goes before each of these writes: a table's writes of a kind, those `when` is true of. */
    const beforeWrites = async <T>(writes: readonly { table: string; write: string; when: string }[], does: string, work: () => Promise<T>): Promise<T> => {
      // What a test that ran out of time left behind goes first, so that it fails alone.
      const clear = "DROP FUNCTION IF EXISTS before_write CASCADE; DROP SEQUENCE IF EXISTS seen_writes;";
      await sql.unsafe(`
        ${clear}
        CREATE SEQUENCE seen_writes;
        CREATE FUNCTION before_write() RETURNS trigger LANGUAGE plpgsql AS $$ BEGIN ${does} RETURN NEW; END $$;
        ${writes.map(({ table, write, when }, i) => `CREATE TRIGGER before_write_${i} BEFORE ${write} ON ${table} FOR EACH ROW WHEN (${when}) EXECUTE FUNCTION before_write();`).join("\n")}`);
      try {
        return await work();
      } finally {
        await sql.unsafe(clear);
      }
    };
    /** While `work` runs, the database refuses the first `times` of these writes. */
    const refusingWrites = <T>(times: number, writes: Parameters<typeof beforeWrites>[0], work: () => Promise<T>) =>
      beforeWrites(writes, `IF nextval('seen_writes') <= ${times} THEN RAISE EXCEPTION 'refused'; END IF;`, work);
    /** The same for the writes that would make an answer (or a run) `status`. */
    const refusing = <T>(status: "complete" | "failed", times: number, work: () => Promise<T>, table: "messages" | "runs" = "messages") =>
      refusingWrites(times, [{ table, write: "UPDATE OF status", when: `NEW.status = '${status}'` }], work);
    const runOf = async (runId: string) => (await sql<{ status: string; error_code: string | null; ended: boolean }[]>`SELECT status, error_code, finished_at IS NOT NULL AS ended FROM runs WHERE id = ${runId}`)[0];
    const eventsOf = async (runId: string) => (await sql<{ type: string }[]>`SELECT type FROM run_events WHERE run_id = ${runId} ORDER BY seq`).map((e) => e.type);
    const failed = async (v: { token: string; conv: string }, question: string) => {
      const runId = await ask(v, question);
      return { runId, message: (await waitEvent(runId, "run.failed")).message as string };
    };

    /** Asks the server that loses its connection as it stores the answer. */
    const askLosing = async (v: { token: string; conv: string }) => {
      loss.next = true;
      return (await json(req("POST", `/v1/conversations/${v.conv}/runs`, { token: v.token, body: { content: "just book" }, through: losingApp }), 202)).run.id as string;
    };

    it("counts nobody as told by an answer that was not stored: sent again, it repeats nothing", async () => {
      hits.length = 0;
      const v = await visitor();
      const cut = await refusing("complete", 2, async () => [await failed(v, "just book"), await failed(v, "just book")]);
      for (const { runId, message } of cut) {
        expect(message).toContain(BOOKED);
        const { status, tool_calls } = await answer(runId);
        expect({ status, outcome: tool_calls[0]!.outcome, told: tool_calls[0]!.told }).toEqual({ status: "failed", outcome: "done", told: undefined });
      }
      const third = await ask(v, "just book");
      await completed(third);
      expect(hits).toEqual(["/ok/A-1"]);
      // Stored, it tells the visitor of the calls before it too.
      for (const runId of [...cut.map((x) => x.runId), third]) expect((await answer(runId)).tool_calls[0]!.told).toBe(true);
    });

    it("keeps the server's line once under quotes or a refusal that were not stored", async () => {
      for (const [widget, question, instead] of [[chainWidget, "just book", "down"], [widgetId, "book, then refuse", null]] as const) {
        model.end = instead;
        const { runId, message } = await refusing("complete", 1, async () => failed(await visitor(widget), question));
        const { status, content, tool_calls } = await answer(runId);
        expect(status, question).toBe("failed");
        expect(content, question).toMatch(new RegExp(`^\\S[^]*\\n\\n${BOOKED}$`));
        expect(content.split(BOOKED), question).toHaveLength(2);
        expect(tool_calls.at(-1)!.line, question).toBe(BOOKED);
        expect(message.split(BOOKED), question).toHaveLength(2);
      }
    });

    it("lets an answer stand that was stored although the server got an error: the run completes with it", async () => {
      // A model's answer, stored in a transaction, and quotes, stored by one statement.
      for (const [widget, instead, text, told] of [[widgetId, null, /^Done: /, true], [chainWidget, "down", new RegExp(`\\n\\n${BOOKED}$`), undefined]] as const) {
        hits.length = 0;
        model.end = instead;
        const runId = await askLosing(await visitor(widget));
        await waitEvent(runId, "run.completed");
        expect(loss.next).toBe(false);
        const { status, content, tool_calls } = await answer(runId);
        expect({ status, told: tool_calls[0]!.told }).toEqual({ status: "complete", told });
        expect(content).toMatch(text);
        expect(content.split(BOOKED).length).toBe(told ? 1 : 2);
        // As any answer: nothing says it failed, to the visitor or in the console.
        const [stored, end] = await lastEvents(runId, 2);
        expect(stored).toMatchObject({ type: "message.completed", data: { message: { status: "complete", content }, answerMode: told ? "model" : "quotes" } });
        expect(end).toMatchObject({ type: "run.completed", data: { answerMode: told ? "model" : "quotes" } });
        expect(await sql`SELECT status, error_code FROM runs WHERE id = ${runId}`).toEqual([{ status: "completed", error_code: null }]);
        expect(hits).toEqual(["/ok/A-1"]);
      }
    });

    it("lets it stand also when what was stored cannot be read at once: its run completes all the same", async () => {
      hits.length = 0;
      loss.reading = true;
      const runId = await askLosing(await visitor());
      await waitEvent(runId, "run.completed");
      expect(loss).toEqual({ next: false, reading: false, ending: false, completing: false });
      const { status, content, tool_calls } = await answer(runId);
      expect({ status, content, told: tool_calls[0]!.told }).toEqual({ status: "complete", content: 'Done: {"ok":"/ok/A-1"}', told: true });
      const [stored, end] = await lastEvents(runId, 2);
      expect(stored).toMatchObject({ type: "message.completed", data: { message: { status: "complete", content }, answerMode: "model" } });
      expect(end).toMatchObject({ type: "run.completed", data: { answerMode: "model" } });
      expect(await runOf(runId)).toEqual({ status: "completed", error_code: null, ended: true });
      expect(hits).toEqual(["/ok/A-1"]);
    });

    it("gives the client a stored answer, and completes its run, when the answer's event or a piece of text before it cannot be sent", async () => {
      for (const [question, when, content] of [
        ["just book", "NEW.type = 'message.completed'", 'Done: {"ok":"/ok/A-1"}'],
        ["book, then slowly", "NEW.type = 'message.delta' AND NEW.data->>'text' LIKE '%as you asked%'", "It went as you asked."],
      ] as const) {
        hits.length = 0;
        const v = await visitor();
        const runId = await refusingWrites(1, [{ table: "run_events", write: "INSERT", when }], async () => {
          const id = await ask(v, question);
          await waitEvent(id, "run.completed");
          return id;
        });
        expect(await answer(runId), question).toMatchObject({ status: "complete", content, tool_calls: [{ outcome: "done", told: true }] });
        const [stored, end] = await lastEvents(runId, 2);
        expect(stored, question).toMatchObject({ type: "message.completed", data: { message: { status: "complete", content }, answerMode: "model" } });
        expect(end!.type, question).toBe("run.completed");
        const types = await eventsOf(runId);
        expect(types.filter((t) => t === "message.completed"), question).toHaveLength(1);
        expect(types.filter((t) => t === "message.delta"), question).toHaveLength(1);
        expect(types, question).not.toContain("run.failed");
        expect(await runOf(runId), question).toEqual({ status: "completed", error_code: null, ended: true });
        expect(hits, question).toEqual(["/ok/A-1"]);
      }
    });

    /** Waits until the server has no answer in progress. */
    const idle = async () => {
      for (const end = Date.now() + 8000; s.executor.activeCount && Date.now() < end; ) await new Promise((r) => setTimeout(r, 25));
      expect(s.executor.activeCount).toBe(0);
    };

    it("leaves a run whose failure the database refuses too, its own or its answer's, to the reaper, which ends both", async () => {
      for (const table of ["messages", "runs"] as const) {
        hits.length = 0;
        const v = await visitor();
        const runId = await refusing(
          "failed",
          99,
          async () => {
            const id = await ask(v, "fail after acting");
            await reached("/ok/A-1");
            await idle();
            return id;
          },
          table,
        );
        expect((await answer(runId)).status, table).toBe("streaming");
        await sql`UPDATE runs SET heartbeat_at = now() - interval '1 minute' WHERE id = ${runId}`;
        expect(await other.executor.reapStale(), table).toBe(1);
        expect((await waitEvent(runId, "run.failed")).message, table).toContain(BOOKED_NOT_REFUND);
        expect(await answer(runId), table).toMatchObject({ status: "failed", content: BOOKED_NOT_REFUND });
        hits.length = 0;
        await failed(v, "fail after acting");
        // Only the read.
        expect(hits, table).toEqual(["/fail/A-1"]);
      }
    });

    it("leaves a run that cannot be ended after its answer was stored to the reaper, which completes it: the client gets the answer, webhooks too", async () => {
      const { webhook } = await json(admin("POST", "/webhooks", { url: `${base}/hooks`, events: ["message.completed"] }), 201);
      const sent = (runId: string) => sql<{ payload: { body: string } }[]>`SELECT payload FROM jobs WHERE type = 'deliver_webhook' AND payload->>'body' LIKE ${`%${runId}%`}`;
      // A model's answer, and quotes; the last one's event was stored, and is not repeated.
      for (const [widget, instead, answerMode, event] of [[widgetId, null, null, false], [chainWidget, "down", "quotes", false], [widgetId, null, "model", true]] as const) {
        hits.length = 0;
        model.end = instead;
        const v = await visitor(widget);
        const runId = await refusingWrites(
          99,
          [
            ...(event ? [] : [{ table: "run_events", write: "INSERT", when: "NEW.type = 'message.completed'" }]),
            { table: "runs", write: "UPDATE OF status", when: "NEW.status IN ('completed', 'failed')" },
          ],
          async () => {
            const id = await ask(v, "just book");
            await reached("/ok/A-1");
            await idle();
            return id;
          },
        );
        const { status, content } = await answer(runId);
        expect(status).toBe("complete");
        expect(await runOf(runId)).toEqual({ status: "running", error_code: null, ended: false });
        expect(await sent(runId)).toHaveLength(0);
        // Not lost yet, then lost; ended once.
        expect(await other.executor.reapStale()).toBe(0);
        await sql`UPDATE runs SET heartbeat_at = now() - interval '1 minute' WHERE id = ${runId}`;
        expect(await other.executor.reapStale()).toBe(1);
        expect(await other.executor.reapStale()).toBe(0);
        expect(await runOf(runId)).toEqual({ status: "completed", error_code: null, ended: true });
        const [stored, end] = await lastEvents(runId, 2);
        expect(stored).toMatchObject({ type: "message.completed", data: { message: { status: "complete", content }, answerMode } });
        expect(end).toEqual({ type: "run.completed", data: { usage: null } });
        const types = await eventsOf(runId);
        expect(types.filter((t) => t === "message.completed")).toHaveLength(1);
        expect(types).not.toContain("run.failed");
        const [hook, ...more] = await sent(runId);
        expect(more).toEqual([]);
        expect(JSON.parse(hook!.payload.body).data).toMatchObject({
          conversationId: v.conv,
          runId,
          subject: { kind: "anonymous" },
          question: { content: "just book" },
          answer: { status: "complete", content },
          tools: [{ name: "book", isError: false, outcome: "done" }],
          usage: null,
          guardrail: null,
        });
        expect(hits).toEqual(["/ok/A-1"]);
      }
      await admin("DELETE", `/webhooks/${webhook.id}`);
    });

    it("tries again to end a lost run and its answer where the database refuses one of them, and looks again at neither once both ended", async () => {
      for (const table of ["messages", "runs"] as const) {
        hits.length = 0;
        const v = await visitor();
        const runId = await ask(v, "batch");
        await reached("/slow/A-1");
        const lose = () => sql`UPDATE runs SET heartbeat_at = now() - interval '1 minute' WHERE id = ${runId}`;
        await refusing(
          "failed",
          1,
          async () => {
            await lose();
            expect(await other.executor.reapStale(), table).toBe(0);
            // Neither ended without the other.
            expect((await answer(runId)).status, table).toBe("streaming");
            expect(await runOf(runId), table).toMatchObject({ ended: false });
            await lose();
            expect(await other.executor.reapStale(), table).toBe(1);
          },
          table,
        );
        expect(await answer(runId), table).toMatchObject({ status: "failed", content: BOOKED_NOT_SLOW });
        expect(await runOf(runId), table).toEqual({ status: "failed", error_code: "executor_lost", ended: true });
        expect((await lastEvents(runId, 1))[0], table).toMatchObject({ type: "run.failed" });
        await idle();
      }
    });

    it("a lost run whose answer another connection holds waits for the next try, and holds back no other", async () => {
      const runs: string[] = [];
      for (let n = 0; n < 2; n++) runs.push(await ask(await visitor(), "batch"));
      // Its second call is under way.
      for (const id of runs) await waitEvent(id, "tool.started", 1);
      const lose = () => sql`UPDATE runs SET heartbeat_at = now() - interval '1 minute' WHERE id = ANY(${runs}) AND finished_at IS NULL`;
      const { messageId } = await waitEvent(runs[0]!, "message.started");
      await sql.begin(async (tx) => {
        await tx`SELECT 1 FROM messages WHERE id = ${messageId} FOR UPDATE`;
        await lose();
        expect(await s.executor.reapStale()).toBe(1);
        expect(await runOf(runs[0]!)).toMatchObject({ status: "running", ended: false });
        expect(await runOf(runs[1]!)).toMatchObject({ status: "failed", ended: true });
        await lose();
        expect(await s.executor.reapStale()).toBe(0);
      });
      // Said once, not at every pass.
      expect(logs.filter((l) => runs.includes(l.run ?? "") && l.msg.startsWith("a lost run cannot be ended yet")).map((l) => l.run)).toEqual([runs[0]]);
      await lose();
      expect(await s.executor.reapStale()).toBe(1);
      expect(await runOf(runs[0]!)).toMatchObject({ status: "failed", ended: true });
      await idle();
    });

    it("an answer finished after another server ended its run as lost changes nothing of what that server told", async () => {
      hits.length = 0;
      const v = await visitor();
      let started!: (id: string) => void;
      const id = new Promise<string>((r) => (started = r));
      // This server stands still after its last words, long enough to be taken for lost; then it goes on.
      model.after = async () => {
        for (let ended = 0; !ended; ) {
          await sql`UPDATE runs SET heartbeat_at = now() - interval '1 minute' WHERE id = ${await id}`;
          ended = await other.executor.reapStale();
        }
      };
      const runId = await ask(v, "just book");
      started(runId);
      expect((await waitEvent(runId, "run.failed")).message).toContain(BOOKED);
      await idle();
      const { status, content, tool_calls } = await answer(runId);
      expect({ status, content, told: tool_calls[0]!.told }).toEqual({ status: "failed", content: BOOKED, told: undefined });
      expect(await runOf(runId)).toEqual({ status: "failed", error_code: "executor_lost", ended: true });
      expect((await eventsOf(runId)).at(-1)).toBe("run.failed");
      // Nor beside it: no language, no offer of a person.
      const { messageId } = await waitEvent(runId, "message.started");
      const [m] = await sql<{ tenant_id: string }[]>`SELECT tenant_id FROM messages WHERE id = ${messageId}`;
      expect(await finishMessage(sql, m!.tenant_id, messageId, "late", [], "complete", null, { reason: "late", only: true }, "en")).toBeNull();
      expect(await sql`SELECT message_id FROM message_languages WHERE message_id = ${messageId} UNION ALL SELECT message_id FROM handoff_proposals WHERE message_id = ${messageId}`).toHaveLength(0);
      // Sent again, it does nothing twice.
      expect(await completed(await ask(v, "just book"))).toContain(HELD.done);
      expect(hits).toEqual(["/ok/A-1"]);
    });

    /** Waits until `n` connections of this database wait for a lock, or sleep. */
    const waiting = async (what: "Lock" | "PgSleep", n: number) => {
      for (const end = Date.now() + 8000; ; await new Promise((r) => setTimeout(r, 10))) {
        const rows = await sql`SELECT 1 FROM pg_stat_activity WHERE datname = current_database() AND ${what} IN (wait_event_type, wait_event)`;
        if (rows.length >= n) return;
        if (Date.now() > end) throw new Error(`${n} connections did not wait`);
      }
    };

    it("a conversation deleted, by its visitor or in the console, while its answer is being stored: deleted, although each waits for the other", async () => {
      for (const how of ["visitor", "conversation", "subject"] as const) {
        const v = await visitor();
        const subject = (await sql<{ subject_id: string }[]>`SELECT subject_id FROM conversations WHERE id = ${v.conv}`)[0]!.subject_id;
        // The answer's row is held from the moment its calls are marked as told.
        await beforeWrites([{ table: "messages", write: "UPDATE OF status", when: "NEW.status = 'complete'" }], "PERFORM pg_sleep(0.5);", async () => {
          await ask(v, "just book");
          await waiting("PgSleep", 1);
          // Through the other server: this one would stop the answer first.
          const res =
            how === "visitor"
              ? await req("DELETE", `/v1/conversations/${v.conv}`, { token: v.token, through: otherApp })
              : await req("DELETE", how === "conversation" ? `/v1/admin/conversations/${v.conv}` : `/v1/admin/subjects/${encodeURIComponent(subject)}`, { token: adminKey, origin: null, through: otherApp });
          expect(res.status, `${how}: ${await res.text()}`).toBe(how === "subject" ? 200 : 204);
          await idle();
        });
        expect(await sql`SELECT 1 FROM messages WHERE conversation_id = ${v.conv}`, how).toHaveLength(0);
      }
    });

    it("an answer stopped while its conversation is deleted: neither waits for the other", async () => {
      hits.length = 0;
      const v = await visitor();
      const runId = await ask(v, "batch");
      await reached("/slow/A-1");
      const { messageId } = await waitEvent(runId, "message.started");
      const own = async (tx: TransactionSql<{}>) => (await tx<{ pid: number }[]>`SELECT pg_backend_pid() AS pid`)[0]!.pid;
      /** Waits until `n` connections wait behind these two transactions, and no other's. */
      const behind = async (pids: number[], n: number) => {
        for (const end = Date.now() + 8000; ; await new Promise((r) => setTimeout(r, 10))) {
          if ((await sql`SELECT 1 FROM pg_stat_activity WHERE pg_blocking_pids(pid) && ${pids}::int[]`).length >= n) return;
          if (Date.now() > end) throw new Error(`${n} connections did not wait`);
        }
      };
      let release!: () => void;
      const held = new Promise<void>((r) => (release = r));
      let locked!: (pid: number) => void;
      const isLocked = new Promise<number>((r) => (locked = r));
      const holding = sql.begin(async (tx) => {
        const pid = await own(tx);
        await tx`SELECT 1 FROM messages WHERE id = ${messageId} FOR UPDATE`;
        locked(pid);
        await held;
      });
      // Only once the answer's row is held: a deletion that comes first is done at once, and leaves no run to stop.
      const holder = await isLocked;
      // The deletion comes to the answer first, the stop behind it. Without the routes' second try, which would hide it.
      let begun!: (pid: number) => void;
      const isBegun = new Promise<number>((r) => (begun = r));
      const deleting = sql.begin(async (tx) => {
        begun(await own(tx));
        return tx`DELETE FROM conversations WHERE id = ${v.conv} RETURNING id`;
      });
      try {
        const deleter = await isBegun;
        await behind([holder], 1);
        await json(req("POST", `/v1/runs/${runId}/cancel`, { token: v.token }), 202);
        await behind([holder, deleter], 2);
      } finally {
        // Also when a step failed: a row left held would stop the tests after this one.
        release();
        await holding;
      }
      expect(await deleting).toHaveLength(1);
      await idle();
      expect(logs.filter((l) => l.run === runId)).toEqual([]);
    });

    it("ends the visitor's stream with the steps done also when the server did not hear that the run's end was stored", async () => {
      for (const stop of [false, true]) {
        hits.length = 0;
        const v = await visitor();
        loss.ending = true;
        const runId = (await json(req("POST", `/v1/conversations/${v.conv}/runs`, { token: v.token, body: { content: stop ? "batch" : "fail after acting" }, through: losingApp }), 202)).run.id as string;
        if (stop) {
          await reached("/slow/A-1");
          await json(req("POST", `/v1/runs/${runId}/cancel`, { token: v.token, through: losingApp }), 202);
        }
        for (const end = Date.now() + 8000; losing.executor.activeCount && Date.now() < end; ) await new Promise((r) => setTimeout(r, 25));
        expect(loss.ending).toBe(false);
        expect(await runOf(runId)).toMatchObject({ status: stop ? "cancelled" : "failed", ended: true });
        expect((await eventsOf(runId)).filter((t) => t.startsWith("run.") && t !== "run.started")).toEqual([]);
        await sql`UPDATE runs SET finished_at = now() - interval '1 minute' WHERE id = ${runId}`;
        const stream = await (await req("GET", `/v1/runs/${runId}/events`, { token: v.token })).text();
        const last = JSON.parse([...stream.matchAll(/^data: (.*)$/gm)].at(-1)![1]!);
        if (stop) expect(last).toMatchObject({ type: "run.cancelled", data: { message: BOOKED_NOT_SLOW } });
        else expect(last).toMatchObject({ type: "run.failed", data: { code: "executor_lost", message: `${messages("en").failed.executor_lost} ${BOOKED_NOT_REFUND}` } });
      }
    });

    const closed = () => Object.assign(new Error("write CONNECTION_CLOSED"), { code: "CONNECTION_CLOSED" });
    /** A server of its own on `db`. */
    const serverOn = (db: Sql) => {
      const x = createServices(loadConfig(env), { sql: db, log: createLogger("silent"), models: s.models, inputTimeoutMs: 1500 });
      return { x, through: createApp(x) };
    };
    const askOn = async (through: ReturnType<typeof createApp>, v: { token: string; conv: string }, content: string) =>
      (await json(req("POST", `/v1/conversations/${v.conv}/runs`, { token: v.token, body: { content }, through }), 202)).run.id as string;
    const rest = async (x: Services) => {
      for (const end = Date.now() + 10_000; x.executor.activeCount && Date.now() < end; ) await new Promise((r) => setTimeout(r, 25));
      expect(x.executor.activeCount).toBe(0);
    };
    /** With a webhook for answers: gives how many were queued for a run. */
    const hooked = async (work: (sent: (runId: string) => Promise<number>) => Promise<void>) => {
      const { webhook } = await json(admin("POST", "/webhooks", { url: `${base}/hooks`, events: ["message.completed"] }), 201);
      try {
        await work(async (runId) => (await sql`SELECT 1 FROM jobs WHERE type = 'deliver_webhook' AND payload->>'body' LIKE ${`%${runId}%`}`).length);
      } finally {
        await admin("DELETE", `/webhooks/${webhook.id}`);
      }
    };
    /** Its events tell of one answer, then of one end, the run's completion. */
    const completedOnce = async (runId: string, what = "") => {
      const types = await eventsOf(runId);
      expect(types.filter((t) => ["message.completed", "run.completed", "run.failed", "run.cancelled"].includes(t)), what).toEqual(["message.completed", "run.completed"]);
      expect(types.at(-1), what).toBe("run.completed");
    };
    /** A run whose answer is stored, and whose end this server could not store: taken for lost a minute later. */
    const lostWithAnswer = async (v: { token: string; conv: string }, question = "just book") => {
      hits.length = 0;
      const runId = await refusingWrites(
        99,
        [
          { table: "run_events", write: "INSERT", when: "NEW.type = 'message.completed'" },
          { table: "runs", write: "UPDATE OF status", when: "NEW.status IN ('completed', 'failed')" },
        ],
        async () => {
          const id = await ask(v, question);
          await reached("/ok/A-1");
          await idle();
          return id;
        },
      );
      await sql`UPDATE runs SET heartbeat_at = now() - interval '1 minute' WHERE id = ${runId}`;
      return runId;
    };

    it("queues the webhook once, and says once that the run completed, when the server did not hear that its completion was stored", async () => {
      await hooked(async (sent) => {
        const v = await visitor();
        loss.completing = true;
        const runId = await askOn(losingApp, v, "just book");
        await rest(losing);
        expect(loss.completing).toBe(false);
        expect(await other.executor.reapStale()).toBe(0);
        expect(await runOf(runId)).toEqual({ status: "completed", error_code: null, ended: true });
        expect(await sent(runId)).toBe(1);
        await completedOnce(runId);
      });
    });

    it("does not end a run whose webhook cannot be queued: both are done later, by the reaper", async () => {
      await hooked(async (sent) => {
        const v = await visitor();
        const runId = await refusingWrites(99, [{ table: "jobs", write: "INSERT", when: "NEW.type = 'deliver_webhook'" }], async () => {
          const id = await ask(v, "just book");
          await waitEvent(id, "message.completed");
          await idle();
          await sql`UPDATE runs SET heartbeat_at = now() - interval '1 minute' WHERE id = ${id}`;
          expect(await other.executor.reapStale()).toBe(0);
          expect(await runOf(id)).toMatchObject({ status: "running", ended: false });
          return id;
        });
        await sql`UPDATE runs SET heartbeat_at = now() - interval '1 minute' WHERE id = ${runId}`;
        expect(await other.executor.reapStale()).toBe(1);
        expect(await sent(runId)).toBe(1);
        await completedOnce(runId);
      });
    });

    it("sends the answer and the run's completion once when the server did not hear that the event was stored", async () => {
      for (const type of ["message.completed", "run.completed"]) {
        const { x, through } = serverOn(sql);
        const append = x.bus.append.bind(x.bus);
        let left = 1;
        x.bus.append = (async (...as: Parameters<typeof append>) => {
          await append(...as);
          if (as[2] === type && left-- > 0) throw closed();
        }) as typeof x.bus.append;
        const runId = await askOn(through, await visitor(), "just book");
        await rest(x);
        expect(left, type).toBeLessThan(1);
        await completedOnce(runId, type);
      }
    });

    it("a connection that dies between the two statements that store an answer holds the run for seconds, not for ever", { timeout: 60_000 }, async () => {
      let cut = false;
      /** Its transaction never comes to the statement that stores the answer. */
      const dying = (tx: object) =>
        new Proxy(tx, {
          apply: (q, self, args: unknown[]) => {
            if (!Array.isArray(args[0]) || !args[0].join("").includes("UPDATE messages SET content") || !args.includes("complete")) return Reflect.apply(q as never, self, args);
            cut = true;
            return new Promise(() => {});
          },
        });
      const { through } = serverOn(new Proxy(sql, { get: (t, n) => (n === "begin" ? (work: (tx: unknown) => Promise<unknown>) => t.begin((tx) => work(dying(tx))) : Reflect.get(t, n)) }));
      const v = await visitor();
      const runId = await askOn(through, v, "just book");
      for (const end = Date.now() + 8000; !cut && Date.now() < end; ) await new Promise((r) => setTimeout(r, 25));
      expect(cut).toBe(true);
      for (const end = Date.now() + 40_000; !(await runOf(runId))!.ended && Date.now() < end; await new Promise((r) => setTimeout(r, 500))) {
        await sql`UPDATE runs SET heartbeat_at = now() - interval '1 minute' WHERE id = ${runId} AND finished_at IS NULL`;
        await other.executor.reapStale();
      }
      expect(await runOf(runId)).toMatchObject({ status: "failed", ended: true });
      expect(await completed(await ask(v, "just book"))).toContain(HELD.done);
    });

    it("two servers that take the same lost run end it once, also when one read it before the other ended it", async () => {
      await hooked(async (sent) => {
        for (const stored of [true, false]) {
          const runId = await lostWithAnswer(await visitor(), stored ? "just book" : "fail after acting");
          let first: number | null = null;
          const { x } = serverOn(
            new Proxy(sql, {
              get: (t, n) => Reflect.get(t, n),
              apply: (t, self, args: unknown[]) => {
                // The lost runs are read; before this server reads the answer, the other one ends the run.
                if (first !== null || !Array.isArray(args[0]) || !/^\s*SELECT \*[^]*FROM messages WHERE tenant_id/.test(args[0].join("?"))) return Reflect.apply(t as never, self, args);
                first = -1;
                return other.executor.reapStale().then((n) => {
                  first = n;
                  return Reflect.apply(t as never, self, args);
                });
              },
            }) as Sql,
          );
          const second = await x.executor.reapStale();
          expect({ first, second }, `stored ${stored}`).toEqual({ first: 1, second: 0 });
          expect(await sent(runId), `stored ${stored}`).toBe(stored ? 1 : 0);
          if (stored) await completedOnce(runId);
          else expect((await eventsOf(runId)).filter((t) => ["run.completed", "run.failed"].includes(t))).toEqual(["run.failed"]);
        }
      });
    });

    it("the server that completes a lost run gives its client the answer before the run ends", async () => {
      const runId = await lostWithAnswer(await visitor());
      await beforeWrites(
        [{ table: "run_events", write: "INSERT", when: "NEW.type = 'message.completed'" }],
        "IF (SELECT finished_at FROM runs WHERE id = NEW.run_id) IS NOT NULL THEN RAISE EXCEPTION 'after the end'; END IF;",
        async () => expect(await other.executor.reapStale()).toBe(1),
      );
      await completedOnce(runId);
    });

    it("stopped, out of time or shut down while the answer or the end of its run is being stored: the run completes, once", { timeout: 60_000 }, async () => {
      const abort = (id: string, why: Error) => (s.executor as unknown as { active: Map<string, AbortController> }).active.get(id)?.abort(why);
      await hooked(async (sent) => {
        for (const at of [
          { table: "messages", write: "UPDATE OF status", when: "NEW.status = 'complete'" },
          { table: "runs", write: "UPDATE OF status", when: "NEW.status = 'completed'" },
        ]) {
          for (const how of ["stop", "stop elsewhere", "time", "shutdown"]) {
            const what = `${at.table}, ${how}`;
            hits.length = 0;
            const v = await visitor();
            const runId = await beforeWrites([at], "PERFORM pg_sleep(0.6);", async () => {
              const id = await ask(v, "just book");
              await waiting("PgSleep", 1);
              if (how === "time") abort(id, new Error("run timed out"));
              else if (how === "shutdown") abort(id, new RunInterrupted());
              else await json(req("POST", `/v1/runs/${id}/cancel`, { token: v.token, through: how === "stop" ? app : otherApp }), 202);
              await idle();
              return id;
            });
            expect(await runOf(runId), what).toEqual({ status: "completed", error_code: null, ended: true });
            await completedOnce(runId, what);
            expect(await sent(runId), what).toBe(1);
            expect(hits.filter((h) => h.startsWith("/ok")), what).toEqual(["/ok/A-1"]);
          }
        }
      });
    });

    it("a site deleted while an answer of it is being stored: deleted, although each waits for the other", async () => {
      const [site] = await sql<{ assistant_id: string }[]>`SELECT assistant_id FROM widgets WHERE id = ${widgetId}`;
      const mine = (await json(admin("POST", "/widgets", { assistantId: site!.assistant_id, name: "Gone", allowedOrigins: [ORIGIN] }), 201)).widget.id as string;
      const v = await visitor(mine);
      await beforeWrites([{ table: "messages", write: "UPDATE OF status", when: "NEW.status = 'complete'" }], "PERFORM pg_sleep(0.5);", async () => {
        await ask(v, "just book");
        await waiting("PgSleep", 1);
        const res = await req("DELETE", `/v1/admin/widgets/${mine}`, { token: adminKey, origin: null, through: otherApp });
        expect(res.status, await res.text()).toBeLessThan(300);
        await idle();
      });
      expect(await sql`SELECT 1 FROM messages WHERE conversation_id = ${v.conv}`).toHaveLength(0);
    });

    it("writes nothing to the answer of a run another server is ending", async () => {
      const v = await visitor();
      let started!: (id: string) => void;
      const id = new Promise<string>((r) => (started = r));
      // The other server's first write; the answer is its next.
      model.before = async () => void (await sql`UPDATE runs SET status = 'failed', finished_at = now() WHERE id = ${await id}`);
      model.start = "down";
      const runId = await ask(v, "just book");
      started(runId);
      await waitEvent(runId, "message.started");
      await idle();
      expect(await answer(runId)).toMatchObject({ status: "streaming", content: "" });
      expect(await sql`SELECT 1 FROM run_events WHERE run_id = ${runId} AND type = 'run.failed'`).toHaveLength(0);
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
