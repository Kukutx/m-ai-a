/**
 * A new anonymous id for each conversation (features.keepAsk, 1.0.55) neither hands one address fresh allowances on a
 * widget nor counts one person as several visitors; and a visitor's ids reach no audit entry, trace or log line in
 * clear. Needs TEST_DATABASE_URL (the schema is dropped and recreated) for all but the first; skipped otherwise.
 */
import { readdirSync, readFileSync, statSync } from "node:fs";
import { join } from "node:path";
import { fileURLToPath } from "node:url";
import { InMemorySpanExporter, SimpleSpanProcessor } from "@opentelemetry/sdk-trace";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { generateAdminKey } from "../src/auth/adminKey.js";
import { loadConfig } from "../src/config.js";
import { createSql, type Sql } from "../src/db/pool.js";
import { MIGRATIONS_DIR, migrate } from "../src/db/migrate.js";
import { createTenant, insertAdminKey, linkVisitor, revokeIdentity } from "../src/db/store.js";
import { createApp } from "../src/http/app.js";
import type { Services } from "../src/http/env.js";
import { auditSubjectKey, subjectRef } from "../src/lib/audit.js";
import { newId } from "../src/lib/ids.js";
import { createLogger } from "../src/lib/log.js";
import { purgeExpired } from "../src/lib/retention.js";
import { registerTracing } from "../src/lib/telemetry.js";
import { ModelRegistry } from "../src/models/registry.js";
import type { ChatChunk, ChatModel, ChatRequest } from "../src/models/types.js";
import { HANDOFF_TOOL } from "../src/runs/tools.js";
import { createServices } from "../src/services.js";
import { ANSWERS_MIN_VISITORS, mostUsedAnswers } from "../src/suggestions/answersUsed.js";

const DB = process.env.TEST_DATABASE_URL;
const ORIGIN = "https://www.example.org";
const SECRET = "test-secret-key-0123456789abcdefghijkl";
const SRC = fileURLToPath(new URL("../src", import.meta.url));
const PNG = Uint8Array.from(Buffer.from("iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mP8z8DwHwAFBQIAX8jx0gAAAABJRU5ErkJggg==", "base64"));

/** A model that sees images (an upload needs one); never asked here. */
class Eye implements ChatModel {
  readonly provider = "test";
  readonly model = "eye";
  readonly id = "eye";
  readonly vision = true;
  available() {
    return true;
  }
  async *stream(req: ChatRequest): AsyncIterable<ChatChunk> {
    // Asked to hand over "due volte": two calls of the hand-over tool in one step.
    if (req.tools?.some((t) => t.name === HANDOFF_TOOL) && /due volte/.test(req.question ?? "") && req.messages.at(-1)?.role !== "tool") {
      for (const id of ["call-1", "call-2"]) yield { type: "tool_call", call: { id, name: HANDOFF_TOOL, input: { reason: "wants a person" } } };
    } else yield { type: "text", text: "ok" };
    yield { type: "usage", inputTokens: 1, outputTokens: 1 };
  }
}

const files = (dir: string): string[] =>
  readdirSync(dir).flatMap((f) => {
    const p = join(dir, f);
    return statSync(p).isDirectory() ? files(p) : p.endsWith(".ts") ? [p] : [];
  });

