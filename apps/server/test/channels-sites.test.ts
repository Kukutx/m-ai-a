/**
 * Channels for a person limited to some sites (`widgetScope`, 1.0.51): the lists show only their channels and the
 * people on them; another site's channel and its conversations answer 404, as if they did not exist, and nothing
 * changes there. Owners, admins and keys see every channel. Simulator connections, on a real database.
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
const TIMING = { quietMs: 250, batchMaxMs: 1200, refusedForMs: 800, retryBaseMs: 50, retryMaxMs: 200 };
/** Two people whose numbers end alike: a search by the last digits finds both, for those who see both sites. */
const PERSON_A = "+390001231234";
const PERSON_B = "+390009871234";

class EchoModel implements ChatModel {
  readonly provider = "test";
  readonly model = "echo";
  readonly id = "echo";
  available() {
    return true;
  }
  async *stream(req: ChatRequest): AsyncIterable<ChatChunk> {
    yield { type: "text", text: `Answer to: ${req.question}` };
    yield { type: "usage", inputTokens: 1, outputTokens: 1 };
  }
}

const sign = (secret: string, body: string) => `sha256=${createHmac("sha256", secret).update(body).digest("hex")}`;
const sleep = (ms: number) => new Promise((r) => setTimeout(r, ms));
async function waitFor<T>(fn: () => Promise<T | null | undefined | false> | T | null | undefined | false, what: string, ms = 10_000): Promise<T> {
  const deadline = Date.now() + ms;
  for (;;) {
    const v = await fn();
    if (v) return v as T;
    if (Date.now() > deadline) throw new Error(`timed out waiting for ${what}`);
    await sleep(40);
  }
}

