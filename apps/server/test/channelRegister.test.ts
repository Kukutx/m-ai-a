/**
 * What Telegram holds against what is saved (1.0.52): the readiness check says `not_registered` until the provider holds
 * this server's address for the saved connection, whatever a later check, test message or send found; switching on
 * through the API registers as the console does; two saves at nearly the same time end with Telegram and the saved
 * connection alike. A local stand-in of the Bot API; no outside call.
 */
import { createServer, type IncomingMessage, type Server, type ServerResponse } from "node:http";
import type { AddressInfo } from "node:net";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { generateAdminKey } from "../src/auth/adminKey.js";
import { telegram } from "../src/channels/adapters/telegram.js";
import { connectionDeps, reachFingerprint, registerConnection, registerIfStale } from "../src/channels/store.js";
import { loadConfig } from "../src/config.js";
import { createSql, type Sql } from "../src/db/pool.js";
import { migrate } from "../src/db/migrate.js";
import { createTenant, insertAdminKey, type WidgetRow } from "../src/db/store.js";
import { createApp } from "../src/http/app.js";
import type { Services } from "../src/http/env.js";
import { createLogger } from "../src/lib/log.js";
import { ModelRegistry } from "../src/models/registry.js";
import type { ChatChunk, ChatModel, ChatRequest } from "../src/models/types.js";
import { createServices } from "../src/services.js";

const DB = process.env.TEST_DATABASE_URL;

/** Waits until `done()`; ten seconds without it is a failure that says what was missing. */
async function until(done: () => boolean, what: string): Promise<void> {
  for (const end = Date.now() + 10_000; !done(); await new Promise((r) => setTimeout(r, 20))) {
    if (Date.now() > end) throw new Error(`timed out waiting for ${what}`);
  }
}
const ENV = { SECRET_KEY: "test-secret-key-0123456789abcdefghijkl", DATABASE_URL: DB, LOG_LEVEL: "silent", SERVE_WIDGET: "false", SERVE_CONSOLE: "false", PUBLIC_BASE_URL: "https://assistant.example.com" };

class EchoModel implements ChatModel {
  readonly id = "echo";
  readonly provider = "test";
  readonly model = "echo";
  available() {
    return true;
  }
  async *stream(req: ChatRequest): AsyncIterable<ChatChunk> {
    yield { type: "text", text: `Answer to: ${req.question}` };
  }
}

/** The Bot API as far as these tests need it: tokens it takes, each bot's webhook, a refusal, a slow setWebhook. */
function bots() {
  const valid = new Set<string>();
  const hooks = new Map<string, { url: string; secret: string }>();
  let refuseSetWebhook = false;
  const slow = new Map<string, number>();
  /** After applying a token's setWebhook, answer only this much later (the provider answering out of order). */
  const answerLate = new Map<string, number>();
  /** The n-th setWebhook of a token (1 = its first) is refused with a 429. */
  const refuseNth = new Map<string, Set<number>>();
  const seen = new Map<string, number>();
  /** Tokens in the order Telegram applied their setWebhook. */
  const applied: string[] = [];
  const calls: string[] = [];
  const server: Server = createServer((req: IncomingMessage, res: ServerResponse) => {
    let raw = "";
    req.on("data", (c) => (raw += c));
    req.on("end", () => {
      const path = req.url ?? "";
      const body = raw ? (JSON.parse(raw) as Record<string, unknown>) : null;
      calls.push(path);
      const send = (status: number, out: unknown) => res.writeHead(status, { "content-type": "application/json" }).end(JSON.stringify(out));
      const [, token, method] = /^\/bot([^/]+)\/(\w+)$/.exec(path) ?? [];
      if (!token || !valid.has(token)) return send(401, { ok: false, error_code: 401, description: "Unauthorized" });
      const bot = token.split(":")[0]!;
      if (method === "getMe") return send(200, { ok: true, result: { id: Number(bot), is_bot: true, username: `desk_${bot}_bot` } });
      if (method === "setWebhook") {
        if (refuseSetWebhook) return send(400, { ok: false, error_code: 400, description: "Bad Request: bad webhook: Failed to resolve host" });
        const n = (seen.get(token) ?? 0) + 1;
        seen.set(token, n);
        if (refuseNth.get(token)?.has(n)) return send(429, { ok: false, error_code: 429, description: "Too Many Requests: retry after 1", parameters: { retry_after: 1 } });
        setTimeout(() => {
          hooks.set(bot, { url: String(body?.url), secret: String(body?.secret_token) });
          applied.push(token);
          setTimeout(() => send(200, { ok: true, result: true }), answerLate.get(token) ?? 0);
        }, slow.get(token) ?? 0);
        return;
      }
      if (method === "deleteWebhook") hooks.delete(bot);
      if (method === "getWebhookInfo") return send(200, { ok: true, result: { url: hooks.get(bot)?.url ?? "", pending_update_count: 0 } });
      if (method === "sendMessage" && String(body?.chat_id) === "400") return send(400, { ok: false, error_code: 400, description: "Bad Request: chat not found" });
      if (method === "sendMessage") return send(200, { ok: true, result: { message_id: 1, date: 0, chat: { id: body?.chat_id, type: "private" } } });
      return send(200, { ok: true, result: true });
    });
  });
  return {
    valid,
    hooks,
    calls,
    refuse: (v: boolean) => (refuseSetWebhook = v),
    slow,
    answerLate,
    refuseNth,
    applied,
    start: () => new Promise<number>((ok) => server.listen(0, "127.0.0.1", () => ok((server.address() as AddressInfo).port))),
    close: () => server.close(),
  };
}

