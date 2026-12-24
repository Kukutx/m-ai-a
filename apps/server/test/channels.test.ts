/**
 * Channels beyond the widget, against the simulator adapter: every case of docs/channels.md, through the HTTP API and
 * the worker, on a real database. Answers follow what the widget
 * does today: the pause as the switch, the privacy acknowledgement, the offer of a person and its wait, operator hours,
 * the office's contacts, the sources.
 */
import { createHmac } from "node:crypto";
import { createServer, type Server } from "node:http";
import type { AddressInfo } from "node:net";
import { afterAll, beforeAll, describe, expect, it, vi } from "vitest";
import { generateAdminKey } from "../src/auth/adminKey.js";
import { createLoginCode, createUser, redeemLoginCode } from "../src/auth/console.js";
import { simulatorLog } from "../src/channels/adapters/simulator.js";
import { ChannelService } from "../src/channels/core.js";
import { loadConfig, type Config } from "../src/config.js";
import { createSql, type Sql } from "../src/db/pool.js";
import { migrate } from "../src/db/migrate.js";
import { createTenant, insertAdminKey, insertMessage } from "../src/db/store.js";
import { createApp } from "../src/http/app.js";
import type { Services } from "../src/http/env.js";
import { messages } from "../src/i18n/messages.js";
import { whenText } from "../src/i18n/phrases.js";
import { forgetSector } from "../src/lib/sector.js";
import { LANGUAGE_FILES } from "../src/i18n/languages/index.js";
import { createLogger } from "../src/lib/log.js";
import { purgeExpired } from "../src/lib/retention.js";
import { expireWaits } from "../src/runs/handoffWaits.js";
import { availabilityText } from "../src/runs/hours.js";
import { ModelRegistry } from "../src/models/registry.js";
import { ModelError, type ChatChunk, type ChatModel, type ChatRequest } from "../src/models/types.js";
import { rotateSecrets } from "../src/ops/rotateSecrets.js";
import { deriveKey, keyring } from "../src/lib/crypto.js";
import { createServices } from "../src/services.js";

const DB = process.env.TEST_DATABASE_URL;
const KEY = "test-secret-key-0123456789abcdefghijkl";
const EN = messages("en");
const T = EN.channel;
const ALL_FEATURES = { feedback: true, sources: true, history: true, voice: false, attachments: false, helpCenter: false, contactForm: false };
/** Closed now: open only from 09:00 to 10:00 (UTC) in three days. */
const closedNow = () => ({
  timeZone: "UTC",
  weekly: {},
  exceptions: [{ date: new Date(Date.now() + 3 * 86_400_000).toISOString().slice(0, 10), ranges: [{ from: "09:00", to: "10:00" }] }],
  outsideHours: "contact",
});
/** Short waits for the tests (the design's are seconds; channels/timing.ts). */
const TIMING = { quietMs: 250, batchMaxMs: 1200, refusedForMs: 800, retryBaseMs: 50, retryMaxMs: 200 };

type Handler = (req: ChatRequest) => AsyncIterable<ChatChunk>;

/** A model whose answer each test writes; it records every request. */
class ScriptModel implements ChatModel {
  readonly provider = "test";
  readonly model = "script";
  constructor(readonly id = "script") {}
  requests: ChatRequest[] = [];
  handler: Handler | null = null;
  available() {
    return true;
  }
  async *stream(req: ChatRequest): AsyncIterable<ChatChunk> {
    this.requests.push(req);
    if (this.handler) {
      yield* this.handler(req);
      return;
    }
    yield { type: "text", text: `Answer to: ${req.question}` };
    yield { type: "usage", inputTokens: 1, outputTokens: 1 };
  }
}

const sign = (secret: string, body: string) => `sha256=${createHmac("sha256", secret).update(body).digest("hex")}`;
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