describe.skipIf(!DB)("channels for a person limited to some sites (postgres, simulator)", () => {
  let sql: Sql;
  let s: Services;
  let app: ReturnType<typeof createApp>;
  let adminKey: string;
  let tenantId: string;
  /** Agents limited to site A, and to no site at all. */
  let agentA: string;
  let agentNone: string;
  const A = { id: "", secret: "", thread: "", conv: "", kept: "" };
  const B = { id: "", secret: "", thread: "", conv: "", kept: "" };
  let seq = 0;

  const call = async (token: string, method: string, path: string, body?: unknown) => {
    const r = await app.request(`/v1/admin${path}`, {
      method,
      headers: { authorization: `Bearer ${token}`, ...(body !== undefined ? { "content-type": "application/json" } : {}) },
      body: body !== undefined ? JSON.stringify(body) : undefined,
    });
    const text = await r.text();
    const answer = text ? JSON.parse(text) : null;
    // What an answer says, without the id of the request that every answer carries.
    const said = JSON.stringify(answer?.error ? { ...answer, error: { ...answer.error, requestId: undefined } } : answer);
    return { status: r.status, text, body: answer, said };
  };
  const as = (token: string) => async (method: string, path: string, body?: unknown, status = 200) => {
    const r = await call(token, method, path, body);
    expect(r.status, `${method} ${path}: ${r.text}`).toBe(status);
    return r.body;
  };
  const play = (w: { id: string; secret: string }, from: string, text: string) => {
    const raw = JSON.stringify({ messages: [{ id: `m${++seq}-${Date.now()}`, from, text }] });
    return app.request(`/v1/channels/${w.id}/webhook`, { method: "POST", headers: { "content-type": "application/json", "x-simulator-signature": sign(w.secret, raw) }, body: raw });
  };
  const session = async (userId: string) => (await redeemLoginCode(sql, await createLoginCode(sql, userId), 1, { ip: null, userAgent: "test" }))!.token;
  /** What a refused call must not have changed on a site: its connection, the people, messages and texts of its channel. */
  const footprint = async (widgetId: string) =>
    JSON.stringify(
      await sql`SELECT
        (SELECT row_to_json(cc) FROM channel_connections cc WHERE cc.widget_id = ${widgetId}) AS connection,
        (SELECT json_agg(t ORDER BY t.id) FROM channel_threads t WHERE t.widget_id = ${widgetId}) AS threads,
        (SELECT count(*) FROM channel_inbound i JOIN channel_threads t ON t.id = i.thread_id WHERE t.widget_id = ${widgetId}) AS inbound,
        (SELECT json_agg(json_build_object('id', o.id, 'state', o.state, 'text', o.text) ORDER BY o.seq) FROM channel_outbound o JOIN channel_threads t ON t.id = o.thread_id WHERE t.widget_id = ${widgetId}) AS outbound,
        (SELECT json_agg(json_build_object('id', c.id, 'mode', c.mode, 'assignee', c.assignee_name, 'resolved', c.handoff_resolved_at, 'released', c.handoff_released_at) ORDER BY c.id) FROM conversations c WHERE c.widget_id = ${widgetId}) AS conversations,
        (SELECT count(*) FROM messages m JOIN conversations c ON c.id = m.conversation_id WHERE c.widget_id = ${widgetId}) AS messages`,
    ) + JSON.stringify(simulatorLog.sent(widgetId).map((x) => x.text));

  /** The footprint once the channel's worker has nothing left to do (two reads alike, half a second apart). */
  const settled = async (widgetId: string) => {
    let last = await footprint(widgetId);
    return waitFor(async () => {
      await sleep(500);
      const now = await footprint(widgetId);
      const same = now === last;
      last = now;
      return same && now;
    }, "a quiet channel");
  };

  async function channelWidget(name: string) {
    const admin = as(adminKey);
    const w = await admin("POST", "/widgets", { kind: "channel", assistantId: (await admin("POST", "/assistants", { name: `${name} assistant`, followUps: false, queryRewrite: false }, 201)).id, name, defaultLocale: "en" }, 201);
    await admin("PUT", `/widgets/${w.widget.id}/channel`, { provider: "simulator", settings: { markup: "plain" } });
    await admin("POST", `/widgets/${w.widget.id}/resume`);
    return { id: w.widget.id as string, secret: (await admin("POST", `/widgets/${w.widget.id}/channel/reveal`)).generated.secret as string };
  }

  /** A person writes to the channel; their reply window then closes, and a person of the team answers: the answer is kept. */
  async function personWithKeptReply(site: typeof A, person: string) {
    await play(site, person, "Question");
    await waitFor(() => simulatorLog.sent(site.id).some((x) => x.address === person), "the answer");
    const [t] = await sql<{ id: string; conversation_id: string }[]>`SELECT id, conversation_id FROM channel_threads WHERE widget_id = ${site.id} AND address = ${person}`;
    site.thread = t!.id;
    site.conv = t!.conversation_id;
    await sql`UPDATE channel_threads SET last_in_at = now() - interval '25 hours' WHERE id = ${site.thread}`;
    const reply = await as(adminKey)("POST", `/conversations/${site.conv}/reply`, { content: "We are on it.", displayName: "Marco" }, 201);
    const kept = await waitFor(async () => {
      const c = await as(adminKey)("GET", `/conversations/${site.conv}/channel`);
      return c.waiting === 0 && c.items.find((i: { messageId: string | null; state: string }) => i.messageId === reply.id && i.state === "kept");
    }, "the kept reply");
    site.kept = kept.id;
  }

  beforeAll(async () => {
    sql = createSql(DB!, 8);
    await sql.unsafe("DROP SCHEMA IF EXISTS public CASCADE; CREATE SCHEMA public;");
    await migrate(sql);
    const cfg = loadConfig({ SECRET_KEY: "test-secret-key-0123456789abcdefghijkl", DATABASE_URL: DB, LOG_LEVEL: "silent", SERVE_WIDGET: "false", SERVE_CONSOLE: "false", PUBLIC_BASE_URL: "https://assistant.example.com" });
    const models = new ModelRegistry({ deployments: [], aliases: { standard: [] } });
    models.register(new EchoModel(), ["standard"]);
    s = createServices(cfg, { sql, log: createLogger("silent"), models });
    await s.bus.listen();
    app = createApp(s);
    s.channels!.start({ timing: TIMING });
    tenantId = await createTenant(sql, "Comune");
    const k = generateAdminKey();
    await insertAdminKey(sql, tenantId, "test", k.hash, k.prefix);
    adminKey = k.key;
    Object.assign(A, await channelWidget("Desk A"));
    Object.assign(B, await channelWidget("Desk B"));
    agentA = await session((await createUser(sql, tenantId, { email: "anna@comune.example", name: "Anna", role: "agent", widgetScope: [A.id] })).id);
    agentNone = await session((await createUser(sql, tenantId, { email: "nino@comune.example", name: "Nino", role: "agent", widgetScope: [] })).id);
    await personWithKeptReply(A, PERSON_A);
    await personWithKeptReply(B, PERSON_B);
  });

  afterAll(async () => {
    if (!sql) return;
    await s.channels?.stop(1000);
    await s.executor.shutdown(1000);
    await sql.end({ timeout: 5 });
  });

  it("lists only the channels, people and requests of a limited person's sites", async () => {
    const anna = as(agentA);
    const admin = as(adminKey);
    const ids = (r: { items: { widget: { id: string } }[] }) => r.items.map((x) => x.widget.id).sort();
    // The Channels page.
    expect(ids(await anna("GET", "/channels"))).toEqual([A.id]);
    expect(ids(await admin("GET", "/channels"))).toEqual([A.id, B.id].sort());
    expect((await as(agentNone)("GET", "/channels")).items).toEqual([]);
    // The widget list of one kind.
    expect((await anna("GET", "/widgets?kind=channel")).map((w: { id: string }) => w.id)).toEqual([A.id]);
    expect((await admin("GET", "/widgets?kind=channel")).map((w: { id: string }) => w.id).sort()).toEqual([A.id, B.id].sort());
    // Find a person: by the last digits both match, but only the person on their site is theirs.
    const found = async (token: string, address: string) => ((await as(token)("GET", `/channels/threads?address=${encodeURIComponent(address)}`)).items as { widgetId: string; address: string }[]).map((t) => `${t.widgetId} ${t.address}`).sort();
    expect(await found(agentA, "1234")).toEqual([`${A.id} ${PERSON_A}`]);
    expect(await found(adminKey, "1234")).toEqual([`${A.id} ${PERSON_A}`, `${B.id} ${PERSON_B}`].sort());
    expect(await found(agentA, PERSON_B)).toEqual([]);
    expect(await found(adminKey, PERSON_B)).toEqual([`${B.id} ${PERSON_B}`]);
    expect(await found(agentNone, "1234")).toEqual([]);
    // Nothing of site B in any of their answers.
    for (const path of ["/channels", "/widgets?kind=channel", "/channels/threads?address=1234"]) {
      const text = (await call(agentA, "GET", path)).text;
      expect(text, path).not.toContain(B.id);
      expect(text, path).not.toContain(PERSON_B.slice(1));
    }
    // The Inbox: the channel requests of their site only, in the list and the counts.
    const active = async (token: string) => ((await as(token)("GET", "/conversations?handoff=active")).items as { id: string }[]).map((c) => c.id).sort();
    expect(await active(agentA)).toEqual([A.conv]);
    expect(await active(adminKey)).toEqual([A.conv, B.conv].sort());
    expect((await anna("GET", "/conversations/counts")).active).toBe(1);
    expect((await admin("GET", "/conversations/counts")).active).toBe(2);
  });

  it("refuses another site's channel as if it did not exist, and changes nothing there", async () => {
    const before = await settled(B.id);
    // The same answer as for a channel that does not exist: an id tells nothing.
    const missing = await call(agentA, "GET", "/widgets/wgt_00000000000000000000000000/channel");
    const other = await call(agentA, "GET", `/widgets/${B.id}/channel`);
    expect([other.status, other.said]).toEqual([404, missing.said]);
    expect(missing.status).toBe(404);
    const writes: [string, string, unknown][] = [
      ["PUT", "", { provider: "simulator", settings: { markup: "html" } }],
      ["POST", "/register", undefined],
      ["POST", "/check", undefined],
      ["POST", "/test", { to: PERSON_B, text: "Hello" }],
      ["POST", "/simulate", { from: "+390005550000", text: "Played" }],
    ];
    for (const [method, sub, body] of writes) {
      const r = await call(agentA, method, `/widgets/${B.id}/channel${sub}`, body);
      expect([method, sub, r.status, r.said]).toEqual([method, sub, 404, (await call(agentA, method, `/widgets/wgt_00000000000000000000000000/channel${sub}`, body)).said]);
    }
    expect(await settled(B.id)).toBe(before);
    // Their own site: they read it; changing a channel is not for their role (as for everyone without config:write).
    const own = await as(agentA)("GET", `/widgets/${A.id}/channel`);
    expect(own).toMatchObject({ provider: "simulator" });
    for (const [method, sub, body] of writes) {
      const r = await call(agentA, method, `/widgets/${A.id}/channel${sub}`, body);
      expect([method, sub, r.status, r.body?.error?.code]).toEqual([method, sub, 403, "forbidden"]);
    }
    // Owners, admins and keys reach every channel.
    const admin = as(adminKey);
    expect(await admin("GET", `/widgets/${B.id}/channel`)).toMatchObject({ provider: "simulator" });
    expect(await admin("PUT", `/widgets/${B.id}/channel`, { provider: "simulator", settings: { markup: "plain" } })).toMatchObject({ provider: "simulator" });
    expect(await admin("POST", `/widgets/${B.id}/channel/register`)).toMatchObject({ ok: false, code: "not_supported" });
    expect(await admin("POST", `/widgets/${B.id}/channel/check`)).toMatchObject({ ok: true });
    expect(await admin("POST", `/widgets/${B.id}/channel/test`, { to: "+390005550001", text: "Hello" })).toMatchObject({ ok: true });
    expect(await admin("POST", `/widgets/${B.id}/channel/simulate`, { from: "+390005550002", text: "Played" })).toEqual({ status: 200 });
  });

  it("refuses another site's channel conversation as if it did not exist, and changes nothing there", async () => {
    const before = await settled(B.id);
    const conversationRoutes: [string, string, unknown][] = [
      ["GET", "/channel", undefined],
      ["POST", `/channel/outgoing/${B.kept}/cancel`, undefined],
      ["POST", `/channel/outgoing/${B.kept}/retry`, undefined],
      ["POST", "/reply", { content: "Sent from another site" }],
      ["POST", "/assign", { force: true }],
      ["POST", "/release", { resolve: false }],
      ["POST", "/release", { resolve: true }],
    ];
    for (const [method, sub, body] of conversationRoutes) {
      const r = await call(agentA, method, `/conversations/${B.conv}${sub}`, body);
      const missing = await call(agentA, method, `/conversations/conv_00000000000000000000000000${sub}`, body);
      expect([method, sub, r.status, r.said]).toEqual([method, sub, 404, missing.said]);
    }
    // Site B's kept text under their own conversation: not found either.
    expect((await call(agentA, "POST", `/conversations/${A.conv}/channel/outgoing/${B.kept}/cancel`)).status).toBe(404);
    expect(await settled(B.id)).toBe(before);
    const stateOf = (c: { items: { id: string; state: string }[] }, id: string) => c.items.find((i) => i.id === id)?.state;
    expect(stateOf(await as(adminKey)("GET", `/conversations/${B.conv}/channel`), B.kept)).toBe("kept");

    // Their own site: they read the person and the texts, withdraw a kept reply, take over, reply, hand back and resolve.
    const anna = as(agentA);
    const own = await anna("GET", `/conversations/${A.conv}/channel`);
    expect(own.thread).toMatchObject({ address: PERSON_A });
    expect(stateOf(own, A.kept)).toBe("kept");
    expect(await anna("POST", `/conversations/${A.conv}/channel/outgoing/${A.kept}/cancel`)).toEqual({ state: "cancelled" });
    const messageIds = async () => (await sql<{ id: string }[]>`SELECT id FROM messages WHERE conversation_id = ${A.conv}`).map((m) => m.id);
    const known = new Set(await messageIds());
    // Taken from a colleague (Marco): no take-over greeting on a channel, there the person reads «Anna joined…» with her reply.
    expect(await anna("POST", `/conversations/${A.conv}/assign`, { force: true })).toMatchObject({ mode: "human" });
    expect((await messageIds()).filter((id) => !known.has(id))).toEqual([]);
    const reply = await anna("POST", `/conversations/${A.conv}/reply`, { content: "Anna here." }, 201);
    await waitFor(async () => (await anna("GET", `/conversations/${A.conv}/channel`)).items.some((i: { messageId: string | null; state: string }) => i.messageId === reply.id && i.state === "kept"), "Anna's reply kept for the person");
    expect((await messageIds()).filter((id) => !known.has(id))).toEqual([reply.id]);
    const texts = (await anna("GET", `/conversations/${A.conv}/channel`)).items as { messageId: string | null; kind: string }[];
    expect(texts.filter((i) => i.messageId && !known.has(i.messageId)).map((i) => i.messageId)).toEqual([reply.id]);
    const read = async () => (await anna("GET", `/conversations/${A.conv}`)).assignment as string;
    expect(await anna("POST", `/conversations/${A.conv}/release`, { resolve: false, ifAssignment: await read() })).toMatchObject({ mode: "assistant" });
    expect(await anna("POST", `/conversations/${A.conv}/release`, { resolve: true, ifAssignment: await read() })).toMatchObject({ mode: "assistant" });

    // Owners, admins and keys reach every conversation.
    const admin = as(adminKey);
    expect((await admin("GET", `/conversations/${B.conv}/channel`)).thread).toMatchObject({ address: PERSON_B });
    expect(await admin("POST", `/conversations/${B.conv}/channel/outgoing/${B.kept}/cancel`)).toEqual({ state: "cancelled" });
    await admin("POST", `/conversations/${B.conv}/reply`, { content: "Marco again.", displayName: "Marco" }, 201);
    expect(await admin("POST", `/conversations/${B.conv}/release`, { resolve: true })).toMatchObject({ mode: "assistant" });
  });
});