describe("log lines name routes, not paths", () => {
  it("no log line of the server carries a request's path (it holds visitor, conversation and other ids)", () => {
    const found = files(SRC).flatMap((f) =>
      (readFileSync(f, "utf8").match(/\blog\??\.(?:trace|debug|info|warn|error|fatal)\([^;]*?\bc\.req\.path\b/g) ?? []).map((m) => `${f.slice(SRC.length + 1)}: ${m.slice(0, 80)}`),
    );
    expect(found).toEqual([]);
  });
});

describe.skipIf(!DB)("a new anonymous id for each conversation (postgres)", () => {
  let sql: Sql;
  let s: Services;
  let app: ReturnType<typeof createApp>;
  let adminKey: string;
  let tenantId: string;
  let assistantId: string;
  let widgetId: string;
  let otherWidgetId: string;
  let ipN = 0;
  /** An address of its own, so that one test's limits per address never reach another's. */
  const address = () => `198.51.100.${++ipN}`;

  const req = (method: string, path: string, opts: { token?: string; body?: unknown; ip?: string; raw?: Uint8Array; type?: string } = {}) =>
    app.request(path, {
      method,
      headers: {
        origin: ORIGIN,
        "x-forwarded-for": opts.ip ?? "203.0.113.1",
        ...(opts.token ? { authorization: `Bearer ${opts.token}` } : {}),
        ...(opts.body !== undefined ? { "content-type": "application/json" } : {}),
        ...(opts.raw ? { "content-type": opts.type ?? "application/octet-stream" } : {}),
      },
      body: opts.raw ? opts.raw : opts.body !== undefined ? JSON.stringify(opts.body) : undefined,
    });
  const json = async (res: Response | Promise<Response>, status?: number) => {
    const r = await res;
    const text = await r.text();
    if (status !== undefined) expect(r.status, text).toBe(status);
    return text ? JSON.parse(text) : null;
  };
  const admin = (method: string, path: string, body?: unknown, status?: number) => json(req(method, `/v1/admin${path}`, { token: adminKey, body }), status);
  let n = 0;
  const anonymousId = () => `rotationtest${String(++n).padStart(12, "0")}`;
  /** A new anonymous id with a session, from `ip`; `previousSession`: the session of the id its tab held before. */
  const visitor = async (ip: string, o: { widget?: string; previousSession?: string } = {}) => {
    const id = anonymousId();
    const body = { widgetId: o.widget ?? widgetId, anonymousId: id, ...(o.previousSession ? { previousSession: o.previousSession } : {}) };
    const sess = await json(req("POST", "/v1/sessions", { ip, body }), 201);
    return { anonymousId: id, subjectId: `anon:${id}`, token: sess.token as string };
  };
  const conversation = async (token: string, ip: string) => (await json(req("POST", "/v1/conversations", { token, ip, body: {} }), 201)).id as string;

  beforeAll(async () => {
    sql = createSql(DB!, 8);
    await sql.unsafe("DROP SCHEMA IF EXISTS public CASCADE; CREATE SCHEMA public;");
    await migrate(sql);
    const cfg = loadConfig({
      SECRET_KEY: SECRET,
      DATABASE_URL: DB,
      LOG_LEVEL: process.env.TEST_LOG ?? "silent",
      SERVE_WIDGET: "false",
      SERVE_CONSOLE: "false",
      TRUST_PROXY: "true",
      RATE_LIMIT_ANONYMOUS_SESSIONS_PER_HOUR_IP_WIDGET: "4",
      HANDOFFS_PER_HOUR_IP: "2",
      // A visitor asks more than ten times a minute in one test.
      RATE_LIMIT_RUNS_PER_MINUTE: "100",
      MESSAGES_PER_MINUTE_IP: "2",
      UPLOAD_BYTES_PER_DAY_IP: String(PNG.length * 2),
    });
    const models = new ModelRegistry({ deployments: [], aliases: { standard: [] } });
    models.register(new Eye(), ["standard"]);
    s = createServices(cfg, { sql, log: createLogger((process.env.TEST_LOG ?? "silent") as "silent"), models });
    app = createApp(s);
    tenantId = await createTenant(sql, "Rotation");
    const k = generateAdminKey();
    await insertAdminKey(sql, tenantId, "ci", k.hash, k.prefix);
    adminKey = k.key;
    assistantId = (await admin("POST", "/assistants", { name: "Assistant", followUps: false, queryRewrite: false, handoff: { enabled: true, message: "Una persona ti scriverà qui.", url: null, label: null } }, 201)).id;
    const BASE = { feedback: true, sources: true, history: true, voice: false, attachments: true, attachmentsToPerson: false, helpCenter: false, contactForm: true };
    const features = { ...BASE, storage: "session", keep: true, keepDays: 7, keepAsk: true };
    widgetId = (await admin("POST", "/widgets", { assistantId, name: "Site", allowedOrigins: [ORIGIN] }, 201)).widget.id;
    otherWidgetId = (await admin("POST", "/widgets", { assistantId, name: "Other site", allowedOrigins: [ORIGIN] }, 201)).widget.id;
    for (const w of [widgetId, otherWidgetId]) await admin("PATCH", `/widgets/${w}`, { features }, 200);
  });

  afterAll(async () => {
    if (!sql) return;
    try {
      await s?.executor.shutdown(1000);
    } finally {
      await sql.end({ timeout: 5 });
    }
  });

  it("new anonymous ids per widget and address are limited, kept by no cache; another address or widget has its own", async () => {
    const ip = address();
    for (let i = 0; i < 4; i++) await visitor(ip);
    const res = await req("POST", "/v1/sessions", { ip, body: { widgetId, anonymousId: anonymousId() } });
    expect(res.status, await res.clone().text()).toBe(429);
    expect(res.headers.get("cache-control") ?? "").toMatch(/\bno-store\b/);
    await visitor(address());
    await visitor(ip, { widget: otherWidgetId });
  });

  it("requests for a person per widget and address: a new id does not start them afresh", async () => {
    const ip = address();
    const ask = async (from = ip) => {
      const v = await visitor(from);
      return req("POST", `/v1/conversations/${await conversation(v.token, from)}/handoff`, { token: v.token, ip: from, body: {} });
    };
    await json(ask(), 200);
    await json(ask(), 200);
    expect((await json(ask(), 429)).error.code).toBe("rate_limited");
    // A contact left for the team is a request for a person too.
    const v = await visitor(ip);
    const c = await conversation(v.token, ip);
    expect((await json(req("POST", `/v1/conversations/${c}/handoff/contact`, { token: v.token, ip, body: { email: "nome@example.org" } }), 429)).error.code).toBe("rate_limited");
    await json(ask(address()), 200);
  });

  describe("the assistant's own requests for a person, not asked first", () => {
    let site: string;
    beforeAll(async () => {
      const own = (await admin("POST", "/assistants", { name: "At once", followUps: false, queryRewrite: false, handoff: { enabled: true, message: "Una persona ti scriverà qui.", url: null, label: null, confirm: false } }, 201)).id as string;
      site = (await admin("POST", "/widgets", { assistantId: own, name: "At once", allowedOrigins: [ORIGIN] }, 201)).widget.id as string;
    });
    /** Asks in a conversation (a new id and conversation at `from` unless `at` is given): the events of the run. */
    const ask = async (from: string, at?: { v: { token: string }; c: string }, content = "Voglio parlare con una persona") => {
      const v = at?.v ?? (await visitor(from, { widget: site }));
      const c = at?.c ?? (await conversation(v.token, from));
      const run = (await json(req("POST", `/v1/conversations/${c}/runs`, { token: v.token, ip: from, body: { content } }), 202)).run.id as string;
      const text = await (await req("GET", `/v1/runs/${run}/events`, { token: v.token, ip: from })).text();
      return { v, c, events: text.split("\n").filter((l) => l.startsWith("event: ")).map((l) => l.slice(7).trim()) };
    };
    const button = async (v: { token: string }, ip: string) => req("POST", `/v1/conversations/${await conversation(v.token, ip)}/handoff`, { token: v.token, ip, body: {} });

    it("count against the person button's limits per address; one already waiting is reminded, past them too", async () => {
      const ip = address();
      const first = await ask(ip);
      expect(first.events).toContain("handoff.requested");
      expect((await ask(ip)).events).toContain("handoff.requested");
      // Past the limit of the address: offered a person instead, whose «Sì» meets the same limit.
      const third = await ask(ip);
      expect(third.events).not.toContain("handoff.requested");
      expect(third.events).toContain("handoff.proposed");
      expect((await json(button(third.v, ip), 429)).error.code).toBe("rate_limited");
      // Already waiting: only reminded (a reminder is no new request), and not offered a person.
      const again = await ask(ip, first);
      expect(again.events).toContain("handoff.requested");
      expect(again.events).not.toContain("handoff.proposed");
      expect((await ask(address())).events).toContain("handoff.requested");
    });

    it("count against the person button's limit per visitor, 10 an hour, from any address", async () => {
      const v = await visitor(address(), { widget: site });
      for (let i = 0; i < 10; i++) expect((await ask(address(), { v, c: await conversation(v.token, address()) })).events, String(i)).toContain("handoff.requested");
      const eleventh = await ask(address(), { v, c: await conversation(v.token, address()) });
      expect(eleventh.events).not.toContain("handoff.requested");
      expect(eleventh.events).toContain("handoff.proposed");
      expect((await json(button(v, address()), 429)).error.code).toBe("rate_limited");
    });

    it("one answer past the address's limit counts once against the visitor's own: their next nine requests go through", async () => {
      const ip = address();
      expect((await ask(ip)).events).toContain("handoff.requested");
      expect((await ask(ip)).events).toContain("handoff.requested");
      // Refused by the address after counting one of the visitor's 10: decided once for the answer, not per call.
      const v = await visitor(ip, { widget: site });
      expect((await ask(ip, { v, c: await conversation(v.token, ip) }, "Passatemi a una persona, due volte")).events).toContain("handoff.proposed");
      for (let i = 0; i < 9; i++) expect((await ask(address(), { v, c: await conversation(v.token, address()) })).events, String(i)).toContain("handoff.requested");
    });

    it("one answer that hands over twice uses one of the address's requests", async () => {
      const ip = address();
      expect((await ask(ip, undefined, "Passatemi a una persona, due volte")).events).toContain("handoff.requested");
      expect((await ask(ip)).events).toContain("handoff.requested");
      expect((await ask(ip)).events).toContain("handoff.proposed");
    });
  });

  it("messages to a person per widget and address: a new id does not start them afresh", async () => {
    const ip = address();
    const write = async () => {
      const v = await visitor(ip);
      const c = await conversation(v.token, ip);
      await admin("POST", `/conversations/${c}/assign`, { displayName: "Maria" }, 200);
      return req("POST", `/v1/conversations/${c}/messages`, { token: v.token, ip, body: { content: "Buongiorno" } });
    };
    await json(write(), 201);
    await json(write(), 201);
    expect((await json(write(), 429)).error.code).toBe("rate_limited");
  });

  it("upload bytes per widget and address per day: a new id does not start them afresh", async () => {
    const ip = address();
    const upload = async () => {
      const v = await visitor(ip);
      const c = await conversation(v.token, ip);
      return req("POST", `/v1/conversations/${c}/attachments?name=shot.png`, { token: v.token, ip, raw: PNG, type: "image/png" });
    };
    await json(upload(), 201);
    await json(upload(), 201);
    expect((await json(upload(), 429)).error.code).toBe("rate_limited");
  });

  it("one visitor's ids, linked by the session each came after, count once among the visitors of a most used answer", async () => {
    const src = (await admin("POST", "/sources", { name: "Answers", type: "answers" }, 201)).id as string;
    const saved = await admin("PUT", `/sources/${src}/answers`, { question: "Quando apre l'anagrafe?", answer: "Dal lunedì al venerdì, dalle 9 alle 12." });
    await admin("PATCH", `/assistants/${assistantId}`, { sourceIds: [src] }, 200);
    const [doc] = await sql<{ document_id: string }[]>`SELECT document_id FROM verified_answers WHERE id = ${saved.id}`;
    const assistant = { id: assistantId, tenant_id: tenantId, source_ids: [src], main_language: null };
    /** An answer citing the verified one, in a new conversation of `v`. */
    const cited = async (v: { token: string }) => {
      const c = await conversation(v.token, address());
      const citations = [{ index: 1, documentId: doc!.document_id, title: "Q", url: null, snippet: "A", verified: true }];
      await sql`
        INSERT INTO messages (id, tenant_id, conversation_id, role, content, status, citations)
        VALUES (${newId("msg")}, ${tenantId}, ${c}, 'assistant', 'A', 'complete', ${sql.json(citations)})`;
    };
    const visitorsOf = async () => (await mostUsedAnswers(sql, assistant)).find((x) => x.id === saved.id)?.visitors ?? 0;
    const rootOf = async (subjectId: string) =>
      (await sql<{ root_subject_id: string }[]>`SELECT root_subject_id FROM visitor_links WHERE subject_id = ${subjectId}`)[0]?.root_subject_id ?? null;

    // One person, three conversations, each under a new id whose session names the one before: one visitor.
    const one = await visitor(address());
    await cited(one);
    const two = await visitor(address(), { previousSession: one.token });
    await cited(two);
    const three = await visitor(address(), { previousSession: two.token });
    await cited(three);
    expect(await rootOf(two.subjectId)).toBe(one.subjectId);
    expect(await rootOf(three.subjectId)).toBe(one.subjectId);
    expect(await visitorsOf()).toBe(0);
    // Two more people: three visitors, the threshold.
    for (let i = 1; i < ANSWERS_MIN_VISITORS; i++) await cited(await visitor(address()));
    expect(await visitorsOf()).toBe(ANSWERS_MIN_VISITORS);

    // Not linked: another widget's session, a forged one, the id's own.
    const other = await visitor(address(), { widget: otherWidgetId });
    const four = await visitor(address(), { previousSession: other.token });
    const five = await visitor(address(), { previousSession: `${one.token.slice(0, -4)}${one.token.endsWith("AAAA") ? "BBBB" : "AAAA"}` });
    await json(req("POST", "/v1/sessions", { ip: address(), body: { widgetId, anonymousId: one.anonymousId, previousSession: one.token } }), 201);
    for (const v of [four, five, one]) expect(await rootOf(v.subjectId), v.subjectId).toBeNull();
    // Nor an id the visitor ended (Delete, or No to keeping it): what they gave up is not carried on.
    const declined = await visitor(address());
    const declinedIn = await conversation(declined.token, address());
    const end = async (anonymousId: string, conversationId: string) =>
      (
        await app.request("/v1/sessions/end", {
          method: "POST",
          headers: { origin: ORIGIN, "content-type": "text/plain;charset=UTF-8", "x-forwarded-for": address() },
          body: JSON.stringify({ widgetId, anonymousId, conversationId }),
        })
      ).status;
    expect(await end(declined.anonymousId, declinedIn)).toBe(204);
    const after = await visitor(address(), { previousSession: declined.token });
    expect(await rootOf(after.subjectId)).toBeNull();
    // Nor one ended after the next id was linked to it: the link goes, and no id made later is linked to it.
    const early = await visitor(address());
    const earlyIn = await conversation(early.token, address());
    const next = await visitor(address(), { previousSession: early.token });
    expect(await rootOf(next.subjectId)).toBe(early.subjectId);
    expect(await end(early.anonymousId, earlyIn)).toBe(204);
    expect(await rootOf(next.subjectId)).toBeNull();
    const later = await visitor(address(), { previousSession: next.token });
    expect(await rootOf(later.subjectId)).toBe(next.subjectId);
    // An id ended after it was linked loses its own link too.
    const follower = await visitor(address(), { previousSession: next.token });
    const followerIn = await conversation(follower.token, address());
    expect(await rootOf(follower.subjectId)).toBe(next.subjectId);
    expect(await end(follower.anonymousId, followerIn)).toBe(204);
    expect(await rootOf(follower.subjectId)).toBeNull();
    // An id already ended is not linked, whatever checked it before.
    const own = (subjectId: string) => ({ tenantId, widgetId, subjectId });
    const gone = await visitor(address());
    await revokeIdentity(sql, own(gone.subjectId), await conversation(gone.token, address()), 7);
    await linkVisitor(sql, own(gone.subjectId), next.subjectId);
    expect(await rootOf(gone.subjectId)).toBeNull();
    // A root that moves while a link waits for its locks, and ends meanwhile: the link does not wait for the new
    // root's lock (out of order), and is not made; never to the ended one.
    const first = await visitor(address());
    const firstIn = await conversation(first.token, address());
    const waiting = await visitor(address());
    const middle = await visitor(address());
    const lock = (subjectId: string) => `owner:${tenantId}:${widgetId}:${subjectId}`;
    const sleep = (ms: number) => new Promise((r) => setTimeout(r, ms));
    let releaseHold!: () => void;
    const hold = sql.begin(async (tx) => {
      await tx`SELECT pg_advisory_xact_lock(hashtextextended(${lock(waiting.subjectId)}, 0))`;
      await new Promise<void>((r) => (releaseHold = r));
    });
    await sleep(300);
    const link = linkVisitor(sql, own(waiting.subjectId), middle.subjectId);
    await sleep(300);
    await linkVisitor(sql, own(middle.subjectId), first.subjectId);
    expect(await rootOf(middle.subjectId)).toBe(first.subjectId);
    let releaseEnd!: () => void;
    const ending = sql.begin(async (tx) => {
      await revokeIdentity(tx as never, own(first.subjectId), firstIn, 7);
      await new Promise<void>((r) => (releaseEnd = r));
    });
    await sleep(300);
    releaseHold();
    await hold;
    await Promise.race([link, sleep(1000)]);
    releaseEnd();
    await ending;
    await link;
    expect(await rootOf(middle.subjectId)).toBeNull();
    expect(await rootOf(waiting.subjectId)).toBeNull();
    // A root that moves while a link waits for its locks, its new root free: the link goes to the chain's first id.
    const chainFirst = await visitor(address());
    const chainMiddle = await visitor(address());
    const chainLast = await visitor(address());
    let releaseLinking!: () => void;
    const linking = sql.begin(async (tx) => {
      await tx`SELECT pg_advisory_xact_lock(hashtextextended(${lock(chainMiddle.subjectId)}, 0))`;
      await tx`INSERT INTO visitor_links (tenant_id, widget_id, subject_id, root_subject_id) VALUES (${tenantId}, ${widgetId}, ${chainMiddle.subjectId}, ${chainFirst.subjectId})`;
      await new Promise<void>((r) => (releaseLinking = r));
    });
    await sleep(300);
    const chained = linkVisitor(sql, own(chainLast.subjectId), chainMiddle.subjectId);
    await sleep(300);
    releaseLinking();
    await linking;
    await chained;
    expect(await rootOf(chainLast.subjectId)).toBe(chainFirst.subjectId);
    // Links taken at once never wait on each other, even when a root moves: x < y < z; z's link reads root y and waits
    // for it; y's link to x is made meanwhile; y's next session naming x holds x and waits for y. Both end.
    const x = await visitor(address());
    const y = await visitor(address());
    const z = await visitor(address());
    expect(x.subjectId < y.subjectId && y.subjectId < z.subjectId).toBe(true);
    let releaseY!: () => void;
    const holdY = sql.begin(async (tx) => {
      await tx`SELECT pg_advisory_xact_lock(hashtextextended(${lock(y.subjectId)}, 0))`;
      await new Promise<void>((r) => (releaseY = r));
    });
    await sleep(300);
    const settled = (p: Promise<void>) => p.then(() => "ok", (e: { code?: string }) => `error ${e.code}`);
    const zLink = settled(linkVisitor(sql, own(z.subjectId), y.subjectId));
    await sleep(300);
    await sql`INSERT INTO visitor_links (tenant_id, widget_id, subject_id, root_subject_id) VALUES (${tenantId}, ${widgetId}, ${y.subjectId}, ${x.subjectId})`;
    const yLink = settled(linkVisitor(sql, own(y.subjectId), x.subjectId));
    await sleep(300);
    releaseY();
    await holdY;
    expect(await Promise.all([zLink, yLink])).toEqual(["ok", "ok"]);
    expect(await rootOf(y.subjectId)).toBe(x.subjectId);
    expect([null, x.subjectId]).toContain(await rootOf(z.subjectId));
    // The id itself ending at the same moment: the link waits for that end, then sees it.
    const racing = await visitor(address());
    const racingIn = await conversation(racing.token, address());
    let releaseRace!: () => void;
    const endingRace = sql.begin(async (tx) => {
      await revokeIdentity(tx as never, own(racing.subjectId), racingIn, 7);
      await new Promise<void>((r) => (releaseRace = r));
    });
    await sleep(300);
    const racingLink = linkVisitor(sql, own(racing.subjectId), next.subjectId);
    await Promise.race([racingLink, sleep(500)]);
    releaseRace();
    await endingRace;
    await racingLink;
    expect(await rootOf(racing.subjectId)).toBeNull();
    // Nor through an id past its days: a link to it stays (counted once already), none is made through it.
    await sql`INSERT INTO closed_identities (tenant_id, widget_id, subject_id, conversation_id, until) VALUES (${tenantId}, ${widgetId}, ${next.subjectId}, ${newId("conv")}, now() - interval '1 day')`;
    const past = await visitor(address(), { previousSession: later.token });
    expect(await rootOf(past.subjectId)).toBeNull();
    // A link holds once made: a later session of the id naming another before it changes nothing.
    await json(req("POST", "/v1/sessions", { ip: address(), body: { widgetId, anonymousId: two.anonymousId, previousSession: four.token } }), 201);
    expect(await rootOf(two.subjectId)).toBe(one.subjectId);

    // Erasing the first id takes the links to it; retention takes a link whose id owns no conversation, after a day.
    await admin("DELETE", `/subjects/${encodeURIComponent(one.subjectId)}`, undefined, 200);
    expect(await sql`SELECT 1 FROM visitor_links WHERE root_subject_id = ${one.subjectId} OR subject_id = ${one.subjectId}`).toEqual([]);
    const six = await visitor(address(), { previousSession: five.token });
    const seven = await visitor(address(), { previousSession: five.token });
    await cited(seven);
    expect(await rootOf(six.subjectId)).toBe(five.subjectId);
    await purgeExpired(sql, 0);
    expect(await rootOf(six.subjectId)).toBe(five.subjectId);
    await sql`UPDATE visitor_links SET created_at = now() - interval '2 days' WHERE subject_id IN (${six.subjectId}, ${seven.subjectId})`;
    await purgeExpired(sql, 0);
    expect(await rootOf(six.subjectId)).toBeNull();
    expect(await rootOf(seven.subjectId)).toBe(five.subjectId);

    // Migration 100 runs again safely: the links stay.
    const links = await sql`SELECT * FROM visitor_links ORDER BY subject_id`;
    await sql.begin((tx) => tx.unsafe(readFileSync(join(MIGRATIONS_DIR, "100_visitor_links.sql"), "utf8")));
    expect(await sql`SELECT * FROM visitor_links ORDER BY subject_id`).toEqual(links);
  });

  it("the audit log names an erased visitor by a keyed hash, found by the id; traces carry routes, not paths", async () => {
    const ip = address();
    const v = await visitor(ip);
    const c = await conversation(v.token, ip);
    const exporter = new InMemorySpanExporter();
    const tracing = await registerTracing({ spanProcessors: [new SimpleSpanProcessor({ exporter })], env: {} });
    try {
      await json(req("GET", `/v1/conversations/${c}/messages`, { token: v.token, ip }), 200);
      await admin("DELETE", `/subjects/${encodeURIComponent(v.subjectId)}`, undefined, 200);
      await admin("DELETE", `/subjects/${encodeURIComponent(v.subjectId)}/memories`, undefined, 200);
      const all = JSON.stringify(exporter.getFinishedSpans().map((x) => ({ name: x.name, attributes: x.attributes, events: x.events })));
      expect(all).toContain("/v1/admin/subjects/:subjectId");
      expect(all).not.toContain(v.anonymousId);
      expect(all).not.toContain(c);
    } finally {
      await tracing.shutdown();
    }
    const key = auditSubjectKey(SECRET);
    const ref = subjectRef(key, tenantId, v.subjectId);
    expect(ref).toMatch(/^subject:[A-Za-z0-9_-]{22}$/);
    const entries = await sql<{ action: string }[]>`SELECT action FROM audit_log WHERE target_id = ${ref} ORDER BY id`;
    expect(entries.map((e) => e.action)).toEqual(["subjects.erase", "memories.erase"]);
    // No entry names a visitor in clear.
    expect(JSON.stringify(await sql`SELECT * FROM audit_log`)).not.toMatch(/rotationtest/);
    // Found by the visitor's id, as an erasure request names it.
    const found = await admin("GET", `/audit-log?targetId=${encodeURIComponent(v.subjectId)}`, undefined, 200);
    expect(found.items.map((e: { action: string }) => e.action).sort()).toEqual(["memories.erase", "subjects.erase"]);
    // And by a search for that id, alone or with the id as the target too: under its hashed name, never in clear.
    for (const query of [`q=${encodeURIComponent(v.subjectId)}`, `q=${encodeURIComponent(v.subjectId)}&targetId=${encodeURIComponent(v.subjectId)}`]) {
      const searched = await admin("GET", `/audit-log?${query}`, undefined, 200);
      expect(searched.items.map((e: { action: string }) => e.action).sort(), query).toEqual(["memories.erase", "subjects.erase"]);
      expect(searched.items.every((e: { target: { id: string } }) => e.target.id === ref), query).toBe(true);
      expect(JSON.stringify(searched), query).not.toContain(v.subjectId);
    }
    // Only the exact id finds them.
    expect((await admin("GET", `/audit-log?q=${encodeURIComponent(v.subjectId.slice(0, -1))}`, undefined, 200)).items).toEqual([]);
    // Another organisation searching for the same id finds none of them.
    const otherTenant = await createTenant(sql, "Rotation other");
    const otherKey = generateAdminKey();
    await insertAdminKey(sql, otherTenant, "ci", otherKey.hash, otherKey.prefix);
    const elsewhere = await json(req("GET", `/v1/admin/audit-log?q=${encodeURIComponent(v.subjectId)}`, { token: otherKey.key }), 200);
    expect(elsewhere.items).toEqual([]);
    // The same id in another organisation has another name.
    expect(subjectRef(key, "tnt_other", v.subjectId)).not.toBe(ref);

    // After a rotation of SECRET_KEY, still found by the id while the former key is in SECRET_KEY_PREVIOUS.
    const rotated = async (previous: string, by = "targetId") => {
      const cfg = loadConfig({ SECRET_KEY: `${SECRET}-rotated`, SECRET_KEY_PREVIOUS: previous, DATABASE_URL: DB, LOG_LEVEL: "silent", SERVE_WIDGET: "false", SERVE_CONSOLE: "false" });
      const s2 = createServices(cfg, { sql, log: createLogger("silent"), models: new ModelRegistry({ deployments: [], aliases: { standard: [] } }) });
      try {
        const r = await createApp(s2).request(`/v1/admin/audit-log?${by}=${encodeURIComponent(v.subjectId)}`, { headers: { authorization: `Bearer ${adminKey}` } });
        expect(r.status).toBe(200);
        return ((await r.json()) as { items: { action: string }[] }).items.map((e) => e.action).sort();
      } finally {
        await s2.executor.shutdown(1000);
      }
    };
    expect(await rotated(SECRET)).toEqual(["memories.erase", "subjects.erase"]);
    expect(await rotated(SECRET, "q")).toEqual(["memories.erase", "subjects.erase"]);
    expect(await rotated("")).toEqual([]);
    expect(await rotated("", "q")).toEqual([]);
  });
});
