/**
 * The calls' journal (1.0.55, migration 074): every call that acts elsewhere (an action, an MCP tool, a page tool) has a
 * row in run_inputs before it is asked or sent, is marked once as it leaves, and is closed with its outcome. A call
 * leaves once and only while its run goes on; one its run left open is closed by the run's end or the reaper (unknown
 * when it had left, not done when it had not) and never sent again. Action requests carry the call's Idempotency-Key,
 * signed in GA-Signature-V2 next to the unchanged GA-Signature. Against local HTTP endpoints; the runs against
 * Postgres (TEST_DATABASE_URL).
 */
import { createHmac } from "node:crypto";
import { createServer, type IncomingHttpHeaders, type IncomingMessage, type Server, type ServerResponse } from "node:http";
import type { AddressInfo } from "node:net";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { callAction, type ActionRow } from "../src/actions/actions.js";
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
import { bindingOf, closeCalls, finishCall, recordCall, recordQuestion, startCall } from "../src/runs/inputs.js";
import { NOT_REPEATED } from "../src/runs/outcome.js";
import { createServices } from "../src/services.js";

const DB = process.env.TEST_DATABASE_URL;
const ORIGIN = "https://shop.example";

interface Hit {
  url: string;
  method: string;
  headers: IncomingHttpHeaders;
  body: string;
}

const listen = async (handler: (rq: IncomingMessage, rs: ServerResponse, body: string) => void): Promise<{ server: Server; base: string }> => {
  const server = createServer((rq, rs) => {
    let body = "";
    rq.on("data", (c) => (body += c));
    rq.on("end", () => handler(rq, rs, body));
  });
  await new Promise<void>((r) => server.listen(0, "127.0.0.1", r));
  return { server, base: `http://127.0.0.1:${(server.address() as AddressInfo).port}` };
};

/** /ok 200; /hang and /slow never answer; /timeout 408; /busy 429; /moved 307; /see-other 303. */
const behave = (rq: IncomingMessage, rs: ServerResponse) => {
  const path = rq.url ?? "";
  if (path.startsWith("/ok")) rs.writeHead(200, { "content-type": "application/json" }).end(JSON.stringify({ ok: true }));
  else if (path.startsWith("/timeout")) rs.writeHead(408).end("request timeout");
  else if (path.startsWith("/busy")) rs.writeHead(429).end("too many requests");
  else if (path.startsWith("/moved")) rs.writeHead(307, { location: "/ok" }).end();
  else if (path.startsWith("/see-other")) rs.writeHead(303, { location: "/ok" }).end();
  // /hang, /slow: no answer.
};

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

