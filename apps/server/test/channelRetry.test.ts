/**
 * «Try again» on a channel's texts (1.0.52), with the simulator: one failed part of a long reply goes again alone, two
 * requests at once send it once, nothing goes to a person who blocked the channel, and only those who may reply can ask.
 */
import { createHmac } from "node:crypto";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { generateAdminKey } from "../src/auth/adminKey.js";
import { createLoginCode, createUser, redeemLoginCode } from "../src/auth/console.js";
import { simulatorLog } from "../src/channels/adapters/simulator.js";
import { loadConfig } from "../src/config.js";
import { createSql, type Sql } from "../src/db/pool.js";
import { migrate } from "../src/db/migrate.js";
import { createTenant, insertAdminKey } from "../src/db/store.js";
import { createApp } from "../src/http/app.js";
import type { Services } from "../src/http/env.js";
import { createLogger } from "../src/lib/log.js";
import { ModelRegistry } from "../src/models/registry.js";
import type { ChatChunk, ChatModel, ChatRequest } from "../src/models/types.js";
import { createServices } from "../src/services.js";

const DB = process.env.TEST_DATABASE_URL;
const sleep = (ms: number) => new Promise((r) => setTimeout(r, ms));
async function waitFor<T>(fn: () => Promise<T | null | undefined | false> | T | null | undefined | false, ms = 10_000, what = "condition"): Promise<T> {
  const deadline = Date.now() + ms;
  for (;;) {
    const v = await fn();
    if (v) return v as T;
    if (Date.now() > deadline) throw new Error(`timed out waiting for ${what}`);
    await sleep(40);
  }
}
const PARAS = ["First part of a long answer, here.", "Second part of a long answer, here.", "Third part of a long answer, here."];

class ScriptModel implements ChatModel {
  readonly id = "script";
  readonly provider = "test";
  readonly model = "script";
  available() {
    return true;
  }
  async *stream(req: ChatRequest): AsyncIterable<ChatChunk> {
    yield { type: "text", text: /long/i.test(req.question) ? PARAS.join("\n\n") : `Answer to: ${req.question}` };
    yield { type: "usage", inputTokens: 1, outputTokens: 1 };
  }
}

