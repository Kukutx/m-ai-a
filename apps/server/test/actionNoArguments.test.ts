/**
 * Console, actions (1.0.55): an action saved with an empty Parameters field takes no arguments. The schema the console
 * saves then refuses an argument the model makes up, before the action's request is built (the executor checks the
 * arguments first), so nothing typed by the model reaches the query or the body of the call. The console's test call
 * checks them the same way. The run and the test call need TEST_DATABASE_URL.
 */
import { readFileSync } from "node:fs";
import { createServer, type Server } from "node:http";
import type { AddressInfo } from "node:net";
import { join } from "node:path";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { generateAdminKey } from "../src/auth/adminKey.js";
import { loadConfig } from "../src/config.js";
import { createSql, type Sql } from "../src/db/pool.js";
import { migrate } from "../src/db/migrate.js";
import { createTenant, insertAdminKey } from "../src/db/store.js";
import { createApp } from "../src/http/app.js";
import type { Services } from "../src/http/env.js";
import { validateArguments } from "../src/lib/jsonSchema.js";
import { createLogger } from "../src/lib/log.js";
import { ModelRegistry } from "../src/models/registry.js";
import type { ChatChunk, ChatModel, ChatRequest } from "../src/models/types.js";
import { createServices } from "../src/services.js";

const DB = process.env.TEST_DATABASE_URL;
const ORIGIN = "https://site.example";