describe("an action request's key and signatures", () => {
  let server: Server;
  let base: string;
  const hits: Hit[] = [];
  beforeAll(async () => ({ server, base } = await listen((rq, rs, body) => (hits.push({ url: rq.url!, method: rq.method!, headers: rq.headers, body }), behave(rq, rs)))));
  afterAll(() => server?.close());
  const opts = { key: Buffer.alloc(32), caller: { subjectKind: "anonymous", subjectId: "v1" } as never, allowPrivate: true };

  it("sends the call's key, signed in GA-Signature-V2, and GA-Signature as sites check it today", async () => {
    hits.length = 0;
    const secret = "identity-secret-0123456789";
    await callAction(row("POST", `${base}/ok`), { orderId: "A-1" }, { ...opts, signingSecret: secret, idempotencyKey: '"run_1.call_1"' });
    const h = hits[0]!;
    const url = `${base}/ok`;
    expect(h.headers["idempotency-key"]).toBe('"run_1.call_1"');
    // GA-Signature: unchanged, so the check in the documentation (an anchored pattern) still passes.
    const v1 = /^t=(\d+),v1=([0-9a-f]{64})$/.exec(String(h.headers["ga-signature"]))!;
    expect(v1).not.toBeNull();
    expect(v1[2]).toBe(createHmac("sha256", secret).update(`${v1[1]}.POST.${url}..${h.body}`).digest("hex"));
    expect(h.headers["ea-signature"]).toBe(h.headers["ga-signature"]);
    // GA-Signature-V2: the key as sent, quotes included, before the body.
    const v2 = /^t=(\d+),v2=([0-9a-f]{64})$/.exec(String(h.headers["ga-signature-v2"]))!;
    expect(v2).not.toBeNull();
    expect(v2[1]).toBe(v1[1]);
    expect(v2[2]).toBe(createHmac("sha256", secret).update(`${v2[1]}.POST.${url}..${'"run_1.call_1"'}.${h.body}`).digest("hex"));
    expect(h.headers["ea-signature-v2"]).toBeUndefined();
  });

  it("gives a call outside a run (a test) a key of its own, and signs nothing without a secret", async () => {
    hits.length = 0;
    await callAction(row("POST", `${base}/ok`), {}, { ...opts, signingSecret: null });
    await callAction(row("GET", `${base}/ok`), {}, { ...opts, signingSecret: null });
    const [a, b] = hits.map((x) => String(x.headers["idempotency-key"]));
    expect(a).toMatch(/^"call_[0-9A-Z]{26}"$/);
    expect(b).toMatch(/^"call_[0-9A-Z]{26}"$/);
    expect(a).not.toBe(b);
    expect(hits[0]!.headers["ga-signature"]).toBeUndefined();
    expect(hits[0]!.headers["ga-signature-v2"]).toBeUndefined();
  });

  it("counts a 408 or a redirect after a write as unknown, and a 429 as not done", async () => {
    const call = (method: string, path: string) => callAction(row(method, `${base}${path}`), {}, { ...opts, signingSecret: null });
    for (const path of ["/timeout", "/moved", "/see-other"]) {
      expect(await call("POST", path), `POST ${path}`).toMatchObject({ isError: true, unknown: true });
    }
    const busy = await call("POST", "/busy");
    expect(busy).toMatchObject({ isError: true, status: 429 });
    expect(busy.unknown).toBeUndefined();
    // A read is safe to try again: a plain error.
    const read = await call("GET", "/timeout");
    expect(read).toMatchObject({ isError: true, status: 408 });
    expect(read.unknown).toBeUndefined();
  });
});

