/**
 * A question to the visitor (confirm an action) waits the time the executor is given (2 minutes unless set), then the
 * run stops waiting: the question takes no answer from then on, whatever the database's own limit says, and the action
 * is not performed. Against Postgres (TEST_DATABASE_URL), with a scripted model and a local HTTP endpoint.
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
import { ModelRegistry } from "../src/models/registry.js";
import type { ChatChunk, ChatModel, ChatRequest } from "../src/models/types.js";
import { answerQuestion } from "../src/runs/inputs.js";
import { createServices } from "../src/services.js";

const DB = process.env.TEST_DATABASE_URL;
const ORIGIN = "https://shop.example";
const WAIT_MS = 1500;

/** Calls cancel_order once, then says what came back. */
class ScriptedModel implements ChatModel {
  readonly id = "scripted";
  readonly provider = "test";
  readonly model = "scripted";
  available() {
    return true;
  }
  async *stream(req: ChatRequest): AsyncIterable<ChatChunk> {
    const last = req.messages.at(-1)!;
    if (last.role !== "tool") yield { type: "tool_call", call: { id: "call_0", name: "cancel_order", input: { orderId: "A-1" } } };
    else yield { type: "text", text: `Done: ${last.results.map((r) => r.content).join(" | ")}` };
    yield { type: "usage", inputTokens: 10, outputTokens: 5 };
  }
}

describe.skipIf(!DB)("a question to the visitor that is not answered in time (postgres)", () => {
  let sql: Sql;
  let s: Services;
  let app: ReturnType<typeof createApp>;
  let server: Server;
  const hits: string[] = [];
  let widgetId: string;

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
  const waitEvent = async (runId: string, type: string, timeoutMs = 10_000) => {
    const deadline = Date.now() + timeoutMs;
    while (Date.now() < deadline) {
      const rows = await sql<{ data: Record<string, any> }[]>`SELECT data FROM run_events WHERE run_id = ${runId} AND type = ${type} ORDER BY seq LIMIT 1`;
      if (rows[0]) return rows[0].data;
      await new Promise((r) => setTimeout(r, 50));
    }
    throw new Error(`timed out waiting for ${type}`);
  };

  beforeAll(async () => {
    server = createServer((rq, rs) => {
      rq.resume();
      rq.on("end", () => {
        hits.push(rq.url!);
        rs.writeHead(200, { "content-type": "application/json" }).end("{}");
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
    models.register(new ScriptedModel(), ["scripted"]);
    s = createServices(cfg, { sql, log: createLogger("silent"), models, inputTimeoutMs: WAIT_MS });
    await s.bus.listen();
    app = createApp(s);

    const tenantId = await createTenant(sql, "Timeout");
    const k = generateAdminKey();
    await insertAdminKey(sql, tenantId, "test", k.hash, k.prefix);
    const admin = (method: string, path: string, body?: unknown) => req(method, `/v1/admin${path}`, { token: k.key, body, origin: null });
    const action = await json(
      admin("POST", "/actions", {
        name: "cancel_order",
        title: "Cancel an order",
        description: "Cancel an order.",
        method: "POST",
        url: `${base}/orders/{orderId}/cancel`,
        parameters: { type: "object", properties: { orderId: { type: "string" } }, required: ["orderId"] },
        confirm: true,
      }),
      201,
    );
    const a = await json(admin("POST", "/assistants", { name: "Orders", modelAlias: "scripted", actionIds: [action.id] }), 201);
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

  it("waits the time it is given, then takes no answer, even one the database would still take, and does not act", async () => {
    const token = (await json(req("POST", "/v1/sessions", { body: { widgetId, anonymousId: "confirm-timeout-0001-abcdefgh" } }), 201)).token as string;
    const conv = (await json(req("POST", "/v1/conversations", { token, body: {} }), 201)).id as string;
    const started = Date.now();
    const runId = (await json(req("POST", `/v1/conversations/${conv}/runs`, { token, body: { content: "cancel my order" } }), 202)).run.id as string;
    const asked = await waitEvent(runId, "tool.input_required");
    expect(asked).toMatchObject({ kind: "confirmation", name: "cancel_order", timeoutMs: WAIT_MS });
    // The database's limit for the question runs later than the run's (another clock, say): the run's own end counts.
    await sql`UPDATE run_inputs SET expires_at = now() + interval '1 hour' WHERE run_id = ${runId} AND call_id = ${asked.callId}`;

    await waitEvent(runId, "run.completed");
    const elapsed = Date.now() - started;
    expect(elapsed).toBeGreaterThanOrEqual(WAIT_MS);
    expect(elapsed).toBeLessThan(10_000);
    expect((await waitEvent(runId, "message.completed")).message.content).toBe("Done: The user did not confirm the action in time; it was not performed.");
    expect(hits).toEqual([]);
    // From the moment the run stopped waiting, the question takes no answer.
    expect(await answerQuestion(sql, runId, asked.callId, { approved: true })).toBe("closed");
    expect(hits).toEqual([]);
  });
});
