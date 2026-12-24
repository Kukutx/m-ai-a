/**
 * A tool's `pattern` is checked within a time limit, whoever wrote the tool's schema: an action, an MCP server, the
 * page. A call whose check runs out of time is refused and logged, and the answer goes on. Without a database, then
 * against Postgres (TEST_DATABASE_URL; its schema is dropped and recreated) with a scripted model.
 */
import { createServer, type Server } from "node:http";
import type { AddressInfo } from "node:net";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { generateAdminKey } from "../src/auth/adminKey.js";
import { createLoginCode, createUser, redeemLoginCode } from "../src/auth/console.js";
import { loadConfig } from "../src/config.js";
import { migrate } from "../src/db/migrate.js";
import { createSql, type Sql } from "../src/db/pool.js";
import { createTenant, insertAdminKey } from "../src/db/store.js";
import { createApp } from "../src/http/app.js";
import type { Services } from "../src/http/env.js";
import { argumentIssues, validateArguments } from "../src/lib/jsonSchema.js";
import { createLogger } from "../src/lib/log.js";
import { ModelRegistry } from "../src/models/registry.js";
import type { ChatChunk, ChatModel, ChatRequest } from "../src/models/types.js";
import { createServices } from "../src/services.js";

const DB = process.env.TEST_DATABASE_URL;
const ORIGIN = "https://app.example";

/** With this pattern each further letter of LONG doubles the time of the check: far past the limit on any machine. */
const SLOW = "^(a+)+$";
const LONG = `${"a".repeat(28)}!`;
const REFUSED = "takes too long to check";
/** Well above the limits of the checks a test makes, well below the time LONG takes without them. */
const SOON_MS = 3000;

const code = (pattern: string) => ({ type: "object", properties: { code: { type: "string", pattern } }, required: ["code"] });

/** What the check says, and that it said it within SOON_MS. */
const checked = (schema: Record<string, unknown>, input: unknown, onSlow?: () => void) => {
  const started = performance.now();
  const said = validateArguments(schema, input, onSlow);
  expect(performance.now() - started, "time of the check").toBeLessThan(SOON_MS);
  return said;
};

describe("the check of a tool's arguments", () => {
  it("accepts and refuses by a pattern that runs in time, as before", () => {
    const schema = code("^[A-Z]{2}\\d{3}$");
    expect(validateArguments(schema, { code: "AB123" })).toBeNull();
    expect(validateArguments(schema, { code: "AB12" })).toBe("code: Invalid string: must match pattern /^[A-Z]{2}\\d{3}$/");
    expect(validateArguments(schema, {})).toBe("code: Invalid input: expected string, received undefined");
    expect(argumentIssues(schema, { code: "AB12" })).toMatchObject([{ code: "invalid_format", path: ["code"] }]);
  });

  it("refuses the call when a pattern does not end in time, says so once, and goes on checking the next ones", () => {
    const schema = code(SLOW);
    let slow = 0;
    expect(checked(schema, { code: LONG }, () => slow++)).toContain(REFUSED);
    expect(slow).toBe(1);
    expect(checked(schema, { code: LONG }, () => slow++)).toContain(REFUSED);
    expect(slow).toBe(2);
    // The same schema still accepts and refuses, and so does another one.
    expect(validateArguments(schema, { code: "aaa" }, () => slow++)).toBeNull();
    expect(validateArguments(schema, { code: "b" }, () => slow++)).toContain("must match pattern");
    expect(validateArguments(code("^b$"), { code: "b" }, () => slow++)).toBeNull();
    expect(slow).toBe(2);
  });

  it("covers patterns at any depth: in lists, alternatives, references and the names of properties", () => {
    const slow = { type: "string", pattern: SLOW };
    expect(checked({ type: "object", properties: { rows: { type: "array", items: { anyOf: [{ type: "number" }, { type: "object", properties: { code: slow } }] } } } }, { rows: [1, { code: LONG }] })).toContain(REFUSED);
    expect(checked({ type: "object", $defs: { code: slow }, properties: { code: { $ref: "#/$defs/code" } } }, { code: LONG })).toContain(REFUSED);
    expect(checked({ type: "object", patternProperties: { [SLOW]: { type: "string" } } }, { [LONG]: "x" })).toContain(REFUSED);
    expect(checked({ type: "object", propertyNames: slow, additionalProperties: { type: "string" } }, { [LONG]: "x" })).toContain(REFUSED);
  });
});

