/**
 * The job queue against Postgres: a job that runs long, in a worker whose other lanes keep ticking, runs once and
 * ends as it should; its lock is renewed while it runs, up to the longest run time, when it is left behind.
 */
import { connect, createServer, type Socket } from "node:net";
import type { Logger } from "pino";
import { afterAll, afterEach, beforeAll, describe, expect, it } from "vitest";
import { createSql, type Sql } from "../src/db/pool.js";
import { migrate } from "../src/db/migrate.js";
import { createTenant } from "../src/db/store.js";
import { enqueueJob, JobWorker, NotThisServer, NotYet, STOPPED_ERROR, type JobRow } from "../src/knowledge/jobs.js";
import { createLogger } from "../src/lib/log.js";
import { purgeExpired } from "../src/lib/retention.js";
import { putJobBack } from "./fixtures/finishedJob.js";

const DB = process.env.TEST_DATABASE_URL;
/** The door to the database, shut and opened again: a port of this file's own, which nothing takes meanwhile. */
const DOOR_PORT = Number(process.env.JOB_WORKER_TEST_PORT ?? 8934);
const log = createLogger(process.env.TEST_LOG ?? "silent");
const sleep = (ms: number) => new Promise((r) => setTimeout(r, ms));

describe.skipIf(!DB)("job worker (postgres)", () => {
  let sql: Sql;
  let tenantId: string;
  /** Handlers held until the test lets them end (ok or with an error). */
  const running: { end: (fail?: boolean) => void }[] = [];
  const handler = () => new Promise<void>((ok, ko) => running.push({ end: (fail) => (fail ? ko(new Error("crawl failed")) : ok()) }));
  const started = async (n: number) => {
    for (let i = 0; i < 300 && running.length < n; i++) await sleep(10);
    expect(running).toHaveLength(n);
  };
  const state = async (id: string) => (await sql<{ status: string; attempts: number }[]>`SELECT status, attempts FROM jobs WHERE id = ${id}`)[0];
  /** The job has run longer than the stale limit (15 minutes) without its lock being renewed. */
  const longAgo = (id: string) => sql`UPDATE jobs SET locked_at = now() - interval '16 minutes' WHERE id = ${id}`;
  /** Its lock was renewed in the last minute. */
  const renewed = async (id: string) => (await sql`SELECT 1 FROM jobs WHERE id = ${id} AND locked_at > now() - interval '1 minute'`).length;

  beforeAll(async () => {
    sql = createSql(DB!, 5);
    await sql.unsafe("DROP SCHEMA IF EXISTS public CASCADE; CREATE SCHEMA public;");
    await migrate(sql);
    tenantId = await createTenant(sql, "Comune");
  });

  afterEach(async () => {
    for (const r of running.splice(0)) r.end();
    await sql`DELETE FROM jobs`;
  });

  afterAll(async () => {
    await sql?.end({ timeout: 5 });
  });

  it("ends a long job once, as succeeded, when another lane of its worker finds it stale meanwhile", async () => {
    const w = new JobWorker(sql, log, { ingest_source: handler, deliver_webhook: async () => {} });
    const id = await enqueueJob(sql, tenantId, "ingest_source", { sourceId: "src_long" });
    const crawl = w.tick(["ingest_source"]);
    await started(1);
    await longAgo(id);
    // The webhook lane ticks and sets it back to queued; the crawl goes on and ends.
    await w.tick(["deliver_webhook"]);
    expect(await state(id)).toEqual({ status: "queued", attempts: 1 });
    running[0]!.end();
    await crawl;
    expect(await state(id)).toEqual({ status: "succeeded", attempts: 1 });
    // Nothing to run again.
    expect(await w.tick(["ingest_source"])).toBe(false);
    expect(running).toHaveLength(1);
  });

  it("fails a long job that keeps failing after its last attempt", async () => {
    const w = new JobWorker(sql, log, { ingest_source: handler, deliver_webhook: async () => {} });
    const id = await enqueueJob(sql, tenantId, "ingest_source", { sourceId: "src_failing" });
    for (let attempt = 1; attempt <= 3; attempt++) {
      await sql`UPDATE jobs SET run_after = now() WHERE id = ${id}`;
      const crawl = w.tick(["ingest_source"]);
      await started(attempt);
      await longAgo(id);
      await w.tick(["deliver_webhook"]);
      running[attempt - 1]!.end(true);
      await crawl;
      expect(await state(id)).toEqual({ status: attempt < 3 ? "queued" : "failed", attempts: attempt });
    }
    await sql`UPDATE jobs SET run_after = now() WHERE id = ${id}`;
    expect(await w.tick(["ingest_source"])).toBe(false);
  });

  it.each(["operator_alert", "operator_escalation"] as const)("tries an alert to the team (%s) again after 30 s, then after a minute, and no more", async (type) => {
    let runs = 0;
    const w = new JobWorker(sql, log, {
      [type]: async () => {
        runs++;
        throw new Error("connection refused");
      },
    });
    const id = await enqueueJob(sql, tenantId, type, { conversationId: "conv_alert" });
    const wait = async () => (await sql<{ s: number }[]>`SELECT extract(epoch FROM run_after - updated_at)::int AS s FROM jobs WHERE id = ${id}`)[0]!.s;
    for (const [attempt, seconds] of [[1, 30], [2, 60]] as const) {
      expect(await w.tick()).toBe(true);
      expect(await state(id)).toEqual({ status: "queued", attempts: attempt });
      expect(await wait()).toBe(seconds);
      // Not before its time.
      expect(await w.tick()).toBe(false);
      await sql`UPDATE jobs SET run_after = now() WHERE id = ${id}`;
    }
    expect(await w.tick()).toBe(true);
    expect(await state(id)).toEqual({ status: "failed", attempts: 3 });
    await sql`UPDATE jobs SET run_after = now() WHERE id = ${id}`;
    expect(await w.tick()).toBe(false);
    expect(runs).toBe(3);
  });

  /** The test's database behind a door: shut, every connection through it ends and new ones are refused, as when PostgreSQL restarts. */
  const door = async () => {
    const url = new URL(DB!);
    const [port, host] = [Number(url.port || 5432), url.hostname];
    const open = new Set<Socket>();
    const server = createServer((c) => {
      const d = connect(port, host);
      for (const [a, b] of [[c, d], [d, c]] as const) {
        open.add(a);
        a.on("error", () => {});
        a.on("close", () => (open.delete(a), b.destroy()));
        a.pipe(b);
      }
    });
    const reopen = () => new Promise<void>((ok) => server.listen(DOOR_PORT, "127.0.0.1", ok));
    await reopen();
    url.hostname = "127.0.0.1";
    url.port = String(DOOR_PORT);
    const through = createSql(url.toString(), 3);
    await through`SELECT 1`;
    const shut = () => (server.close(), open.forEach((s) => s.destroy()));
    return { through, shut, reopen, end: async () => (await through.end({ timeout: 1 }).catch(() => {}), shut()) };
  };
  /** A logger that keeps its warnings: what is said, with the fields. */
  const keeping = () => {
    const warned: [string, Record<string, unknown>][] = [];
    return { warned, watched: Object.assign(Object.create(log) as Logger, { warn: (o: Record<string, unknown>, msg?: string) => void warned.push([String(msg), o]), info: () => {} }) };
  };

  it("a webhook delivery that ended keeps no body: received, given up, left behind by its worker, or ended by an earlier version", async () => {
    const delivery = { webhookId: "whk_x", eventId: "evt_x", event: "message.received", body: '{"data":{"content":"ZAFFERANO"}}' };
    const { body: _, ...rest } = delivery;
    const payload = async (id: string) => (await sql<{ payload: unknown }[]>`SELECT payload FROM jobs WHERE id = ${id}`)[0]!.payload;
    let fails = false;
    const w = new JobWorker(sql, log, { deliver_webhook: async () => void (fails && (await Promise.reject(new Error("HTTP 500")))), ingest_source: async () => {} });
    const received = await enqueueJob(sql, tenantId, "deliver_webhook", delivery);
    await w.tick(["deliver_webhook"]);
    expect([await state(received), await payload(received)]).toEqual([{ status: "succeeded", attempts: 1 }, rest]);

    // One to be tried again keeps it: every attempt sends the same bytes.
    fails = true;
    const refused = await enqueueJob(sql, tenantId, "deliver_webhook", delivery);
    await w.tick(["deliver_webhook"]);
    expect([await state(refused), await payload(refused)]).toEqual([{ status: "queued", attempts: 1 }, delivery]);
    await sql`UPDATE jobs SET attempts = 10, run_after = now() WHERE id = ${refused}`;
    await w.tick(["deliver_webhook"]);
    expect([await state(refused), await payload(refused)]).toEqual([{ status: "failed", attempts: 11 }, rest]);

    const [again, last] = [await enqueueJob(sql, tenantId, "deliver_webhook", delivery), await enqueueJob(sql, tenantId, "deliver_webhook", delivery)];
    await sql`UPDATE jobs SET status = 'running', attempts = CASE WHEN id = ${last} THEN 11 ELSE 1 END, locked_at = now() - interval '16 minutes', run_after = now() + interval '1 hour' WHERE id IN (${again}, ${last})`;
    await w.tick(["ingest_source"]);
    expect([await state(again), await payload(again)]).toEqual([{ status: "queued", attempts: 1 }, delivery]);
    expect([await state(last), await payload(last)]).toEqual([{ status: "failed", attempts: 11 }, rest]);

    // Another job's payload stays as it is; the clean-up takes the bodies left by earlier versions, not a waiting one's.
    const other = await enqueueJob(sql, tenantId, "ingest_source", { sourceId: "src_x", body: "kept" });
    await w.tick(["ingest_source"]);
    const old = await enqueueJob(sql, tenantId, "deliver_webhook", delivery);
    await sql`UPDATE jobs SET status = 'succeeded', updated_at = now() - interval '29 days' WHERE id = ${old}`;
    const [{ at }] = await sql<{ at: Date }[]>`SELECT updated_at AS at FROM jobs WHERE id = ${old}` as [{ at: Date }];
    await purgeExpired(sql, 0);
    expect([await payload(old), await payload(again), await payload(other)]).toEqual([rest, delivery, { sourceId: "src_x", body: "kept" }]);
    // Its 30 days still run from when it ended.
    expect((await sql<{ at: Date }[]>`SELECT updated_at AS at FROM jobs WHERE id = ${old}`)[0]!.at).toEqual(at);
  });

  it.each([100, 1000, 5000])("saves how a job ended once the database is back after %i ms: a failed one has its next attempt 30 s after it failed, one that ended is not run again", { timeout: 60_000 }, async (ms) => {
    const d = await door();
    try {
      const { warned, watched } = keeping();
      let runs = 0;
      const w = new JobWorker(d.through, watched, {
        operator_alert: async () => {
          runs++;
          d.shut();
          setTimeout(d.reopen, ms);
          await d.through`SELECT 1`;
        },
        deliver_webhook: async () => {
          runs++;
          d.shut();
          setTimeout(d.reopen, ms);
        },
      });
      const failed = await enqueueJob(sql, tenantId, "operator_alert", {});
      const at = Date.now();
      expect(await w.tick(["operator_alert"])).toBe(true);
      // The driver itself waits before it connects again, longer after each refusal.
      expect(Date.now() - at).toBeLessThan(ms * 3 + 3000);
      expect(await state(failed)).toEqual({ status: "queued", attempts: 1 });
      const [due] = await sql<{ s: number }[]>`SELECT extract(epoch FROM run_after - now())::float AS s FROM jobs WHERE id = ${failed}`;
      expect(Math.abs(due!.s - (30 - (Date.now() - at) / 1000))).toBeLessThan(1.5);
      expect(warned.map(([msg]) => msg)).toEqual(["job failed", "the end of a job could not be saved: tried again until the database answers"]);

      const done = await enqueueJob(sql, tenantId, "deliver_webhook", {});
      expect(await w.tick(["deliver_webhook"])).toBe(true);
      expect(await state(done)).toEqual({ status: "succeeded", attempts: 1 });
      expect(runs).toBe(2);
    } finally {
      await d.end();
    }
  });

  it("starts the next attempt as soon as the database is back when its time went by meanwhile", { timeout: 60_000 }, async () => {
    const d = await door();
    const now = Date.now;
    try {
      const w = new JobWorker(d.through, log, {
        operator_alert: async () => {
          d.shut();
          // The outage lasts longer than the wait before the next attempt.
          setTimeout(() => ((Date.now = () => now() + 40_000), void d.reopen()), 300);
          throw new Error("the database went away");
        },
      });
      const id = await enqueueJob(sql, tenantId, "operator_alert", {});
      await w.tick();
      expect(await sql`SELECT status, run_after <= now() AS due FROM jobs WHERE id = ${id}`).toEqual([{ status: "queued", due: true }]);
    } finally {
      Date.now = now;
      await d.end();
    }
  });

  it("ends with its server while the database is away, and does not hold on to what the database refuses", { timeout: 60_000 }, async () => {
    const d = await door();
    try {
      const { warned, watched } = keeping();
      const w = new JobWorker(d.through, watched, { operator_alert: async () => (d.shut(), Promise.reject(new Error("gone"))) }, 20);
      const id = await enqueueJob(sql, tenantId, "operator_alert", {});
      w.start();
      for (let i = 0; i < 500 && warned.length < 2; i++) await sleep(10);
      expect(warned).toHaveLength(2);
      const at = Date.now();
      await w.stop();
      expect(Date.now() - at).toBeLessThan(5000);
      expect(warned.at(-1)![0]).toMatch(/could not be saved: it runs again once stale/);
      expect(await state(id)).toEqual({ status: "running", attempts: 1 });
    } finally {
      await d.end();
    }
    // A message PostgreSQL's text does not take is saved without what it refuses.
    const w = new JobWorker(sql, log, { operator_alert: async () => Promise.reject(new Error("bad\0byte")) });
    const id = await enqueueJob(sql, tenantId, "operator_alert", {});
    await sql`DELETE FROM jobs WHERE id <> ${id}`;
    await w.tick();
    expect(await sql`SELECT status, last_error FROM jobs WHERE id = ${id}`).toEqual([{ status: "queued", last_error: "badbyte" }]);
    // One refused for good is left to the stale reset at once: the lane goes on.
    const refusing = new Proxy(sql, {
      apply: (target, self, args: unknown[]) =>
        String((args[0] as string[]).join("?")).includes("'succeeded'") ? Promise.reject(Object.assign(new Error("no"), { code: "23514" })) : Reflect.apply(target as never, self, args),
    });
    const { warned, watched } = keeping();
    const refused = await enqueueJob(sql, tenantId, "operator_escalation", {});
    expect(await new JobWorker(refusing, watched, { operator_escalation: async () => {} }).tick()).toBe(true);
    expect(warned.map(([msg]) => msg)).toEqual([expect.stringMatching(/it runs again once stale/)]);
    expect(await state(refused)).toEqual({ status: "running", attempts: 1 });
  });

  it("a job that cannot run yet waits a moment, with no attempt used up, while the others of its kind go on", async () => {
    let ready = false;
    let broken = true;
    const did: unknown[] = [];
    const worker = new JobWorker(sql, createLogger("silent"), {
      ingest_source: async (job) => {
        if (job.payload.n === 0 && !ready) throw new NotYet("not yet", 5);
        if (job.payload.n === 0 && broken) throw ((broken = false), new Error("failed once"));
        did.push(job.payload.n);
      },
    });
    const id = await enqueueJob(sql, tenantId, "ingest_source", { n: 0 });
    await enqueueJob(sql, tenantId, "ingest_source", { n: 1 });
    expect(await worker.tick()).toBe(true);
    const [job] = await sql<{ status: string; wait: number }[]>`SELECT status, extract(epoch FROM run_after - now())::float8 AS wait FROM jobs WHERE id = ${id}`;
    expect(job!.status).toBe("queued");
    expect(job!.wait).toBeGreaterThan(3);
    expect(job!.wait).toBeLessThanOrEqual(5);
    expect(await worker.tick()).toBe(true);
    expect(did).toEqual([1]);
    expect(await worker.tick()).toBe(false);
    // More times than it has attempts.
    for (let i = 0; i < 4; i++) {
      await sql`UPDATE jobs SET run_after = now() WHERE id = ${id}`;
      expect(await worker.tick()).toBe(true);
    }
    // A failure after that is its first one: tried again.
    ready = true;
    await sql`UPDATE jobs SET run_after = now() WHERE id = ${id}`;
    expect(await worker.tick()).toBe(true);
    expect((await state(id)).status).toBe("queued");
    await sql`UPDATE jobs SET run_after = now() WHERE id = ${id}`;
    expect(await worker.tick()).toBe(true);
    expect(did).toEqual([1, 0]);
    expect((await state(id)).status).toBe("succeeded");
  });

  it("a server that cannot do a job leaves it to another at once, with no attempt used up, and says which attempt fails of how many", async () => {
    const { warned, watched } = keeping();
    const did: string[] = [];
    const cannot = new JobWorker(sql, watched, {
      operator_alert: async (job) => {
        did.push(`cannot ${String(job.payload.n)}`);
        throw new NotThisServer("not my key");
      },
      operator_escalation: async () => void did.push("cannot, a reminder"),
    });
    let fails = 0;
    const can = new JobWorker(sql, watched, {
      operator_alert: async (job) => {
        did.push(`can ${String(job.payload.n)}`);
        if (job.payload.n === 0) throw new Error(`failure ${++fails}`);
      },
    });
    const id = await enqueueJob(sql, tenantId, "operator_alert", { n: 0 });
    for (let n = 1; n < 24; n++) await enqueueJob(sql, tenantId, "operator_alert", { n });
    const reminder = await enqueueJob(sql, tenantId, "operator_escalation", {});
    // It takes one, gives it back, and takes no more of them for a while; it goes on with the other kinds.
    expect(await cannot.tick(["operator_alert"])).toBe(true);
    expect(await cannot.tick(["operator_alert"])).toBe(false);
    expect(await cannot.tick()).toBe(true);
    expect(await state(reminder)).toEqual({ status: "succeeded", attempts: 1 });
    expect(await sql`SELECT count(*)::int AS n FROM jobs WHERE status = 'queued' AND run_after <= now()`).toEqual([{ n: 24 }]);
    while (await can.tick());
    expect(new Set(did.filter((x) => x.startsWith("can "))).size).toBe(24);
    expect(await sql`SELECT count(*)::int AS n FROM jobs WHERE status = 'succeeded'`).toEqual([{ n: 24 }]);
    // Given back once more by a server started later, then failing: three attempts all the same.
    await sql`UPDATE jobs SET run_after = now() WHERE id = ${id}`;
    expect(await new JobWorker(sql, watched, { operator_alert: async () => Promise.reject(new NotThisServer("not my key")) }).tick()).toBe(true);
    for (let i = 0; i < 3; i++) {
      await sql`UPDATE jobs SET run_after = now() WHERE id = ${id}`;
      await can.tick();
    }
    expect(fails).toBe(3);
    expect(await sql`SELECT status, last_error FROM jobs WHERE id = ${id}`).toEqual([{ status: "failed", last_error: "failure 3" }]);
    expect(warned.map(([msg, o]) => [msg, o.attempt, o.of, o.err])).toEqual([
      ["job failed", 1, 3, "failure 1"],
      ["job failed", 2, 3, "failure 2"],
      ["job failed, not tried again", 3, 3, "failure 3"],
    ]);
    // Left behind by its server at the last attempt it had: not one more for those given back.
    await putJobBack(sql, id, "running");
    await sql`UPDATE jobs SET locked_at = now() - interval '16 minutes' WHERE id = ${id}`;
    await can.tick();
    expect((await state(id))!.status).toBe("failed");
  });

  it("fails a job found stale at its last attempt, and has its work ended; one with attempts left is set back as before", async () => {
    const ended: [string, string][] = [];
    const w = new JobWorker(sql, log, { check_suggestions: handler, deliver_webhook: async () => {} }, 1000, undefined, {
      gaveUp: { check_suggestions: async (job: JobRow, error: string) => void ended.push([job.id, error]) },
    });
    // Two checks (2 attempts at most) whose worker stopped: one at its last attempt, one at its first.
    const last = await enqueueJob(sql, tenantId, "check_suggestions", { assistantId: "ast_last" });
    const first = await enqueueJob(sql, tenantId, "check_suggestions", { assistantId: "ast_first" });
    await sql`UPDATE jobs SET status = 'running', attempts = CASE WHEN id = ${last} THEN 2 ELSE 1 END, locked_at = now() - interval '16 minutes' WHERE id IN ${sql([last, first])}`;
    expect(await w.tick(["deliver_webhook"])).toBe(false);
    expect(await state(last)).toEqual({ status: "failed", attempts: 2 });
    expect((await sql<{ last_error: string }[]>`SELECT last_error FROM jobs WHERE id = ${last}`)[0]!.last_error).toBe(STOPPED_ERROR);
    expect(ended).toEqual([[last, STOPPED_ERROR]]);
    expect(await state(first)).toEqual({ status: "queued", attempts: 1 });
    // Not run again: only the one with an attempt left.
    const again = w.tick(["check_suggestions"]);
    await started(1);
    expect(await state(first)).toEqual({ status: "running", attempts: 2 });
    running[0]!.end();
    await again;
    expect(await w.tick(["check_suggestions"])).toBe(false);
    expect(await state(last)).toEqual({ status: "failed", attempts: 2 });
  });

  it("goes on when ending the work of a job failed as stale fails: the job stays failed, a warning says so, the next job runs", async () => {
    const warned: string[] = [];
    const watched = Object.assign(Object.create(log) as Logger, { warn: (_: unknown, msg?: string) => void warned.push(String(msg)) });
    const w = new JobWorker(sql, watched, { check_suggestions: handler }, 1000, undefined, {
      gaveUp: { check_suggestions: async () => Promise.reject(new Error("the database went away")) },
    });
    const stale = await enqueueJob(sql, tenantId, "check_suggestions", { assistantId: "ast_stale" });
    await sql`UPDATE jobs SET status = 'running', attempts = 2, locked_at = now() - interval '16 minutes' WHERE id = ${stale}`;
    const next = await enqueueJob(sql, tenantId, "check_suggestions", { assistantId: "ast_next" });
    const ticking = w.tick(["check_suggestions"]);
    await started(1);
    running[0]!.end();
    expect(await ticking).toBe(true);
    expect(await state(stale)).toEqual({ status: "failed", attempts: 2 });
    expect(await state(next)).toEqual({ status: "succeeded", attempts: 1 });
    expect(warned).toContain("the work of a failed job could not be set failed");
  });

  it("keeps a job failed as stale after its last attempt failed when that attempt ends at last, as it succeeds or fails", async () => {
    const w = new JobWorker(sql, log, { check_suggestions: handler, deliver_webhook: async () => {} });
    const ok = await enqueueJob(sql, tenantId, "check_suggestions", { assistantId: "ast_late_ok" });
    const ko = await enqueueJob(sql, tenantId, "check_suggestions", { assistantId: "ast_late_ko" });
    // Their last attempt (2 at most).
    await sql`UPDATE jobs SET attempts = 1 WHERE id IN ${sql([ok, ko])}`;
    const endsOk = w.tick(["check_suggestions"]);
    await started(1);
    const endsKo = w.tick(["check_suggestions"]);
    await started(2);
    await longAgo(ok);
    await longAgo(ko);
    await w.tick(["deliver_webhook"]);
    const failed = async (id: string) => (await sql`SELECT status, attempts, last_error FROM jobs WHERE id = ${id}`)[0];
    expect(await failed(ok)).toEqual({ status: "failed", attempts: 2, last_error: STOPPED_ERROR });
    running[0]!.end();
    running[1]!.end(true);
    await endsOk;
    await endsKo;
    expect(await failed(ok)).toEqual({ status: "failed", attempts: 2, last_error: STOPPED_ERROR });
    expect(await failed(ko)).toEqual({ status: "failed", attempts: 2, last_error: STOPPED_ERROR });
  });

  it("renews the lock of a job while it runs, so it is never taken for stale", async () => {
    const w = new JobWorker(sql, log, { ingest_source: handler, deliver_webhook: async () => {} }, 1000, undefined, { heartbeatMs: 50 });
    const id = await enqueueJob(sql, tenantId, "ingest_source", { sourceId: "src_beating" });
    const crawl = w.tick(["ingest_source"]);
    await started(1);
    await longAgo(id);
    // Renewed within a beat or two.
    await expect.poll(async () => (await sql`SELECT 1 FROM jobs WHERE id = ${id} AND locked_at > now() - interval '1 minute'`).length, { timeout: 2000 }).toBe(1);
    await w.tick(["deliver_webhook"]);
    // Still running, so another worker cannot claim it.
    expect(await state(id)).toEqual({ status: "running", attempts: 1 });
    const other = new JobWorker(sql, log, { ingest_source: handler });
    expect(await other.tick(["ingest_source"])).toBe(false);
    running[0]!.end();
    await crawl;
    expect(await state(id)).toEqual({ status: "succeeded", attempts: 1 });
    // Not after it ended (each job would leave a query a minute behind): even on a row that looks running.
    await putJobBack(sql, id, "running");
    await longAgo(id);
    await sleep(200);
    expect((await sql`SELECT 1 FROM jobs WHERE id = ${id} AND locked_at > now() - interval '1 minute'`).length).toBe(0);
  });

  it("never renews the lock of a newer attempt: an attempt taken over leaves it alone", async () => {
    const w = new JobWorker(sql, log, { ingest_source: handler }, 1000, undefined, { heartbeatMs: 50 });
    const id = await enqueueJob(sql, tenantId, "ingest_source", { sourceId: "src_taken" });
    const crawl = w.tick(["ingest_source"]);
    await started(1);
    // Another worker took it over (attempt 2), and its lock is now some minutes old.
    const [{ lockedAt }] = await sql<{ lockedAt: Date }[]>`UPDATE jobs SET attempts = 2, locked_at = now() - interval '5 minutes' WHERE id = ${id} RETURNING locked_at AS "lockedAt"`;
    await sleep(250);
    // The first attempt beat several times meanwhile, but not on the newer attempt's lock.
    expect((await sql<{ lockedAt: Date }[]>`SELECT locked_at AS "lockedAt" FROM jobs WHERE id = ${id}`)[0]!.lockedAt).toEqual(lockedAt);
    running[0]!.end();
    await crawl;
    expect(await state(id)).toEqual({ status: "running", attempts: 2 });
  });

  it("leaves a job still running after the longest run time behind: its lane takes the next job, it runs again once stale, and the first attempt's end records nothing", async () => {
    const warned: string[] = [];
    const watched = Object.assign(Object.create(log) as Logger, { warn: (_: unknown, msg?: string) => void warned.push(String(msg)) });
    const ceilings = () => warned.filter((m) => m.includes("JOB_MAX_RUN_MS")).length;
    const w = new JobWorker(sql, watched, { ingest_source: handler }, 1000, undefined, { heartbeatMs: 50, maxRunMs: 500 });
    const id = await enqueueJob(sql, tenantId, "ingest_source", { sourceId: "src_hanging" });
    const next = await enqueueJob(sql, tenantId, "ingest_source", { sourceId: "src_next" });
    const first = w.tick(["ingest_source"]);
    await started(1);
    // Renewed within the limit.
    await longAgo(id);
    await expect.poll(() => renewed(id), { timeout: 2000 }).toBe(1);
    // Past it: the tick ends while the handler still runs, said once; the lock is no longer renewed.
    expect(await first).toBe(true);
    expect(ceilings()).toBe(1);
    expect(await state(id)).toEqual({ status: "running", attempts: 1 });
    await sql`UPDATE jobs SET locked_at = now() - interval '5 minutes' WHERE id = ${id}`;
    await sleep(250);
    expect(await renewed(id)).toBe(0);
    // The lane takes its next job.
    const second = w.tick(["ingest_source"]);
    await started(2);
    running[1]!.end();
    await second;
    expect(await state(next)).toEqual({ status: "succeeded", attempts: 1 });
    // The handler left behind ends before anything took its job over: still nothing recorded.
    running[0]!.end();
    await sleep(200);
    expect(await state(id)).toEqual({ status: "running", attempts: 1 });
    // Stale: set back and run again, by the same worker.
    await longAgo(id);
    const again = w.tick(["ingest_source"]);
    await started(3);
    expect(await state(id)).toEqual({ status: "running", attempts: 2 });
    running[2]!.end();
    await again;
    expect(await state(id)).toEqual({ status: "succeeded", attempts: 2 });
    expect(ceilings()).toBe(1);
  });
});
