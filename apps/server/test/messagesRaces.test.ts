/**
 * No message lost or doubled when two things happen at the same moment, on a real database with real concurrency:
 * a question and a take-over, a message to a person and a hand-back, two events of one conversation, and the stored
 * answer against a take-over. Each race is forced with a lock held from a second connection (or a pause before a
 * route's transaction), so it happens every time. Needs TEST_DATABASE_URL (the schema is dropped and recreated).
 */
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { generateAdminKey } from "../src/auth/adminKey.js";
import { loadConfig } from "../src/config.js";
import { createSql, type Sql } from "../src/db/pool.js";
import { migrate } from "../src/db/migrate.js";
import { createTenant, insertAdminKey, insertMessage, toMessage } from "../src/db/store.js";
import { createApp } from "../src/http/app.js";
import type { Services } from "../src/http/env.js";
import { createLogger } from "../src/lib/log.js";
import { ModelRegistry } from "../src/models/registry.js";
import type { ChatChunk, ChatModel, ChatRequest } from "../src/models/types.js";
import { answerStillWanted } from "../src/runs/handoff.js";
import { createServices } from "../src/services.js";

const DB = process.env.TEST_DATABASE_URL;
const ORIGIN = "https://comune.example.org";

/** Answers after `delayMs` (stopped by the run's abort), so a run that is not stopped completes its answer. */
class SlowModel implements ChatModel {
  readonly id = "slow";
  readonly provider = "test";
  readonly model = "slow";
  delayMs = 800;
  /** The questions it was asked, when it started on each. */
  asked: string[] = [];
  available() {
    return true;
  }
  async *stream(req: ChatRequest): AsyncIterable<ChatChunk> {
    this.asked.push(req.question);
    await new Promise<void>((ok, fail) => {
      const t = setTimeout(ok, this.delayMs);
      req.signal.addEventListener("abort", () => {
        clearTimeout(t);
        fail(req.signal.reason);
      });
    });
    yield { type: "text", text: `AI: ${req.question}` };
    yield { type: "usage", inputTokens: 1, outputTokens: 1 };
  }
}

/** Read SSE frames until `until` holds or the time runs out. */
async function readEvents(res: Response, until: (events: { id: string | null; event: string; data: unknown }[]) => boolean, ms = 6000) {
  const reader = res.body!.pipeThrough(new TextDecoderStream()).getReader();
  const events: { id: string | null; event: string; data: unknown }[] = [];
  let buf = "";
  const deadline = Date.now() + ms;
  try {
    while (Date.now() < deadline && !until(events)) {
      const r = await Promise.race([reader.read(), new Promise<null>((ok) => setTimeout(() => ok(null), deadline - Date.now()))]);
      if (!r || r.done) break;
      buf += r.value;
      let i: number;
      while ((i = buf.indexOf("\n\n")) >= 0) {
        const block = buf.slice(0, i);
        buf = buf.slice(i + 2);
        const get = (f: string) => block.split("\n").find((l) => l.startsWith(`${f}:`))?.slice(f.length + 1).trim() ?? null;
        const data = get("data");
        if (get("event")) events.push({ id: get("id"), event: get("event")!, data: data ? JSON.parse(data) : null });
      }
    }
  } finally {
    await reader.cancel().catch(() => {});
  }
  return events;
}

const sleep = (ms: number) => new Promise((ok) => setTimeout(ok, ms));