describe.skipIf(!DB)("the calls' journal (postgres)", () => {
  let sql: Sql;
  let s: Services;
  let app: ReturnType<typeof createApp>;
  let server: Server;
  let base: string;
  const hits: Hit[] = [];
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
    const anonymousId = `call-journal-${String(++visitors).padStart(4, "0")}-abcdefgh`;
    const token = (await json(req("POST", "/v1/sessions", { body: { widgetId, anonymousId } }), 201)).token as string;
    const conv = (await json(req("POST", "/v1/conversations", { token, body: {} }), 201)).id as string;
    return { token, conv };
  };
  const ask = async (v: { token: string; conv: string }, question: string, extra: Record<string, unknown> = {}) =>
    (await json(req("POST", `/v1/conversations/${v.conv}/runs`, { token: v.token, body: { content: question, ...extra } }), 202)).run.id as string;
  const events = async (runId: string, type: string) =>
    (await sql<{ data: Record<string, any> }[]>`SELECT data FROM run_events WHERE run_id = ${runId} AND type = ${type} ORDER BY seq`).map((r) => r.data);
  const waitEvent = async (runId: string, type: string, timeoutMs = 10_000) => {
    const deadline = Date.now() + timeoutMs;
    while (Date.now() < deadline) {
      const [first] = await events(runId, type);
      if (first) return first;
      await new Promise((r) => setTimeout(r, 50));
    }
    throw new Error(`timed out waiting for ${type}`);
  };
  const until = async (ok: () => boolean | Promise<boolean>, timeoutMs = 10_000) => {
    const deadline = Date.now() + timeoutMs;
    while (!(await ok())) {
      if (Date.now() > deadline) throw new Error("timed out");
      await new Promise((r) => setTimeout(r, 25));
    }
  };
  /** `open`: an answer would still be taken. */
  const rows = (runId: string) =>
    sql<{ call_id: string; kind: string | null; tool_name: string; started: boolean; finished: boolean; outcome: string | null; open: boolean }[]>`
      SELECT call_id, kind, tool_name, started_at IS NOT NULL AS started, finished_at IS NOT NULL AS finished, outcome, (data IS NULL AND expires_at > now()) AS open
      FROM run_inputs WHERE run_id = ${runId} ORDER BY started_at NULLS LAST, call_id`;
  /** The run's executor is done with it (a run ended by the reaper goes on until its call returns). */
  const executorDone = (runId: string) => until(() => !(s.executor as unknown as { active: Map<string, unknown> }).active.has(runId), 15_000);
  const pageTool = { name: "read_form", description: "Reads a field of the form open in the page", parameters: { type: "object", properties: { field: { type: "string" } }, required: ["field"] } };

  beforeAll(async () => {
    ({ server, base } = await listen((rq, rs, body) => {
      hits.push({ url: rq.url!, method: rq.method!, headers: rq.headers, body });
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

    const tenantId = await createTenant(sql, "Journal");
    const k = generateAdminKey();
    await insertAdminKey(sql, tenantId, "test", k.hash, k.prefix);
    adminKey = k.key;
    const action = async (name: string, path: string, extra: Record<string, unknown> = {}) =>
      (
        await json(
          admin("POST", "/actions", {
            name,
            title: name,
            description: `${name}.`,
            method: "POST",
            url: `${base}${path}/{orderId}`,
            parameters: { type: "object", properties: { orderId: { type: "string" } }, required: ["orderId"] },
            confirm: false,
            timeoutMs: 1000,
            ...extra,
          }),
          201,
        )
      ).id as string;
    const ids = [
      await action("book", "/ok"),
      await action("slow", "/slow"),
      await action("hang", "/hang", { timeoutMs: 4000 }),
      await action("asked", "/ok", { confirm: true }),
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

  it("starts a call once, only while its run goes on, and keeps the outcome it ended with", async () => {
    const runId = await ask(await visitor(), "hello");
    await waitEvent(runId, "run.completed");
    // The same run, going on again for these checks (ended again whatever they find).
    await sql`UPDATE runs SET status = 'running', finished_at = NULL WHERE id = ${runId}`;
    try {
      await journalChecks(runId);
    } finally {
      await sql`UPDATE runs SET status = 'completed', finished_at = now() WHERE id = ${runId}`;
    }
  });

  const journalChecks = async (runId: string) => {
    const b = bindingOf("book", { orderId: "A-1" }, "v1");
    expect(await recordCall(sql, runId, "call_a", b, "action")).toBe(true);
    expect(await recordCall(sql, runId, "call_a", b, "action")).toBe(false);
    expect(await startCall(sql, runId, "call_a")).toBe(true);
    expect(await startCall(sql, runId, "call_a")).toBe(false);
    await finishCall(sql, runId, "call_a", "done");
    // Left, then its run ended: unknown, and a real outcome that comes after replaces it.
    await recordCall(sql, runId, "call_b", b, "action");
    await startCall(sql, runId, "call_b");
    // Asked, never answered: not done, and closed to answers.
    await recordQuestion(sql, runId, "call_c", b, 60_000, "action");
    // A row of an older version (no kind) is left as it is.
    await recordQuestion(sql, runId, "call_d", b, 60_000);
    expect(await closeCalls(sql, [runId])).toBe(2);
    expect(await startCall(sql, runId, "call_c")).toBe(false);
    await finishCall(sql, runId, "call_b", "done");
    await finishCall(sql, runId, "call_c", "done");
    await finishCall(sql, runId, "call_a", "unknown");
    expect(await rows(runId)).toEqual([
      { call_id: "call_a", kind: "action", tool_name: "book", started: true, finished: true, outcome: "done", open: false },
      { call_id: "call_b", kind: "action", tool_name: "book", started: true, finished: true, outcome: "done", open: false },
      { call_id: "call_c", kind: "action", tool_name: "book", started: false, finished: true, outcome: "not_done", open: false },
      { call_id: "call_d", kind: null, tool_name: "book", started: false, finished: false, outcome: null, open: true },
    ]);
    // A run stopped meanwhile (here from another instance, which sets the status first): nothing leaves.
    await recordCall(sql, runId, "call_e", b, "mcp");
    await sql`UPDATE runs SET status = 'cancelled' WHERE id = ${runId}`;
    expect(await startCall(sql, runId, "call_e")).toBe(false);
    await sql`UPDATE runs SET status = 'running' WHERE id = ${runId}`;
    expect(await startCall(sql, runId, "call_e")).toBe(true);
  };

  it("records an action's call before it leaves, sends it with its key, and closes it with its outcome", async () => {
    hits.length = 0;
    const runId = await ask(await visitor(), "book");
    await waitEvent(runId, "run.completed");
    const [started] = await events(runId, "tool.started");
    expect(await events(runId, "tool.completed")).toEqual([{ callId: started!.callId, name: "book", isError: false, outcome: "done" }]);
    expect(hits.map((h) => h.url)).toEqual(["/ok/A-1"]);
    expect(hits[0]!.headers["idempotency-key"]).toBe(`"${runId}.${started!.callId}"`);
    expect(await rows(runId)).toEqual([{ call_id: started!.callId, kind: "action", tool_name: "book", started: true, finished: true, outcome: "done", open: false }]);
  });

  it("closes a call that timed out as unknown: sent once, not again in the answer", async () => {
    hits.length = 0;
    const runId = await ask(await visitor(), "slow");
    const text = (await waitEvent(runId, "message.completed")).message.content as string;
    expect(hits.map((h) => h.url)).toEqual(["/slow/A-1"]);
    expect(text).toContain("Outcome unknown");
    expect(text).toContain(NOT_REPEATED);
    // The repeat is refused before it has an id: no event, no row; only the call that left is in the journal.
    const completed = await events(runId, "tool.completed");
    expect(completed.map((e) => e.outcome)).toEqual(["unknown"]);
    expect(await rows(runId)).toEqual([{ call_id: completed[0]!.callId, kind: "action", tool_name: "slow", started: true, finished: true, outcome: "unknown", open: false }]);
  });

  it("records a confirmation before it is asked, and starts the call only once allowed", async () => {
    hits.length = 0;
    const yes = await visitor();
    const runId = await ask(yes, "asked");
    const q = await waitEvent(runId, "tool.input_required");
    const left = Date.parse(q.expiresAt) - Date.now();
    expect(left).toBeGreaterThan(100_000);
    expect(left).toBeLessThanOrEqual(120_000);
    expect(await rows(runId)).toEqual([{ call_id: q.callId, kind: "action", tool_name: "asked", started: false, finished: false, outcome: null, open: true }]);
    await json(req("POST", `/v1/runs/${runId}/tool-results`, { token: yes.token, body: { callId: q.callId, approved: true } }), 204);
    await waitEvent(runId, "run.completed");
    expect(hits.map((h) => h.url)).toEqual(["/ok/A-1"]);
    expect(await rows(runId)).toEqual([{ call_id: q.callId, kind: "action", tool_name: "asked", started: true, finished: true, outcome: "done", open: false }]);

    const no = await visitor();
    const declined = await ask(no, "asked");
    const q2 = await waitEvent(declined, "tool.input_required");
    await json(req("POST", `/v1/runs/${declined}/tool-results`, { token: no.token, body: { callId: q2.callId, approved: false } }), 204);
    await waitEvent(declined, "run.completed");
    expect(hits).toHaveLength(1);
    expect((await events(declined, "tool.completed"))[0]).toMatchObject({ isError: false, outcome: "not_done" });
    expect(await rows(declined)).toEqual([{ call_id: q2.callId, kind: "action", tool_name: "asked", started: false, finished: true, outcome: "not_done", open: false }]);
  });

  it("starts a page tool's call as the page gets it, and closes it as the page answers", async () => {
    const v = await visitor();
    const runId = await ask(v, "page", { clientTools: [pageTool] });
    const q = await waitEvent(runId, "tool.input_required");
    expect(q).toMatchObject({ kind: "client", name: "read_form" });
    expect(await rows(runId)).toEqual([{ call_id: q.callId, kind: "client", tool_name: "read_form", started: true, finished: false, outcome: null, open: true }]);
    await json(req("POST", `/v1/runs/${runId}/tool-results`, { token: v.token, body: { callId: q.callId, output: { value: "X-9" } } }), 204);
    await waitEvent(runId, "run.completed");
    expect((await events(runId, "tool.completed"))[0]).toMatchObject({ isError: false, outcome: "done" });
    expect(await rows(runId)).toEqual([{ call_id: q.callId, kind: "client", tool_name: "read_form", started: true, finished: true, outcome: "done", open: false }]);
  });

  it("closes the calls an answer stopped left open: the page had one (unknown), the visitor was asked the other (not done)", async () => {
    const v = await visitor();
    const runId = await ask(v, "page", { clientTools: [pageTool] });
    const q = await waitEvent(runId, "tool.input_required");
    await json(req("POST", `/v1/runs/${runId}/cancel`, { token: v.token }), 202);
    await waitEvent(runId, "run.cancelled");
    expect(await rows(runId)).toEqual([{ call_id: q.callId, kind: "client", tool_name: "read_form", started: true, finished: true, outcome: "unknown", open: false }]);
    // Too late: the page's answer is not taken.
    expect((await req("POST", `/v1/runs/${runId}/tool-results`, { token: v.token, body: { callId: q.callId, output: { value: "X-9" } } })).status).toBe(409);

    const w = await visitor();
    const asked = await ask(w, "asked");
    const q2 = await waitEvent(asked, "tool.input_required");
    await json(req("POST", `/v1/runs/${asked}/cancel`, { token: w.token }), 202);
    await waitEvent(asked, "run.cancelled");
    expect(await rows(asked)).toEqual([{ call_id: q2.callId, kind: "action", tool_name: "asked", started: false, finished: true, outcome: "not_done", open: false }]);
  });

  it("marks a call in flight unknown when the reaper ends its run, and never sends it again", async () => {
    hits.length = 0;
    const runId = await ask(await visitor(), "hang");
    await until(() => hits.some((h) => h.url === "/hang/A-1"));
    // Its server is taken for lost while the call is out (any other run still open is reaped too).
    expect(await s.executor.reapStale(0)).toBeGreaterThanOrEqual(1);
    const [r] = await rows(runId);
    expect(r).toMatchObject({ kind: "action", tool_name: "hang", started: true, finished: true, outcome: "unknown" });
    expect((await sql<{ status: string }[]>`SELECT status FROM runs WHERE id = ${runId}`)[0]!.status).toBe("failed");
    // The executor goes on until the call returns (no answer in time): still unknown, and nothing is sent again.
    await executorDone(runId);
    expect(hits.filter((h) => h.url.startsWith("/hang")).map((h) => h.url)).toEqual(["/hang/A-1"]);
    expect((await rows(runId))[0]).toMatchObject({ started: true, finished: true, outcome: "unknown" });
  });
});

/** Scripted by the question: one call on the first step (the "slow" one twice), then a text with every result. */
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
    const call = (name: string, input: Record<string, unknown> = { orderId: "A-1" }) => ({ type: "tool_call" as const, call: { id: `call_${step}`, name, input } });
    if (q === "slow" && step < 2) yield call("slow");
    else if ((q === "book" || q === "hang" || q === "asked") && step === 0) yield call(q);
    else if (q === "page" && step === 0) yield call("read_form", { field: "code" });
    else {
      const results = req.messages.flatMap((m) => (m.role === "tool" ? m.results.map((r) => r.content) : []));
      yield { type: "text", text: results.length ? `Done: ${results.join(" | ")}` : "Hello." };
    }
    yield { type: "usage", inputTokens: 10, outputTokens: 5 };
  }
}
