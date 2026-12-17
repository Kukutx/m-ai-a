/**
 * The answer queue's share per organisation (runs/fairQueue.ts): a free place goes to the organisation holding the
 * fewest, so one organisation's burst never starves another's question; and, while another has questions in, one
 * organisation cannot take every place.
 * Runs here are a stub model's answers: each holds its place for a fixed time, as a model call would.
 */
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { generateAdminKey } from "../src/auth/adminKey.js";
import { loadConfig } from "../src/config.js";
import { createSql, type Sql } from "../src/db/pool.js";
import { migrate } from "../src/db/migrate.js";
import { createTenant, insertAdminKey } from "../src/db/store.js";
import { createApp } from "../src/http/app.js";
import { createLogger } from "../src/lib/log.js";
import { ModelRegistry } from "../src/models/registry.js";
import type { ChatChunk, ChatModel, ChatRequest } from "../src/models/types.js";
import { FairSlots, TenantShares } from "../src/runs/fairQueue.js";
import { createServices } from "../src/services.js";

const DB = process.env.TEST_DATABASE_URL;

const sleep = (ms: number) => new Promise((r) => setTimeout(r, ms));

/** A stub model's answer: holds a place for `ms`, then gives it back. Records when it got the place. */
async function answer(slots: FairSlots, tenant: string, ms: number, log: { tenant: string; at: number; order: number }[], t0: number, signal = new AbortController().signal) {
  await slots.acquire(tenant, signal);
  log.push({ tenant, at: Date.now() - t0, order: log.length });
  try {
    await sleep(ms);
  } finally {
    slots.release(tenant);
  }
}

describe("FairSlots", () => {
  it("lets B's single question in at the next free place while A has 50 waiting (measured with a stub model)", async () => {
    const slots = new FairSlots(4);
    const log: { tenant: string; at: number; order: number }[] = [];
    const t0 = Date.now();
    const STEP = 40;
    const burst = Array.from({ length: 50 }, () => answer(slots, "A", STEP, log, t0));
    // B asks once A's burst holds every place and has 46 waiting.
    await sleep(5);
    expect(slots.active).toBe(4);
    expect(slots.waitingFor("A")).toBe(46);
    const asked = Date.now() - t0;
    const b = answer(slots, "B", STEP, log, t0);
    await Promise.all([...burst, b]);

    const bStart = log.find((x) => x.tenant === "B")!;
    // Places A took after B asked and before B got one: at most... none. B takes the first place freed.
    const aAfterAsk = log.filter((x) => x.tenant === "A" && x.order > 3 && x.order < bStart.order);
    expect(aAfterAsk).toEqual([]);
    expect(bStart.order).toBe(4);
    // B waited for one place to free up: about one answer's time, not the burst's (50 answers / 4 places ≈ 13 rounds).
    expect(bStart.at - asked).toBeLessThan(STEP * 2);
    expect(log.filter((x) => x.tenant === "A")).toHaveLength(50);
  });

  it("gives a free place to the organisation holding the fewest, then to the question that waited longest", async () => {
    const slots = new FairSlots(2);
    const got: string[] = [];
    const ac = new AbortController();
    await slots.acquire("A", ac.signal);
    await slots.acquire("A", ac.signal);
    const waits = [
      slots.acquire("A", ac.signal).then(() => got.push("A3")),
      slots.acquire("B", ac.signal).then(() => got.push("B1")),
      slots.acquire("C", ac.signal).then(() => got.push("C1")),
      slots.acquire("B", ac.signal).then(() => got.push("B2")),
    ];
    expect(slots.waiting).toBe(4);
    slots.release("A"); // A 1, B 0, C 0: B waited longer than C
    await sleep(0);
    slots.release("A"); // A 0, B 1, C 0: A's and C's heads hold none; A3 waited longest
    await sleep(0);
    expect(got).toEqual(["B1", "A3"]);
    slots.release("B"); // A 1, B 0, C 0: C1 waited longer than B2
    await sleep(0);
    slots.release("A");
    await sleep(0);
    expect(got).toEqual(["B1", "A3", "C1", "B2"]);
    await Promise.all(waits);
    expect(slots.waiting).toBe(0);
    expect(slots.active).toBe(2);
  });

  it("takes a question out of the queue when it is cancelled, and gives its place to the next", async () => {
    const slots = new FairSlots(1);
    const first = new AbortController();
    await slots.acquire("A", first.signal);
    const cancelled = new AbortController();
    const out = slots.acquire("B", cancelled.signal);
    const next = slots.acquire("C", new AbortController().signal);
    expect(slots.waiting).toBe(2);
    cancelled.abort(new Error("stopped"));
    await expect(out).rejects.toThrow("stopped");
    expect(slots.waiting).toBe(1);
    slots.release("A");
    await next;
    expect(slots.heldBy("C")).toBe(1);
    expect(slots.heldBy("B")).toBe(0);
    // Already cancelled when it asks: refused at once, not queued.
    const gone = new AbortController();
    gone.abort(new Error("gone"));
    await expect(slots.acquire("D", gone.signal)).rejects.toThrow("gone");
    expect(slots.waiting).toBe(0);
  });

  it("has no limit when unset", async () => {
    const slots = new FairSlots();
    for (let i = 0; i < 100; i++) await slots.acquire("A", new AbortController().signal);
    expect(slots.active).toBe(100);
    expect(slots.waiting).toBe(0);
  });
});