describe.skipIf(!DB)("messages at the same moment (postgres)", () => {
  let sql: Sql;
  /** A second connection, for the locks that hold a race open. */
  let other: Sql;
  let s: Services;
  let app: ReturnType<typeof createApp>;
  let adminKey: string;
  let widgetId: string;
  let token: string;
  const model = new SlowModel();

  const req = (method: string, path: string, opts: { token?: string; body?: unknown } = {}) =>
    app.request(path, {
      method,
      headers: {
        origin: ORIGIN,
        ...(opts.token ? { authorization: `Bearer ${opts.token}` } : {}),
        ...(opts.body !== undefined ? { "content-type": "application/json" } : {}),
      },
      body: opts.body !== undefined ? JSON.stringify(opts.body) : undefined,
    });
  const json = async (res: Response | Promise<Response>, status?: number) => {
    const r = await res;
    const text = await r.text();
    if (status !== undefined) expect(r.status, text).toBe(status);
    return text ? JSON.parse(text) : null;
  };
  const admin = (method: string, path: string, body?: unknown) => req(method, `/v1/admin${path}`, { token: adminKey, body });
  const newConversation = async (): Promise<string> => (await json(req("POST", "/v1/conversations", { token, body: {} }), 201)).id;

  /** Until `check` holds, for up to `ms`. */
  async function until(check: () => Promise<boolean>, ms = 5000): Promise<void> {
    const deadline = Date.now() + ms;
    while (!(await check())) {
      if (Date.now() > deadline) throw new Error("timed out");
      await sleep(10);
    }
  }
  /** A statement of the app that waits for a lock (pg_stat_activity), its text matching `like`. */
  const waitingOn = (like: string) => async () =>
    (await sql<{ n: number }[]>`
      SELECT count(*)::int AS n FROM pg_stat_activity
      WHERE datname = current_database() AND wait_event_type = 'Lock' AND query LIKE ${like}`)[0]!.n > 0;

  /** Holds `statement`'s row locks on the second connection until release() is called. */
  function hold(statement: (tx: import("postgres").TransactionSql<{}>) => Promise<unknown>) {
    let release!: () => void;
    const released = new Promise<void>((ok) => (release = ok));
    let held!: () => void;
    const holding = new Promise<void>((ok) => (held = ok));
    const done = other.begin(async (tx) => {
      await statement(tx);
      held();
      await released;
    });
    return { holding, release: async () => (release(), await done) };
  }

  /** Until no answer of the conversation is in progress. */
  async function settled(conv: string): Promise<void> {
    await until(async () => (await sql`SELECT 1 FROM runs WHERE conversation_id = ${conv} AND status IN ('queued', 'running')`).length === 0, 10_000);
    // A run stopped meanwhile records how it ended.
    await sleep(200);
  }

  beforeAll(async () => {
    sql = createSql(DB!, 8);
    other = createSql(DB!, 2);
    await sql.unsafe("DROP SCHEMA IF EXISTS public CASCADE; CREATE SCHEMA public;");
    await migrate(sql);
    const cfg = loadConfig({ SECRET_KEY: "test-secret-key-0123456789abcdefghijkl", DATABASE_URL: DB, LOG_LEVEL: "silent", SERVE_WIDGET: "false", SERVE_CONSOLE: "false" });
    const models = new ModelRegistry({ deployments: [], aliases: { standard: [] } });
    models.register(model, ["standard"]);
    s = createServices(cfg, { sql, log: createLogger("silent"), models });
    await s.bus.listen();
    app = createApp(s);
    const tenantId = await createTenant(sql, "Comune di esempio");
    const k = generateAdminKey();
    await insertAdminKey(sql, tenantId, "inbox", k.hash, k.prefix);
    adminKey = k.key;
    const a = await json(admin("POST", "/assistants", { name: "Sportello", handoff: { enabled: true, message: "Un operatore ti risponderà.", url: null, label: null }, followUps: false, queryRewrite: false }));
    const w = await json(admin("POST", "/widgets", { assistantId: a.id, name: "Sito", allowedOrigins: [ORIGIN] }));
    widgetId = w.widget.id;
    // No greeting on taking over: these tests count the messages people write.
    await json(admin("PUT", "/saved-replies/greeting", { enabled: false }));
    token = (await json(req("POST", "/v1/sessions", { body: { widgetId, anonymousId: "races-test-abcdefghijklmnop" } }), 201)).token;
  });

  afterAll(async () => {
    if (!sql) return;
    try {
      await s?.executor.shutdown(1000);
    } finally {
      await other?.end({ timeout: 5 });
      await sql.end({ timeout: 5 });
    }
  });

  it("a question asked while a person takes the conversation over gets no answer from the assistant: it is stopped, or it goes to the person", async () => {
    const conv = await newConversation();
    // The question's transaction stops at the widget's row (after it read the conversation's mode) until released.
    const widget = hold((tx) => tx`SELECT 1 FROM widgets WHERE id = ${widgetId} FOR UPDATE`);
    await widget.holding;
    const asked = req("POST", `/v1/conversations/${conv}/runs`, { token, body: { content: "Quanto costa la carta d'identità?" } });
    await until(waitingOn("%paused_at FROM widgets%FOR SHARE%"));
    const taken = admin("POST", `/conversations/${conv}/assign`, {});
    // The take-over either went through at once or waits for the question's lock on the conversation.
    await Promise.race([taken, until(waitingOn("%FROM conversations WHERE tenant_id%FOR UPDATE%"))]);
    await widget.release();
    const question = await asked;
    expect((await taken).status).toBe(200);
    await settled(conv);

    const [c] = await sql<{ mode: string }[]>`SELECT mode FROM conversations WHERE id = ${conv}`;
    expect(c!.mode).toBe("human");
    // No answer of the assistant in a conversation a person holds.
    const answers = await sql`SELECT content FROM messages WHERE conversation_id = ${conv} AND role = 'assistant' AND author_name IS NULL AND status = 'complete'`;
    expect(answers).toEqual([]);
    // Nothing lost: refused as for a person (the widget then sends it to them), or stored with its run stopped.
    if (question.status === 409) {
      expect((await question.json()).error.details).toMatchObject({ reason: "human_mode", mode: "human" });
    } else {
      expect(question.status).toBe(202);
      const created = await question.json();
      const [run] = await sql<{ status: string }[]>`SELECT status FROM runs WHERE id = ${created.run.id}`;
      expect(run!.status).toBe("cancelled");
      const asks = await sql`SELECT 1 FROM messages WHERE conversation_id = ${conv} AND role = 'user' AND content = ${"Quanto costa la carta d'identità?"}`;
      expect(asks.length).toBe(1);
    }
  });

  it("a question asked just before a take-over is stopped by it; one asked just after goes to the person", async () => {
    // Before: the run is stored, then the take-over stops it in its own transaction.
    const conv = await newConversation();
    const first = await json(req("POST", `/v1/conversations/${conv}/runs`, { token, body: { content: "Orari dell'anagrafe?" } }), 202);
    expect((await admin("POST", `/conversations/${conv}/assign`, {})).status).toBe(200);
    await settled(conv);
    const [stopped] = await sql<{ status: string }[]>`SELECT status, error_code, deployment_id, started_at, finished_at FROM runs WHERE id = ${first.run.id}`;
    expect(stopped!.status, JSON.stringify(stopped)).toBe("cancelled");
    expect(await sql`SELECT 1 FROM messages WHERE conversation_id = ${conv} AND role = 'assistant' AND author_name IS NULL AND status = 'complete'`).toEqual([]);
    // After: 409 for a person, nothing stored as a question.
    const after = await req("POST", `/v1/conversations/${conv}/runs`, { token, body: { content: "E il sabato?" } });
    expect(after.status).toBe(409);
    expect((await after.json()).error.details).toMatchObject({ reason: "human_mode" });
  });

  it("a take-over while the assistant is already writing its answer stops it: no answer is stored", async () => {
    const conv = await newConversation();
    const first = await json(req("POST", `/v1/conversations/${conv}/runs`, { token, body: { content: "Come rinnovo il passaporto?" } }), 202);
    await until(async () => model.asked.includes("Come rinnovo il passaporto?"));
    expect((await admin("POST", `/conversations/${conv}/assign`, {})).status).toBe(200);
    await settled(conv);
    expect((await sql<{ status: string }[]>`SELECT status FROM runs WHERE id = ${first.run.id}`)[0]!.status).toBe("cancelled");
    expect(await sql`SELECT 1 FROM messages WHERE conversation_id = ${conv} AND role = 'assistant' AND author_name IS NULL AND status = 'complete'`).toEqual([]);
  });

  it("two questions sent at once with one idempotency key: the same question is one run, another question is refused", async () => {
    const conv = await newConversation();
    const key = "s3-same-key-0001";
    const send = (content: string) => req("POST", `/v1/conversations/${conv}/runs`, { token, body: { content, idempotencyKey: key } });
    const [a, b] = await Promise.all([send("Serve la marca da bollo?"), send("Serve la marca da bollo?")]);
    expect([a.status, b.status]).toEqual([202, 202]);
    const [ra, rb] = [await a.json(), await b.json()];
    expect(ra.run.id).toBe(rb.run.id);
    // The same key with another question, at once with the same key's question: one stored, the other refused.
    const conv2 = await newConversation();
    const send2 = (content: string) => req("POST", `/v1/conversations/${conv2}/runs`, { token, body: { content, idempotencyKey: key } });
    const both = await Promise.all([send2("Quanto costa?"), send2("Dove si trova l'ufficio?")]);
    expect(both.map((r) => r.status).sort()).toEqual([202, 409]);
    const refused = both.find((r) => r.status === 409)!;
    expect((await refused.json()).error.details).toEqual({ reason: "idempotency_key_reused" });
    const questions = await sql<{ content: string }[]>`SELECT content FROM messages WHERE conversation_id = ${conv2} AND role = 'user'`;
    expect(questions.length).toBe(1);
    await settled(conv);
    await settled(conv2);
  });

  it("a message to a person sent while they hand the conversation back is refused, not stored where nobody reads it", async () => {
    const conv = await newConversation();
    expect((await admin("POST", `/conversations/${conv}/assign`, {})).status).toBe(200);
    // The message's route read «human» and waits at its limit, before its transaction, while the person hands it back.
    let reached!: () => void;
    const atLimit = new Promise<void>((ok) => (reached = ok));
    let go!: () => void;
    const gate = new Promise<void>((ok) => (go = ok));
    const hit = s.limiter.hit.bind(s.limiter);
    s.limiter.hit = async (key, ...rest) => {
      if (key.startsWith("msg:sub:")) {
        reached();
        await gate;
      }
      return hit(key, ...rest);
    };
    try {
      const sent = req("POST", `/v1/conversations/${conv}/messages`, { token, body: { content: "Grazie, aspetto" } });
      await atLimit;
      expect((await admin("POST", `/conversations/${conv}/release`, { resolve: false })).status).toBe(200);
      go();
      const res = await sent;
      expect(res.status).toBe(409);
      expect((await res.json()).error.details).toMatchObject({ reason: "assistant_mode", mode: "assistant" });
    } finally {
      s.limiter.hit = hit;
    }
    expect(await sql`SELECT 1 FROM messages WHERE conversation_id = ${conv} AND content = ${"Grazie, aspetto"}`).toEqual([]);
  });

  it("a follower of a conversation never skips an event that was still being stored when a later one was", async () => {
    const conv = await newConversation();
    const tenantId = (await sql<{ tenant_id: string }[]>`SELECT tenant_id FROM conversations WHERE id = ${conv}`)[0]!.tenant_id;
    // One event's statement takes a second after it got its id, before it commits.
    await sql.unsafe(`
      CREATE OR REPLACE FUNCTION s3_slow_event() RETURNS trigger LANGUAGE plpgsql AS $$
      BEGIN PERFORM pg_sleep(1); RETURN NULL; END $$;
      DROP TRIGGER IF EXISTS s3_slow_event ON conversation_events;
      CREATE TRIGGER s3_slow_event AFTER INSERT ON conversation_events FOR EACH ROW
        WHEN (NEW.data->'message'->>'content' = 'prima') EXECUTE FUNCTION s3_slow_event();`);
    try {
      const said = async (content: string) =>
        toMessage(await insertMessage(sql, { tenantId, conversationId: conv, role: "assistant", content, status: "complete", authorName: "Anna" }));
      const prima = await said("prima");
      const seconda = await said("seconda");
      const follow = await req("GET", `/v1/conversations/${conv}/events`, { token });
      expect(follow.status).toBe(200);
      const events = readEvents(follow, (e) => e.filter((x) => x.event === "message.created").length >= 2);
      await sleep(100);
      const slow = s.bus.appendConversation(conv, "message.created", { message: prima });
      await until(async () => (await sql`SELECT 1 FROM pg_stat_activity WHERE wait_event = 'PgSleep' AND datname = current_database()`).length > 0);
      await s.bus.appendConversation(conv, "message.created", { message: seconda });
      await slow;
      const got = (await events).filter((x) => x.event === "message.created").map((x) => (x.data as { data: { message: { content: string } } }).data.message.content);
      expect(got).toEqual(["prima", "seconda"]);
    } finally {
      await sql.unsafe("DROP TRIGGER IF EXISTS s3_slow_event ON conversation_events; DROP FUNCTION IF EXISTS s3_slow_event();");
    }
  });

  it("an event written in a take-over's transaction is delivered with it, never when it rolls back", async () => {
    const conv = await newConversation();
    const follow = await req("GET", `/v1/conversations/${conv}/events`, { token });
    const events = readEvents(follow, (e) => e.length >= 1, 3000);
    await sleep(100);
    const fail = sql.begin(async (tx) => {
      await s.bus.appendConversation(conv, "conversation.updated", { conversation: { id: conv } as never }, tx);
      throw new Error("rolled back");
    });
    await expect(fail).rejects.toThrow("rolled back");
    expect(await events).toEqual([]);
    expect(await sql`SELECT 1 FROM conversation_events WHERE conversation_id = ${conv}`).toEqual([]);
  });

  it("the stored answer and a take-over: the answer may be stored only while the run still runs in a conversation the assistant holds", async () => {
    const conv = await newConversation();
    const tenantId = (await sql<{ tenant_id: string }[]>`SELECT tenant_id FROM conversations WHERE id = ${conv}`)[0]!.tenant_id;
    const q = await insertMessage(sql, { tenantId, conversationId: conv, role: "user", content: "Dove si paga la TARI?", status: "complete" });
    const runId = `run_s3wanted${Date.now()}`;
    await sql`INSERT INTO runs (id, tenant_id, conversation_id, widget_id, user_message_id, status, model_alias, assistant_version)
      VALUES (${runId}, ${tenantId}, ${conv}, ${widgetId}, ${q.id}, 'running', 'standard', 1)`;
    expect(await sql.begin((tx) => answerStillWanted(tx, conv, runId))).toBe(true);
    // While the answer's transaction holds it, a take-over waits; once it commits, the take-over stops the run.
    let stored!: () => void;
    const storing = new Promise<void>((ok) => (stored = ok));
    let wanted: boolean | null = null;
    const answer = sql.begin(async (tx) => {
      wanted = await answerStillWanted(tx, conv, runId);
      await storing;
    });
    await until(async () => wanted !== null);
    const taken = admin("POST", `/conversations/${conv}/assign`, {});
    await until(waitingOn("%FROM conversations WHERE tenant_id%FOR UPDATE%"));
    stored();
    await answer;
    expect(wanted).toBe(true);
    expect((await taken).status).toBe(200);
    expect((await sql<{ status: string }[]>`SELECT status FROM runs WHERE id = ${runId}`)[0]!.status).toBe("cancelled");
    // After the take-over: not any more.
    expect(await sql.begin((tx) => answerStillWanted(tx, conv, runId))).toBe(false);
    // A run that runs, in a conversation a person holds (a take-over by an older server): no either.
    await sql`UPDATE runs SET status = 'running' WHERE id = ${runId}`;
    expect(await sql.begin((tx) => answerStillWanted(tx, conv, runId))).toBe(false);
  });
});
