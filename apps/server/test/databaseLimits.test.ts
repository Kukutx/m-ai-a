/**
 * Time limits on the database: a statement past DATABASE_STATEMENT_TIMEOUT_MS is stopped and a request gets the busy
 * answer; a request the busy pool does not take within DATABASE_POOL_WAIT_MS gets it too, before it did anything,
 * while work already started waits (no alert or e-mail lost or sent twice); /readyz asks the database on a connection of
 * its own, within READYZ_TIMEOUT_MS. Migrations, vector index builds, maintenance tasks, the streamed export and the
 * large deletions run without the statement limit, and listening for events is not affected by it.
 */
import { createServer as createHttpServer } from "node:http";
import { connect, createServer, type Server, type Socket } from "node:net";
import { mkdtemp, rm, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { ApiSourceConfig } from "@m-ai-a/protocol";
import { afterAll, beforeAll, describe, expect, it, vi } from "vitest";
import { generateAdminKey } from "../src/auth/adminKey.js";
import { loadConfig } from "../src/config.js";
import { connectionFree, createSql, databaseProbe, statementStopped, type Sql } from "../src/db/pool.js";
import { migrate } from "../src/db/migrate.js";
import { databaseProblem, targetOf } from "../src/db/startup.js";
import { channelSubject, createConversation, createSource, createTenant, deleteAssistant, deleteOwnedConversation, deleteSource, deleteWidget, insertAdminKey, insertMessage, updateSource } from "../src/db/store.js";
import { createApp } from "../src/http/app.js";
import type { Services } from "../src/http/env.js";
import { ensureVectorIndex, ingestSource } from "../src/knowledge/ingest.js";
import { enqueueJob, JobWorker } from "../src/knowledge/jobs.js";
import type { Mailer } from "../src/lib/mail.js";
import { createLogger } from "../src/lib/log.js";
import { withMaintenanceLock } from "../src/lib/maintenance.js";
import { lifecycleRound } from "../src/platform/lifecycleJobs.js";
import { deleteTenant } from "../src/platform/tenants.js";
import { metrics } from "../src/lib/metrics.js";
import { ModelRegistry } from "../src/models/registry.js";
import { mailWaiting } from "../src/runs/handoffMail.js";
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

  it("tells a stopped statement apart from other errors", () => {
    expect(statementStopped({ code: "57014" })).toBe(true);
    for (const other of [{ code: "40P01" }, { code: "CONNECTION_CLOSED" }, new Error("x"), null, undefined]) expect(statementStopped(other)).toBe(false);
  });

  it("leaves a database that cannot be reached to the request's own query", async () => {
    // Port 1: a connection is refused. A query waits for the connection, so the pool has no room to give at once.
    const sql = createSql("postgres://nobody:secret@127.0.0.1:1/none", 1);
    try {
      const query = errorOf(sql`SELECT 1`);
      expect(await connectionFree(sql, 5000)).toBe(true);
      expect((await query)?.code).toBeTruthy();
    } finally {
      await sql.end({ timeout: 0 });
    }
  });

  it("sends the statement limit when the connection opens, and nothing when it is 0", async () => {
    const limited = createSql("postgres://nobody@127.0.0.1:1/none", 1, { statementTimeoutMs: 1500 });
    const plain = createSql("postgres://nobody@127.0.0.1:1/none", 1, { statementTimeoutMs: 0 });
    try {
      expect(limited.options.connection).toMatchObject({ statement_timeout: 1500 });
      expect(plain.options.connection).not.toHaveProperty("statement_timeout");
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

  /** An assistant with a widget and one visitor's conversation. */
  const visitorAt = async (name: string) => {
    const assistant = await json(admin("POST", "/assistants", { name }), 201);
    const { widget } = await json(admin("POST", "/widgets", { assistantId: assistant.id, name, allowedOrigins: ["https://www.example.com"] }), 201);
    const subjectId = `anon:${name.toLowerCase()}`;
    const conversation = await createConversation(sql, { tenantId, widgetId: widget.id, assistantId: assistant.id, subjectId, subjectKind: "anonymous" }, "Question");
    return { assistantId: assistant.id as string, widgetId: widget.id as string, subjectId, conversationId: conversation.id };
  };

  beforeAll(async () => {
    sql = createSql(DB!, 6);
    await sql.unsafe("DROP SCHEMA IF EXISTS public CASCADE; CREATE SCHEMA public;");
    await migrate(sql);
    limited = createSql(DB!, 2, { statementTimeoutMs: LIMIT_MS });
    const cfg = loadConfig({ SECRET_KEY: SECRET, DATABASE_URL: DB, LOG_LEVEL: "silent", SERVE_WIDGET: "false", SERVE_CONSOLE: "false", READYZ_TIMEOUT_MS: "1500", DATABASE_POOL_WAIT_MS: String(WAIT_MS) });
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
    const warned = vi.spyOn(s.log, "warn");
    const held = await holding("LOCK TABLE widgets IN ACCESS EXCLUSIVE MODE");
    try {
      const started = performance.now();
      const res = await admin("GET", "/widgets");
      expect(res.status).toBe(503);
      expect(res.headers.get("retry-after")).toBe("5");
      expect((await res.json()).error).toMatchObject({ code: "busy", message: "the server is busy: try again in a moment" });
      expect(performance.now() - started).toBeLessThan(HOLD_MS);
      // The log names the route that was asked for.
      expect(warned.mock.calls.map(([fields]) => (fields as unknown as { route: string }).route)).toEqual(["/v1/admin/widgets"]);
    } finally {
      warned.mockRestore();
      await held.done;
    }
    expect(rejected("database_statement")).toBe(before + 1);
    expect((await admin("GET", "/widgets")).status).toBe(200);
  });

  /** Takes both connections of the pool; the function returned gives them back. */
  const fillPool = async () => {
    const held = [await limited.reserve(), await limited.reserve()];
    return () => {
      for (const c of held) c.release();
    };
  };

  /** Does it while another transaction holds the row it needs past the statement limit. */
  const past = async <T>(row: string, run: () => Promise<T>): Promise<T> => {
    const held = await holding(`SELECT 1 FROM ${row} FOR UPDATE`, HOLD_MS + 800);
    const started = performance.now();
    const result = await run();
    expect(performance.now() - started, row).toBeGreaterThan(LIMIT_MS + 200);
    await held.done;
    return result;
  };

  it("with every connection of the pool held, refuses a request as busy before it does anything, and /readyz still answers", async () => {
    const before = rejected("database_wait");
    const warned = vi.spyOn(s.log, "warn");
    const release = await fillPool();
    try {
      const started = performance.now();
      const create = within(admin("POST", "/assistants", { name: "Refused" }), 5000);
      // The widget's own calls get the answer too, readable from the page they come from.
      const session = within(app.request("/v1/sessions", { method: "POST", headers: { origin: "https://www.example.com", "content-type": "application/json" }, body: "{}" }), 5000);
      for (const res of await Promise.all([create, session])) {
        expect(res).not.toBe("timed out");
        expect((res as Response).status).toBe(503);
        expect((res as Response).headers.get("retry-after")).toBe("5");
        expect((await (res as Response).json()).error).toMatchObject({ code: "busy", message: "the server is busy: try again in a moment" });
      }
      expect(((await session) as Response).headers.get("access-control-allow-origin")).toBeTruthy();
      expect(performance.now() - started).toBeGreaterThan(WAIT_MS - 50);
      expect(performance.now() - started).toBeLessThan(WAIT_MS + 1500);
      expect(rejected("database_wait")).toBe(before + 2);
      // The log names the routes, never the paths (they can hold a visitor's or a conversation's id).
      expect(warned.mock.calls.map(([fields]) => (fields as unknown as { route: string }).route).sort()).toEqual(["/v1/admin/assistants", "/v1/sessions"]);
      // Of theirs nothing is left in the pool but the short questions they asked it, one a connection at most.
      expect(limited.stats.waiting).toBeLessThanOrEqual(2);
      // Readiness asks on its own connection: the database itself answers.
      const ready = await within(app.request("/readyz"), 3000);
      expect(ready).not.toBe("timed out");
      expect((ready as Response).status).toBe(200);
    } finally {
      release();
      warned.mockRestore();
    }
    expect(await sql`SELECT 1 FROM assistants WHERE name = 'Refused'`).toHaveLength(0);
    expect((await admin("GET", "/widgets")).status).toBe(200);
  });

  it("a pool that is never idle but answers takes requests at once, and so does one with a single slow query", async () => {
    const before = rejected("database_wait");
    let on = true;
    const steady = Array.from({ length: 6 }, async () => {
      while (on) await limited`SELECT pg_sleep(0.02)`;
    });
    try {
      await sleep(100);
      const started = performance.now();
      for (const res of await Promise.all(Array.from({ length: 6 }, () => admin("GET", "/widgets")))) expect(res.status).toBe(200);
      expect(performance.now() - started).toBeLessThan(WAIT_MS);
    } finally {
      on = false;
      await Promise.all(steady);
    }
    const slow = limited`SELECT pg_sleep(0.4)`.then(() => "slow");
    await sleep(20);
    expect(await Promise.race([connectionFree(limited, WAIT_MS), slow])).toBe(true);
    await slow;
    expect(rejected("database_wait")).toBe(before);
  });

  it("with every connection busy with ordinary queries for longer than a request waits, refuses it in time, then takes requests again", async () => {
    const before = rejected("database_wait");
    // It was quick in the test before. Each well within the statement limit; the driver sends them one behind another on the pool's two connections.
    const slow = Promise.all(Array.from({ length: 14 }, () => limited`SELECT pg_sleep(0.3)`));
    await vi.waitFor(() => expect(limited.stats).toMatchObject({ connections: 2, idle: 0, leased: 0 }));
    const started = performance.now();
    const answers = await Promise.all([admin("POST", "/assistants", { name: "Refused" }), ...Array.from({ length: 5 }, () => admin("GET", "/widgets"))]);
    expect(answers.map((r) => r.status)).toEqual([503, 503, 503, 503, 503, 503]);
    expect(performance.now() - started).toBeGreaterThan(WAIT_MS - 50);
    expect(performance.now() - started).toBeLessThan(WAIT_MS + 700);
    expect(rejected("database_wait")).toBe(before + 6);
    await slow;
    expect((await admin("GET", "/widgets")).status).toBe(200);
    expect(await sql`SELECT 1 FROM assistants WHERE name = 'Refused'`).toHaveLength(0);
    await vi.waitFor(() => expect(limited.stats).toMatchObject({ idle: limited.stats.connections, waiting: 0 }));
  });

  it("a slow answer of the busy pool lets in as many of those who wait as it has connections, first come first served", async () => {
    // A pool of its own: these queries run past the statement limit of the others.
    const pool = createSql(DB!, 2);
    const sleeping = (n: number) => Promise.all(Array.from({ length: n }, () => pool`SELECT pg_sleep(0.8)`));
    try {
      const before = sleeping(2);
      await vi.waitFor(() => expect(pool.stats).toMatchObject({ connections: 2, opening: 0, idle: 0 }));
      const started: number[] = [];
      const waiting = Array.from({ length: 6 }, (_, i) => connectionFree(pool, 2000).then((room) => room && started.push(i)));
      const after = sleeping(2);
      await vi.waitFor(() => expect(started.length).toBeGreaterThan(0), { timeout: 5000, interval: 5 });
      expect(started).toEqual([0, 1]);
      await Promise.all([before, after, ...waiting]);
      expect(started).toEqual([0, 1, 2, 3, 4, 5]);
    } finally {
      await pool.end({ timeout: 5 });
    }
  });

  /** Requests, one every `every` ms, that each make two queries once let in: how long they waited to be, shortest first. */
  const waits = async (pool: Sql, n: number, every: number) => {
    const waited: number[] = [];
    const all: Promise<void>[] = [];
    for (let i = 0; i < n; i++) {
      const from = performance.now();
      const one = async () => {
        expect(await connectionFree(pool, 10_000)).toBe(true);
        waited.push(performance.now() - from);
        for (let q = 0; q < 2; q++) await pool`SELECT 1`;
      };
      all.push(one());
      await sleep(every);
    }
    await Promise.all(all);
    return waited.sort((a, b) => a - b);
  };

  it("holds nobody back while a pool much smaller than the traffic works on a database 120 ms away", async () => {
    const u = new URL(DB!);
    const [host, port] = [u.hostname, Number(u.port || 5432)];
    const sockets = new Set<Socket>();
    // The database behind a delay of 60 ms each way.
    const far = createServer((a) => {
      const b = connect(port, host);
      for (const [from, to] of [[a, b], [b, a]] as const) {
        sockets.add(from);
        from.on("data", (d) => setTimeout(() => to.write(d), 60));
        from.on("error", () => {});
        from.on("close", () => to.destroy());
      }
    });
    await new Promise<void>((r) => far.listen(0, "127.0.0.1", r));
    u.hostname = "127.0.0.1";
    u.port = String((far.address() as { port: number }).port);
    const pool = createSql(u.toString(), 2);
    try {
      await pool`SELECT 1`;
      const waited = await waits(pool, 200, 7);
      expect(waited[100]).toBeLessThan(20);
      // Only those who came before its first answer.
      expect(waited[199]).toBeLessThan(400);
    } finally {
      await pool.end({ timeout: 1 });
      for (const s of sockets) s.destroy();
      far.close();
    }
  });

  it("holds nobody back while every connection is busy with ordinary queries of 0.3 s", async () => {
    const pool = createSql(DB!, 4);
    let on = true;
    const load = Array.from({ length: 8 }, async () => {
      while (on) await pool`SELECT pg_sleep(0.3)`;
    });
    try {
      await vi.waitFor(() => expect(pool.stats).toMatchObject({ connections: 4, idle: 0 }));
      const waited = await waits(pool, 100, 20);
      expect(waited[50]).toBeLessThan(50);
    } finally {
      on = false;
      await Promise.all(load);
      await pool.end({ timeout: 5 });
    }
  });

  it("starts a waiting request as soon as a connection is free", async () => {
    const before = rejected("database_wait");
    const release = await fillPool();
    const waiting = Array.from({ length: 8 }, () => admin("GET", "/widgets"));
    await sleep(WAIT_MS / 4);
    release();
    for (const res of await Promise.all(waiting)) expect(res.status).toBe(200);
    expect(rejected("database_wait")).toBe(before);
  });

  it("a job that ends while the pool is full past the wait is recorded, and never runs again", async () => {
    const id = await enqueueJob(sql, tenantId, "check_suggestions", {});
    let runs = 0;
    const worker = new JobWorker(limited, createLogger("silent"), {
      check_suggestions: async () => {
        runs++;
        const release = await fillPool();
        setTimeout(release, WAIT_MS + 500);
      },
    });
    const started = performance.now();
    expect(await worker.tick()).toBe(true);
    expect(performance.now() - started).toBeGreaterThan(WAIT_MS + 400);
    expect(await sql`SELECT status, attempts, last_error FROM jobs WHERE id = ${id}`).toEqual([{ status: "succeeded", attempts: 1, last_error: null }]);
    expect(await worker.tick()).toBe(false);
    expect(runs).toBe(1);
  });

  it("tries a job again whose statement was stopped at the limit, and keeps what it had saved", async () => {
    const id = await enqueueJob(sql, tenantId, "check_suggestions", {});
    let slow = true;
    const worker = new JobWorker(limited, createLogger("silent"), {
      check_suggestions: async (job) => {
        await limited`UPDATE jobs SET payload = payload || '{"saved": true}' WHERE id = ${job.id}`;
        if (slow) await limited`SELECT pg_sleep(${(LIMIT_MS * 3) / 1000})`;
      },
    });
    const state = () => sql`SELECT status, attempts, last_error, payload, round(extract(epoch FROM run_after - updated_at))::int AS wait FROM jobs WHERE id = ${id}`;
    await worker.tick();
    expect(await state()).toEqual([{ status: "queued", attempts: 1, last_error: "canceling statement due to statement timeout", payload: { saved: true }, wait: 30 }]);
    slow = false;
    await sql`UPDATE jobs SET run_after = now() WHERE id = ${id}`;
    await worker.tick();
    expect(await state()).toMatchObject([{ status: "succeeded", attempts: 2, last_error: null }]);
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

  it("carries out a scheduled deletion that runs longer than the limit, from the pool and in the maintenance round", async () => {
    const mail = { configured: false } as unknown as Mailer;
    for (const run of [
      async (id: string) => expect(await deleteTenant(limited, id, { due: true })).toBe("deleted"),
      // As main.ts runs it: everything of the round, its transactions too, on the task's one connection.
      () => withMaintenanceLock(limited, "tenant-lifecycle", (db) => lifecycleRound({ ...s, mailer: mail, sql: db })()),
    ]) {
      const id = await createTenant(sql, "Due");
      await sql`UPDATE tenants SET status = 'suspended', deletion_scheduled_for = now() - interval '1 minute' WHERE id = ${id}`;
      const held = await holding(`SELECT 1 FROM tenants WHERE id = '${id}' FOR KEY SHARE`);
      const started = performance.now();
      expect(await within(run(id), 10_000)).not.toBe("timed out");
      await held.done;
      expect(performance.now() - started).toBeGreaterThan(LIMIT_MS + 200);
      expect(await sql`SELECT 1 FROM tenants WHERE id = ${id}`).toHaveLength(0);
    }
  });

  it("changes a source's access, removes what a sync no longer lists, erases a person and deletes a widget and an assistant, past the limit", async () => {
    const site = createHttpServer((_, res) => res.setHeader("content-type", "application/json").end(JSON.stringify(items)));
    let items = [1, 2, 3, 4, 5].map((n) => ({ id: `item-${n}`, title: `Item ${n}`, body: `What item ${n} says, long enough to be read.` }));
    await new Promise<void>((r) => site.listen(0, "127.0.0.1", r));
    try {
      const config = ApiSourceConfig.parse({ itemsPath: "", fields: { id: "id", title: "title", body: ["body"] } });
      const url = `http://127.0.0.1:${(site.address() as { port: number }).port}/items`;
      const source = (await createSource(sql, tenantId, { name: "Items", type: "api", url, access: ["public"], maxPages: 10, config: { ...config, headerNames: [] } })).id;
      const sync = () => ingestSource({ ...s.ingest, allowPrivate: true, apiPageDelayMs: 0 }, tenantId, source);
      const listed = async () => (await sql<{ title: string }[]>`SELECT title FROM documents WHERE source_id = ${source} ORDER BY title`).map((d) => d.title);
      await sync();
      expect(await listed()).toHaveLength(5);
      items = items.slice(0, 4);
      await past(`documents WHERE source_id = '${source}' AND title = 'Item 5'`, sync);
      expect(await listed()).toEqual(["Item 1", "Item 2", "Item 3", "Item 4"]);
      await past(`chunks WHERE source_id = '${source}'`, () => updateSource(limited, tenantId, source, { access: ["staff"] }));
      expect(await sql`SELECT DISTINCT access FROM chunks WHERE source_id = ${source}`).toEqual([{ access: ["staff"] }]);
    } finally {
      await new Promise((r) => site.close(r));
    }

    const one = await visitorAt("Erased");
    const erased = await past(`conversations WHERE id = '${one.conversationId}'`, () => admin("DELETE", `/subjects/${one.subjectId}`));
    expect(erased.status).toBe(200);
    expect(await erased.json()).toMatchObject({ deletedConversations: 1 });
    const own = await visitorAt("Own");
    expect((await past(`conversations WHERE id = '${own.conversationId}'`, () => admin("DELETE", `/conversations/${own.conversationId}`))).status).toBe(204);
    type Visit = Awaited<ReturnType<typeof visitorAt>>;
    // A visitor's deletion says which conversation went and whether it was a request, for the inbox's streams.
    const deletions: [string, (x: Visit) => Promise<unknown>, (x: Visit) => unknown][] = [
      ["Visitor", (x) => deleteOwnedConversation(limited, { tenantId, widgetId: x.widgetId, subjectId: x.subjectId }, x.conversationId), (x) => ({ id: x.conversationId, tenantId, widgetId: x.widgetId, request: false })],
      ["Widget", (x) => deleteWidget(limited, tenantId, x.widgetId), () => true],
      ["Assistant", (x) => deleteAssistant(limited, tenantId, x.assistantId), () => true],
    ];
    for (const [what, remove, answer] of deletions) {
      const x = await visitorAt(what);
      expect(await past(`conversations WHERE id = '${x.conversationId}'`, () => remove(x))).toEqual(answer(x));
      expect(await sql`SELECT 1 FROM conversations WHERE id = ${x.conversationId}`).toHaveLength(0);
    }
    // Lifted for those transactions only.
    expect((await limited<{ statement_timeout: string }[]>`SHOW statement_timeout`)[0]!.statement_timeout).toBe(`${LIMIT_MS}ms`);
  });

  it("erases a person who asks for it in the chat, and ends the old provider's chats when a channel changes provider, past the limit", async () => {
    const assistant = await json(admin("POST", "/assistants", { name: "On a channel" }), 201);
    const { widget } = await json(admin("POST", "/widgets", { kind: "channel", assistantId: assistant.id, name: "Channel" }), 201);
    await json(admin("PUT", `/widgets/${widget.id}/channel`, { provider: "simulator", settings: { dataCommands: true } }), 200);
    const [asks, stays] = ["thr_limits_0001", "thr_limits_0002"];
    for (const id of [asks, stays]) await sql`INSERT INTO channel_threads (id, tenant_id, widget_id, address) VALUES (${id}, ${tenantId}, ${widget.id}, ${`+39${id}`})`;
    await sql`INSERT INTO memories (id, tenant_id, subject_id, content) VALUES ('mem_limits_0001', ${tenantId}, ${channelSubject(asks)}, 'Prefers e-mail')`;
    const [thread] = await sql`SELECT * FROM channel_threads WHERE id = ${asks}`;
    // What the «Yes» in the chat runs, once the question is checked (channelsExtras.test.ts).
    const channels = s.channels!;
    const chat = await channels["context"](thread as never);
    const yes = { id: "cin_limits_0001", kind: "choice", text: "yes", sent_at: new Date() } as never;
    await past("memories WHERE id = 'mem_limits_0001'", () => channels["eraseData"](chat!, yes, { at: new Date(0).toISOString(), choices: [], old: false }, []));
    expect(await sql`SELECT id FROM channel_threads WHERE widget_id = ${widget.id}`).toEqual([{ id: stays }]);
    expect(await sql`SELECT 1 FROM memories WHERE id = 'mem_limits_0001'`).toHaveLength(0);

    const other = { provider: "messenger", settings: { pageId: "100200300" }, secrets: { pageAccessToken: "PAGE-TOKEN", appSecret: "APP-SECRET" } };
    expect((await past(`channel_threads WHERE id = '${stays}'`, () => admin("PUT", `/widgets/${widget.id}/channel`, other))).status).toBe(200);
    expect(await sql`SELECT 1 FROM channel_threads WHERE widget_id = ${widget.id}`).toHaveLength(0);
  });

  it("an office e-mail no address took while the pool is full past the wait is sent at the next round, once", async () => {
    const { conversationId } = await visitorAt("Office");
    await sql`UPDATE conversations SET handoff_at = now() - interval '2 minutes', handoff_asked_at = now() - interval '2 minutes' WHERE id = ${conversationId}`;
    await sql`INSERT INTO handoff_mail_settings (tenant_id, addresses, since) VALUES (${tenantId}, ARRAY['office@example.org'], now() - interval '1 hour')`;
    const taken: string[] = [];
    let refuse = true;
    const mailer = {
      configured: true,
      send: async (mail: { to: string }) => {
        if (!refuse) return void taken.push(mail.to);
        // The mail server refuses, and meanwhile requests take every connection.
        setTimeout(await fillPool(), WAIT_MS + 500);
        throw new Error("refused by the mail server");
      },
    } as unknown as Mailer;
    const deps = { sql: limited, mailer, log: createLogger("silent"), publicBaseUrl: "https://assistant.example.org" };
    expect(await mailWaiting(deps)).toBe(0);
    refuse = false;
    // The next round, once the gap between two e-mails has passed.
    for (const sent of [1, 0]) {
      await sql`UPDATE handoff_mail_settings SET last_sent_at = last_sent_at - interval '1 day' WHERE tenant_id = ${tenantId}`;
      expect(await mailWaiting(deps)).toBe(sent);
    }
    expect(taken).toEqual(["office@example.org"]);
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
