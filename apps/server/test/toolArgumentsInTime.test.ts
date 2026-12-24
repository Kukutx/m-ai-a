/**
 * A tool's schema and arguments are checked within a time limit, whoever wrote the schema: an action, an MCP server,
 * the page. A call whose check runs out of time is refused and logged, and the answer goes on. Without a database, then
 * against Postgres (TEST_DATABASE_URL; its schema is dropped and recreated) with a scripted model.
 */
import { readFile } from "node:fs";
import { createServer, type Server } from "node:http";
import type { AddressInfo } from "node:net";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { z } from "zod";
import { generateAdminKey } from "../src/auth/adminKey.js";
import { createLoginCode, createUser, redeemLoginCode } from "../src/auth/console.js";
import { loadConfig } from "../src/config.js";
import { migrate } from "../src/db/migrate.js";
import { createSql, type Sql } from "../src/db/pool.js";
import { createTenant, insertAdminKey } from "../src/db/store.js";
import { createApp } from "../src/http/app.js";
import type { Services } from "../src/http/env.js";
import { argumentIssues, inTurn, isSupportedSchema, RunChecks, validateArguments } from "../src/lib/jsonSchema.js";
import { createLogger } from "../src/lib/log.js";
import { cachedTools, toRemoteTool } from "../src/mcp/client.js";
import { ModelRegistry } from "../src/models/registry.js";
import type { ChatChunk, ChatModel, ChatRequest } from "../src/models/types.js";
import { logUnreadTools, unreadTools } from "../src/ops/unreadTools.js";
import { createServices } from "../src/services.js";

const DB = process.env.TEST_DATABASE_URL;
const ORIGIN = "https://app.example";

/** With this pattern each further letter of LONG doubles the time of the check: far past the limit on any machine. */
const SLOW = "^(a+)+$";
const LONG = `${"a".repeat(28)}!`;
const REFUSED = "take too long to check";
/** Well above the limits of the checks a test makes, well below the time LONG takes without them. */
const SOON_MS = 3000;

const code = (pattern: string) => ({ type: "object", properties: { code: { type: "string", pattern } }, required: ["code"] });

/** A schema that takes far past the limit to read: each bracket is looked at with all that follow it. */
const LONG_TO_READ = { type: "object", properties: { a: { type: "string", pattern: "[".repeat(50_000) } } };

/** What the check says, and that it said it within SOON_MS. */
const checked = (schema: Record<string, unknown>, input: unknown, onSlow?: () => void) => {
  const started = performance.now();
  const said = validateArguments(schema, input, onSlow);
  expect(performance.now() - started, "time of the check").toBeLessThan(SOON_MS);
  return said;
};

/** The longest time, in ms, a timer due every 10 ms had to wait while `f` ran. */
const longestWait = async (f: () => Promise<unknown>) => {
  let longest = 0;
  let last = performance.now();
  const timer = setInterval(() => {
    longest = Math.max(longest, performance.now() - last);
    last = performance.now();
  }, 10);
  try {
    await f();
    await new Promise((r) => setTimeout(r, 20));
  } finally {
    clearInterval(timer);
  }
  return longest;
};

