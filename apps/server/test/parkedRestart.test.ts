/**
 * A deploy keeps the questions that wait: real server processes (test/fixtures/parkServer.ts, stub models only), one
 * killed (SIGKILL, no shutdown) while its run waits for the visitor, another taking the answer and going on; and two
 * processes that both try to continue the same answered run, of which exactly one does. Against Postgres
 * (TEST_DATABASE_URL; its schema is dropped and recreated).
 */
import { spawn, type ChildProcess } from "node:child_process";
import { createServer, type Server } from "node:http";
import { createRequire } from "node:module";
import type { AddressInfo } from "node:net";
import { fileURLToPath, pathToFileURL } from "node:url";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { generateAdminKey } from "../src/auth/adminKey.js";
import { createSql, type Sql } from "../src/db/pool.js";
import { migrate } from "../src/db/migrate.js";
import { createTenant, insertAdminKey } from "../src/db/store.js";
import { answerQuestion } from "../src/runs/inputs.js";

const DB = process.env.TEST_DATABASE_URL;
const ORIGIN = "https://shop.example";
// The TypeScript loader in the server process itself (tsx's command would run it in a child of its own, which a
// SIGKILL of the command leaves running).
const TSX = pathToFileURL(createRequire(import.meta.url).resolve("tsx")).href;
const FIXTURE = fileURLToPath(new URL("./fixtures/parkServer.ts", import.meta.url));

interface Instance {
  child: ChildProcess;
  base: string;
}