describe.skipIf(!DB)("channels: sending a text again", () => {
  let sql: Sql;
  let s: Services;
  let app: ReturnType<typeof createApp>;
  let adminKey: string;
  let tenantId: string;
  let widgetId: string;
  let secret: string;
  let seq = 0;
  const req = (method: string, path: string, opts: { token?: string; body?: unknown; raw?: string; headers?: Record<string, string> } = {}) =>
    app.request(path, {
      method,
      headers: { ...(opts.token ? { authorization: `Bearer ${opts.token}` } : {}), ...(opts.body !== undefined || opts.raw !== undefined ? { "content-type": "application/json" } : {}), ...opts.headers },
      body: opts.raw ?? (opts.body !== undefined ? JSON.stringify(opts.body) : undefined),
    });
  const call = async (method: string, path: string, body?: unknown, key = adminKey) => {
    const r = await req(method, `/v1/admin${path}`, { token: key, body });
    const text = await r.text();
    return { status: r.status, body: text ? JSON.parse(text) : null };
  };
  const play = (from: string, text: string) => {
    const raw = JSON.stringify({ messages: [{ id: `m${++seq}-${Date.now()}`, from, text }] });
    return app.request(`/v1/channels/${widgetId}/webhook`, { method: "POST", headers: { "content-type": "application/json", "x-simulator-signature": `sha256=${createHmac("sha256", secret).update(raw).digest("hex")}` }, body: raw });
  };
  const sentTo = (address: string) => simulatorLog.sent(widgetId).filter((x) => x.address === address).map((x) => x.text);
  const convOf = async (address: string) =>
    waitFor(async () => (await sql<{ conversation_id: string | null }[]>`SELECT conversation_id FROM channel_threads WHERE widget_id = ${widgetId} AND address = ${address}`)[0]?.conversation_id, 10_000, "conversation");
  const texts = async (conv: string) => (await call("GET", `/conversations/${conv}/channel?limit=200`)).body.items as { id: string; state: string; error: string | null; text: string; messageId: string | null }[];

  beforeAll(async () => {
    sql = createSql(DB!, 8);
    await sql.unsafe("DROP SCHEMA IF EXISTS public CASCADE; CREATE SCHEMA public;");
    await migrate(sql);
    const cfg = loadConfig({ SECRET_KEY: "test-secret-key-0123456789abcdefghijkl", DATABASE_URL: DB, LOG_LEVEL: "silent", SERVE_WIDGET: "false", SERVE_CONSOLE: "false", OUTBOUND_ALLOW_PRIVATE_NETWORKS: "true", PUBLIC_BASE_URL: "https://assistant.example.com" });
    const models = new ModelRegistry({ deployments: [{ id: "extractive", provider: "builtin-extractive" }], aliases: { standard: ["extractive"], quotes: ["extractive"] } });
    models.register(new ScriptModel(), ["standard"]);
    s = createServices(cfg, { sql, log: createLogger("silent"), models });
    await s.bus.listen();
    app = createApp(s);
    s.channels!.start({ timing: { quietMs: 250, batchMaxMs: 1200, refusedForMs: 800, retryBaseMs: 50, retryMaxMs: 200 } });
    tenantId = await createTenant(sql, "Org");
    const k = generateAdminKey();
    await insertAdminKey(sql, tenantId, "test", k.hash, k.prefix);
    adminKey = k.key;
    const a = await call("POST", "/assistants", { name: "Help", followUps: false, queryRewrite: false });
    const w = await call("POST", "/widgets", { kind: "channel", assistantId: a.body.id, name: "Retry", defaultLocale: "en", theme: { privacyUrl: "https://example.com/privacy" } });
    widgetId = w.body.widget.id;
    expect((await call("PUT", `/widgets/${widgetId}/channel`, { provider: "simulator", settings: { markup: "plain", maxText: 50 } })).status).toBe(200);
    secret = (await call("POST", `/widgets/${widgetId}/channel/reveal`)).body.generated.secret;
    expect((await call("POST", `/widgets/${widgetId}/resume`)).status).toBe(200);
  });

  afterAll(async () => {
    if (!sql) return;
    await s.channels?.stop(1000);
    await s.executor.shutdown(1000);
    await sql.end({ timeout: 5 });
  });

  it("sends again only the part of a long reply the provider did not take", async () => {
    const P = "+390000001";
    await play(P, "hello");
    await waitFor(() => sentTo(P).some((x) => x.includes("Answer to: hello")), 10_000, "first answer");
    await s.channels!.idle();
    const before = sentTo(P).length;
    simulatorLog.failNext(widgetId, { ok: true, id: "x" }, { ok: false, retry: false, error: "HTTP 400: Bad Request" });
    await play(P, "a long one please");
    const conv = await convOf(P);
    const failed = await waitFor(async () => (await texts(conv)).find((i) => i.state === "failed"), 10_000, "the failed part");
    await waitFor(async () => (await texts(conv)).filter((i) => i.messageId === failed.messageId).every((i) => i.state !== "waiting"), 10_000, "the reply settled");
    const parts = (await texts(conv)).filter((i) => i.messageId === failed.messageId);
    expect(parts.length).toBeGreaterThan(1);
    const mid = sentTo(P).length;
    expect(mid - before).toBe(parts.length - 1);
    expect((await call("POST", `/conversations/${conv}/channel/outgoing/${failed.id}/retry`)).status).toBe(200);
    await waitFor(async () => (await texts(conv)).find((i) => i.id === failed.id)?.state === "sent", 10_000, "the part sent again");
    await sleep(600);
    await s.channels!.idle();
    const again = sentTo(P).slice(mid);
    expect(again).toEqual([failed.text]);
  });

  it("sends a text once when «Try again» is asked twice at once", async () => {
    const P = "+390000002";
    await play(P, "hello");
    await waitFor(() => sentTo(P).length >= 1, 10_000, "first answer");
    await s.channels!.idle();
    simulatorLog.failNext(widgetId, { ok: false, retry: false, error: "HTTP 400: Bad Request" });
    await play(P, "second question");
    const conv = await convOf(P);
    const failed = await waitFor(async () => (await texts(conv)).find((i) => i.state === "failed"), 10_000, "the failed text");
    const mid = sentTo(P).length;
    const rs = await Promise.all([1, 2, 3].map(() => call("POST", `/conversations/${conv}/channel/outgoing/${failed.id}/retry`)));
    await waitFor(async () => (await texts(conv)).find((i) => i.id === failed.id)?.state === "sent", 10_000, "sent again");
    await sleep(600);
    await s.channels!.idle();
    expect(sentTo(P).length - mid).toBe(1);
    expect(rs.map((r) => r.status).sort()).toEqual([200, 409, 409]);
    expect(rs.filter((r) => r.status === 409).every((r) => r.body.error.details.reason === "not_retryable")).toBe(true);
  });

  it("does not send again to a person who blocked the channel, and says why", async () => {
    const P = "+390000003";
    await play(P, "hello");
    await waitFor(() => sentTo(P).length >= 1, 10_000, "first answer");
    await s.channels!.idle();
    simulatorLog.failNext(widgetId, { ok: false, retry: false, optedOut: true, error: "HTTP 403: Forbidden: bot was blocked by the user" });
    await play(P, "second question");
    const conv = await convOf(P);
    const failed = await waitFor(async () => (await texts(conv)).find((i) => i.state === "failed"), 10_000, "the refused text");
    const mid = sentTo(P).length;
    // The provider's own words stay the text's error; the person's thread says they asked for no more messages.
    expect(failed.error).toContain("blocked");
    expect((await call("GET", `/conversations/${conv}/channel`)).body.thread.optedOutAt).toBeTruthy();
    const r = await call("POST", `/conversations/${conv}/channel/outgoing/${failed.id}/retry`);
    expect([r.status, r.body.error?.details?.reason]).toEqual([409, "not_retryable"]);
    await sleep(800);
    await s.channels!.idle();
    expect((await texts(conv)).find((i) => i.id === failed.id)).toMatchObject({ state: "failed", error: failed.error });
    expect(sentTo(P).length - mid).toBe(0);
  });

  it("lets only those who may reply ask for a text to be sent again", async () => {
    const P = "+390000004";
    simulatorLog.failNext(widgetId, { ok: false, retry: false, error: "HTTP 400: Bad Request" });
    await play(P, "hello");
    const conv = await convOf(P);
    const failed = await waitFor(async () => (await texts(conv)).find((i) => i.state === "failed"), 10_000, "the failed text");
    for (const role of ["analyst", "editor"] as const) {
      const user = await createUser(sql, tenantId, { email: `${role}-retry@example.com`, name: role, role });
      const token = (await redeemLoginCode(sql, await createLoginCode(sql, user!.id), 1, { ip: null, userAgent: null }))!.token;
      const r = await call("POST", `/conversations/${conv}/channel/outgoing/${failed.id}/retry`, undefined, token);
      expect([role, r.status]).toEqual([role, 403]);
    }
    expect((await texts(conv)).find((i) => i.id === failed.id)?.state).toBe("failed");
  });
});
