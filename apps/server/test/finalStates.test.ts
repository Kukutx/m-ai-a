/**
 * Migration 107: a final state never turns back into a waiting or running one, whatever query writes the row. Tried for
 * each state of each table with one; then the migration itself (rows in an odd state, run twice, beside a server still
 * running), and a channel's sending pass that marks a text failed after another pass sent it, as 1.0.55 does by the
 * text's id alone, or sends one another pass marked as not delivered or withdrawn: sent always wins. Needs TEST_DATABASE_URL (the schema is dropped and recreated); skipped otherwise.
 */
import { createHmac } from "node:crypto";
import { copyFileSync, mkdtempSync, readdirSync, readFileSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import postgres from "postgres";
import { afterAll, beforeAll, describe, expect, it, vi } from "vitest";
import { generateAdminKey } from "../src/auth/adminKey.js";
import type { SendResult } from "../src/channels/adapter.js";
import { adapterOf } from "../src/channels/adapters/index.js";
import { simulatorLog } from "../src/channels/adapters/simulator.js";
import { loadConfig } from "../src/config.js";
import { MIGRATIONS_DIR, migrate } from "../src/db/migrate.js";
import { createSql, type Sql } from "../src/db/pool.js";
import { createTenant, insertAdminKey } from "../src/db/store.js";
import { createApp } from "../src/http/app.js";
import type { Services } from "../src/http/env.js";
import { createLogger } from "../src/lib/log.js";
import { ModelRegistry } from "../src/models/registry.js";
import type { ChatChunk, ChatModel } from "../src/models/types.js";
import { createServices } from "../src/services.js";

const DB = process.env.TEST_DATABASE_URL;
const ADDED = "107_final_states.sql";
/** The migrations that came after it: they apply on top, and are no part of what is tried here. */
const LATER = readdirSync(MIGRATIONS_DIR).filter((f) => f.endsWith(".sql") && f > ADDED).sort();
const sleep = (ms: number) => new Promise((r) => setTimeout(r, ms));

/**
 * The tables whose state has final values, with the row seeded for them. `open`: the other values, which may follow
 * each other and become final (a channel text that failed may be sent again). `keeps`: the update is left out without
 * an error (the migration says why); the others refuse it.
 */
const FINAL: Record<string, { col: string; row: string; final: string[]; open: string[]; keeps?: true }> = {
  runs: { col: "status", row: "run", final: ["completed", "failed", "cancelled"], open: ["queued", "running"] },
  messages: { col: "status", row: "answer", final: ["complete", "failed", "cancelled"], open: ["streaming"] },
  eval_runs: { col: "status", row: "evrun", final: ["completed", "failed", "cancelled"], open: ["queued", "running"] },
  jobs: { col: "status", row: "job", final: ["succeeded", "failed"], open: ["queued", "running"] },
  topic_reports: { col: "status", row: "topics", final: ["completed", "failed"], open: ["queued", "running"] },
  channel_outbound: { col: "state", row: "out", final: ["sent", "cancelled"], open: ["waiting", "failed", "kept"], keeps: true },
  channel_inbound: { col: "state", row: "in", final: ["asked", "posted", "late", "told", "paused", "dropped"], open: ["waiting", "held"] },
};
/** State columns 107 leaves out: a source syncs again; a support grant is changed under its row's lock, its state checked first. */
const LEFT_OUT = ["knowledge_sources.status", "support_grants.status"];

async function seed(sql: Sql): Promise<void> {
  await sql`INSERT INTO tenants (id, name) VALUES ('t', 'Organization')`;
  await sql`INSERT INTO assistants (id, tenant_id, name, greeting) VALUES ('asst', 't', 'Assistant', 'Hello')`;
  await sql`INSERT INTO widgets (id, tenant_id, assistant_id, name, theme, features, identity_secret) VALUES ('wid', 't', 'asst', 'Site', '{}', '{}', 'secret-0123456789abcdef')`;
  await sql`INSERT INTO conversations (id, tenant_id, assistant_id, widget_id, subject_id, subject_kind) VALUES ('conv', 't', 'asst', 'wid', 'visitor', 'anonymous')`;
  await sql`INSERT INTO messages (id, tenant_id, conversation_id, role, content, status) VALUES ('question', 't', 'conv', 'user', 'A question', 'complete'), ('answer', 't', 'conv', 'assistant', '', 'streaming')`;
  await sql`INSERT INTO runs (id, tenant_id, conversation_id, widget_id, user_message_id, status, model_alias, assistant_version) VALUES ('run', 't', 'conv', 'wid', 'question', 'running', 'default', 1)`;
  await sql`INSERT INTO channel_threads (id, tenant_id, widget_id, address) VALUES ('thr', 't', 'wid', '+390000000')`;
  await sql`INSERT INTO channel_inbound (id, tenant_id, widget_id, thread_id, provider_message_id, kind, sent_at) VALUES ('in', 't', 'wid', 'thr', 'pm', 'text', now())`;
  await sql`INSERT INTO channel_outbound (id, tenant_id, widget_id, thread_id, conversation_id, source, kind, text) VALUES ('out', 't', 'wid', 'thr', 'conv', 'msg:1', 'text', 'An answer')`;
  await sql`INSERT INTO eval_suites (id, tenant_id, assistant_id, name) VALUES ('suite', 't', 'asst', 'Suite')`;
  await sql`INSERT INTO eval_runs (id, tenant_id, suite_id, assistant_id, assistant_version) VALUES ('evrun', 't', 'suite', 'asst', 1)`;
  await sql`INSERT INTO jobs (id, tenant_id, type, payload) VALUES ('job', 't', 'ingest_source', '{}')`;
  await sql`INSERT INTO topic_reports (id, tenant_id, days, period_from, period_to, trigger) VALUES ('topics', 't', 7, now() - interval '7 days', now(), 'manual')`;
}

const refused = async (p: Promise<unknown>) => {
  try {
    await p;
    return null;
  } catch (err) {
    return err as { code?: string };
  }
};

describe.skipIf(!DB)("a final state never turns back (postgres)", () => {
  let sql: Sql;
  const notices: string[] = [];

  beforeAll(async () => {
    sql = postgres(DB!, { max: 1, onnotice: (n) => void notices.push(`${n.severity}: ${n.message}`) }) as unknown as Sql;
    await sql.unsafe("DROP SCHEMA IF EXISTS public CASCADE; CREATE SCHEMA public;");
    await migrate(sql);
    await seed(sql);
  });

  afterAll(async () => {
    await sql?.end({ timeout: 5 });
  });

  it("is checked on every state column of an organization's table that has final values, and only on those", async () => {
    const columns = await sql<{ c: string }[]>`
      SELECT c.table_name || '.' || c.column_name AS c FROM information_schema.columns c
      WHERE c.table_schema = 'public' AND c.column_name IN ('status', 'state') AND c.data_type = 'text'
        AND EXISTS (SELECT 1 FROM information_schema.columns t WHERE t.table_schema = 'public' AND t.table_name = c.table_name AND t.column_name = 'tenant_id')`;
    expect(columns.map((r) => r.c).sort()).toEqual([...Object.entries(FINAL).map(([t, f]) => `${t}.${f.col}`), ...LEFT_OUT].sort());
    const triggers = await sql<{ t: string }[]>`SELECT tgrelid::regclass::text AS t FROM pg_trigger WHERE NOT tgisinternal AND tgname LIKE '%\\_final'`;
    expect(triggers.map((r) => r.t).sort()).toEqual(Object.keys(FINAL).sort());
    // Each state a CHECK allows is in the lists, final or open.
    for (const [table, f] of Object.entries(FINAL)) {
      const [check] = await sql<{ d: string | null }[]>`
        SELECT string_agg(pg_get_constraintdef(oid), ' ') AS d FROM pg_constraint WHERE conrelid = ${table}::regclass AND contype = 'c' AND pg_get_constraintdef(oid) LIKE ${`%(${f.col} = ANY%`}`;
      const allowed = [...(check?.d ?? "").matchAll(/'([a-z_]+)'::text/g)].map((m) => m[1]);
      if (allowed.length) expect([...f.final, ...f.open].sort(), table).toEqual([...allowed].sort());
    }
  });

  for (const [table, f] of Object.entries(FINAL)) {
    it(`${table}: a final ${f.col} ${f.keeps ? "stays, without an error" : "is refused an open one"}; final to final, open to anything and other columns stay free`, { timeout: 120_000 }, async () => {
      const set = (value: string) => sql.unsafe(`UPDATE ${table} SET ${f.col} = $1 WHERE id = $2 RETURNING ${f.col} AS v`, [value, f.row]);
      const now = async () => (await sql.unsafe(`SELECT ${f.col} AS v FROM ${table} WHERE id = $1`, [f.row]))[0]!.v as string;
      // Puts the row in a state with its triggers off, as a test's own starting point.
      const start = (value: string) =>
        sql.begin(async (tx) => {
          await tx`SET LOCAL session_replication_role = replica`;
          await tx.unsafe(`UPDATE ${table} SET ${f.col} = $1 WHERE id = $2`, [value, f.row]);
        });
      for (const from of f.open) {
        for (const to of [...f.open, ...f.final]) {
          await start(from);
          expect(await set(to), `${from} -> ${to}`).toEqual([{ v: to }]);
        }
      }
      for (const from of f.final) {
        for (const to of f.open) {
          await start(from);
          notices.length = 0;
          if (f.keeps) {
            // As if the statement's WHERE had not matched, and said in the database's log.
            expect(await set(to), `${from} -> ${to}`).toEqual([]);
            expect(notices).toEqual([`WARNING: ${table} ${f.row}: ${f.col} ${from} is final and stays, not changed to ${to}`]);
          } else {
            expect(await refused(set(to)), `${from} -> ${to}`).toMatchObject({
              code: "23514",
              table_name: table,
              column_name: f.col,
              constraint_name: `${table}_${f.col}_final`,
              message: `${table} ${f.row}: ${f.col} ${from} is final and cannot become ${to}`,
            });
          }
          expect(await now(), `${from} -> ${to}`).toBe(from);
        }
        for (const to of f.final) {
          await start(from);
          expect(await set(to), `${from} -> ${to}`).toEqual([{ v: to }]);
        }
        await start(from);
        // The same value written again, and any other column.
        expect((await sql.unsafe(`UPDATE ${table} SET ${f.col} = ${f.col} WHERE id = $1`, [f.row])).count).toBe(1);
        expect((await sql.unsafe(`UPDATE ${table} SET created_at = now() WHERE id = $1`, [f.row])).count).toBe(1);
      }
    });
  }

  it("a text sent meanwhile keeps all it had when it is marked failed by its id alone, as 1.0.55 writes it", async () => {
    await sql`INSERT INTO channel_outbound (id, tenant_id, widget_id, thread_id, source, kind, text, state, sent_at, provider_message_id, attempts) VALUES ('out2', 't', 'wid', 'thr', 'msg:2', 'text', 'Sent', 'sent', now(), 'pm2', 1)`;
    await sql`UPDATE channel_outbound SET state = 'failed', attempts = ${5}, error = ${"HTTP 500"} WHERE id = 'out2'`;
    expect(await sql`SELECT state, attempts, error, provider_message_id FROM channel_outbound WHERE id = 'out2'`).toEqual([{ state: "sent", attempts: 1, error: null, provider_message_id: "pm2" }]);
  });

  for (const was of ["failed", "cancelled"]) {
    it(`${was} -> sent is written, with all that goes with it: the provider took the text`, async () => {
      const id = `out-${was}`;
      await sql`INSERT INTO channel_outbound (id, tenant_id, widget_id, thread_id, source, kind, text, state, error, attempts) VALUES (${id}, 't', 'wid', 'thr', ${`msg:${was}`}, 'text', 'Taken', ${was}, 'HTTP 500', 1)`;
      notices.length = 0;
      await sql`UPDATE channel_outbound SET state = 'sent', sent_at = now(), provider_message_id = ${"pm3"}, attempts = attempts + 1, error = NULL WHERE id = ${id}`;
      expect(await sql`SELECT state, attempts, error, provider_message_id, sent_at IS NOT NULL AS at FROM channel_outbound WHERE id = ${id}`).toEqual([{ state: "sent", attempts: 2, error: null, provider_message_id: "pm3", at: true }]);
      expect(notices).toEqual([]);
    });
  }
});

describe.skipIf(!DB)("migration 107 on a database in use (postgres)", () => {
  let sql: Sql;
  let other: Sql;
  /** Folders with the migrations before 107, and with those up to it. */
  let before: string;
  let upTo: string;

  beforeAll(() => {
    sql = createSql(DB!, 1);
    other = createSql(DB!, 1);
    const folder = (some: (f: string) => boolean) => {
      const dir = mkdtempSync(join(tmpdir(), "m-ai-a-107-"));
      for (const f of readdirSync(MIGRATIONS_DIR).filter((f) => f.endsWith(".sql") && some(f))) copyFileSync(join(MIGRATIONS_DIR, f), join(dir, f));
      return dir;
    };
    before = folder((f) => f < ADDED);
    upTo = folder((f) => f <= ADDED);
  });

  afterAll(async () => {
    await other?.end({ timeout: 5 });
    await sql?.end({ timeout: 5 });
    for (const dir of [before, upTo]) if (dir) rmSync(dir, { recursive: true, force: true });
  });

  /** The schema before 107, with a row in each table. */
  const fresh = async () => {
    await sql.unsafe("DROP SCHEMA IF EXISTS public CASCADE; CREATE SCHEMA public;");
    await migrate(sql, before);
    await seed(sql);
  };
  const triggers = () => sql`SELECT tgname, pg_get_triggerdef(oid) AS def FROM pg_trigger WHERE NOT tgisinternal AND tgname LIKE '%\\_final' ORDER BY 1`;

  it("leaves rows in an odd state as they are, and they can still be ended; it runs twice", async () => {
    await fresh();
    // Final with no end time, ended but still open, and a state no version writes (this column has no CHECK).
    await sql`UPDATE runs SET status = 'completed', finished_at = NULL WHERE id = 'run'`;
    await sql`UPDATE eval_runs SET status = 'running', finished_at = now() WHERE id = 'evrun'`;
    await sql`UPDATE jobs SET status = 'succeeded', locked_at = now() WHERE id = 'job'`;
    await sql`UPDATE channel_inbound SET state = 'unknown' WHERE id = 'in'`;
    await sql`UPDATE channel_outbound SET state = 'sent', sent_at = NULL, error = 'HTTP 500' WHERE id = 'out'`;
    const rows = async () => ({
      runs: await sql`SELECT * FROM runs`,
      evals: await sql`SELECT * FROM eval_runs`,
      jobs: await sql`SELECT * FROM jobs`,
      in: await sql`SELECT * FROM channel_inbound`,
      out: await sql`SELECT * FROM channel_outbound`,
    });
    const was = await rows();
    expect(await migrate(sql, upTo)).toEqual([ADDED]);
    expect(await rows()).toEqual(was);
    const once = await triggers();
    expect(once).toHaveLength(7);
    await sql.begin((tx) => tx.unsafe(readFileSync(join(MIGRATIONS_DIR, ADDED), "utf8")));
    expect(await triggers()).toEqual(once);
    expect((await sql`UPDATE eval_runs SET status = 'failed' WHERE id = 'evrun'`).count).toBe(1);
    expect((await sql`UPDATE channel_inbound SET state = 'waiting' WHERE id = 'in'`).count).toBe(1);
    expect((await sql`UPDATE runs SET finished_at = now() WHERE id = 'run'`).count).toBe(1);
    expect(await migrate(sql)).toEqual(LATER);
    expect(await triggers()).toEqual(once);
  });

  it("lets reads go on while it runs; writes wait for its commit", async () => {
    await fresh();
    let release!: () => void;
    const held = new Promise<void>((r) => (release = r));
    let applied!: () => void;
    const isApplied = new Promise<void>((r) => (applied = r));
    const run = sql.begin(async (tx) => {
      await tx.unsafe(readFileSync(join(MIGRATIONS_DIR, ADDED), "utf8"));
      applied();
      await held;
    });
    await isApplied;
    const modes = await other<{ mode: string }[]>`
      SELECT DISTINCT l.mode FROM pg_locks l JOIN pg_class c ON c.oid = l.relation
      WHERE l.locktype = 'relation' AND l.granted AND l.pid <> pg_backend_pid() AND c.relkind = 'r' AND c.relnamespace = 'public'::regnamespace
        AND l.database = (SELECT oid FROM pg_database WHERE datname = current_database())`;
    expect(modes.map((m) => m.mode)).toContain("ShareRowExclusiveLock");
    expect(modes.map((m) => m.mode)).not.toContain("AccessExclusiveLock");
    await other.begin(async (t) => {
      await t`SET LOCAL statement_timeout = '2s'`;
      for (const table of Object.keys(FINAL)) await t.unsafe(`SELECT count(*) FROM ${table}`);
    });
    const write = await other
      .begin(async (t) => {
        await t`SET LOCAL lock_timeout = '300ms'`;
        await t`UPDATE messages SET content = 'x' WHERE id = 'answer'`;
      })
      .catch((e: { code?: string }) => e.code);
    expect(write).toBe("55P03");
    release();
    await run;
  });

  it("lets a transaction of a server still running finish while it waits: a question, and a report with its job", async () => {
    const watch = createSql(DB!, 1);
    const waits = () => watch`SELECT 1 FROM pg_locks WHERE locktype = 'relation' AND NOT granted AND database = (SELECT oid FROM pg_database WHERE datname = current_database())`;
    // Each writes its first table, then its second once the migration waits for the first.
    const pairs: [string, (tx: Sql) => Promise<unknown>, (tx: Sql) => Promise<unknown>][] = [
      [
        "a question (src/runs/ask.ts)",
        (tx) => tx`INSERT INTO messages (id, tenant_id, conversation_id, role, content, status) VALUES ('q2', 't', 'conv', 'user', 'Q', 'complete')`,
        (tx) => tx`INSERT INTO runs (id, tenant_id, conversation_id, widget_id, user_message_id, status, model_alias, assistant_version) VALUES ('run2', 't', 'conv', 'wid', 'q2', 'queued', 'default', 1)`,
      ],
      [
        "a topic report (src/insights/topics.ts)",
        (tx) => tx`INSERT INTO topic_reports (id, tenant_id, days, period_from, period_to, trigger) VALUES ('topics2', 't', 7, now() - interval '7 days', now(), 'schedule')`,
        (tx) => tx`INSERT INTO jobs (id, tenant_id, type, payload) VALUES ('job2', 't', 'analyze_topics', '{}')`,
      ],
    ];
    try {
      for (const [name, first, second] of pairs) {
        await fresh();
        let wrote!: () => void;
        const written = new Promise<void>((r) => (wrote = r));
        let goOn!: () => void;
        const going = new Promise<void>((r) => (goOn = r));
        const running = other
          .begin(async (tx) => {
            await first(tx as unknown as Sql);
            wrote();
            await going;
            await second(tx as unknown as Sql);
          })
          .then(
            () => "committed",
            (e: { code?: string }) => e.code,
          );
        await written;
        const update = migrate(sql, upTo).catch((e: { code?: string }) => e.code);
        for (let i = 0; i < 100 && !(await waits()).length; i++) await sleep(50);
        expect(await waits(), name).toHaveLength(1);
        goOn();
        expect(await running, name).toBe("committed");
        expect(await update, name).toEqual([ADDED]);
      }
    } finally {
      await watch.end({ timeout: 5 });
    }
  });
});

/** Answers with three paragraphs, which a channel of short texts sends as three texts. */
class ThreeParts implements ChatModel {
  readonly id = "script";
  readonly provider = "test";
  readonly model = "script";
  available() {
    return true;
  }
  async *stream(): AsyncIterable<ChatChunk> {
    yield { type: "text", text: ["First part of a long answer, here.", "Second part of a long answer, here.", "Third part of a long answer, here."].join("\n\n") };
    yield { type: "usage", inputTokens: 1, outputTokens: 1 };
  }
}

describe.skipIf(!DB)("a text another pass sent while this one's call to the provider failed (postgres)", () => {
  let sql: Sql;
  let one: Services;
  let two: Services;
  let app: ReturnType<typeof createApp>;
  let adminKey: string;
  let widgetId: string;
  let secret: string;
  let seq = 0;
  const simulator = adapterOf("simulator")!;
  const really = simulator.send;
  const call = async (method: string, path: string, body?: unknown) => {
    const r = await app.request(`/v1/admin${path}`, {
      method,
      headers: { authorization: `Bearer ${adminKey}`, ...(body !== undefined ? { "content-type": "application/json" } : {}) },
      ...(body !== undefined ? { body: JSON.stringify(body) } : {}),
    });
    const text = await r.text();
    return { status: r.status, body: text ? JSON.parse(text) : null };
  };
  const play = (from: string, text: string) => {
    const raw = JSON.stringify({ messages: [{ id: `m${++seq}`, from, text }] });
    return app.request(`/v1/channels/${widgetId}/webhook`, { method: "POST", headers: { "content-type": "application/json", "x-simulator-signature": `sha256=${createHmac("sha256", secret).update(raw).digest("hex")}` }, body: raw });
  };
  const until = async <T>(fn: () => Promise<T | null | undefined | false>, ms: number, what: string): Promise<T> => {
    for (const end = Date.now() + ms; ; await sleep(25)) {
      const v = await fn();
      if (v) return v;
      if (Date.now() > end) throw new Error(`timed out waiting for ${what}`);
    }
  };
  const thread = async (address: string) => (await sql<{ id: string; conversation_id: string }[]>`SELECT id, conversation_id FROM channel_threads WHERE widget_id = ${widgetId} AND address = ${address}`)[0]!;
  /** The answer's texts, in order. */
  const texts = async (address: string) =>
    sql<{ id: string; text: string; state: string; error: string | null }[]>`
      SELECT o.id, o.text, o.state, o.error FROM channel_outbound o JOIN channel_threads t ON t.id = o.thread_id
      WHERE t.widget_id = ${widgetId} AND t.address = ${address} AND o.text LIKE '%part of a long answer%' ORDER BY o.seq`;
  const sentTo = (address: string) => simulatorLog.sent(widgetId).filter((x) => x.address === address && x.text.includes("part of a long answer")).map((x) => x.text.trim().split(" ")[0]);

  const open = async (leaseMs: number) => {
    const cfg = loadConfig({ SECRET_KEY: "test-secret-key-0123456789abcdefghijkl", DATABASE_URL: DB, LOG_LEVEL: "silent", SERVE_WIDGET: "false", SERVE_CONSOLE: "false", OUTBOUND_ALLOW_PRIVATE_NETWORKS: "true", PUBLIC_BASE_URL: "https://assistant.example.com" });
    const models = new ModelRegistry({ deployments: [{ id: "extractive", provider: "builtin-extractive" }], aliases: { standard: ["extractive"], quotes: ["extractive"] } });
    models.register(new ThreeParts(), ["standard"]);
    const s = createServices(cfg, { sql: createSql(DB!, 5), log: createLogger("silent"), models });
    await s.bus.listen();
    s.channels!.start({ timing: { quietMs: 100, batchMaxMs: 500, retryBaseMs: 50, retryMaxMs: 200, leaseMs, sweepMs: 3600_000 } });
    return s;
  };

  beforeAll(async () => {
    sql = createSql(DB!, 3);
    await sql.unsafe("DROP SCHEMA IF EXISTS public CASCADE; CREATE SCHEMA public;");
    await migrate(sql);
    one = await open(1500);
    app = createApp(one);
    const k = generateAdminKey();
    await insertAdminKey(sql, await createTenant(sql, "Org"), "test", k.hash, k.prefix);
    adminKey = k.key;
    const a = await call("POST", "/assistants", { name: "Help", followUps: false, queryRewrite: false });
    const w = await call("POST", "/widgets", { kind: "channel", assistantId: a.body.id, name: "Site", defaultLocale: "en", theme: {} });
    widgetId = w.body.widget.id;
    expect((await call("PUT", `/widgets/${widgetId}/channel`, { provider: "simulator", settings: { markup: "plain", maxText: 50 } })).status).toBe(200);
    secret = (await call("POST", `/widgets/${widgetId}/channel/reveal`)).body.generated.secret;
    expect((await call("POST", `/widgets/${widgetId}/resume`)).status).toBe(200);
  });

  afterAll(async () => {
    simulator.send = really;
    for (const s of [one, two]) {
      if (!s) continue;
      await s.channels?.stop(1000);
      await s.executor.shutdown(1000);
      await s.bus.close();
      await s.sql.end({ timeout: 5 });
    }
    await sql?.end({ timeout: 5 });
  });

  /**
   * The next call for the answer's first text does `meanwhile`, then says it was not taken, for good, or takes it. Returns
   * how it went: `then` once done (an error of `meanwhile` would count as a failure to try again, and send the text after all).
   */
  const onFirst = (address: string, then: "refused" | "taken", meanwhile: () => Promise<unknown>) => {
    let went: unknown = null;
    simulator.send = async (conn, msg, signal): Promise<SendResult> => {
      if (went || msg.address !== address || !msg.text.includes("First part")) return really.call(simulator, conn, msg, signal);
      went = "asked";
      await meanwhile().then(
        () => (went = then),
        (err: unknown) => (went = err),
      );
      return then === "taken" ? really.call(simulator, conn, msg, signal) : { ok: false, retry: false, error: "HTTP 400: Bad Request" };
    };
    return () => went;
  };

  it("goes on with the texts after it in the same pass, and «Try again» cannot send it twice", async () => {
    const P = "+390000001";
    const warn = vi.spyOn(one.log, "warn");
    const went = onFirst(P, "refused", async () => {
      const [first] = await texts(P);
      await sql`UPDATE channel_outbound SET state = 'sent', sent_at = now(), provider_message_id = 'other', attempts = attempts + 1 WHERE id = ${first!.id}`;
    });
    await play(P, "a question");
    await until(async () => sentTo(P).length >= 2, 10_000, "the other two texts");
    await one.channels!.idle();
    const warned = warn.mock.calls.map((c) => c[1]);
    warn.mockRestore();
    expect(went()).toBe("refused");
    // The next pass would send them too: this one went on, not ended by an error.
    expect(warned).not.toContain("channel thread pass failed");
    const all = await texts(P);
    expect(all.map((t) => [t.state, t.error])).toEqual([["sent", null], ["sent", null], ["sent", null]]);
    expect(sentTo(P)).toEqual(["Second", "Third"]);
    const { conversation_id } = await thread(P);
    expect(await call("POST", `/conversations/${conversation_id}/channel/outgoing/${all[0]!.id}/retry`)).toMatchObject({ status: 409 });
    await sleep(500);
    await one.channels!.idle();
    expect(sentTo(P)).toEqual(["Second", "Third"]);
  });

  for (const [was, address] of [["failed", "+390000003"], ["cancelled", "+390000004"]] as const) {
    it(`a text marked ${was} meanwhile that the provider takes is sent, and «Try again» cannot send it twice`, async () => {
      const went = onFirst(address, "taken", async () => {
        const [first] = await texts(address);
        await sql`UPDATE channel_outbound SET state = ${was}, error = 'HTTP 500' WHERE id = ${first!.id}`;
      });
      await play(address, "a question");
      await until(async () => sentTo(address).length >= 3, 10_000, "the answer");
      await one.channels!.idle();
      expect(went()).toBe("taken");
      const all = await texts(address);
      expect(all.map((t) => [t.state, t.error])).toEqual([["sent", null], ["sent", null], ["sent", null]]);
      const { conversation_id } = await thread(address);
      expect(await call("POST", `/conversations/${conversation_id}/channel/outgoing/${all[0]!.id}/retry`)).toMatchObject({ status: 409 });
      await sleep(500);
      await one.channels!.idle();
      expect(sentTo(address)).toEqual(["First", "Second", "Third"]);
    });
  }

  // Both servers hear of the answer, so either may take the chat first.
  for (const [n, address] of [["first", "+390000002"], ["second", "+390000005"]] as const) {
    it(`with two servers, the ${n} one taking the chat: the other takes it over and sends each text once, and the late failure changes nothing`, { timeout: 60_000 }, async () => {
      two ??= await open(1500);
      const [holder, other] = n === "first" ? [one.channels!, two.channels!] : [two.channels!, one.channels!];
      // The other hears of everything a second later, so this one takes the chat.
      const wake = other.wake.bind(other);
      const late = vi.spyOn(other, "wake").mockImplementation((id, ms = 0) => void setTimeout(() => wake(id), ms + 1000));
      const busy = (c: typeof one.channels, id: string) => (c as unknown as { busy: Set<string> }).busy.has(id);
      let held: boolean[] = [];
      const went = onFirst(address, "refused", async () => {
        // The holder's call hangs until its hold has run out and the other has sent all the answer.
        const t = await thread(address);
        held = [busy(holder, t.id), busy(other, t.id)];
        await until(async () => (await sql`SELECT 1 FROM channel_threads WHERE id = ${t.id} AND lease_until < now()`).length, 10_000, "the hold to run out");
        await until(async () => sentTo(address).length >= 3, 20_000, "the other server's texts");
      });
      try {
        await play(address, "a question");
        await until(async () => sentTo(address).length >= 3, 40_000, "the answer");
        await until(async () => went() === "refused", 5000, "the late failure");
        for (const c of [holder, other]) await c.idle();
      } finally {
        late.mockRestore();
      }
      expect(held).toEqual([true, false]);
      const all = await texts(address);
      expect(all.map((t) => [t.state, t.error])).toEqual([["sent", null], ["sent", null], ["sent", null]]);
      const { conversation_id } = await thread(address);
      expect(await call("POST", `/conversations/${conversation_id}/channel/outgoing/${all[0]!.id}/retry`)).toMatchObject({ status: 409 });
      await sleep(500);
      for (const c of [holder, other]) await c.idle();
      expect(sentTo(address)).toEqual(["First", "Second", "Third"]);
    });
  }
});