/** Calls the tool the question names (`call <tool> with <code>`), then says what came back. */
class CallingModel implements ChatModel {
  readonly id = "calling";
  readonly provider = "test";
  readonly model = "calling";
  available() {
    return true;
  }
  async *stream(req: ChatRequest): AsyncIterable<ChatChunk> {
    const last = req.messages.at(-1)!;
    const wanted = /call (\w+) with (\S+)/.exec(req.question);
    if (last.role === "tool") yield { type: "text", text: `Result: ${last.results.map((r) => r.content).join(" | ")}` };
    else if (wanted && req.tools?.some((t) => t.name === wanted[1])) yield { type: "tool_call", call: { id: "call_0", name: wanted[1]!, input: { code: wanted[2]! } } };
    else yield { type: "text", text: "No tool." };
    yield { type: "usage", inputTokens: 3, outputTokens: 2 };
  }
}

describe.skipIf(!DB)("a call whose arguments cannot be checked in time (postgres)", () => {
  let sql: Sql;
  let s: Services;
  let app: ReturnType<typeof createApp>;
  let server: Server;
  let adminKey: string;
  let actionId: string;
  let widgetId: string;
  /** What reached the action (its path) and the MCP server (its tool). */
  const reached: string[] = [];
  const logged: { level: number; tool?: string; msg: string }[] = [];

  const req = async (method: string, path: string, token: string | null, body?: unknown, status?: number) => {
    const r = await app.request(path, {
      method,
      headers: { ...(path.startsWith("/v1/admin") ? {} : { origin: ORIGIN }), "content-type": "application/json", ...(token ? { authorization: `Bearer ${token}` } : {}) },
      body: body === undefined ? undefined : JSON.stringify(body),
    });
    const text = await r.text();
    if (status !== undefined) expect(r.status, text).toBe(status);
    return text ? JSON.parse(text) : null;
  };

  let asked = 0;
  /** Asks in a new conversation; the text of the answer. */
  const ask = async (content: string, clientTools?: unknown[]) => {
    const { token } = await req("POST", "/v1/sessions", null, { widgetId, anonymousId: `visitor-${++asked}-abcdefghijklmnop` }, 201);
    const conv = await req("POST", "/v1/conversations", token, {}, 201);
    const { run } = await req("POST", `/v1/conversations/${conv.id}/runs`, token, { content, ...(clientTools ? { clientTools } : {}) }, 202);
    for (let i = 0; i < 200; i++) {
      const [e] = await sql<{ data: { message: { content: string } } }[]>`SELECT data FROM run_events WHERE run_id = ${run.id} AND type = 'message.completed'`;
      if (e) return { runId: run.id as string, text: e.data.message.content };
      await new Promise((r) => setTimeout(r, 50));
    }
    throw new Error("the answer did not end");
  };

  beforeAll(async () => {
    server = createServer((rq, rs) => {
      let raw = "";
      rq.on("data", (c) => (raw += c));
      rq.on("end", () => {
        const send = (body: unknown) => rs.writeHead(200, { "content-type": "application/json" }).end(JSON.stringify(body));
        if (rq.url !== "/mcp") {
          reached.push(rq.url!);
          return send({ ok: true });
        }
        const m = JSON.parse(raw) as { id?: string; method: string; params?: { name?: string } };
        const reply = (result: unknown) => send({ jsonrpc: "2.0", id: m.id, result });
        if (m.method === "server/discover") return reply({ supportedVersions: ["2026-07-28"], capabilities: { tools: {} }, _meta: { "io.modelcontextprotocol/serverInfo": { name: "desk", version: "1" } } });
        if (m.method === "tools/list") return reply({ tools: [{ name: "lookup", description: "Finds a case.", inputSchema: code(SLOW) }] });
        if (m.method === "tools/call") {
          reached.push(`mcp ${m.params?.name}`);
          return reply({ content: [{ type: "text", text: "found" }], isError: false });
        }
        rs.writeHead(404).end("{}");
      });
    });
    await new Promise<void>((r) => server.listen(0, "127.0.0.1", r));
    const base = `http://127.0.0.1:${(server.address() as AddressInfo).port}`;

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
    models.register(new CallingModel(), ["calling"]);
    s = createServices(cfg, { sql, log: createLogger("warn", { write: (line: string) => void logged.push(JSON.parse(line)) }), models });
    await s.bus.listen();
    app = createApp(s);
    const tenantId = await createTenant(sql, "Patterns");
    const k = generateAdminKey();
    await insertAdminKey(sql, tenantId, "test", k.hash, k.prefix);
    adminKey = k.key;
    // Only a person approves an MCP tool.
    const user = await createUser(sql, tenantId, { email: "owner@example.com", name: "Owner", role: "owner" });
    const person = (await redeemLoginCode(sql, await createLoginCode(sql, user!.id), 1, { ip: null, userAgent: null }))!.token;

    const action = await req("POST", "/v1/admin/actions", adminKey, { name: "find_order", title: "Find an order", description: "Finds an order.", method: "GET", url: `${base}/orders/{code}`, parameters: code(SLOW), confirm: false }, 201);
    actionId = action.id;
    const mcp = await req("POST", "/v1/admin/mcp-servers", adminKey, { name: "desk", title: "Help desk", url: `${base}/mcp`, confirm: false }, 201);
    await req("POST", `/v1/admin/mcp-servers/${mcp.id}/approve`, person, { tools: [{ name: "lookup", digest: mcp.tools[0].digest, confirm: false }] }, 200);
    const a = await req("POST", "/v1/admin/assistants", adminKey, { name: "A", modelAlias: "calling", actionIds: [actionId], mcpServerIds: [mcp.id], clientTools: true, followUps: false, queryRewrite: false }, 201);
    widgetId = (await req("POST", "/v1/admin/widgets", adminKey, { assistantId: a.id, name: "W", allowedOrigins: [ORIGIN] }, 201)).widget.id;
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

  const pageTool = { name: "open_case", description: "Opens a case on the page", parameters: code(SLOW) };

  it.each([
    ["an action", "find_order", undefined],
    ["an MCP tool", "desk__lookup", undefined],
    ["a page tool", "open_case", [pageTool]],
  ])("%s: the call is refused and logged with the tool's name, and the answer is written", async (_kind, name, clientTools) => {
    reached.length = 0;
    logged.length = 0;
    const started = performance.now();
    const { runId, text } = await ask(`call ${name} with ${LONG}`, clientTools);
    expect(performance.now() - started, "time of the answer").toBeLessThan(2 * SOON_MS);
    expect(text).toMatch(/^Result: Invalid arguments: /);
    expect(text).toContain(REFUSED);
    expect(reached).toEqual([]);
    expect(await sql`SELECT 1 FROM run_inputs WHERE run_id = ${runId}`, "the visitor or the page asked").toHaveLength(0);
    expect(logged.filter((l) => l.msg.includes("not checked in time"))).toEqual([expect.objectContaining({ level: 40, tool: name })]);
  });

  it("the same tools are called when the check ends in time", async () => {
    reached.length = 0;
    expect((await ask("call find_order with aaa")).text).toContain("ok");
    expect((await ask("call desk__lookup with aaa")).text).toContain("found");
    expect(reached).toEqual(["/orders/aaa", "mcp lookup"]);
    expect((await ask("call find_order with abc")).text).toContain("must match pattern");
    expect(reached).toHaveLength(2);
  });

  it("the console's test of an action says it too, and does not call it", async () => {
    reached.length = 0;
    const started = performance.now();
    const r = await req("POST", `/v1/admin/actions/${actionId}/test`, adminKey, { arguments: { code: LONG } }, 200);
    expect(performance.now() - started).toBeLessThan(SOON_MS);
    expect(r).toMatchObject({ status: 0, isError: true, code: "invalid_arguments", details: [{ path: "", code: "custom" }] });
    expect(r.output).toContain(REFUSED);
    expect(reached).toEqual([]);
  });
});