describe("TenantShares", () => {
  it("lets an organisation alone past its share, and refuses its new questions past it once another holds a place", () => {
    const shares = new TenantShares(3);
    const a = Array.from({ length: 5 }, () => shares.take("A"));
    expect(a.every(Boolean)).toBe(true);
    expect(shares.take("B")).not.toBeNull();
    expect(shares.take("A")).toBeNull();
    // What A holds stays: nothing is taken back.
    expect(shares.heldBy("A")).toBe(5);
    a[0]!();
    a[0]!(); // twice is harmless
    a[1]!();
    expect(shares.heldBy("A")).toBe(3);
    expect(shares.take("A")).toBeNull();
    a[2]!();
    expect(shares.take("A")).not.toBeNull();
    expect(shares.take("A")).toBeNull();
    // B, below its share, is not refused.
    expect(shares.take("B")).not.toBeNull();
    expect(shares.heldBy("B")).toBe(2);
  });

  it("counts an organisation alone again once the others hold nothing", () => {
    const shares = new TenantShares(1);
    const b = shares.take("B")!;
    expect(shares.take("A")).not.toBeNull();
    expect(shares.take("A")).toBeNull();
    b();
    expect(shares.take("A")).not.toBeNull();
    expect(shares.heldBy("A")).toBe(2);
  });

  it("as a cap, refuses an organisation past it even alone", () => {
    const shares = new TenantShares(3, true);
    const a = [shares.take("A"), shares.take("A"), shares.take("A")];
    expect(a.every(Boolean)).toBe(true);
    expect(shares.take("A")).toBeNull();
    expect(shares.take("B")).not.toBeNull();
    a[0]!();
    expect(shares.take("A")).not.toBeNull();
    expect(shares.take("A")).toBeNull();
  });
});

/** A stub model that answers once released: a run holds its place until then. */
class HeldModel implements ChatModel {
  readonly id = "held";
  readonly provider = "test";
  readonly model = "held";
  private open = false;
  private waiting: (() => void)[] = [];
  available() {
    return true;
  }
  release() {
    this.open = true;
    for (const w of this.waiting.splice(0)) w();
  }
  /** New answers wait again until the next release. */
  hold() {
    this.open = false;
  }
  async *stream(req: ChatRequest): AsyncIterable<ChatChunk> {
    if (!this.open) await new Promise<void>((r) => this.waiting.push(r));
    if (req.signal.aborted) throw req.signal.reason;
    yield { type: "text", text: "An answer." };
    yield { type: "usage", inputTokens: 10, outputTokens: 3 };
  }
}

