/**
 * The Telegram and WhatsApp adapters end to end, against local stand-ins of the providers' APIs that answer in their
 * documented formats (Bot API: https://core.telegram.org/bots/api; Cloud API:
 * https://developers.facebook.com/docs/whatsapp/cloud-api/reference/messages) and the recorded payloads in
 * fixtures/channels. Never the real services.
 */
import { createHmac } from "node:crypto";
import { readFileSync } from "node:fs";
import { createServer, type IncomingMessage, type Server, type ServerResponse } from "node:http";
import type { AddressInfo } from "node:net";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { generateAdminKey } from "../src/auth/adminKey.js";
import { loadConfig } from "../src/config.js";
import { createSql, type Sql } from "../src/db/pool.js";
import { migrate } from "../src/db/migrate.js";
import { createTenant, insertAdminKey } from "../src/db/store.js";
import { createApp } from "../src/http/app.js";
import type { Services } from "../src/http/env.js";
import { messages } from "../src/i18n/messages.js";
import { LANGUAGE_FILES } from "../src/i18n/languages/index.js";
import { createLogger } from "../src/lib/log.js";
import { ModelRegistry } from "../src/models/registry.js";
import type { ChatChunk, ChatModel, ChatRequest } from "../src/models/types.js";
import { createServices } from "../src/services.js";

const DB = process.env.TEST_DATABASE_URL;
const ENV = { SECRET_KEY: "test-secret-key-0123456789abcdefghijkl", DATABASE_URL: DB, LOG_LEVEL: "silent", SERVE_WIDGET: "false", SERVE_CONSOLE: "false", PUBLIC_BASE_URL: "https://assistant.example.com" };
const T = messages("en").channel;
const BOT_TOKEN = "123456789:AAHtest-token-abcdefghijklmnopqrstu";
const fixture = (name: string) => JSON.parse(readFileSync(new URL(`./fixtures/channels/${name}`, import.meta.url), "utf8")) as Record<string, unknown>;
const sleep = (ms: number) => new Promise((r) => setTimeout(r, ms));
/** Local stand-ins of the providers' APIs (ports the system picks, never the real services). */
let TELEGRAM_PORT = 0;
let GRAPH_PORT = 0;

async function waitFor<T>(fn: () => Promise<T | null | undefined | false> | T | null | undefined | false, ms = 10_000, what = "condition"): Promise<T> {
  const deadline = Date.now() + ms;
  for (;;) {
    const v = await fn();
    if (v) return v as T;
    if (Date.now() > deadline) throw new Error(`timed out waiting for ${what}`);
    await sleep(40);
  }
}

class EchoModel implements ChatModel {
  readonly id = "echo";
  readonly provider = "test";
  readonly model = "echo";
  questions: string[] = [];
  answer: ((q: string) => string) | null = null;
  available() {
    return true;
  }
  async *stream(req: ChatRequest): AsyncIterable<ChatChunk> {
    this.questions.push(req.question);
    yield { type: "text", text: this.answer ? this.answer(req.question) : `Answer to: ${req.question}` };
  }
}

interface Call {
  method: string;
  path: string;
  headers: IncomingMessage["headers"];
  body: Record<string, unknown> | null;
  at: number;
}

/** A provider stand-in: records each call; `script` answers the next calls of a path instead of the default. */
function provider(answer: (c: Call) => { status: number; body: unknown }) {
  const calls: Call[] = [];
  const script: { match: (c: Call) => boolean; reply: { status: number; body: unknown } }[] = [];
  const server: Server = createServer((req: IncomingMessage, res: ServerResponse) => {
    let raw = "";
    req.on("data", (c) => (raw += c));
    req.on("end", () => {
      const call: Call = { method: req.method ?? "", path: req.url ?? "", headers: req.headers, body: raw ? (JSON.parse(raw) as Record<string, unknown>) : null, at: Date.now() };
      calls.push(call);
      const i = script.findIndex((s) => s.match(call));
      const r = i >= 0 ? script.splice(i, 1)[0]!.reply : answer(call);
      res.writeHead(r.status, { "content-type": "application/json" }).end(JSON.stringify(r.body));
    });
  });
  return {
    calls,
    script,
    /** Listens on a free port, which it returns. */
    start: () => new Promise<number>((ok) => server.listen(0, "127.0.0.1", () => ok((server.address() as AddressInfo).port))),
    close: () => server.close(),
  };
}

