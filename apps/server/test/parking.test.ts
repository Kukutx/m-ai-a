/**
 * Runs parked at a question to the visitor (runs/parking.ts): what is stored, when a run can go on, that one instance
 * continues it, and that its parked conversation (personal data) never outlives the wait, goes with every deletion
 * and is never logged. Against Postgres (TEST_DATABASE_URL; its schema is dropped and recreated). The executor's side
 * (parking at a question, going on from the state) is tested end to end in parkedRuns.test.ts.
 */
import { Writable } from "node:stream";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { generateAdminKey } from "../src/auth/adminKey.js";
import { loadConfig } from "../src/config.js";
import { createSql, type Sql } from "../src/db/pool.js";
import { migrate } from "../src/db/migrate.js";
import { createTenant, insertAdminKey, insertMessage } from "../src/db/store.js";
import { createApp } from "../src/http/app.js";
import type { Services } from "../src/http/env.js";
import { newId } from "../src/lib/ids.js";
import { createLogger } from "../src/lib/log.js";
import { purgeExpired } from "../src/lib/retention.js";
import { ModelRegistry } from "../src/models/registry.js";
import type { ChatTurn } from "../src/models/types.js";
import { deleteTenant } from "../src/platform/tenants.js";
import type { RunJob } from "../src/runs/executor.js";
import { answerQuestion, bindingOf, closeQuestion, recordQuestion } from "../src/runs/inputs.js";
import { NOT_PARKED, PARKED_KEYS, RunParking, stepOf, withImages, withoutImages, type ParkedState, type Resumed } from "../src/runs/parking.js";
import { newTimings } from "../src/runs/timings.js";
import { createServices } from "../src/services.js";

const DB = process.env.TEST_DATABASE_URL;
const ORIGIN = "https://shop.example";

describe("the parked conversation", () => {
  const turns = (): ChatTurn[] => [
    { role: "user", content: "Earlier question" },
    { role: "assistant", content: "Earlier answer" },
    { role: "user", content: "Cancel it", images: [{ mediaType: "image/png", data: "aGVsbG8=" }] },
    { role: "assistant", content: "Step 1.", toolCalls: [{ id: "tu_a", name: "get_order_status", input: {} }] },
    { role: "tool", results: [{ callId: "tu_a", name: "get_order_status", content: "shipped", isError: false }] },
    { role: "assistant", content: "Step 2.", toolCalls: [{ id: "tu_b", name: "lookup", input: {} }, { id: "tu_c", name: "cancel_order", input: { orderId: "A-1" } }] },
    { role: "tool", results: [{ callId: "tu_b", name: "lookup", content: "found", isError: false }] },
  ];

  it("is stored without images, which go back on the question's own turn", () => {
    const stored = withoutImages(turns());
    expect(stored.some((t) => t.role === "user" && "images" in t)).toBe(false);
    const back = withImages(stored, [{ mediaType: "image/png", data: "aGVsbG8=" }]);
    expect(back[2]).toEqual(turns()[2]);
    expect(back[0]).toEqual({ role: "user", content: "Earlier question" });
    expect(withImages(stored, undefined)).toEqual(stored);
  });

  it("gives the step it parked in: its number, its calls and the results it has", () => {
    const t = turns();
    const s = stepOf(t);
    expect(s.step).toBe(1);
    expect(s.calls.map((c) => c.name)).toEqual(["lookup", "cancel_order"]);
    expect(s.results.map((r) => r.name)).toEqual(["lookup"]);
    // The step's results are taken off: the step adds them back complete.
    expect(t.at(-1)!.role).toBe("assistant");
    expect(() => stepOf([{ role: "user", content: "x" }])).toThrow();
  });
});