describe.skipIf(!DB)("a question's place, by organisation (postgres)", () => {
  let sql: Sql;
  let asked = 0;

  beforeAll(async () => {
    sql = createSql(DB!, 5);
    await sql.unsafe("DROP SCHEMA IF EXISTS public CASCADE; CREATE SCHEMA public;");
    await migrate(sql);
  });

  afterAll(async () => {
    await sql?.end({ timeout: 5 });
  });

  /** A server process with 2 answers at once and 4 more waiting, on a model that answers once released. */
  async function server(env: Record<string, string> = {}) {
    const model = new HeldModel();
    const cfg = loadConfig({
      SECRET_KEY: "test-secret-key-0123456789abcdefghijkl", DATABASE_URL: DB, LOG_LEVEL: "silent", SERVE_WIDGET: "false", SERVE_CONSOLE: "false", TRUST_PROXY: "true",
      MAX_CONCURRENT_RUNS: "2", RUN_QUEUE_MAX: "4", ...env,
    });
    const models = new ModelRegistry({ deployments: [{ id: "extractive", provider: "builtin-extractive" }], aliases: { standard: ["extractive"] } });
    models.register(model, ["held"]);
    const s = createServices(cfg, { sql, log: createLogger("silent"), models });
    await s.bus.listen();
    const app = createApp(s);

    const call = async (method: string, path: string, opts: { token?: string; body?: unknown; origin?: string; ip?: string } = {}) => {
      const r = await app.request(path, {
        method,
        headers: {
          ...(opts.token ? { authorization: `Bearer ${opts.token}` } : {}),
          ...(opts.body !== undefined ? { "content-type": "application/json" } : {}),
          ...(opts.origin ? { origin: opts.origin } : {}),
          "x-forwarded-for": opts.ip ?? "198.51.100.30",
        },
        body: opts.body !== undefined ? JSON.stringify(opts.body) : undefined,
      });
      const text = await r.text();
      return { status: r.status, body: text ? JSON.parse(text) : null, text };
    };

    /** An organisation with an assistant on the held model and a widget; `ask()` puts one question in a conversation of its own. */
    const org = async (name: string, origin: string) => {
      const tenantId = await createTenant(sql, name);
      const k = generateAdminKey();
      await insertAdminKey(sql, tenantId, "test", k.hash, k.prefix);
      const admin = async (path: string, body: unknown) => (await call("POST", `/v1/admin${path}`, { token: k.key, body })).body;
      const a = await admin("/assistants", { name, modelAlias: "held", followUps: false, queryRewrite: false });
      const w = await admin("/widgets", { assistantId: a.id, name, allowedOrigins: [origin] });
      return {
        tenantId,
        ask: async () => {
          const n = ++asked;
          const ip = `198.51.100.${n}`;
          const sess = await call("POST", "/v1/sessions", { body: { widgetId: w.widget.id, anonymousId: `anon-${n}-abcdefghijklmnopqrstuv` }, origin, ip });
          const conv = await call("POST", "/v1/conversations", { token: sess.body.token, body: {}, origin, ip });
          return call("POST", `/v1/conversations/${conv.body.id}/runs`, { token: sess.body.token, body: { content: `Question ${n}` }, origin, ip });
        },
      };
    };

    return {
      s,
      org,
      /** Let every answer end and wait for the runs to finish; answers asked later wait again. */
      settle: async () => {
        model.release();
        const end = Date.now() + 10_000;
        while (Date.now() < end && (await sql`SELECT 1 FROM runs WHERE finished_at IS NULL`).length) await sleep(50);
        model.hold();
      },
      close: async () => {
        model.release();
        await s.executor.shutdown(5000);
        await s.bus.close();
      },
    };
  }

  const statuses = async (asks: Promise<{ status: number }>[]) => (await Promise.all(asks)).map((r) => r.status);

  it("lets one organisation alone take every place, then answers busy, as one queue does", async () => {
    const srv = await server();
    try {
      const a = await srv.org("Alfa", "https://a.example.com");
      // 2 writing and 4 waiting: its share (2 + half of 4) does not hold while it is alone.
      const taken: number[] = [];
      for (let i = 0; i < 6; i++) taken.push((await a.ask()).status);
      expect(taken).toEqual([202, 202, 202, 202, 202, 202]);
      expect(srv.s.runShares.heldBy(a.tenantId)).toBe(6);
      const full = await a.ask();
      expect(full.status, full.text).toBe(429);
      expect(full.body.error.code).toBe("busy");
      await srv.settle();
    } finally {
      await srv.close();
    }
  });

  it("refuses an organisation's new questions past its share once another has one in, and keeps the places it holds", async () => {
    const srv = await server();
    try {
      const a = await srv.org("Alfa two", "https://a2.example.com");
      const b = await srv.org("Bravo two", "https://b2.example.org");
      expect(await statuses([a.ask(), a.ask(), a.ask(), a.ask()])).toEqual([202, 202, 202, 202]);
      // B asks while A holds its share: B gets a place.
      expect((await b.ask()).status).toBe(202);
      // The process still has a place (5 of 6 taken), but not for A past its share while B has a question in.
      const over = await a.ask();
      expect(over.status, over.text).toBe(429);
      expect(over.body.error.code).toBe("busy");
      expect(srv.s.runShares.heldBy(a.tenantId)).toBe(4);
      expect((await b.ask()).status).toBe(202);
      // Once the answers end, A is alone again and gets places.
      await srv.settle();
      expect((await a.ask()).status).toBe(202);
      await srv.settle();
    } finally {
      await srv.close();
    }
  });

  it("holds RUN_QUEUE_MAX_PER_TENANT as a cap, for an organisation alone too", async () => {
    const srv = await server({ RUN_QUEUE_MAX_PER_TENANT: "1" });
    try {
      const a = await srv.org("Alfa three", "https://a3.example.com");
      const b = await srv.org("Bravo three", "https://b3.example.org");
      // 2 + 1 places for A, though the process has 6 and no other organisation has a question in.
      expect(await statuses([a.ask(), a.ask(), a.ask()])).toEqual([202, 202, 202]);
      const over = await a.ask();
      expect(over.status, over.text).toBe(429);
      expect(over.body.error.code).toBe("busy");
      expect((await b.ask()).status).toBe(202);
      await srv.settle();
      expect((await a.ask()).status).toBe(202);
      await srv.settle();
    } finally {
      await srv.close();
    }
  });
});