describe.skipIf(!DB)("channel adapters (postgres, provider stand-ins)", () => {
  let sql: Sql;
  let s: Services;
  let app: ReturnType<typeof createApp>;
  let adminKey: string;
  let assistantId: string;
  const model = new EchoModel();
  let messageId = 5000;
  /** The address the Telegram stand-in was last given with setWebhook (what getWebhookInfo answers). */
  let webhookSet = "";
  const telegramApi = provider((c) => {
    if (c.path.endsWith("/getMe")) return { status: 200, body: { ok: true, result: { id: 7000000001, is_bot: true, first_name: "Example desk", username: "comune_example_bot" } } };
    if (c.path.endsWith("/sendChatAction")) return { status: 200, body: { ok: true, result: true } };
    if (c.path.endsWith("/setWebhook")) {
      webhookSet = String(c.body?.url ?? "");
      return { status: 200, body: { ok: true, result: true, description: "Webhook was set" } };
    }
    if (c.path.endsWith("/getWebhookInfo")) return { status: 200, body: { ok: true, result: { url: webhookSet, pending_update_count: 0 } } };
    if (c.path.endsWith("/deleteWebhook")) {
      webhookSet = "";
      return { status: 200, body: { ok: true, result: true, description: "Webhook was deleted" } };
    }
    if (c.path.endsWith("/sendMessage")) return { status: 200, body: { ok: true, result: { message_id: ++messageId, date: 0, chat: { id: c.body?.chat_id, type: "private" }, text: c.body?.text } } };
    return { status: 404, body: { ok: false, error_code: 404, description: "Not Found" } };
  });
  const graphApi = provider((c) => {
    if (c.method === "POST" && /\/v24\.0\/106540352242922\/messages$/.test(c.path)) {
      return { status: 200, body: { messaging_product: "whatsapp", contacts: [{ input: c.body?.to, wa_id: c.body?.to }], messages: [{ id: `wamid.out${++messageId}` }] } };
    }
    if (c.method === "GET" && c.path.startsWith("/v24.0/106540352242922")) return { status: 200, body: { display_phone_number: "15550783881", verified_name: "Example Office", id: "106540352242922" } };
    if (c.method === "POST" && /\/v24\.0\/(310000000000001|me)\/messages$/.test(c.path)) return { status: 200, body: { recipient_id: (c.body?.recipient as { id: string }).id, message_id: `m_out${++messageId}` } };
    return { status: 400, body: { error: { message: "Unsupported request", type: "GraphMethodException", code: 100 } } };
  });

  const req = (method: string, path: string, opts: { token?: string; body?: unknown; raw?: string; headers?: Record<string, string> } = {}) =>
    app.request(path, {
      method,
      headers: { ...(opts.token ? { authorization: `Bearer ${opts.token}` } : {}), ...(opts.body !== undefined || opts.raw ? { "content-type": "application/json" } : {}), ...opts.headers },
      body: opts.raw ?? (opts.body !== undefined ? JSON.stringify(opts.body) : undefined),
    });
  const json = async (res: Response | Promise<Response>, status?: number) => {
    const r = await res;
    const text = await r.text();
    if (status !== undefined) expect(r.status, text).toBe(status);
    try {
      return text ? JSON.parse(text) : null;
    } catch {
      return text;
    }
  };
  const admin = (method: string, path: string, body?: unknown, status?: number) => json(req(method, `/v1/admin${path}`, { token: adminKey, body }), status);
  /** The admin API of another server on the same database (production settings, say). */
  const adminOn = (other: ReturnType<typeof createApp>) => (method: string, path: string, body?: unknown, status?: number) =>
    json(other.request(`/v1/admin${path}`, { method, headers: { authorization: `Bearer ${adminKey}`, ...(body !== undefined ? { "content-type": "application/json" } : {}) }, body: body !== undefined ? JSON.stringify(body) : undefined }), status);

  beforeAll(async () => {
    TELEGRAM_PORT = await telegramApi.start();
    GRAPH_PORT = await graphApi.start();
    sql = createSql(DB!, 5);
    await sql.unsafe("DROP SCHEMA IF EXISTS public CASCADE; CREATE SCHEMA public;");
    await migrate(sql);
    const cfg = loadConfig({ ...ENV, OUTBOUND_ALLOW_PRIVATE_NETWORKS: "true" });
    const models = new ModelRegistry({ deployments: [], aliases: { standard: [] } });
    models.register(model, ["standard"]);
    s = createServices(cfg, { sql, log: createLogger("silent"), models });
    await s.bus.listen();
    app = createApp(s);
    s.channels!.start({ timing: { quietMs: 150, batchMaxMs: 600, retryBaseMs: 50, retryMaxMs: 200 } });
    const tenantId = await createTenant(sql, "Comune");
    const k = generateAdminKey();
    await insertAdminKey(sql, tenantId, "test", k.hash, k.prefix);
    adminKey = k.key;
    const a = await admin("POST", "/assistants", { name: "Help", greeting: "Ciao! Come posso aiutarti?", suggestions: ["Orari dell'anagrafe", "Carta d'identità"], followUps: false, queryRewrite: false }, 201);
    assistantId = a.id;
  });

  afterAll(async () => {
    telegramApi.close();
    graphApi.close();
    if (!sql) return;
    await s.channels?.stop(1000);
    await s.executor.shutdown(1000);
    await sql.end({ timeout: 5 });
  });

  describe("Telegram", () => {
    let widgetId: string;
    let secretToken: string;
    const sends = () => telegramApi.calls.filter((c) => c.path.endsWith("/sendMessage"));
    const update = (body: unknown, token = secretToken) => req("POST", `/v1/channels/${widgetId}/webhook`, { raw: JSON.stringify(body), headers: { "x-telegram-bot-api-secret-token": token } });
    let nextUpdate = 900_000_000;
    const text = (chat: number, words: string) => ({
      update_id: ++nextUpdate,
      message: { message_id: nextUpdate, from: { id: chat, is_bot: false, first_name: "Ada" }, chat: { id: chat, type: "private", first_name: "Ada" }, date: Math.floor(Date.now() / 1000), text: words },
    });

    it("connects with the bot token only, registers its address with a secret token, and learns the bot's name", async () => {
      const w = await admin("POST", "/widgets", { kind: "channel", assistantId, name: "Telegram", defaultLocale: "it", theme: { privacyUrl: "https://example.com/privacy" } }, 201);
      widgetId = w.widget.id;
      // Off until switched on, and not before it is connected.
      expect(w.widget.paused).toMatchObject({ mode: "notice" });
      const conn = await admin("PUT", `/widgets/${widgetId}/channel`, { provider: "telegram", settings: { apiBaseUrl: `http://127.0.0.1:${TELEGRAM_PORT}` }, secrets: { botToken: BOT_TOKEN } }, 200);
      expect(conn.secrets).toEqual({ botToken: true });
      expect(JSON.stringify(conn)).not.toContain(BOT_TOKEN);
      // The webhook secret is the server's: never shown, not even on asking.
      expect(conn).not.toHaveProperty("generated");
      expect(await admin("POST", `/widgets/${widgetId}/channel/reveal`, undefined, 200)).toEqual({ generated: {} });
      const r = await admin("POST", `/widgets/${widgetId}/channel/register`, undefined, 200);
      expect(r).toEqual({ ok: true, code: null, detail: "@comune_example_bot" });
      const set = telegramApi.calls.find((c) => c.path.endsWith("/setWebhook"))!;
      expect(set.path).toBe(`/bot${BOT_TOKEN}/setWebhook`);
      expect(set.body).toMatchObject({ url: `https://assistant.example.com/v1/channels/${widgetId}/webhook`, allowed_updates: ["message", "callback_query"], max_connections: 1, drop_pending_updates: false });
      secretToken = String(set.body!.secret_token);
      expect(secretToken.length).toBeGreaterThanOrEqual(24);
      expect((await admin("GET", `/widgets/${widgetId}/channel`, undefined, 200)).settings.botUsername).toBe("comune_example_bot");
      expect(await admin("POST", `/widgets/${widgetId}/channel/check`, undefined, 200)).toMatchObject({ ok: true });
      await admin("POST", `/widgets/${widgetId}/resume`, undefined, 200);
      // The audit log keeps no token.
      const audit = await admin("GET", "/audit-log?action=channels", undefined, 200);
      expect(JSON.stringify(audit)).not.toContain(BOT_TOKEN);
    });

    it("refuses an update without the secret token, and drops a repeated update_id", async () => {
      const start = fixture("telegram-start.json");
      expect((await update(start, "wrong-token")).status).toBe(401);
      expect((await req("POST", `/v1/channels/${widgetId}/webhook`, { raw: JSON.stringify(start) })).status).toBe(401);
      expect((await update(start)).status).toBe(200);
      expect((await update(start)).status).toBe(200);
      await waitFor(() => sends().length === 1);
      await sleep(400);
      expect(sends()).toHaveLength(1);
    });

    it("greets /start with HTML, link previews off, and the suggested questions as buttons with opaque ids", async () => {
      const [greeting] = sends();
      expect(greeting!.path).toBe(`/bot${BOT_TOKEN}/sendMessage`);
      expect(greeting!.body).toMatchObject({ chat_id: "1111111111", parse_mode: "HTML", link_preview_options: { is_disabled: true } });
      const notice = `${LANGUAGE_FILES.it.newAssistant.disclaimer}\n${messages("it").channel.privacy.replace("{url}", "https://example.com/privacy")}`;
      expect(String(greeting!.body!.text)).toBe(`${notice}\n\nCiao! Come posso aiutarti?`);
      const keyboard = (greeting!.body!.reply_markup as { inline_keyboard: { text: string; callback_data: string }[][] }).inline_keyboard;
      expect(keyboard.map((row) => row[0]!.text)).toEqual(["Orari dell'anagrafe", "Carta d'identità"]);
      for (const row of keyboard) expect(row[0]!.callback_data).toMatch(/^c_[A-Za-z0-9_-]{12}$/);
    });

    it("answers a button in the webhook's own answer and asks the option picked", async () => {
      const keyboard = (sends()[0]!.body!.reply_markup as { inline_keyboard: { callback_data: string }[][] }).inline_keyboard;
      const cb = fixture("telegram-callback.json") as { callback_query: { data: string } };
      cb.callback_query.data = keyboard[0]![0]!.callback_data;
      const res = await update(cb);
      expect(res.status).toBe(200);
      expect(res.headers.get("content-type")).toContain("application/json");
      expect(await res.json()).toEqual({ method: "answerCallbackQuery", callback_query_id: "4382bfdwdsb323b2d9" });
      await waitFor(() => model.questions.includes("Orari dell'anagrafe"));
      await waitFor(() => sends().length === 2);
      expect(sends()[1]!.body!.text).toBe("Answer to: Orari dell'anagrafe");
      // "typing…" while it was written, to the same chat.
      const typing = telegramApi.calls.filter((c) => c.path === `/bot${BOT_TOKEN}/sendChatAction`);
      expect(typing.length).toBeGreaterThanOrEqual(1);
      expect(typing[0]!.body).toEqual({ chat_id: "1111111111", action: "typing" });
    });

    it("escapes what the HTML markup does not use and splits at 4096 characters", async () => {
      try {
        model.answer = () => "**Bold** & <script>alert(1)</script> [link](https://example.com/?a=1&b=2)";
        await update(text(2222, "escape please"));
        const escaped = await waitFor(() => sends().find((c) => c.body?.chat_id === "2222"));
        // After the AI notice that opens the conversation.
        expect(String(escaped.body!.text).split("\n\n").at(-1)).toBe('<b>Bold</b> &amp; &lt;script&gt;alert(1)&lt;/script&gt; <a href="https://example.com/?a=1&amp;b=2">link</a>');
        model.answer = () => Array.from({ length: 12 }, (_, i) => `Paragraph ${i} & <x> ${"y".repeat(700)}`).join("\n\n");
        await update(text(3333, "a long one"));
        const pieces = await waitFor(async () => {
          await sleep(300);
          const p = sends().filter((c) => c.body?.chat_id === "3333");
          return p.length >= 3 && p;
        });
        for (const p of pieces) expect(String(p.body!.text).length).toBeLessThanOrEqual(4096);
        const all = pieces.map((p) => String(p.body!.text)).join("\n\n");
        for (let i = 0; i < 12; i++) expect(all).toContain(`Paragraph ${i} &amp; &lt;x&gt; ${"y".repeat(700)}`);
      } finally {
        model.answer = null;
      }
    });

    it("waits for retry_after on a 429, says once that a voice note is not read, and stops for a person who blocked the bot", async () => {
      telegramApi.script.push({ match: (c) => c.path.endsWith("/sendMessage") && c.body?.chat_id === "4444", reply: { status: 429, body: { ok: false, error_code: 429, description: "Too Many Requests: retry after 1", parameters: { retry_after: 1 } } } });
      await update(text(4444, "busy provider"));
      const tries = await waitFor(() => {
        const t = sends().filter((c) => c.body?.chat_id === "4444");
        return t.length === 2 && t;
      }, 10_000, "a second try");
      expect(tries[1]!.at - tries[0]!.at).toBeGreaterThanOrEqual(950);

      const voice = fixture("telegram-voice.json") as { update_id: number; message: { chat: { id: number }; from: { id: number } } };
      voice.update_id = ++nextUpdate;
      voice.message.chat.id = voice.message.from.id = 5555;
      await update(voice);
      await waitFor(() => sends().some((c) => c.body?.chat_id === "5555"));
      expect(sends().find((c) => c.body?.chat_id === "5555")!.body!.text).toBe(messages("it").channel.unread.audio);

      telegramApi.script.push({ match: (c) => c.path.endsWith("/sendMessage") && c.body?.chat_id === "6666", reply: { status: 403, body: { ok: false, error_code: 403, description: "Forbidden: bot was blocked by the user" } } });
      await update(text(6666, "then I block the bot"));
      const t = await waitFor(async () => (await sql<{ opted_out_at: Date | null }[]>`SELECT opted_out_at FROM channel_threads WHERE address = '6666'`)[0]?.opted_out_at);
      expect(t).toBeTruthy();
      const conn = await admin("GET", `/widgets/${widgetId}/channel`, undefined, 200);
      expect(conn.status.lastError).toContain("blocked");
      expect(conn.status.lastError).not.toContain(BOT_TOKEN);
    });

    it("sends a text Telegram cannot parse again as plain text, rather than losing it", async () => {
      telegramApi.script.push({
        match: (c) => c.path.endsWith("/sendMessage") && c.body?.chat_id === "7777" && c.body?.parse_mode === "HTML",
        reply: { status: 400, body: { ok: false, error_code: 400, description: "Bad Request: can't parse entities: Can't find end tag corresponding to start tag \"b\"" } },
      });
      try {
        model.answer = () => "**Bold** & <done>";
        await update(text(7777, "parse me"));
        const tries = await waitFor(() => {
          const t = sends().filter((c) => c.body?.chat_id === "7777");
          return t.length === 2 && t;
        }, 10_000, "the plain-text send");
        expect(tries[1]!.body!.parse_mode).toBeUndefined();
        expect(String(tries[1]!.body!.text).split("\n\n").at(-1)).toBe("Bold & <done>");
        await sleep(300);
        expect(sends().filter((c) => c.body?.chat_id === "7777")).toHaveLength(2);
      } finally {
        model.answer = null;
      }
    });

    it("keeps a person's data when they press Yes after a No: a press has no time of its own", async () => {
      const chat = 7070;
      const words = messages("it").channel.more;
      const settings = (dataCommands: boolean) => admin("PUT", `/widgets/${widgetId}/channel`, { provider: "telegram", settings: { apiBaseUrl: `http://127.0.0.1:${TELEGRAM_PORT}`, dataCommands } }, 200);
      const mine = () => sends().filter((c) => c.body?.chat_id === String(chat));
      /** What the bot has said once there are `n` messages, and no pass is at work. */
      const said = async (n: number) => {
        await waitFor(() => mine().length >= n, 10_000, `${n} messages`);
        await s.channels!.idle();
        return mine().map((c) => String(c.body!.text));
      };
      /** A press on the question's Yes, as Telegram sends it: the only date in it is the question's. */
      const pressYes = (question: Call) => {
        const rows = (question.body!.reply_markup as { inline_keyboard: { text: string; callback_data: string }[][] }).inline_keyboard;
        const from = { id: chat, is_bot: false, first_name: "Ada" };
        const data = rows.flat().find((b) => b.text === words.eraseYes)!.callback_data;
        return update({ update_id: ++nextUpdate, callback_query: { id: String(nextUpdate), from, message: { message_id: nextUpdate, chat: { id: chat, type: "private" }, date: Math.floor(Date.now() / 1000) }, chat_instance: "1", data } });
      };
      await settings(true);
      try {
        await update(text(chat, "Quando apre l'ufficio?"));
        await said(1);
        await update(text(chat, "cancella i miei dati"));
        await said(2);
        await update(text(chat, "No"));
        expect((await said(3)).slice(2)).toEqual([words.eraseKept]);
        // The No may have been typed after the press that arrives now.
        expect((await pressYes(mine()[1]!)).status).toBe(200);
        expect((await said(5)).slice(2)).toEqual([words.eraseKept, words.eraseKept, words.eraseConfirm]);
        expect(await sql`SELECT 1 FROM channel_threads WHERE widget_id = ${widgetId} AND address = ${String(chat)}`).toHaveLength(1);
        // Asked again, then /start: its suggested questions came after the question, so the Yes is an old one.
        await update(text(chat, "/start"));
        expect((await said(6))[5]).toBe("Ciao! Come posso aiutarti?");
        await pressYes(mine()[4]!);
        expect((await said(8)).slice(6)).toEqual([words.eraseKept, words.eraseConfirm]);
        expect(await sql`SELECT 1 FROM channel_threads WHERE widget_id = ${widgetId} AND address = ${String(chat)}`).toHaveLength(1);
        // The last message is the question, with its buttons: its Yes erases.
        await pressYes(mine()[7]!);
        expect((await said(9)).at(-1)).toBe(words.erased);
        expect(await sql`SELECT 1 FROM channel_threads WHERE widget_id = ${widgetId} AND address = ${String(chat)}`).toHaveLength(0);
      } finally {
        await settings(false);
      }
    });

    it("makes a new webhook secret when the Bot API address moves, so the old one no longer passes", async () => {
      const other = provider((c) =>
        c.path.endsWith("/getMe") ? { status: 200, body: { ok: true, result: { id: 7000000002, is_bot: true, username: "other_bot" } } } : { status: 200, body: { ok: true, result: true } },
      );
      const otherPort = await other.start();
      try {
        const w = await admin("POST", "/widgets", { kind: "channel", assistantId, name: "Telegram moved", defaultLocale: "it" }, 201);
        const id = w.widget.id;
        await admin("PUT", `/widgets/${id}/channel`, { provider: "telegram", settings: { apiBaseUrl: `http://127.0.0.1:${TELEGRAM_PORT}` }, secrets: { botToken: BOT_TOKEN } }, 200);
        await admin("POST", `/widgets/${id}/channel/register`, undefined, 200);
        const first = String(telegramApi.calls.filter((c) => c.path.endsWith("/setWebhook")).at(-1)!.body!.secret_token);
        // Moved without the token typed again: the token is cleared, nothing can be registered there.
        const moved = await admin("PUT", `/widgets/${id}/channel`, { provider: "telegram", settings: { apiBaseUrl: `http://127.0.0.1:${otherPort}` } }, 200);
        expect(moved.secrets).toEqual({ botToken: false });
        expect(await admin("POST", `/widgets/${id}/channel/register`, undefined, 200)).toMatchObject({ ok: false, code: "missing_fields" });
        expect(other.calls).toEqual([]);
        // With a token typed: registered there with a new secret token; the old one is refused.
        await admin("PUT", `/widgets/${id}/channel`, { provider: "telegram", settings: {}, secrets: { botToken: "999999:AAH-other-token-abcdefghijklmnopq" } }, 200);
        await admin("POST", `/widgets/${id}/channel/register`, undefined, 200);
        const second = String(other.calls.find((c) => c.path.endsWith("/setWebhook"))!.body!.secret_token);
        expect(second).not.toBe(first);
        const raw = JSON.stringify(text(1234, "forged with the old secret"));
        expect((await req("POST", `/v1/channels/${id}/webhook`, { raw, headers: { "x-telegram-bot-api-secret-token": first } })).status).toBe(401);
        expect((await req("POST", `/v1/channels/${id}/webhook`, { raw, headers: { "x-telegram-bot-api-secret-token": second } })).status).toBe(200);
        // Deleted once no pass is at work on its messages: one meeting the delete in the database answers 503 busy.
        await s.channels!.idle();
        await admin("DELETE", `/widgets/${id}`, undefined, 204);
      } finally {
        other.close();
      }
    });

    it("keeps the test message's number out of the audit log, and takes its own address off Telegram when deleted", async () => {
      // Long enough not to come up by chance in the entry's ids.
      const to = "8888012345678";
      expect(await admin("POST", `/widgets/${widgetId}/channel/test`, { to, text: "Test from the console" }, 200)).toMatchObject({ ok: true });
      expect(sends().at(-1)!.body).toMatchObject({ chat_id: to });
      const audit = await admin("GET", "/audit-log?action=channels", undefined, 200);
      const entry = audit.items.find((e: { action: string }) => e.action === "channels.test");
      expect(entry.changes).toEqual({ to: "[redacted]", text: "Test from the console" });
      expect(JSON.stringify(entry)).not.toContain(to);
      // The bot's address is this channel's again (the test before set the same bot to another channel).
      await admin("POST", `/widgets/${widgetId}/channel/register`, undefined, 200);
      const mine = `https://assistant.example.com/v1/channels/${widgetId}/webhook`;
      expect(webhookSet).toBe(mine);
      // Another channel on the same bot, never registered: deleting it leaves the bot's address (this one's) alone.
      const w = await admin("POST", "/widgets", { kind: "channel", assistantId, name: "Same bot", defaultLocale: "it" }, 201);
      await admin("PUT", `/widgets/${w.widget.id}/channel`, { provider: "telegram", settings: { apiBaseUrl: `http://127.0.0.1:${TELEGRAM_PORT}` }, secrets: { botToken: BOT_TOKEN } }, 200);
      await admin("DELETE", `/widgets/${w.widget.id}`, undefined, 204);
      await waitFor(() => telegramApi.calls.filter((c) => c.path.endsWith("/getWebhookInfo")).length === 1);
      await sleep(200);
      expect(telegramApi.calls.some((c) => c.path.endsWith("/deleteWebhook"))).toBe(false);
      expect(webhookSet).toBe(mine);
      // Deleted once no pass is at work on its messages: one meeting the delete in the database answers 503 busy.
      await s.channels!.idle();
      await admin("DELETE", `/widgets/${widgetId}`, undefined, 204);
      await waitFor(() => telegramApi.calls.some((c) => c.path === `/bot${BOT_TOKEN}/deleteWebhook`), 10_000, "deleteWebhook");
      expect(telegramApi.calls.find((c) => c.path.endsWith("/deleteWebhook"))!.body).toEqual({ drop_pending_updates: true });
      expect(webhookSet).toBe("");
    });

    it("tells two bots' updates apart: the same update_id from the bot that replaced another is a new message", async () => {
      const w = await admin("POST", "/widgets", { kind: "channel", assistantId, name: "Two bots", defaultLocale: "en" }, 201);
      const id = w.widget.id;
      await admin("PUT", `/widgets/${id}/channel`, { provider: "telegram", settings: { apiBaseUrl: `http://127.0.0.1:${TELEGRAM_PORT}` }, secrets: { botToken: BOT_TOKEN } }, 200);
      await admin("POST", `/widgets/${id}/channel/register`, undefined, 200);
      const secret = String(telegramApi.calls.filter((c) => c.path.endsWith("/setWebhook")).at(-1)!.body!.secret_token);
      await admin("POST", `/widgets/${id}/resume`, undefined, 200);
      const post = (body: unknown) => req("POST", `/v1/channels/${id}/webhook`, { raw: JSON.stringify(body), headers: { "x-telegram-bot-api-secret-token": secret } });
      const first = text(4242, "Question to the first bot");
      expect((await post(first)).status).toBe(200);
      await waitFor(() => model.questions.includes("Question to the first bot"), 10_000, "the first bot's question");
      // Another bot on the same channel (a new token, same address, registered with its own new secret): its update_ids start their own count.
      await admin("PUT", `/widgets/${id}/channel`, { provider: "telegram", settings: {}, secrets: { botToken: "999999:AAH-other-token-abcdefghijklmnopq" } }, 200);
      await admin("POST", `/widgets/${id}/channel/register`, undefined, 200);
      const renewed = String(telegramApi.calls.filter((c) => c.path.endsWith("/setWebhook")).at(-1)!.body!.secret_token);
      expect(renewed).not.toBe(secret);
      const second = { update_id: first.update_id, message: { ...first.message, message_id: first.message.message_id + 1, text: "Question to the second bot" } };
      const fromSecond = await req("POST", `/v1/channels/${id}/webhook`, { raw: JSON.stringify(second), headers: { "x-telegram-bot-api-secret-token": renewed } });
      expect(fromSecond.status).toBe(200);
      await waitFor(() => model.questions.includes("Question to the second bot"), 10_000, "the second bot's question, with the first bot's update_id");
      // Deleted once no pass is at work on its messages: one meeting the delete in the database answers 503 busy.
      await s.channels!.idle();
      await admin("DELETE", `/widgets/${id}`, undefined, 204);
    });

    it("takes its address off Telegram when the channel moves to another provider, while the bot still points here", async () => {
      const deletes = () => telegramApi.calls.filter((c) => c.path === `/bot${BOT_TOKEN}/deleteWebhook`).length;
      const w = await admin("POST", "/widgets", { kind: "channel", assistantId, name: "Moves on", defaultLocale: "en" }, 201);
      const id = w.widget.id;
      await admin("PUT", `/widgets/${id}/channel`, { provider: "telegram", settings: { apiBaseUrl: `http://127.0.0.1:${TELEGRAM_PORT}` }, secrets: { botToken: BOT_TOKEN } }, 200);
      await admin("POST", `/widgets/${id}/channel/register`, undefined, 200);
      expect(webhookSet).toBe(`https://assistant.example.com/v1/channels/${id}/webhook`);
      // The bot was set to another server since: moving on leaves that address alone.
      webhookSet = "https://elsewhere.example/hook";
      const looked = telegramApi.calls.filter((c) => c.path.endsWith("/getWebhookInfo")).length;
      await admin("PUT", `/widgets/${id}/channel`, { provider: "simulator", settings: {}, secrets: {} }, 200);
      await waitFor(() => telegramApi.calls.filter((c) => c.path.endsWith("/getWebhookInfo")).length === looked + 1, 10_000, "getWebhookInfo");
      await sleep(200);
      expect(webhookSet).toBe("https://elsewhere.example/hook");
      // Back on Telegram and registered here: moving on takes the address off.
      await admin("PUT", `/widgets/${id}/channel`, { provider: "telegram", settings: { apiBaseUrl: `http://127.0.0.1:${TELEGRAM_PORT}` }, secrets: { botToken: BOT_TOKEN } }, 200);
      await admin("POST", `/widgets/${id}/channel/register`, undefined, 200);
      const before = deletes();
      await admin("PUT", `/widgets/${id}/channel`, { provider: "simulator", settings: {}, secrets: {} }, 200);
      await waitFor(() => deletes() === before + 1, 10_000, "deleteWebhook");
      expect(webhookSet).toBe("");
      await admin("DELETE", `/widgets/${id}`, undefined, 204);
    });

    it("does not follow a provider's redirect: the call fails and the token goes nowhere else", async () => {
      const other = provider(() => ({ status: 200, body: { ok: true, result: { id: 1, is_bot: true, username: "elsewhere_bot" } } }));
      const otherPort = await other.start();
      const redirector = createServer((rq: IncomingMessage, rs: ServerResponse) => rs.writeHead(302, { location: `http://127.0.0.1:${otherPort}${rq.url ?? "/"}` }).end());
      await new Promise<void>((ok) => redirector.listen(0, "127.0.0.1", () => ok()));
      try {
        const w = await admin("POST", "/widgets", { kind: "channel", assistantId, name: "Redirected", defaultLocale: "en" }, 201);
        const id = w.widget.id;
        await admin("PUT", `/widgets/${id}/channel`, { provider: "telegram", settings: { apiBaseUrl: `http://127.0.0.1:${(redirector.address() as AddressInfo).port}` }, secrets: { botToken: BOT_TOKEN } }, 200);
        const r = await admin("POST", `/widgets/${id}/channel/check`, undefined, 200);
        expect(r).toMatchObject({ ok: false });
        expect(r.detail).toContain("redirect");
        expect(await admin("POST", `/widgets/${id}/channel/test`, { to: "8888", text: "x" }, 200)).toMatchObject({ ok: false });
        expect(other.calls).toEqual([]);
        await admin("DELETE", `/widgets/${id}`, undefined, 204);
      } finally {
        redirector.close();
        other.close();
      }
    });

    /** A Bot API stand-in that knows each bot apart: the tokens it takes, and each bot's address and secret token. */
    function bots() {
      const valid = new Set<string>();
      const hooks = new Map<string, { url: string; secret: string }>();
      const api = provider((c) => {
        const [, token, method] = /^\/bot([^/]+)\/(\w+)$/.exec(c.path) ?? [];
        if (!token || !valid.has(token)) return { status: 401, body: { ok: false, error_code: 401, description: "Unauthorized" } };
        const bot = token.split(":")[0]!;
        if (method === "getMe") return { status: 200, body: { ok: true, result: { id: Number(bot), is_bot: true, username: `desk_${bot}_bot` } } };
        if (method === "setWebhook") hooks.set(bot, { url: String(c.body?.url), secret: String(c.body?.secret_token) });
        if (method === "deleteWebhook") hooks.delete(bot);
        if (method === "getWebhookInfo") return { status: 200, body: { ok: true, result: { url: hooks.get(bot)?.url ?? "", pending_update_count: 0 } } };
        return { status: 200, body: { ok: true, result: true } };
      });
      const calls = (method: string, token?: string) => api.calls.filter((c) => c.path.endsWith(`/${method}`) && (!token || c.path.startsWith(`/bot${token}/`))).length;
      return { api, valid, hooks, calls };
    }

    it("registers a channel that is on again at once when a new token of the same bot is saved, so the bot's calls keep passing", async () => {
      const t = bots();
      const port = await t.api.start();
      try {
        const OLD = "555000111:AAH-first-token-abcdefghijklmnopq";
        const NEW = "555000111:AAH-second-token-abcdefghijklmnop";
        t.valid.add(OLD);
        const w = await admin("POST", "/widgets", { kind: "channel", assistantId, name: "Telegram renewed", defaultLocale: "en" }, 201);
        const id = w.widget.id;
        const save = (secrets: Record<string, string>) => admin("PUT", `/widgets/${id}/channel`, { provider: "telegram", settings: { apiBaseUrl: `http://127.0.0.1:${port}` }, secrets }, 200);
        const channelItem = async () => (await admin("GET", `/widgets/${id}/readiness`, undefined, 200)).items.find((i: { id: string }) => i.id === "channel");
        // Off: a save registers nothing (switching on does).
        expect((await save({ botToken: OLD })).register).toBeNull();
        expect(t.calls("setWebhook")).toBe(0);
        await admin("POST", `/widgets/${id}/channel/register`, undefined, 200);
        await admin("POST", `/widgets/${id}/resume`, undefined, 200);
        const first = t.hooks.get("555000111")!.secret;
        const raw = (n: number) => JSON.stringify(text(4242, `hello ${n}`));
        // Over once its answer reached Telegram: the token changes after it, and a send with a token revoked meanwhile
        // fails and leaves its error in place of the one looked for.
        const call = async (n: number) => {
          const before = t.calls("sendMessage");
          const res = await req("POST", `/v1/channels/${id}/webhook`, { raw: raw(n), headers: { "x-telegram-bot-api-secret-token": t.hooks.get("555000111")!.secret } });
          if (res.status === 200) await waitFor(() => t.calls("sendMessage") > before, 10_000, "the answer to the bot's call");
          return res;
        };
        expect((await call(1)).status).toBe(200);
        // The form saved again unchanged: nothing is registered, and the bot keeps its address.
        expect((await save({})).register).toBeNull();
        expect(t.calls("setWebhook")).toBe(1);
        // BotFather's /revoke: the old token stops working, the same bot gets a new one, saved while the channel is on.
        t.valid.delete(OLD);
        t.valid.add(NEW);
        const saved = await save({ botToken: NEW });
        expect(saved.register).toEqual({ ok: true, code: null, detail: "@desk_555000111_bot" });
        expect(saved.status.lastError).toBeNull();
        // The bot now calls with the new secret, which passes; the old one no longer does. Its address was not taken off.
        const second = t.hooks.get("555000111")!.secret;
        expect(second).not.toBe(first);
        expect((await call(2)).status).toBe(200);
        expect((await req("POST", `/v1/channels/${id}/webhook`, { raw: raw(3), headers: { "x-telegram-bot-api-secret-token": first } })).status).toBe(401);
        expect(t.calls("deleteWebhook")).toBe(0);
        expect(await channelItem()).toMatchObject({ state: "ok" });

        // Refused (a token Telegram does not take): said in the answer, kept as the last error, and readiness says so.
        const WRONG = "555000111:AAH-wrong-token-abcdefghijklmnopq";
        const refused = await save({ botToken: WRONG });
        expect(refused.register).toMatchObject({ ok: false, code: "refused" });
        expect(refused.status.lastError).toMatch(/^register: refused: HTTP 401/);
        expect((await admin("GET", `/widgets/${id}/channel`, undefined, 200)).status.lastError).toMatch(/^register: refused/);
        expect(await channelItem()).toMatchObject({ state: "todo", reason: "not_registered", params: { provider: "telegram" } });
        // Once Telegram takes it, the next save registers again (the last one failed) and the error is gone.
        t.valid.add(WRONG);
        const fixed = await save({});
        expect(fixed.register).toMatchObject({ ok: true });
        expect(fixed.status.lastError).toBeNull();
        expect(await channelItem()).toMatchObject({ state: "ok" });
        // The connection is kept apart from the widget, and the switch is its pause: none of this is an edit of the
        // widget, so a widget form open meanwhile still saves (its revision, 1.0.52). Switched off and on: the same.
        const revision = async () => (await admin("GET", `/widgets/${id}`, undefined, 200)).revision;
        expect(await revision()).toBe(w.widget.revision);
        await admin("POST", `/widgets/${id}/pause`, { mode: "notice" }, 200);
        await admin("POST", `/widgets/${id}/resume`, undefined, 200);
        expect(await revision()).toBe(w.widget.revision);
        await s.channels!.idle();
        await admin("DELETE", `/widgets/${id}`, undefined, 204);
      } finally {
        t.api.close();
      }
    });

    it("tries a token or address typed and not saved, stores nothing, and never sends a saved token to an unsaved address", async () => {
      const t = bots();
      const port = await t.api.start();
      const other = bots();
      const otherPort = await other.api.start();
      try {
        const SAVED = "555000333:AAH-saved-token-abcdefghijklmnopq";
        const TYPED = "555000333:AAH-typed-token-abcdefghijklmnopq";
        t.valid.add(SAVED);
        const w = await admin("POST", "/widgets", { kind: "channel", assistantId, name: "Telegram tried", defaultLocale: "en" }, 201);
        const id = w.widget.id;
        await admin("PUT", `/widgets/${id}/channel`, { provider: "telegram", settings: { apiBaseUrl: `http://127.0.0.1:${port}` }, secrets: { botToken: SAVED } }, 200);
        await admin("POST", `/widgets/${id}/channel/register`, undefined, 200);
        await admin("POST", `/widgets/${id}/resume`, undefined, 200);
        const stored = async () => JSON.stringify(await sql`SELECT settings, secrets_enc, last_error, last_error_at, last_out_at, updated_at FROM channel_connections WHERE widget_id = ${id}`);
        const before = await stored();
        const asked = (token: string) => t.api.calls.filter((c) => c.path.startsWith(`/bot${token}/`)).length;
        // A wrong token typed: tried with that token (refused), and the saved one stays as it was, error and all.
        const tried = await admin("POST", `/widgets/${id}/channel/check`, { secrets: { botToken: TYPED } }, 200);
        expect(tried).toMatchObject({ ok: false, code: "refused" });
        expect(asked(TYPED)).toBe(1);
        // Registering asked with the saved one twice (getMe, setWebhook): no more since.
        expect(asked(SAVED)).toBe(2);
        // The same token, once Telegram takes it: works, and still nothing is saved.
        t.valid.add(TYPED);
        expect(await admin("POST", `/widgets/${id}/channel/check`, { secrets: { botToken: TYPED } }, 200)).toMatchObject({ ok: true });
        // A test message with the typed token: sent with it, and the connection does not change either.
        expect(await admin("POST", `/widgets/${id}/channel/test`, { to: "4242", text: "Try", secrets: { botToken: TYPED } }, 200)).toMatchObject({ ok: true });
        expect(t.api.calls.filter((c) => c.path === `/bot${TYPED}/sendMessage`).length).toBe(1);
        expect(await stored()).toBe(before);
        // An address typed on another site without the token: the saved token is not sent there.
        other.valid.add(SAVED);
        expect(await admin("POST", `/widgets/${id}/channel/check`, { settings: { apiBaseUrl: `http://127.0.0.1:${otherPort}` } }, 200)).toMatchObject({ ok: false, code: "missing_fields" });
        expect(other.api.calls).toEqual([]);
        expect(await stored()).toBe(before);
        // Without typed values, the saved connection is checked as before.
        expect(await admin("POST", `/widgets/${id}/channel/check`, {}, 200)).toMatchObject({ ok: true });
        expect(asked(SAVED)).toBe(3);
        expect(t.hooks.get("555000333")?.url).toBe(`https://assistant.example.com/v1/channels/${id}/webhook`);
        // The saved values sent again are the saved connection: what it answers is kept, as without them.
        t.valid.delete(SAVED);
        expect(await admin("POST", `/widgets/${id}/channel/check`, { settings: { apiBaseUrl: `http://127.0.0.1:${port}` } }, 200)).toMatchObject({ ok: false, code: "refused" });
        expect((await sql`SELECT last_error FROM channel_connections WHERE widget_id = ${id}`)[0]!.last_error).toMatch(/^check: refused/);
        expect((await admin("GET", `/widgets/${id}/channel`, undefined, 200)).status.lastErrorAbout).toBe("check");
        await s.channels!.idle();
        await admin("DELETE", `/widgets/${id}`, undefined, 204);
      } finally {
        t.api.close();
        other.api.close();
      }
    });

    it("takes the old bot's address off with its own token when another bot's token is saved, only while it points here", async () => {
      const t = bots();
      const port = await t.api.start();
      try {
        const FIRST = "555000222:AAH-first-bot-abcdefghijklmnopqrs";
        const SECOND = "777000333:AAH-second-bot-abcdefghijklmnopqr";
        const THIRD = "888000444:AAH-third-bot-abcdefghijklmnopqrs";
        for (const k of [FIRST, SECOND, THIRD]) t.valid.add(k);
        const w = await admin("POST", "/widgets", { kind: "channel", assistantId, name: "Telegram other bot", defaultLocale: "en" }, 201);
        const id = w.widget.id;
        const save = (botToken: string) => admin("PUT", `/widgets/${id}/channel`, { provider: "telegram", settings: { apiBaseUrl: `http://127.0.0.1:${port}` }, secrets: { botToken } }, 200);
        await save(FIRST);
        await admin("POST", `/widgets/${id}/channel/register`, undefined, 200);
        expect(t.hooks.get("555000222")?.url).toBe(`https://assistant.example.com/v1/channels/${id}/webhook`);
        // Another bot: the first one's address comes off, asked with the first bot's own token.
        await save(SECOND);
        await waitFor(() => t.calls("deleteWebhook", FIRST) === 1, 10_000, "the first bot's deleteWebhook");
        expect(t.hooks.has("555000222")).toBe(false);
        // The second bot was set to another server since: moving to a third bot leaves that address alone.
        await admin("POST", `/widgets/${id}/channel/register`, undefined, 200);
        t.hooks.set("777000333", { url: "https://elsewhere.example/hook", secret: "theirs" });
        await save(THIRD);
        await waitFor(() => t.calls("getWebhookInfo", SECOND) === 1, 10_000, "the second bot's getWebhookInfo");
        await sleep(200);
        expect(t.calls("deleteWebhook", SECOND)).toBe(0);
        expect(t.hooks.get("777000333")?.url).toBe("https://elsewhere.example/hook");
        await s.channels!.idle();
        await admin("DELETE", `/widgets/${id}`, undefined, 204);
      } finally {
        t.api.close();
      }
    });

    it("makes a new webhook secret when the bot token changes, so the old bot's calls no longer pass", async () => {
      const w = await admin("POST", "/widgets", { kind: "channel", assistantId, name: "Telegram new bot", defaultLocale: "it" }, 201);
      const id = w.widget.id;
      const save = (botToken: string) =>
        admin("PUT", `/widgets/${id}/channel`, { provider: "telegram", settings: { apiBaseUrl: `http://127.0.0.1:${TELEGRAM_PORT}` }, secrets: { botToken } }, 200);
      const registered = async () => {
        await admin("POST", `/widgets/${id}/channel/register`, undefined, 200);
        return String(telegramApi.calls.filter((c) => c.path.endsWith("/setWebhook")).at(-1)!.body!.secret_token);
      };
      await save(BOT_TOKEN);
      const first = await registered();
      // The same token typed again is no change: the registered secret stays.
      await save(BOT_TOKEN);
      expect(await registered()).toBe(first);
      await save("999999:AAH-another-bot-abcdefghijklmnopq");
      const second = await registered();
      expect(second).not.toBe(first);
      const raw = JSON.stringify(text(1234, "from the old bot"));
      expect((await req("POST", `/v1/channels/${id}/webhook`, { raw, headers: { "x-telegram-bot-api-secret-token": first } })).status).toBe(401);
      expect((await req("POST", `/v1/channels/${id}/webhook`, { raw, headers: { "x-telegram-bot-api-secret-token": second } })).status).toBe(200);
      await s.channels!.idle();
      await admin("DELETE", `/widgets/${id}`, undefined, 204);
    });
  });

  describe("WhatsApp", () => {
    let widgetId: string;
    let verifyToken: string;
    const APP_SECRET = "meta-app-secret";
    // Texts sent; "typing…" (status read with a typing indicator) is counted apart.
    const sends = () => graphApi.calls.filter((c) => c.method === "POST" && c.body?.typing_indicator === undefined);
    const typings = () => graphApi.calls.filter((c) => c.method === "POST" && c.body?.typing_indicator !== undefined);
    const signed = (body: unknown, secret = APP_SECRET) => {
      const raw = JSON.stringify(body);
      return req("POST", `/v1/channels/${widgetId}/webhook`, { raw, headers: { "x-hub-signature-256": `sha256=${createHmac("sha256", secret).update(raw).digest("hex")}` } });
    };
    let wamid = 0;
    const inbound = (from: string, words: string) => {
      const p = fixture("whatsapp-text.json") as { entry: { changes: { value: { contacts: { wa_id: string }[]; messages: Record<string, unknown>[] } }[] }[] };
      const v = p.entry[0]!.changes[0]!.value;
      v.contacts[0]!.wa_id = from;
      v.messages[0] = { ...v.messages[0], from, id: `wamid.test${++wamid}`, timestamp: String(Math.floor(Date.now() / 1000)), text: { body: words } };
      return p;
    };

    it("connects, shows the verify token to paste, and answers Meta's first handshake with it only", async () => {
      const w = await admin("POST", "/widgets", { kind: "channel", assistantId, name: "WhatsApp", defaultLocale: "en" }, 201);
      widgetId = w.widget.id;
      const conn = await admin("PUT", `/widgets/${widgetId}/channel`, {
        provider: "whatsapp",
        settings: { phoneNumberId: "106540352242922", apiBaseUrl: `http://127.0.0.1:${GRAPH_PORT}` },
        secrets: { accessToken: "EAAG-test-access-token", appSecret: APP_SECRET },
      }, 200);
      expect(conn).not.toHaveProperty("generated");
      verifyToken = (await admin("POST", `/widgets/${widgetId}/channel/reveal`, undefined, 200)).generated.verifyToken;
      expect(verifyToken.length).toBeGreaterThanOrEqual(24);
      expect(conn.webhookUrl).toBe(`https://assistant.example.com/v1/channels/${widgetId}/webhook`);
      const ok = await req("GET", `/v1/channels/${widgetId}/webhook?hub.mode=subscribe&hub.challenge=1158201444&hub.verify_token=${encodeURIComponent(verifyToken)}`);
      expect(ok.status).toBe(200);
      expect(await ok.text()).toBe("1158201444");
      expect((await req("GET", `/v1/channels/${widgetId}/webhook?hub.mode=subscribe&hub.challenge=1&hub.verify_token=wrong`)).status).toBe(403);
      expect(await admin("POST", `/widgets/${widgetId}/channel/register`, undefined, 200)).toMatchObject({ ok: false, code: "not_supported" });
      expect(await admin("POST", `/widgets/${widgetId}/channel/check`, undefined, 200)).toEqual({ ok: true, code: null, detail: "Example Office" });
      await admin("POST", `/widgets/${widgetId}/resume`, undefined, 200);
    });

    it("accepts only calls signed with the app secret, and sends the answer through the Cloud API", async () => {
      expect((await signed(inbound("16505550001", "Unsigned?"), "not-the-app-secret")).status).toBe(401);
      expect((await signed(inbound("16505550001", "Hello, **is it open**?"))).status).toBe(200);
      const [send] = await waitFor(() => sends().length === 1 && sends());
      expect(send!.path).toBe("/v24.0/106540352242922/messages");
      expect(send!.headers.authorization).toBe("Bearer EAAG-test-access-token");
      expect(send!.body).toMatchObject({ messaging_product: "whatsapp", recipient_type: "individual", to: "16505550001", type: "text", text: { preview_url: false } });
      expect((send!.body!.text as { body: string }).body).toContain("Answer to: Hello, *is it open*?");
      // "typing…" was shown against the person's message (which WhatsApp then shows as read).
      const [typed] = await waitFor(() => typings().length >= 1 && typings());
      expect(typed!.body).toEqual({ messaging_product: "whatsapp", status: "read", message_id: `wamid.test${wamid}`, typing_indicator: { type: "text" } });
    });

    it("keeps a reply refused for the closed window (131047) until the person writes again", async () => {
      await signed(inbound("16505550002", "First"));
      await waitFor(() => sends().some((c) => c.body?.to === "16505550002"));
      const [t] = await sql<{ id: string; conversation_id: string }[]>`SELECT id, conversation_id FROM channel_threads WHERE address = '16505550002'`;
      graphApi.script.push({
        match: (c) => c.method === "POST" && c.body?.to === "16505550002",
        reply: { status: 400, body: { error: { message: "(#131047) Re-engagement message", type: "OAuthException", code: 131047, error_data: { messaging_product: "whatsapp", details: "Message failed to send because more than 24 hours have passed since the customer last replied to this number." } } } },
      });
      await admin("POST", `/conversations/${t!.conversation_id}/reply`, { content: "Your card is ready.", displayName: "Paola" }, 201);
      await waitFor(async () => (await sql`SELECT 1 FROM channel_outbound WHERE thread_id = ${t!.id} AND state = 'kept'`).length);
      await admin("POST", `/conversations/${t!.conversation_id}/release`, { resolve: true }, 200);
      await signed(inbound("16505550002", "Hello again"));
      const bodies = await waitFor(() => {
        const b = sends().filter((c) => c.body?.to === "16505550002").map((c) => (c.body!.text as { body: string }).body);
        return b.length >= 6 && b;
      });
      // The first text refused for the window (the line that Paola joined) went again, with what waited behind it, in order.
      expect(bodies.slice(2)).toEqual([T.joined.replace("{name}", "Paola"), "Paola: Your card is ready.", T.closed, "Answer to: Hello again"]);
    });

    it("waits as Meta asks on a rate limit, and stops for a person who opted out (131050)", async () => {
      graphApi.script.push({
        match: (c) => c.method === "POST" && c.body?.to === "16505550003",
        reply: { status: 400, body: { error: { message: "(#130429) Rate limit hit", type: "OAuthException", code: 130429 } } },
      });
      await signed(inbound("16505550003", "Busy?"));
      const tries = await waitFor(() => {
        const t = sends().filter((c) => c.body?.to === "16505550003");
        return t.length === 2 && t;
      }, 10_000, "a second try");
      expect((tries[1]!.body!.text as { body: string }).body).toContain("Answer to: Busy?");
      graphApi.script.push({
        match: (c) => c.method === "POST" && c.body?.to === "16505550004",
        reply: { status: 400, body: { error: { message: "(#131050) Unable to deliver: the user has stopped marketing messages", type: "OAuthException", code: 131050 } } },
      });
      await signed(inbound("16505550004", "Then stop"));
      const t = await waitFor(async () => (await sql<{ opted_out_at: Date | null }[]>`SELECT opted_out_at FROM channel_threads WHERE address = '16505550004'`)[0]?.opted_out_at);
      expect(t).toBeTruthy();
    });

    it("sends a saved token only to the address it was saved for: an address moved clears each secret not typed again", async () => {
      const other = provider(() => ({ status: 200, body: { verified_name: "Somebody else", messages: [{ id: "wamid.other" }] } }));
      const otherPort = await other.start();
      try {
        const w = await admin("POST", "/widgets", { kind: "channel", assistantId, name: "WhatsApp moved", defaultLocale: "en" }, 201);
        const id = w.widget.id;
        await admin("PUT", `/widgets/${id}/channel`, {
          provider: "whatsapp",
          settings: { phoneNumberId: "106540352242922", apiBaseUrl: `http://127.0.0.1:${GRAPH_PORT}` },
          secrets: { accessToken: "TOKEN-A-of-the-organisation", appSecret: "app-secret-1" },
        }, 200);
        const token = async () => (await admin("POST", `/widgets/${id}/channel/reveal`, undefined, 200)).generated.verifyToken as string;
        const before = await token();
        // The review's attack (P1): another address, and only the app secret typed (it is never sent anywhere).
        const moved = await admin("PUT", `/widgets/${id}/channel`, { provider: "whatsapp", settings: { apiBaseUrl: `http://127.0.0.1:${otherPort}` }, secrets: { appSecret: "attacker-chosen" } }, 200);
        expect(moved.secrets).toEqual({ accessToken: false, appSecret: true });
        expect(moved.missing).toContain("accessToken");
        // The verify token checks Meta's calls to this server and is never sent to the provider: it stays.
        expect(await token()).toBe(before);
        await admin("POST", `/widgets/${id}/channel/check`, undefined, 200);
        await admin("POST", `/widgets/${id}/channel/test`, { to: "16505550009", text: "x" }, 200);
        expect(other.calls.length).toBe(2);
        expect(JSON.stringify(other.calls.map((c) => c.headers))).not.toContain("TOKEN-A");
        // A token typed with the move goes there; another path on the same origin keeps it.
        await admin("PUT", `/widgets/${id}/channel`, { provider: "whatsapp", settings: {}, secrets: { accessToken: "TOKEN-B" } }, 200);
        expect((await admin("PUT", `/widgets/${id}/channel`, { provider: "whatsapp", settings: { apiVersion: "v25.0" } }, 200)).secrets.accessToken).toBe(true);
        const back = await admin("PUT", `/widgets/${id}/channel`, { provider: "whatsapp", settings: { apiBaseUrl: `http://127.0.0.1:${GRAPH_PORT}`, apiVersion: "v24.0" }, secrets: { accessToken: "TOKEN-C" } }, 200);
        expect(back.secrets.accessToken).toBe(true);
        expect(await admin("POST", `/widgets/${id}/channel/check`, undefined, 200)).toMatchObject({ ok: true });
        expect(graphApi.calls.at(-1)!.headers.authorization).toBe("Bearer TOKEN-C");
        // Moved again with nothing typed: cleared again.
        expect((await admin("PUT", `/widgets/${id}/channel`, { provider: "whatsapp", settings: { apiBaseUrl: `http://127.0.0.1:${otherPort}` } }, 200)).secrets.accessToken).toBe(false);
      } finally {
        other.close();
      }
    });

    it("drops reactions and status updates without answering", async () => {
      const before = sends().length;
      await signed(fixture("whatsapp-status.json"));
      const reaction = fixture("whatsapp-reaction.json") as { entry: { changes: { value: { messages: { timestamp: string }[] } }[] }[] };
      reaction.entry[0]!.changes[0]!.value.messages[0]!.timestamp = String(Math.floor(Date.now() / 1000));
      expect((await signed(reaction)).status).toBe(200);
      await sleep(500);
      expect(sends().length).toBe(before);
    });
  });

  /** Meta's channels, one person on each: what they send in one call, and what they are sent, with the options under it. */
  interface MetaChannel {
    settings: Record<string, string>;
    secrets: Record<string, string>;
    body(from: string, items: { text?: string; pick?: string; at: number }[]): unknown;
    read(body: Record<string, unknown>): { to: string | undefined; text: string | undefined; options: { id: string; label: string }[] };
  }
  /** Messenger and Instagram: options as quick replies, which go with the next message. */
  const messaging = (file: string, account: string, settings: Record<string, string>, secrets: Record<string, string>): MetaChannel => ({
    settings,
    secrets,
    body(from, items) {
      const p = fixture(file) as { entry: { messaging: Record<string, unknown>[] }[] };
      p.entry[0]!.messaging = items.map((x) => ({
        sender: { id: from },
        recipient: { id: account },
        timestamp: x.at,
        message: { mid: `m_erase${++messageId}`, text: x.text ?? "Option", ...(x.pick ? { quick_reply: { payload: x.pick } } : {}) },
      }));
      return p;
    },
    read(body) {
      const m = body.message as { text: string; quick_replies?: { title: string; payload: string }[] } | undefined;
      return { to: (body.recipient as { id: string } | undefined)?.id, text: m?.text, options: (m?.quick_replies ?? []).map((x) => ({ id: x.payload, label: x.title })) };
    },
  });
  const metaChannels: Record<string, MetaChannel> = {
    messenger: messaging("messenger-text.json", "310000000000001", { pageId: "310000000000001" }, { pageAccessToken: "PAGE-erase-token" }),
    instagram: messaging("instagram-text.json", "17840000000000001", { accountId: "17840000000000001" }, { accessToken: "IG-erase-token" }),
    whatsapp: {
      settings: { phoneNumberId: "106540352242922" },
      secrets: { accessToken: "EAAG-erase-token" },
      body(from, items) {
        const p = fixture("whatsapp-text.json") as { entry: { changes: { value: { contacts: { wa_id: string }[]; messages: Record<string, unknown>[] } }[] }[] };
        const v = p.entry[0]!.changes[0]!.value;
        v.contacts[0]!.wa_id = from;
        v.messages = items.map((x) => ({
          from,
          id: `wamid.erase${++messageId}`,
          timestamp: String(Math.floor(x.at / 1000)),
          ...(x.pick ? { type: "interactive", interactive: { type: "button_reply", button_reply: { id: x.pick, title: "Option" } } } : { type: "text", text: { body: x.text } }),
        }));
        return p;
      },
      read(body) {
        const i = body.interactive as { body: { text: string }; action: { buttons: { reply: { id: string; title: string } }[] } } | undefined;
        return { to: body.to as string | undefined, text: i?.body.text ?? (body.text as { body: string } | undefined)?.body, options: (i?.action.buttons ?? []).map((x) => ({ id: x.reply.id, label: x.reply.title })) };
      },
    },
  };

  it.each(["messenger", "instagram", "whatsapp"])("%s: after a Yes that erased nothing, the question is the last message again, with its options", async (id) => {
    const channel = metaChannels[id]!;
    const words = T.more;
    const a = await admin("POST", "/assistants", { name: "Help", handoff: { enabled: true, message: "A person will write to you here.", url: null, label: null }, followUps: false, queryRewrite: false }, 201);
    const w = (await admin("POST", "/widgets", { kind: "channel", assistantId: a.id, name: `Erase on ${id}`, defaultLocale: "en" }, 201)).widget.id as string;
    await admin("PUT", `/widgets/${w}/channel`, { provider: id, settings: { ...channel.settings, apiBaseUrl: `http://127.0.0.1:${GRAPH_PORT}`, dataCommands: true }, secrets: { ...channel.secrets, appSecret: "erase-app-secret" } }, 200);
    await admin("POST", `/widgets/${w}/resume`, undefined, 200);
    const person = "16505557001";
    const since = graphApi.calls.length;
    const start = Date.now() - 60_000;
    /** What they send, `at` seconds after the first message, by Meta's clock. */
    const send = async (...items: { text?: string; pick?: string; at: number }[]) => {
      const raw = JSON.stringify(channel.body(person, items.map((x) => ({ ...x, at: start + x.at * 1000 }))));
      const signature = `sha256=${createHmac("sha256", "erase-app-secret").update(raw).digest("hex")}`;
      expect((await req("POST", `/v1/channels/${w}/webhook`, { raw, headers: { "x-hub-signature-256": signature } })).status).toBe(200);
    };
    /** What they have been sent once there are `n` messages, and no pass is at work. */
    const said = async (n: number) => {
      const mine = () => graphApi.calls.slice(since).filter((c) => c.method === "POST" && c.body).map((c) => channel.read(c.body!)).filter((x) => x.to === person && x.text);
      await waitFor(() => mine().length >= n, 15_000, `${n} messages`);
      await s.channels!.idle();
      return mine();
    };
    const chats = () => sql`SELECT 1 FROM channel_threads WHERE widget_id = ${w} AND address = ${person}`;
    const plain = (text: string) => ({ to: person, text, options: [] });
    const question = { to: person, text: words.eraseConfirm, options: [words.eraseYes, words.eraseNo].map((label) => ({ id: expect.any(String), label })) };
    await send({ text: "When is the office open?", at: 0 });
    await said(1);
    await send({ text: "delete my data", at: 5 });
    const first = (await said(2))[1]!;
    expect(first).toEqual(question);
    // The offer of a person has labels too long for buttons here: a list, which a number answers.
    await send({ pick: first.options[0]!.id, at: 10 }, { text: "I want to talk to a person", at: 15 });
    const [kept, offer, again] = (await said(5)).slice(2);
    expect([kept, again]).toEqual([plain(words.eraseKept), question]);
    expect(offer).toEqual(plain(expect.stringContaining(`1. ${messages("en").handoffCard.yes}`)));
    await send({ text: "1", at: 20 });
    expect((await said(6))[5]!.text).toContain("A person will write to you here.");
    // The request came after the question: its Yes is an old one.
    await send({ pick: again!.options[0]!.id, at: 25 });
    const asked = (await said(8)).slice(6);
    expect(asked).toEqual([plain(words.eraseKept), question]);
    expect(await chats()).toHaveLength(1);
    await send({ pick: asked[1]!.options[0]!.id, at: 30 });
    expect((await said(9)).slice(8)).toEqual([plain(words.erased)]);
    expect(await chats()).toHaveLength(0);
  }, 90_000);

  it("in production takes only https:// addresses of the provider's own host or of hosts the operator listed, and calls no other", async () => {
    const server = (extra: Record<string, string> = {}) => createApp(createServices(loadConfig({ ...ENV, NODE_ENV: "production", ...extra }), { sql, log: createLogger("silent"), models: s.models }));
    const prod = adminOn(server());
    // Port 443 written out in the list is the host alone.
    const listed = adminOn(server({ CHANNEL_PROVIDER_HOSTS: "bot-api.example.com:443, waba.gateway.example" }));
    const w = await admin("POST", "/widgets", { kind: "channel", assistantId, name: "Production", defaultLocale: "en" }, 201);
    const id = w.widget.id;
    const put = (api: typeof prod, apiBaseUrl: string | undefined, status: number) =>
      api("PUT", `/widgets/${id}/channel`, { provider: "telegram", settings: apiBaseUrl ? { apiBaseUrl } : {}, secrets: { botToken: BOT_TOKEN } }, status);
    expect((await put(prod, undefined, 200)).settings.apiBaseUrl).toBe("https://api.telegram.org");
    for (const bad of ["http://api.telegram.org", "https://bot-api.example.com", `http://127.0.0.1:${TELEGRAM_PORT}`, "https://api.telegram.org.example.com", "https://api.telegram.org:8443"]) {
      expect((await put(prod, bad, 400)).error.details[0], bad).toMatchObject({ path: "settings.apiBaseUrl", reason: "channel_host" });
    }
    // The default port written out is the same address.
    await put(prod, "https://api.telegram.org:443", 200);
    // A user name or password in the address: refused everywhere, rather than every call failing later.
    for (const api of [prod, admin]) {
      expect((await put(api, "https://user:pass@api.telegram.org", 400)).error.details[0]).toMatchObject({ path: "settings.apiBaseUrl", reason: "channel_credentials" });
    }
    expect((await put(listed, "https://bot-api.example.com", 200)).settings.apiBaseUrl).toBe("https://bot-api.example.com");
    expect((await put(listed, "https://bot-api.example.com:8443", 400)).error.details[0].reason).toBe("channel_host");
    expect((await put(listed, "http://bot-api.example.com", 400)).error.details[0].reason).toBe("channel_host");
    // Private networks allowed (for actions on an intranet) do not open the channel list.
    const intranet = adminOn(server({ OUTBOUND_ALLOW_PRIVATE_NETWORKS: "true" }));
    expect((await put(intranet, `http://127.0.0.1:${TELEGRAM_PORT}`, 400)).error.details[0].reason).toBe("channel_host");
    // Saved where the server's settings allowed it (a test server): a production server does not call it.
    await put(admin, `http://127.0.0.1:${TELEGRAM_PORT}`, 200);
    const before = telegramApi.calls.length;
    // Where the network lets the call through (private networks allowed), the host check alone stops it.
    expect(await intranet("POST", `/widgets/${id}/channel/check`, undefined, 200)).toMatchObject({ ok: false, code: "unreachable" });
    expect(telegramApi.calls.length).toBe(before);
    const r = await prod("POST", `/widgets/${id}/channel/check`, undefined, 200);
    expect(r).toMatchObject({ ok: false, code: "unreachable" });
    expect(r.detail).toContain("CHANNEL_PROVIDER_HOSTS");
    expect(telegramApi.calls.length).toBe(before);
    await admin("DELETE", `/widgets/${id}`, undefined, 204);
  });
});
