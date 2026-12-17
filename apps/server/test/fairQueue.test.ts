/**
 * The answer queue's share per organisation (runs/fairQueue.ts): a free place goes to the organisation holding the
 * fewest, so one organisation's burst never starves another's question; and one organisation cannot take every place.
 * Runs here are a stub model's answers: each holds its place for a fixed time, as a model call would.
 */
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
  it("caps the places one organisation holds, leaving the rest to the others, and gives each back once", () => {
    const shares = new TenantShares(3);
    const a = [shares.take("A"), shares.take("A"), shares.take("A")];
    expect(a.every(Boolean)).toBe(true);
    expect(shares.take("A")).toBeNull();
    const b = shares.take("B");
    expect(b).not.toBeNull();
    a[0]!();
    a[0]!(); // twice is harmless
    expect(shares.heldBy("A")).toBe(2);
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
  async *stream(req: ChatRequest): AsyncIterable<ChatChunk> {
    if (!this.open) await new Promise<void>((r) => this.waiting.push(r));
    if (req.signal.aborted) throw req.signal.reason;
    yield { type: "text", text: "An answer." };
    yield { type: "usage", inputTokens: 10, outputTokens: 3 };
  }
}

describe.skipIf(!DB)("a question's place, by organisation (postgres)", () => {
  let sql: Sql;
  let s: Services;
  let app: ReturnType<typeof createApp>;
  const model = new HeldModel();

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

  /** An organisation with an assistant on the held model and a widget; `ask(n)` puts one question in a conversation of its own. */
  async function org(name: string, origin: string) {
    const tenantId = await createTenant(sql, name);
    const k = generateAdminKey();
    await insertAdminKey(sql, tenantId, "test", k.hash, k.prefix);
    const admin = async (path: string, body: unknown) => (await call("POST", `/v1/admin${path}`, { token: k.key, body })).body;
    const a = await admin("/assistants", { name, modelAlias: "held", followUps: false, queryRewrite: false });
    const w = await admin("/widgets", { assistantId: a.id, name, allowedOrigins: [origin] });
    return {
      ask: async (n: number) => {
        const ip = `198.51.100.${n}`;
        const sess = await call("POST", "/v1/sessions", { body: { widgetId: w.widget.id, anonymousId: `anon-${name}-${n}-abcdefghijklmnop` }, origin, ip });
        const conv = await call("POST", "/v1/conversations", { token: sess.body.token, body: {}, origin, ip });
        return call("POST", `/v1/conversations/${conv.body.id}/runs`, { token: sess.body.token, body: { content: `Question ${n}` }, origin, ip });
      },
    };
  }

  beforeAll(async () => {
    sql = createSql(DB!, 5);
    await sql.unsafe("DROP SCHEMA IF EXISTS public CASCADE; CREATE SCHEMA public;");
    await migrate(sql);
    const cfg = loadConfig({
      SECRET_KEY: "test-secret-key-0123456789abcdefghijkl", DATABASE_URL: DB, LOG_LEVEL: "silent", SERVE_WIDGET: "false", SERVE_CONSOLE: "false", TRUST_PROXY: "true",
      // 2 answers at once and 4 more waiting; one organisation holds at most 2 + 1.
      MAX_CONCURRENT_RUNS: "2", RUN_QUEUE_MAX: "4", RUN_QUEUE_MAX_PER_TENANT: "1",
    });
    const models = new ModelRegistry({ deployments: [{ id: "extractive", provider: "builtin-extractive" }], aliases: { standard: ["extractive"] } });
    models.register(model, ["held"]);
    s = createServices(cfg, { sql, log: createLogger("silent"), models });
    await s.bus.listen();
    app = createApp(s);
  });

  afterAll(async () => {
    model.release();
    await s?.executor.shutdown(5000);
    await sql?.end({ timeout: 5 });
  });

  it("refuses an organisation's question past its share as busy, while another organisation still gets a place", async () => {
    const a = await org("Alfa", "https://a.example.com");
    const b = await org("Bravo", "https://b.example.org");
    const taken = [await a.ask(1), await a.ask(2), await a.ask(3)];
    expect(taken.map((r) => r.status)).toEqual([202, 202, 202]);
    const over = await a.ask(4);
    expect(over.status, over.text).toBe(429);
    expect(over.body.error.code).toBe("busy");
    // The process has room (2 + 4 places, 3 taken): B is not refused for A's burst.
    expect((await b.ask(5)).status).toBe(202);
    expect(s.runShares.heldBy((await sql<{ id: string }[]>`SELECT id FROM tenants WHERE name = 'Alfa'`)[0]!.id)).toBe(3);
    // Once A's answers end, its places are back.
    model.release();
    const end = Date.now() + 10_000;
    while (Date.now() < end && (await sql`SELECT 1 FROM runs WHERE finished_at IS NULL`).length) await sleep(50);
    expect((await a.ask(6)).status).toBe(202);
  });
});