describe.skipIf(!DB)("parked runs (postgres)", () => {
  let sql: Sql;
  let s: Services;
  let app: ReturnType<typeof createApp>;
  let adminKey: string;
  let tenantId: string;
  let widgetId: string;
  const logged: string[] = [];
  const log = createLogger("debug", new Writable({ write: (chunk, _enc, done) => (logged.push(String(chunk)), done()) }));
  /** Two instances: each continues the runs it claims (here: records them). */
  const startedA: (RunJob & { resume: Resumed })[] = [];
  const startedB: (RunJob & { resume: Resumed })[] = [];
  const starterA = { accepting: true, start: (job: RunJob & { resume: Resumed }) => void startedA.push(job) };
  const starterB = { accepting: true, start: (job: RunJob & { resume: Resumed }) => void startedB.push(job) };
  let A: RunParking;
  let B: RunParking;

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
  const admin = async (method: string, path: string, body?: unknown) => {
    const r = await req(method, `/v1/admin${path}`, { token: adminKey, body, admin: true });
    const text = await r.text();
    if (r.status >= 300) throw new Error(`${method} ${path}: ${r.status} ${text}`);
    return text ? JSON.parse(text) : null;
  };
  let visitors = 0;
  const INPUT = { orderId: "A-42" };

  /** A run as the executor leaves it at a question: its events, the journal row, and the park. `marker` goes in its conversation. */
  const parkedRun = async (marker: string, opts: { callId?: string; before?: (runId: string, callId: string) => Promise<unknown> } = {}) => {
    const v = ++visitors;
    const token = ((await (await req("POST", "/v1/sessions", { body: { widgetId, anonymousId: `parking-${v}-abcdefghijklmnop` } })).json()) as { token: string }).token;
    const conv = ((await (await req("POST", "/v1/conversations", { token, body: {} })).json()) as { id: string }).id;
    const [c] = await sql<{ subject_id: string }[]>`SELECT subject_id FROM conversations WHERE id = ${conv}`;
    const q = await insertMessage(sql, { tenantId, conversationId: conv, role: "user", content: `Please cancel my order ${marker}`, status: "complete" });
    const runId = newId("run");
    await sql`
      INSERT INTO runs (id, tenant_id, conversation_id, widget_id, user_message_id, status, model_alias, assistant_version, context, started_at, heartbeat_at)
      VALUES (${runId}, ${tenantId}, ${conv}, ${widgetId}, ${q.id}, 'running', 'standard', 1, ${sql.json({ locale: "it" })}, now(), now())`;
    const m = await insertMessage(sql, { tenantId, conversationId: conv, role: "assistant", content: "", status: "streaming", runId });
    await sql`UPDATE runs SET assistant_message_id = ${m.id} WHERE id = ${runId}`;
    const callId = opts.callId ?? "call_tu_cancel_order_0";
    let seq = 0;
    const send = (type: string, data: unknown) => s.bus.append(runId, ++seq, type as never, data as never);
    await send("run.started", { modelAlias: "standard" });
    await send("message.started", { messageId: m.id });
    await send("tool.input_required", { callId, name: "cancel_order", title: "Cancelling your order", kind: "confirmation", input: INPUT, timeoutMs: 120_000 });
    expect(await recordQuestion(sql, runId, callId, bindingOf("cancel_order", INPUT, "action/v1"), 120_000)).toBe(true);
    const state: ParkedState = {
      transcript: [
        { role: "user", content: `Please cancel my order ${marker}` },
        { role: "assistant", content: "Step 1.", toolCalls: [{ id: "tu_cancel_order_0", name: "cancel_order", input: INPUT }] },
        { role: "tool", results: [] },
      ],
      sources: [],
      confirm: false,
      quotesQuery: "cancel my order",
      earlierOnly: 0,
      access: ["public"],
      subject: { id: c!.subject_id, kind: "anonymous", name: null },
      clientTools: null,
      locale: "it",
      extractiveOnly: false,
    };
    const timings = { ...newTimings(), queueMs: 5 };
    await opts.before?.(runId, callId);
    expect(
      await A.park({ runId, tenantId, messageId: m.id, callId, state, total: { inputTokens: 30, outputTokens: 7 }, timings, firstTokenMs: 12, deploymentId: "agent", text: "Step 1.", toolLog: [] }),
    ).toBe(true);
    return { runId, conv, token, callId, subjectId: c!.subject_id, questionId: q.id, messageId: m.id };
  };
  const holding = async (marker: string) => Number((await sql<{ n: string }[]>`SELECT count(*) AS n FROM run_parks WHERE state::text LIKE ${`%${marker}%`}`)[0]!.n);
  const parkOf = async (runId: string) => (await sql`SELECT call_id, state, parked_at FROM run_parks WHERE run_id = ${runId}`)[0] ?? null;
  const approve = (runId: string, callId: string) => answerQuestion(sql, runId, callId, { approved: true, output: null, isError: false });

  beforeAll(async () => {
    sql = createSql(DB!, 8);
    await sql.unsafe("DROP SCHEMA IF EXISTS public CASCADE; CREATE SCHEMA public;");
    await migrate(sql);
    const cfg = loadConfig({
      SECRET_KEY: "test-secret-key-0123456789abcdefghijkl",
      DATABASE_URL: DB,
      LOG_LEVEL: "silent",
      SERVE_WIDGET: "false",
      SERVE_CONSOLE: "false",
      RATE_LIMIT_RUNS_PER_MINUTE: "1000",
    });
    const models = new ModelRegistry({ deployments: [{ id: "extractive", provider: "builtin-extractive" }], aliases: { standard: ["extractive"] } });
    s = createServices(cfg, { sql, log: createLogger("silent"), models });
    await s.bus.listen();
    app = createApp(s);
    A = new RunParking(sql, log, starterA);
    B = new RunParking(sql, log, starterB);
    tenantId = await createTenant(sql, "Parking");
    const k = generateAdminKey();
    await insertAdminKey(sql, tenantId, "test", k.hash, k.prefix);
    adminKey = k.key;
    const assistant = await admin("POST", "/assistants", { name: "Shop" });
    widgetId = (await admin("POST", "/widgets", { assistantId: assistant.id, name: "Shop", allowedOrigins: [ORIGIN] })).widget.id;
  });

  afterAll(async () => {
    if (!sql) return;
    try {
      await s.executor.shutdown(1000);
    } finally {
      await sql.end({ timeout: 5 });
    }
  });

  it("stores only what is kept nowhere else, the run's tokens (counted at once) and the answer so far; the run still runs", async () => {
    const r = await parkedRun("M-store");
    const [run] = await sql`SELECT status, input_tokens, output_tokens, first_token_ms, deployment_id, timings FROM runs WHERE id = ${r.runId}`;
    const park = await parkOf(r.runId);
    expect(park!.call_id).toBe(r.callId);
    expect(Object.keys(park!.state).sort()).toEqual([...PARKED_KEYS].sort());
    expect(run).toMatchObject({ status: "running", input_tokens: 30, output_tokens: 7, first_token_ms: 12, deployment_id: "agent" });
    expect(run!.timings.queueMs).toBe(5);
    const [ledger] = await sql`SELECT sum(input_tokens)::int AS i, sum(output_tokens)::int AS o FROM usage_ledger WHERE tenant_id = ${tenantId}`;
    expect(ledger).toMatchObject({ i: 30, o: 7 });
    expect((await sql`SELECT content, status FROM messages WHERE id = ${r.messageId}`)[0]).toEqual({ content: "Step 1.", status: "streaming" });
    // The reaper's condition: a parked run is not lost, however old its heartbeat; one stopped while parked is.
    const lost = () => sql`SELECT id FROM runs WHERE id = ${r.runId} AND ${sql.unsafe(NOT_PARKED)}`;
    expect(await lost()).toHaveLength(0);
    await sql`UPDATE runs SET status = 'cancelled' WHERE id = ${r.runId}`;
    expect(await lost()).toHaveLength(1);
    await sql`UPDATE runs SET status = 'running' WHERE id = ${r.runId}`;
  });

  it("goes on only once answered, with the run as it started; the claim clears what was parked", async () => {
    const r = await parkedRun("M-answer");
    startedA.length = 0;
    expect(await A.resume(r.runId)).toBe(false);
    expect(await A.resumeDue()).toBe(0);
    expect(startedA).toHaveLength(0);
    expect(await approve(r.runId, r.callId)).toBe("accepted");
    expect(await A.resume(r.runId)).toBe(true);
    const job = startedA[0]!;
    expect(job).toMatchObject({
      runId: r.runId,
      tenantId,
      widgetId,
      conversationId: r.conv,
      access: ["public"],
      subject: { id: r.subjectId, kind: "anonymous", name: null },
      context: { locale: "it" },
      locale: "it",
      extractiveOnly: false,
    });
    expect(job.userMessage.id).toBe(r.questionId);
    expect(job.resume).toMatchObject({
      seq: 3,
      waiting: { callId: r.callId, binding: bindingOf("cancel_order", INPUT, "action/v1") },
      text: "Step 1.",
      toolLog: [],
      total: { inputTokens: 30, outputTokens: 7 },
      firstTokenMs: 12,
      deploymentId: "agent",
      proposal: null,
      handedOff: false,
      callIds: [r.callId],
    });
    expect(job.resume.message.id).toBe(r.messageId);
    expect(job.resume.parked.transcript).toHaveLength(3);
    expect(await holding("M-answer")).toBe(0);
    expect(await parkOf(r.runId)).toBeNull();
    // Claimed once: never again.
    expect(await A.resume(r.runId)).toBe(false);
    expect(await B.resume(r.runId)).toBe(false);
    // The answer is taken once.
    expect(await A.answer(r.runId, job.resume.waiting)).toEqual({ approved: true, output: null, isError: false });
    expect(await A.answer(r.runId, job.resume.waiting)).toBeNull();
  });

  it("two instances that take up the same answer at once: exactly one continues", async () => {
    for (let round = 0; round < 5; round++) {
      const r = await parkedRun(`M-race-${round}`);
      startedA.length = 0;
      startedB.length = 0;
      await approve(r.runId, r.callId);
      const won = await Promise.all(Array.from({ length: 6 }, (_, i) => (i % 2 ? B : A).resume(r.runId)));
      expect(won.filter(Boolean)).toHaveLength(1);
      expect(startedA.length + startedB.length).toBe(1);
    }
  });

  it("only its own question decides: another question of the run, closed, does not continue it", async () => {
    const r = await parkedRun("M-other");
    const b = bindingOf("cancel_order", INPUT, "action/v1");
    expect(await recordQuestion(sql, r.runId, "call_other", b, 60_000)).toBe(true);
    await closeQuestion(sql, r.runId, "call_other");
    expect(await A.resumeDue()).toBe(0);
    expect(await A.resume(r.runId)).toBe(false);
    await approve(r.runId, r.callId);
    expect(await A.resume(r.runId)).toBe(true);
  });

  it("goes on without an answer once its question expires (from the row); a late answer is refused", async () => {
    const r = await parkedRun("M-expiry");
    startedA.length = 0;
    expect(await A.resumeDue()).toBe(0);
    await sql`UPDATE run_inputs SET expires_at = now() - interval '1 second' WHERE run_id = ${r.runId} AND call_id = ${r.callId}`;
    expect(await A.resumeDue()).toBe(1);
    expect(await A.answer(r.runId, startedA[0]!.resume.waiting)).toBeNull();
    expect(await approve(r.runId, r.callId)).toBe("closed");
    expect(await holding("M-expiry")).toBe(0);
  });

  it("a stop continues it at once (to end it as stopped); what was parked is cleared", async () => {
    const r = await parkedRun("M-stop");
    await sql`UPDATE runs SET status = 'cancelled' WHERE id = ${r.runId}`;
    expect(await A.resume(r.runId)).toBe(true);
    expect(await holding("M-stop")).toBe(0);
  });

  it("a run that ends, however it ends, keeps nothing parked", async () => {
    const r = await parkedRun("M-ended");
    // As the reaper ends a run stopped while parked.
    await sql`UPDATE runs SET status = 'cancelled', finished_at = now() WHERE id = ${r.runId}`;
    expect(await holding("M-ended")).toBe(0);
    expect(await parkOf(r.runId)).toBeNull();
  });

  it("a server that stops takes nothing up; the run stays parked for another instance", async () => {
    const r = await parkedRun("M-drain");
    await approve(r.runId, r.callId);
    const stopping = new RunParking(sql, log, { accepting: false, start: () => expect.fail("started while stopping") });
    expect(await stopping.resume(r.runId)).toBe(false);
    expect(await stopping.resumeDue()).toBe(0);
    expect(await holding("M-drain")).toBe(1);
    expect(await B.resume(r.runId)).toBe(true);
  });

  it("an answer or a stop that came while the run was parking continues it once its park is stored", async () => {
    const answered = await parkedRun("M-early", { before: (runId, callId) => approve(runId, callId) });
    expect(startedA.map((j) => j.runId)).toContain(answered.runId);
    expect(await parkOf(answered.runId)).toBeNull();
    const stopped = await parkedRun("M-early-stop", { before: (runId) => sql`UPDATE runs SET status = 'cancelled' WHERE id = ${runId}` });
    expect(startedA.map((j) => j.runId)).toContain(stopped.runId);
    expect(await parkOf(stopped.runId)).toBeNull();
  });

  it("never writes the parked conversation to the log, also when parking or going on fails", async () => {
    logged.length = 0;
    const r = await parkedRun("M-log");
    // Going on fails (its question is gone): logged without the conversation, left to the reaper.
    await approve(r.runId, r.callId);
    await sql`DELETE FROM messages WHERE id = ${r.questionId}`;
    expect(await A.resume(r.runId)).toBe(false);
    expect(logged.join("")).toContain("could not continue a parked run");
    expect(await holding("M-log")).toBe(0);
    // Parking fails (a character the database refuses): the error names no value.
    const p = await parkedRun("M-log-2");
    const [m] = await sql<{ id: string }[]>`SELECT assistant_message_id AS id FROM runs WHERE id = ${p.runId}`;
    const bad = { transcript: [{ role: "user", content: "M-log-3 \u0000" }] } as unknown as ParkedState;
    const err = await A.park({ runId: p.runId, tenantId, messageId: m!.id, callId: p.callId, state: bad, total: { inputTokens: 0, outputTokens: 0 }, timings: newTimings(), firstTokenMs: null, deploymentId: null, text: "", toolLog: [] }).catch((e: unknown) => e as Error);
    expect(err).toBeInstanceOf(Error);
    expect(`${(err as Error).message} ${JSON.stringify(err)} ${String((err as Error).cause ?? "")}`).not.toContain("M-log-3");
    expect(logged.join("")).not.toMatch(/M-log/);
  });

  it("goes with the conversation however it is deleted: by the visitor, the team, an erasure, retention", async () => {
    const byVisitor = await parkedRun("M-del-visitor");
    expect((await req("DELETE", `/v1/conversations/${byVisitor.conv}`, { token: byVisitor.token })).status).toBe(204);
    expect(await holding("M-del-visitor")).toBe(0);

    const byTeam = await parkedRun("M-del-team");
    await admin("DELETE", `/conversations/${byTeam.conv}`);
    expect(await holding("M-del-team")).toBe(0);

    const erased = await parkedRun("M-del-subject");
    await admin("DELETE", `/subjects/${encodeURIComponent(erased.subjectId)}`);
    expect(await holding("M-del-subject")).toBe(0);

    const old = await parkedRun("M-del-retention");
    await sql`UPDATE conversations SET updated_at = now() - interval '400 days' WHERE id = ${old.conv}`;
    await purgeExpired(sql, 30);
    expect(await holding("M-del-retention")).toBe(0);
  });

  it("the export of a conversation has the answer a parked run wrote so far", async () => {
    const r = await parkedRun("M-export");
    const res = await req("GET", `/v1/admin/conversations/export?subjectId=${encodeURIComponent(r.subjectId)}`, { token: adminKey, admin: true });
    const line = JSON.parse((await res.text()).trim().split("\n")[0]!);
    expect(line.messages.map((m: { role: string; content: string; status: string }) => [m.role, m.content, m.status])).toEqual([
      ["user", "Please cancel my order M-export", "complete"],
      ["assistant", "Step 1.", "streaming"],
    ]);
  });

  it("goes with the organization", async () => {
    await parkedRun("M-del-tenant");
    await sql`UPDATE tenants SET status = 'suspended' WHERE id = ${tenantId}`;
    expect(await deleteTenant(sql, tenantId)).toBe("deleted");
    expect(await holding("M-del-tenant")).toBe(0);
    expect(Number((await sql`SELECT count(*) AS n FROM run_parks`)[0]!.n)).toBe(0);
  });
});