describe("the check of a tool's arguments", () => {
  it("accepts and refuses by a pattern that runs in time, as before", () => {
    const schema = code("^[A-Z]{2}\\d{3}$");
    expect(validateArguments(schema, { code: "AB123" })).toBeNull();
    expect(validateArguments(schema, { code: "AB12" })).toBe('code: does not match pattern "^[A-Z]{2}\\\\d{3}$"');
    expect(validateArguments(schema, {})).toBe("code: is required");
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
    expect(validateArguments(schema, { code: "b" }, () => slow++)).toContain("does not match pattern");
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

  it("covers a schema without a pattern: reading it, checking the value and listing the problems", () => {
    expect(checked(LONG_TO_READ, { a: {} }), "reading it").toContain(REFUSED);
    // A value outside a long list of choices, checked against the list tens of thousands of times: the check itself is
    // quick, listing the problems is not.
    const $defs: Record<string, unknown> = { d0: { enum: Array.from({ length: 2000 }, (_, i) => i.toString(36)) } };
    for (let d = 1; d <= 16; d++) $defs[`d${d}`] = { allOf: [{ $ref: `#/$defs/d${d - 1}` }, { $ref: `#/$defs/d${d - 1}` }] };
    expect(checked({ type: "object", $defs, properties: { code: { $ref: "#/$defs/d16" } } }, { code: "x!" }), "listing the problems").toContain(REFUSED);
  });

  it("lists at most five problems", () => {
    const schema = { type: "object", additionalProperties: { type: "number" } };
    expect(argumentIssues(schema, Object.fromEntries(Array.from({ length: 9 }, (_, i) => [`f${i}`, "x"])))).toHaveLength(5);
  });

  it("a schema that ran out of time once gets less the next time, and is read anew", () => {
    let read = 0;
    const { properties, ...rest } = code(SLOW);
    const schema = Object.defineProperty(rest as Record<string, unknown>, "properties", { enumerable: true, get: () => (read++, properties) });
    const took = (input: string) => {
      const started = performance.now();
      const said = validateArguments(schema, { code: input });
      return { said, ms: performance.now() - started };
    };
    expect(took("aaa").said).toBeNull();
    const once = read;
    expect(once).toBeGreaterThan(0);
    expect(took("aa").said).toBeNull();
    expect(read, "kept while its checks end").toBe(once);
    const first = took(LONG);
    expect(first.said).toContain(REFUSED);
    // The quickest of three: a loaded machine may hold one up.
    const next = [took(LONG), took(LONG), took(LONG)];
    for (const n of next) expect(n.said).toContain(REFUSED);
    expect(Math.min(...next.map((n) => n.ms))).toBeLessThan(first.ms / 2);
    read = 0;
    expect(took("aaa").said).toBeNull();
    expect(read, "read anew after a check that was stopped").toBeGreaterThan(0);
  });

  it("a check stopped by the little time left of others does not count against its schema", () => {
    const schema = code(SLOW);
    expect(validateArguments(schema, { code: LONG }, undefined, { ms: 20 })).toContain(REFUSED);
    const started = performance.now();
    expect(validateArguments(schema, { code: LONG })).toContain(REFUSED);
    expect(performance.now() - started).toBeGreaterThan(300);
  });

  it("keeps nothing of a schema with an `id` beyond the schema itself, and its references work", () => {
    const known = () => (z.globalRegistry as unknown as { _idmap: Map<string, unknown> })._idmap.size;
    const before = known();
    for (let i = 0; i < 50; i++) {
      // The same `id` in two schemas is fine too.
      const schema = { id: `order-${i >> 1}`, type: "object", $defs: { code: { id: `code-${i}`, type: "string", minLength: 2 } }, properties: { code: { $ref: "#/$defs/code" } } };
      expect(validateArguments(schema, { code: "ab" })).toBeNull();
      expect(validateArguments(schema, { code: "a" })).toMatch(/^code: /);
    }
    expect(known()).toBe(before);
  });
});

describe("the schemas an administrator or an MCP server gives", () => {
  it("one that cannot be read in time is not supported", () => {
    const started = performance.now();
    expect(isSupportedSchema(LONG_TO_READ)).toBe(false);
    expect(performance.now() - started).toBeLessThan(SOON_MS);
    expect(isSupportedSchema(code("^a$"))).toBe(true);
  });

  it("an MCP tool with such a schema is marked as not checked, and a list of them shares its time", async () => {
    const tool = (name: string, inputSchema: object = structuredClone(LONG_TO_READ)) => ({ name, description: "d", inputSchema });
    const started = performance.now();
    expect(toRemoteTool(tool("one")).warnings).toEqual(["schema_unchecked"]);
    expect(performance.now() - started).toBeLessThan(SOON_MS);
    const listed = performance.now();
    let others = false;
    setImmediate(() => (others = true));
    const list = await cachedTools([tool("ordinary", code("^a$")), ...Array.from({ length: 16 }, (_, i) => tool(`long_${i}`))]);
    expect(others, "other work had its turn between them").toBe(true);
    // Half a second each would be eight.
    expect(performance.now() - listed).toBeLessThan(5000);
    expect(list.map((t) => t.warnings)).toEqual([undefined, ...Array.from({ length: 16 }, () => ["schema_unchecked"])]);
  });
});

describe("the checks of one answer's calls", () => {
  type Kind = "builtin" | "action" | "client" | "mcp";
  const slowTool = (i: number, kind: Kind) => ({ name: `slow_${i}`, parameters: code(SLOW), kind });
  const good = (kind: Kind) => ({ name: "good", parameters: code("^a+$"), kind });

  it.each([
    ["the page's tools", "client", "mcp", 2500],
    ["actions and MCP tools", "action", "client", 5000],
  ] as const)("%s share a time: past it a call is refused at once, with one warning in all", async (_what, kind, others, withinMs) => {
    const warned: string[] = [];
    const checks = new RunChecks((tool) => warned.push(tool));
    expect(await checks.validate(good(kind), { code: "aaa" })).toBeNull();
    const started = performance.now();
    // Sixteen tools, each with half a second of its own: eight seconds.
    for (let i = 0; i < 16; i++) expect(await checks.validate(slowTool(i, kind), { code: LONG })).toContain(REFUSED);
    expect(performance.now() - started).toBeLessThan(withinMs);
    expect(warned).toEqual(["slow_0"]);
    expect(await checks.validate(good(kind), { code: "aaa" }), "nothing is left").toContain(REFUSED);
    expect(await checks.validate(good(others), { code: "aaa" }), "the others have their own").toBeNull();
    expect(await checks.validate(good("builtin"), { code: "aaa" }), "built-in tools take none").toBeNull();
    expect(warned).toEqual(["slow_0"]);
    // The next answer starts with the whole time.
    expect(await new RunChecks(() => {}).validate(good(kind), { code: "aaa" })).toBeNull();
  });

  it("as many of the largest tools as a question holds leave time to spare", async () => {
    const warned: string[] = [];
    const checks = new RunChecks((tool) => warned.push(tool));
    const kinds = [
      [{ type: "string", enum: ["a", "b", "c"], description: "One of three, chosen by the person." }, "b"],
      [{ type: "object", properties: { street: { type: "string", maxLength: 80 }, number: { type: "integer", minimum: 1 } }, required: ["street"] }, { street: "Via Roma", number: 3 }],
      [{ type: "array", items: { type: "string", pattern: "^[A-Z]{2}\\d+$" } }, ["AB12", "CD3"]],
      [{ type: "string", format: "email" }, "a@example.com"],
    ] as const;
    // A question holds 64 KB: four tools of about 14,000 characters, called five times each.
    const tools = Array.from({ length: 4 }, (_, t) => ({
      name: `form_${t}`,
      kind: "client" as const,
      parameters: { type: "object", properties: Object.fromEntries(Array.from({ length: 140 }, (_, i) => [`field_${t}_${i}`, kinds[i % 4]![0]])), required: [`field_${t}_0`] },
    }));
    expect(JSON.stringify(tools[0]!.parameters).length).toBeGreaterThan(12_000);
    for (let round = 0; round < 5; round++)
      for (const [t, tool] of tools.entries())
        expect(await checks.validate(tool, Object.fromEntries(Array.from({ length: 140 }, (_, i) => [`field_${t}_${i}`, kinds[i % 4]![1]])))).toBeNull();
    expect(warned).toEqual([]);
  });

  /** Counts the turns other work gets while `f` runs. */
  const turnsIn = async (f: (turns: () => number) => Promise<unknown>) => {
    let turns = 0;
    let next = setImmediate(function turn() {
      turns++;
      next = setImmediate(turn);
    });
    try {
      await f(() => turns);
    } finally {
      clearImmediate(next);
    }
  };

  it("other work gets its turn after a check that took long and after many short ones, and nothing waits for it otherwise", async () => {
    await turnsIn(async (turns) => {
      const checks = new RunChecks(() => {});
      await checks.validate(slowTool(0, "action"), { code: LONG });
      await checks.validate(good("action"), { code: "aaa" });
      expect(turns(), "after a long one").toBeGreaterThan(0);
      // On a loaded machine the check before may have taken long too: one more turn, and the count starts from nothing.
      await inTurn(() => {
        for (const end = performance.now() + 60; performance.now() < end; );
      });
      await inTurn(() => {});
      const after = turns();
      for (let i = 0; i < 100; i++) expect(await inTurn(() => i)).toBe(i);
      expect(turns(), "nothing took long").toBe(after);
      for (const end = performance.now() + 3000; turns() === after && performance.now() < end; ) await checks.validate({ ...good("builtin"), parameters: code("^a+$") }, { code: "aaa" });
      expect(turns(), "after many short ones").toBeGreaterThan(after);
    });
  });

  it("the other work includes timers, also when the first check follows something read", async () => {
    let timer = false;
    const checks = new RunChecks(() => {});
    const second = await new Promise<boolean>((done, fail) =>
      readFile(new URL(import.meta.url), () => {
        setTimeout(() => (timer = true), 0);
        void checks.validate(slowTool(0, "client"), { code: LONG });
        checks.validate(good("action"), { code: "aaa" }).then(() => done(timer), fail);
      }),
    );
    expect(second, "the timer came before the second check").toBe(true);
  });

  it("a timer is not kept waiting for longer than a check or two", async () => {
    const longest = await longestWait(() =>
      Promise.all(
        Array.from({ length: 10 }, async () => {
          const checks = new RunChecks(() => {});
          for (let i = 0; i < 16; i++) expect(await checks.validate(slowTool(i, "client"), { code: LONG })).toContain(REFUSED);
        }),
      ),
    );
    // Each answer takes its 0.3 seconds, three in all.
    expect(longest).toBeLessThan(1500);
  });

  it("a check that fails holds up none after it, and a run stopped while it waits makes none", async () => {
    const checks = new RunChecks(() => {});
    const stop = new AbortController();
    const failed = inTurn(() => {
      for (const end = performance.now() + 100; performance.now() < end; );
      throw new Error("no check");
    });
    let read = 0;
    const { properties, ...rest } = code("^a+$");
    const parameters = Object.defineProperty(rest as Record<string, unknown>, "properties", { enumerable: true, get: () => (read++, properties) });
    const stopped = checks.validate({ ...good("action"), parameters }, { code: "aaa" }, stop.signal);
    const next = checks.validate(good("action"), { code: "aaa" });
    stop.abort(new Error("stopped"));
    await expect(failed).rejects.toThrow("no check");
    await expect(stopped).rejects.toThrow("stopped");
    expect(read).toBe(0);
    expect(await next).toBeNull();
  });
});

/**
 * Calls the tool the question names (`call <tool> with <code>`), or fifteen page tools with a code and then an action
 * (`fifteen with <code>`), then says what came back.
 */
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
    const fifteen = /fifteen with (\S+)/.exec(req.question);
    if (last.role === "tool") yield { type: "text", text: `Result: ${last.results.map((r) => r.content).join(" | ")}` };
    else if (wanted && req.tools?.some((t) => t.name === wanted[1])) yield { type: "tool_call", call: { id: "call_0", name: wanted[1]!, input: { code: wanted[2]! } } };
    else if (fifteen) {
      for (let i = 0; i < 15; i++) yield { type: "tool_call", call: { id: `call_${i}`, name: `page_${i}`, input: { code: fifteen[1]! } } };
      yield { type: "tool_call", call: { id: "call_15", name: "find_order", input: { code: "aaa" } } };
    } else yield { type: "text", text: "No tool." };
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

  it("a schema that leads back to itself: the call is refused, and the answer is written", async () => {
    reached.length = 0;
    const either = (to: string) => ({ anyOf: [{ $ref: `#/$defs/${to}` }, { type: "number" }] });
    const parameters = { type: "object", properties: { code: { $ref: "#/$defs/a" } }, $defs: { a: either("b"), b: either("a") } };
    const { runId, text } = await ask("call open_case with aaa", [{ ...pageTool, parameters }]);
    expect(text).toMatch(/^Result: Invalid arguments: /);
    expect(text).toContain("cannot be checked against the tool's parameters");
    expect(await sql`SELECT 1 FROM run_inputs WHERE run_id = ${runId}`, "the page was asked").toHaveLength(0);
  });

  it("fifteen calls of page tools in one step: refused within their time, one warning, and the action after them is called", async () => {
    reached.length = 0;
    logged.length = 0;
    const started = performance.now();
    const { text } = await ask(`fifteen with ${LONG}`, Array.from({ length: 15 }, (_, i) => ({ ...pageTool, name: `page_${i}` })));
    // Half a second each would be seven and a half.
    expect(performance.now() - started, "time of the answer").toBeLessThan(5000);
    expect(text.split(REFUSED)).toHaveLength(16);
    expect(text).toContain("ok");
    expect(reached).toEqual(["/orders/aaa"]);
    expect(logged.filter((l) => l.msg.includes("not checked in time"))).toEqual([expect.objectContaining({ level: 40, tool: "page_0" })]);
  });

  it("an action whose parameters cannot be read in time is not saved", async () => {
    const started = performance.now();
    const r = await req("POST", "/v1/admin/actions", adminKey, { name: "nested", title: "Nested", description: "Nested.", method: "GET", url: "https://api.example.com/x", parameters: LONG_TO_READ }, 400);
    expect(performance.now() - started).toBeLessThan(SOON_MS);
    expect(JSON.stringify(r)).toContain("not a supported JSON Schema");
  });

  it("saving and testing an action leave other work its turn too", async () => {
    const parameters = LONG_TO_READ;
    const longest = await longestWait(() =>
      Promise.all(
        Array.from({ length: 4 }, async (_, i) => {
          await Promise.all([
            req("POST", "/v1/admin/actions", adminKey, { name: `nested_${i}`, title: "Nested", description: "Nested.", method: "GET", url: "https://api.example.com/x", parameters }, 400),
            req("PATCH", `/v1/admin/actions/${actionId}`, adminKey, { parameters }, 400),
            req("POST", `/v1/admin/actions/${actionId}/test`, adminKey, { arguments: { code: LONG } }, 200),
            req("POST", `/v1/admin/actions/${actionId}/test`, adminKey, { arguments: { code: LONG } }, 200),
          ]);
        }),
      ),
    );
    // Half a second each, eight in all.
    expect(longest).toBeLessThan(1500);
  });

  it("the same tools are called when the check ends in time", async () => {
    reached.length = 0;
    expect((await ask("call find_order with aaa")).text).toContain("ok");
    expect((await ask("call desk__lookup with aaa")).text).toContain("found");
    expect(reached).toEqual(["/orders/aaa", "mcp lookup"]);
    expect((await ask("call find_order with abc")).text).toContain("does not match pattern");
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

  /** Kept by an older release, which read it otherwise. */
  const UNREAD = { type: "object", properties: { code: { type: "string", maxLength: "3" } } };
  const PLACE = "properties.code.maxLength";
  const CANNOT = `the server cannot read the tool's parameters (${PLACE})`;

  it("a page tool whose parameters cannot be read is refused, and the page is not asked", async () => {
    const { runId, text } = await ask("call open_case with aaa", [{ ...pageTool, parameters: UNREAD }]);
    expect(text).toContain(CANNOT);
    expect(await sql`SELECT 1 FROM run_inputs WHERE run_id = ${runId}`).toHaveLength(0);
  });

  it("a saved action whose parameters cannot be read is named, not called, and can be turned off", async () => {
    expect(await req("GET", `/v1/admin/actions/${actionId}`, adminKey, undefined, 200)).not.toHaveProperty("schemaUnread");
    expect(await unreadTools(sql)).toEqual([]);
    const refused = await req("PATCH", `/v1/admin/actions/${actionId}`, adminKey, { parameters: UNREAD }, 400);
    expect(refused.error).toMatchObject({ message: expect.stringContaining(PLACE), details: [{ path: "parameters", reason: "schema_unread", place: PLACE }] });

    await sql`UPDATE actions SET parameters = ${sql.json(UNREAD)} WHERE id = ${actionId}`;
    reached.length = 0;
    expect((await ask("call find_order with aaa")).text).toContain(CANNOT);
    expect((await req("POST", `/v1/admin/actions/${actionId}/test`, adminKey, { arguments: { code: "aaa" } }, 200)).output).toContain(CANNOT);
    expect(reached).toEqual([]);
    expect(await req("GET", "/v1/admin/actions", adminKey, undefined, 200)).toMatchObject([{ schemaUnread: PLACE }]);
    const named = { kind: "action", id: actionId, tool: "find_order", unread: PLACE };
    expect(await unreadTools(sql)).toEqual([expect.objectContaining(named)]);
    logged.length = 0;
    await logUnreadTools(sql, s.log);
    expect(logged).toEqual([expect.objectContaining({ level: 40, ...named })]);

    // The console sends the whole action: the same parameters stay as they are, others that cannot be read are refused.
    const { properties, type } = UNREAD;
    expect(await req("PATCH", `/v1/admin/actions/${actionId}`, adminKey, { enabled: false, parameters: { properties, type } }, 200)).toMatchObject({ enabled: false, schemaUnread: PLACE });
    await req("PATCH", `/v1/admin/actions/${actionId}`, adminKey, { parameters: { ...UNREAD, required: "code" } }, 400);
    expect(await unreadTools(sql), "turned off").toEqual([]);
  });

  it("an approved MCP tool whose parameters cannot be read is named and not called, whatever an older release noted", async () => {
    const [row] = await sql<{ id: string; tools: Record<string, unknown>[]; approved_tools: Record<string, unknown>[] }[]>`SELECT id, tools, approved_tools FROM mcp_servers`;
    const { schemaUnread, digest: _, ...listed } = row!.tools[0]!;
    expect(schemaUnread).toBeNull();
    const { digest: __, ...approved } = row!.approved_tools[0]!;
    const tools = [{ ...listed, inputSchema: UNREAD }, { ...listed, name: "readable", warnings: ["schema_unchecked"] }];
    await sql`UPDATE mcp_servers SET tools = ${sql.json(tools as never)}, approved_tools = ${sql.json([{ ...approved, inputSchema: UNREAD }] as never)}, refreshed_at = now()`;
    const shown = (await req("GET", `/v1/admin/mcp-servers/${row!.id}/tools`, adminKey, undefined, 200)).tools as { name: string; inUse: boolean; current: Record<string, unknown> }[];
    expect(shown[0]).toMatchObject({ name: "lookup", inUse: true, current: { warnings: ["schema_unchecked"], schemaUnread: PLACE } });
    expect(shown[1]!.name).toBe("readable");
    for (const k of ["warnings", "schemaUnread"]) expect(shown[1]!.current).not.toHaveProperty(k);
    expect(await unreadTools(sql)).toEqual([expect.objectContaining({ kind: "mcp", id: row!.id, tool: "desk__lookup", unread: PLACE })]);
    reached.length = 0;
    expect((await ask("call desk__lookup with aaa")).text).toContain(CANNOT);
    expect(reached).toEqual([]);
  });
});