describe.skipIf(!DB)("a deploy keeps the questions that wait (server processes, postgres)", () => {
  let sql: Sql;
  let hitServer: Server;
  const hits: string[] = [];
  let adminKey: string;
  let widgetId: string;
  const live = new Set<ChildProcess>();

  /** Starts a server process; resolves once it listens. */
  const instance = (sweepMs = 250) =>
    new Promise<Instance>((resolve, reject) => {
      const child = spawn(process.execPath, ["--import", TSX, FIXTURE], {
        env: { ...process.env, DATABASE_URL: DB!, PARK_SWEEP_MS: String(sweepMs) },
        stdio: ["ignore", "pipe", "pipe"],
      });
      live.add(child);
      let out = "";
      let err = "";
      const timer = setTimeout(() => reject(new Error(`server process did not start: ${err.slice(-2000)}`)), 90_000);
      child.stdout!.on("data", (d: Buffer) => {
        out += d.toString();
        const m = /READY (\d+)/.exec(out);
        if (m) {
          clearTimeout(timer);
          resolve({ child, base: `http://127.0.0.1:${m[1]}` });
        }
      });
      child.stderr!.on("data", (d: Buffer) => (err += d.toString()));
      child.on("exit", (code, signal) => {
        live.delete(child);
        clearTimeout(timer);
        reject(new Error(`server process ended (${code ?? signal}): ${err.slice(-2000)}`));
      });
    });
  /** Killed at once: no shutdown, nothing written on the way out. */
  const kill = async (i: Instance) => {
    if (i.child.exitCode !== null || i.child.signalCode !== null) return;
    const gone = new Promise((r) => i.child.once("exit", r));
    i.child.kill("SIGKILL");
    await gone;
    // Really gone: nothing answers on its port.
    await expect(fetch(`${i.base}/healthz`)).rejects.toThrow();
  };
  const call = async (i: Instance, method: string, path: string, opts: { token?: string; body?: unknown; admin?: boolean } = {}) => {
    const r = await fetch(`${i.base}${path}`, {
      method,
      headers: {
        ...(opts.token ? { authorization: `Bearer ${opts.token}` } : {}),
        ...(opts.admin ? { authorization: `Bearer ${adminKey}` } : { origin: ORIGIN }),
        ...(opts.body !== undefined ? { "content-type": "application/json" } : {}),
      },
      body: opts.body !== undefined ? JSON.stringify(opts.body) : undefined,
    });
    const text = await r.text();
    return { status: r.status, body: text ? JSON.parse(text) : null };
  };
  const ok = async (p: Promise<{ status: number; body: any }>, status: number) => {
    const r = await p;
    expect(r.status, JSON.stringify(r.body)).toBe(status);
    return r.body;
  };
  /** A setup call: created (or done). */
  const made = async (p: Promise<{ status: number; body: any }>) => {
    const r = await p;
    if (r.status >= 300) throw new Error(`${r.status} ${JSON.stringify(r.body)}`);
    return r.body;
  };
  const until = async <T>(f: () => Promise<T | null | undefined | false>, what: string, ms = 20_000): Promise<T> => {
    const deadline = Date.now() + ms;
    while (Date.now() < deadline) {
      const v = await f();
      if (v) return v;
      await new Promise((r) => setTimeout(r, 25));
    }
    throw new Error(`timed out: ${what}`);
  };
  const events = (runId: string) => sql<{ seq: number; type: string; data: Record<string, any> }[]>`SELECT seq, type, data FROM run_events WHERE run_id = ${runId} ORDER BY seq`;
  const parked = async (runId: string) => (await sql`SELECT 1 FROM run_parks WHERE run_id = ${runId}`).length > 0;
  const ask = async (i: Instance, question: string) => {
    const token = (await ok(call(i, "POST", "/v1/sessions", { body: { widgetId, anonymousId: "parked-restart-abcdefghijklmnop" } }), 201)).token as string;
    const conv = (await ok(call(i, "POST", "/v1/conversations", { token, body: {} }), 201)).id as string;
    const runId = (await ok(call(i, "POST", `/v1/conversations/${conv}/runs`, { token, body: { content: question } }), 202)).run.id as string;
    return { token, runId };
  };
  const callIdOf = async (runId: string) =>
    (await until(async () => (await events(runId)).find((e) => e.type === "tool.input_required"), "the question")).data.callId as string;
  /** The run's end: its row, its events (one start, one end, numbered without a gap) and its answer. */
  const ended = async (runId: string) => {
    const run = await until(async () => (await sql`SELECT * FROM runs WHERE id = ${runId} AND finished_at IS NOT NULL`)[0], "end");
    const evs = await until(async () => {
      const e = await events(runId);
      return e.some((x) => /^run\.(completed|failed|cancelled)$/.test(x.type)) && e;
    }, "final event");
    const [m] = await sql<{ content: string; status: string }[]>`SELECT content, status FROM messages WHERE id = ${run.assistant_message_id}`;
    expect(evs.map((e) => e.seq)).toEqual(evs.map((_, n) => n + 1));
    expect(evs.filter((e) => e.type === "run.started")).toHaveLength(1);
    expect(evs.filter((e) => /^run\.(completed|failed|cancelled)$/.test(e.type))).toHaveLength(1);
    expect(await parked(runId)).toBe(false);
    return { run, types: evs.map((e) => e.type), message: m! };
  };

  beforeAll(async () => {
    hitServer = createServer((rq, rs) => {
      rq.resume();
      rq.on("end", () => {
        hits.push(`${rq.method} ${rq.url}`);
        rs.writeHead(200, { "content-type": "application/json" }).end(JSON.stringify({ cancelled: true }));
      });
    });
    await new Promise<void>((r) => hitServer.listen(0, "127.0.0.1", r));
    const base = `http://127.0.0.1:${(hitServer.address() as AddressInfo).port}`;
    sql = createSql(DB!, 4);
    await sql.unsafe("DROP SCHEMA IF EXISTS public CASCADE; CREATE SCHEMA public;");
    await migrate(sql);
    const tenantId = await createTenant(sql, "Parked restart");
    const k = generateAdminKey();
    await insertAdminKey(sql, tenantId, "test", k.hash, k.prefix);
    adminKey = k.key;
    const setup = await instance();
    try {
      const cancel = await made(
        call(setup, "POST", "/v1/admin/actions", {
          admin: true,
          body: {
            name: "cancel_order",
            title: "Cancelling your order",
            description: "Cancel an order.",
            method: "POST",
            url: `${base}/orders/{orderId}/cancel`,
            parameters: { type: "object", properties: { orderId: { type: "string" }, reason: { type: "string" } }, required: ["orderId"] },
            confirm: true,
          },
        }),
      );
      const assistant = await made(call(setup, "POST", "/v1/admin/assistants", { admin: true, body: { name: "Shop", modelAlias: "agent", actionIds: [cancel.id] } }));
      widgetId = (await made(call(setup, "POST", "/v1/admin/widgets", { admin: true, body: { assistantId: assistant.id, name: "Shop", allowedOrigins: [ORIGIN] } }))).widget.id;
    } finally {
      await kill(setup);
    }
  }, 120_000);

  afterAll(async () => {
    hitServer?.close();
    for (const c of [...live]) {
      const gone = new Promise((r) => c.once("exit", r));
      c.kill("SIGKILL");
      await gone;
    }
    await sql?.end({ timeout: 5 });
  });

  it("a server killed while the question waits: another one takes the answer and the run goes on, as without the kill", async () => {
    const a = await instance();
    // Without a kill, for the comparison.
    const plain = await ask(a, "Please cancel it. steps: cancel_order");
    await ok(call(a, "POST", `/v1/runs/${plain.runId}/tool-results`, { token: plain.token, body: { callId: await callIdOf(plain.runId), approved: true } }), 204);
    const expected = await ended(plain.runId);
    expect(expected.run.status).toBe("completed");

    hits.length = 0;
    const { token, runId } = await ask(a, "Please cancel it. steps: cancel_order");
    const callId = await callIdOf(runId);
    await until(() => parked(runId), "parked");
    await kill(a);
    // Nothing ended it: it waits with no process at all.
    expect((await sql`SELECT finished_at FROM runs WHERE id = ${runId}`)[0]!.finished_at).toBeNull();
    const b = await instance();
    await ok(call(b, "POST", `/v1/runs/${runId}/tool-results`, { token, body: { callId, approved: true } }), 204);
    const after = await ended(runId);
    expect(after.run.status).toBe("completed");
    expect(after.types).toEqual(expected.types);
    expect(after.message.content).toBe(expected.message.content);
    expect(after.message.status).toBe(expected.message.status);
    expect([after.run.input_tokens, after.run.output_tokens]).toEqual([expected.run.input_tokens, expected.run.output_tokens]);
    expect(hits).toEqual(["POST /orders/A-42/cancel"]);
    await kill(b);
  }, 180_000);

  it("an answer stored while no server runs is taken up when one starts", async () => {
    const a = await instance();
    hits.length = 0;
    const { runId } = await ask(a, "Please cancel it. steps: cancel_order");
    const callId = await callIdOf(runId);
    await until(() => parked(runId), "parked");
    await kill(a);
    expect(await answerQuestion(sql, runId, callId, { approved: true })).toBe("accepted");
    const b = await instance(60_000);
    const after = await ended(runId);
    expect(after.run.status).toBe("completed");
    expect(hits).toEqual(["POST /orders/A-42/cancel"]);
    await kill(b);
  }, 180_000);

  it("two servers, one answered run: exactly one goes on with it", async () => {
    const [c, d] = await Promise.all([instance(5), instance(5)]);
    for (let round = 0; round < 4; round++) {
      hits.length = 0;
      const { token, runId } = await ask(round % 2 ? c : d, "Please cancel it. steps: cancel_order");
      const callId = await callIdOf(runId);
      await until(() => parked(runId), "parked");
      if (round < 2) {
        // Stored without asking a server to go on: both sweeps find it at once.
        expect(await answerQuestion(sql, runId, callId, { approved: true })).toBe("accepted");
      } else {
        // The same answer sent to both: one is accepted, both try to go on.
        const sent = await Promise.all([c, d].map((i) => call(i, "POST", `/v1/runs/${runId}/tool-results`, { token, body: { callId, approved: true } })));
        expect(sent.map((r) => r.status).sort()).toEqual([204, 409]);
      }
      const after = await ended(runId);
      expect(after.run.status, `round ${round}`).toBe("completed");
      expect(hits, `round ${round}`).toEqual(["POST /orders/A-42/cancel"]);
      expect(after.types.filter((t) => t === "tool.completed"), `round ${round}`).toHaveLength(1);
    }
    await Promise.all([kill(c), kill(d)]);
  }, 240_000);
});
