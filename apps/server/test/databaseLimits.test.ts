/**
 * Time limits on the database: a statement past DATABASE_STATEMENT_TIMEOUT_MS is stopped and a request gets the busy
 * answer; a request that finds no free connection within DATABASE_POOL_WAIT_MS gets it too; /readyz asks the database
 * on a connection of its own, within READYZ_TIMEOUT_MS. Migrations, vector index builds, maintenance tasks and the
 * streamed export run without the statement limit, and listening for events is not affected by it.
 */
import { createServer, type Server, type Socket } from "node:net";
import { mkdtemp, rm, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { generateAdminKey } from "../src/auth/adminKey.js";
import { loadConfig } from "../src/config.js";
import { createSql, databaseProbe, databaseTimeout, type Sql } from "../src/db/pool.js";
import { migrate } from "../src/db/migrate.js";
import { databaseProblem, targetOf } from "../src/db/startup.js";
import { createConversation, createSource, createTenant, deleteSource, insertAdminKey, insertMessage } from "../src/db/store.js";
import { createApp } from "../src/http/app.js";
import type { Services } from "../src/http/env.js";
import { ensureVectorIndex } from "../src/knowledge/ingest.js";
import { createLogger } from "../src/lib/log.js";
import { withMaintenanceLock } from "../src/lib/maintenance.js";
import { deleteTenant } from "../src/platform/tenants.js";
import { metrics } from "../src/lib/metrics.js";
import { ModelRegistry } from "../src/models/registry.js";
import { closeDatabase, createServices } from "../src/services.js";

const DB = process.env.TEST_DATABASE_URL;
/** The statement limit of the pools under test, the pool wait, and how long the tests hold a lock: past the limit. */
const LIMIT_MS = 500;
const WAIT_MS = 1000;
const HOLD_MS = LIMIT_MS + 700;
const SECRET = "test-secret-key-0123456789abcdefghijkl";
const sleep = (ms: number) => new Promise((r) => setTimeout(r, ms));
const within = <T>(p: Promise<T>, ms: number) => Promise.race([p, sleep(ms).then(() => "timed out" as const)]);
const errorOf = async (p: Promise<unknown>) => p.then(() => null, (err: unknown) => err as { code?: string; message?: string });
const rejected = (reason: string) => Number(metrics.render().match(new RegExp(`^ga_rejected_total\\{reason="${reason}"\\} (\\d+)`, "m"))?.[1] ?? 0);

describe("database limits: settings and errors", () => {
  const base = { SECRET_KEY: SECRET };

  it("has defaults, turns off with 0, and refuses values that cannot work", () => {
    const cfg = loadConfig(base);
    expect(cfg).toMatchObject({ DATABASE_STATEMENT_TIMEOUT_MS: 60_000, DATABASE_POOL_WAIT_MS: 10_000, READYZ_TIMEOUT_MS: 2_000 });
    expect(loadConfig({ ...base, DATABASE_STATEMENT_TIMEOUT_MS: "0", DATABASE_POOL_WAIT_MS: "0" })).toMatchObject({ DATABASE_STATEMENT_TIMEOUT_MS: 0, DATABASE_POOL_WAIT_MS: 0 });
    expect(() => loadConfig({ ...base, DATABASE_STATEMENT_TIMEOUT_MS: "500" })).toThrow(/DATABASE_STATEMENT_TIMEOUT_MS: 0 for no limit/);
    expect(() => loadConfig({ ...base, DATABASE_POOL_WAIT_MS: "50" })).toThrow(/DATABASE_POOL_WAIT_MS/);
    expect(() => loadConfig({ ...base, READYZ_TIMEOUT_MS: "50" })).toThrow(/READYZ_TIMEOUT_MS/);
  });

  it("tells a pool wait and a stopped statement apart from other errors", () => {
    expect(databaseTimeout({ code: "QUEUE_TIMEOUT" })).toBe("wait");
    expect(databaseTimeout({ code: "57014" })).toBe("statement");
    for (const other of [{ code: "40P01" }, { code: "CONNECTION_CLOSED" }, new Error("x"), null, undefined]) expect(databaseTimeout(other)).toBeNull();
  });

  it("sends the statement limit when the connection opens, and nothing when it is 0", async () => {
    const limited = createSql("postgres://nobody@127.0.0.1:1/none", 1, { statementTimeoutMs: 1500, poolWaitMs: 250 });
    const plain = createSql("postgres://nobody@127.0.0.1:1/none", 1, { statementTimeoutMs: 0, poolWaitMs: 0 });
    try {
      expect(limited.options.connection).toMatchObject({ statement_timeout: 1500 });
      expect(limited.options.queue_timeout).toBe(0.25);
      expect(plain.options.connection).not.toHaveProperty("statement_timeout");
      expect(plain.options.queue_timeout).toBe(0);
    } finally {
      await limited.end();
      await plain.end();
    }
  });

  it("says what to do when a pooler in front of PostgreSQL refuses the statement limit", () => {
    const sql = createSql("postgres://app@pooler.example.org:6432/m_ai_a", 1);
    try {
      const err = Object.assign(new Error("unsupported startup parameter: statement_timeout"), { name: "PostgresError", severity: "FATAL", code: "08P01" });
      const problem = databaseProblem(err, targetOf(sql, "postgres://app@pooler.example.org:6432/m_ai_a"));
      expect(problem?.message).toMatch(/pooler at pooler\.example\.org:6432 .*DATABASE_STATEMENT_TIMEOUT_MS=0/);
      // Another refused parameter is not this case.
      expect(databaseProblem(Object.assign(err, { message: "unsupported startup parameter: search_path" }), targetOf(sql, "postgres://app@pooler.example.org:6432/m_ai_a"))).toBeNull();
    } finally {
      void sql.end();
    }
  });
});

describe("database limits: readiness without an answer", () => {
  const servers: Server[] = [];
  const sockets = new Set<Socket>();
  /** Where something accepts connections and never answers, and where a database lets clients in and then answers no query. */
  let silentPort = 0;
  let stuckPort = 0;
  /** Listens on a free port of this machine; returns it. */
  const listen = async (onConnection: (socket: Socket) => void): Promise<number> => {
    const server = createServer((socket) => {
      sockets.add(socket);
      socket.on("error", () => {});
      socket.on("close", () => sockets.delete(socket));
      onConnection(socket);
    });
    servers.push(server);
    await new Promise<void>((resolve, reject) => server.once("error", reject).listen(0, "127.0.0.1", resolve));
    return (server.address() as { port: number }).port;
  };
  beforeAll(async () => {
    // Accepts, reads and never answers: a database that hangs.
    silentPort = await listen(() => {});
    // Lets the client in (authentication ok, its key, ready) and then answers nothing, a request to cancel included.
    const CANCEL_REQUEST = 80877102;
    stuckPort = await listen((socket) =>
      socket.once("data", (first) => {
        if (first.length >= 8 && first.readInt32BE(4) === CANCEL_REQUEST) return;
        const key = Buffer.alloc(13);
        key.write("K", 0);
        key.writeInt32BE(12, 1);
        key.writeInt32BE(1, 5);
        key.writeInt32BE(2, 9);
        socket.write(Buffer.concat([Buffer.from([0x52, 0, 0, 0, 8, 0, 0, 0, 0]), key, Buffer.from([0x5a, 0, 0, 0, 5, 0x49])]));
      }),
    );
  });
  afterAll(async () => {
    for (const s of sockets) s.destroy();
    for (const server of servers) await new Promise((r) => server.close(r));
  });

  it("says not ready within its limit when the database lets it in and then answers no query", async () => {
    const sql = createSql(`postgres://nobody:secret@127.0.0.1:${stuckPort}/none`, 1, { statementTimeoutMs: 60_000 });
    const probe = databaseProbe(sql, 400);
    try {
      for (let i = 0; i < 2; i++) {
        const started = performance.now();
        expect(await within(probe.ready(), 3000)).toBe(false);
        expect(performance.now() - started).toBeLessThan(1500);
      }
    } finally {
      await probe.close();
      await sql.end({ timeout: 0 });
    }
  });

  it("says not ready within its limit when the database does not answer, and again at the next check", async () => {
    const sql = createSql(`postgres://nobody:secret@127.0.0.1:${silentPort}/none`, 2, { statementTimeoutMs: 60_000 });
    const s = createServices(loadConfig({ SECRET_KEY: SECRET, LOG_LEVEL: "silent", SERVE_WIDGET: "false", SERVE_CONSOLE: "false", READYZ_TIMEOUT_MS: "400" }), { sql, log: createLogger("silent") });
    const app = createApp(s);
    try {
      for (let i = 0; i < 2; i++) {
        const started = performance.now();
        const res = await within(app.request("/readyz"), 3000);
        expect(res).not.toBe("timed out");
        expect((res as Response).status).toBe(503);
        expect(await (res as Response).json()).toMatchObject({ status: "unavailable" });
        expect(performance.now() - started).toBeLessThan(1500);
      }
    } finally {
      await s.readiness.close();
      await sql.end({ timeout: 0 });
    }
  });

  it("says not ready at once when nothing listens at the database's address", async () => {
    // Port 1: a connection is refused.
    const sql = createSql("postgres://nobody:secret@127.0.0.1:1/none", 1);
    const probe = databaseProbe(sql, 1000);
    try {
      const started = performance.now();
      expect(await probe.ready()).toBe(false);
      expect(performance.now() - started).toBeLessThan(1500);
    } finally {
      await probe.close();
      await sql.end({ timeout: 0 });
    }
  });
});

describe.skipIf(!DB)("database limits (postgres)", () => {
  let sql: Sql;
  let limited: Sql;
  let s: Services;
  let app: ReturnType<typeof createApp>;
  let adminKey: string;
  let tenantId: string;

  const admin = (method: string, path: string, body?: unknown) =>
    app.request(`/v1/admin${path}`, {
      method,
      headers: { authorization: `Bearer ${adminKey}`, ...(body !== undefined ? { "content-type": "application/json" } : {}) },
      body: body !== undefined ? JSON.stringify(body) : undefined,
    });
  /** Holds `statement`'s lock in a transaction of the unlimited pool for `ms`; resolves once the lock is held, with the end of the transaction. */
  const holding = async (statement: string, ms = HOLD_MS): Promise<{ done: Promise<unknown> }> => {
    let taken!: () => void;
    const ready = new Promise<void>((r) => (taken = r));
    const done = sql.begin(async (tx) => {
      await tx.unsafe(statement);
      taken();
      await sleep(ms);
    });
    await Promise.race([ready, done]);
    return { done };
  };
  const json = async (res: Response | Promise<Response>, status: number) => {
    const r = await res;
    const text = await r.text();
    expect(r.status, text).toBe(status);
    return JSON.parse(text);
  };

  beforeAll(async () => {
    sql = createSql(DB!, 6);
    await sql.unsafe("DROP SCHEMA IF EXISTS public CASCADE; CREATE SCHEMA public;");
    await migrate(sql);
    limited = createSql(DB!, 2, { statementTimeoutMs: LIMIT_MS, poolWaitMs: WAIT_MS });
    // Both connections open before the tests: opening one counts towards the pool wait.
    const warm = [await limited.reserve(), await limited.reserve()];
    for (const c of warm) c.release();
    const cfg = loadConfig({ SECRET_KEY: SECRET, DATABASE_URL: DB, LOG_LEVEL: "silent", SERVE_WIDGET: "false", SERVE_CONSOLE: "false", READYZ_TIMEOUT_MS: "1500" });
    const models = new ModelRegistry({ deployments: [{ id: "extractive", provider: "builtin-extractive" }], aliases: { standard: ["extractive"] } });
    s = createServices(cfg, { sql: limited, log: createLogger("silent"), models });
    app = createApp(s);
    tenantId = await createTenant(sql, "Limits");
    const k = generateAdminKey();
    await insertAdminKey(sql, tenantId, "test", k.hash, k.prefix);
    adminKey = k.key;
  });

  afterAll(async () => {
    if (!sql) return;
    try {
      await s?.executor.shutdown(1000);
      if (s) await closeDatabase(s);
    } finally {
      await sql.end({ timeout: 5 });
    }
  });

  it("stops a statement past the limit and keeps the pool working", async () => {
    expect((await limited<{ statement_timeout: string }[]>`SHOW statement_timeout`)[0]!.statement_timeout).toBe(`${LIMIT_MS}ms`);
    const started = performance.now();
    const err = await errorOf(limited`SELECT pg_sleep(${(LIMIT_MS * 3) / 1000})`);
    expect(err?.code).toBe("57014");
    expect(performance.now() - started).toBeLessThan(LIMIT_MS * 3);
    expect((await limited<{ n: number }[]>`SELECT 1 AS n`)[0]!.n).toBe(1);
  });

  it("answers a request whose statement ran past the limit as busy (503, Retry-After)", async () => {
    const before = rejected("database_statement");
    const held = await holding("LOCK TABLE widgets IN ACCESS EXCLUSIVE MODE");
    try {
      const started = performance.now();
      const res = await admin("GET", "/widgets");
      expect(res.status).toBe(503);
      expect(res.headers.get("retry-after")).toBe("5");
      expect((await res.json()).error).toMatchObject({ code: "busy", message: "the server is busy: try again in a moment" });
      expect(performance.now() - started).toBeLessThan(HOLD_MS);
    } finally {
      await held.done;
    }
    expect(rejected("database_statement")).toBe(before + 1);
    expect((await admin("GET", "/widgets")).status).toBe(200);
  });

  it("with every connection of the pool held, refuses a request as busy at once, and /readyz still answers", async () => {
    const before = rejected("database_wait");
    const held = [await limited.reserve(), await limited.reserve()];
    try {
      const started = performance.now();
      const res = await within(admin("GET", "/widgets"), 5000);
      expect(res).not.toBe("timed out");
      expect((res as Response).status).toBe(503);
      expect((await (res as Response).json()).error.code).toBe("busy");
      expect(performance.now() - started).toBeLessThan(WAIT_MS + 1500);
      expect(rejected("database_wait")).toBe(before + 1);
      // A transaction waits the same way, and is never started.
      expect((await errorOf(limited.begin((tx) => tx`SELECT 1`)))?.code).toBe("QUEUE_TIMEOUT");
      // Readiness asks on its own connection: the database itself answers.
      const ready = await within(app.request("/readyz"), 3000);
      expect(ready).not.toBe("timed out");
      expect((ready as Response).status).toBe(200);
    } finally {
      for (const c of held) c.release();
    }
    expect((await admin("GET", "/widgets")).status).toBe(200);
  });

  it("applies a migration that runs longer than the limit, also after waiting for another instance's run", async () => {
    const dir = await mkdtemp(join(tmpdir(), "d5-migrations-"));
    try {
      await writeFile(join(dir, "900_slow.sql"), `SELECT pg_sleep(${(LIMIT_MS * 2) / 1000});\nCREATE TABLE slow_migration_done (id int);\n`);
      // Another instance migrating: its lock is held past the limit.
      const other = await holding("SELECT pg_advisory_xact_lock(7243001)");
      const started = performance.now();
      const applied = await migrate(limited, dir);
      await other.done;
      expect(applied).toEqual(["900_slow.sql"]);
      expect(performance.now() - started).toBeGreaterThan(HOLD_MS);
      expect(await sql`SELECT 1 FROM slow_migration_done`).toHaveLength(0);
      // The pool's limit is back once the migration's transaction ended.
      expect((await limited<{ statement_timeout: string }[]>`SHOW statement_timeout`)[0]!.statement_timeout).toBe(`${LIMIT_MS}ms`);
    } finally {
      await rm(dir, { recursive: true, force: true });
    }
  });

  it("builds a vector index that waits longer than the limit, and gives the connection back with the limit", async () => {
    const source = (await createSource(sql, tenantId, { name: "Docs", type: "manual", url: null, access: ["public"], maxPages: 10 })).id;
    await sql`INSERT INTO documents (id, tenant_id, source_id, external_id, title, url, content_hash)
      SELECT 'dl'||g, ${tenantId}, ${source}, 'dl'||g, 'dl'||g, NULL, 'h'||g FROM generate_series(1, 50) g`;
    await sql`
      INSERT INTO chunks (id, tenant_id, source_id, document_id, ord, heading, content, search_text, access, embedding, embedding_model, embedding_dim)
      SELECT 'cl'||g, ${tenantId}, ${source}, 'dl'||g, 0, NULL, 'x', 'x', ARRAY['public'], ('[' || g || ',1,2]')::vector, 'fake', 3
      FROM generate_series(1, 50) g`;
    // A transaction that writes to chunks: CREATE INDEX CONCURRENTLY waits for it to end.
    const writer = await holding("UPDATE chunks SET heading = heading WHERE false");
    const started = performance.now();
    await ensureVectorIndex(limited, 3, { wait: true, log: createLogger("silent") });
    await writer.done;
    expect(performance.now() - started).toBeGreaterThan(LIMIT_MS + 200);
    const [index] = await sql<{ valid: boolean }[]>`SELECT indisvalid AS valid FROM pg_index WHERE indexrelid = to_regclass('chunks_embedding_3')`;
    expect(index).toEqual({ valid: true });
    // Every connection of the pool has the limit again.
    const both = [await limited.reserve(), await limited.reserve()];
    try {
      for (const c of both) expect((await c<{ statement_timeout: string }[]>`SHOW statement_timeout`)[0]!.statement_timeout).toBe(`${LIMIT_MS}ms`);
    } finally {
      for (const c of both) c.release();
    }
  });

  it("runs a maintenance task's statements without the limit, on its own connection, one instance at a time", async () => {
    let otherSaw: boolean | null = null;
    const result = await withMaintenanceLock(limited, "limits-long", async (db) => {
      // While it runs, another instance's lock of the same task (a transaction's, as versions before this one take) fails.
      otherSaw = await sql.begin(async (tx) => (await tx<{ ok: boolean }[]>`SELECT pg_try_advisory_xact_lock(hashtextextended('m-ai-a:limits-long', 0)) AS ok`)[0]!.ok);
      await db`SELECT pg_sleep(${(LIMIT_MS * 2) / 1000})`;
      return (await db<{ statement_timeout: string }[]>`SHOW statement_timeout`)[0]!.statement_timeout;
    });
    expect(result).not.toBeNull();
    expect(result).not.toBe(`${LIMIT_MS}ms`);
    expect(otherSaw).toBe(false);
    // Released when it ends.
    expect(await withMaintenanceLock(limited, "limits-long", async () => "again")).toBe("again");
  });

  it("leaves a maintenance task to another instance that holds its lock, and keeps neither of its locks then", async () => {
    let release!: () => void;
    const hold = new Promise<void>((r) => (release = r));
    let taken!: () => void;
    const ready = new Promise<void>((r) => (taken = r));
    // An instance before 1.0.45 holds the old name only.
    const old = sql.begin(async (tx) => {
      await tx`SELECT pg_advisory_xact_lock(hashtextextended('embed-assistant:limits-old', 0))`;
      taken();
      await hold;
    });
    await ready;
    try {
      expect(await withMaintenanceLock(limited, "limits-old", async () => 1)).toBeNull();
      // The new name it took meanwhile went with its connection.
      expect(await sql.begin(async (tx) => (await tx<{ ok: boolean }[]>`SELECT pg_try_advisory_xact_lock(hashtextextended('m-ai-a:limits-old', 0)) AS ok`)[0]!.ok)).toBe(true);
    } finally {
      release();
      await old;
    }
  });

  it("streams an export whose reading runs longer than the limit, whole", async () => {
    const assistant = await json(admin("POST", "/assistants", { name: "Help" }), 201);
    const { widget } = await json(admin("POST", "/widgets", { assistantId: assistant.id, name: "Site", allowedOrigins: ["https://www.example.com"] }), 201);
    const first = await createConversation(sql, { tenantId, widgetId: widget.id, assistantId: assistant.id, subjectId: "visitor-0", subjectKind: "anonymous" }, "Question 0");
    await insertMessage(sql, { tenantId, conversationId: first.id, role: "user", content: "Question 0", status: "complete" });
    await sql`INSERT INTO conversations (id, tenant_id, assistant_id, widget_id, subject_id, subject_kind, title)
      SELECT 'conv_limits_' || g, ${tenantId}, ${assistant.id}, ${widget.id}, 'visitor-' || g, 'anonymous', 'Question ' || g FROM generate_series(1, 119) g`;
    await sql`INSERT INTO messages (id, tenant_id, conversation_id, role, content, status)
      SELECT 'msg_limits_' || g, ${tenantId}, 'conv_limits_' || g, 'user', 'Question ' || g, 'complete' FROM generate_series(1, 119) g`;
    // The export's own reading waits past the limit (a long scan would too).
    const held = await holding("LOCK TABLE conversations IN ACCESS EXCLUSIVE MODE");
    const started = performance.now();
    const res = await admin("GET", "/conversations/export?days=1");
    expect(res.status).toBe(200);
    const lines = (await res.text()).trim().split("\n");
    await held.done;
    expect(performance.now() - started).toBeGreaterThan(LIMIT_MS + 200);
    expect(lines).toHaveLength(120);
    expect(lines.every((l) => (JSON.parse(l) as { messages: unknown[] }).messages.length === 1)).toBe(true);
  });

  it("deletes a knowledge source and an organization whose deletion runs longer than the limit", async () => {
    const source = (await createSource(sql, tenantId, { name: "Old", type: "manual", url: null, access: ["public"], maxPages: 10 })).id;
    await sql`INSERT INTO documents (id, tenant_id, source_id, external_id, title, url, content_hash) VALUES ('dgone', ${tenantId}, ${source}, 'dgone', 'Gone', NULL, 'h')`;
    // Another transaction keeps one of its pages past the limit: the delete waits for it.
    let held = await holding("SELECT 1 FROM documents WHERE id = 'dgone' FOR UPDATE");
    let started = performance.now();
    expect(await deleteSource(limited, tenantId, source)).toBe(true);
    await held.done;
    expect(performance.now() - started).toBeGreaterThan(LIMIT_MS + 200);
    expect(await sql`SELECT 1 FROM documents WHERE id = 'dgone'`).toHaveLength(0);

    const gone = await createTenant(sql, "Gone");
    await sql`UPDATE tenants SET status = 'suspended' WHERE id = ${gone}`;
    held = await holding(`SELECT 1 FROM tenants WHERE id = '${gone}' FOR KEY SHARE`);
    started = performance.now();
    expect(await deleteTenant(limited, gone)).toBe("deleted");
    await held.done;
    expect(performance.now() - started).toBeGreaterThan(LIMIT_MS + 200);
  });

  it("keeps hearing events on a connection that listened for longer than the limit", async () => {
    const heard: string[] = [];
    const listening = await limited.listen("limits_test", (payload) => heard.push(payload));
    try {
      await sleep(LIMIT_MS * 2);
      await sql`SELECT pg_notify('limits_test', 'after a while')`;
      const end = Date.now() + 3000;
      while (!heard.length && Date.now() < end) await sleep(20);
      expect(heard).toEqual(["after a while"]);
    } finally {
      await listening.unlisten();
    }
  });
});
