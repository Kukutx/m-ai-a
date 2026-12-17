/**
 * A confirmation (or a page tool's result) applies to the call it was given for: the call's id in the run, the tool,
 * the exact arguments and the tool's version. It is accepted once and used once. End to end against Postgres
 * (TEST_DATABASE_URL), with a scripted model and a local HTTP endpoint for the actions.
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
import { answerQuestion, bindingOf, canonicalJson, closeQuestion, digestOf, recordQuestion, runCallId, takeAnswer } from "../src/runs/inputs.js";
import { toolVersion } from "../src/runs/tools.js";
import { createServices } from "../src/services.js";

const DB = process.env.TEST_DATABASE_URL;
const ORIGIN = "https://shop.example";

describe("call ids and argument digests", () => {
  it("gives every call an id of its own in the run, whatever the provider sent", () => {
    const used = new Set<string>();
    const ids = ["call_0", "call_0", "", "", "call.0", "call0", "x".repeat(50), `y${"x".repeat(49)}`].map((p) => runCallId(p, used));
    expect(new Set(ids).size).toBe(ids.length);
    expect(ids[0]).toBe("call_call_0");
    for (const id of ids) expect(id).toMatch(/^call_[A-Za-z0-9_-]{1,59}$/);
  });

  it("reads arguments the same whatever the order of their keys, and tells other arguments apart", () => {
    expect(canonicalJson({ b: 1, a: { d: [1, { y: 2, x: 1 }], c: null } })).toBe('{"a":{"c":null,"d":[1,{"x":1,"y":2}]},"b":1}');
    expect(digestOf({ orderId: "A-1", reason: "x" })).toBe(digestOf({ reason: "x", orderId: "A-1" }));
    expect(digestOf({ orderId: "A-1" })).not.toBe(digestOf({ orderId: "A-2" }));
    expect(digestOf({ orderId: "A-1" })).not.toBe(digestOf({ orderId: "A-1", extra: true }));
    expect(digestOf({ n: 1 })).not.toBe(digestOf({ n: "1" }));
  });

  it("gives a tool another version when its source is saved again or what it does changes", () => {
    const def = { name: "cancel_order", description: "Cancel an order.", parameters: { type: "object" } };
    const v = toolVersion({ kind: "action", source: "action/act_1@3", def });
    expect(toolVersion({ kind: "action", source: "action/act_1@3", def })).toBe(v);
    expect(toolVersion({ kind: "action", source: "action/act_1@4", def })).not.toBe(v);
    expect(toolVersion({ kind: "action", source: "action/act_1@3", def: { ...def, description: "Delete an order." } })).not.toBe(v);
  });
});

/** Two tool steps, then an answer. The script is picked by the question; `ids` are the ids the "provider" gives. */
class ScriptedModel implements ChatModel {
  readonly id = "scripted";
  readonly provider = "test";
  readonly model = "scripted";
  available() {
    return true;
  }
  async *stream(req: ChatRequest): AsyncIterable<ChatChunk> {
    const step = req.messages.filter((m) => m.role === "tool").length;
    const m = /^(two tools|other args|same call|one call) ids=(\S*)\/(\S*)/.exec(req.question);
    const call = (id: string, name: string, input: Record<string, unknown>) => ({ type: "tool_call" as const, call: { id, name, input } });
    if (m && step === 0) yield call(m[2]!, "cancel_order", { orderId: "A-1" });
    else if (m && step === 1 && m[1] === "two tools") yield call(m[3]!, "refund_order", { orderId: "A-1" });
    else if (m && step === 1 && m[1] === "other args") yield call(m[3]!, "cancel_order", { orderId: "A-2" });
    else if (m && step === 1 && m[1] === "same call") yield call(m[3]!, "cancel_order", { orderId: "A-1" });
    else {
      const last = req.messages.at(-1)!;
      yield { type: "text", text: last.role === "tool" ? `Done: ${last.results.map((r) => r.content).join(" | ")}` : "Hello." };
    }
    yield { type: "usage", inputTokens: 10, outputTokens: 5 };
  }
}