describe.skipIf(!DB)("channels: what Telegram holds against what is saved", () => {
  let sql: Sql;
  let s: Services;
  let app: ReturnType<typeof createApp>;
  let adminKey: string;
  let assistantId: string;
  const req = (method: string, path: string, opts: { token?: string; body?: unknown; raw?: string; headers?: Record<string, string> } = {}) =>
    app.request(path, {
      method,
      headers: { ...(opts.token ? { authorization: `Bearer ${opts.token}` } : {}), ...(opts.body !== undefined || opts.raw ? { "content-type": "application/json" } : {}), ...opts.headers },
      body: opts.raw ?? (opts.body !== undefined ? JSON.stringify(opts.body) : undefined),
    });
  const admin = async (method: string, path: string, body?: unknown, status?: number) => {
    const r = await req(method, `/v1/admin${path}`, { token: adminKey, body });
    const text = await r.text();
    if (status !== undefined) expect(r.status, text).toBe(status);
    return text ? JSON.parse(text) : null;
  };
  let nextUpdate = 700_000_000;
  const update = (chat: number) =>
    JSON.stringify({ update_id: ++nextUpdate, message: { message_id: nextUpdate, from: { id: chat, is_bot: false, first_name: "Ada" }, chat: { id: chat, type: "private" }, date: Math.floor(Date.now() / 1000), text: "hi" } });

  beforeAll(async () => {
    sql = createSql(DB!, 5);
    await sql.unsafe("DROP SCHEMA IF EXISTS public CASCADE; CREATE SCHEMA public;");
    await migrate(sql);
    const cfg = loadConfig({ ...ENV, OUTBOUND_ALLOW_PRIVATE_NETWORKS: "true" });
    const models = new ModelRegistry({ deployments: [], aliases: { standard: [] } });
    models.register(new EchoModel(), ["standard"]);
    s = createServices(cfg, { sql, log: createLogger("silent"), models });
    await s.bus.listen();
    app = createApp(s);
    s.channels!.start({ timing: { quietMs: 150, batchMaxMs: 600, retryBaseMs: 50, retryMaxMs: 200 } });
    const tenantId = await createTenant(sql, "Org");
    const k = generateAdminKey();
    await insertAdminKey(sql, tenantId, "test", k.hash, k.prefix);
    adminKey = k.key;
    assistantId = (await admin("POST", "/assistants", { name: "Help", followUps: false, queryRewrite: false }, 201)).id;
  });

  afterAll(async () => {
    if (!sql) return;
    await s.channels?.stop(1000);
    await s.executor.shutdown(1000);
    await sql.end({ timeout: 5 });
  });

  /** A Telegram channel on the stand-in, saved with `first`, registered and switched on. */
  async function onChannel(t: ReturnType<typeof bots>, port: number, first: string, name: string) {
    t.valid.add(first);
    const w = await admin("POST", "/widgets", { kind: "channel", assistantId, name, defaultLocale: "en" }, 201);
    const id = w.widget.id as string;
    const save = (secrets: Record<string, string>) => admin("PUT", `/widgets/${id}/channel`, { provider: "telegram", settings: { apiBaseUrl: `http://127.0.0.1:${port}` }, secrets }, 200);
    await save({ botToken: first });
    await admin("POST", `/widgets/${id}/channel/register`, undefined, 200);
    await admin("POST", `/widgets/${id}/resume`, undefined, 200);
    const item = async () => (await admin("GET", `/widgets/${id}/readiness`, undefined, 200)).items.find((i: { id: string }) => i.id === "channel");
    const sent = () => t.calls.filter((p) => p.endsWith("/sendMessage")).length;
    // A call of the bot's, with the secret Telegram holds for it. One that passes is over once its answer reached
    // Telegram: the call is answered at once and the answer goes out later, so a token the test revokes before that
    // makes the send fail, and its error replaces the one the test then looks for.
    const call = async (bot: string) => {
      const before = sent();
      const res = await req("POST", `/v1/channels/${id}/webhook`, { raw: update(4242), headers: { "x-telegram-bot-api-secret-token": t.hooks.get(bot)!.secret } });
      if (res.status === 200) await until(() => sent() > before, "the answer to the bot's call");
      return res;
    };
    return { id, save, item, call };
  }

  it("keeps a refused register in the readiness check after a «Test connection» and a test message that work, until a register works", async () => {
    const t = bots();
    const port = await t.start();
    try {
      const OLD = "611000111:AAH-first-token-abcdefghijklmnopq";
      const NEW = "611000111:AAH-second-token-abcdefghijklmnop";
      const c = await onChannel(t, port, OLD, "refused then checked");
      expect((await c.call("611000111")).status).toBe(200);
      expect(await c.item()).toMatchObject({ state: "ok" });
      // The same bot's new token while on; Telegram refuses setWebhook this time (getMe works).
      t.valid.delete(OLD);
      t.valid.add(NEW);
      t.refuse(true);
      expect((await c.save({ botToken: NEW })).register).toMatchObject({ ok: false, code: "refused" });
      expect(await c.item()).toMatchObject({ state: "todo", reason: "not_registered" });
      expect((await c.call("611000111")).status).toBe(401);
      // «Test connection» and a test message on the saved values work; Telegram still holds the old secret.
      expect(await admin("POST", `/widgets/${c.id}/channel/check`, {}, 200)).toMatchObject({ ok: true });
      expect(await admin("POST", `/widgets/${c.id}/channel/test`, { to: "4242", text: "Test" }, 200)).toMatchObject({ ok: true });
      expect((await c.call("611000111")).status).toBe(401);
      expect(await c.item()).toMatchObject({ state: "todo", reason: "not_registered" });
      expect((await admin("GET", `/widgets/${c.id}/channel`, undefined, 200)).status).toMatchObject({ lastError: expect.stringMatching(/^register: refused/), lastErrorAbout: "register" });
      // A send that fails replaces the last error; Telegram still holds the old secret, and the check still says so.
      expect(await admin("POST", `/widgets/${c.id}/channel/test`, { to: "400", text: "Test" }, 200)).toMatchObject({ ok: false });
      expect((await admin("GET", `/widgets/${c.id}/channel`, undefined, 200)).status).toMatchObject({ lastError: expect.stringMatching(/chat not found/), lastErrorAbout: "send" });
      expect(await c.item()).toMatchObject({ state: "todo", reason: "not_registered" });
      // A register that works: Telegram holds the new secret, and the check says so.
      t.refuse(false);
      expect(await admin("POST", `/widgets/${c.id}/channel/register`, undefined, 200)).toMatchObject({ ok: true });
      expect((await c.call("611000111")).status).toBe(200);
      expect(await c.item()).toMatchObject({ state: "ok" });
      expect((await admin("GET", `/widgets/${c.id}/channel`, undefined, 200)).status.lastError).toBeNull();
      // The server moved (another PUBLIC_BASE_URL): Telegram still calls the old address.
      const moved = createServices(loadConfig({ ...ENV, OUTBOUND_ALLOW_PRIVATE_NETWORKS: "true", PUBLIC_BASE_URL: "https://moved.example.com" }), { sql, log: createLogger("silent"), models: new ModelRegistry({ deployments: [], aliases: { standard: [] } }) });
      try {
        const r = await createApp(moved).request(`/v1/admin/widgets/${c.id}/readiness`, { headers: { authorization: `Bearer ${adminKey}` } });
        expect((await r.json()).items.find((i: { id: string }) => i.id === "channel")).toMatchObject({ state: "todo", reason: "not_registered" });
      } finally {
        await moved.executor.shutdown(1000);
      }
      // A register that fails leaves what Telegram holds unknown: the check says so until one works.
      t.refuse(true);
      expect(await admin("POST", `/widgets/${c.id}/channel/register`, undefined, 200)).toMatchObject({ ok: false, code: "refused" });
      expect(await c.item()).toMatchObject({ state: "todo", reason: "not_registered" });
      t.refuse(false);
      // A «Test connection» Telegram refuses is the last error, said as a check's.
      t.valid.delete(NEW);
      expect(await admin("POST", `/widgets/${c.id}/channel/check`, {}, 200)).toMatchObject({ ok: false });
      expect((await admin("GET", `/widgets/${c.id}/channel`, undefined, 200)).status).toMatchObject({ lastError: expect.stringMatching(/^check: /), lastErrorAbout: "check" });
    } finally {
      t.close();
    }
  });

  it("registers a token saved while off when the channel is switched on through the API, and stays off when Telegram refuses", async () => {
    const t = bots();
    const port = await t.start();
    try {
      const OLD = "622000111:AAH-first-token-abcdefghijklmnopq";
      const NEW = "622000111:AAH-second-token-abcdefghijklmnop";
      const NEWER = "622000111:AAH-third-token-abcdefghijklmnopq";
      const c = await onChannel(t, port, OLD, "saved while off");
      await admin("POST", `/widgets/${c.id}/pause`, { mode: "notice" }, 200);
      t.valid.delete(OLD);
      t.valid.add(NEW);
      // Off: nothing is set at Telegram on save.
      expect((await c.save({ botToken: NEW })).register).toBeNull();
      const setWebhooks = () => t.calls.filter((p) => p.endsWith("/setWebhook")).length;
      const before = setWebhooks();
      await admin("POST", `/widgets/${c.id}/resume`, undefined, 200);
      expect(setWebhooks()).toBe(before + 1);
      expect((await c.call("622000111")).status).toBe(200);
      expect(await c.item()).toMatchObject({ state: "ok" });
      // Switching on again with nothing changed sets nothing.
      await admin("POST", `/widgets/${c.id}/pause`, { mode: "notice" }, 200);
      await admin("POST", `/widgets/${c.id}/resume`, undefined, 200);
      expect(setWebhooks()).toBe(before + 1);
      // Another token while off, and Telegram refuses: the channel stays off, and the reason is given.
      await admin("POST", `/widgets/${c.id}/pause`, { mode: "notice" }, 200);
      t.valid.add(NEWER);
      await c.save({ botToken: NEWER });
      t.refuse(true);
      const refused = await admin("POST", `/widgets/${c.id}/resume`, undefined, 409);
      expect(refused.error.details.reason).toBe("not_registered");
      expect((await admin("GET", `/widgets/${c.id}`, undefined, 200)).paused).not.toBeNull();
      t.refuse(false);
      // A channel already on is left as it is, also while Telegram lacks the saved connection: nothing is tried, it stays on.
      await admin("POST", `/widgets/${c.id}/resume`, undefined, 200);
      const NEWEST = "622000111:AAH-fourth-token-abcdefghijklmno";
      t.valid.add(NEWEST);
      t.refuse(true);
      expect((await c.save({ botToken: NEWEST })).register).toMatchObject({ ok: false });
      const tried = setWebhooks();
      expect((await admin("POST", `/widgets/${c.id}/resume`, undefined, 200)).paused).toBeNull();
      expect(setWebhooks()).toBe(tried);
      expect(await c.item()).toMatchObject({ state: "todo", reason: "not_registered" });
      t.refuse(false);
    } finally {
      t.close();
    }
  });

  it("ends with Telegram and the saved connection alike after two saves at nearly the same time, the first register slower", async () => {
    const t = bots();
    const port = await t.start();
    try {
      const OLD = "633000111:AAH-first-token-abcdefghijklmnopq";
      const A = "633000111:AAH-tokenA-abcdefghijklmnopqrstu";
      const B = "633000111:AAH-tokenB-abcdefghijklmnopqrstu";
      const c = await onChannel(t, port, OLD, "two saves");
      t.valid.add(A);
      t.valid.add(B);
      t.slow.set(A, 400);
      const pa = c.save({ botToken: A });
      await new Promise((r) => setTimeout(r, 60));
      const pb = c.save({ botToken: B });
      const [ra, rb] = await Promise.all([pa, pb]);
      expect(ra.register).toMatchObject({ ok: true });
      // One register at a time (1.0.55): the first, finding B saved meanwhile, set B too; the second then had nothing to do.
      expect(rb.register === null || rb.register.ok === true, JSON.stringify(rb.register)).toBe(true);
      // The bot's calls pass with what Telegram holds, which is what is saved.
      expect((await c.call("633000111")).status).toBe(200);
      expect(await c.item()).toMatchObject({ state: "ok" });
    } finally {
      t.close();
    }
  });

  it("registers one at a time: Telegram answering out of order and a refused re-register leave no newer fingerprint over an older secret", async () => {
    // R1 of #164's re-check: A's register is slow, B's is applied before A's answer but answered late, and B's second
    // try is refused. Registers that overlapped recorded B as registered while Telegram held A's secret (401).
    const t = bots();
    const port = await t.start();
    try {
      const OLD = "666000111:AAH-first-token-abcdefghijklmnopq";
      const A = "666000111:AAH-tokenA-abcdefghijklmnopqrstu";
      const B = "666000111:AAH-tokenB-abcdefghijklmnopqrstu";
      const c = await onChannel(t, port, OLD, "out of order");
      t.valid.add(A);
      t.valid.add(B);
      t.slow.set(A, 400);
      t.answerLate.set(B, 1200);
      t.refuseNth.set(B, new Set([2]));
      const pa = c.save({ botToken: A });
      await new Promise((r) => setTimeout(r, 60));
      const pb = c.save({ botToken: B });
      await Promise.all([pa, pb]);
      // Whatever each answer said: the bot's calls pass with the secret Telegram holds, or the check says it is not set.
      const status = (await c.call("666000111")).status;
      const item = await c.item();
      expect(status === 200 || item.state !== "ok", `call ${status}, readiness ${JSON.stringify(item)}`).toBe(true);
      // And here, one at a time, the last setWebhook applied is the saved token's.
      expect(t.applied.at(-1)).toBe(B);
      expect(status).toBe(200);
      expect(item).toMatchObject({ state: "ok" });
    } finally {
      t.close();
    }
  });

  it("lets a register wait for one in progress on the same channel, in another process too", async () => {
    const t = bots();
    const port = await t.start();
    try {
      const OLD = "688000111:AAH-first-token-abcdefghijklmnopq";
      const c = await onChannel(t, port, OLD, "lock held");
      const setWebhooks = () => t.calls.filter((p) => p.endsWith("/setWebhook")).length;
      const before = setWebhooks();
      let done = false;
      // Another process holds the channel's register lock: this register waits for it.
      await sql.begin(async (tx) => {
        await tx`SELECT pg_advisory_xact_lock(hashtextextended(${`channel-register:${c.id}`}, 0))`;
        void admin("POST", `/widgets/${c.id}/channel/register`, undefined, 200).then(() => (done = true));
        await new Promise((r) => setTimeout(r, 400));
        expect(done).toBe(false);
        expect(setWebhooks()).toBe(before);
      });
      await (async () => {
        for (let i = 0; i < 100 && !done; i++) await new Promise((r) => setTimeout(r, 30));
      })();
      expect(done).toBe(true);
      expect(setWebhooks()).toBe(before + 1);
    } finally {
      t.close();
    }
  });

  it("sets a channel's address with one database connection, and leaves it free after a register that breaks off", async () => {
    const t = bots();
    const port = await t.start();
    const one = createSql(DB!, 1);
    try {
      const a = await onChannel(t, port, "699000111:AAH-first-token-abcdefghijklmnopq", "one connection, first");
      const b = await onChannel(t, port, "699000222:AAH-first-token-abcdefghijklmnopq", "one connection, second");
      const [first, second] = await Promise.all([a.id, b.id].map(async (id) => (await sql<WidgetRow[]>`SELECT * FROM widgets WHERE id = ${id}`)[0]!));
      const signal = AbortSignal.timeout(10_000);
      const deps = connectionDeps(s);
      const inTime = <T>(p: Promise<T>) => Promise.race([p, new Promise<"waits for ever">((r) => setTimeout(() => r("waits for ever"), 8_000))]);
      // The same channel twice and another one, all at once.
      expect(await inTime(Promise.all([first!, first!, second!].map((w) => registerConnection(one, deps, w, telegram, signal))))).toMatchObject([{ ok: true }, { ok: true }, { ok: true }]);
      expect(await inTime(registerIfStale(one, deps, first!, signal))).toBeNull();
      // A register that breaks off gives back both the connection and the channel's turn.
      const broken = { ...telegram, register: () => Promise.reject(new Error("broke off")) };
      await expect(inTime(registerConnection(one, deps, first!, broken, signal))).rejects.toThrow("broke off");
      expect(await inTime(registerConnection(sql, deps, first!, telegram, signal))).toMatchObject({ ok: true });
      const held = () => inTime(one`SELECT count(*)::int AS n FROM pg_locks WHERE locktype = 'advisory' AND pid = pg_backend_pid()`);
      expect(await held()).toEqual([{ n: 0 }]);
      // The time limit stops the lock's statement just as the lock is given: the call fails, and the lock does not stay.
      const late = {
        reserve: async () => {
          const conn = await one.reserve();
          let first = true;
          const query = async (text: TemplateStringsArray, ...values: never[]) => {
            const rows = await conn(text, ...values);
            if (first) {
              first = false;
              throw new Error("stopped at the time limit");
            }
            return rows;
          };
          return Object.assign(query, { release: () => conn.release() });
        },
      } as unknown as Sql;
      await expect(inTime(registerConnection(late, deps, first!, telegram, signal))).rejects.toThrow("stopped at the time limit");
      expect(await held()).toEqual([{ n: 0 }]);
    } finally {
      t.close();
      await one.end({ timeout: 1 });
    }
  });

  it("sets nothing at Telegram for a change it does not see, and lets two saves of one channel follow each other", async () => {
    const t = bots();
    const port = await t.start();
    try {
      const c = await onChannel(t, port, "655000111:AAH-first-token-abcdefghijklmnopq", "saves in turn");
      const setWebhooks = () => t.calls.filter((p) => p.endsWith("/setWebhook")).length;
      const before = setWebhooks();
      const put = (settings: Record<string, unknown>) => admin("PUT", `/widgets/${c.id}/channel`, { provider: "telegram", settings, secrets: {} }, 200);
      // «typing» does not reach Telegram: nothing is set there, and the check stays ok.
      expect((await put({ typing: false })).register).toBeNull();
      expect(setWebhooks()).toBe(before);
      expect(await c.item()).toMatchObject({ state: "ok" });
      // A save while another holds the channel: it waits, then builds on what the other saved (nothing is lost).
      let saved: Promise<unknown> | undefined;
      await sql.begin(async (tx) => {
        await tx`SELECT 1 FROM channel_connections WHERE widget_id = ${c.id} FOR UPDATE`;
        saved = put({ groups: true });
        await new Promise((r) => setTimeout(r, 300));
        await tx`UPDATE channel_connections SET settings = jsonb_set(settings, '{typing}', 'true') WHERE widget_id = ${c.id}`;
      });
      await saved;
      const [row] = await sql<{ settings: Record<string, unknown> }[]>`SELECT settings FROM channel_connections WHERE widget_id = ${c.id}`;
      expect(row!.settings).toMatchObject({ groups: true, typing: true });
      expect(setWebhooks()).toBe(before);
    } finally {
      t.close();
    }
  });

  it("fingerprints what the provider is called with, PUBLIC_BASE_URL included, never the values themselves", () => {
    const conn = { settings: { apiBaseUrl: "https://api.telegram.org" }, secrets: { botToken: "644000111:AAH-token-abcdefghijklmnopqrstuvw", webhookSecret: "whs-first-value" }, webhookUrl: "https://a.example.com/v1/channels/w/webhook" };
    const fp = reachFingerprint(telegram, conn);
    expect(fp).not.toContain("644000111");
    expect(fp).not.toContain("whs-first-value");
    expect(reachFingerprint(telegram, { ...conn })).toBe(fp);
    expect(reachFingerprint(telegram, { ...conn, webhookUrl: "https://b.example.com/v1/channels/w/webhook" })).not.toBe(fp);
    expect(reachFingerprint(telegram, { ...conn, secrets: { ...conn.secrets, webhookSecret: "whs-second-value" } })).not.toBe(fp);
    expect(reachFingerprint(telegram, { ...conn, settings: { apiBaseUrl: "https://gateway.example.com" } })).not.toBe(fp);
    // Learned settings (the bot's name) do not count.
    expect(reachFingerprint(telegram, { ...conn, settings: { ...conn.settings, botUsername: "desk_bot" } })).toBe(fp);
  });
});