describe.skipIf(!DB)("channels (postgres, simulator)", () => {
  let sql: Sql;
  let s: Services;
  let cfg: Config;
  let app: ReturnType<typeof createApp>;
  let adminKey: string;
  let tenantId: string;
  let assistantId: string;
  let widgetId: string;
  let secret: string;
  let actionServer: Server;
  let actionBase: string;
  const actionCalls: string[] = [];
  /** What happens while an action is at work, before its site answers. `closed`: the server no longer waits for it. */
  let whileActing: ((closed: Promise<unknown>) => Promise<unknown>) | null = null;
  const model = new ScriptModel();
  /** A model that fails: its own alias, so failures do not pause the others. */
  const flaky = new ScriptModel("flaky");
  flaky.handler = async function* () {
    throw new ModelError("down", "x", false);
  };
  let seq = 0;

  const req = (method: string, path: string, opts: { token?: string; body?: unknown; raw?: string; headers?: Record<string, string> } = {}) =>
    app.request(path, {
      method,
      headers: {
        ...(opts.token ? { authorization: `Bearer ${opts.token}` } : {}),
        ...(opts.body !== undefined || opts.raw !== undefined ? { "content-type": "application/json" } : {}),
        ...opts.headers,
      },
      body: opts.raw ?? (opts.body !== undefined ? JSON.stringify(opts.body) : undefined),
    });
  const json = async (res: Response | Promise<Response>, status?: number) => {
    const r = await res;
    const text = await r.text();
    if (status !== undefined) expect(r.status, text).toBe(status);
    return text ? JSON.parse(text) : null;
  };
  const admin = (method: string, path: string, body?: unknown, status?: number, key = adminKey) => json(req(method, `/v1/admin${path}`, { token: key, body }), status);

  /** Play incoming messages as the provider would (signed with the simulator's secret). */
  const play = (msgs: Record<string, unknown>[], opts: { widget?: string; secret?: string; app?: ReturnType<typeof createApp> } = {}) => {
    const raw = JSON.stringify({ messages: msgs });
    return (opts.app ?? app).request(`/v1/channels/${opts.widget ?? widgetId}/webhook`, {
      method: "POST",
      headers: { "content-type": "application/json", "x-simulator-signature": sign(opts.secret ?? secret, raw) },
      body: raw,
    });
  };
  const msg = (from: string, text: string | null, extra: Record<string, unknown> = {}) => ({ id: `m${++seq}-${Date.now()}`, from, text, ...extra });
  const sentTo = (address: string, widget = widgetId) => simulatorLog.sent(widget).filter((x) => x.address === address).map((x) => x.text);
  /** The options of the latest text sent to `address`. */
  const optionsOf = (address: string, widget = widgetId) => simulatorLog.sent(widget).filter((x) => x.address === address).at(-1)?.choices ?? [];
  /** Pick an option by its label, as a button press. */
  const pickOption = (address: string, label: string, w: { id: string; secret: string }) => {
    const c = optionsOf(address, w.id).find((x) => x.label === label);
    if (!c) throw new Error(`no option "${label}" in ${JSON.stringify(optionsOf(address, w.id))}`);
    return play([msg(address, c.id, { kind: "choice" })], { widget: w.id, secret: w.secret });
  };
  const threadOf = async (address: string, widget = widgetId) =>
    (await sql<{ id: string; conversation_id: string | null; opted_out_at: Date | null }[]>`SELECT id, conversation_id, opted_out_at FROM channel_threads WHERE widget_id = ${widget} AND address = ${address}`)[0];

  /** A channel widget on the simulator, switched on (resumed) unless `on: false`: a new one starts off. */
  async function channelWidget(
    name: string,
    settings: Record<string, unknown> = {},
    assistant = assistantId,
    opts: { on?: boolean; theme?: Record<string, unknown>; features?: Partial<typeof ALL_FEATURES> } = {},
  ) {
    const w = await admin(
      "POST",
      "/widgets",
      { kind: "channel", assistantId: assistant, name, defaultLocale: "en", theme: { privacyUrl: "https://example.com/privacy", ...opts.theme }, features: { ...ALL_FEATURES, ...opts.features } },
      201,
    );
    expect(w.widget.paused).toMatchObject({ mode: "notice" });
    await admin("PUT", `/widgets/${w.widget.id}/channel`, { provider: "simulator", settings: { markup: "stars", ...settings } }, 200);
    if (opts.on !== false) await admin("POST", `/widgets/${w.widget.id}/resume`, undefined, 200);
    return { id: w.widget.id as string, secret: (await admin("POST", `/widgets/${w.widget.id}/channel/reveal`, undefined, 200)).generated.secret as string };
  }

  beforeAll(async () => {
    actionServer = createServer((r, res) => {
      let body = "";
      r.on("data", (c) => (body += c));
      r.on("end", async () => {
        actionCalls.push(`${r.url} ${JSON.stringify(r.headers)} ${body}`);
        await whileActing?.(new Promise((ok) => res.on("close", ok)));
        res.writeHead(200, { "content-type": "application/json" }).end(JSON.stringify({ ok: true, status: "Booked" }));
      });
    });
    await new Promise<void>((ok) => actionServer.listen(0, "127.0.0.1", ok));
    actionBase = `http://127.0.0.1:${(actionServer.address() as AddressInfo).port}`;

    sql = createSql(DB!, 8);
    await sql.unsafe("DROP SCHEMA IF EXISTS public CASCADE; CREATE SCHEMA public;");
    await migrate(sql);
    cfg = loadConfig({ SECRET_KEY: KEY, DATABASE_URL: DB, LOG_LEVEL: "silent", SERVE_WIDGET: "false", SERVE_CONSOLE: "false", OUTBOUND_ALLOW_PRIVATE_NETWORKS: "true", PUBLIC_BASE_URL: "https://assistant.example.com" });
    const models = new ModelRegistry({ deployments: [{ id: "extractive", provider: "builtin-extractive" }], aliases: { standard: ["extractive"], quotes: ["extractive"] } });
    models.register(model, ["standard"]);
    models.register(flaky, ["flaky"]);
    s = createServices(cfg, { sql, log: createLogger("silent"), models });
    await s.bus.listen();
    app = createApp(s);
    s.channels!.start({ timing: TIMING });

    tenantId = await createTenant(sql, "Comune");
    const k = generateAdminKey();
    await insertAdminKey(sql, tenantId, "test", k.hash, k.prefix);
    adminKey = k.key;
    const a = await admin("POST", "/assistants", { name: "Help", disclaimer: "AI assistant: answers can be wrong.", handoff: { enabled: true, message: "A person will write to you here.", url: null, label: null }, followUps: false, queryRewrite: false }, 201);
    assistantId = a.id;
    const w = await channelWidget("WhatsApp desk");
    widgetId = w.id;
    secret = w.secret;
  });

  afterAll(async () => {
    actionServer?.close();
    if (!sql) return;
    await s.channels?.stop(1000);
    await s.executor.shutdown(1000);
    await sql.end({ timeout: 5 });
  });

  it("keeps channel widgets out of the public widget API and website settings out of channels", async () => {
    const pub = await req("GET", `/v1/widgets/${widgetId}/config`, { headers: { origin: "https://example.com" } });
    expect(pub.status).toBe(404);
    const site = await admin("POST", "/widgets", { assistantId, name: "Site", allowedOrigins: ["https://example.com"] }, 201);
    expect(site.widget.kind).toBe("website");
    const conn = await admin("PUT", `/widgets/${site.widget.id}/channel`, { provider: "simulator" }, 409);
    expect(conn.error.details.reason).toBe("not_a_channel");
    // A new channel is off (paused) until it is switched on, and cannot be switched on before it is connected.
    const w = await admin("POST", "/widgets", { kind: "channel", assistantId, name: "Bot" }, 201);
    expect(w.widget).toMatchObject({ kind: "channel", allowedOrigins: [], paused: { mode: "notice" } });
    expect((await admin("POST", `/widgets/${w.widget.id}/resume`, undefined, 409)).error.details.reason).toBe("not_connected");
    // Nobody signs in on a messaging service: a channel widget is for everyone.
    expect((await admin("POST", "/widgets", { kind: "channel", assistantId, name: "Signed in", access: "signed-in" }, 400)).error.details[0].reason).toBe("channel_access");
    expect((await admin("PATCH", `/widgets/${w.widget.id}`, { access: "signed-in" }, 400)).error.details[0].reason).toBe("channel_access");
    // The readiness check reads the connection: none saved (the refused PUT stored nothing), then one with required fields missing.
    const channelItem = async (id: string) => (await admin("GET", `/widgets/${id}/readiness`, undefined, 200)).items.find((i: { id: string }) => i.id === "channel");
    expect(await channelItem(w.widget.id)).toMatchObject({ state: "todo", reason: "not_connected" });
    // Saved with a required field missing: kept, but it cannot be switched on.
    await admin("PUT", `/widgets/${w.widget.id}/channel`, { provider: "whatsapp", settings: {} }, 200);
    const refused = await admin("POST", `/widgets/${w.widget.id}/resume`, undefined, 409);
    expect(refused.error.details).toMatchObject({ reason: "missing_fields" });
    expect(refused.error.details.fields).toEqual(expect.arrayContaining(["phoneNumberId", "accessToken", "appSecret"]));
    expect((await admin("GET", `/widgets/${w.widget.id}`, undefined, 200)).paused).not.toBeNull();
    expect(await channelItem(w.widget.id)).toMatchObject({ state: "todo", reason: "missing_fields" });
    expect((await admin("GET", `/widgets/${w.widget.id}/readiness`, undefined, 200)).items.find((i: { id: string }) => i.id === "allowed_websites")).toBeUndefined();
    const ok = await admin("GET", `/widgets/${widgetId}/readiness`, undefined, 200);
    expect(ok.items.find((i: { id: string }) => i.id === "channel")).toMatchObject({ state: "ok", params: { provider: "simulator" } });
    // Lists by kind on the server, and the channels with their connections in one answer.
    expect((await admin("GET", "/widgets?kind=website", undefined, 200)).map((x: { kind: string }) => x.kind)).not.toContain("channel");
    expect((await admin("GET", "/widgets?kind=channel", undefined, 200)).map((x: { kind: string }) => x.kind)).not.toContain("website");
    const listed = await admin("GET", "/channels", undefined, 200);
    expect(listed.items.find((x: { widget: { id: string } }) => x.widget.id === widgetId).connection).toMatchObject({ provider: "simulator", enabled: true });
    expect(listed.items.find((x: { widget: { id: string } }) => x.widget.id === w.widget.id).connection).toMatchObject({ provider: "whatsapp", enabled: false });
    const adapters = await admin("GET", "/channels/adapters", undefined, 200);
    expect(adapters.items.map((x: { id: string }) => x.id)).toEqual(["whatsapp", "telegram", "messenger", "instagram", "simulator"]);
  });

  it("is off until switched on: stores what arrives, says once that it is off, never answers it later; hidden says nothing", async () => {
    const w = await channelWidget("Off desk", {}, assistantId, { on: false });
    const before = model.requests.length;
    expect((await play([msg("+390040", "Anyone there?")], { widget: w.id, secret: w.secret })).status).toBe(200);
    await waitFor(() => sentTo("+390040", w.id).length === 1, 10_000, "paused line");
    expect(sentTo("+390040", w.id)).toEqual([EN.paused]);
    await play([msg("+390040", "Hello?")], { widget: w.id, secret: w.secret });
    await waitFor(async () => (await sql`SELECT 1 FROM channel_inbound WHERE widget_id = ${w.id} AND state = 'paused'`).length === 2);
    await sleep(300);
    // Once per pause, and nothing asked.
    expect(sentTo("+390040", w.id)).toHaveLength(1);
    expect(model.requests.length).toBe(before);
    expect((await admin("GET", "/channels", undefined, 200)).items.find((x: { widget: { id: string } }) => x.widget.id === w.id).connection.enabled).toBe(false);

    // Switched on: what arrives now is answered; what arrived while off is not asked later.
    await admin("POST", `/widgets/${w.id}/resume`, undefined, 200);
    await play([msg("+390040", "Now?")], { widget: w.id, secret: w.secret });
    const sent = await waitFor(() => sentTo("+390040", w.id).length === 2 && sentTo("+390040", w.id));
    expect(sent[1]).toContain("Answer to: Now?");
    expect(model.requests.map((r) => r.question)).not.toContain("Anyone there?");

    // Off again, hidden: nothing is said.
    await admin("POST", `/widgets/${w.id}/pause`, { mode: "hide" }, 200);
    await play([msg("+390040", "Still there?")], { widget: w.id, secret: w.secret });
    await waitFor(async () => (await sql`SELECT 1 FROM channel_inbound WHERE widget_id = ${w.id} AND state = 'paused'`).length === 3);
    await sleep(300);
    expect(sentTo("+390040", w.id)).toHaveLength(2);
  });

  it("answers a question with the AI notice and the privacy link first, in one message", async () => {
    model.handler = null;
    expect((await play([msg("+390001", "Hello, what are the opening hours?")])).status).toBe(200);
    const [text] = await waitFor(() => sentTo("+390001").length && sentTo("+390001"), 10_000, "answer");
    expect(text).toBe("AI assistant: answers can be wrong.\nPrivacy notice: https://example.com/privacy\n\nAnswer to: Hello, what are the opening hours?");
    // "typing…" was shown while the answer was written.
    expect(simulatorLog.typing(widgetId)).toContain("+390001");
    // The notice opens a conversation once.
    await play([msg("+390001", "And on Saturday?")]);
    const both = await waitFor(() => sentTo("+390001").length === 2 && sentTo("+390001"));
    expect(both[1]).toBe("Answer to: And on Saturday?");
    // The provider has the text before the row is marked sent.
    const out = await waitFor(async () => {
      const rows = await sql`SELECT kind, state FROM channel_outbound WHERE widget_id = ${widgetId} AND thread_id = (SELECT id FROM channel_threads WHERE address = '+390001') ORDER BY seq`;
      return rows.every((r) => r.state !== "waiting") && rows;
    });
    expect(out.map((r) => [r.kind, r.state])).toEqual([["answer", "sent"], ["answer", "sent"]]);
  });

  it("drops the same message sent twice, and again three days later; retention keeps the row 8 days", async () => {
    const m = msg("+390002", "Is the library open?");
    await Promise.all([play([m]), play([m])]);
    await waitFor(() => sentTo("+390002").length === 1);
    await play([m]);
    await sql`UPDATE channel_inbound SET created_at = now() - interval '3 days' WHERE provider_message_id = ${m.id}`;
    await play([m]);
    await sleep(800);
    expect(sentTo("+390002")).toHaveLength(1);
    expect(await sql`SELECT 1 FROM channel_inbound WHERE provider_message_id = ${m.id}`).toHaveLength(1);
    expect(model.requests.filter((r) => r.question === "Is the library open?")).toHaveLength(1);
    await purgeExpired(sql, 30);
    expect(await sql`SELECT 1 FROM channel_inbound WHERE provider_message_id = ${m.id}`).toHaveLength(1);
    await sql`UPDATE channel_inbound SET created_at = now() - interval '9 days' WHERE provider_message_id = ${m.id}`;
    await purgeExpired(sql, 30);
    expect(await sql`SELECT 1 FROM channel_inbound WHERE provider_message_id = ${m.id}`).toHaveLength(0);
  });

  it("stores at most 30 messages a minute from one sender", async () => {
    const w = await channelWidget("Flood", {}, assistantId);
    const flood = Array.from({ length: 35 }, (_, i) => msg("+390041", `Message ${i}`));
    expect((await play(flood, { widget: w.id, secret: w.secret })).status).toBe(200);
    expect(await sql`SELECT 1 FROM channel_inbound WHERE widget_id = ${w.id}`).toHaveLength(30);
    // Another sender is not limited by the first.
    await play([msg("+390042", "Just one")], { widget: w.id, secret: w.secret });
    expect(await sql`SELECT 1 FROM channel_inbound WHERE widget_id = ${w.id}`).toHaveLength(31);
    // What was stored is asked (as one question), before the next test counts questions.
    await waitFor(() => sentTo("+390041", w.id).length >= 1 && sentTo("+390042", w.id).length >= 1, 10_000, "answers");
  });

  it("drops a provider's repeated call before counting the limit: its retries are not the person's messages", async () => {
    const w = await channelWidget("Retries", {}, assistantId);
    const once = msg("+390043", "Sent once, delivered 40 times");
    for (let i = 0; i < 40; i++) expect((await play([once], { widget: w.id, secret: w.secret })).status).toBe(200);
    // The person's own next message is still stored and answered.
    await play([msg("+390043", "A second question")], { widget: w.id, secret: w.secret });
    expect(await sql`SELECT 1 FROM channel_inbound WHERE widget_id = ${w.id}`).toHaveLength(2);
    // Both asked and answered before the next test counts questions.
    await waitFor(() => sentTo("+390043", w.id).some((x) => x.includes("A second question")), 10_000, "the answer to both");
  });

  it("asks three messages written within two seconds as one question", async () => {
    // The design's quiet time: a slow test machine must not split the three messages.
    await s.channels!.stop();
    s.channels!.start({ timing: { ...TIMING, quietMs: 2000, batchMaxMs: 6000 } });
    try {
      model.requests = [];
      await play([msg("+390003", "Hi")]);
      await sleep(80);
      await play([msg("+390003", "I need a certificate")]);
      await sleep(80);
      await play([msg("+390003", "of residence")]);
      await waitFor(() => sentTo("+390003").length === 1);
      expect(model.requests.map((r) => r.question)).toEqual(["Hi\nI need a certificate\nof residence"]);
    } finally {
      await s.channels!.stop();
      s.channels!.start({ timing: TIMING });
    }
  });

  it("asks a message written while an answer is being written afterwards, with the others that came", async () => {
    let release!: () => void;
    const gate = new Promise<void>((ok) => (release = ok));
    model.requests = [];
    model.handler = async function* (r) {
      if (r.question === "First question") await gate;
      yield { type: "text", text: `Answer to: ${r.question}` };
    };
    // Only this person's questions (another test's answer may still be on its way).
    const mine = () => model.requests.filter((r) => /First question|Second|Third/.test(r.question));
    await play([msg("+390004", "First question")]);
    await waitFor(() => mine().length === 1);
    await play([msg("+390004", "Second")]);
    await sleep(400);
    await play([msg("+390004", "Third")]);
    await sleep(700);
    expect(mine().map((r) => r.question)).toEqual(["First question"]);
    release();
    const sent = await waitFor(() => sentTo("+390004").length === 2 && sentTo("+390004"));
    expect(sent[1]).toBe("Answer to: Second\nThird");
    model.handler = null;
  });

  it("asks for the privacy acknowledgement before the first question, then asks what waited; a new conversation keeps it", async () => {
    const w = await channelWidget("Ack desk", {}, assistantId, { theme: { privacyAck: { enabled: true } } });
    const mine = () => model.requests.filter((r) => /opening hours|Saturday|Next day/.test(r.question));
    await play([msg("+390050", "What are the opening hours?")], { widget: w.id, secret: w.secret });
    const [prompt] = await waitFor(() => sentTo("+390050", w.id).length === 1 && sentTo("+390050", w.id), 10_000, "acknowledgement");
    // The AI notice, the request to confirm and the notice's address; no separate privacy line.
    expect(prompt).toBe(`AI assistant: answers can be wrong.\n\n${T.ackRequired}\nPrivacy notice: https://example.com/privacy`);
    const [option] = optionsOf("+390050", w.id);
    expect(option!.label).toMatch(/privacy notice/i);
    // A second question waits too, without a second request.
    await play([msg("+390050", "And on Saturday?")], { widget: w.id, secret: w.secret });
    await waitFor(async () => (await sql`SELECT 1 FROM channel_inbound WHERE widget_id = ${w.id} AND state = 'held'`).length === 2);
    await sleep(300);
    expect(sentTo("+390050", w.id)).toHaveLength(1);
    expect(mine()).toEqual([]);

    await pickOption("+390050", option!.label, w);
    const sent = await waitFor(() => sentTo("+390050", w.id).length === 2 && sentTo("+390050", w.id), 10_000, "answer after the acknowledgement");
    expect(sent[1]).toBe("Answer to: What are the opening hours?\nAnd on Saturday?");
    const t = await threadOf("+390050", w.id);
    const [conv] = await sql`SELECT privacy_ack_version, privacy_ack_at FROM conversations WHERE id = ${t!.conversation_id}`;
    expect(conv!.privacy_ack_version).toBeTruthy();
    expect(conv!.privacy_ack_at).not.toBeNull();

    // A day later a new conversation starts, acknowledged already (the notice did not change).
    await sql`UPDATE messages SET created_at = created_at - interval '25 hours' WHERE conversation_id = ${t!.conversation_id}`;
    await play([msg("+390050", "Next day: is it open?")], { widget: w.id, secret: w.secret });
    const next = await waitFor(() => sentTo("+390050", w.id).length === 3 && sentTo("+390050", w.id));
    expect(next[2]).toBe("AI assistant: answers can be wrong.\n\nAnswer to: Next day: is it open?");
    const t2 = await threadOf("+390050", w.id);
    expect(t2!.conversation_id).not.toBe(t!.conversation_id);
    // A person who has not acknowledged cannot ask for a person either.
    await play([msg("+390051", "I want to talk to a person")], { widget: w.id, secret: w.secret });
    await waitFor(() => sentTo("+390051", w.id).length === 1);
    expect(sentTo("+390051", w.id)[0]).toContain(T.ackRequired);
    expect(await sql`SELECT 1 FROM conversations WHERE subject_id = ${`channel:${(await threadOf("+390051", w.id))!.id}`} AND handoff_at IS NOT NULL`).toHaveLength(0);
  });

  it("offers a person first, asks for one on yes, passes messages to the person who joins, and says when it is closed", async () => {
    const w = { id: widgetId, secret };
    const before = model.requests.length;
    await play([msg("+390005", "I want to talk to a person")]);
    const [offer] = await waitFor(() => sentTo("+390005").length === 1 && sentTo("+390005"), 10_000, "offer");
    // Only asking for a person: the card at once, no model call, nothing reaches the team before yes.
    expect(offer).toBe(`AI assistant: answers can be wrong.\nPrivacy notice: https://example.com/privacy\n\n${EN.handoffCard.question}\n${EN.handoffCard.line}`);
    expect(optionsOf("+390005").map((c) => c.label)).toEqual([EN.handoffCard.yes, EN.handoffCard.no]);
    expect(model.requests.length).toBe(before);
    const t = await threadOf("+390005");
    const conv = t!.conversation_id!;
    expect((await sql`SELECT handoff_at FROM conversations WHERE id = ${conv}`)[0]!.handoff_at).toBeNull();

    // Typing the option's words picks it too.
    await play([msg("+390005", EN.handoffCard.yes.toUpperCase())]);
    await waitFor(() => sentTo("+390005").length === 2, 10_000, "request");
    expect(sentTo("+390005")[1]).toBe("A person will write to you here.");
    expect(optionsOf("+390005").map((c) => c.label)).toEqual([EN.handoffCard.cancel]);
    const inbox = await admin("GET", "/conversations?handoff=waiting", undefined, 200);
    const mark = inbox.items.find((c: { id: string }) => c.id === conv);
    expect(mark).toMatchObject({ subjectId: `channel:${t!.id}`, subjectKind: "anonymous", channel: { provider: "simulator", threadId: t!.id } });
    expect(mark.handoffExpiresAt).toBeTruthy();

    await admin("POST", `/conversations/${conv}/reply`, { content: "Hello, I am **Giulia** from the registry office.", displayName: "Giulia" }, 201);
    await waitFor(() => sentTo("+390005").length === 4);
    expect(sentTo("+390005").slice(2)).toEqual([T.joined.replace("{name}", "Giulia"), "Giulia: Hello, I am *Giulia* from the registry office."]);

    // While a person handles it, the person's messages go to them; no AI answer.
    const asked = model.requests.length;
    await play([msg("+390005", "Thank you, my request number is 42")]);
    await waitFor(async () => (await sql`SELECT 1 FROM messages WHERE conversation_id = ${conv} AND content = 'Thank you, my request number is 42'`).length);
    await sleep(500);
    expect(model.requests.length).toBe(asked);

    await admin("POST", `/conversations/${conv}/release`, { resolve: true }, 200);
    await waitFor(() => sentTo("+390005").length === 5);
    // A text is marked as sent once the provider has answered.
    await s.channels!.idle();
    expect(sentTo("+390005")[4]).toBe(T.closed);
    const states = await admin("GET", `/conversations/${conv}/channel`, undefined, 200);
    expect(states.items.map((o: { kind: string; state: string }) => [o.kind, o.state])).toEqual([
      ["offer", "sent"],
      ["handoff", "sent"],
      ["note", "sent"],
      ["reply", "sent"],
      ["ended", "sent"],
    ]);
    expect(states).toMatchObject({ failed: 0, waitingForContact: false, nextCursor: null });
    // A page at a time, oldest first.
    const page1 = await admin("GET", `/conversations/${conv}/channel?limit=2`, undefined, 200);
    expect(page1.items.map((o: { kind: string }) => o.kind)).toEqual(["offer", "handoff"]);
    // The mark is the last text's own id; one of another conversation gives nothing.
    expect(page1.nextCursor).toBe(page1.items[1].id);
    const next = await admin("GET", `/conversations/${conv}/channel?limit=3&cursor=${page1.nextCursor}`, undefined, 200);
    expect([next.items.map((o: { kind: string }) => o.kind), next.nextCursor]).toEqual([["note", "reply", "ended"], null]);
    const [elsewhere] = await sql<{ id: string }[]>`SELECT id FROM channel_outbound WHERE conversation_id <> ${conv} ORDER BY seq LIMIT 1`;
    expect((await admin("GET", `/conversations/${conv}/channel?cursor=${elsewhere!.id}`, undefined, 200)).items).toEqual([]);
    expect(states.thread.address).toBe("+390005");
    // No: the assistant goes on, nothing is asked of the team.
    await play([msg("+390006", "I want to talk to a person")]);
    await waitFor(() => sentTo("+390006").length === 1);
    await pickOption("+390006", EN.handoffCard.no, w);
    await waitFor(() => sentTo("+390006").length === 2);
    expect(sentTo("+390006")[1]).toBe(T.offerNo);
    expect((await sql`SELECT handoff_at FROM conversations WHERE id = ${(await threadOf("+390006"))!.conversation_id}`)[0]!.handoff_at).toBeNull();
  });

  it("ends a wait nobody answered at its limit with the office's contacts, takes the request for the team, and cancels on request", async () => {
    const a = await admin(
      "POST",
      "/assistants",
      {
        name: "Contacts",
        disclaimer: "AI assistant: answers can be wrong.",
        handoff: { enabled: true, message: "A person will write to you here.", url: "https://example.com/contact", label: null, phone: "+1 555 0100", email: "office@example.com" },
        followUps: false,
        queryRewrite: false,
      },
      201,
    );
    const w = await channelWidget("Contacts desk", {}, a.id, { features: { contactForm: true } });
    await play([msg("+390060", "I want to talk to a person")], { widget: w.id, secret: w.secret });
    await waitFor(() => sentTo("+390060", w.id).length === 1);
    await pickOption("+390060", EN.handoffCard.yes, w);
    await waitFor(() => sentTo("+390060", w.id).length === 2);
    expect(sentTo("+390060", w.id)[1]).toBe("A person will write to you here.\n\nContact page: https://example.com/contact");
    const firstCancel = optionsOf("+390060", w.id)[0]!.id;
    const conv = (await threadOf("+390060", w.id))!.conversation_id!;
    // Nobody joined within the limit.
    await sql`UPDATE handoff_waits SET expires_at = now() - interval '1 second' WHERE conversation_id = ${conv}`;
    expect(await expireWaits({ sql, bus: s.bus, log: s.log })).toBe(1);
    await waitFor(() => sentTo("+390060", w.id).length === 3, 10_000, "the end at the limit");
    expect(sentTo("+390060", w.id)[2]).toBe(`${EN.handoffCard.busy}\n\nContact page: https://example.com/contact\nPhone: +1 555 0100\nE-mail: office@example.com`);
    expect(optionsOf("+390060", w.id).map((c) => c.label)).toEqual([T.leaveRequest]);
    // Left to the team: recorded with no e-mail or phone (the chat is the way back), with no limit on the wait.
    await pickOption("+390060", T.leaveRequest, w);
    await waitFor(() => sentTo("+390060", w.id).length === 4);
    expect(sentTo("+390060", w.id)[3]).toBe(T.leaveRequestSent);
    const [row] = await sql`SELECT handoff_at, handoff_resolved_at, handoff_contact FROM conversations WHERE id = ${conv}`;
    expect(row!.handoff_resolved_at).toBeNull();
    expect(row!.handoff_contact).toMatchObject({ email: null, phone: null });
    expect(await sql`SELECT 1 FROM handoff_waits WHERE conversation_id = ${conv}`).toHaveLength(0);
    // It has its own Cancel (1.0.59): the one of the request that ended at its limit changes nothing.
    const [cancel, ...others] = optionsOf("+390060", w.id);
    expect([cancel?.label, others]).toEqual([EN.handoffCard.cancel, []]);
    await play([msg("+390060", firstCancel, { kind: "choice" })], { widget: w.id, secret: w.secret });
    await waitFor(() => sentTo("+390060", w.id).length === 5, 10_000, "the old option's line");
    expect(sentTo("+390060", w.id)[4]).toBe(T.teamGone);
    expect((await sql`SELECT handoff_resolved_at FROM conversations WHERE id = ${conv}`)[0]!.handoff_resolved_at).toBeNull();
    await play([msg("+390060", cancel!.id, { kind: "choice" })], { widget: w.id, secret: w.secret });
    await waitFor(() => sentTo("+390060", w.id).length === 6, 10_000, "the request cancelled");
    expect(sentTo("+390060", w.id)[5]).toBe(T.cancelled);
    expect((await sql`SELECT handoff_cancelled_at FROM conversations WHERE id = ${conv}`)[0]!.handoff_cancelled_at).not.toBeNull();

    // Cancelled by the person: the request ends, and they are told.
    await play([msg("+390061", "I want to talk to a person")], { widget: w.id, secret: w.secret });
    await waitFor(() => sentTo("+390061", w.id).length === 1);
    await pickOption("+390061", EN.handoffCard.yes, w);
    await waitFor(() => sentTo("+390061", w.id).length === 2);
    await pickOption("+390061", EN.handoffCard.cancel, w);
    await waitFor(() => sentTo("+390061", w.id).length === 3, 10_000, "cancelled line");
    expect(sentTo("+390061", w.id)[2]).toBe(T.cancelled);
    const [c2] = await sql`SELECT handoff_cancelled_at FROM conversations WHERE id = ${(await threadOf("+390061", w.id))!.conversation_id}`;
    expect(c2!.handoff_cancelled_at).not.toBeNull();
  });

  it("a public administration's card has the line it had before 1.0.55 (the organization's sector)", async () => {
    const pub = messages("en", undefined, "public").handoffCard.line;
    expect(pub).not.toBe(EN.handoffCard.line);
    await sql`UPDATE tenants SET sector = 'public' WHERE id = ${tenantId}`;
    forgetSector(tenantId);
    try {
      await play([msg("+390080", "I want to talk to a person")]);
      const [offer] = await waitFor(() => sentTo("+390080").length === 1 && sentTo("+390080"), 10_000, "offer");
      expect(offer!.split("\n").slice(-2)).toEqual([EN.handoffCard.question, pub]);
      // A run that stored no card's texts (handoff.proposed): the channel's own card, in the same wording.
      await sql.unsafe(`CREATE OR REPLACE FUNCTION test_no_card() RETURNS trigger LANGUAGE plpgsql AS $$ BEGIN IF NEW.type = 'handoff.proposed' THEN NEW.type := 'test.card'; END IF; RETURN NEW; END $$`);
      await sql.unsafe(`CREATE TRIGGER test_no_card BEFORE INSERT ON run_events FOR EACH ROW EXECUTE FUNCTION test_no_card()`);
      await play([msg("+390081", "I want to talk to a person")]);
      const [own] = await waitFor(() => sentTo("+390081").length === 1 && sentTo("+390081"), 10_000, "own offer");
      expect(own!.split("\n").slice(-2)).toEqual([EN.handoffCard.question, pub]);
    } finally {
      await sql.unsafe(`DROP TRIGGER IF EXISTS test_no_card ON run_events`);
      await sql.unsafe(`DROP FUNCTION IF EXISTS test_no_card()`);
      await sql`UPDATE tenants SET sector = 'general' WHERE id = ${tenantId}`;
      forgetSector(tenantId);
    }
  });

  it("outside operator hours says when the team is back, gives the contacts and takes the request for the team", async () => {
    const a = await admin(
      "POST",
      "/assistants",
      {
        name: "Hours",
        disclaimer: "AI assistant: answers can be wrong.",
        handoff: { enabled: true, message: "A person will write to you here.", url: null, label: null, phone: "+1 555 0100", email: null },
        followUps: false,
        queryRewrite: false,
      },
      201,
    );
    const w = await channelWidget("Hours desk", {}, a.id, { features: { contactForm: true } });
    await admin("PUT", "/operator-hours", { hours: closedNow() }, 200);
    try {
      await play([msg("+390070", "I want to talk to a person")], { widget: w.id, secret: w.secret });
      // No card to confirm (1.0.54: a "yes" would reach nobody): when the team is back and the office's contacts at once.
      const [closed] = await waitFor(() => sentTo("+390070", w.id).length === 1 && sentTo("+390070", w.id));
      expect(closed).toContain(EN.handoffUnavailable);
      expect(closed).not.toContain(EN.handoffCard.question);
      expect(closed).toContain("Phone: +1 555 0100");
      expect(optionsOf("+390070", w.id).map((c) => c.label)).toEqual([T.leaveRequest]);
      const conv = (await threadOf("+390070", w.id))!.conversation_id!;
      // Not recorded by the request alone (contact mode).
      expect((await sql`SELECT handoff_at FROM conversations WHERE id = ${conv}`)[0]!.handoff_at).toBeNull();
      await pickOption("+390070", T.leaveRequest, w);
      await waitFor(() => sentTo("+390070", w.id).length === 2);
      expect(sentTo("+390070", w.id)[1]).toBe(T.leaveRequestSent);
      const [row] = await sql`SELECT handoff_at, handoff_outside_at FROM conversations WHERE id = ${conv}`;
      expect(row!.handoff_at).not.toBeNull();
      expect(row!.handoff_outside_at).not.toBeNull();
    } finally {
      await admin("PUT", "/operator-hours", { hours: null }, 200);
    }
  });

  it("within the hours with nobody of the team online, the card says so, gives the contacts and offers to leave the request (1.0.54)", async () => {
    const a = await admin(
      "POST",
      "/assistants",
      {
        name: "Away",
        disclaimer: "AI assistant: answers can be wrong.",
        handoff: { enabled: true, message: "A person will write to you here.", url: null, label: null, phone: "+1 555 0100", email: null },
        followUps: false,
        queryRewrite: false,
      },
      201,
    );
    const w = await channelWidget("Away desk", {}, a.id);
    const day = [{ from: "00:00", to: "24:00" }];
    const always = { mon: day, tue: day, wed: day, thu: day, fri: day, sat: day, sun: day };
    await admin("PUT", "/operator-hours", { hours: { timeZone: "UTC", weekly: always, outsideHours: "contact" } }, 200);
    try {
      await play([msg("+390072", "I want to talk to a person")], { widget: w.id, secret: w.secret });
      const [offer] = await waitFor(() => sentTo("+390072", w.id).length === 1 && sentTo("+390072", w.id));
      expect(offer).not.toContain(EN.handoffCard.question);
      // What leaving the request leads to, as a condition before the options (pressing Continue records nothing).
      expect(offer).toContain(`${EN.handoffUnavailable}\n\n${EN.handoffCard.away}\nPhone: +1 555 0100\n\n${EN.handoffCard.leaveNote}`);
      expect(optionsOf("+390072", w.id).map((c) => c.label)).toEqual([EN.handoffCard.leave, EN.handoffCard.stay]);
      // Left: recorded for the team, and the person is told nobody is there now.
      await pickOption("+390072", EN.handoffCard.leave, w);
      await waitFor(() => sentTo("+390072", w.id).length === 2);
      expect(sentTo("+390072", w.id)[1]).toContain(EN.handoffRecordedSoon);
      const conv = (await threadOf("+390072", w.id))!.conversation_id!;
      expect((await sql`SELECT handoff_at FROM conversations WHERE id = ${conv}`)[0]!.handoff_at).not.toBeNull();
    } finally {
      await admin("PUT", "/operator-hours", { hours: null }, 200);
    }
  });

  it("a card with groups is numbered lines also where buttons are; the number picks; a closed group's contacts and leaving go to that group (1.0.55)", async () => {
    const a = await admin(
      "POST",
      "/assistants",
      {
        name: "Offices",
        disclaimer: "AI assistant: answers can be wrong.",
        handoff: { enabled: true, message: "A person will write to you here.", url: "https://example.com/contact", label: null, phone: "+1 555 0100", email: "office@example.com" },
        followUps: false,
        queryRewrite: false,
      },
      201,
    );
    // Three buttons (the simulator's default): the card's three options would fit, and are numbered lines all the same.
    const w = await channelWidget("Offices desk", {}, a.id, { features: { contactForm: true } });
    const day = [{ from: "00:00", to: "24:00" }];
    const always = { mon: day, tue: day, wed: day, thu: day, fri: day, sat: day, sun: day };
    await admin("PUT", "/operator-hours", { hours: { timeZone: "UTC", weekly: always, outsideHours: "contact" } }, 200);
    const closed = { timeZone: "UTC", weekly: {}, exceptions: [{ date: new Date(Date.now() + 3 * 86_400_000).toISOString().slice(0, 10), ranges: [{ from: "09:00", to: "10:00" }] }] };
    const tax = await admin("POST", "/teams", { name: "Tax", description: "", hours: closed, contacts: { url: "https://example.com/tax", phone: "+1 555 0199", email: null }, memberIds: [] }, 201);
    try {
      await play([msg("+390075", "I want to talk to a person")], { widget: w.id, secret: w.secret });
      const [card] = await waitFor(() => sentTo("+390075", w.id).length === 1 && sentTo("+390075", w.id), 10_000, "card");
      expect(card).toContain(`1. Tax (${EN.teamCard.unavailable})\n2. ${EN.teamCard.any}\n3. ${EN.handoffCard.stay}\n\n${T.chooseNumber}`);
      expect(optionsOf("+390075", w.id)).toEqual([]);
      // Its number picks it: closed, nothing recorded, the group's page and phone, the office's e-mail where it has none.
      await play([msg("+390075", "1")], { widget: w.id, secret: w.secret });
      const sent = await waitFor(() => sentTo("+390075", w.id).length === 2 && sentTo("+390075", w.id), 10_000, "closed group");
      expect(sent[1]).toContain("Contact page: https://example.com/tax\nPhone: +1 555 0199\nE-mail: office@example.com");
      const conv = (await threadOf("+390075", w.id))!.conversation_id!;
      expect((await sql`SELECT handoff_at FROM conversations WHERE id = ${conv}`)[0]!.handoff_at).toBeNull();
      // Left: the request is in that group, never the general queue.
      await pickOption("+390075", T.leaveRequest, w);
      await waitFor(() => sentTo("+390075", w.id).length === 3, 10_000, "left");
      expect((await sql`SELECT team_id FROM conversations WHERE id = ${conv}`)[0]!.team_id).toBe(tax.id);
    } finally {
      await admin("PUT", "/operator-hours", { hours: null }, 200);
      await admin("DELETE", `/teams/${tax.id}`, undefined, 204);
    }
  });

  it("a wait for a group ended at its limit: that group's contacts, and the request left stays in that group (1.0.55)", async () => {
    const a = await admin(
      "POST",
      "/assistants",
      {
        name: "Group wait",
        disclaimer: "AI assistant: answers can be wrong.",
        handoff: { enabled: true, message: "A person will write to you here.", url: "https://example.com/contact", label: null, phone: "+1 555 0100", email: "office@example.com" },
        followUps: false,
        queryRewrite: false,
      },
      201,
    );
    const w = await channelWidget("Group wait desk", {}, a.id, { features: { contactForm: true } });
    const tax = await admin("POST", "/teams", { name: "Tax", description: "", hours: null, contacts: { url: "https://example.com/tax", phone: "+1 555 0199", email: null }, memberIds: [] }, 201);
    try {
      await play([msg("+390076", "I want to talk to a person")], { widget: w.id, secret: w.secret });
      await waitFor(() => sentTo("+390076", w.id).length === 1, 10_000, "card");
      // Tax, which someone can answer: a wait with its limit.
      await play([msg("+390076", "1")], { widget: w.id, secret: w.secret });
      await waitFor(() => sentTo("+390076", w.id).length === 2, 10_000, "request");
      const conv = (await threadOf("+390076", w.id))!.conversation_id!;
      expect((await sql`SELECT team_id FROM conversations WHERE id = ${conv}`)[0]!.team_id).toBe(tax.id);
      await sql`UPDATE handoff_waits SET expires_at = now() - interval '1 second' WHERE conversation_id = ${conv}`;
      expect(await expireWaits({ sql, bus: s.bus, log: s.log })).toBe(1);
      await waitFor(() => sentTo("+390076", w.id).length === 3, 10_000, "the end at the limit");
      // The group's page and phone, the office's e-mail where it has none.
      expect(sentTo("+390076", w.id)[2]).toBe(`${EN.handoffCard.busy}\n\nContact page: https://example.com/tax\nPhone: +1 555 0199\nE-mail: office@example.com`);
      await pickOption("+390076", T.leaveRequest, w);
      await waitFor(() => sentTo("+390076", w.id).length === 4, 10_000, "left");
      expect(sentTo("+390076", w.id)[3]).toBe(T.leaveRequestSent);
      expect((await sql`SELECT team_id, handoff_resolved_at FROM conversations WHERE id = ${conv}`)[0]).toMatchObject({ team_id: tax.id, handoff_resolved_at: null });
    } finally {
      await admin("DELETE", `/teams/${tax.id}`, undefined, 204);
    }
  });

  it("a wait for a group ended at its limit while nobody of that group can answer: said so, by the group's hours, not the general queue's (1.0.55)", async () => {
    const a = await admin(
      "POST",
      "/assistants",
      {
        name: "Group wait closed",
        disclaimer: "AI assistant: answers can be wrong.",
        handoff: { enabled: true, message: "A person will write to you here.", url: "https://example.com/contact", label: null, phone: "+1 555 0100", email: "office@example.com" },
        followUps: false,
        queryRewrite: false,
      },
      201,
    );
    const w = await channelWidget("Group wait closed desk", {}, a.id);
    // No general hours: the general queue is always open, as before.
    await admin("PUT", "/operator-hours", { hours: null }, 200);
    const tax = await admin("POST", "/teams", { name: "Tax", description: "", hours: null, contacts: { url: "https://example.com/tax", phone: "+1 555 0199", email: null }, memberIds: [] }, 201);
    try {
      await play([msg("+390079", "I want to talk to a person")], { widget: w.id, secret: w.secret });
      await waitFor(() => sentTo("+390079", w.id).length === 1, 10_000, "card");
      await play([msg("+390079", "1")], { widget: w.id, secret: w.secret });
      await waitFor(() => sentTo("+390079", w.id).length === 2, 10_000, "request");
      const conv = (await threadOf("+390079", w.id))!.conversation_id!;
      // Meanwhile the group gets hours of its own, open now, and nobody of it (nor anyone) is online.
      const day = [{ from: "00:00", to: "24:00" }];
      await admin("PUT", `/teams/${tax.id}`, { name: "Tax", description: "", memberIds: [], contacts: { url: "https://example.com/tax", phone: "+1 555 0199", email: null }, hours: { timeZone: "UTC", weekly: { mon: day, tue: day, wed: day, thu: day, fri: day, sat: day, sun: day } }, revision: tax.revision }, 200);
      await sql`UPDATE handoff_waits SET expires_at = now() - interval '1 second' WHERE conversation_id = ${conv}`;
      expect(await expireWaits({ sql, bus: s.bus, log: s.log })).toBe(1);
      await waitFor(() => sentTo("+390079", w.id).length === 3, 10_000, "the end at the limit");
      expect(sentTo("+390079", w.id)[2]).toBe(`${EN.handoffCard.none}\n\nContact page: https://example.com/tax\nPhone: +1 555 0199\nE-mail: office@example.com`);
    } finally {
      await admin("DELETE", `/teams/${tax.id}`, undefined, 204);
    }
  });

  it("a group's request recorded while nobody of it can answer: its contacts, Cancel while waiting, and its end told (1.0.55)", async () => {
    const a = await admin(
      "POST",
      "/assistants",
      {
        name: "Group away",
        disclaimer: "AI assistant: answers can be wrong.",
        handoff: { enabled: true, message: "A person will write to you here.", url: "https://example.com/contact", label: null, phone: "+1 555 0100", email: "office@example.com" },
        followUps: false,
        queryRewrite: false,
      },
      201,
    );
    const w = await channelWidget("Group away desk", {}, a.id);
    const day = [{ from: "00:00", to: "24:00" }];
    // Within the hours; nobody of the team is online.
    await admin("PUT", "/operator-hours", { hours: { timeZone: "UTC", weekly: { mon: day, tue: day, wed: day, thu: day, fri: day, sat: day, sun: day }, outsideHours: "contact" } }, 200);
    const tax = await admin("POST", "/teams", { name: "Tax", description: "", hours: null, contacts: { url: "https://example.com/tax", phone: "+1 555 0199", email: null }, memberIds: [] }, 201);
    try {
      await play([msg("+390077", "I want to talk to a person")], { widget: w.id, secret: w.secret });
      await waitFor(() => sentTo("+390077", w.id).length === 1, 10_000, "card");
      await play([msg("+390077", "1")], { widget: w.id, secret: w.secret });
      const sent = await waitFor(() => sentTo("+390077", w.id).length === 2 && sentTo("+390077", w.id), 10_000, "request");
      // By its name (1.0.56), not as the team.
      expect(sent[1]).toContain(EN.handoffTo.soon.replace("{team}", "Tax"));
      expect(sent[1]).toContain("Contact page: https://example.com/tax\nPhone: +1 555 0199\nE-mail: office@example.com");
      expect(optionsOf("+390077", w.id).map((c) => c.label)).toEqual([EN.handoffCard.cancel]);
      // Closed by the team the next morning without a word: the person is told.
      const conv = (await threadOf("+390077", w.id))!.conversation_id!;
      await admin("POST", `/conversations/${conv}/release`, { resolve: true }, 200);
      await waitFor(() => sentTo("+390077", w.id).length === 3, 10_000, "closed line");
      expect(sentTo("+390077", w.id)[2]).toBe(T.closed);
    } finally {
      await admin("PUT", "/operator-hours", { hours: null }, 200);
      await admin("DELETE", `/teams/${tax.id}`, undefined, 204);
    }
  });

  it("offers only the groups the assistant is limited to; a request moved to a closed one says when it is back, with its contacts, once (1.0.56)", async () => {
    const day = [{ from: "00:00", to: "24:00" }];
    await admin("PUT", "/operator-hours", { hours: { timeZone: "UTC", weekly: { mon: day, tue: day, wed: day, thu: day, fri: day, sat: day, sun: day }, outsideHours: "contact" } }, 200);
    const date = new Date(Date.now() + 3 * 86_400_000).toISOString().slice(0, 10);
    const tours = await admin("POST", "/teams", { name: "Tours", description: "", hours: null, contacts: null, memberIds: [] }, 201);
    const tax = await admin("POST", "/teams", { name: "Tax", description: "", hours: { timeZone: "UTC", weekly: {}, exceptions: [{ date, ranges: [{ from: "09:00", to: "10:00" }] }] }, contacts: { url: "https://example.com/tax", phone: "+1 555 0199", email: null }, memberIds: [] }, 201);
    const a = await admin(
      "POST",
      "/assistants",
      { name: "Tourism", disclaimer: "AI assistant: answers can be wrong.", handoff: { enabled: true, message: "A person will write to you here.", url: null, label: null, email: "office@example.com", teamIds: [tours.id] }, followUps: false, queryRewrite: false },
      201,
    );
    const w = await channelWidget("Tourism desk", {}, a.id);
    const user = await createUser(sql, tenantId, { email: "tourism-agent@example.com", name: "Agent", role: "agent" });
    await redeemLoginCode(sql, await createLoginCode(sql, user!.id), 1, { ip: null, userAgent: null });
    const from = "+390081";
    try {
      await play([msg(from, "I want to talk to a person")], { widget: w.id, secret: w.secret });
      const [card] = await waitFor(() => sentTo(from, w.id).length === 1 && sentTo(from, w.id), 10_000, "card");
      expect(card).toContain(`1. Tours\n2. ${EN.teamCard.any}\n3. ${EN.handoffCard.no}`);
      expect(card).not.toContain("Tax");
      // Chosen, then no longer offered: said so, with the groups of now (none: the card without them).
      await admin("PATCH", `/assistants/${a.id}`, { handoff: { enabled: true, message: "A person will write to you here.", url: null, label: null, teamIds: [] } }, 200);
      await play([msg(from, "1")], { widget: w.id, secret: w.secret });
      const again = (await waitFor(() => sentTo(from, w.id).length === 2 && sentTo(from, w.id), 10_000, "asked again"))[1]!;
      expect(again).toContain(T.teamGone);
      expect(again).toContain(EN.handoffCard.question);
      expect(again).not.toContain("Tours");
      await pickOption(from, EN.handoffCard.yes, w);
      await waitFor(() => sentTo(from, w.id).length === 3, 10_000, "asked");
      const conv = (await threadOf(from, w.id))!.conversation_id!;
      expect((await sql`SELECT team_id FROM conversations WHERE id = ${conv}`)[0]!.team_id).toBeNull();

      // Moved by a person to a group this assistant never offers, closed for three days.
      await admin("POST", `/conversations/${conv}/transfer`, { teamId: tax.id }, 200);
      const moved = (await waitFor(() => sentTo(from, w.id).length === 4 && sentTo(from, w.id), 10_000, "moved"))[3]!;
      const back = whenText("en", new Date(`${date}T09:00:00Z`), new Date(), "UTC");
      expect(moved).toBe(`Your request has been passed to: Tax. Nobody there is available right now: they are back ${back} and will answer you here.\n\n${T.contactPage}: https://example.com/tax\n${T.phone}: +1 555 0199\n${T.email}: office@example.com`);
      // Then to one someone can answer in: where it went, as before.
      await admin("POST", `/conversations/${conv}/transfer`, { teamId: tours.id }, 200);
      const open = (await waitFor(() => sentTo(from, w.id).length === 5 && sentTo(from, w.id), 10_000, "moved again"))[4]!;
      expect(open).toBe(T.moved.replace("{team}", "Tours"));
      await sleep(600);
      expect(sentTo(from, w.id)).toHaveLength(5);
    } finally {
      await sql`UPDATE console_sessions SET last_seen_at = now() - interval '1 hour' WHERE user_id = ${user!.id}`;
      await admin("PUT", "/operator-hours", { hours: null }, 200);
      for (const t of [tours, tax]) await admin("DELETE", `/teams/${t.id}`, undefined, 204);
    }
  });

  it("a request finds its group by itself: the card names it, the message says who has it and offers to change it, by number; unclear, the groups are asked (1.0.56)", async () => {
    const a = await admin(
      "POST",
      "/assistants",
      {
        name: "By topic",
        disclaimer: "AI assistant: answers can be wrong.",
        handoff: { enabled: true, message: "A person will write to you here.", url: null, label: null },
        followUps: false,
        queryRewrite: false,
      },
      201,
    );
    const w = await channelWidget("By topic desk", {}, a.id);
    const group = (name: string, topics: string[]) => admin("POST", "/teams", { name, topics, memberIds: [] }, 201);
    const tax = await group("Tax", ["property tax", "tax bill"]);
    const registry = await group("Registry", ["birth certificate"]);
    await admin("PUT", "/team-settings", { choice: "auto" }, 200);
    const teamOf = async (from: string) => (await sql`SELECT team_id FROM conversations WHERE id = ${(await threadOf(from, w.id))!.conversation_id!}`)[0]!.team_id;
    try {
      await play([msg("+390191", "When is my tax bill due?")], { widget: w.id, secret: w.secret });
      await waitFor(() => sentTo("+390191", w.id).length === 1, 10_000, "answer");
      await play([msg("+390191", "I want to talk to a person")], { widget: w.id, secret: w.secret });
      const card = (await waitFor(() => sentTo("+390191", w.id).length === 2 && sentTo("+390191", w.id), 10_000, "card"))[1];
      expect(card).toContain("Handled by: Tax.");
      expect(card).not.toContain("Registry");
      // Another group before anyone is told: an option of the same message, whose answer lists them all by number.
      expect(optionsOf("+390191", w.id).map((c) => c.label)).toEqual([EN.handoffCard.yes, EN.handoffCard.no, EN.teamAuto.change]);
      await pickOption("+390191", EN.handoffCard.yes, w);
      const sent = await waitFor(() => sentTo("+390191", w.id).length === 3 && sentTo("+390191", w.id), 10_000, "request");
      expect(sent[2]).toContain("Handled by: Tax. A person will write to you here.");
      expect(await teamOf("+390191")).toBe(tax.id);
      // Changed: the other group and the general queue, by number; the request moves.
      expect(optionsOf("+390191", w.id).map((c) => c.label)).toContain(EN.teamAuto.change);
      await pickOption("+390191", EN.teamAuto.change, w);
      const list = (await waitFor(() => sentTo("+390191", w.id).length === 4 && sentTo("+390191", w.id), 10_000, "groups"))[3];
      expect(list).toContain(`1. Registry\n2. ${EN.teamCard.any}\n\n${T.chooseNumber}`);
      expect(list).not.toContain("Tax");
      await play([msg("+390191", "1")], { widget: w.id, secret: w.secret });
      const moved = (await waitFor(() => sentTo("+390191", w.id).length === 5 && sentTo("+390191", w.id), 10_000, "moved"))[4];
      expect(moved).toContain(T.moved.replace("{team}", "Registry"));
      expect(await teamOf("+390191")).toBe(registry.id);

      // Once a person has it, the option is still in the chat and changes nothing: no list, and the request stays theirs.
      const id = (await threadOf("+390191", w.id))!.conversation_id!;
      const option = optionsOf("+390191", w.id).find((c) => c.label === EN.teamAuto.change)!;
      await admin("POST", `/conversations/${id}/assign`, { displayName: "Marco" }, 200);
      const joined = (await waitFor(() => sentTo("+390191", w.id).length === 6 && sentTo("+390191", w.id), 10_000, "joined"))[5];
      expect(joined).toBe(T.joined.replace("{name}", "Marco"));
      await play([msg("+390191", option.id, { kind: "choice" })], { widget: w.id, secret: w.secret });
      await sleep(600);
      expect(sentTo("+390191", w.id)).toHaveLength(6);
      expect(await teamOf("+390191")).toBe(registry.id);

      // Not the group the card names: the list, before the request is made; the number makes it.
      await play([msg("+390194", "When is my tax bill due?")], { widget: w.id, secret: w.secret });
      await waitFor(() => sentTo("+390194", w.id).length === 1, 10_000, "answer");
      await play([msg("+390194", "I want to talk to a person")], { widget: w.id, secret: w.secret });
      await waitFor(() => optionsOf("+390194", w.id).some((c) => c.label === EN.teamAuto.change), 10_000, "card");
      await pickOption("+390194", EN.teamAuto.change, w);
      const every = (await waitFor(() => sentTo("+390194", w.id).length === 3 && sentTo("+390194", w.id), 10_000, "every group"))[2];
      expect(every).toContain(`1. Tax\n2. Registry\n3. ${EN.teamCard.any}`);
      expect((await sql`SELECT handoff_at FROM conversations WHERE id = ${(await threadOf("+390194", w.id))!.conversation_id!}`)[0]!.handoff_at).toBeNull();
      await play([msg("+390194", "2")], { widget: w.id, secret: w.secret });
      await waitFor(() => sentTo("+390194", w.id).length === 4, 10_000, "asked");
      expect(await teamOf("+390194")).toBe(registry.id);

      // Nothing to go by: the numbered groups, none marked.
      await play([msg("+390192", "I want to talk to a person")], { widget: w.id, secret: w.secret });
      const [ask] = await waitFor(() => sentTo("+390192", w.id).length === 1 && sentTo("+390192", w.id), 10_000, "groups asked");
      expect(ask).toContain(`1. Tax\n2. Registry\n3. ${EN.teamCard.any}`);
      expect(ask).not.toContain(EN.teamCard.suggested);
    } finally {
      await admin("PUT", "/team-settings", { choice: "visitor" }, 200);
      for (const t of [tax, registry]) await admin("DELETE", `/teams/${t.id}`, undefined, 204);
    }
  }, 60_000);

  it("a request that went to a closed group by itself: who it is for, its contacts, leaving it there or choosing another group (1.0.56)", async () => {
    const a = await admin(
      "POST",
      "/assistants",
      {
        name: "By topic, closed",
        disclaimer: "AI assistant: answers can be wrong.",
        handoff: { enabled: true, message: "A person will write to you here.", url: null, label: null, confirm: false },
        followUps: false,
        queryRewrite: false,
      },
      201,
    );
    const w = await channelWidget("By topic closed desk", {}, a.id, { features: { contactForm: true } });
    const day = [{ from: "00:00", to: "24:00" }];
    const always = { mon: day, tue: day, wed: day, thu: day, fri: day, sat: day, sun: day };
    await admin("PUT", "/operator-hours", { hours: { timeZone: "UTC", weekly: always, outsideHours: "contact" } }, 200);
    const closed = { timeZone: "UTC", weekly: {}, exceptions: [{ date: new Date(Date.now() + 3 * 86_400_000).toISOString().slice(0, 10), ranges: [{ from: "09:00", to: "10:00" }] }] };
    const tax = await admin("POST", "/teams", { name: "Tax", topics: ["tax bill"], hours: closed, contacts: { url: null, phone: "+1 555 0199", email: null }, memberIds: [] }, 201);
    const registry = await admin("POST", "/teams", { name: "Registry", topics: ["birth certificate"], memberIds: [] }, 201);
    await admin("PUT", "/team-settings", { choice: "auto" }, 200);
    try {
      await play([msg("+390193", "When is my tax bill due?")], { widget: w.id, secret: w.secret });
      await waitFor(() => sentTo("+390193", w.id).length === 1, 10_000, "answer");
      await play([msg("+390193", "I want to talk to a person")], { widget: w.id, secret: w.secret });
      const told = (await waitFor(() => sentTo("+390193", w.id).length === 2 && sentTo("+390193", w.id), 10_000, "closed"))[1];
      expect(told).toContain("Handled by: Tax.");
      expect(told).toContain("Phone: +1 555 0199");
      expect(optionsOf("+390193", w.id).map((c) => c.label)).toEqual([T.leaveRequest, EN.teamAuto.change]);
      const conv = (await threadOf("+390193", w.id))!.conversation_id!;
      expect((await sql`SELECT handoff_at, team_id FROM conversations WHERE id = ${conv}`)[0]).toEqual({ handoff_at: null, team_id: null });
      await pickOption("+390193", T.leaveRequest, w);
      await waitFor(() => sentTo("+390193", w.id).length === 3, 10_000, "left");
      expect((await sql`SELECT team_id FROM conversations WHERE id = ${conv}`)[0]!.team_id).toBe(tax.id);
    } finally {
      await admin("PUT", "/team-settings", { choice: "visitor" }, 200);
      await admin("PUT", "/operator-hours", { hours: null }, 200);
      for (const t of [tax, registry]) await admin("DELETE", `/teams/${t.id}`, undefined, 204);
    }
  });

  it("the line of a move kept for the person's next message says what is true when it goes out, once, and is left out once they no longer wait (1.0.56)", async () => {
    const day = [{ from: "00:00", to: "24:00" }];
    const week = { mon: day, tue: day, wed: day, thu: day, fri: day, sat: day, sun: day };
    await admin("PUT", "/operator-hours", { hours: { timeZone: "UTC", weekly: week, outsideHours: "contact" } }, 200);
    const date = (days: number) => new Date(Date.now() + days * 86_400_000).toISOString().slice(0, 10);
    const tax = { name: "Tax", description: "", contacts: { url: "https://example.com/tax", phone: "+1 555 0199", email: "tax@example.com" }, memberIds: [] };
    /** Tax closed until 9:00 in that many days; without a number, open (the general hours). */
    const hours = (days?: number) => admin("PUT", `/teams/${taxId}`, { ...tax, hours: days === undefined ? null : { timeZone: "UTC", weekly: {}, exceptions: [{ date: date(days), ranges: [{ from: "09:00", to: "10:00" }] }] } }, 200);
    const taxId = (await admin("POST", "/teams", { ...tax, hours: null }, 201)).id as string;
    const tours = (await admin("POST", "/teams", { name: "Tours", description: "", hours: null, contacts: null, memberIds: [] }, 201)).id as string;
    const line = (days: number) => `Your request has been passed to: Tax. Nobody there is available right now: they are back ${whenText("en", new Date(`${date(days)}T09:00:00Z`), new Date(), "UTC")} and will answer you here.`;
    const contacts = `${T.contactPage}: https://example.com/tax\n${T.phone}: +1 555 0199\n${T.email}: tax@example.com`;
    // No groups on the card: a request goes to the general queue, and a person moves it.
    const a = await admin("POST", "/assistants", { name: "Front desk", disclaimer: "AI assistant: answers can be wrong.", handoff: { enabled: true, message: "A person will write to you here.", url: null, label: null, teamIds: [] }, followUps: false, queryRewrite: false }, 201);
    const wide = await channelWidget("Front desk", {}, a.id);
    // Short texts: the line and the contacts go in two.
    const narrow = await channelWidget("Front desk, short texts", { maxText: 160 }, a.id);
    const user = await createUser(sql, tenantId, { email: "moves-agent@example.com", name: "Agent", role: "agent" });
    await redeemLoginCode(sql, await createLoginCode(sql, user!.id), 1, { ip: null, userAgent: null });
    type Out = { kind: string; state: string; text: string };
    const outgoing = async (conv: string) => (await admin("GET", `/conversations/${conv}/channel`, undefined, 200)).items as Out[];
    /** A person who asked for someone and has been silent for longer than the reply window; the texts sent so far. */
    const silent = async (from: string, w = wide) => {
      const label = (x: string) => optionsOf(from, w.id).some((o) => o.label === x);
      await play([msg(from, "I want to talk to a person")], { widget: w.id, secret: w.secret });
      await waitFor(() => label(EN.handoffCard.yes), 10_000, "card");
      await pickOption(from, EN.handoffCard.yes, w);
      await waitFor(() => label(EN.handoffCard.cancel), 10_000, "asked");
      const t = (await threadOf(from, w.id))!;
      // No pass still has the chat with the time before this.
      await s.channels!.idle();
      await sql`UPDATE channel_threads SET last_in_at = now() - interval '25 hours' WHERE id = ${t.id}`;
      return { from, w, thread: t.id, conv: t.conversation_id!, before: sentTo(from, w.id).length };
    };
    /** Moved to a group: its line is kept, in as many texts as given. */
    const move = async (p: { conv: string }, teamId: string, texts: string[]) => {
      await admin("POST", `/conversations/${p.conv}/transfer`, { teamId }, 200);
      await waitFor(async () => JSON.stringify((await outgoing(p.conv)).filter((o) => o.state === "kept").map((o) => o.text)) === JSON.stringify(texts), 10_000, "kept");
    };
    const write = async (p: Awaited<ReturnType<typeof silent>>, n: number) => {
      await play([msg(p.from, "Hello?")], { widget: p.w.id, secret: p.w.secret });
      const sent = await waitFor(() => sentTo(p.from, p.w.id).length >= p.before + n && sentTo(p.from, p.w.id), 10_000, "sent");
      // Marked as sent as well: the pass is over.
      await s.channels!.idle();
      return sent.slice(p.before);
    };
    try {
      // Open again when the person writes: where the request went, no time and no contacts.
      await hours(3);
      const open = await silent("+390091");
      await move(open, taxId, [`${line(3)}\n\n${contacts}`]);
      const short = await silent("+390092", narrow);
      await move(short, taxId, [line(3), contacts]);
      await hours();
      const answer = "Answer to: Hello?";
      expect(await write(open, 2)).toEqual([T.moved.replace("{team}", "Tax"), answer]);
      expect(await write(short, 2)).toEqual([T.moved.replace("{team}", "Tax"), answer]);
      expect((await outgoing(short.conv)).filter((o) => o.state !== "sent")).toEqual([]);

      // Still closed, until another day: that day, in as many texts as it takes now, before the answer.
      await hours(3);
      const later = await silent("+390093");
      await move(later, taxId, [`${line(3)}\n\n${contacts}`]);
      await hours(5);
      expect(await write(later, 2)).toEqual([`${line(5)}\n\n${contacts}`, answer]);

      // Moved again meanwhile: the last move only.
      await hours(3);
      const twice = await silent("+390094");
      await move(twice, taxId, [`${line(3)}\n\n${contacts}`]);
      await move(twice, tours, [`${line(3)}\n\n${contacts}`, T.moved.replace("{team}", "Tours")]);
      expect(await write(twice, 2)).toEqual([T.moved.replace("{team}", "Tours"), answer]);

      // Taken by someone of the group meanwhile: they answer, nobody is waited for.
      const taken = await silent("+390095");
      await move(taken, taxId, [`${line(3)}\n\n${contacts}`]);
      await admin("POST", `/conversations/${taken.conv}/assign`, { displayName: "Marco" }, 200);
      expect(await write(taken, 1)).toEqual([T.joined.replace("{name}", "Marco")]);
      expect((await outgoing(taken.conv)).filter((o) => o.text.includes("Tax")).map((o) => o.state)).toEqual(["cancelled"]);

      // Closed meanwhile: only that.
      const closed = await silent("+390096");
      await move(closed, taxId, [`${line(3)}\n\n${contacts}`]);
      await admin("POST", `/conversations/${closed.conv}/release`, { resolve: true }, 200);
      expect(await write(closed, 2)).toEqual([T.closed, answer]);

      // Told once: nothing more for the same moves, also when their group closes again.
      const all = [open, short, later, twice, taken, closed];
      const counts = () => all.map((p) => sentTo(p.from, p.w.id).length);
      const then = counts();
      for (const p of all) s.channels!.wake(p.thread);
      await sleep(600);
      expect(counts()).toEqual(then);
    } finally {
      await sql`UPDATE console_sessions SET last_seen_at = now() - interval '1 hour' WHERE user_id = ${user!.id}`;
      await admin("PUT", "/operator-hours", { hours: null }, 200);
      for (const id of [taxId, tours]) await admin("DELETE", `/teams/${id}`, undefined, 204);
    }
  });

  it("a card with groups asks while the general queue can answer; with every one closed, the earliest return, as the start screen (1.0.55)", async () => {
    const a = await admin(
      "POST",
      "/assistants",
      { name: "Groups closed", disclaimer: "AI assistant: answers can be wrong.", handoff: { enabled: true, message: "A person will write to you here.", url: null, label: null }, followUps: false, queryRewrite: false },
      201,
    );
    const w = await channelWidget("Groups closed desk", {}, a.id);
    const day = [{ from: "00:00", to: "24:00" }];
    await admin("PUT", "/operator-hours", { hours: { timeZone: "UTC", weekly: { mon: day, tue: day, wed: day, thu: day, fri: day, sat: day, sun: day }, outsideHours: "contact" } }, 200);
    const onDay = (days: number) => ({ timeZone: "UTC", weekly: {}, exceptions: [{ date: new Date(Date.now() + days * 86_400_000).toISOString().slice(0, 10), ranges: [{ from: "09:00", to: "10:00" }] }] });
    const tax = await admin("POST", "/teams", { name: "Tax", description: "", hours: onDay(1), contacts: null, memberIds: [] }, 201);
    const registry = await admin("POST", "/teams", { name: "Registry", description: "", hours: onDay(2), contacts: null, memberIds: [] }, 201);
    // Someone of the general queue is online.
    const user = await createUser(sql, tenantId, { email: "general-agent@example.com", name: "Agent", role: "agent" });
    await redeemLoginCode(sql, await createLoginCode(sql, user!.id), 1, { ip: null, userAgent: null });
    try {
      await play([msg("+390078", "I want to talk to a person")], { widget: w.id, secret: w.secret });
      const [card] = await waitFor(() => sentTo("+390078", w.id).length === 1 && sentTo("+390078", w.id), 10_000, "card");
      // Both groups closed, «Not sure» reaches the person online: the question, and No, never «nobody available».
      expect(card).toContain(EN.handoffCard.question);
      expect(card).not.toContain(EN.handoffUnavailable);
      expect(card).toContain(`1. Tax (${EN.teamCard.unavailable})\n2. Registry (${EN.teamCard.unavailable})\n3. ${EN.teamCard.any}\n4. ${EN.handoffCard.no}`);
      // The general queue closed by its hours as well (back in three days): Tax's return tomorrow, the earliest.
      await sql`UPDATE console_sessions SET last_seen_at = now() - interval '1 hour' WHERE user_id = ${user!.id}`;
      await admin("PUT", "/operator-hours", { hours: { ...onDay(3), outsideHours: "contact" } }, 200);
      await play([msg("+390079", "I want to talk to a person")], { widget: w.id, secret: w.secret });
      const [closed] = await waitFor(() => sentTo("+390079", w.id).length === 1 && sentTo("+390079", w.id), 10_000, "closed card");
      const at = (days: number) => availabilityText({ open: false, opensAt: new Date(`${onDay(days).exceptions[0]!.date}T09:00:00Z`), closesAt: null }, "UTC", "en", new Date());
      expect(closed).toContain(`${at(1)}\n${EN.teamCard.pick}`);
      expect(closed).not.toContain(at(3));
      expect(closed).toContain(`4. ${EN.handoffCard.stay}`);
    } finally {
      await sql`UPDATE console_sessions SET last_seen_at = now() - interval '1 hour' WHERE user_id = ${user!.id}`;
      await admin("PUT", "/operator-hours", { hours: null }, 200);
      await admin("DELETE", `/teams/${tax.id}`, undefined, 204);
      await admin("DELETE", `/teams/${registry.id}`, undefined, 204);
    }
  });

  it("counts only people who may answer on the chat's site: someone online for another site only leaves it away (1.0.55)", async () => {
    const a = await admin(
      "POST",
      "/assistants",
      { name: "Site away", disclaimer: "AI assistant: answers can be wrong.", handoff: { enabled: true, message: "A person will write to you here.", url: null, label: null, phone: "+1 555 0100", email: null }, followUps: false, queryRewrite: false },
      201,
    );
    const w = await channelWidget("Site away desk", {}, a.id);
    const day = [{ from: "00:00", to: "24:00" }];
    await admin("PUT", "/operator-hours", { hours: { timeZone: "UTC", weekly: { mon: day, tue: day, wed: day, thu: day, fri: day, sat: day, sun: day }, outsideHours: "contact" } }, 200);
    // The only person online may answer only on the first chat.
    const user = await createUser(sql, tenantId, { email: "elsewhere-agent@example.com", name: "Agent", role: "agent" });
    await sql`UPDATE console_users SET widget_scope = ${[widgetId]} WHERE id = ${user!.id}`;
    await redeemLoginCode(sql, await createLoginCode(sql, user!.id), 1, { ip: null, userAgent: null });
    try {
      await play([msg("+390177", "I want to talk to a person")], { widget: w.id, secret: w.secret });
      const [card] = await waitFor(() => sentTo("+390177", w.id).length === 1 && sentTo("+390177", w.id), 10_000, "card");
      expect(card).toContain(`${EN.handoffUnavailable}\n\n${EN.handoffCard.away}\nPhone: +1 555 0100`);
      expect(optionsOf("+390177", w.id).map((c) => c.label)).toEqual([EN.handoffCard.leave, EN.handoffCard.stay]);
    } finally {
      await sql`UPDATE console_sessions SET last_seen_at = now() - interval '1 hour' WHERE user_id = ${user!.id}`;
      await admin("PUT", "/operator-hours", { hours: null }, 200);
    }
  });

  it("a wait ended at its limit counts only people who may answer on the chat's site: one online for another site leaves it «nobody», not «busy» (1.0.55)", async () => {
    const a = await admin(
      "POST",
      "/assistants",
      { name: "Site limit", disclaimer: "AI assistant: answers can be wrong.", handoff: { enabled: true, message: "A person will write to you here.", url: null, label: null, phone: "+1 555 0100", email: null }, followUps: false, queryRewrite: false },
      201,
    );
    const w = await channelWidget("Site limit desk", {}, a.id);
    const day = [{ from: "00:00", to: "24:00" }];
    await admin("PUT", "/operator-hours", { hours: { timeZone: "UTC", weekly: { mon: day, tue: day, wed: day, thu: day, fri: day, sat: day, sun: day } } }, 200);
    // Asked while someone who may answer here is online; by the limit only someone of the first chat's site is.
    const here = await createUser(sql, tenantId, { email: "site-limit-here@example.com", name: "Agent", role: "agent" });
    const elsewhere = await createUser(sql, tenantId, { email: "site-limit-elsewhere@example.com", name: "Agent", role: "agent" });
    await sql`UPDATE console_users SET widget_scope = ${[widgetId]} WHERE id = ${elsewhere!.id}`;
    for (const u of [here, elsewhere]) await redeemLoginCode(sql, await createLoginCode(sql, u!.id), 1, { ip: null, userAgent: null });
    try {
      await play([msg("+390178", "I want to talk to a person")], { widget: w.id, secret: w.secret });
      await waitFor(() => sentTo("+390178", w.id).length === 1);
      await pickOption("+390178", EN.handoffCard.yes, w);
      await waitFor(() => sentTo("+390178", w.id).length === 2);
      const conv = (await threadOf("+390178", w.id))!.conversation_id!;
      await sql`UPDATE console_sessions SET last_seen_at = now() - interval '10 minutes' WHERE user_id = ${here!.id}`;
      await sql`UPDATE handoff_waits SET expires_at = now() - interval '1 second' WHERE conversation_id = ${conv}`;
      expect(await expireWaits({ sql, bus: s.bus, log: s.log })).toBe(1);
      await waitFor(() => sentTo("+390178", w.id).length === 3, 10_000, "the end at the limit");
      expect(sentTo("+390178", w.id)[2]).toBe(`${EN.handoffCard.none}\n\nPhone: +1 555 0100`);
    } finally {
      await sql`UPDATE console_sessions SET last_seen_at = now() - interval '1 hour' WHERE user_id IN (${here!.id}, ${elsewhere!.id})`;
      await admin("PUT", "/operator-hours", { hours: null }, 200);
    }
  });

  it("someone of the team online when asked, nobody by the limit: nobody could answer, not busy; the contact link by its own name (1.0.54)", async () => {
    const a = await admin(
      "POST",
      "/assistants",
      {
        name: "Gone",
        disclaimer: "AI assistant: answers can be wrong.",
        handoff: { enabled: true, message: "A person will write to you here.", url: "https://example.com/contact", urlLabel: "Help desk form", label: null, phone: "+1 555 0100", email: null },
        followUps: false,
        queryRewrite: false,
      },
      201,
    );
    const w = await channelWidget("Gone desk", {}, a.id);
    const day = [{ from: "00:00", to: "24:00" }];
    const always = { mon: day, tue: day, wed: day, thu: day, fri: day, sat: day, sun: day };
    await admin("PUT", "/operator-hours", { hours: { timeZone: "UTC", weekly: always } }, 200);
    const user = await createUser(sql, tenantId, { email: "gone-agent@example.com", name: "Agent", role: "agent" });
    await redeemLoginCode(sql, await createLoginCode(sql, user!.id), 1, { ip: null, userAgent: null });
    try {
      await play([msg("+390073", "I want to talk to a person")], { widget: w.id, secret: w.secret });
      await waitFor(() => sentTo("+390073", w.id).length === 1);
      await pickOption("+390073", EN.handoffCard.yes, w);
      await waitFor(() => sentTo("+390073", w.id).length === 2);
      expect(sentTo("+390073", w.id)[1]).toBe("A person will write to you here.\n\nHelp desk form: https://example.com/contact");
      const conv = (await threadOf("+390073", w.id))!.conversation_id!;
      // Everyone of the team left meanwhile; nobody joined within the limit.
      await sql`UPDATE console_sessions SET last_seen_at = now() - interval '10 minutes' WHERE user_id = ${user!.id}`;
      await sql`UPDATE handoff_waits SET expires_at = now() - interval '1 second' WHERE conversation_id = ${conv}`;
      expect(await expireWaits({ sql, bus: s.bus, log: s.log })).toBe(1);
      await waitFor(() => sentTo("+390073", w.id).length === 3, 10_000, "the end at the limit");
      expect(sentTo("+390073", w.id)[2]).toBe(`${EN.handoffCard.none}\n\nHelp desk form: https://example.com/contact\nPhone: +1 555 0100`);
      // Someone writing in Italian, which the assistant has no version of: its card, all in Italian, names the link in
      // Italian, not by the English text.
      await play([msg("+390074", "Vorrei parlare con un operatore, per favore")], { widget: w.id, secret: w.secret });
      const [card] = await waitFor(() => sentTo("+390074", w.id).length === 1 && sentTo("+390074", w.id));
      expect(card).toContain(`${messages("it").handoffCard.away}\n${messages("it").channel.contactPage}: https://example.com/contact`);
      expect(card).not.toContain("Help desk form");
    } finally {
      await admin("PUT", "/operator-hours", { hours: null }, 200);
    }
  });

  it("says a person joined before their first reply, also when they take over and reply while a pass is under way", async () => {
    await play([msg("+390085", "A question first")]);
    await waitFor(() => sentTo("+390085").length === 1);
    const t = await threadOf("+390085");
    const conv = t!.conversation_id!;
    await s.channels!.idle();
    // The order is forced: a pass reads the conversation (no one has joined), then, before it reads the messages, a
    // person takes the conversation over and replies (one transaction), then the pass goes on.
    const core = s.channels as unknown as { collect: (ctx: unknown) => Promise<void> };
    const collect = Object.getPrototypeOf(core).collect as (ctx: unknown) => Promise<void>;
    core.collect = async (ctx: unknown) => {
      delete (core as { collect?: unknown }).collect;
      await admin("POST", `/conversations/${conv}/reply`, { content: "I will look into it.", displayName: "Marco" }, 201);
      return collect.call(core, ctx);
    };
    s.channels!.wake(t!.id);
    await waitFor(() => sentTo("+390085").length === 3, 10_000, "the joined line and the reply");
    expect(Object.hasOwn(core, "collect")).toBe(false);
    expect(sentTo("+390085").slice(1)).toEqual([T.joined.replace("{name}", "Marco"), "Marco: I will look into it."]);
  });

  it("returns a conversation a person took and where nobody wrote for 72 hours to the assistant, in the audit log", async () => {
    await play([msg("+390080", "A question first")]);
    await waitFor(() => sentTo("+390080").length === 1);
    const t = await threadOf("+390080");
    const conv = t!.conversation_id!;
    await admin("POST", `/conversations/${conv}/reply`, { content: "I will look into it.", displayName: "Marco" }, 201);
    await waitFor(() => sentTo("+390080").length === 3);
    // 72 hours pass with no pass running: a pass still in flight would read the moved take-over time as a new take-over.
    await s.channels!.idle();
    await sql`UPDATE messages SET created_at = created_at - interval '73 hours' WHERE conversation_id = ${conv}`;
    await sql`UPDATE conversations SET handoff_at = handoff_at - interval '73 hours', assigned_at = assigned_at - interval '73 hours' WHERE id = ${conv}`;
    s.channels!.wake(t!.id);
    await waitFor(() => sentTo("+390080").length === 4, 10_000, "closed line");
    expect(sentTo("+390080")[3]).toBe(T.closed);
    const [row] = await sql`SELECT mode, handoff_resolved_at FROM conversations WHERE id = ${conv}`;
    expect(row).toMatchObject({ mode: "assistant" });
    expect(row!.handoff_resolved_at).not.toBeNull();
    const audit = await admin("GET", "/audit-log?action=conversations.release", undefined, 200);
    expect(audit.items.find((e: { target: { id: string } }) => e.target.id === conv)).toMatchObject({ actor: { type: "system", name: "channels" }, action: "conversations.release" });
  });

  it("keeps a reply sent after the window and sends it when the person writes again", async () => {
    await play([msg("+390007", "Question one")]);
    await waitFor(() => sentTo("+390007").length === 1);
    const t = await threadOf("+390007");
    const open = await admin("GET", `/conversations/${t!.conversation_id}/channel`, undefined, 200);
    expect(open.window).toMatchObject({ hours: 24, open: true });
    expect(Date.parse(open.window.closesAt) - Date.parse(open.thread.lastInAt)).toBe(24 * 3600_000);
    await sql`UPDATE channel_threads SET last_in_at = now() - interval '25 hours' WHERE id = ${t!.id}`;
    // Before anyone replies: the window is closed, and a reply would wait.
    expect((await admin("GET", `/conversations/${t!.conversation_id}/channel`, undefined, 200)).window).toMatchObject({ hours: 24, open: false });
    const reply = await admin("POST", `/conversations/${t!.conversation_id}/reply`, { content: "Your document is ready.", displayName: "Marco" }, 201);
    const kept = await waitFor(async () => {
      const c = await admin("GET", `/conversations/${t!.conversation_id}/channel`, undefined, 200);
      return c.waitingForContact && c;
    });
    // The reply is tied to its message, and says until when it waits.
    expect(kept.items.at(-1)).toMatchObject({ kind: "reply", state: "kept", messageId: reply.id });
    expect(Date.parse(kept.items.at(-1).expiresAt) - Date.parse(kept.items.at(-1).createdAt)).toBe(7 * 86_400_000);
    expect(kept).toMatchObject({ kept: 2, waiting: 0, window: { open: false } });
    expect(sentTo("+390007")).toHaveLength(1);
    // Releasing the conversation: the next message goes to the assistant again.
    await admin("POST", `/conversations/${t!.conversation_id}/release`, { resolve: true }, 200);
    await play([msg("+390007", "Hello again")]);
    const sent = await waitFor(() => sentTo("+390007").length >= 5 && sentTo("+390007"));
    expect(sent.slice(1)).toEqual([T.joined.replace("{name}", "Marco"), "Marco: Your document is ready.", T.closed, "Answer to: Hello again"]);
  });

  it("withdraws a kept reply on request, lets one kept past CHANNEL_KEPT_DAYS expire, and sends neither", async () => {
    await play([msg("+390027", "Question")]);
    await waitFor(() => sentTo("+390027").length === 1);
    const t = await threadOf("+390027");
    const conv = t!.conversation_id!;
    await sql`UPDATE channel_threads SET last_in_at = now() - interval '25 hours' WHERE id = ${t!.id}`;
    const withdrawn = await admin("POST", `/conversations/${conv}/reply`, { content: "Sorry, wrong person.", displayName: "Marco" }, 201);
    const late = await admin("POST", `/conversations/${conv}/reply`, { content: "Old news.", displayName: "Marco" }, 201);
    const items = await waitFor(async () => {
      const c = await admin("GET", `/conversations/${conv}/channel`, undefined, 200);
      return c.items.filter((i: { messageId: string | null; state: string }) => i.messageId && i.state === "kept").length === 2 && c.items;
    });
    const out = (id: string) => items.find((i: { messageId: string | null }) => i.messageId === id);
    expect((await admin("POST", `/conversations/${conv}/channel/outgoing/${out(withdrawn.id).id}/cancel`, undefined, 200)).state).toBe("cancelled");
    // Only a kept text can be withdrawn; another conversation's is not found.
    expect((await admin("POST", `/conversations/${conv}/channel/outgoing/${out(withdrawn.id).id}/cancel`, undefined, 409)).error.details.reason).toBe("not_kept");
    const other = (await threadOf("+390007"))!.conversation_id!;
    expect((await admin("POST", `/conversations/${other}/channel/outgoing/${out(late.id).id}/cancel`, undefined, 404)).error).toBeTruthy();
    await sql`UPDATE channel_outbound SET created_at = now() - interval '8 days' WHERE id = ${out(late.id).id}`;
    await admin("POST", `/conversations/${conv}/release`, { resolve: true }, 200);
    await play([msg("+390027", "Back again")]);
    const sent = await waitFor(() => sentTo("+390027").length >= 3 && sentTo("+390027"));
    // Neither reply goes: nor does the line saying Marco answers.
    expect(sent.slice(1)).toEqual([T.closed, "Answer to: Back again"]);
    const after = await admin("GET", `/conversations/${conv}/channel`, undefined, 200);
    const state = (id: string) => after.items.find((i: { messageId: string | null }) => i.messageId === id);
    expect(state(withdrawn.id)).toMatchObject({ state: "cancelled" });
    expect(state(late.id)).toMatchObject({ state: "failed", error: "expired", expiresAt: null });
    // Withdrawn is not "not delivered"; expired is. Neither is sent again on request: an expired text needs the person.
    expect(after.failed).toBe(1);
    expect((await admin("POST", `/conversations/${conv}/channel/outgoing/${state(late.id).id}/retry`, undefined, 409)).error.details.reason).toBe("not_retryable");
    expect((await admin("POST", `/conversations/${conv}/channel/outgoing/${state(withdrawn.id).id}/retry`, undefined, 409)).error.details.reason).toBe("not_retryable");
  });

  it("sends a text the provider did not take again when the team asks, and not one already sent", async () => {
    // The answer is refused for good (not a pause of the provider: no retry of its own).
    simulatorLog.failNext(widgetId, { ok: false, retry: false, error: "HTTP 400: chat not found" });
    await play([msg("+390077", "Is anyone reading?")]);
    const t = await waitFor(async () => {
      const x = await threadOf("+390077");
      return x?.conversation_id && x;
    });
    const conv = t.conversation_id!;
    const failed = await waitFor(async () => {
      const c = await admin("GET", `/conversations/${conv}/channel`, undefined, 200);
      return c.items.find((i: { state: string; messageId: string | null }) => i.state === "failed" && i.messageId);
    }, 10_000, "the refused answer");
    expect(failed).toMatchObject({ error: "HTTP 400: chat not found", attempts: 1 });
    expect(sentTo("+390077")).toEqual([]);
    expect((await admin("POST", `/conversations/${conv}/channel/outgoing/${failed.id}/retry`, undefined, 200)).state).toBe("waiting");
    await waitFor(() => sentTo("+390077").length === 1, 10_000, "the answer sent again");
    expect(sentTo("+390077")[0]).toContain("Answer to: Is anyone reading?");
    const after = await waitFor(async () => {
      const c = await admin("GET", `/conversations/${conv}/channel`, undefined, 200);
      return c.items.find((i: { id: string; state: string }) => i.id === failed.id && i.state === "sent") && c;
    });
    expect(after.failed).toBe(0);
    expect(after.items.find((i: { id: string }) => i.id === failed.id)).toMatchObject({ state: "sent", error: null });
    // Sent: nothing to send again; another conversation's text is not found.
    expect((await admin("POST", `/conversations/${conv}/channel/outgoing/${failed.id}/retry`, undefined, 409)).error.details.reason).toBe("not_retryable");
    const other = (await threadOf("+390001"))!.conversation_id!;
    expect((await admin("POST", `/conversations/${other}/channel/outgoing/${failed.id}/retry`, undefined, 404)).error).toBeTruthy();
  });

  it("sends «X is answering you» kept for the person's next message only with a reply of X's, or while X still holds the chat", async () => {
    const T2 = T.joined.replace("{name}", "Marco");
    // The kinds of the texts kept, once these are all.
    const kept = async (conv: string, kinds: string[]) =>
      waitFor(async () => {
        const c = await admin("GET", `/conversations/${conv}/channel`, undefined, 200);
        const now = c.items.filter((i: { state: string }) => i.state === "kept").map((i: { kind: string }) => i.kind);
        return c.waiting === 0 && JSON.stringify(now) === JSON.stringify(kinds) && c;
      }, 10_000, `kept: ${kinds.join(", ")}`);
    const closedWindow = async (to: string) => {
      await play([msg(to, "Question")]);
      await waitFor(() => sentTo(to).length === 1);
      const t = await threadOf(to);
      await sql`UPDATE channel_threads SET last_in_at = now() - interval '25 hours' WHERE id = ${t!.id}`;
      return t!.conversation_id!;
    };
    // Marco replies after the window closed (a long reply: two texts), withdraws it, closes the request; the person writes again.
    const a = await closedWindow("+390031");
    const reply = await admin("POST", `/conversations/${a}/reply`, { content: `I am on it.\n\n${"word ".repeat(816)}`, displayName: "Marco" }, 201);
    const before = await kept(a, ["note", "reply", "reply"]);
    const out = before.items.find((i: { messageId: string | null }) => i.messageId === reply.id);
    await admin("POST", `/conversations/${a}/channel/outgoing/${out.id}/cancel`, undefined, 200);
    // Nothing waits any more, as the Inbox and the Channels page say.
    const now = await admin("GET", `/conversations/${a}/channel`, undefined, 200);
    expect(now).toMatchObject({ kept: 0, waitingForContact: false });
    expect(now.items.find((i: { kind: string }) => i.kind === "note")).toMatchObject({ state: "cancelled" });
    await admin("POST", `/conversations/${a}/release`, { resolve: true }, 200);
    await kept(a, ["ended"]);
    await play([msg("+390031", "Thanks, still there?")]);
    await waitFor(() => sentTo("+390031").length >= 3, 10_000, "the closed line and the answer");
    expect(sentTo("+390031").slice(1)).toEqual([T.closed, "Answer to: Thanks, still there?"]);
    // Marco takes it over after the window closed and hands it back without writing: the line is withdrawn then.
    const b = await closedWindow("+390032");
    await admin("POST", `/conversations/${b}/assign`, { displayName: "Marco" }, 200);
    await kept(b, ["note"]);
    await admin("POST", `/conversations/${b}/release`, { resolve: false }, 200);
    await kept(b, ["ended"]);
    await play([msg("+390032", "Anyone?")]);
    await waitFor(() => sentTo("+390032").length >= 3, 10_000, "the handed-back line and the answer");
    expect(sentTo("+390032").slice(1)).toEqual([T.released, "Answer to: Anyone?"]);
    // While Marco still holds it, the line goes when the person writes: Marco answers them.
    const c = await closedWindow("+390033");
    await admin("POST", `/conversations/${c}/assign`, { displayName: "Marco" }, 200);
    await kept(c, ["note"]);
    await play([msg("+390033", "Hello?")]);
    await waitFor(() => sentTo("+390033").length >= 2, 10_000, "the joined line");
    expect(sentTo("+390033").slice(1)).toEqual([T2]);
    for (const to of ["+390031", "+390032"]) expect(sentTo(to)).not.toContain(T2);
  });

  it("shows a person's number and name only to roles that may reply (agent), not to analyst or editor", async () => {
    await play([msg("+39333444", "Hello", { name: "Maria Rossi" })]);
    await waitFor(() => sentTo("+39333444").length === 1, 10_000, "the answer");
    const t = await threadOf("+39333444");
    const conv = t!.conversation_id!;
    // The channel's details, the conversation, and its row in the list (by its site, so it is on the first page).
    const as = async (role: "analyst" | "editor" | "agent") => {
      const user = await createUser(sql, tenantId, { email: `${role}-channel@example.com`, name: role, role });
      const token = (await redeemLoginCode(sql, await createLoginCode(sql, user!.id), 1, { ip: null, userAgent: null }))!.token;
      const list = await admin("GET", `/conversations?widgetId=${widgetId}&limit=100`, undefined, 200, token);
      return {
        channel: await admin("GET", `/conversations/${conv}/channel`, undefined, 200, token),
        one: await admin("GET", `/conversations/${conv}`, undefined, 200, token),
        row: list.items.find((x: { id: string }) => x.id === conv),
      };
    };
    for (const role of ["analyst", "editor"] as const) {
      const c = await as(role);
      expect(c.channel.thread, role).toMatchObject({ address: null, displayName: null });
      expect(c.one.channel, role).toEqual({ provider: "simulator", threadId: t!.id });
      expect(c.row.channel, role).toEqual({ provider: "simulator", threadId: t!.id });
      expect(JSON.stringify(c), role).not.toMatch(/333444|Maria Rossi/);
    }
    const agent = await as("agent");
    expect(agent.channel.thread).toMatchObject({ address: "+39333444", displayName: "Maria Rossi" });
    // Who may reply reads who is writing in the list and the conversation, without opening the channel's details.
    expect(agent.one.channel).toEqual({ provider: "simulator", threadId: t!.id, name: "Maria Rossi", address: "+39333444" });
    expect(agent.row.channel).toEqual({ provider: "simulator", threadId: t!.id, name: "Maria Rossi", address: "+39333444" });
  });

  it("stores a message that arrives after its window and does not answer it", async () => {
    const before = model.requests.length;
    await play([msg("+390008", "Sent four days ago", { sentAt: new Date(Date.now() - 4 * 86400_000).toISOString() })]);
    const t = await waitFor(async () => {
      const x = await threadOf("+390008");
      return x?.conversation_id && x;
    });
    await waitFor(async () => (await sql`SELECT 1 FROM messages WHERE conversation_id = ${t.conversation_id} AND content = 'Sent four days ago'`).length);
    await sleep(500);
    expect(model.requests.length).toBe(before);
    expect(sentTo("+390008")).toEqual([]);
    expect((await sql`SELECT state FROM channel_inbound WHERE thread_id = ${t.id}`)[0]!.state).toBe("late");
  });

  describe("says that a kind of message is not read whenever silence would be the answer, once for what comes in a row (1.0.58)", () => {
    const voice = (address: string) => msg(address, null, { kind: "audio" });
    const photo = (address: string, caption: string | null = null) => msg(address, caption, { kind: "image" });
    /** Once `n` messages of the chat that are not words are done with, and all it had to send went. */
    const done = async (address: string, n: number, widget = widgetId) => {
      await waitFor(
        async () => (await sql`SELECT 1 FROM channel_inbound i JOIN channel_threads t ON t.id = i.thread_id WHERE t.widget_id = ${widget} AND t.address = ${address} AND i.kind <> 'text' AND i.state = 'told'`).length === n,
        10_000,
        `${n} messages of ${address} told`,
      );
      await s.channels!.idle();
    };
    const got = async (address: string, n: number, widget = widgetId) => {
      await waitFor(() => sentTo(address, widget).length >= n, 10_000, `${n} texts to ${address}`);
      await s.channels!.idle();
      return sentTo(address, widget);
    };
    /** What was sent in the chat went out so many minutes earlier. */
    const earlier = async (address: string, minutes: number, widget = widgetId) =>
      sql`UPDATE channel_outbound SET sent_at = sent_at - make_interval(mins => ${minutes}) WHERE thread_id = ${(await threadOf(address, widget))!.id} AND state = 'sent'`;
    /** The same, set to an age by the database's clock. */
    const sentAgo = async (address: string, age: string) =>
      sql`UPDATE channel_outbound SET sent_at = now() - ${age}::interval WHERE thread_id = ${(await threadOf(address))!.id} AND state = 'sent'`;
    const linesOf = async (address: string, widget = widgetId) =>
      (await sql<{ state: string }[]>`SELECT state FROM channel_outbound WHERE thread_id = ${(await threadOf(address, widget))!.id} AND kind = 'unread' ORDER BY seq`).map((r) => r.state);

    it("ten photos in a row get one line, with one for a voice message among them", async () => {
      await play([photo("+390009")]);
      await play([msg("+390009", null, { kind: "video" })]);
      await play([voice("+390009")]);
      await play([photo("+390009"), photo("+390009"), photo("+390009"), photo("+390009")]);
      for (let i = 0; i < 4; i++) await play([photo("+390009")]);
      await done("+390009", 11);
      expect(sentTo("+390009")).toEqual([T.unread.image, T.unread.audio]);
    });

    it("also when two servers take them at once", async () => {
      const other = createServices(cfg, { sql, log: createLogger("silent"), models: s.models });
      await other.bus.listen();
      const otherApp = createApp(other);
      other.channels!.start({ timing: TIMING });
      try {
        await Promise.all([play([photo("+390860")]), play([photo("+390860")], { app: otherApp }), play([photo("+390860")]), play([photo("+390860")], { app: otherApp })]);
        await done("+390860", 4);
        await other.channels!.idle();
        expect(sentTo("+390860")).toEqual([T.unread.image]);
      } finally {
        await other.channels!.stop();
        await other.executor.shutdown(100);
      }
    });

    it("a voice message is answered again after ten minutes, and the day after in the same conversation", async () => {
      await play([voice("+390861")]);
      expect(await got("+390861", 1)).toEqual([T.unread.audio]);
      const { conversation_id } = (await threadOf("+390861"))!;
      // Whatever other chats got meanwhile.
      model.handler = null;
      await play([msg("+390870", "Is the pool open?")]);
      await got("+390870", 1);
      await sentAgo("+390861", "9 minutes 50 seconds");
      await play([voice("+390861")]);
      await done("+390861", 2);
      expect(sentTo("+390861")).toEqual([T.unread.audio]);
      await sentAgo("+390861", "10 minutes 10 seconds");
      await play([voice("+390861")]);
      expect(await got("+390861", 2)).toEqual([T.unread.audio, T.unread.audio]);
      await sentAgo("+390861", "24 hours");
      await play([voice("+390861")]);
      expect(await got("+390861", 3)).toEqual([T.unread.audio, T.unread.audio, T.unread.audio]);
      expect((await threadOf("+390861"))!.conversation_id).toBe(conversation_id);
    });

    it("a voice message, a question and a voice message within a minute: both voice messages are answered", async () => {
      model.handler = null;
      await play([voice("+390862")]);
      await got("+390862", 1);
      await play([msg("+390862", "When do you open?")]);
      await got("+390862", 2);
      await play([voice("+390862")]);
      const all = [T.unread.audio, expect.stringContaining("Answer to: When do you open?"), T.unread.audio];
      expect(await got("+390862", 3)).toEqual(all);
      // Another right after it is of the same burst.
      await play([voice("+390862")]);
      await done("+390862", 3);
      expect(sentTo("+390862")).toEqual(all);
    });

    it("words sent with a photo are answered each time, and that the photo is not opened is said once; the photos next to it add no line", async () => {
      model.handler = null;
      await play([photo("+390863", "Is this the form?"), photo("+390863"), photo("+390863")]);
      await got("+390863", 2);
      await play([photo("+390863", "And this one?")]);
      const both = [T.more.captionOnly, expect.stringContaining("Answer to: Is this the form?"), "Answer to: And this one?"];
      expect(await got("+390863", 3)).toEqual(both);
      // One without words, in a new exchange, has no other answer.
      await play([photo("+390863")]);
      expect(await got("+390863", 4)).toEqual([...both, T.unread.image]);
    });

    it("a photo next to words of theirs asks for no words: the line says that those are answered, once for all sent together", async () => {
      model.handler = null;
      const answer = (question: string) => expect.stringContaining(`Answer to: ${question}`);
      const all: unknown[] = [];
      const next = async (msgs: Record<string, unknown>[], ...texts: unknown[]) => {
        await play(msgs);
        all.push(...texts);
        expect(await got("+390871", all.length)).toEqual(all);
      };
      await next([photo("+390871"), msg("+390871", "Is this the form?")], T.more.captionOnly, answer("Is this the form?"));
      await next([msg("+390871", "And this?"), photo("+390871")], T.more.captionOnly, answer("And this?"));
      // An album whose words are on one photo, whichever.
      await next([photo("+390871", "Album one"), photo("+390871"), photo("+390871")], T.more.captionOnly, answer("Album one"));
      await next([photo("+390871"), photo("+390871", "Album two"), photo("+390871")], T.more.captionOnly, answer("Album two"));
      // Of several kinds: one line, not one for each.
      await next([photo("+390871"), voice("+390871"), msg("+390871", "All three?")], T.more.captionOnly, answer("All three?"));
      // A number is a choice, not words; and what a STOP drops is not answered.
      await next([photo("+390871"), msg("+390871", "7")], T.unread.image, answer("7"));
      await next([msg("+390871", "9"), photo("+390871")], T.unread.image, answer("9"));
      await next([msg("+390871", "Never mind this"), photo("+390871"), msg("+390871", "Nor this"), msg("+390871", "STOP"), msg("+390871", "8")], T.unread.image, T.stopped, answer("8"));
      // Alone, and the question once the line has gone.
      await next([photo("+390871")], T.unread.image);
      await next([msg("+390871", "What I need is a permit")], answer("What I need is a permit"));
    });

    it("while an answer waits to go, a voice message is of the burst before it", async () => {
      model.handler = null;
      const w = await channelWidget("Answer not gone desk");
      const at = { widget: w.id, secret: w.secret };
      await play([voice("+390872")], at);
      await got("+390872", 1, w.id);
      const { id } = (await threadOf("+390872", w.id))!;
      simulatorLog.failNext(w.id, { ok: false, retry: true, error: "HTTP 503", retryAfterMs: 600_000 });
      await play([msg("+390872", "When do you close?")], at);
      await waitFor(async () => (await sql`SELECT 1 FROM channel_outbound WHERE thread_id = ${id} AND kind = 'answer' AND attempts = 1`).length === 1, 10_000, "the answer tried");
      await s.channels!.idle();
      await play([voice("+390872")], at);
      await done("+390872", 2, w.id);
      expect(await linesOf("+390872", w.id)).toEqual(["sent"]);
      await sql`UPDATE channel_outbound SET next_attempt_at = now() WHERE thread_id = ${id} AND state = 'waiting'`;
      s.channels!.wake(id);
      expect(await got("+390872", 2, w.id)).toEqual([T.unread.audio, expect.stringContaining("Answer to: When do you close?")]);
    });

    it("a line still waiting or kept is not said twice, and one that was not delivered is said again", async () => {
      const w = await channelWidget("Line not gone desk");
      const at = { widget: w.id, secret: w.secret };
      // It could not go for now: also when it has waited for long.
      simulatorLog.failNext(w.id, { ok: false, retry: true, error: "HTTP 503", retryAfterMs: 600_000 });
      await play([voice("+390864")], at);
      const { id } = (await waitFor(() => threadOf("+390864", w.id)))!;
      await waitFor(async () => (await sql`SELECT 1 FROM channel_outbound WHERE thread_id = ${id} AND attempts = 1`).length === 1, 10_000, "tried");
      await s.channels!.idle();
      await sql`UPDATE channel_outbound SET created_at = created_at - interval '1 hour' WHERE thread_id = ${id}`;
      await play([voice("+390864")], at);
      await done("+390864", 2, w.id);
      expect(await linesOf("+390864", w.id)).toEqual(["waiting"]);
      await sql`UPDATE channel_outbound SET next_attempt_at = now() WHERE thread_id = ${id}`;
      s.channels!.wake(id);
      expect(await got("+390864", 1, w.id)).toEqual([T.unread.audio]);

      // Kept for their next message, which comes the day after, in a new conversation.
      simulatorLog.failNext(w.id, { ok: false, retry: false, windowClosed: true, error: "outside the window" });
      await play([voice("+390865")], at);
      const kept = (await waitFor(() => threadOf("+390865", w.id)))!;
      await waitFor(async () => (await linesOf("+390865", w.id)).join() === "kept", 10_000, "kept");
      await s.channels!.idle();
      const first = (await threadOf("+390865", w.id))!.conversation_id;
      await sql`UPDATE conversations SET created_at = created_at - interval '25 hours' WHERE id = ${first}`;
      await play([voice("+390865")], at);
      await done("+390865", 2, w.id);
      expect(sentTo("+390865", w.id)).toEqual([T.unread.audio]);
      expect(await sql`SELECT 1 FROM channel_outbound WHERE thread_id = ${kept.id} AND kind = 'unread'`).toHaveLength(1);
      expect((await threadOf("+390865", w.id))!.conversation_id).not.toBe(first);

      simulatorLog.failNext(w.id, { ok: false, retry: false, error: "HTTP 400" });
      await play([voice("+390866")], at);
      await waitFor(() => threadOf("+390866", w.id));
      await waitFor(async () => (await linesOf("+390866", w.id)).join() === "failed", 10_000, "failed");
      await play([voice("+390866")], at);
      expect(await got("+390866", 1, w.id)).toEqual([T.unread.audio]);
      expect(await linesOf("+390866", w.id)).toEqual(["failed", "sent"]);
    });

    it("while a person has the chat, after each reply of theirs; while the channel is off, once per conversation as before", async () => {
      const w = await channelWidget("Person and voice desk");
      const at = { widget: w.id, secret: w.secret };
      await play([voice("+390867")], at);
      await got("+390867", 1, w.id);
      const conv = (await threadOf("+390867", w.id))!.conversation_id;
      const reply = (content: string) => admin("POST", `/conversations/${conv}/reply`, { content, displayName: "Marco" }, 201);
      await reply("Which form is it?");
      await got("+390867", 3, w.id);
      await play([voice("+390867")], at);
      await got("+390867", 4, w.id);
      // Switched off, the chats a person has go on.
      await admin("POST", `/widgets/${w.id}/pause`, { mode: "notice" }, 200);
      await reply("Please write it.");
      await got("+390867", 5, w.id);
      await play([voice("+390867")], at);
      await got("+390867", 6, w.id);
      await admin("POST", `/conversations/${conv}/release`, { resolve: true }, 200);
      const all = [T.unread.audio, T.joined.replace("{name}", "Marco"), "Marco: Which form is it?", T.unread.audio, "Marco: Please write it.", T.unread.audio, T.closed];
      expect(await got("+390867", 7, w.id)).toEqual(all);
      // With the assistant again, and off: words next to them are not answered either.
      await play([voice("+390867"), photo("+390867"), msg("+390867", "Hello?")], at);
      await done("+390867", 5, w.id);
      await earlier("+390867", 11, w.id);
      await play([voice("+390867"), photo("+390867")], at);
      await done("+390867", 7, w.id);
      expect(sentTo("+390867", w.id)).toEqual([...all, T.unread.image, EN.paused]);
    });

    it("a line of a server before 1.0.58 counts for its kind while the message it answered is there", async () => {
      await play([voice("+390868")]);
      await got("+390868", 1);
      const { id } = (await threadOf("+390868"))!;
      await sql`UPDATE channel_outbound SET source = 'in:' || split_part(source, ':', 2) WHERE thread_id = ${id}`;
      await play([voice("+390868"), photo("+390868")]);
      await done("+390868", 3);
      expect(sentTo("+390868")).toEqual([T.unread.audio, T.unread.image]);
      await sql`DELETE FROM channel_inbound WHERE thread_id = ${id}`;
      await play([voice("+390868")]);
      expect(await got("+390868", 3)).toEqual([T.unread.audio, T.unread.image, T.unread.audio]);
    });

    it("what was asked before the line is still answered by a number: the privacy notice, the offer of a person", async () => {
      model.handler = null;
      const w = await channelWidget("Numbers and voice desk", { buttons: 0 }, assistantId, { theme: { privacyAck: { enabled: true } } });
      const at = { widget: w.id, secret: w.secret };
      await play([msg("+390869", "What are the opening hours?")], at);
      expect((await got("+390869", 1, w.id))[0]).toContain(T.ackRequired);
      await play([photo("+390869")], at);
      expect((await got("+390869", 2, w.id))[1]).toBe(T.unread.image);
      await play([msg("+390869", "1")], at);
      expect((await got("+390869", 3, w.id))[2]).toBe("Answer to: What are the opening hours?");
      await play([voice("+390869")], at);
      await got("+390869", 4, w.id);
      await play([msg("+390869", "I want to talk to a person")], at);
      expect((await got("+390869", 5, w.id))[4]).toContain(`1. ${EN.handoffCard.yes}`);
      await play([voice("+390869")], at);
      expect((await got("+390869", 6, w.id))[5]).toBe(T.unread.audio);
      await play([msg("+390869", "1")], at);
      expect((await got("+390869", 7, w.id))[6]).toContain("A person will write to you here.");
      expect(await sql`SELECT 1 FROM conversations WHERE id = ${(await threadOf("+390869", w.id))!.conversation_id} AND handoff_at IS NOT NULL`).toHaveLength(1);
    });
  });

  describe("a photo or a voice message waits a moment for the words that may follow it, where the assistant answers (1.0.59)", () => {
    const voice = (address: string) => msg(address, null, { kind: "audio" });
    const photo = (address: string, caption: string | null = null) => msg(address, caption, { kind: "image" });
    /** `work` with waits that no test sees the end of: what goes meanwhile did not wait. Then the usual ones again, as after a restart. */
    const waiting = async (work: () => Promise<void>) => {
      await s.channels!.stop();
      s.channels!.start({ timing: { ...TIMING, quietMs: 60_000, batchMaxMs: 120_000 } });
      try {
        await work();
      } finally {
        await s.channels!.stop();
        s.channels!.start({ timing: TIMING });
      }
    };
    const got = async (address: string, n: number, widget = widgetId) => {
      await waitFor(() => sentTo(address, widget).length >= n, 10_000, `${n} texts to ${address}`);
      await s.channels!.idle();
      return sentTo(address, widget);
    };
    /** Once a pass has looked at all that arrived: what still waits, and what was sent. */
    const looked = async (address: string, widget = widgetId) => {
      const { id } = (await threadOf(address, widget))!;
      await s.channels!.idle();
      s.channels!.wake(id);
      await s.channels!.idle();
      return { left: (await sql`SELECT 1 FROM channel_inbound WHERE thread_id = ${id} AND state = 'waiting'`).length, sent: sentTo(address, widget) };
    };
    /** What waits arrived so many seconds earlier: the `first` of it, or all. */
    const older = async (address: string, seconds: number, first = false) => {
      const { id } = (await threadOf(address))!;
      await sql`UPDATE channel_inbound SET created_at = created_at - make_interval(secs => ${seconds}) WHERE id IN (
        SELECT id FROM channel_inbound WHERE thread_id = ${id} AND state = 'waiting' ORDER BY created_at LIMIT ${first ? 1 : 100})`;
    };

    it("its question comes right after it: it is not asked for, and is answered", async () => {
      model.handler = null;
      await waiting(async () => {
        await play([photo("+390890")]);
        expect(await looked("+390890")).toEqual({ left: 1, sent: [] });
        await play([msg("+390890", "Is this the form?")]);
        expect(await got("+390890", 1)).toEqual([T.more.captionOnly]);
        // An album sent photo by photo, its words with the second one.
        await play([photo("+390891")]);
        expect(await looked("+390891")).toEqual({ left: 1, sent: [] });
        await play([photo("+390891", "And this one?")]);
        expect(await got("+390891", 1)).toEqual([T.more.captionOnly]);
      });
      expect(await got("+390890", 2)).toEqual([T.more.captionOnly, expect.stringContaining("Answer to: Is this the form?")]);
      expect(await got("+390891", 2)).toEqual([T.more.captionOnly, expect.stringContaining("Answer to: And this one?")]);
    }, 60_000);

    it("alone it gets its line after the quiet time, and a burst that does not end after the longest wait; also when the server restarts meanwhile", async () => {
      await waiting(async () => {
        await play([photo("+390892")]);
        await play([photo("+390892"), voice("+390892")]);
        await older("+390892", 59);
        expect(await looked("+390892")).toEqual({ left: 3, sent: [] });
        // Another one: a new quiet time for all of them.
        await play([photo("+390892")]);
        await older("+390892", 2, true);
        expect(await looked("+390892")).toEqual({ left: 4, sent: [] });
        await older("+390892", 60);
        s.channels!.wake((await threadOf("+390892"))!.id);
        expect(await got("+390892", 2)).toEqual([T.unread.image, T.unread.audio]);
        expect((await looked("+390892")).left).toBe(0);

        await play([photo("+390893")]);
        await play([photo("+390893")]);
        await older("+390893", 115, true);
        expect(await looked("+390893")).toEqual({ left: 2, sent: [] });
        await older("+390893", 5, true);
        s.channels!.wake((await threadOf("+390893"))!.id);
        expect(await got("+390893", 1)).toEqual([T.unread.image]);
        expect((await looked("+390893")).left).toBe(0);

        await play([photo("+390879")]);
        expect(await looked("+390879")).toEqual({ left: 1, sent: [] });
        await older("+390879", 60);
        s.channels!.wake((await threadOf("+390879"))!.id);
        expect(await got("+390879", 1)).toEqual([T.unread.image]);

        await play([photo("+390894")]);
        expect(await looked("+390894")).toEqual({ left: 1, sent: [] });
      });
      expect(await got("+390894", 1)).toEqual([T.unread.image]);
    }, 60_000);

    it("while the answer to their words is written: said at once, for that answer", async () => {
      let go!: () => void;
      const gate = new Promise<void>((ok) => (go = ok));
      model.handler = async function* (r) {
        if (r.question === "Slow one") await gate;
        yield { type: "text", text: `Answer to: ${r.question}` };
      };
      try {
        const before = model.requests.length;
        await play([msg("+390895", "Slow one")]);
        await waitFor(() => model.requests.length > before, 10_000, "the answer to start");
        await waiting(async () => {
          await play([photo("+390895"), voice("+390895")]);
          expect(await got("+390895", 1)).toEqual([T.more.captionOnly]);
          expect((await looked("+390895")).left).toBe(0);
          go();
          await got("+390895", 2);
          // Answered: nothing of theirs is still to be answered.
          await play([photo("+390895")]);
          expect(await looked("+390895")).toEqual({ left: 1, sent: [T.more.captionOnly, expect.stringContaining("Answer to: Slow one")] });
        });
        expect(await got("+390895", 3)).toEqual([T.more.captionOnly, expect.stringContaining("Answer to: Slow one"), T.unread.image]);
      } finally {
        go();
        model.handler = null;
      }
    }, 60_000);

    it("whatever else they send ends the wait, its line first; with a person of the team, or the channel off, there is none", async () => {
      model.handler = null;
      const w = await channelWidget("No wait desk");
      const at = { widget: w.id, secret: w.secret };
      await play([msg("+390896", "Hello?")], at);
      await got("+390896", 1, w.id);
      const conv = (await threadOf("+390896", w.id))!.conversation_id;
      await waiting(async () => {
        await play([photo("+390897")]);
        expect(await looked("+390897")).toEqual({ left: 1, sent: [] });
        await play([msg("+390897", "STOP")]);
        // Nothing more goes to them, not even that line.
        expect(await got("+390897", 1)).toEqual([T.stopped]);
        expect(await looked("+390897")).toEqual({ left: 0, sent: [T.stopped] });
        await play([photo("+390898")]);
        expect(await looked("+390898")).toEqual({ left: 1, sent: [] });
        await play([msg("+390898", "7")]);
        expect(await got("+390898", 1)).toEqual([T.unread.image]);
        await play([msg("+390887", "7")]);
        expect(await looked("+390887")).toEqual({ left: 1, sent: [] });
        await play([photo("+390887")]);
        expect(await got("+390887", 1)).toEqual([T.unread.image]);

        // Taken over while it waits, then with the person.
        const first = sentTo("+390896", w.id);
        await play([photo("+390896")], at);
        expect(await looked("+390896", w.id)).toEqual({ left: 1, sent: first });
        await admin("POST", `/conversations/${conv}/reply`, { content: "Which form?", displayName: "Marco" }, 201);
        const all = [...first, T.unread.image, T.joined.replace("{name}", "Marco"), "Marco: Which form?"];
        expect(await got("+390896", all.length, w.id)).toEqual(all);
        await play([voice("+390896")], at);
        expect(await got("+390896", all.length + 1, w.id)).toEqual([...all, T.unread.audio]);

        await admin("POST", `/widgets/${w.id}/pause`, { mode: "notice" }, 200);
        await play([photo("+390899")], at);
        expect(await got("+390899", 1, w.id)).toEqual([T.unread.image]);
      });
    }, 60_000);
  });

  it("splits a long answer between paragraphs and lists its sources under it", async () => {
    const src = await admin("POST", "/sources", { name: "Comune", type: "manual" }, 201);
    await admin("PUT", `/sources/${src.id}/documents`, { title: "Registry office hours", url: "https://example.com/registry", content: "The registry office is open from 9 to 12, Monday to Friday." }, 200);
    const a = await admin("POST", "/assistants", { name: "Docs", sourceIds: [src.id], followUps: false, queryRewrite: false }, 201);
    const w = await channelWidget("Docs desk", { maxText: 1000 }, a.id);
    model.handler = async function* (r) {
      if (/long/.test(r.question)) {
        yield { type: "text", text: `${"a".repeat(600)}\n\n${"b".repeat(600)}\n\n${"c".repeat(300)}` };
        return;
      }
      yield { type: "text", text: "It is open from 9 to 12 [1]." };
    };
    await play([msg("+390010", "registry office hours")], { widget: w.id, secret: w.secret });
    const [answer] = await waitFor(() => sentTo("+390010", w.id).length === 1 && sentTo("+390010", w.id));
    // Every cited page once, under the sources' heading, as the widget's «Fonti».
    expect(answer).toMatch(/\n\nIt is open from 9 to 12 \[1\]\.\n\nSources\n1\. Registry office hours: https:\/\/example\.com\/registry$/);
    await play([msg("+390010", "a long answer please")], { widget: w.id, secret: w.secret });
    const all = await waitFor(() => sentTo("+390010", w.id).length === 3 && sentTo("+390010", w.id));
    expect(all.slice(1)).toEqual(["a".repeat(600), `${"b".repeat(600)}\n\n${"c".repeat(300)}`]);
    model.handler = null;
  });

  it("answers with quotes past the daily budget and with no model, like the widget", async () => {
    const src = await admin("POST", "/sources", { name: "Fees", type: "manual" }, 201);
    await admin("PUT", `/sources/${src.id}/documents`, { title: "Fees", content: "An identity card costs 22 euros at the registry office." }, 200);
    const quotes = await admin("POST", "/assistants", { name: "Quotes", modelAlias: "quotes", sourceIds: [src.id], followUps: false, queryRewrite: false }, 201);
    const w = await channelWidget("No model", {}, quotes.id);
    const before = model.requests.length;
    await play([msg("+390011", "identity card cost")], { widget: w.id, secret: w.secret });
    const [a] = await waitFor(() => sentTo("+390011", w.id).length === 1 && sentTo("+390011", w.id));
    expect(a).toContain("22 euros");
    expect(model.requests.length).toBe(before);

    const budget = await admin("POST", "/assistants", { name: "Budget", sourceIds: [src.id], followUps: false, queryRewrite: false }, 201);
    const wb = await channelWidget("Budget", {}, budget.id);
    await admin("PATCH", `/widgets/${wb.id}`, { dailyTokenBudget: 1 }, 200);
    await sql`INSERT INTO runs (id, tenant_id, conversation_id, widget_id, user_message_id, status, model_alias, assistant_version, input_tokens, output_tokens, finished_at)
      SELECT 'run_budget', ${tenantId}, c.id, ${wb.id}, m.id, 'completed', 'standard', 1, 50, 50, now()
      FROM conversations c JOIN messages m ON m.conversation_id = c.id WHERE c.widget_id = ${w.id} LIMIT 1`;
    await play([msg("+390012", "identity card cost")], { widget: wb.id, secret: wb.secret });
    const [b] = await waitFor(() => sentTo("+390012", wb.id).length === 1 && sentTo("+390012", wb.id));
    expect(b).toContain("22 euros");
    expect(model.requests.length).toBe(before);
  });

  it("sends one line for a failed answer", async () => {
    const a = await admin("POST", "/assistants", { name: "Flaky", modelAlias: "flaky", followUps: false, queryRewrite: false }, 201);
    const f = await channelWidget("Flaky", {}, a.id);
    await play([msg("+390013", "Will this fail?")], { widget: f.id, secret: f.secret });
    await waitFor(() => sentTo("+390013", f.id).length === 1);
    // The run's own line, as the widget shows it.
    expect(sentTo("+390013", f.id)).toEqual([EN.failed.model_error]);
  });

  it("sends one line for an answer interrupted by a restart", async () => {
    // A second process answers and is stopped in the middle (a restart).
    const other = createServices(cfg, { sql, log: createLogger("silent"), models: new ModelRegistry({ deployments: [{ id: "extractive", provider: "builtin-extractive" }], aliases: { standard: ["extractive"] } }) });
    const hang = new ScriptModel("hang");
    hang.handler = async function* (r) {
      yield { type: "text", text: "Partial…" };
      // Until the run is stopped (also when it was stopped before this line ran).
      await new Promise((_, no) => {
        if (r.signal.aborted) no(r.signal.reason);
        r.signal.addEventListener("abort", () => no(r.signal.reason));
      });
    };
    other.models.register(hang, ["standard"]);
    await other.bus.listen();
    const otherApp = createApp(other);
    await s.channels!.stop();
    other.channels!.start({ timing: { quietMs: 100, batchMaxMs: 400 } });
    await play([msg("+390014", "Interrupted?")], { app: otherApp });
    await waitFor(() => hang.requests.length === 1);
    await other.channels!.stop(100);
    await other.executor.shutdown(0);
    s.channels!.start({ timing: TIMING });
    // The stopped process records how the answer ended; if it could not, the reaper of a live one does (as in production).
    await waitFor(
      async () => {
        await s.executor.reapStale(4000);
        return sentTo("+390014").length === 1;
      },
      12_000,
      "failed line after restart",
    );
    expect(sentTo("+390014")).toEqual([EN.failed.executor_lost]);
    model.handler = null;
    // Starting a second process and stopping it in the middle takes a while on a slow machine.
  }, 45_000);

  /** An answer being written in the conversation of `address`, by a server lost a minute ago; `ended` (SQL): only its run was ended, then, as servers before 1.0.57 could leave it. */
  const lostAnswer = async (address: string, ended: "now()" | "now() - interval '2 minutes'" | null) => {
    const conversationId = (await threadOf(address))!.conversation_id!;
    const id = `run_lost_${address.slice(1)}`;
    const m = { tenantId, conversationId, runId: id };
    const question = await insertMessage(sql, { tenantId, conversationId, role: "user", content: "Which papers do I need?", status: "complete" });
    const answer = await insertMessage(sql, { ...m, role: "assistant", content: "", status: "streaming" });
    await sql`
      INSERT INTO runs (id, tenant_id, conversation_id, widget_id, user_message_id, assistant_message_id, status, model_alias, assistant_version, heartbeat_at, finished_at)
      VALUES (${id}, ${tenantId}, ${conversationId}, ${widgetId}, ${question.id}, ${answer.id}, ${ended ? "failed" : "running"}, 'standard', 1, now() - interval '1 minute', ${ended ? sql.unsafe(ended) : null})`;
    return answer.id;
  };

  it("an answer whose end the database refused once is ended with its run at the next try, and the answers after it arrive", async () => {
    await play([msg("+390097", "Hello?")]);
    await waitFor(() => sentTo("+390097").length === 1);
    const id = await lostAnswer("+390097", null);
    await sql.unsafe(`
      CREATE SEQUENCE refusals;
      CREATE FUNCTION refuse_once() RETURNS trigger LANGUAGE plpgsql AS $$ BEGIN IF nextval('refusals') = 1 THEN RAISE EXCEPTION 'refused'; END IF; RETURN NEW; END $$;
      CREATE TRIGGER refusal BEFORE UPDATE OF status ON messages FOR EACH ROW WHEN (NEW.status = 'failed') EXECUTE FUNCTION refuse_once();`);
    try {
      expect(await s.executor.reapStale()).toBe(0);
      expect(await s.executor.reapStale()).toBe(1);
    } finally {
      await sql.unsafe("DROP TRIGGER refusal ON messages; DROP FUNCTION refuse_once; DROP SEQUENCE refusals;");
    }
    expect((await sql`SELECT status FROM messages WHERE id = ${id}`)[0]!.status).toBe("failed");
    await play([msg("+390097", "And on Sunday?")]);
    await waitFor(() => sentTo("+390097").length === 3, 10_000, "the next answer");
    expect(sentTo("+390097").slice(1)).toEqual([EN.failed.executor_lost, "Answer to: And on Sunday?"]);
  });

  it("an answer left as being written although its run ended (before 1.0.57) counts as failed: the answers after it arrive", async () => {
    await play([msg("+390098", "Hello?")]);
    await waitFor(() => sentTo("+390098").length === 1);
    await lostAnswer("+390098", "now() - interval '2 minutes'");
    await play([msg("+390098", "And on Sunday?")]);
    await waitFor(() => sentTo("+390098").length === 3, 10_000, "the next answer");
    expect(sentTo("+390098").slice(1)).toEqual([T.failed, "Answer to: And on Sunday?"]);
  });

  /** A channel whose assistant books with an action that does not ask; its first answer waits for `gate` after the booking. */
  const bookingDesk = async (name: string, path: string, gate: Promise<void>) => {
    const action = await admin("POST", "/actions", { name: `book_${path}`, title: "Book", description: "Book a slot", method: "POST", url: `${actionBase}/${path}`, confirm: false }, 201);
    const a = await admin("POST", "/assistants", { name, actionIds: [action.id], followUps: false, queryRewrite: false }, 201);
    const w = await channelWidget(name, {}, a.id);
    model.handler = async function* (r) {
      if (r.messages.at(-1)?.role !== "tool") return yield { type: "tool_call", call: { id: "b1", name: `book_${path}`, input: {} } };
      await gate;
      yield { type: "text", text: "Booked." };
    };
    return { w, booked: () => actionCalls.filter((c) => c.startsWith(`/${path} `)).length };
  };

  it("a Cancel of an earlier request does not cancel the one that waits now, and says so; the newer one's does (1.0.59)", async () => {
    model.handler = null;
    const w = await channelWidget("Old cancel desk");
    const at = { widget: w.id, secret: w.secret };
    const address = "+390888";
    const got = async (n: number) => {
      await waitFor(() => sentTo(address, w.id).length >= n, 10_000, `${n} texts`);
      await s.channels!.idle();
      return sentTo(address, w.id);
    };
    const press = (id: string) => play([msg(address, id, { kind: "choice" })], at);
    /** A request for a person, whose text is the `n`th: the id of its Cancel. */
    const request = async (n: number) => {
      await play([msg(address, "I want to talk to a person")], at);
      await got(n - 1);
      await pickOption(address, EN.handoffCard.yes, w);
      await got(n);
      return optionsOf(address, w.id).find((c) => c.label === EN.handoffCard.cancel)!.id;
    };
    const waits = async () => (await sql`SELECT 1 FROM conversations WHERE id = ${(await threadOf(address, w.id))!.conversation_id} AND handoff_at IS NOT NULL AND handoff_resolved_at IS NULL`).length === 1;
    const first = await request(2);
    await press(first);
    expect((await got(3))[2]).toBe(T.cancelled);
    expect(await waits()).toBe(false);

    const second = await request(5);
    await press(first);
    expect((await got(6))[5]).toBe(T.teamGone);
    expect(await waits()).toBe(true);
    // Its own still does, also after the line.
    await press(second);
    expect((await got(7))[6]).toBe(T.cancelled);
    expect(await waits()).toBe(false);

    // A request of the conversation before, ended by a day of silence.
    await sql`UPDATE messages SET created_at = created_at - interval '25 hours' WHERE conversation_id = ${(await threadOf(address, w.id))!.conversation_id}`;
    const before = (await threadOf(address, w.id))!.conversation_id;
    const third = await request(9);
    expect((await threadOf(address, w.id))!.conversation_id).not.toBe(before);
    await press(second);
    expect((await got(10))[9]).toBe(T.teamGone);
    expect(await waits()).toBe(true);
    await press(third);
    expect((await got(11))[10]).toBe(T.cancelled);
    expect(await waits()).toBe(false);
    // With no request waiting there is nothing to tell apart: pressed again, whichever it is, nothing is said.
    const { id: thread } = (await threadOf(address, w.id))!;
    for (const id of [first, third]) {
      await press(id);
      await waitFor(async () => !(await sql`SELECT 1 FROM channel_inbound WHERE thread_id = ${thread} AND state = 'waiting'`).length, 10_000, "the press read");
      await s.channels!.idle();
    }
    expect(sentTo(address, w.id)).toHaveLength(11);
  }, 60_000);

  describe("a person is told what the assistant did for them also when its answer does not come (1.0.59)", () => {
    const BOOKED = "Already done: Book. To have it done again, ask in other words.";
    const MAYBE = "It is not known whether this was done: Book; please check. To have it done again, ask in other words.";
    /** A desk that books with an action, begins to answer and never ends: `fail` has its model fail there. */
    const cutDesk = async (path: string, settings: Record<string, unknown> = {}, timeoutMs = 10_000) => {
      const action = await admin("POST", "/actions", { name: `cut_${path}`, title: "Book", description: "Book a slot", method: "POST", url: `${actionBase}/cut-${path}`, confirm: false, timeoutMs }, 201);
      const cut = new ScriptModel(`cut-${path}`);
      const at = { fail: () => {}, began: false };
      cut.handler = async function* (r) {
        if (!r.question.startsWith("Book")) return yield { type: "text", text: `Answer to: ${r.question}` };
        if (r.messages.at(-1)?.role !== "tool") return yield { type: "tool_call", call: { id: "c1", name: `cut_${path}`, input: {} } };
        yield { type: "text", text: "Half a sentence" };
        at.began = true;
        await new Promise((_, no) => {
          at.fail = () => no(new ModelError("down", "x", false));
          if (r.signal.aborted) no(r.signal.reason);
          r.signal.addEventListener("abort", () => no(r.signal.reason));
        });
      };
      s.models.register(cut, [`cut-${path}`]);
      const a = await admin("POST", "/assistants", { name: `Cut ${path}`, modelAlias: `cut-${path}`, actionIds: [action.id], handoff: { enabled: true, message: "A person will write to you here.", url: null, label: null }, followUps: false, queryRewrite: false }, 201);
      const w = await channelWidget(`Cut ${path}`, settings, a.id);
      return { w, at, to: { widget: w.id, secret: w.secret } };
    };
    const cutAnswer = async (address: string, widget: string) =>
      (await sql<{ status: string; content: string }[]>`SELECT status, content FROM messages WHERE conversation_id = ${(await threadOf(address, widget))!.conversation_id} AND status IN ('failed', 'cancelled')`)[0];
    const quiet = async (address: string, widget: string) => {
      s.channels!.wake((await threadOf(address, widget))!.id);
      await sleep(100);
      await s.channels!.idle();
    };

    it("when its run has ended and its last event is not stored yet, or never will be", async () => {
      /** The last event of a run is held back until `store`. */
      const append = s.bus.appendNext.bind(s.bus);
      let store!: () => void;
      const held = new Promise<void>((ok) => (store = ok));
      const spy = vi.spyOn(s.bus, "appendNext").mockImplementation(async (...args) => {
        if (args[1] === "run.failed" || args[1] === "run.cancelled") await held;
        return append(...args);
      });
      try {
        const failed = await cutDesk("failed");
        await play([msg("+390880", "Book a slot")], failed.to);
        await waitFor(() => failed.at.began, 10_000, "the answer to begin");
        failed.at.fail();
        await waitFor(() => cutAnswer("+390880", failed.w.id), 10_000, "the answer to end");
        s.channels!.wake((await threadOf("+390880", failed.w.id))!.id);
        await waitFor(() => sentTo("+390880", failed.w.id).length === 1, 10_000, "its line");
        expect(sentTo("+390880", failed.w.id)).toEqual([`${EN.failed.model_error} ${BOOKED}`]);

        // Cut by a pause, after its action.
        const paused = await cutDesk("paused");
        whileActing = () => admin("POST", `/widgets/${paused.w.id}/pause`, { mode: "notice" }, 200);
        await play([msg("+390881", "Book a slot")], paused.to);
        await waitFor(() => cutAnswer("+390881", paused.w.id), 10_000, "the answer to end");
        s.channels!.wake((await threadOf("+390881", paused.w.id))!.id);
        await waitFor(() => sentTo("+390881", paused.w.id).length === 1, 10_000, "its line");
        expect(sentTo("+390881", paused.w.id)).toEqual([`${EN.paused} ${BOOKED}`]);

        store();
        await sleep(200);
        for (const [address, w] of [["+390880", failed.w], ["+390881", paused.w]] as const) {
          await quiet(address, w.id);
          expect(sentTo(address, w.id)).toHaveLength(1);
        }
      } finally {
        store();
        whileActing = null;
        spy.mockRestore();
      }
    }, 60_000);

    it("when the channel is switched off without a notice: what it did, and nothing else", async () => {
      const { w, to } = await cutDesk("hidden");
      whileActing = () => admin("POST", `/widgets/${w.id}/pause`, { mode: "hide" }, 200);
      try {
        await play([msg("+390882", "Book a slot")], to);
        await waitFor(() => cutAnswer("+390882", w.id), 10_000, "the answer to end");
        await waitFor(() => sentTo("+390882", w.id).length === 1, 10_000, "its line");
        await quiet("+390882", w.id);
        expect(sentTo("+390882", w.id)).toEqual([BOOKED]);
      } finally {
        whileActing = null;
      }
    });

    it("when a colleague takes the chat over: after its action, while it runs; nothing for an answer that did nothing", async () => {
      const { w, at, to } = await cutDesk("taken");
      const joined = T.joined.replace("{name}", "Marco");
      const reply = async (address: string, widget = w.id) => admin("POST", `/conversations/${(await threadOf(address, widget))!.conversation_id}/reply`, { content: "I will look into it.", displayName: "Marco" }, 201);
      const all = async (address: string, n: number, widget = w.id) => {
        await waitFor(() => sentTo(address, widget).length >= n, 10_000, `${n} texts to ${address}`);
        await quiet(address, widget);
        return sentTo(address, widget);
      };
      try {
        await play([msg("+390883", "Book a slot")], to);
        await waitFor(() => at.began, 10_000, "the answer to begin");
        await reply("+390883");
        expect(await all("+390883", 3)).toEqual([joined, BOOKED, "Marco: I will look into it."]);
        expect((await cutAnswer("+390883", w.id))!).toMatchObject({ status: "cancelled", content: expect.stringContaining("Half a sentence") });

        // The site has the request: its answer is waited for, and says what was done.
        whileActing = () => reply("+390884");
        await play([msg("+390884", "Book a slot")], to);
        expect(await all("+390884", 3)).toEqual([joined, BOOKED, "Marco: I will look into it."]);
        // It never answers.
        const mute = await cutDesk("mute", {}, 1000);
        whileActing = async (closed) => {
          await reply("+390889", mute.w.id);
          await closed;
        };
        await play([msg("+390889", "Book a slot")], mute.to);
        expect(await all("+390889", 3, mute.w.id)).toEqual([joined, MAYBE, "Marco: I will look into it."]);
      } finally {
        whileActing = null;
      }
      // Stopped as it began, with nothing done.
      const slow = new ScriptModel("slow-start");
      let started = false;
      slow.handler = async function* (r) {
        yield { type: "text", text: "Half" };
        started = true;
        await new Promise((_, no) => r.signal.addEventListener("abort", () => no(r.signal.reason)));
      };
      s.models.register(slow, ["slow-start"]);
      const a = await admin("POST", "/assistants", { name: "Slow start", modelAlias: "slow-start", followUps: false, queryRewrite: false }, 201);
      const plain = await channelWidget("Slow start", {}, a.id);
      await play([msg("+390885", "When do you open?")], { widget: plain.id, secret: plain.secret });
      await waitFor(() => started, 10_000, "the answer to begin");
      await admin("POST", `/conversations/${(await threadOf("+390885", plain.id))!.conversation_id}/reply`, { content: "At nine.", displayName: "Marco" }, 201);
      await waitFor(() => sentTo("+390885", plain.id).length >= 2, 10_000, "the reply");
      await quiet("+390885", plain.id);
      expect(sentTo("+390885", plain.id)).toEqual([joined, "Marco: At nine."]);
    }, 60_000);

    /** A desk whose answers to «Slow…» never end, with `text` written first or nothing at all; `began`: how many. */
    const slowDesk = async (name: string, text: string | null) => {
      const slow = new ScriptModel(name);
      const at = { began: 0 };
      slow.handler = async function* (r) {
        if (!r.question.startsWith("Slow")) return yield { type: "text", text: `Answer to: ${r.question}` };
        if (text) yield { type: "text", text };
        at.began++;
        await new Promise((_, no) => (r.signal.aborted ? no(r.signal.reason) : r.signal.addEventListener("abort", () => no(r.signal.reason))));
      };
      s.models.register(slow, [name]);
      const a = await admin("POST", "/assistants", { name, modelAlias: name, followUps: false, queryRewrite: false }, 201);
      const w = await channelWidget(name, {}, a.id);
      return { w, at, to: { widget: w.id, secret: w.secret } };
    };

    /** The first thing the assistant itself says in a chat comes with the notices, also after a colleague's words. */
    const firstAnswer = (text: string) => `${LANGUAGE_FILES.en.newAssistant.disclaimer}\nPrivacy notice: https://example.com/privacy\n\n${text}`;

    it("and an answer of which nothing was said, cut by a colleague, is not said to have failed once they hand the chat back or close it (1.0.59)", async () => {
      for (const [i, text] of ["Half", null].entries()) {
        const { w, at, to } = await slowDesk(`slow-back-${i}`, text);
        for (const [k, [resolve, line]] of ([[false, T.released], [true, T.closed]] as const).entries()) {
          const address = `+39090${i}${k}`;
          await play([msg(address, "Slow question")], to);
          await waitFor(() => at.began === k + 1, 10_000, "the answer to begin");
          const conv = (await threadOf(address, w.id))!.conversation_id!;
          await admin("POST", `/conversations/${conv}/reply`, { content: "At nine.", displayName: "Marco" }, 201);
          const during = [T.joined.replace("{name}", "Marco"), "Marco: At nine."];
          await waitFor(() => sentTo(address, w.id).length === 2, 10_000, "the reply");
          await waitFor(async () => !(await sql`SELECT 1 FROM runs WHERE conversation_id = ${conv} AND finished_at IS NULL`).length, 10_000, "the answer stopped");
          await quiet(address, w.id);
          expect(sentTo(address, w.id), address).toEqual(during);
          await admin("POST", `/conversations/${conv}/release`, { resolve }, 200);
          await waitFor(() => sentTo(address, w.id).length >= 3, 10_000, "how it went");
          await quiet(address, w.id);
          expect(sentTo(address, w.id), address).toEqual([...during, line]);
          // Also for a server started afterwards, and the next question is answered.
          await s.channels!.stop();
          s.channels!.start({ timing: TIMING });
          await play([msg(address, "And on Saturday?")], to);
          await waitFor(() => sentTo(address, w.id).length >= 4, 10_000, "the answer");
          await quiet(address, w.id);
          expect(sentTo(address, w.id), address).toEqual([...during, line, firstAnswer("Answer to: And on Saturday?")]);
          // Not among the texts the team reads in the Inbox.
          const { items } = await admin("GET", `/conversations/${conv}/channel`);
          expect(items.map((o: { text: string }) => o.text), address).toEqual([...during, line, firstAnswer("Answer to: And on Saturday?")]);
        }
      }
    }, 90_000);

    it("nor one stopped while it still waited for its turn on a busy server, before anything of it was stored (1.0.59)", async () => {
      const { w, to } = await slowDesk("slow-turn", null);
      const address = "+390908";
      const during = [T.joined.replace("{name}", "Marco"), "Marco: At nine."];
      const { opts } = s.executor as unknown as { opts: { maxConcurrent?: number } };
      const places = opts.maxConcurrent;
      opts.maxConcurrent = 0;
      let conv: string;
      try {
        await play([msg(address, "Slow question")], to);
        await waitFor(() => s.executor.queuedCount === 1, 10_000, "the question to wait for its turn");
        conv = (await threadOf(address, w.id))!.conversation_id!;
        await admin("POST", `/conversations/${conv}/reply`, { content: "At nine.", displayName: "Marco" }, 201);
        await waitFor(() => sentTo(address, w.id).length === 2, 10_000, "the reply");
        await waitFor(async () => (await sql`SELECT 1 FROM runs WHERE conversation_id = ${conv} AND finished_at IS NOT NULL AND assistant_message_id IS NULL`).length === 1, 10_000, "the answer stopped");
      } finally {
        opts.maxConcurrent = places;
      }
      await quiet(address, w.id);
      expect(sentTo(address, w.id)).toEqual(during);
      await admin("POST", `/conversations/${conv}/release`, { resolve: false }, 200);
      await waitFor(() => sentTo(address, w.id).length >= 3, 10_000, "how it went");
      await quiet(address, w.id);
      expect(sentTo(address, w.id)).toEqual([...during, T.released]);
      await play([msg(address, "And on Saturday?")], to);
      await waitFor(() => sentTo(address, w.id).length >= 4, 10_000, "the answer");
      await quiet(address, w.id);
      expect(sentTo(address, w.id)).toEqual([...during, T.released, firstAnswer("Answer to: And on Saturday?")]);
    }, 60_000);

    it("nor, once the channel is on again, one cut when it was switched off without a notice (1.0.59)", async () => {
      const action = await admin("POST", "/actions", { name: "look_up", title: "Look up", description: "Look up a slot", method: "GET", url: `${actionBase}/look-up`, confirm: false }, 201);
      const looks = new ScriptModel("looks-up");
      looks.handler = async function* (r) {
        if (r.question.startsWith("Book") && r.messages.at(-1)?.role !== "tool") return yield { type: "tool_call", call: { id: "c1", name: "look_up", input: {} } };
        yield { type: "text", text: `Answer to: ${r.question}` };
      };
      s.models.register(looks, ["looks-up"]);
      const a = await admin("POST", "/assistants", { name: "Looks up", modelAlias: "looks-up", actionIds: [action.id], handoff: { enabled: true, message: "A person will write to you here.", url: null, label: null }, followUps: false, queryRewrite: false }, 201);
      const w = await channelWidget("Looks up", {}, a.id);
      const to = { widget: w.id, secret: w.secret };
      /** A question cut by the pause, of which nothing is said; then the channel is on again. */
      const cutByPause = async (address: string) => {
        const before = sentTo(address, w.id);
        whileActing = () => admin("POST", `/widgets/${w.id}/pause`, { mode: "hide" }, 200);
        try {
          await play([msg(address, "Book a slot")], to);
          const ended = async () => (await sql`SELECT 1 FROM runs WHERE conversation_id = ${(await threadOf(address, w.id))?.conversation_id ?? ""} AND finished_at IS NOT NULL AND error_code = 'widget_paused'`).length === 1;
          await waitFor(ended, 10_000, "the answer to end");
        } finally {
          whileActing = null;
        }
        await quiet(address, w.id);
        expect(sentTo(address, w.id)).toEqual(before);
        await admin("POST", `/widgets/${w.id}/resume`, undefined, 200);
      };
      await cutByPause("+390904");
      await play([msg("+390904", "When do you open?")], to);
      await waitFor(() => sentTo("+390904", w.id).length >= 1, 10_000, "the answer");
      await quiet("+390904", w.id);
      expect(sentTo("+390904", w.id)).toEqual([firstAnswer("Answer to: When do you open?")]);
      // What was asked before it can still be answered in words: for them, that is the chat's last message.
      await play([msg("+390907", "I want to talk to a person")], to);
      await waitFor(() => sentTo("+390907", w.id).length === 1, 10_000, "the offer of a person");
      await cutByPause("+390907");
      await play([msg("+390907", EN.handoffCard.yes)], to);
      await waitFor(() => sentTo("+390907", w.id).length === 2, 10_000, "the request");
      expect(sentTo("+390907", w.id)[1]).toContain("A person will write to you here.");
    }, 60_000);

    it("while one that no pass had looked at is told when it is stored late, or when the chat is back before the next pass (1.0.59)", async () => {
      // Stored by a slow transaction, with an earlier time than the last message told.
      const { w: plain, to } = await slowDesk("slow-late", null);
      await play([msg("+390905", "Hello?")], to);
      await waitFor(() => sentTo("+390905", plain.id).length === 1, 10_000, "the answer");
      await s.channels!.idle();
      const { conversation_id } = (await threadOf("+390905", plain.id))!;
      const late = await insertMessage(sql, { tenantId, conversationId: conversation_id!, role: "assistant", content: "Half", status: "failed" });
      await sql`UPDATE messages SET created_at = (SELECT max(created_at) FROM messages WHERE conversation_id = ${conversation_id} AND id <> ${late.id}) - interval '5 seconds' WHERE id = ${late.id}`;
      await quiet("+390905", plain.id);
      expect(sentTo("+390905", plain.id).slice(1)).toEqual([T.failed]);

      // Taken over after an action and closed while no pass ran; the last event of the answer is not stored.
      const { w, at, to: desk } = await cutDesk("stopped");
      const append = s.bus.appendNext.bind(s.bus);
      let store!: () => void;
      const held = new Promise<void>((ok) => (store = ok));
      const spy = vi.spyOn(s.bus, "appendNext").mockImplementation(async (...args) => {
        if (args[1] === "run.cancelled") await held;
        return append(...args);
      });
      try {
        await play([msg("+390906", "Book a slot")], desk);
        await waitFor(() => at.began, 10_000, "the answer to begin");
        const conv = (await threadOf("+390906", w.id))!.conversation_id!;
        await s.channels!.stop();
        await admin("POST", `/conversations/${conv}/reply`, { content: "At nine.", displayName: "Marco" }, 201);
        await waitFor(() => cutAnswer("+390906", w.id), 10_000, "the answer to end");
        await admin("POST", `/conversations/${conv}/release`, { resolve: true }, 200);
        s.channels!.start({ timing: TIMING });
        await waitFor(() => sentTo("+390906", w.id).length >= 2, 10_000, "its line");
        await quiet("+390906", w.id);
        expect(sentTo("+390906", w.id).slice(0, 2)).toEqual([BOOKED, "Marco: At nine."]);
      } finally {
        store();
        spy.mockRestore();
        s.channels!.start({ timing: TIMING });
      }
    }, 60_000);

    it("in the copy of their chat: what it did, without the words that were never sent", async () => {
      const { w, at, to } = await cutDesk("copied", { dataCommands: true });
      await play([msg("+390886", "Book a slot")], to);
      await waitFor(() => at.began, 10_000, "the answer to begin");
      at.fail();
      await waitFor(() => sentTo("+390886", w.id).length === 1, 10_000, "its line");
      // One that did nothing left nothing to copy.
      await insertMessage(sql, { tenantId, conversationId: (await threadOf("+390886", w.id))!.conversation_id!, role: "assistant", content: "Another half", status: "failed" });
      await play([msg("+390886", T.more.exportWords[0]!)], to);
      const copy = await waitFor(() => sentTo("+390886", w.id).slice(1).find((x) => x.includes(T.more.exportHeader.replace("{days}", "30").replace("{count}", "2"))), 10_000, "the copy");
      const lines = copy.split("\n").filter((x) => / (You|Assistant): /.test(x)).map((x) => x.replace(/^.*?(You|Assistant): /, "$1: "));
      expect(lines).toEqual(["You: Book a slot", `Assistant: ${BOOKED}`]);
      expect(copy).not.toContain("half");
      expect(copy).not.toContain("Half a sentence");
    });
  });

  it("the same words sent again before the first answer arrived do their action once", async () => {
    let release!: () => void;
    const { w, booked } = await bookingDesk("Impatient", "twice", new Promise<void>((ok) => (release = ok)));
    try {
      const to = { widget: w.id, secret: w.secret };
      await play([msg("+390091", "Book a slot")], to);
      await waitFor(() => booked() === 1, 10_000, "the booking");
      // Nothing was said yet: the person writes it again.
      await play([msg("+390091", "Book a slot")], to);
      await sleep(600);
      expect(sentTo("+390091", w.id)).toEqual([]);
      release();
      await waitFor(() => sentTo("+390091", w.id).length === 2, 10_000, "both answers");
      expect(booked()).toBe(1);
      // Now they have read it.
      await waitFor(async () => !(await sql`SELECT 1 FROM channel_outbound WHERE widget_id = ${w.id} AND state <> 'sent'`).length, 10_000, "the sent answers");
      // Days later too: what was sent is remembered as long as the conversation, whatever the clean-up deletes.
      await sql`UPDATE channel_outbound SET created_at = created_at - interval '10 days', sent_at = sent_at - interval '10 days' WHERE widget_id = ${w.id}`;
      await sql`UPDATE channel_inbound SET created_at = created_at - interval '10 days' WHERE widget_id = ${w.id}`;
      await purgeExpired(sql, 30);
      await s.channels!.expireKept();
      expect(await sql`SELECT 1 FROM channel_inbound WHERE widget_id = ${w.id}`).toHaveLength(0);
      await play([msg("+390091", "Book a slot")], to);
      await waitFor(() => sentTo("+390091", w.id).length === 3, 10_000, "the third answer");
      expect(booked()).toBe(2);
    } finally {
      release();
      model.handler = null;
    }
  });

  it("the same words sent again after an answer that could not be delivered do their action once", async () => {
    const { w, booked } = await bookingDesk("Undelivered", "undelivered", Promise.resolve());
    try {
      const to = { widget: w.id, secret: w.secret };
      simulatorLog.failNext(w.id, { ok: false, retry: false, error: "HTTP 400" });
      await play([msg("+390092", "Book a slot")], to);
      await waitFor(async () => (await sql`SELECT 1 FROM channel_outbound WHERE widget_id = ${w.id} AND state = 'failed'`).length, 10_000, "the failed send");
      expect(sentTo("+390092", w.id)).toEqual([]);
      await play([msg("+390092", "Book a slot")], to);
      await waitFor(() => sentTo("+390092", w.id).length === 1, 10_000, "the second answer");
      expect(booked()).toBe(1);
    } finally {
      model.handler = null;
    }
  });

  it("a message written before the answer went out, but delivered after it by the provider, does not do the action again", async () => {
    const { w, booked } = await bookingDesk("Late delivery", "late", Promise.resolve());
    try {
      const to = { widget: w.id, secret: w.secret };
      const sentAt = new Date(Date.now() - 5000).toISOString();
      await play([msg("+390094", "Book a slot", { sentAt })], to);
      await waitFor(async () => (await sql`SELECT 1 FROM channel_outbound WHERE widget_id = ${w.id} AND state = 'sent'`).length, 10_000, "the sent answer");
      await play([msg("+390094", "Book a slot", { sentAt })], to);
      await waitFor(() => sentTo("+390094", w.id).length === 2, 10_000, "the second answer");
      expect(booked()).toBe(1);
    } finally {
      model.handler = null;
    }
  });

  it("an answer written a moment after its run ended (a server of 1.0.56) arrives, without a failure before it", async () => {
    await play([msg("+390093", "Hello?")]);
    await waitFor(() => sentTo("+390093").length === 1);
    const id = await lostAnswer("+390093", "now()");
    await play([msg("+390093", "And on Sunday?")]);
    await sleep(1500);
    expect(sentTo("+390093")).toHaveLength(1);
    await sql`UPDATE messages SET status = 'complete', content = 'An identity card.' WHERE id = ${id}`;
    await play([msg("+390093", "And on Monday?")]);
    await waitFor(() => sentTo("+390093").includes("Answer to: And on Monday?"), 10_000, "the last answer");
    expect(sentTo("+390093").slice(1)).toEqual(["An identity card.", "Answer to: And on Sunday?", "Answer to: And on Monday?"]);
  });

  it("sends a text that waited across a restart, and tries a failed send again", async () => {
    simulatorLog.failNext(widgetId, { ok: false, retry: true, error: "HTTP 503" }, { ok: false, retry: true, error: "HTTP 503" });
    await play([msg("+390015", "Retry me")]);
    await waitFor(() => sentTo("+390015").length === 1, 10_000, "retried send");
    const row = await waitFor(async () => {
      const [r] = await sql`SELECT attempts, state FROM channel_outbound WHERE thread_id = (SELECT id FROM channel_threads WHERE address = '+390015')`;
      return r?.state === "sent" && r;
    });
    expect(row).toMatchObject({ attempts: 3, state: "sent" });

    // Waiting rows are sent by whichever process runs next.
    await s.channels!.stop();
    const t = await threadOf("+390015");
    await sql`INSERT INTO channel_outbound (id, tenant_id, widget_id, thread_id, conversation_id, source, kind, text)
      VALUES ('cout_restart', ${tenantId}, ${widgetId}, ${t!.id}, ${t!.conversation_id}, 'test:restart', 'reply', 'Waited across a restart')`;
    const fresh = new ChannelService(s);
    fresh.start({ timing: { quietMs: 250 } });
    await waitFor(() => sentTo("+390015").includes("Waited across a restart"));
    await fresh.stop();
    s.channels!.start({ timing: TIMING });
  });

  it("gives one conversation to a new sender whose messages reach two server processes at once", async () => {
    const other = createServices(cfg, { sql, log: createLogger("silent"), models: s.models });
    await other.bus.listen();
    const otherApp = createApp(other);
    other.channels!.start({ timing: { quietMs: 250, batchMaxMs: 1200 } });
    model.requests = [];
    await Promise.all([play([msg("+390016", "Part one")]), play([msg("+390016", "part two")], { app: otherApp })]);
    // Asked as one question, or as two when the second message arrives after the moment of quiet: each part once.
    const asked = () => model.requests.flatMap((r) => r.question.split("\n")).sort();
    await waitFor(() => asked().length >= 2 && sentTo("+390016").length === model.requests.length);
    await sleep(600);
    expect(await sql`SELECT 1 FROM channel_threads WHERE address = '+390016'`).toHaveLength(1);
    expect(await sql`SELECT 1 FROM conversations WHERE subject_id = (SELECT 'channel:' || id FROM channel_threads WHERE address = '+390016')`).toHaveLength(1);
    expect(asked()).toEqual(["Part one", "part two"]);
    await other.channels!.stop();
    await other.executor.shutdown(100);
  });

  it("keeps two numbers on two widgets apart", async () => {
    const w2 = await channelWidget("Second number");
    await play([msg("+390017", "To the first")]);
    await play([msg("+390017", "To the second")], { widget: w2.id, secret: w2.secret });
    await waitFor(() => sentTo("+390017").length === 1 && sentTo("+390017", w2.id).length === 1);
    expect(sentTo("+390017")[0]).toContain("Answer to: To the first");
    expect(sentTo("+390017", w2.id)[0]).toContain("Answer to: To the second");
    const convs = await sql`SELECT c.widget_id FROM conversations c JOIN channel_threads t ON c.subject_id = 'channel:' || t.id WHERE t.address = '+390017'`;
    expect(convs.map((r) => r.widget_id).sort()).toEqual([widgetId, w2.id].sort());
  });

  it("refuses a false signature, an unknown widget and one not connected, storing nothing", async () => {
    const raw = JSON.stringify({ messages: [msg("+390018", "forged")] });
    const forged = await app.request(`/v1/channels/${widgetId}/webhook`, { method: "POST", headers: { "x-simulator-signature": sign("not-the-secret", raw) }, body: raw });
    expect(forged.status).toBe(401);
    const unsigned = await app.request(`/v1/channels/${widgetId}/webhook`, { method: "POST", body: raw });
    expect(unsigned.status).toBe(401);
    expect((await play([msg("+390018", "x")], { widget: "wgt_unknown" })).status).toBe(404);
    const bare = await admin("POST", "/widgets", { kind: "channel", assistantId, name: "Not connected" }, 201);
    expect((await play([msg("+390018", "x")], { widget: bare.widget.id, secret: "any" })).status).toBe(404);
    // A website widget has no channel address.
    const site = await admin("POST", "/widgets", { assistantId, name: "Site only", allowedOrigins: ["https://example.com"] }, 201);
    expect((await play([msg("+390018", "x")], { widget: site.widget.id, secret: "any" })).status).toBe(404);
    expect(await sql`SELECT 1 FROM channel_threads WHERE address = '+390018'`).toHaveLength(0);
    expect(await sql`SELECT 1 FROM channel_inbound WHERE text = 'forged'`).toHaveLength(0);
  });

  it("erases a person: conversations, thread, incoming and outgoing rows", async () => {
    await play([msg("+390019", "Delete me later")]);
    await waitFor(() => sentTo("+390019").length === 1);
    const t = await threadOf("+390019");
    const found = await admin("GET", "/channels/threads?address=390019", undefined, 200);
    expect(found.items).toEqual([expect.objectContaining({ id: t!.id, subjectId: `channel:${t!.id}`, address: "+390019" })]);
    const erased = await admin("DELETE", `/subjects/channel:${t!.id}`, undefined, 200);
    expect(erased).toMatchObject({ deletedConversations: 1, deletedChannelThreads: 1 });
    for (const table of ["channel_threads", "channel_inbound", "channel_outbound"]) {
      const rows = await sql`SELECT 1 FROM ${sql(table)} WHERE ${sql(table === "channel_threads" ? "id" : "thread_id")} = ${t!.id}`;
      expect(rows, table).toHaveLength(0);
    }
    expect(await sql`SELECT 1 FROM conversations WHERE subject_id = ${`channel:${t!.id}`}`).toHaveLength(0);
  });

  it("keeps another tenant out of a tenant's channels", async () => {
    await play([msg("+390020", "Tenant one only")]);
    await waitFor(() => sentTo("+390020").length === 1);
    const t = await threadOf("+390020");
    const other = await createTenant(sql, "Other");
    const k = generateAdminKey();
    await insertAdminKey(sql, other, "other", k.hash, k.prefix);
    expect((await admin("GET", "/channels/threads?address=390020", undefined, 200, k.key)).items).toEqual([]);
    await admin("GET", `/conversations/${t!.conversation_id}/channel`, undefined, 404, k.key);
    await admin("GET", `/widgets/${widgetId}/channel`, undefined, 404, k.key);
    await admin("PUT", `/widgets/${widgetId}/channel`, { provider: "simulator" }, 404, k.key);
    await admin("POST", `/widgets/${widgetId}/pause`, { mode: "hide" }, 404, k.key);
    const erased = await admin("DELETE", `/subjects/channel:${t!.id}`, undefined, 200, k.key);
    expect(erased).toMatchObject({ deletedConversations: 0, deletedChannelThreads: 0 });
    expect(await threadOf("+390020")).toBeTruthy();
  });

  it("keeps the connection working when SECRET_KEY is rotated", async () => {
    const newKey = "rotated-secret-key-0123456789abcdefghij";
    const rotatedCfg = loadConfig({ SECRET_KEY: newKey, SECRET_KEY_PREVIOUS: KEY, DATABASE_URL: DB, LOG_LEVEL: "silent", SERVE_WIDGET: "false", SERVE_CONSOLE: "false", PUBLIC_BASE_URL: "https://assistant.example.com" });
    const rotated = createServices(rotatedCfg, { sql, log: createLogger("silent"), models: s.models });
    const rotatedApp = createApp(rotated);
    expect((await play([msg("+390021", "Before rotation")], { app: rotatedApp })).status).toBe(200);
    const reports = await rotateSecrets(sql, keyring(deriveKey(newKey, "widget-secret-encryption"), [deriveKey(KEY, "widget-secret-encryption")]));
    expect(reports.find((r) => r.table === "channel_connections")).toMatchObject({ unreadable: 0 });
    expect(reports.find((r) => r.table === "channel_connections")!.rotated).toBeGreaterThan(0);
    const onlyNew = createServices(loadConfig({ SECRET_KEY: newKey, DATABASE_URL: DB, LOG_LEVEL: "silent", SERVE_WIDGET: "false", SERVE_CONSOLE: "false", PUBLIC_BASE_URL: "https://assistant.example.com" }), { sql, log: createLogger("silent"), models: s.models });
    expect((await play([msg("+390021", "After rotation")], { app: createApp(onlyNew) })).status).toBe(200);
    // The old key alone no longer reads it: the provider is told to try again later.
    expect((await play([msg("+390021", "Old key")])).status).toBe(503);
    // Back to the first key for the other tests.
    await rotateSecrets(sql, keyring(deriveKey(KEY, "widget-secret-encryption"), [deriveKey(newKey, "widget-secret-encryption")]));
  });

  it("never offers an action for signed-in users, declines one needing a confirmation, and never passes the number on", async () => {
    const signedIn = await admin("POST", "/actions", { name: "my_documents", title: "My documents", description: "List the user's documents", url: `${actionBase}/docs`, requireUser: true }, 201);
    const confirm = await admin("POST", "/actions", { name: "book_slot", title: "Book", description: "Book a slot", url: `${actionBase}/book`, confirm: true }, 201);
    const open = await admin("POST", "/actions", { name: "office_status", title: "Status", description: "Office status", url: `${actionBase}/status`, confirm: false }, 201);
    const hook = await admin("POST", "/webhooks", { url: `${actionBase}/hook`, events: ["conversation.created", "message.completed", "handoff.requested", "message.received"] }, 201);
    expect(hook.webhook.id).toBeTruthy();
    const a = await admin("POST", "/assistants", { name: "Actions", actionIds: [signedIn.id, confirm.id, open.id], followUps: false, queryRewrite: false }, 201);
    const w = await channelWidget("Actions desk", {}, a.id);
    const offered: string[][] = [];
    model.handler = async function* (r) {
      offered.push((r.tools ?? []).map((t) => t.name));
      const last = r.messages.at(-1);
      if (last?.role === "tool") {
        yield { type: "text", text: "Done what I could." };
        return;
      }
      if (/book/.test(r.question)) yield { type: "tool_call", call: { id: "b1", name: "book_slot", input: {} } };
      else yield { type: "tool_call", call: { id: "s1", name: "office_status", input: {} } };
    };
    const number = "+393331234567";
    await play([msg(number, "status of the office")], { widget: w.id, secret: w.secret });
    await waitFor(() => sentTo(number, w.id).length === 1);
    expect(offered[0]).toEqual(expect.arrayContaining(["book_slot", "office_status"]));
    expect(offered[0]).not.toContain("my_documents");
    await play([msg(number, "book a slot")], { widget: w.id, secret: w.secret });
    const sent = await waitFor(() => sentTo(number, w.id).length === 2 && sentTo(number, w.id), 10_000, "declined answer");
    expect(sent[1]).toBe(`Done what I could.\n\n${T.declined}`);
    expect(actionCalls.some((c) => c.startsWith("/book"))).toBe(false);
    expect(actionCalls.some((c) => c.startsWith("/status"))).toBe(true);
    const digits = number.replace("+", "");
    for (const c of actionCalls) expect(c).not.toContain(digits);
    const jobs = await sql<{ payload: unknown }[]>`SELECT payload FROM jobs WHERE type = 'deliver_webhook'`;
    expect(jobs.length).toBeGreaterThan(0);
    for (const j of jobs) expect(JSON.stringify(j.payload)).not.toContain(digits);
    const exported = await (await req("GET", "/v1/admin/conversations/export?days=1", { token: adminKey })).text();
    expect(exported).toContain("book a slot");
    expect(exported).not.toContain(digits);
    model.handler = null;
  });

  it("stops sending to a person who writes STOP, until they write again; a provider's block stops it too", async () => {
    await play([msg("+390022", "First")]);
    await waitFor(() => sentTo("+390022").length === 1);
    await play([msg("+390022", "STOP")]);
    await waitFor(() => sentTo("+390022").length === 2);
    expect(sentTo("+390022")[1]).toBe(T.stopped);
    const t = await threadOf("+390022");
    expect(t!.opted_out_at).not.toBeNull();
    await admin("POST", `/conversations/${t!.conversation_id}/reply`, { content: "Are you still there?", displayName: "Anna" }, 201);
    await waitFor(async () => (await sql`SELECT 1 FROM channel_outbound WHERE thread_id = ${t!.id} AND kind = 'reply' AND state = 'failed' AND error = 'opted_out'`).length);
    expect(sentTo("+390022")).toHaveLength(2);
    await admin("POST", `/conversations/${t!.conversation_id}/release`, { resolve: true }, 200);
    await play([msg("+390022", "Me again")]);
    await waitFor(() => sentTo("+390022").some((x) => x === "Answer to: Me again"));
    expect((await threadOf("+390022"))!.opted_out_at).toBeNull();

    simulatorLog.failNext(widgetId, { ok: false, retry: false, optedOut: true, error: "HTTP 403: blocked" });
    await play([msg("+390023", "Hello")]);
    await waitFor(async () => (await threadOf("+390023"))?.opted_out_at);
    expect(sentTo("+390023")).toEqual([]);
  });

  it("greets a person who opens the chat, with the suggested questions as buttons whose ids are opaque, and asks the one picked", async () => {
    const a = await admin("POST", "/assistants", { name: "Greeter", greeting: "Hi! How can I help?", suggestions: ["Opening hours", "Book an appointment"], followUps: false, queryRewrite: false }, 201);
    const w = await channelWidget("Greeter", { buttons: 3 }, a.id);
    await play([msg("+390024", null, { kind: "start" })], { widget: w.id, secret: w.secret });
    await waitFor(() => simulatorLog.sent(w.id).length === 1);
    const [greeting] = simulatorLog.sent(w.id);
    // No notice of its own: the built-in one.
    expect(greeting!.text).toBe(`${LANGUAGE_FILES.en.newAssistant.disclaimer}\nPrivacy notice: https://example.com/privacy\n\nHi! How can I help?`);
    expect(greeting!.choices.map((c) => c.label)).toEqual(["Opening hours", "Book an appointment"]);
    for (const c of greeting!.choices) expect(c.id).toMatch(/^c_[A-Za-z0-9_-]{12}$/);
    model.requests = [];
    await play([msg("+390024", greeting!.choices[0]!.id, { kind: "choice" })], { widget: w.id, secret: w.secret });
    await waitFor(() => simulatorLog.sent(w.id).length === 2);
    expect(model.requests.map((r) => r.question)).toEqual(["Opening hours"]);
    // Without buttons the options are numbered, and a number picks one.
    const n = await channelWidget("Numbered", { buttons: 0 }, a.id);
    await play([msg("+390025", null, { kind: "start" })], { widget: n.id, secret: n.secret });
    await waitFor(() => simulatorLog.sent(n.id).length === 1);
    expect(simulatorLog.sent(n.id)[0]!.text).toContain(`1. Opening hours\n2. Book an appointment\n\n${T.chooseNumber}`);
    await play([msg("+390025", "2")], { widget: n.id, secret: n.secret });
    await waitFor(() => model.requests.some((r) => r.question === "Book an appointment"));
  });

  it("tells the person to try later when the question could not be asked for a minute", async () => {
    const w = await channelWidget("Busy");
    const original = s.executor.reserve.bind(s.executor);
    s.executor.reserve = () => "busy";
    try {
      await play([msg("+390026", "Anyone?")], { widget: w.id, secret: w.secret });
      await waitFor(() => sentTo("+390026", w.id).length === 1, 10_000, "busy line");
      expect(sentTo("+390026", w.id)).toEqual([T.busy]);
    } finally {
      s.executor.reserve = original;
    }
  });
});