describe.skipIf(!DB)("a confirmation applies to the call it was given for (postgres)", () => {
  let sql: Sql;
  let s: Services;
  let app: ReturnType<typeof createApp>;
  let server: Server;
  let base: string;
  const hits: { method: string; url: string }[] = [];
  let adminKey: string;
  let widgetId: string;
  let cancelId: string;
  let refundId: string;
  let assistantId: string;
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
  /** A new visitor and conversation, so no run waits on another's limit or history. */
  const start = async (question: string) => {
    const anonymousId = `confirm-per-call-${String(++visitors).padStart(4, "0")}-abcdefgh`;
    const token = (await json(req("POST", "/v1/sessions", { body: { widgetId, anonymousId } }), 201)).token as string;
    const conv = (await json(req("POST", "/v1/conversations", { token, body: {} }), 201)).id as string;
    const run = await json(req("POST", `/v1/conversations/${conv}/runs`, { token, body: { content: question } }), 202);
    return { token, runId: run.run.id as string };
  };
  const answer = (token: string, runId: string, body: Record<string, unknown>) => req("POST", `/v1/runs/${runId}/tool-results`, { token, body });
  /** The n-th event of a type (1-based). */
  const waitEvent = async (runId: string, type: string, n = 1, timeoutMs = 8000) => {
    const deadline = Date.now() + timeoutMs;
    while (Date.now() < deadline) {
      const rows = await sql<{ data: Record<string, any> }[]>`
        SELECT data FROM run_events WHERE run_id = ${runId} AND type = ${type} ORDER BY seq OFFSET ${n - 1} LIMIT 1`;
      if (rows[0]) return rows[0].data;
      await new Promise((r) => setTimeout(r, 50));
    }
    throw new Error(`timed out waiting for ${type} #${n}`);
  };
  /** The saved answer, once the run completed. */
  const completed = async (runId: string): Promise<string> => {
    await waitEvent(runId, "run.completed");
    return (await waitEvent(runId, "message.completed")).message.content;
  };
  const pause = (ms: number) => new Promise((r) => setTimeout(r, ms));

  beforeAll(async () => {
    server = createServer((rq, rs) => {
      rq.resume();
      rq.on("end", () => {
        hits.push({ method: rq.method!, url: rq.url! });
        rs.writeHead(200, { "content-type": "application/json" }).end(JSON.stringify({ ok: rq.url }));
      });
    });
    await new Promise<void>((r) => server.listen(0, "127.0.0.1", r));
    base = `http://127.0.0.1:${(server.address() as AddressInfo).port}`;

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

    const tenantId = await createTenant(sql, "Confirm");
    const k = generateAdminKey();
    await insertAdminKey(sql, tenantId, "test", k.hash, k.prefix);
    adminKey = k.key;

    const action = (name: string, title: string) =>
      json(
        admin("POST", "/actions", {
          name,
          title,
          description: `${title}.`,
          method: "POST",
          url: `${base}/orders/{orderId}/${name}`,
          parameters: { type: "object", properties: { orderId: { type: "string" } }, required: ["orderId"] },
          confirm: true,
        }),
        201,
      );
    const cancel = await action("cancel_order", "Cancel an order");
    const refund = await action("refund_order", "Refund an order");
    cancelId = cancel.id;
    refundId = refund.id;
    const a = await json(admin("POST", "/assistants", { name: "Orders", modelAlias: "scripted", actionIds: [cancel.id, refund.id] }), 201);
    assistantId = a.id;
    const w = await json(admin("POST", "/widgets", { assistantId: a.id, name: "Shop", allowedOrigins: [ORIGIN] }), 201);
    widgetId = w.widget.id;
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

  /** Step 1 asks and is approved; step 2 must ask again, with an id of its own, and wait for its own answer. */
  const asksAgain = async (question: string, second: { name: string; input: Record<string, unknown>; url: string }) => {
    hits.length = 0;
    const { token, runId } = await start(question);
    const first = await waitEvent(runId, "tool.input_required");
    expect(first).toMatchObject({ kind: "confirmation", name: "cancel_order", input: { orderId: "A-1" } });
    expect(hits).toHaveLength(0);
    await json(answer(token, runId, { callId: first.callId, approved: true }), 204);

    const again = await waitEvent(runId, "tool.input_required", 2);
    expect(again).toMatchObject({ kind: "confirmation", name: second.name, input: second.input });
    expect(again.callId).not.toBe(first.callId);
    // The first confirmation does not carry over: nothing more is done while the second waits.
    await pause(1500);
    expect(hits.map((h) => h.url)).toEqual(["/orders/A-1/cancel_order"]);
    // An answer is accepted once.
    await json(answer(token, runId, { callId: first.callId, approved: true }), 409);
    await json(answer(token, runId, { callId: again.callId, approved: true }), 204);
    await json(answer(token, runId, { callId: again.callId, approved: true }), 409);
    expect(await completed(runId)).toMatch(/^Done: /);
    expect(hits.map((h) => h.url)).toEqual(["/orders/A-1/cancel_order", second.url]);
    // Each call has its own id in the events, so the trace pairs each start with its own end.
    const ids = (await sql<{ id: string }[]>`
      SELECT DISTINCT data->>'callId' AS id FROM run_events WHERE run_id = ${runId} AND type IN ('tool.input_required', 'tool.completed')`).map((r) => r.id);
    expect(ids.sort()).toEqual([first.callId, again.callId].sort());
  };

  it("asks again for a second tool when the provider repeats the id", async () => {
    await asksAgain("two tools ids=call_0/call_0", { name: "refund_order", input: { orderId: "A-1" }, url: "/orders/A-1/refund_order" });
  });

  it("asks again for a second tool when the provider gives no id", async () => {
    await asksAgain("two tools ids=/", { name: "refund_order", input: { orderId: "A-1" }, url: "/orders/A-1/refund_order" });
  });

  it("asks again when two ids meet once trimmed", async () => {
    await asksAgain("two tools ids=call.0/call0", { name: "refund_order", input: { orderId: "A-1" }, url: "/orders/A-1/refund_order" });
  });

  it("asks again for the same tool with other arguments", async () => {
    await asksAgain("other args ids=call_0/call_0", { name: "cancel_order", input: { orderId: "A-2" }, url: "/orders/A-2/cancel_order" });
  });

  it("asks again for the same call repeated", async () => {
    await asksAgain("same call ids=call_0/call_0", { name: "cancel_order", input: { orderId: "A-1" }, url: "/orders/A-1/cancel_order" });
  });

  it("does not perform an action changed, turned off, limited to signed-in users or detached while the visitor was asked", async () => {
    const current = await json(admin("GET", `/actions/${cancelId}`), 200);
    const detach = { path: `/assistants/${assistantId}`, body: { actionIds: [refundId] } };
    const attach = { path: `/assistants/${assistantId}`, body: { actionIds: [cancelId, refundId] } };
    const onAction = (body: object) => ({ path: `/actions/${cancelId}`, body });
    for (const [change, undo] of [
      [onAction({ url: `${base}/orders/{orderId}/other` }), onAction({ url: current.url })],
      [onAction({ enabled: false }), onAction({ enabled: true })],
      [onAction({ requireUser: true }), onAction({ requireUser: false })],
      [detach, attach],
    ] as const) {
      hits.length = 0;
      const { token, runId } = await start("one call ids=call_0/call_0");
      const asked = await waitEvent(runId, "tool.input_required");
      await json(admin("PATCH", change.path, change.body), 200);
      await json(answer(token, runId, { callId: asked.callId, approved: true }), 204);
      expect(await completed(runId), JSON.stringify(change)).toMatch(/changed by the organization.*not performed/);
      expect(hits, JSON.stringify(change)).toHaveLength(0);
      await json(admin("PATCH", undo.path, undo.body), 200);
    }
    // Unchanged, the same confirmation is performed.
    hits.length = 0;
    const { token, runId } = await start("one call ids=call_0/call_0");
    const asked = await waitEvent(runId, "tool.input_required");
    await json(answer(token, runId, { callId: asked.callId, approved: true }), 204);
    expect(await completed(runId)).toMatch(/^Done: /);
    expect(hits.map((h) => h.url)).toEqual(["/orders/A-1/cancel_order"]);
  });

  it("takes an answer once, only for the call it was given for", async () => {
    const { token, runId } = await start("Hello");
    await completed(runId);
    const b = bindingOf("cancel_order", { orderId: "A-1" }, "action/act_1@1#x");
    expect(await answerQuestion(sql, runId, "call_never_asked", { approved: true })).toBe("unknown");
    expect(await recordQuestion(sql, runId, "call_q1", b, 60_000)).toBe(true);
    // The same id cannot be asked twice in a run.
    expect(await recordQuestion(sql, runId, "call_q1", b, 60_000)).toBe(false);
    expect(await takeAnswer(sql, runId, "call_q1", b)).toBeNull();
    expect(await answerQuestion(sql, runId, "call_q1", { approved: true })).toBe("accepted");
    expect(await answerQuestion(sql, runId, "call_q1", { approved: true })).toBe("answered");
    // Another tool, other arguments, another version, another call: not this answer.
    expect(await takeAnswer(sql, runId, "call_q1", { ...b, name: "refund_order" })).toBeNull();
    expect(await takeAnswer(sql, runId, "call_q1", bindingOf("cancel_order", { orderId: "A-2" }, b.version))).toBeNull();
    expect(await takeAnswer(sql, runId, "call_q1", { ...b, version: "action/act_1@2#x" })).toBeNull();
    expect(await takeAnswer(sql, runId, "call_q2", b)).toBeNull();
    // Taken once.
    expect(await takeAnswer(sql, runId, "call_q1", b)).toEqual({ approved: true });
    expect(await takeAnswer(sql, runId, "call_q1", b)).toBeNull();
    // The run stopped waiting: no answer is accepted.
    expect(await recordQuestion(sql, runId, "call_q2", b, 60_000)).toBe(true);
    await closeQuestion(sql, runId, "call_q2");
    expect(await answerQuestion(sql, runId, "call_q2", { approved: true })).toBe("closed");
    expect(await takeAnswer(sql, runId, "call_q2", b)).toBeNull();
    // Expired.
    expect(await recordQuestion(sql, runId, "call_q3", b, 0)).toBe(true);
    expect(await answerQuestion(sql, runId, "call_q3", { approved: true })).toBe("closed");
    // Through the API too: the run is no longer waiting.
    await json(answer(token, runId, { callId: "call_q3", approved: true }), 409);
  });

  it("refuses an answer to a question the run closed while it still runs, and keeps an older instance's answers apart", async () => {
    hits.length = 0;
    const { token, runId } = await start("one call ids=call_0/call_0");
    const asked = await waitEvent(runId, "tool.input_required");
    const b = bindingOf("cancel_order", { orderId: "A-1" }, "action/act_1@1#x");
    expect(await recordQuestion(sql, runId, "call_closed", b, 60_000)).toBe(true);
    await closeQuestion(sql, runId, "call_closed");
    const closed = await json(answer(token, runId, { callId: "call_closed", approved: true }), 409);
    expect(closed.error.details).toMatchObject({ reason: "not_waiting" });
    // A question an older instance asked (an event only, during a rolling update): answered as before, once, and never
    // taken by this version's runs.
    await sql`INSERT INTO run_events (run_id, seq, type, data) VALUES (${runId}, 9000, 'tool.input_required', ${sql.json({ callId: "call_legacy", name: "cancel_order", title: "x", kind: "confirmation", input: { orderId: "A-1" }, timeoutMs: 1 })})`;
    await json(answer(token, runId, { callId: "call_legacy", approved: true }), 204);
    await json(answer(token, runId, { callId: "call_legacy", approved: true }), 409);
    expect(await takeAnswer(sql, runId, "call_legacy", b)).toBeNull();
    expect((await sql`SELECT tool_name FROM run_inputs WHERE run_id = ${runId} AND call_id = 'call_legacy'`)[0]).toEqual({ tool_name: null });
    // The run's own question is answered as usual.
    await json(answer(token, runId, { callId: asked.callId, approved: true }), 204);
    expect(await completed(runId)).toMatch(/^Done: /);
    expect(hits.map((h) => h.url)).toEqual(["/orders/A-1/cancel_order"]);
  });
});