const actions = readFileSync(join(import.meta.dirname, "..", "static", "admin", "views", "actions.js"), "utf8");
/** NO_ARGUMENTS of views/actions.js, read as data (its keys quoted). */
const literal = actions.match(/const NO_ARGUMENTS = (\{[^\n;]*\});/)?.[1];
const saved = literal ? (JSON.parse(literal.replace(/([{,]\s*)(\w+):/g, '$1"$2":')) as Record<string, unknown>) : null;

describe("an action without arguments", () => {
  it("is saved by the console with a schema that allows no other argument", () => {
    expect(saved).toEqual({ type: "object", properties: {}, additionalProperties: false });
    // An empty field saves it.
    expect(actions).toMatch(/f\.parameters\.value\.trim\(\) \? parseJson\(f\.parameters\.value, f\.parameters\) : NO_ARGUMENTS/);
  });

  it("refuses an argument the model makes up, and takes none", () => {
    expect(validateArguments(saved!, {})).toBeNull();
    expect(validateArguments(saved!, { requestId: "123" })).toMatch(/requestId|Unrecognized/i);
  });

  it("is not the open schema, which takes any argument", () => {
    expect(validateArguments({ type: "object", properties: {} }, { requestId: "123" })).toBeNull();
  });
});

/** A model that calls the action with an argument it made up, or with none, by the question. */
class CallingModel implements ChatModel {
  readonly id = "calling";
  readonly provider = "test";
  readonly model = "calling";
  available() {
    return true;
  }
  async *stream(req: ChatRequest): AsyncIterable<ChatChunk> {
    const last = req.messages.at(-1)!;
    if (last.role === "tool") yield { type: "text", text: `Done: ${last.results.map((r) => `${r.isError ? "ERR " : ""}${r.content}`).join(" | ")}` };
    else if (req.tools?.some((t) => t.name === "queue_length")) {
      const input = /made up/.test(req.question) ? { requestId: "123" } : {};
      yield { type: "tool_call", call: { id: `tu_${Date.now()}`, name: "queue_length", input } };
    } else yield { type: "text", text: "No tool." };
    yield { type: "usage", inputTokens: 10, outputTokens: 5 };
  }
}

describe.skipIf(!DB)("an action without arguments, called (postgres)", () => {
  let sql: Sql;
  let s: Services;
  let app: ReturnType<typeof createApp>;
  let server: Server;
  let actionId: string;
  let widgetId: string;
  let key: string;
  let base: string;
  const hits: string[] = [];

  const req = (method: string, path: string, body?: unknown, token?: string, origin: string | null = ORIGIN) =>
    app.request(path, {
      method,
      headers: { ...(token ? { authorization: `Bearer ${token}` } : {}), ...(body !== undefined ? { "content-type": "application/json" } : {}), ...(origin ? { origin } : {}) },
      body: body !== undefined ? JSON.stringify(body) : undefined,
    });
  const json = async (res: Promise<Response>, status: number) => {
    const r = await res;
    const text = await r.text();
    expect(r.status, text).toBe(status);
    return JSON.parse(text);
  };
  const admin = (method: string, path: string, body?: unknown) => req(method, `/v1/admin${path}`, body, key, null);
  /** A visitor's question in a new conversation; the answer once the run is over. */
  const ask = async (question: string) => {
    const token = (await json(req("POST", "/v1/sessions", { widgetId, anonymousId: `no-arguments-${Date.now()}-abcdefgh` }), 201)).token as string;
    const conv = (await json(req("POST", "/v1/conversations", {}, token), 201)).id as string;
    const run = await json(req("POST", `/v1/conversations/${conv}/runs`, { content: question }, token), 202);
    for (const deadline = Date.now() + 8000; Date.now() < deadline; await new Promise((r) => setTimeout(r, 50))) {
      const done = await sql<{ data: { message: { content: string } } }[]>`SELECT data FROM run_events WHERE run_id = ${run.run.id} AND type = 'message.completed'`;
      if (done[0]) return done[0].data.message.content;
    }
    throw new Error("the run did not finish");
  };

  beforeAll(async () => {
    server = createServer((rq, rs) => {
      hits.push(rq.url!);
      rs.writeHead(200, { "content-type": "application/json" }).end(JSON.stringify({ waiting: 3 }));
    });
    await new Promise<void>((r) => server.listen(0, "127.0.0.1", r));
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
    s = createServices(cfg, { sql, log: createLogger("silent"), models });
    await s.bus.listen();
    app = createApp(s);
    const tenant = await createTenant(sql, "No arguments");
    const k = generateAdminKey();
    await insertAdminKey(sql, tenant, "test", k.hash, k.prefix);
    key = k.key;
    base = `http://127.0.0.1:${(server.address() as AddressInfo).port}`;
    actionId = (await json(admin("POST", "/actions", { name: "queue_length", title: "Queue", description: "How many people are waiting.", method: "GET", url: `${base}/queue`, parameters: saved }), 201)).id;
    const assistant = await json(admin("POST", "/assistants", { name: "Front desk", modelAlias: "calling", actionIds: [actionId], groundedOnly: false, queryRewrite: false, followUps: false }), 201);
    widgetId = (await json(admin("POST", "/widgets", { assistantId: assistant.id, name: "Site", allowedOrigins: [ORIGIN] }), 201)).widget.id;
  });

  afterAll(async () => {
    server?.close();
    if (!sql) return;
    await s?.executor.shutdown(5000);
    await sql.end({ timeout: 5 });
  });

  it("in a run: an argument the model made up reaches nothing, and the call without arguments is made once", async () => {
    hits.length = 0;
    expect(await ask("How long is the queue? (an argument made up)")).toMatch(/ERR Invalid arguments: .*requestId/);
    expect(hits).toEqual([]);
    expect(await ask("How long is the queue?")).toContain('"waiting":3');
    expect(hits).toEqual(["/queue"]);
  });

  it("in the console's test call: an argument it does not take is refused before anything is sent", async () => {
    hits.length = 0;
    expect(await json(admin("POST", `/actions/${actionId}/test`, { arguments: { requestId: "123" } }), 200)).toMatchObject({ status: 0, isError: true, code: "invalid_arguments" });
    expect(hits).toEqual([]);
    expect(await json(admin("POST", `/actions/${actionId}/test`, { arguments: {} }), 200)).toMatchObject({ status: 200, isError: false });
    expect(hits).toEqual(["/queue"]);
  });

  it("in the console's test call: the refusal names each argument at fault, so the person knows what to fill in", async () => {
    hits.length = 0;
    // A name the action has no parameter for: that name.
    const madeUp = await json(admin("POST", `/actions/${actionId}/test`, { arguments: { requestId: "123" } }), 200);
    expect(madeUp.details).toEqual([expect.objectContaining({ path: "", code: "unrecognized_keys", keys: ["requestId"] })]);
    // A required parameter left out: its path, with the code a 400 would give.
    const order = await json(admin("POST", "/actions", {
      name: "order_status", title: "Order", description: "The status of an order.", method: "GET", url: `${base}/order`,
      parameters: { type: "object", properties: { orderId: { type: "string" } }, required: ["orderId"], additionalProperties: false },
    }), 201);
    const missing = await json(admin("POST", `/actions/${order.id}/test`, { arguments: {} }), 200);
    expect(missing).toMatchObject({ status: 0, code: "invalid_arguments", details: [{ path: "orderId", code: "invalid_type" }] });
    expect(hits).toEqual([]);
    // Matching arguments: called, and no details.
    const called = await json(admin("POST", `/actions/${order.id}/test`, { arguments: { orderId: "A1" } }), 200);
    expect(called).toMatchObject({ status: 200, isError: false });
    expect(called.details).toBeUndefined();
    expect(hits).toEqual(["/order?orderId=A1"]);
  });
});
