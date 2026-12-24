/**
 * Alerts to the people who answer requests (1.0.55): who gets them, the computers registered for a sign-in, what a push
 * carries (checked by decrypting it as a browser would, against a push service of the test), the inbox's stream, and a
 * bulk close that leaves out a request a colleague took meanwhile.
 */
import { createECDH, createPublicKey, createDecipheriv, hkdfSync, randomBytes, verify } from "node:crypto";
import { createServer, type IncomingHttpHeaders, type Server } from "node:http";
import type { AddressInfo } from "node:net";
import { Writable } from "node:stream";
import { afterAll, beforeAll, beforeEach, describe, expect, it, vi } from "vitest";
import { generateAdminKey } from "../src/auth/adminKey.js";
import { createLoginCode, createUser, endSession, redeemLoginCode } from "../src/auth/console.js";
import { createCookieSession, findCookieSession } from "../src/auth/cookieSession.js";
import { loadConfig, type Config } from "../src/config.js";
import { createSql, type Sql } from "../src/db/pool.js";
import { migrate } from "../src/db/migrate.js";
import { createTenant, insertAdminKey } from "../src/db/store.js";
import { createApp } from "../src/http/app.js";
import type { Services } from "../src/http/env.js";
import { streamAccess } from "../src/http/streamAccess.js";
import { rotateSecrets, type RotationReport } from "../src/ops/rotateSecrets.js";
import { alertPayload, alertRecipients, alertTopic, deliverOperatorAlert, liveDevices, pushEndpointAllowed, pushKeys, pushSubject, pushToDevices, queueOperatorAlert, rotateAlertSecrets, samePair, sealSubscription, type AlertDeps, type BrowserSubscription } from "../src/inbox/alerts.js";
import { generateVAPIDKeys } from "web-push";
import { JobWorker, type JobRow } from "../src/knowledge/jobs.js";
import { decrypt, deriveKey, encrypt, isCurrent, keyring, sha256 } from "../src/lib/crypto.js";
import { createLogger } from "../src/lib/log.js";
import { streamIds } from "../src/lib/streamIds.js";
import { ModelRegistry } from "../src/models/registry.js";
import type { ChatChunk, ChatModel, ChatRequest } from "../src/models/types.js";
import { createServices } from "../src/services.js";
import { putJobBack } from "./fixtures/finishedJob.js";

const DB = process.env.TEST_DATABASE_URL;
const ORIGIN = "https://shop.example";
const SECRET_KEY = "test-secret-key-0123456789abcdefghijkl";

describe("operator alerts: where they may go and what they say", () => {
  const prod = { NODE_ENV: "production", WEB_PUSH_HOSTS: ["push.example.org", "relay.example.org:8443"] } as Pick<Config, "NODE_ENV" | "WEB_PUSH_HOSTS">;

  it("sends in production only by https to a browser's push service or a listed host", () => {
    for (const ok of [
      "https://fcm.googleapis.com/fcm/send/abc:def",
      "https://wns2-par02p.notify.windows.com/w/?token=abc",
      "https://updates.push.services.mozilla.com/wpush/v2/abc",
      "https://web.push.apple.com/QAbc",
      "https://push.example.org/x",
      "https://relay.example.org:8443/x",
    ])
      expect(pushEndpointAllowed(ok, prod), ok).toBe(true);
    for (const no of [
      "http://fcm.googleapis.com/fcm/send/abc",
      "https://fcm.googleapis.com:8443/fcm/send/abc",
      "https://user:pw@fcm.googleapis.com/fcm/send/abc",
      "https://notify.windows.com.evil.example/w/",
      "https://evilnotify.windows.com/w/",
      "https://push.apple.com.example.net/",
      "https://169.254.169.254/latest/meta-data",
      "https://relay.example.org/x",
      "not an address",
    ])
      expect(pushEndpointAllowed(no, prod), no).toBe(false);
    // Outside production any http(s) address (a local push service in tests).
    expect(pushEndpointAllowed("http://127.0.0.1:9/x", { NODE_ENV: "test", WEB_PUSH_HOSTS: [] })).toBe(true);
    expect(pushEndpointAllowed("file:///etc/passwd", { NODE_ENV: "test", WEB_PUSH_HOSTS: [] })).toBe(false);
  });

  it("says what came and where, never what the visitor wrote", () => {
    expect(alertPayload("request", "it", "Sportello online", "conv_1")).toEqual({ v: 1, kind: "request", title: "Nuova richiesta", body: "Sportello online", conversationId: "conv_1", view: "waiting" });
    expect(alertPayload("message", "en", "Shop", "conv_2")).toEqual({ v: 1, kind: "message", title: "New message in a request", body: "Shop", conversationId: "conv_2", view: "mine" });
    expect(alertPayload("request", "zh", "Shop", "c").title).toBe("新的请求");
    // The number people say to each other, as each language writes it.
    expect((["it", "en", "zh"] as const).map((l) => alertPayload("request", l, "Shop", "c", undefined, 128).body)).toEqual(["n. 128 · Shop", "#128 · Shop", "#128 · Shop"]);
    expect(alertPayload("test", "it", "ignored").conversationId).toBe("");
  });

  it("names who runs the server: the setting, else its https address, else the mail sender", () => {
    const base = { WEB_PUSH: true, WEB_PUSH_PUBLIC_KEY: undefined, WEB_PUSH_PRIVATE_KEY: undefined, WEB_PUSH_SUBJECT: undefined, MAIL_FROM: undefined } as const;
    expect(pushSubject({ ...base, PUBLIC_BASE_URL: "https://assist.example.org/base" })).toBe("https://assist.example.org");
    expect(pushSubject({ ...base, PUBLIC_BASE_URL: "HTTPS://Assist.example.org" })).toBe("https://assist.example.org");
    expect(pushSubject({ ...base, PUBLIC_BASE_URL: "http://localhost:8787", MAIL_FROM: "Console <no-reply@example.org>" })).toBe("mailto:no-reply@example.org");
    expect(pushSubject({ ...base, PUBLIC_BASE_URL: "http://localhost:8787", WEB_PUSH_SUBJECT: "mailto:ops@example.org" })).toBe("mailto:ops@example.org");
  });

  it("refuses half a key pair", async () => {
    expect(() => loadConfig({ SECRET_KEY, DATABASE_URL: "postgres://x/y", WEB_PUSH_PUBLIC_KEY: "B".repeat(87) })).toThrow(/WEB_PUSH_PUBLIC_KEY and WEB_PUSH_PRIVATE_KEY together/);
  });

  it("sends no push with a set pair whose halves do not match, and says so once without the keys", async () => {
    const one = generateVAPIDKeys();
    const two = generateVAPIDKeys();
    expect(samePair(one.publicKey, one.privateKey)).toBe(true);
    expect(samePair(one.publicKey, two.privateKey)).toBe(false);
    const said: string[] = [];
    const deps = { sql: null as never, key: Buffer.alloc(32), log: { warn: (_o: object, m: string) => void said.push(m) } };
    const cfg = (pub: string, priv: string) => ({ WEB_PUSH: true, WEB_PUSH_PUBLIC_KEY: pub, WEB_PUSH_PRIVATE_KEY: priv, WEB_PUSH_SUBJECT: "mailto:ops@example.org", MAIL_FROM: undefined, PUBLIC_BASE_URL: "https://assist.example.org" });
    expect(await pushKeys({ ...deps, cfg: cfg(one.publicKey, one.privateKey) })).toMatchObject({ publicKey: one.publicKey });
    expect(await pushKeys({ ...deps, cfg: cfg(one.publicKey, two.privateKey) })).toBeNull();
    expect(await pushKeys({ ...deps, cfg: cfg(one.publicKey, two.privateKey) })).toBeNull();
    expect(said).toHaveLength(1);
    expect(said.join()).not.toContain(two.privateKey);
  });
});

class QuietModel implements ChatModel {
  readonly id = "q";
  readonly provider = "test";
  readonly model = "q";
  available() {
    return true;
  }
  async *stream(req: ChatRequest): AsyncIterable<ChatChunk> {
    yield { type: "text", text: `AI: ${req.question}` };
    yield { type: "usage", inputTokens: 1, outputTokens: 1 };
  }
}

/** A browser's side of a subscription: its key pair and auth secret, and how it decrypts a push (RFC 8291, aes128gcm). */
function browser(endpoint: string) {
  const ecdh = createECDH("prime256v1");
  ecdh.generateKeys();
  const auth = randomBytes(16);
  const subscription = { endpoint, keys: { p256dh: ecdh.getPublicKey().toString("base64url"), auth: auth.toString("base64url") } };
  const open = (body: Buffer): unknown => {
    const salt = body.subarray(0, 16);
    const idlen = body[20]!;
    const serverKey = body.subarray(21, 21 + idlen);
    const record = body.subarray(21 + idlen);
    const shared = ecdh.computeSecret(serverKey);
    const info = Buffer.concat([Buffer.from("WebPush: info\0"), ecdh.getPublicKey(), serverKey]);
    const ikm = Buffer.from(hkdfSync("sha256", shared, auth, info, 32));
    const cek = Buffer.from(hkdfSync("sha256", ikm, salt, Buffer.from("Content-Encoding: aes128gcm\0"), 16));
    const nonce = Buffer.from(hkdfSync("sha256", ikm, salt, Buffer.from("Content-Encoding: nonce\0"), 12));
    const d = createDecipheriv("aes-128-gcm", cek, nonce);
    d.setAuthTag(record.subarray(record.length - 16));
    const plain = Buffer.concat([d.update(record.subarray(0, record.length - 16)), d.final()]);
    let end = plain.length - 1;
    while (end >= 0 && plain[end] === 0) end--;
    expect(plain[end], "the last record's delimiter").toBe(2);
    return JSON.parse(plain.subarray(0, end).toString("utf8"));
  };
  return { subscription, open };
}

/** Checks the VAPID header (RFC 8292): a JWT signed by the server's key, for the push service's origin. */
function checkVapid(header: string | undefined, publicKey: string, audience: string, subject: string) {
  const m = /^vapid t=([^,]+),\s*k=(.+)$/.exec(header ?? "");
  expect(m, header).not.toBeNull();
  expect(m![2]).toBe(publicKey);
  const [h, p, sig] = m![1]!.split(".");
  const point = Buffer.from(publicKey, "base64url");
  const key = createPublicKey({ key: { kty: "EC", crv: "P-256", x: point.subarray(1, 33).toString("base64url"), y: point.subarray(33).toString("base64url") }, format: "jwk" });
  expect(verify("sha256", Buffer.from(`${h}.${p}`), { key, dsaEncoding: "ieee-p1363" }, Buffer.from(sig!, "base64url"))).toBe(true);
  const claims = JSON.parse(Buffer.from(p!, "base64url").toString("utf8"));
  expect(claims).toMatchObject({ aud: audience, sub: subject });
}

describe.skipIf(!DB)("operator alerts (postgres)", () => {
  let sql: Sql;
  let s: Services;
  let app: ReturnType<typeof createApp>;
  let deps: AlertDeps;
  let adminKey: string;
  let tenantId: string;
  let widgetId: string;
  let otherWidget: string;
  let pushService: Server;
  let pushUrl: string;
  const logged: string[] = [];
  /** What the push service of the test received, and the status it answers next. */
  const received: { path: string; headers: IncomingHttpHeaders; body: Buffer }[] = [];
  let answer = 201;
  /** The seconds it asks to be left alone with that answer (Retry-After). */
  let retryAfter: number | null = null;
  /** The ids the streams send for an event, and a position (lib/streamIds.ts). */
  const ids = streamIds(SECRET_KEY);
  const tok = (n: number) => ids.event(tenantId, n);

  const req = (method: string, path: string, opts: { token?: string; body?: unknown; headers?: Record<string, string> } = {}) =>
    app.request(path, {
      method,
      headers: {
        origin: ORIGIN,
        ...(opts.token ? { authorization: `Bearer ${opts.token}` } : {}),
        ...(opts.body !== undefined ? { "content-type": "application/json" } : {}),
        ...opts.headers,
      },
      body: opts.body !== undefined ? JSON.stringify(opts.body) : undefined,
    });
  const json = async (res: Response | Promise<Response>, status?: number) => {
    const r = await res;
    const text = await r.text();
    if (status !== undefined) expect(r.status, text).toBe(status);
    return text ? JSON.parse(text) : null;
  };
  const admin = (method: string, path: string, body?: unknown) => json(req(method, `/v1/admin${path}`, { token: adminKey, body }));
  const person = async (email: string, role: "agent" | "editor" | "owner", widgetScope: string[] | null = null, tenant = tenantId) => {
    const user = await createUser(sql, tenant, { email, name: email.split("@")[0]!, role, widgetScope });
    const session = await redeemLoginCode(sql, await createLoginCode(sql, user!.id), 1, { ip: null, userAgent: null });
    return { id: user!.id, token: session!.token };
  };
  /** A visitor's conversation on `widget` that asks for a person. */
  const request = async (widget = widgetId, text = "Il mio codice fiscale è RSSMRA80A01H501U, chi mi aiuta?") => {
    const t = (await json(req("POST", "/v1/sessions", { body: { widgetId: widget, anonymousId: `alerts-${Math.random().toString(36).slice(2)}-abcdefghij` } }), 201)).token;
    const c = (await json(req("POST", "/v1/conversations", { token: t, body: {} }), 201)).id as string;
    await json(req("POST", `/v1/conversations/${c}/handoff`, { token: t, body: { reason: text } }), 200);
    return { token: t, id: c };
  };
  /** Runs the alert jobs queued so far, as the worker would. */
  const runAlerts = async () => {
    const jobs = await sql<{ id: string; tenant_id: string; payload: Record<string, unknown> }[]>`
      DELETE FROM jobs WHERE type = 'operator_alert' RETURNING id, tenant_id, payload`;
    let sent = 0;
    for (const j of jobs) sent += await deliverOperatorAlert(deps, j);
    return sent;
  };
  /** A release from the console, with what it read. */
  const releaseAs = async (token: string, id: string, resolve: boolean) =>
    json(req("POST", `/v1/admin/conversations/${id}/release`, { token, body: { resolve, ifAssignment: (await admin("GET", `/conversations/${id}`)).assignment } }), 200);
  const numberOf = async (id: string) => (await admin("GET", `/conversations/${id}`)).requestNumber as number;
  const register = (token: string, subscription: unknown, language = "it") => json(req("PUT", "/v1/admin/me/alerts/device", { token, body: { subscription, language } }), 200);

  beforeAll(async () => {
    pushService = createServer((r, res) => {
      const chunks: Buffer[] = [];
      r.on("data", (c: Buffer) => chunks.push(c));
      r.on("end", () => {
        received.push({ path: r.url ?? "", headers: r.headers, body: Buffer.concat(chunks) });
        if (r.url?.startsWith("/elsewhere/")) return res.writeHead(307, { location: "/followed" }).end();
        res.writeHead(answer, retryAfter === null ? {} : { "retry-after": String(retryAfter) }).end();
      });
    });
    await new Promise<void>((ok) => pushService.listen(0, "127.0.0.1", ok));
    pushUrl = `http://127.0.0.1:${(pushService.address() as AddressInfo).port}`;

    sql = createSql(DB!, 5);
    await sql.unsafe("DROP SCHEMA IF EXISTS public CASCADE; CREATE SCHEMA public;");
    await migrate(sql);
    // The fake push service listens on this machine: a private address, allowed here as a setting allows it.
    const cfg = loadConfig({ SECRET_KEY, DATABASE_URL: DB, LOG_LEVEL: "silent", SERVE_WIDGET: "false", SERVE_CONSOLE: "false", PUBLIC_BASE_URL: "https://assist.example.org", OUTBOUND_ALLOW_PRIVATE_NETWORKS: "true" });
    const models = new ModelRegistry({ deployments: [], aliases: { standard: [] } });
    models.register(new QuietModel(), ["standard"]);
    const log = createLogger("warn", new Writable({ write: (chunk, _e, done) => (logged.push(String(chunk)), done()) }));
    s = createServices(cfg, { sql, log, models });
    await s.bus.listen();
    app = createApp(s);
    deps = { sql, log, cfg, key: s.secretsKey };
    // As the server does at start-up (main.ts): the pair is made there, never by a read.
    await pushKeys(deps, { make: true });
    tenantId = await createTenant(sql, "Alerts");
    const k = generateAdminKey();
    await insertAdminKey(sql, tenantId, "bridge", k.hash, k.prefix);
    adminKey = k.key;
    const a = await admin("POST", "/assistants", { name: "Help", handoff: { enabled: true, message: "A person will join.", url: null, label: null }, followUps: false, queryRewrite: false });
    widgetId = (await admin("POST", "/widgets", { assistantId: a.id, name: "Shop", allowedOrigins: [ORIGIN] })).widget.id;
    otherWidget = (await admin("POST", "/widgets", { assistantId: a.id, name: "Other site", allowedOrigins: [ORIGIN] })).widget.id;
    await admin("PUT", "/saved-replies/greeting", { enabled: false });
  });

  // Each test registers its own computers.
  beforeEach(async () => {
    if (!sql) return;
    await sql`DELETE FROM operator_push_devices`;
    // One visitor's address asks for a person in every test.
    await sql`DELETE FROM rate_limits`;
  });

  afterAll(async () => {
    pushService?.close();
    if (!sql) return;
    try {
      await s?.executor.shutdown(1000);
    } finally {
      await sql.end({ timeout: 5 });
    }
  });

  it("goes to everyone who may answer a request nobody handles, and to the one person handling it", async () => {
    const anna = await person("anna@shop.example", "agent");
    const bruno = await person("bruno@shop.example", "agent", [otherWidget]);
    const carla = await person("carla@shop.example", "agent", [widgetId]);
    const edo = await person("edo@shop.example", "editor");
    const owner = await person("olga@shop.example", "owner", [otherWidget]);
    const gone = await person("gino@shop.example", "agent");
    await sql`UPDATE console_users SET disabled = true WHERE id = ${gone.id}`;
    const elsewhere = await createTenant(sql, "Elsewhere");
    await person("anna@elsewhere.example", "agent", null, elsewhere);
    const conv = { id: "c", tenant_id: tenantId, widget_id: widgetId, mode: "assistant", assignee_id: null };
    // Bruno works on another site; Edo cannot answer; Gino is disabled; an owner's site limit does not apply (scopable).
    expect((await alertRecipients(sql, conv)).sort()).toEqual([anna.id, carla.id, owner.id].sort());
    expect(await alertRecipients(sql, { ...conv, widget_id: otherWidget })).toEqual(expect.arrayContaining([anna.id, bruno.id, owner.id]));
    expect(await alertRecipients(sql, { ...conv, mode: "human", assignee_id: carla.id })).toEqual([carla.id]);
    expect(await alertRecipients(sql, { ...conv, mode: "human", assignee_id: edo.id })).toEqual([]);
    // Handled by an API key (a helpdesk bridge): nobody here.
    expect(await alertRecipients(sql, { ...conv, mode: "human", assignee_id: null })).toEqual([]);
    await sql`DELETE FROM console_users WHERE tenant_id = ${tenantId}`;
  });

  it("registers one computer once when its tabs, or two sign-ins in it, register at the same time", async () => {
    const anna = await person("anna23@shop.example", "agent");
    const bruno = await person("bruno23@shop.example", "agent");
    const b = browser(`${pushUrl}/send/same23`);
    const put = (token: string, sub = b.subscription) => req("PUT", "/v1/admin/me/alerts/device", { token, body: { subscription: sub, language: "it" } });
    const rows = (sub = b.subscription) => sql<{ id: string; user_id: string }[]>`SELECT id, user_id FROM operator_push_devices WHERE endpoint_hash = ${sha256(sub.endpoint)}`;
    // Anna's tabs, restored together, each register the browser's one subscription.
    expect((await Promise.all(Array.from({ length: 6 }, () => put(anna.token)))).map((r) => r.status)).toEqual(Array(6).fill(200));
    const [first, ...more] = await rows();
    expect([first?.user_id, more.length]).toEqual([anna.id, 0]);
    // Once more from one of them: the same registration, not a new one.
    await register(anna.token, b.subscription);
    expect((await rows()).map((r) => r.id)).toEqual([first!.id]);
    // The browser made a new subscription between two of those tabs: each registers another address for the one sign-in.
    const several = Array.from({ length: 6 }, (_, i) => browser(`${pushUrl}/send/several23-${i}`).subscription);
    expect((await Promise.all(several.map((sub) => put(anna.token, sub)))).map((r) => r.status)).toEqual(Array(6).fill(200));
    expect(await sql`SELECT id FROM operator_push_devices WHERE user_id = ${anna.id}`).toHaveLength(1);
    // People signed in to one browser (a tab each) turn alerts on at once: no error, one of them has the computer.
    const shared = browser(`${pushUrl}/send/shared23`).subscription;
    const people = [anna, bruno, await person("carla23@shop.example", "agent"), await person("dario23@shop.example", "agent")];
    expect((await Promise.all(people.map((x) => put(x.token, shared)))).map((r) => r.status)).toEqual([200, 200, 200, 200]);
    expect(await rows(shared)).toHaveLength(1);
  });

  it("answers that the sign-in ended when it did while its computer was registering, not with an error of the server", async () => {
    const anna = await person("anna54@shop.example", "agent");
    // Another tab signs out, and commits only once this tab's registration waits for the sign-in's row.
    let commit!: () => void;
    const held = new Promise<void>((ok) => (commit = ok));
    let locked!: () => void;
    const ready = new Promise<void>((ok) => (locked = ok));
    const out = sql.begin(async (tx) => {
      await tx`DELETE FROM console_sessions WHERE user_id = ${anna.id}`;
      locked();
      await held;
    });
    await ready;
    const putting = req("PUT", "/v1/admin/me/alerts/device", { token: anna.token, body: { subscription: browser(`${pushUrl}/send/anna24`).subscription } });
    await expect.poll(async () => (await sql`SELECT 1 FROM pg_stat_activity WHERE datname = current_database() AND wait_event_type = 'Lock'`).length, { timeout: 5000 }).toBeGreaterThan(0);
    commit();
    await out;
    expect((await putting).status).toBe(401);
    expect(await sql`SELECT 1 FROM operator_push_devices WHERE user_id = ${anna.id}`).toHaveLength(0);
  });

  it("registers a computer for a person who answers, with this sign-in only, and keeps its address encrypted", async () => {
    const anna = await person("anna2@shop.example", "agent");
    const edo = await person("edo2@shop.example", "editor");
    const state = await json(req("GET", "/v1/admin/me/alerts", { token: anna.token }), 200);
    expect(state).toMatchObject({ push: true, device: false, answers: true });
    expect(state.publicKey).toMatch(/^[A-Za-z0-9_-]{87}$/);
    expect(await json(req("GET", "/v1/admin/me/alerts", { token: edo.token }), 200)).toMatchObject({ answers: false, publicKey: null });
    // Not for those who do not answer, nor for API keys.
    const b = browser(`${pushUrl}/send/anna`);
    // Refused for the role before the request is read, as every route a role may not call.
    expect((await json(req("PUT", "/v1/admin/me/alerts/device", { token: edo.token, body: { subscription: b.subscription } }), 403)).error.details).toMatchObject({ permission: "conversations:reply", role: "editor" });
    expect((await json(req("PUT", "/v1/admin/me/alerts/device", { token: edo.token, body: {} }), 403)).error.details).toMatchObject({ role: "editor" });
    expect((await json(req("PUT", "/v1/admin/me/alerts/device", { token: adminKey, body: { subscription: b.subscription } }), 403)).error.details.reason).toBe("console_user_only");
    expect(await register(anna.token, b.subscription)).toMatchObject({ device: true });
    const [row] = await sql<{ subscription: string; language: string }[]>`SELECT subscription, language FROM operator_push_devices WHERE user_id = ${anna.id}`;
    expect(row!.language).toBe("it");
    expect(row!.subscription).not.toContain("127.0.0.1");
    expect(row!.subscription).not.toContain(b.subscription.keys.auth);
    // The pair's private half is kept encrypted, and never written to the log.
    const [kept] = await sql<{ value: { publicKey: string; privateKey: string } }[]>`SELECT value FROM instance_settings WHERE key = 'web-push'`;
    expect(kept!.value.publicKey).toBe(state.publicKey);
    expect(kept!.value.privateKey).toMatch(/^v1\./);
    const keys = await pushKeys(deps);
    expect(kept!.value.privateKey).not.toContain(keys!.privateKey);
    expect(logged.join("")).not.toContain(keys!.privateKey);
    // A second sign-in of the same browser takes it over; signing out forgets it.
    const again = await redeemLoginCode(sql, await createLoginCode(sql, anna.id), 1, { ip: null, userAgent: null });
    await register(again!.token, b.subscription);
    expect(await json(req("GET", "/v1/admin/me/alerts", { token: anna.token }), 200)).toMatchObject({ device: false });
    expect((await sql`SELECT 1 FROM operator_push_devices WHERE user_id = ${anna.id}`).length).toBe(1);
    await endSession(sql, again!.token);
    expect((await sql`SELECT 1 FROM operator_push_devices WHERE user_id = ${anna.id}`).length).toBe(0);
    // Turned off by the person.
    await register(anna.token, b.subscription);
    expect(await json(req("DELETE", "/v1/admin/me/alerts/device", { token: anna.token }), 200)).toMatchObject({ device: false });
  });

  it("refuses an address that is not a browser's push service, in production", async () => {
    const anna = await person("anna3@shop.example", "agent");
    const prodApp = createApp({ ...s, cfg: { ...s.cfg, NODE_ENV: "production" } });
    const res = await prodApp.request("/v1/admin/me/alerts/device", {
      method: "PUT",
      headers: { origin: ORIGIN, authorization: `Bearer ${anna.token}`, "content-type": "application/json" },
      body: JSON.stringify({ subscription: browser("https://169.254.169.254/latest/meta-data").subscription }),
    });
    expect(res.status).toBe(400);
    expect((await res.json()).error.details.reason).toBe("push_service");
  });

  it("refuses keys no push can be encrypted with, and one registered before costs nobody else the alert", async () => {
    const anna = await person("anna31@shop.example", "agent");
    const good = browser(`${pushUrl}/send/anna31`).subscription;
    const point = Buffer.from(good.keys.p256dh, "base64url");
    point[40]! ^= 1;
    const offCurve = point.toString("base64url");
    const put = (keys: BrowserSubscription["keys"]) => json(req("PUT", "/v1/admin/me/alerts/device", { token: anna.token, body: { subscription: { ...good, keys } } }), 400);
    expect((await put({ ...good.keys, p256dh: offCurve })).error.details.reason).toBe("push_keys");
    expect((await put({ ...good.keys, p256dh: "A".repeat(87) })).error.details.reason).toBe("push_keys");
    expect((await put({ ...good.keys, auth: randomBytes(17).toString("base64url") })).error.details.reason).toBe("push_keys");
    expect(await sql`SELECT 1 FROM operator_push_devices WHERE user_id = ${anna.id}`).toHaveLength(0);

    // Eight of one person, registered by a server that took them, all before a colleague's, at the same push service.
    const keys = (await pushKeys(deps))!;
    const bruno = await person("bruno31@shop.example", "agent");
    for (let i = 0; i < 8; i++) {
      const { token } = (await redeemLoginCode(sql, await createLoginCode(sql, bruno.id), 1, { ip: null, userAgent: null }))!;
      const bad = { endpoint: `${pushUrl}/send/bruno31-${i}`, keys: { p256dh: offCurve, auth: good.keys.auth } };
      await sql`INSERT INTO operator_push_devices (id, tenant_id, user_id, session_hash, endpoint_hash, subscription, language)
        VALUES (${`opd_0000000000bad${i}`}, ${tenantId}, ${bruno.id}, ${sha256(token)}, ${sha256(bad.endpoint)}, ${sealSubscription(deps.key, bad, keys)}, 'it')`;
    }
    await register(anna.token, good);
    received.length = 0;
    const r = await request();
    expect(await runAlerts()).toBe(1);
    expect(received.map((x) => x.path)).toEqual(["/send/anna31"]);
    // Nothing can ever reach them: forgotten.
    expect(await sql`SELECT 1 FROM operator_push_devices WHERE user_id = ${bruno.id}`).toHaveLength(0);
    await json(req("POST", `/v1/admin/conversations/${r.id}/release`, { token: adminKey, body: { resolve: true } }), 200);
  });

  it("neither addresses that fail at once nor others that answer nothing make a push service count as silent for a colleague", async () => {
    const keys = (await pushKeys(deps))!;
    const at = (host: string, n: number) =>
      Array.from({ length: n }, (_, i) => ({ id: `opd_${host}_${i}`, subscription: sealSubscription(deps.key, browser(`https://${host}/${i}`).subscription, keys), language: "it" }));
    const to: string[] = [];
    const send: NonNullable<AlertDeps["send"]> = async (sub) => {
      const { hostname, pathname } = new URL(sub.endpoint);
      to.push(hostname);
      // The first eight fail at once; an address of the same browser's service that does not exist answers nothing.
      return hostname.startsWith("none") ? 0 : hostname.startsWith("mixed") && Number(pathname.slice(1)) < 8 ? -1 : 201;
    };
    const devices = [...at("none.notify.windows.com", 8), ...at("mixed.push.example", 9), ...at("par02.notify.windows.com", 1)];
    expect(await pushToDevices({ ...deps, send, services: new Map() }, keys, devices, (l) => alertPayload("test", l, ""))).toBe(2);
    expect(to.filter((h) => h === "par02.notify.windows.com")).toHaveLength(1);
    // For real: eight addresses at the good service that lead elsewhere, which is not followed.
    const local = Array.from({ length: 9 }, (_, i) => ({ id: `opd_led_${i}`, subscription: sealSubscription(deps.key, browser(`${pushUrl}/${i < 8 ? "elsewhere" : "send"}/${i}`).subscription, keys), language: "it" }));
    received.length = 0;
    expect(await pushToDevices({ ...deps, services: new Map() }, keys, local, (l) => alertPayload("test", l, ""))).toBe(1);
    expect(received.map((x) => x.path).sort()).toEqual([...Array.from({ length: 8 }, (_, i) => `/elsewhere/${i}`), "/send/8"]);
    // Nor is one sent to without end while it answers nothing: with so many waiting for it, the next wait for their turn.
    const full = new Map([["mixed.push.example", { usedAt: 0, slowUntil: 0, waiting: 64, resting: new Map<string, number>(), failed: new Map<string, number>() }]]);
    to.length = 0;
    expect(await pushToDevices({ ...deps, send, services: full, alertTimeMs: 300 }, keys, at("mixed.push.example", 9), (l) => alertPayload("test", l, ""))).toBe(0);
    expect(to).toEqual([]);
  });

  it("pushes a new request to the computers of those who may answer it, encrypted, signed and without the visitor's words", async () => {
    const anna = await person("anna4@shop.example", "agent");
    const bruno = await person("bruno4@shop.example", "agent", [otherWidget]);
    const a = browser(`${pushUrl}/send/anna4`);
    const b = browser(`${pushUrl}/send/bruno4`);
    await register(anna.token, a.subscription, "it");
    await register(bruno.token, b.subscription, "en");
    received.length = 0;
    const r = await request();
    expect(await runAlerts()).toBe(1);
    expect(received.map((x) => x.path)).toEqual(["/send/anna4"]);
    const push = received[0]!;
    expect(push.headers["content-encoding"]).toBe("aes128gcm");
    expect(Number(push.headers.ttl)).toBeLessThanOrEqual(300);
    expect(push.headers.urgency).toBe("high");
    const keys = (await pushKeys(deps))!;
    checkVapid(push.headers.authorization, keys.publicKey, pushUrl, "https://assist.example.org");
    // The push service sees no text: the body is ciphertext.
    expect(push.body.toString("latin1")).not.toContain("Nuova");
    expect(push.body.toString("latin1")).not.toContain(r.id);
    // One alert per request at a time, by a tag that names neither the request nor the same one on another computer.
    const topic = String(push.headers.topic);
    expect(topic).toMatch(/^[A-Za-z0-9_-]{32}$/);
    expect(topic).not.toContain(r.id.replace(/^conv_/, "").slice(0, 8));
    expect(alertTopic(a.subscription, r.id)).toBe(topic);
    expect(alertTopic(b.subscription, r.id)).not.toBe(topic);
    const payload = a.open(push.body);
    // What it is about and whose it is, as the console's tabs name them from the same request and sign-in.
    const { assignment, handoffNotifiedAt } = await admin("GET", `/conversations/${r.id}`);
    const me = await json(req("GET", "/v1/admin/me", { token: anna.token }), 200);
    const event = `request:${r.id}::${assignment}:${new Date(handoffNotifiedAt).toISOString()}`;
    expect(payload).toEqual({ v: 1, kind: "request", title: "Nuova richiesta", body: `n. ${await numberOf(r.id)} · Shop`, conversationId: r.id, view: "waiting", event, who: `${me.tenantId}:${me.id}` });
    expect(JSON.stringify(payload)).not.toContain("RSSMRA80A01H501U");

    // Taken before the alert went: nobody is told.
    received.length = 0;
    const taken = await request();
    await json(req("POST", `/v1/admin/conversations/${taken.id}/assign`, { token: anna.token, body: {} }), 200);
    expect(await runAlerts()).toBe(0);
    expect(received).toEqual([]);

    // A visitor's message in a request Anna handles: to Anna only, as «New message in a request».
    await json(req("POST", `/v1/conversations/${taken.id}/messages`, { token: taken.token, body: { content: "Sono ancora qui, il mio IBAN è IT60X0542811101000000123456" } }), 201);
    expect(await runAlerts()).toBe(1);
    const message = a.open(received[0]!.body) as { kind: string; title: string; body: string; view: string };
    expect(received[0]!.headers.topic).toBe(alertTopic(a.subscription, taken.id));
    expect(received[0]!.headers.topic).not.toBe(topic);
    const [said] = await sql<{ id: string }[]>`SELECT id FROM messages WHERE conversation_id = ${taken.id} AND role = 'user' ORDER BY created_at DESC LIMIT 1`;
    expect(message).toMatchObject({ kind: "message", title: "Nuovo messaggio in una richiesta", body: `n. ${await numberOf(taken.id)} · Shop`, view: "mine", event: `message:${said!.id}` });
    expect(JSON.stringify(message)).not.toContain("IBAN");
    // Several messages in a row: one alert per request for a while.
    await json(req("POST", `/v1/conversations/${taken.id}/messages`, { token: taken.token, body: { content: "Pronto?" } }), 201);
    expect(await runAlerts()).toBe(0);

    // An alert left in the queue longer than a few minutes is dropped.
    received.length = 0;
    const late = await request();
    await sql`UPDATE jobs SET payload = jsonb_set(payload, '{at}', to_jsonb(${new Date(Date.now() - 10 * 60_000).toISOString()}::text)) WHERE type = 'operator_alert'`;
    expect(await runAlerts()).toBe(0);
    await json(req("POST", `/v1/admin/conversations/${late.id}/release`, { token: adminKey, body: { resolve: true } }), 200);
    await json(req("POST", `/v1/admin/conversations/${taken.id}/release`, { token: adminKey, body: { resolve: true } }), 200);
    await json(req("POST", `/v1/admin/conversations/${r.id}/release`, { token: adminKey, body: { resolve: true } }), 200);
  });

  it("tells the others when a request is handed back to the waiting list, not whoever handed it back, and only while it is still so", async () => {
    const anna = await person("anna17@shop.example", "agent");
    const bruno = await person("bruno17@shop.example", "agent");
    await register(anna.token, browser(`${pushUrl}/send/anna17`).subscription);
    const b = browser(`${pushUrl}/send/bruno17`);
    await register(bruno.token, b.subscription);
    const r = await request();
    await json(req("POST", `/v1/admin/conversations/${r.id}/assign`, { token: anna.token, body: {} }), 200);
    await runAlerts();
    received.length = 0;
    // Anna hands it back for someone else: it is in the Inbox's waiting list again, while the visitor talks to the assistant.
    await releaseAs(anna.token, r.id, false);
    expect((await admin("GET", `/conversations?handoff=waiting`)).items.map((c: { id: string }) => c.id)).toContain(r.id);
    expect(await runAlerts()).toBe(1);
    expect(received.map((x) => x.path)).toEqual(["/send/bruno17"]);
    expect(b.open(received[0]!.body)).toMatchObject({ kind: "request", title: "Nuova richiesta", conversationId: r.id, view: "waiting" });
    // Handed back, then taken and handed back again before the first alert went: one alert, for the list as it is now.
    await json(req("POST", `/v1/admin/conversations/${r.id}/assign`, { token: anna.token, body: {} }), 200);
    await releaseAs(anna.token, r.id, false);
    await json(req("POST", `/v1/admin/conversations/${r.id}/assign`, { token: bruno.token, body: {} }), 200);
    await releaseAs(bruno.token, r.id, false);
    received.length = 0;
    expect(await runAlerts()).toBe(1);
    expect(received.map((x) => x.path)).toEqual(["/send/anna17"]);
    // Closed rather than handed back: nobody is told.
    await json(req("POST", `/v1/admin/conversations/${r.id}/assign`, { token: anna.token, body: {} }), 200);
    await releaseAs(anna.token, r.id, true);
    received.length = 0;
    expect(await runAlerts()).toBe(0);
  });

  it("reads again who may get an alert before each batch of computers, while slow push services answer", async () => {
    const people = [];
    for (let i = 0; i < 10; i++) {
      const p = await person(`p${i}x18@shop.example`, "agent");
      await register(p.token, browser(`${pushUrl}/send/p${i}x18`).subscription);
      people.push(p);
    }
    const r = await request();
    const jobs = await sql<{ id: string; tenant_id: string; payload: Record<string, unknown> }[]>`
      DELETE FROM jobs WHERE type = 'operator_alert' RETURNING id, tenant_id, payload`;
    expect(jobs.length).toBe(1);
    const to: string[] = [];
    let first = true;
    // While the first computers' push services answer, the ninth person is disabled and the tenth signs out.
    const send: NonNullable<AlertDeps["send"]> = async (sub) => {
      to.push(new URL(sub.endpoint).pathname);
      if (first) {
        first = false;
        await sql`UPDATE console_users SET disabled = true WHERE id = ${people[8]!.id}`;
        await endSession(sql, people[9]!.token);
      }
      return 201;
    };
    expect(await deliverOperatorAlert({ ...deps, send }, jobs[0]!)).toBe(8);
    expect(to.sort()).toEqual(people.slice(0, 8).map((_, i) => `/send/p${i}x18`).sort());
    await json(req("POST", `/v1/admin/conversations/${r.id}/release`, { token: adminKey, body: { resolve: true } }), 200);
  });

  it("a push service that does not answer holds back neither the other services' computers nor the next alert", async () => {
    const keys = (await pushKeys(deps))!;
    const at = (service: string, n: number) =>
      Array.from({ length: n }, (_, i) => ({ id: `opd_${service}_${i}`, subscription: sealSubscription(deps.key, browser(`http://${service}.example:81/${i}`).subscription, keys), language: "it" }));
    const [mixed, many] = [[...at("slow", 40), ...at("good", 20)], at("slow", 400)];
    const to: string[] = [];
    // «Slow», listed first and with more computers than a batch, answers nothing, and gives up only once the other
    // service's computers have all been sent to: were they waiting for it, it would give up on them after 8 seconds.
    let reached!: () => void;
    const others = new Promise<void>((ok) => (reached = ok));
    const waited: boolean[] = [];
    const send: NonNullable<AlertDeps["send"]> = async (sub) => {
      const host = new URL(sub.endpoint).hostname.split(".")[0]!;
      to.push(host);
      if (host !== "slow") {
        if (to.filter((h) => h === "good").length === 20) reached();
        return 201;
      }
      waited.push(await Promise.race([others.then(() => false), new Promise<boolean>((r) => setTimeout(() => r(true), 8000))]));
      return 0;
    };
    expect(await pushToDevices({ ...deps, send }, keys, mixed, (l) => alertPayload("test", l, ""))).toBe(20);
    expect(waited).not.toContain(true);
    // Of the service that does not answer, one batch, and not the 32 after it (5 s each batch in earnest).
    expect(to.filter((h) => h === "slow")).toHaveLength(8);
    expect(logged.join("")).toMatch(/"computers":32.*did not answer in time/);

    // One that answers now and then, a second each time: nothing starts once the alert's time (3 s here) is over, so
    // three batches at most of the 50, and each send is given only the time that is left.
    const started = Date.now();
    const given: { ms: number; after: number }[] = [];
    const crawling: NonNullable<AlertDeps["send"]> = async (_sub, _payload, _keys, timeoutMs) => {
      const n = given.push({ ms: timeoutMs, after: Date.now() - started });
      await new Promise((r) => setTimeout(r, 1000));
      return n % 8 === 1 ? 503 : 0;
    };
    expect(await pushToDevices({ ...deps, send: crawling, alertTimeMs: 3000 }, keys, many, (l) => alertPayload("test", l, ""))).toBe(0);
    expect(given.length).toBeGreaterThan(8);
    expect(given.length).toBeLessThanOrEqual(24);
    for (const { ms, after } of given) expect(ms).toBeLessThanOrEqual(Math.max(1, 3500 - after));
  });

  /** The jobs of the alerts queued so far, in order, each claimed as the queue's worker claims it. */
  const claimAll = async () =>
    (
      await sql<{ id: string; tenant_id: string; payload: Record<string, unknown>; attempts: number }[]>`
        UPDATE jobs SET status = 'running', attempts = attempts + 1 WHERE type = 'operator_alert' AND status = 'queued' RETURNING id, tenant_id, payload, attempts`
    ).sort((a, b) => a.id.localeCompare(b.id));
  const until = async (what: () => boolean | Promise<boolean>, ms = 10_000) => {
    for (const end = Date.now() + ms; Date.now() < end; await new Promise((ok) => setTimeout(ok, 25))) if (await what()) return true;
    return false;
  };

  it("a push service that hangs delays the next alerts to the others by a second at most, and still gets each of them", async () => {
    const [anna, bruno] = [await person("anna32@shop.example", "agent"), await person("bruno32@shop.example", "agent")];
    await register(anna.token, browser("http://hangs.example:81/anna32").subscription);
    await register(bruno.token, browser("http://good.example:81/bruno32").subscription);
    const requests = [];
    for (let i = 0; i < 5; i++) requests.push(await request());
    const jobs = await claimAll();
    expect(jobs).toHaveLength(5);
    const started = Date.now();
    const told: number[] = [];
    const hung: (() => void)[] = [];
    const send: NonNullable<AlertDeps["send"]> = async (sub) => {
      if (new URL(sub.endpoint).hostname === "good.example") return told.push(Date.now() - started), 201;
      return new Promise((ok) => hung.push(() => ok(0)));
    };
    const services = new Map();
    // One job at a time, as the worker runs them.
    for (const job of jobs) await deliverOperatorAlert({ ...deps, send, services }, job);
    expect(told).toHaveLength(5);
    expect(Math.max(...told)).toBeLessThan(2000);
    expect(await until(() => hung.length === 5)).toBe(true);
    // What each job let go on is noted in its row: another attempt would pass over both computers.
    const noted = await sql<{ told: string[] }[]>`SELECT payload->'told' AS told FROM jobs WHERE id = ANY(${jobs.map((j) => j.id)})`;
    expect(noted.map((x) => x.told.length)).toEqual([2, 2, 2, 2, 2]);
    hung.forEach((end) => end());
    // Five alerts at once in one outage are one failure of hers.
    expect(await until(async () => (await sql`SELECT 1 FROM operator_push_devices WHERE user_id = ${anna.id} AND failures > 0`).length === 1)).toBe(true);
    await new Promise((ok) => setTimeout(ok, 200));
    expect(await sql`SELECT failures FROM operator_push_devices WHERE user_id = ${anna.id}`).toEqual([{ failures: 1 }]);
    await sql`DELETE FROM jobs WHERE type = 'operator_alert'`;
    for (const r of requests) await json(req("POST", `/v1/admin/conversations/${r.id}/release`, { token: adminKey, body: { resolve: true } }), 200);
  });

  it("a slow push service tells all its computers, also after the alert's job has ended", async () => {
    for (let i = 0; i < 12; i++) await register((await person(`p${i}x33@shop.example`, "agent")).token, browser(`http://slow.example:81/${i}`).subscription);
    const r = await request();
    const [job] = await claimAll();
    const to: string[] = [];
    const send: NonNullable<AlertDeps["send"]> = async (sub) => {
      to.push(new URL(sub.endpoint).pathname);
      await new Promise((ok) => setTimeout(ok, 1400));
      return 201;
    };
    const started = Date.now();
    await deliverOperatorAlert({ ...deps, send, services: new Map() }, job!);
    expect(Date.now() - started).toBeLessThan(1400);
    // The four it has not come to are noted too, before the job ends: from there on nobody else sends to them.
    const [noted] = await sql<{ told: string[] }[]>`UPDATE jobs SET status = 'succeeded' WHERE id = ${job!.id} RETURNING payload->'told' AS told`;
    expect(new Set(noted!.told).size).toBe(12);
    expect(to).toHaveLength(8);
    expect(await until(() => to.length === 12)).toBe(true);
    expect(new Set(to).size).toBe(12);
    expect(await until(async () => (await sql`SELECT 1 FROM operator_push_devices WHERE last_sent_at IS NOT NULL`).length === 12)).toBe(true);
    // Where another attempt has the job by then, the rest is that one's.
    const next = await request();
    const [taken] = await claimAll();
    to.length = 0;
    const running = deliverOperatorAlert({ ...deps, send, services: new Map() }, taken!);
    expect(await until(() => to.length === 8)).toBe(true);
    await sql`UPDATE jobs SET attempts = attempts + 1 WHERE id = ${taken!.id}`;
    await running;
    await new Promise((ok) => setTimeout(ok, 1500));
    expect(to).toHaveLength(8);
    await sql`DELETE FROM jobs WHERE type = 'operator_alert'`;
    for (const { id } of [r, next]) await json(req("POST", `/v1/admin/conversations/${id}/release`, { token: adminKey, body: { resolve: true } }), 200);
  });

  it("leaves a computer alone while its push service asks for it, then sends it what it did not take; that never counts as a failure", async () => {
    const [anna, bruno] = [await person("anna34@shop.example", "agent"), await person("bruno34@shop.example", "agent")];
    await register(anna.token, browser(`${pushUrl}/send/anna34`).subscription);
    const requests = [await request(), await request()];
    const jobs = await claimAll();
    const services = new Map();
    received.length = 0;
    answer = 429;
    retryAfter = 2;
    const at = Date.now();
    try {
      await deliverOperatorAlert({ ...deps, services }, jobs[0]!);
      expect(received).toHaveLength(1);
      answer = 201;
      // The next alert waits for it too, and tells a colleague at the same service meanwhile.
      await register(bruno.token, browser(`${pushUrl}/send/bruno34`).subscription);
      await deliverOperatorAlert({ ...deps, services }, jobs[1]!);
      expect(await until(() => received.length === 2)).toBe(true);
      expect(received[1]!.path).toBe("/send/bruno34");
      expect(Date.now() - at).toBeLessThan(1900);
      expect(await until(() => received.length > 2)).toBe(true);
      expect(Date.now() - at).toBeGreaterThanOrEqual(1900);
      expect(await until(() => received.length === 4)).toBe(true);
      expect(new Set(received.filter((x) => x.path === "/send/anna34").map((x) => x.headers.topic)).size).toBe(2);
      // Refused so again and again, without saying for how long: the computer stays, with no failure counted.
      answer = 429;
      retryAfter = null;
      const keys = (await pushKeys(deps))!;
      const devices = await liveDevices(sql, tenantId, [anna.id], 60);
      expect(await until(async () => (await sql`SELECT 1 FROM operator_push_devices WHERE last_sent_at IS NOT NULL`).length === 2)).toBe(true);
      for (let i = 0; i < 11; i++) expect(await pushToDevices({ ...deps, services: new Map() }, keys, devices, (l) => alertPayload("test", l, ""))).toBe(0);
      expect(await sql`SELECT failures FROM operator_push_devices WHERE user_id = ${anna.id}`).toEqual([{ failures: 0 }]);
    } finally {
      answer = 201;
      retryAfter = null;
    }
    await sql`DELETE FROM jobs WHERE type = 'operator_alert'`;
    for (const r of requests) await json(req("POST", `/v1/admin/conversations/${r.id}/release`, { token: adminKey, body: { resolve: true } }), 200);
  });

  /** The alert jobs there are now, as the queue holds them. */
  const alertJobs = () =>
    sql<JobRow & { status: string; wait: number }[]>`SELECT id, tenant_id, type, payload, attempts, status, extract(epoch FROM run_after - now())::float AS wait FROM jobs WHERE type = 'operator_alert' ORDER BY created_at, id`;
  const close = async (...ids: string[]) => {
    for (const id of ids) await json(req("POST", `/v1/admin/conversations/${id}/release`, { token: adminKey, body: { resolve: true } }), 200);
    // Also those the closing queued, for whoever had them.
    await sql`DELETE FROM jobs WHERE type = 'operator_alert'`;
  };
  const worker = (over: Partial<AlertDeps>, log = s.log) => new JobWorker(sql, log, { operator_alert: (job) => deliverOperatorAlert({ ...deps, log, ...over }, job).then(() => {}) });

  it.each([
    [503, null, 30],
    [429, null, 30],
    [503, 90, 90],
    [429, 3, 3],
    [0, null, null],
    [-1, null, null],
    [500, null, null],
  ])("a computer whose push service answers %i (Retry-After: %s) is sent to once more only when that was a clear refusal, for now", async (status, retryAfter, again) => {
    const [anna, bruno] = [await person(`anna51${status}${retryAfter}@shop.example`, "agent"), await person(`bruno51${status}${retryAfter}@shop.example`, "agent")];
    await register(anna.token, browser("http://refuses.example:81/anna51").subscription);
    await register(bruno.token, browser("http://takes.example:81/bruno51").subscription);
    const [annas] = await liveDevices(sql, tenantId, [anna.id], 60);
    const r = await request();
    const to: string[] = [];
    let now: number = status;
    const send: NonNullable<AlertDeps["send"]> = async (sub) => {
      const { hostname } = new URL(sub.endpoint);
      to.push(hostname.split(".")[0]!);
      return hostname === "takes.example" ? 201 : { status: now, retryAfterMs: retryAfter ? retryAfter * 1000 : undefined };
    };
    const services = new Map();
    // A short time for each alert, so that one that says when to come back is not waited for within it.
    const w = worker({ send, services, alertTimeMs: 1500 });
    expect(await w.tick()).toBe(true);
    await until(async () => (await alertJobs()).length > 1, again ? 5000 : 300);
    expect(to.sort()).toEqual(["refuses", "takes"]);
    const jobs = await alertJobs();
    if (again === null) {
      expect(jobs.map((j) => j.status)).toEqual(["succeeded"]);
      return close(r.id);
    }
    expect(jobs.map((j) => j.status).sort()).toEqual(["queued", "succeeded"]);
    const next = jobs.find((j) => j.status === "queued")!;
    // Not before the push service said, nor before half a minute.
    expect(next.wait).toBeGreaterThan(Math.max(30, again) - 5);
    expect(next.wait).toBeLessThanOrEqual(Math.max(30, again) + 1);
    expect(next.payload).toMatchObject({ kind: "request", conversationId: r.id, only: [annas!.id] });
    expect(next.payload).not.toHaveProperty("told");
    // Refused again: that was the last time, and one failure is counted for both (none where it says when to come back).
    to.length = 0;
    services.clear();
    await sql`UPDATE jobs SET run_after = now() WHERE id = ${next.id}`;
    expect(await w.tick()).toBe(true);
    await new Promise((ok) => setTimeout(ok, 100));
    expect(to).toEqual(["refuses"]);
    expect((await alertJobs()).map((j) => j.status)).toEqual(["succeeded", "succeeded"]);
    expect(await sql`SELECT failures FROM operator_push_devices WHERE id = ${annas!.id}`).toEqual([{ failures: status === 503 && !retryAfter ? 1 : 0 }]);
    // Taken this time: told once, and only that computer.
    await sql`UPDATE jobs SET run_after = now(), payload = payload - 'told' WHERE id = ${next.id}`;
    await putJobBack(sql, next.id, "queued");
    to.length = 0;
    services.clear();
    now = 201;
    expect(await w.tick()).toBe(true);
    expect(to).toEqual(["refuses"]);
    // Over its five minutes by then, it is not tried again at all.
    await sql`DELETE FROM jobs WHERE type = 'operator_alert'`;
    await queueOperatorAlert(sql, { id: r.id, tenant_id: tenantId }, "request", s.log);
    await sql`UPDATE jobs SET payload = jsonb_set(payload, '{at}', to_jsonb(${new Date(Date.now() - 280_000).toISOString()}::text)) WHERE type = 'operator_alert'`;
    services.clear();
    now = status;
    expect(await w.tick()).toBe(true);
    await new Promise((ok) => setTimeout(ok, 100));
    expect((await alertJobs()).map((j) => j.status)).toEqual(["succeeded"]);
    await close(r.id);
  });

  it("an alert tried again passes over the computers a newer one of the same request told meanwhile", async () => {
    const anna = await person("anna52@shop.example", "agent");
    await register(anna.token, browser(`${pushUrl}/send/anna52`).subscription);
    const r = await request();
    await sql`DELETE FROM jobs WHERE type = 'operator_alert'`;
    await json(req("POST", `/v1/admin/conversations/${r.id}/assign`, { token: anna.token, body: {} }), 200);
    const say = async (content: string) => json(req("POST", `/v1/conversations/${r.id}/messages`, { token: r.token, body: { content } }), 201);
    let fail = true;
    const w = new JobWorker(sql, s.log, {
      operator_alert: async (job) => {
        if (fail) throw new Error("deadlock detected");
        await deliverOperatorAlert(deps, job);
      },
    });
    received.length = 0;
    await say("Buongiorno");
    await w.tick();
    fail = false;
    // The newer one goes while the older waits for its next attempt.
    const first = (await alertJobs())[0]!;
    await say("Ci siete?");
    await w.tick();
    expect(received).toHaveLength(1);
    await sql`UPDATE jobs SET run_after = now() WHERE id = ${first.id}`;
    // As 30 s later, in another process: no quiet time of its own to stop it.
    vi.setSystemTime(Date.now() + 30_000);
    try {
      expect(await w.tick()).toBe(true);
      expect(received).toHaveLength(1);
      // One the newer did not tell (it was in its quiet time, say) is told by the older.
      await sql`UPDATE jobs SET payload = payload - 'told' WHERE type = 'operator_alert'`;
      await putJobBack(sql, first.id, "queued");
      expect(await w.tick()).toBe(true);
      expect(received).toHaveLength(2);
    } finally {
      vi.useRealTimers();
    }
    await close(r.id);
  });

  it("an alert too old to help is given up with one line in the log, only when somebody should still have had it", async () => {
    const anna = await person("anna53@shop.example", "agent");
    await register(anna.token, browser(`${pushUrl}/send/anna53`).subscription);
    const [r, taken] = [await request(), await request()];
    await sql`UPDATE jobs SET payload = jsonb_set(payload, '{at}', to_jsonb(${new Date(Date.now() - 301_000).toISOString()}::text)) WHERE type = 'operator_alert'`;
    await json(req("POST", `/v1/admin/conversations/${taken.id}/assign`, { token: anna.token, body: {} }), 200);
    const jobs = await alertJobs();
    received.length = 0;
    logged.length = 0;
    const w = worker({});
    while (await w.tick());
    expect(received).toEqual([]);
    const said = logged.map((l) => JSON.parse(l)).filter((l) => l.msg === "an operator alert was given up");
    expect(said).toMatchObject([{ job: jobs.find((j) => j.payload.conversationId === r.id)!.id, type: "operator_alert", computers: 1, reason: "older than 5 minutes" }]);

    // One whose server stopped once it had noted whom it was about to tell: they are passed over, and the log says so.
    await sql`DELETE FROM jobs WHERE type = 'operator_alert'`;
    const next = await request();
    const [annas] = await liveDevices(sql, tenantId, [anna.id], 60);
    await sql`UPDATE jobs SET attempts = 1, payload = jsonb_set(payload, '{told}', ${sql.json([annas!.id])}) WHERE type = 'operator_alert'`;
    logged.length = 0;
    await w.tick();
    expect(received).toEqual([]);
    expect(logged.map((l) => JSON.parse(l))).toMatchObject([{ computers: 1, msg: expect.stringMatching(/not sent again to some computers: an earlier attempt/) }]);
    await close(r.id, taken.id, next.id);
  });

  it("two servers, one that cannot read the key pair: every alert goes, once, and none uses up its attempts", async () => {
    const anna = await person("anna64@shop.example", "agent");
    await register(anna.token, browser(`${pushUrl}/send/anna64`).subscription);
    const requests = [];
    for (let i = 0; i < 12; i++) requests.push(await request());
    received.length = 0;
    logged.length = 0;
    const [blind, sees] = [worker({ key: randomBytes(32) }), worker({})];
    // The one that cannot goes first, and again whenever it takes any.
    expect(await blind.tick()).toBe(true);
    expect((await alertJobs()).every((j) => j.status === "queued")).toBe(true);
    blind.start();
    sees.start();
    try {
      expect(await until(async () => (await alertJobs()).every((j) => j.status === "succeeded"))).toBe(true);
    } finally {
      await Promise.all([blind.stop(), sees.stop()]);
    }
    expect(received).toHaveLength(12);
    expect(new Set(received.map((x) => x.headers.topic)).size).toBe(12);
    expect(logged.filter((l) => l.includes("SECRET_KEY_PREVIOUS"))).toHaveLength(1);
    // Alone, it keeps an alert for another until it is too old, then says it was given up.
    await sql`DELETE FROM jobs WHERE type = 'operator_alert'`;
    const last = await request();
    for (let i = 0; i < 5; i++) await worker({ key: randomBytes(32) }).tick();
    expect((await alertJobs()).map((j) => [j.status, j.attempts, j.payload.putBack])).toEqual([["queued", 5, 5]]);
    await sql`UPDATE jobs SET payload = jsonb_set(payload, '{at}', to_jsonb(${new Date(Date.now() - 301_000).toISOString()}::text)) WHERE type = 'operator_alert'`;
    logged.length = 0;
    await worker({ key: randomBytes(32) }).tick();
    expect((await alertJobs()).map((j) => j.status)).toEqual(["succeeded"]);
    expect(logged.map((l) => JSON.parse(l).msg)).toEqual(["an operator alert was given up"]);
    await close(last.id, ...requests.map((r) => r.id));
  });

  it("counts one failure of a computer a minute at most, and none for a push service that says when to come back; only refused itself is it forgotten", async () => {
    const anna = await person("anna36@shop.example", "agent");
    await register(anna.token, browser("http://down.example:81/anna36").subscription);
    const keys = (await pushKeys(deps))!;
    const services: NonNullable<AlertDeps["services"]> = new Map();
    let says: Awaited<ReturnType<NonNullable<AlertDeps["send"]>>> = 503;
    const send: NonNullable<AlertDeps["send"]> = async () => says;
    const alert = async () => {
      const devices = await liveDevices(sql, tenantId, [anna.id], 60);
      expect(await pushToDevices({ ...deps, send, services }, keys, devices, (l) => alertPayload("test", l, ""))).toBe(0);
    };
    const failures = async () => (await sql<{ failures: number }[]>`SELECT failures FROM operator_push_devices WHERE user_id = ${anna.id}`).map((d) => d.failures);
    says = { status: 503, retryAfterMs: 1 };
    for (let i = 0; i < 12; i++) await alert();
    expect(await failures()).toEqual([0]);
    says = 503;
    for (let i = 0; i < 12; i++) await alert();
    expect(await failures()).toEqual([1]);
    const aMinuteLater = () => {
      const { failed } = services.get("down.example:81")!;
      for (const [id, at] of failed) failed.set(id, at - 60_001);
    };
    /** The count after each of `times` alerts, a minute apart. */
    const after = async (times: number) => {
      const counts: number[][] = [];
      for (let i = 0; i < times; i++) {
        aMinuteLater();
        await alert();
        await alert();
        counts.push(await failures());
      }
      return counts.flat();
    };
    // Down for longer, for whatever reason that is not the computer's own (no answer, this server without a way out, a
    // fault of the service): up to the three the console warns of, and never forgotten for it.
    expect(await after(4)).toEqual([2, 3, 3, 3]);
    for (const fault of [0, -1, 500, 502, 503, 504, 408]) {
      says = fault;
      expect([fault, await after(12)]).toEqual([fault, Array(12).fill(3)]);
    }
    // Nothing ever arrived there: the pages that say who gets alerts know it (alertsState.ts).
    expect(await liveDevices(sql, tenantId, [anna.id], 60)).toMatchObject([{ failing: true }]);
    // Refused itself: one more each minute, and forgotten at the tenth.
    says = 400;
    expect(await after(7)).toEqual([4, 5, 6, 7, 8, 9]);
    expect(await failures()).toEqual([]);
  });

  it("sends to a computer whose rest ends while the others of its batch answer", async () => {
    const [anna, bruno] = [await person("anna35@shop.example", "agent"), await person("bruno35@shop.example", "agent")];
    await register(anna.token, browser("http://rests.example:81/anna35").subscription);
    await register(bruno.token, browser("http://rests.example:81/bruno35").subscription);
    const r = await request();
    const [job] = await claimAll();
    const [device] = await sql<{ id: string }[]>`SELECT id FROM operator_push_devices WHERE user_id = ${anna.id}`;
    const resting = new Map([[device!.id, Date.now() + 10_000]]);
    const services = new Map([["rests.example:81", { usedAt: 0, slowUntil: 0, waiting: 0, resting, failed: new Map() }]]);
    const to: string[] = [];
    const send: NonNullable<AlertDeps["send"]> = async (sub) => {
      to.push(new URL(sub.endpoint).pathname);
      // Anna's rest is over once the batch began and before Bruno's answer.
      resting.set(device!.id, Date.now() - 1);
      return 201;
    };
    expect(await deliverOperatorAlert({ ...deps, send, services }, job!)).toBe(2);
    expect(to).toEqual(["/bruno35", "/anna35"]);
    await sql`DELETE FROM jobs WHERE type = 'operator_alert'`;
    await json(req("POST", `/v1/admin/conversations/${r.id}/release`, { token: adminKey, body: { resolve: true } }), 200);
  });

  it("a job that runs again after the database failed tells the computers left, and none twice", async () => {
    const people = [];
    for (let i = 0; i < 10; i++) {
      const p = await person(`p${i}x27@shop.example`, "agent");
      const { subscription } = browser(`${pushUrl}/send/p${i}x27`);
      await register(p.token, subscription);
      people.push({ ...p, subscription });
    }
    const r = await request();
    type Job = { id: string; tenant_id: string; payload: Record<string, unknown>; attempts: number };
    /** The job as a worker claims it. */
    const claim = async () => {
      const [job] = await sql<Job[]>`UPDATE jobs SET status = 'running', attempts = attempts + 1 WHERE type = 'operator_alert' AND payload->>'conversationId' = ${r.id} RETURNING id, tenant_id, payload, attempts`;
      return job!;
    };
    const to: string[] = [];
    const send: NonNullable<AlertDeps["send"]> = async (sub) => (to.push(new URL(sub.endpoint).pathname), 201);
    /** A database that refuses, from the n-th on, the statements that have `text` in them. */
    const refusing = (text: string, from: number) => {
      let n = 0;
      return new Proxy(sql, {
        apply(target, self, args: unknown[]) {
          const t = Array.isArray(args[0]) ? (args[0] as string[]).join("?") : "";
          if (t.includes(text) && ++n >= from) return Promise.reject(new Error("connection refused"));
          return Reflect.apply(target as never, self, args) as unknown;
        },
      });
    };
    // Refused at the very start: nobody was told, and the job says it failed.
    const first = await claim();
    await expect(deliverOperatorAlert({ ...deps, sql: refusing("FROM conversations", 1), send }, first)).rejects.toThrow("connection refused");
    expect(to).toEqual([]);
    // Refused between the two batches of computers: eight were told.
    const second = await claim();
    await expect(deliverOperatorAlert({ ...deps, sql: refusing("SET payload", 2), send }, second)).rejects.toThrow("connection refused");
    expect(to).toHaveLength(8);
    const eight = await sql<{ id: string }[]>`
      SELECT d.id FROM operator_push_devices d WHERE d.user_id = ANY(${people.filter((_, i) => to.includes(`/send/p${i}x27`)).map((p) => p.id)}) ORDER BY d.id`;
    // One of those told signs out and in again meanwhile: the same computer, registered anew under another id.
    const again = people[Number(/p(\d)x27/.exec(to[0]!)![1])]!;
    await endSession(sql, again.token);
    const back = await redeemLoginCode(sql, await createLoginCode(sql, again.id), 1, { ip: null, userAgent: null });
    await register(back!.token, again.subscription);
    // The next attempt tells the two left, also when the database does not take the note of how each send went; the one
    // after it nobody.
    const third = await claim();
    // Noted: the ids of the eight, and nothing else of them.
    expect((third.payload.told as string[]).slice().sort()).toEqual(eight.map((d) => d.id));
    expect(Object.keys(third.payload).sort()).toEqual(["at", "conversationId", "entry", "kind", "told"]);
    expect(await deliverOperatorAlert({ ...deps, sql: refusing("SET last_sent_at", 1), send }, third)).toBe(2);
    expect(to.slice().sort()).toEqual(people.map((_, i) => `/send/p${i}x27`).sort());
    expect(await deliverOperatorAlert({ ...deps, send }, await claim())).toBe(0);
    expect(to).toHaveLength(10);
    // An attempt left behind that wakes up when a later one has the job sends nothing.
    expect(await deliverOperatorAlert({ ...deps, send }, first)).toBe(0);
    expect(to).toHaveLength(10);
    await sql`DELETE FROM jobs WHERE type = 'operator_alert'`;
    await json(req("POST", `/v1/admin/conversations/${r.id}/release`, { token: adminKey, body: { resolve: true } }), 200);
  });

  it("forgets a computer the push service no longer knows, and one whose sign-in ended", async () => {
    const anna = await person("anna5@shop.example", "agent");
    const carla = await person("carla5@shop.example", "agent");
    await register(anna.token, browser(`${pushUrl}/send/anna5`).subscription);
    await register(carla.token, browser(`${pushUrl}/send/carla5`).subscription);
    // Carla's sign-in ended: her computer gets nothing (and goes with the session).
    await sql`UPDATE console_sessions SET expires_at = now() - interval '1 minute' WHERE user_id = ${carla.id}`;
    received.length = 0;
    answer = 410;
    const r = await request();
    expect(await runAlerts()).toBe(0);
    answer = 201;
    expect(received.map((x) => x.path)).toEqual(["/send/anna5"]);
    expect((await sql`SELECT 1 FROM operator_push_devices WHERE user_id = ${anna.id}`).length).toBe(0);
    await json(req("POST", `/v1/admin/conversations/${r.id}/release`, { token: adminKey, body: { resolve: true } }), 200);
    // Nobody with a computer: nothing is queued.
    await sql`DELETE FROM operator_push_devices WHERE tenant_id = ${tenantId}`;
    await request();
    expect((await sql`SELECT 1 FROM jobs WHERE type = 'operator_alert'`).length).toBe(0);
  });

  it("sends a test to this computer only, and says when it did not reach it", async () => {
    const anna = await person("anna6@shop.example", "agent");
    const a = browser(`${pushUrl}/send/anna6`);
    expect(await json(req("POST", "/v1/admin/me/alerts/test", { token: anna.token }), 200)).toEqual({ sent: false, reason: "no_device" });
    await register(anna.token, a.subscription, "it");
    expect(await json(req("GET", "/v1/admin/me/alerts", { token: anna.token }), 200)).toMatchObject({ device: true, lastSentAt: null, failures: 0 });
    received.length = 0;
    expect(await json(req("POST", "/v1/admin/me/alerts/test", { token: anna.token }), 200)).toEqual({ sent: true });
    expect(a.open(received[0]!.body)).toMatchObject({ kind: "test", title: "Notifica di prova", conversationId: "" });
    const sentAt = (await json(req("GET", "/v1/admin/me/alerts", { token: anna.token }), 200)).lastSentAt;
    expect(Date.now() - Date.parse(sentAt)).toBeLessThan(60_000);
    // The push service does not take it: said so, and counted for the console to show.
    answer = 503;
    try {
      expect(await json(req("POST", "/v1/admin/me/alerts/test", { token: anna.token }), 200)).toEqual({ sent: false, reason: "push_failed" });
    } finally {
      answer = 201;
    }
    expect(await json(req("GET", "/v1/admin/me/alerts", { token: anna.token }), 200)).toMatchObject({ device: true, lastSentAt: sentAt, failures: 1 });
  });

  describe("a new SECRET_KEY", () => {
    type Kept = { publicKey: string; privateKey: string; earlier?: { publicKey: string; privateKey: string }[] };
    const kept = async () => (await sql<{ value: Kept }[]>`SELECT value FROM instance_settings WHERE key = 'web-push'`)[0]!.value;
    const stored = async (user: string) => (await sql<{ subscription: string }[]>`SELECT subscription FROM operator_push_devices WHERE user_id = ${user}`)[0]?.subscription;
    /** The key of a server whose SECRET_KEY is the next one, without and with the former in SECRET_KEY_PREVIOUS. */
    const next = deriveKey("the-new-secret-key-of-this-test-0123456789ab", "alerts-test");
    const both = () => keyring(next, [s.secretsKey]);
    /** A server with this key, as its start-up prepares the pair. */
    const server = async (key: Buffer): Promise<AlertDeps> => {
      const d = { ...deps, key };
      await pushKeys(d, { make: true });
      return d;
    };
    /** An alert for everyone who may answer, sent by the server `d`; the computers it reached. */
    const alertBy = async (d: AlertDeps) => {
      const keys = await pushKeys(d);
      received.length = 0;
      const all = await sql<{ id: string; subscription: string; language: string }[]>`SELECT id, subscription, language FROM operator_push_devices ORDER BY id`;
      if (keys) await pushToDevices(d, keys, all, (l) => alertPayload("request", l, "Shop", "cnv_x"));
      return received.map((x) => x.path.split("/").at(-1)!).sort();
    };
    /** The public key an alert was signed with, as the push service reads it (it takes only the one of the subscription). */
    const signedWith = () => received.map((x) => /k=(.+)$/.exec(String(x.headers.authorization))![1]);
    let first: Kept;
    beforeEach(async () => {
      first = first ?? (await kept());
      await sql`UPDATE instance_settings SET value = ${sql.json(first as never)} WHERE key = 'web-push'`;
      logged.length = 0;
    });
    afterAll(async () => {
      if (first) await sql`UPDATE instance_settings SET value = ${sql.json(first as never)} WHERE key = 'web-push'`;
    });

    it("reads the key pair without writing; one it cannot read is set aside when a computer registers, saying so, and no computer is forgotten", async () => {
      const anna = await person("anna42@shop.example", "agent");
      const bruno = await person("bruno42@shop.example", "agent");
      await register(anna.token, browser(`${pushUrl}/send/anna12`).subscription);
      await register(bruno.token, browser(`${pushUrl}/send/bruno12`).subscription);
      const before = await kept();
      // Kept under another SECRET_KEY (a backup restored elsewhere).
      await sql`UPDATE instance_settings SET value = jsonb_set(value, '{privateKey}', '"unreadable"') WHERE key = 'web-push'`;
      // A read changes nothing: no alerts while it cannot be read, the computers and the pair stay.
      expect(await json(req("GET", "/v1/admin/me/alerts", { token: anna.token }), 200)).toMatchObject({ push: false, publicKey: null, device: true });
      expect((await kept()).privateKey).toBe("unreadable");
      expect(logged.join("")).not.toMatch(/key pair/);
      // A computer registering brings another pair: the one that cannot be read is kept, and the log says so.
      expect(await register(anna.token, browser(`${pushUrl}/send/anna12b`).subscription)).toMatchObject({ device: true });
      const after = await kept();
      expect(after.publicKey).not.toBe(before.publicKey);
      expect(after.earlier).toEqual([{ publicKey: before.publicKey, privateKey: "unreadable" }]);
      expect(logged.join("")).toMatch(/could not be read with this SECRET_KEY/);
      expect(logged.join("")).not.toContain(after.privateKey);
      // Bruno's computer stays; its console is told to register it with the pair in use.
      expect(await sql`SELECT 1 FROM operator_push_devices WHERE user_id = ${bruno.id}`).toHaveLength(1);
      expect(await json(req("GET", "/v1/admin/me/alerts", { token: bruno.token }), 200)).toMatchObject({ push: true, publicKey: after.publicKey, device: false });
      expect(await json(req("POST", "/v1/admin/me/alerts/test", { token: bruno.token }), 200)).toEqual({ sent: false, reason: "no_device" });
      expect(await register(bruno.token, browser(`${pushUrl}/send/bruno12`).subscription)).toMatchObject({ device: true });
    });

    it("two servers starting together with a pair they cannot read end on the same new one", async () => {
      await sql`UPDATE instance_settings SET value = jsonb_set(value, '{privateKey}', '"unreadable"') WHERE key = 'web-push'`;
      // Another transaction holds the pair until both have found it unreadable and wait for it.
      let release!: () => void;
      let holds!: () => void;
      const held = new Promise<void>((ok) => (holds = ok));
      const other = sql.begin(async (tx) => {
        await tx`SELECT 1 FROM instance_settings WHERE key = 'web-push' FOR UPDATE`;
        holds();
        await new Promise<void>((ok) => (release = ok));
      });
      await held;
      const both = Promise.all([pushKeys(deps, { make: true }), pushKeys(deps, { make: true })]);
      try {
        expect(await until(async () => Number((await sql`SELECT count(*) FROM pg_stat_activity WHERE datname = current_database() AND wait_event_type = 'Lock'`)[0]!.count) >= 2)).toBe(true);
      } finally {
        release();
        await other;
      }
      const [a, b] = await both;
      const now = await kept();
      expect([a!.publicKey, b!.publicKey]).toEqual([now.publicKey, now.publicKey]);
      expect(now.earlier).toEqual([{ publicKey: first.publicKey, privateKey: "unreadable" }]);
    });

    it("a server that cannot read the pair in use fails the alert's job and says what to set, instead of ending as if it had sent it", async () => {
      const anna = await person("anna43@shop.example", "agent");
      await register(anna.token, browser(`${pushUrl}/send/anna43`).subscription);
      const r = await request();
      const [job] = await claimAll();
      const blind = { ...deps, key: next };
      received.length = 0;
      await expect(deliverOperatorAlert(blind, job!)).rejects.toThrow(/SECRET_KEY/);
      expect(logged.join("").match(/operator alerts not sent: this server's SECRET_KEY.*SECRET_KEY_PREVIOUS/g)).toHaveLength(1);
      expect(logged.join("")).not.toContain((await kept()).privateKey);
      expect(received).toEqual([]);
      // Nothing to fail for: alerts switched off, two halves that do not match, no pair made yet.
      logged.length = 0;
      expect(await deliverOperatorAlert({ ...blind, cfg: { ...deps.cfg, WEB_PUSH: false } }, job!)).toBe(0);
      const other = createECDH("prime256v1");
      other.generateKeys();
      const halves = { WEB_PUSH_PUBLIC_KEY: (await kept()).publicKey, WEB_PUSH_PRIVATE_KEY: other.getPrivateKey("base64url") };
      expect(await deliverOperatorAlert({ ...blind, cfg: { ...deps.cfg, ...halves } }, job!)).toBe(0);
      await sql`UPDATE instance_settings SET key = 'web-push-aside' WHERE key = 'web-push'`;
      expect(await deliverOperatorAlert(blind, job!)).toBe(0);
      await sql`UPDATE instance_settings SET key = 'web-push' WHERE key = 'web-push-aside'`;
      expect(logged.join("")).not.toMatch(/this server's SECRET_KEY/);
      // A server that can read it still sends it; once the request has ended, one that cannot closes the job quietly.
      expect(await deliverOperatorAlert(deps, job!)).toBe(1);
      await json(req("POST", `/v1/admin/conversations/${r.id}/release`, { token: adminKey, body: { resolve: true } }), 200);
      expect(await deliverOperatorAlert(blind, job!)).toBe(0);
      await sql`DELETE FROM jobs WHERE type = 'operator_alert'`;
    });

    it("encrypts the computers' addresses and the kept pairs again, leaving what no key reads", async () => {
      const anna = await person("anna44@shop.example", "agent");
      const bruno = await person("bruno44@shop.example", "agent");
      await register(anna.token, browser(`${pushUrl}/send/anna14`).subscription);
      await register(bruno.token, browser(`${pushUrl}/send/bruno14`).subscription);
      // Bruno's address was written under a key nobody has any more.
      const lost = encrypt(deriveKey("a-key-nobody-has-any-more-0123456789abcdef", "alerts-test"), "{}");
      await sql`UPDATE operator_push_devices SET subscription = ${lost} WHERE user_id = ${bruno.id}`;
      const read = async () => ({ anna: await stored(anna.id), bruno: await stored(bruno.id), pair: (await kept()).privateKey });
      const before = await read();
      const counts = [
        { table: "operator_push_devices", total: 2, rotated: 1, unreadable: 1, remade: true },
        { table: "instance_settings", total: 1, rotated: 1, unreadable: 0, remade: true },
      ];
      // The rotation every caller runs (the command, an upgrade) does it with the other secrets: a dry run counts, writes nothing.
      const alertsOf = (report: RotationReport[]) => report.filter((r) => r.remade);
      expect(alertsOf(await rotateSecrets(sql, both(), { dryRun: true }))).toMatchObject(counts);
      expect(await read()).toEqual(before);
      expect(alertsOf(await rotateSecrets(sql, both()))).toMatchObject(counts);
      const after = await read();
      expect(isCurrent(both(), after.anna!) && isCurrent(both(), after.pair)).toBe(true);
      expect(decrypt(both(), after.anna!)).toBe(decrypt(s.secretsKey, before.anna!));
      expect(decrypt(both(), after.pair)).toBe(decrypt(s.secretsKey, before.pair));
      expect(after.bruno).toBe(lost);
      // Once is enough.
      expect(await rotateAlertSecrets(sql, both())).toMatchObject([{ rotated: 0 }, { rotated: 0 }]);
      // The former key gone: the alerts still reach Anna's computer, signed with the pair it was registered with.
      expect(await alertBy(await server(next))).toEqual(["anna14"]);
      expect(signedWith()).toEqual([first.publicKey]);
    });

    it("a rotation that fails half way changes nothing of the alerts, and they go on reaching the computers", async () => {
      const anna = await person("anna45@shop.example", "agent");
      await register(anna.token, browser(`${pushUrl}/send/anna15`).subscription);
      const before = [await stored(anna.id), await kept()];
      // The database refuses the addresses, after the pair was written.
      await sql.unsafe(`
        CREATE FUNCTION refuse_rotation() RETURNS trigger LANGUAGE plpgsql AS $$ BEGIN RAISE EXCEPTION 'refused by the test'; END $$;
        CREATE TRIGGER refuse_rotation BEFORE UPDATE OF subscription ON operator_push_devices FOR EACH ROW EXECUTE FUNCTION refuse_rotation();`);
      try {
        await expect(rotateSecrets(sql, both())).rejects.toThrow(/refused by the test/);
      } finally {
        await sql.unsafe("DROP TRIGGER refuse_rotation ON operator_push_devices; DROP FUNCTION refuse_rotation();");
      }
      expect([await stored(anna.id), await kept()]).toEqual(before);
      // With both keys, as during a rotation, and back on the former one alone.
      expect(await alertBy(await server(both()))).toEqual(["anna15"]);
      expect(await alertBy(await server(s.secretsKey))).toEqual(["anna15"]);
    });

    it("a server started without the former key forgets no computer: with it added, all are reached again", async () => {
      const anna = await person("anna46@shop.example", "agent");
      const bruno = await person("bruno46@shop.example", "agent");
      await register(anna.token, browser(`${pushUrl}/send/anna16`).subscription);
      await register(bruno.token, browser(`${pushUrl}/send/bruno16`).subscription);
      // The new key alone (SECRET_KEY_PREVIOUS forgotten): it reaches nobody, and says why.
      const alone = await server(next);
      const second = (await kept()).publicKey;
      expect(second).not.toBe(first.publicKey);
      expect(await alertBy(alone)).toEqual([]);
      expect(logged.join("")).toMatch(/"computers":2.*SECRET_KEY_PREVIOUS/);
      // Bruno opens the console meanwhile: his computer is registered again, with the pair in use then.
      const again = browser(`${pushUrl}/send/bruno16b`).subscription;
      await sql`UPDATE operator_push_devices SET subscription = ${sealSubscription(next, again, (await pushKeys(alone))!)} WHERE user_id = ${bruno.id}`;
      expect(await alertBy(alone)).toEqual(["bruno16b"]);
      // The former key added: both, each signed with the pair of its own registration.
      const repaired = await server(both());
      expect(await alertBy(repaired)).toEqual(["anna16", "bruno16b"]);
      expect(new Set(signedWith())).toEqual(new Set([first.publicKey, second]));
      // The rotation run, then the former key gone: still both.
      await rotateSecrets(sql, both());
      expect(await alertBy(await server(next))).toEqual(["anna16", "bruno16b"]);
      expect(await sql`SELECT 1 FROM operator_push_devices WHERE user_id IN ${sql([anna.id, bruno.id])}`).toHaveLength(2);
    });

    it("a server still on the former key, started after the rotation or given up on, loses nothing of the new key's", async () => {
      const anna = await person("anna47@shop.example", "agent");
      await register(anna.token, browser(`${pushUrl}/send/anna17`).subscription);
      await rotateSecrets(sql, both());
      // It cannot read the pair nor the computer: another pair for itself, the one set aside kept.
      const former = await server(s.secretsKey);
      expect(await alertBy(former)).toEqual([]);
      expect((await kept()).earlier?.map((p) => p.publicKey)).toEqual([first.publicKey]);
      // The new server goes on reaching the computer meanwhile, and after starting again on the new key alone.
      expect(await alertBy({ ...deps, key: both() })).toEqual(["anna17"]);
      const renewed = await server(next);
      expect((await kept()).publicKey).toBe(first.publicKey);
      expect(await alertBy(renewed)).toEqual(["anna17"]);
      // The two started in turn use their own pairs again: no more pairs are made.
      for (const key of [s.secretsKey, next, s.secretsKey, next]) await server(key);
      expect((await kept()).earlier).toHaveLength(1);
    });

    it("reaches a computer registered before 1.0.56, which does not say with which pair, with the first pair there was", async () => {
      const anna = await person("anna48@shop.example", "agent");
      const b = browser(`${pushUrl}/send/anna18`);
      await register(anna.token, b.subscription);
      await sql`UPDATE operator_push_devices SET subscription = ${encrypt(s.secretsKey, JSON.stringify(b.subscription))} WHERE user_id = ${anna.id}`;
      expect(await alertBy(deps)).toEqual(["anna18"]);
      await server(next);
      expect(await alertBy(await server(both()))).toEqual(["anna18"]);
      expect(signedWith()).toEqual([first.publicKey]);
    });
  });

  it("sends to a private address only where the server's outgoing calls may reach one", async () => {
    const anna = await person("anna10@shop.example", "agent");
    await register(anna.token, browser(`${pushUrl}/send/anna10`).subscription);
    const devices = await liveDevices(sql, tenantId, [anna.id], 60);
    const keys = (await pushKeys(deps))!;
    received.length = 0;
    const closed = { ...deps, cfg: { ...deps.cfg, OUTBOUND_ALLOW_PRIVATE_NETWORKS: false } };
    expect(await pushToDevices(closed, keys, devices, (l) => alertPayload("test", l, ""))).toBe(0);
    expect(received).toEqual([]);
    expect(await pushToDevices(deps, keys, devices, (l) => alertPayload("test", l, ""))).toBe(1);
    expect(received.map((x) => x.path)).toEqual(["/send/anna10"]);
  });

  it("waits for an event written before another but seen after it, so the inbox misses none", async () => {
    const anna = await person("anna11@shop.example", "agent");
    const r = await request();
    const res = await req("GET", "/v1/admin/conversations/events", { token: anna.token });
    expect(res.status).toBe(200);
    let commit!: () => void;
    let first = 0;
    const written = new Promise<void>((ok) => {
      void sql.begin(async (tx) => {
        first = Number((await tx<{ id: string }[]>`INSERT INTO conversation_events (conversation_id, type, data) VALUES (${r.id}, 'conversation.updated', '{}') RETURNING id`)[0]!.id);
        ok();
        await new Promise<void>((done) => (commit = done));
      });
    });
    await written;
    const second = await s.bus.appendConversation(r.id, "conversation.updated", {} as never);
    expect(second).toBeGreaterThan(first);
    // The later one is held while the earlier one is not visible, then both come in order.
    setTimeout(() => commit(), 1200);
    const events = await readEvents<{ id: string }>(res, (e) => e.filter((x) => x.event === "changed").length >= 2, 6000);
    expect(events.filter((x) => x.event === "changed").map((x) => x.data!.id)).toEqual([tok(first), tok(second)]);
  });

  it("a request's own stream waits the same way, and keeps up behind many other conversations' events", async () => {
    const anna = await person("anna13@shop.example", "agent");
    const r = await request();
    const other = await request();
    // Many events of another conversation since this one's last: its next event still comes at once.
    await sql`INSERT INTO conversation_events (conversation_id, type, data) SELECT ${other.id}, 'conversation.updated', '{}' FROM generate_series(1, 2500)`;
    const quick = await req("GET", `/v1/admin/conversations/${r.id}/events`, { token: anna.token });
    expect(quick.status).toBe(200);
    const at = Date.now();
    const next = await s.bus.appendConversation(r.id, "conversation.updated", {} as never);
    const got = await readEvents<{ id: string }>(quick, (e) => e.some((x) => x.data?.id === tok(next)), 6000);
    expect(got.some((x) => x.data?.id === tok(next))).toBe(true);
    expect(Date.now() - at).toBeLessThan(2500);

    // One written before another but seen after it: held, then both in order.
    const res = await req("GET", `/v1/admin/conversations/${r.id}/events`, { token: anna.token });
    expect(res.status).toBe(200);
    let commit!: () => void;
    let first = 0;
    const written = new Promise<void>((ok) => {
      void sql.begin(async (tx) => {
        first = Number((await tx<{ id: string }[]>`INSERT INTO conversation_events (conversation_id, type, data) VALUES (${r.id}, 'conversation.updated', '{}') RETURNING id`)[0]!.id);
        ok();
        await new Promise<void>((done) => (commit = done));
      });
    });
    await written;
    const second = await s.bus.appendConversation(r.id, "conversation.updated", {} as never);
    expect(second).toBeGreaterThan(first);
    setTimeout(() => commit(), 1200);
    const events = await readEvents<{ id: string }>(res, (e) => e.some((x) => x.data?.id === tok(second)), 6000);
    expect(events.map((x) => x.data?.id).filter((id) => id === tok(first) || id === tok(second))).toEqual([tok(first), tok(second)]);
    await json(req("POST", `/v1/admin/conversations/${r.id}/release`, { token: adminKey, body: { resolve: true } }), 200);
    await json(req("POST", `/v1/admin/conversations/${other.id}/release`, { token: adminKey, body: { resolve: true } }), 200);
  });

  it("sends an event seen only after the streams went past it, and resumes after many other events", async () => {
    const anna = await person("anna20@shop.example", "agent");
    const r = await request();
    const inbox = await req("GET", "/v1/admin/conversations/events", { token: anna.token });
    const one = await req("GET", `/v1/admin/conversations/${r.id}/events`, { token: anna.token });
    expect([inbox.status, one.status]).toEqual([200, 200]);
    let commit!: () => void;
    let first = 0;
    const written = new Promise<void>((ok) => {
      void sql.begin(async (tx) => {
        first = Number((await tx<{ id: string }[]>`INSERT INTO conversation_events (conversation_id, type, data) VALUES (${r.id}, 'conversation.updated', '{}') RETURNING id`)[0]!.id);
        // Announced when it commits, as the event bus does.
        await tx`SELECT pg_notify('ga_conversation_events', ${r.id})`;
        ok();
        await new Promise<void>((done) => (commit = done));
      });
    });
    await written;
    const second = await s.bus.appendConversation(r.id, "conversation.updated", {} as never);
    // Seen only after both streams went past it: they wait for it (3 s from when each saw it missing), then send the newer
    // one; it is committed then, so it comes late, after the newer one. Committed at a fixed time instead, it could still
    // fall within a stream's wait when the stream saw it missing late (a busy machine), and come first, in order.
    const both = [tok(first), tok(second)];
    const past = new Set<Response>();
    let committed = false;
    const commitOnce = () => {
      if (committed) return;
      committed = true;
      commit();
    };
    const sent = async (res: Response) =>
      (
        await readEvents<{ id: string }>(
          res,
          (e) => {
            if (e.some((x) => x.data?.id === tok(second)) && past.add(res).size === 2) commitOnce();
            return e.filter((x) => both.includes(x.data?.id ?? "")).length >= 2;
          },
          12000,
        )
      )
        .filter((x) => both.includes(x.data?.id ?? ""))
        .map((x) => x.data!.id);
    const [a, b] = await Promise.all([sent(inbox), sent(one)]);
    commitOnce();
    expect(a).toEqual([tok(second), tok(first)]);
    expect(b).toEqual([tok(second), tok(first)]);

    // Many events elsewhere since the last one read (another site's conversation): resumed after it all the same.
    const there = await request(otherWidget);
    const before = ids.position(tenantId, await s.bus.lastConversationEventId(r.id));
    const mine = await s.bus.appendConversation(r.id, "conversation.updated", {} as never);
    await sql`INSERT INTO conversation_events (conversation_id, type, data) SELECT ${there.id}, 'conversation.updated', '{}' FROM generate_series(1, 700)`;
    const again = await req("GET", "/v1/admin/conversations/events", { token: anna.token, headers: { "last-event-id": before } });
    const got = await readEvents<{ id: string }>(again, (e) => e.some((x) => x.data?.id === tok(mine)), 6000);
    expect(got.some((x) => x.data?.id === tok(mine))).toBe(true);
    for (const id of [r.id, there.id]) await json(req("POST", `/v1/admin/conversations/${id}/release`, { token: adminKey, body: { resolve: true } }), 200);
  });

  it("sends each event once on each stream, also one that shows just as the stream goes past it", async () => {
    const anna = await person("anna26@shop.example", "agent");
    // A stream that waited long enough for an event not visible yet goes past it, and reads then: once more the events it
    // went past, and the newer ones. The one it waited for is committed just before one of the two reads.
    let commit: (() => Promise<void>) | null = null;
    let at: "the events gone past" | "the newer events" = "the events gone past";
    const before = <T>(read: typeof at, run: () => T): T => {
      if (at !== read || !commit) return run();
      const c = commit;
      commit = null;
      return c().then(run) as T;
    };
    const watched = new Proxy(sql, {
      apply(target, self, args: unknown[]) {
        const text = Array.isArray(args[0]) ? (args[0] as string[]).join("?") : "";
        const run = () => Reflect.apply(target as never, self, args) as unknown;
        if (!text.includes("FROM conversation_events")) return run();
        return text.includes("id = ANY(") ? before("the events gone past", run) : text.includes("LIMIT 200") ? before("the newer events", run) : run();
      },
    });
    const bus = new Proxy(s.bus, {
      get(target, name) {
        const v = Reflect.get(target, name) as unknown;
        if (typeof v !== "function") return v;
        const f = (v as (...a: unknown[]) => unknown).bind(target);
        return name === "conversationSince" ? (...a: unknown[]) => before("the newer events", () => f(...a)) : f;
      },
    });
    const watchedApp = createApp({ ...s, sql: watched, bus } as Services);
    const r = await request();
    for (at of ["the events gone past", "the newer events"] as const)
      for (const path of ["/v1/admin/conversations/events", `/v1/admin/conversations/${r.id}/events`]) {
        const res = await watchedApp.request(path, { headers: { authorization: `Bearer ${anna.token}` } });
        expect(res.status).toBe(200);
        let first = 0;
        let go!: () => void;
        let done!: Promise<unknown>;
        await new Promise<void>((written, failed) => {
          done = sql.begin(async (tx) => {
            first = Number((await tx<{ id: string }[]>`INSERT INTO conversation_events (conversation_id, type, data) VALUES (${r.id}, 'conversation.updated', '{}') RETURNING id`)[0]!.id);
            const until = new Promise<void>((ok) => (go = ok));
            written();
            await until;
          });
          done.catch(failed);
        });
        commit = async () => (go(), void (await done));
        const second = await s.bus.appendConversation(r.id, "conversation.updated", {} as never);
        const both = [tok(first), tok(second)];
        // Once both came, one more event: a second copy of either would come before it.
        let last = "";
        const got = await readEvents<{ id: string }>(
          res,
          (e) => {
            const came = e.map((x) => x.data?.id ?? "");
            if (!last && both.every((id) => came.includes(id))) {
              last = "asked for";
              void s.bus.appendConversation(r.id, "conversation.updated", {} as never).then((n) => (last = tok(n)));
            }
            return last !== "" && came.includes(last);
          },
          12000,
        );
        expect(commit, `${path}: the event was committed just before the read of ${at}`).toBeNull();
        const came = got.map((x) => x.data?.id ?? "");
        expect(came).toContain(last);
        expect(came.filter((id) => both.includes(id)).sort(), `${path}, committed just before the read of ${at}`).toEqual([...both].sort());
      }
    await json(req("POST", `/v1/admin/conversations/${r.id}/release`, { token: adminKey, body: { resolve: true } }), 200);
  }, 60_000);

  it("tells an open inbox at once what changed, only for the conversations its person may see", async () => {
    const anna = await person("anna7@shop.example", "agent");
    const bruno = await person("bruno7@shop.example", "agent", [otherWidget]);
    const elsewhere = await createTenant(sql, "Elsewhere 7");
    const stranger = await person("x@elsewhere7.example", "agent", null, elsewhere);
    const follow = (token: string) => req("GET", "/v1/admin/conversations/events", { token });
    const [sa, sb, sx] = await Promise.all([follow(anna.token), follow(bruno.token), follow(stranger.token)]);
    for (const res of [sa, sb, sx]) {
      expect(res.status).toBe(200);
      expect(res.headers.get("content-type")).toMatch(/text\/event-stream/);
    }
    const r = await request();
    await json(req("POST", `/v1/admin/conversations/${r.id}/assign`, { token: anna.token, body: {} }), 200);
    await json(req("POST", `/v1/conversations/${r.id}/messages`, { token: r.token, body: { content: "Grazie" } }), 201);
    const read = (res: Response, until: (e: { event: string; data: { kind?: string } | null }[]) => boolean, ms = 6000) => readEvents(res, until, ms);
    const ea = await read(sa, (e) => e.some((x) => x.data?.kind === "message"));
    const changes = ea.filter((x) => x.event === "changed").map((x) => x.data as { conversationId: string; widgetId: string; kind: string; request: boolean; messageId?: string });
    expect(changes.every((c) => c.conversationId === r.id && c.widgetId === widgetId)).toBe(true);
    // The message by its id, as the alert by push names it; the other changes name none.
    const [thanks] = await sql<{ id: string }[]>`SELECT id FROM messages WHERE conversation_id = ${r.id} AND content = 'Grazie'`;
    expect(changes.at(-1)).toMatchObject({ kind: "message", messageId: thanks!.id, requestNumber: expect.any(Number) });
    expect(changes.slice(0, -1).filter((c) => "messageId" in c)).toEqual([]);
    // Asked for and taken over: the requests changed (1.0.58); written in: only a message came.
    expect(changes.map((c) => c.request)).toEqual([true, true, false]);
    expect(JSON.stringify(ea)).not.toContain("Grazie");
    // Bruno works on another site: told of a request there, never of the one on Anna's site; the stranger, in another
    // organization, of nothing.
    const there = await request(otherWidget);
    const eb = await read(sb, (e) => e.some((x) => (x.data as { conversationId?: string } | null)?.conversationId === there.id));
    const told = eb.filter((x) => x.event === "changed").map((x) => x.data as { conversationId: string; widgetId: string });
    expect(told.length).toBeGreaterThan(0);
    expect(told.every((c) => c.conversationId === there.id && c.widgetId === otherWidget)).toBe(true);
    expect((await read(sx, () => false, 500)).filter((x) => x.event)).toEqual([]);
    // A request's own stream, the same: open on his site, unknown on the other.
    const own = await req("GET", `/v1/admin/conversations/${there.id}/events`, { token: bruno.token });
    expect(own.status).toBe(200);
    await own.body?.cancel();
    const not = await req("GET", `/v1/admin/conversations/${r.id}/events`, { token: bruno.token });
    expect(not.status).toBe(404);
    await not.body?.cancel();
    await json(req("POST", `/v1/admin/conversations/${r.id}/release`, { token: adminKey, body: { resolve: true } }), 200);
    await json(req("POST", `/v1/admin/conversations/${there.id}/release`, { token: adminKey, body: { resolve: true } }), 200);
  });

  it("tells an open inbox of a conversation deleted, whoever deletes it and on whichever server, only where its person sees it", async () => {
    const anna = await person("anna58@shop.example", "agent", [widgetId]);
    const bruno = await person("bruno58@shop.example", "agent", [otherWidget]);
    const [mine, theirs, erased, there] = [await request(), await request(), await request(), await request(otherWidget)];
    // Written in, and nobody asked for in it.
    const t = (await json(req("POST", "/v1/sessions", { body: { widgetId, anonymousId: "alerts-58-abcdefghijklmnop" } }), 201)).token;
    const plain = (await json(req("POST", "/v1/conversations", { token: t, body: {} }), 201)).id as string;
    const [{ subject_id: subject }] = (await sql<{ subject_id: string }[]>`SELECT subject_id FROM conversations WHERE id = ${erased.id}`) as [{ subject_id: string }];
    const [sa, sb] = await Promise.all([anna, bruno].map((p) => req("GET", "/v1/admin/conversations/events", { token: p.token })));
    // By a colleague, by the visitor, with all the visitor's data, and on another server.
    for (const id of [theirs.id, there.id, plain]) expect((await req("DELETE", `/v1/admin/conversations/${id}`, { token: adminKey })).status).toBe(204);
    expect((await req("DELETE", `/v1/conversations/${mine.id}`, { token: mine.token })).status).toBe(204);
    await json(req("DELETE", `/v1/admin/subjects/${encodeURIComponent(subject)}`, { token: adminKey }), 200);
    const far = (tenant: string, id: string) => ({ id, tenantId: tenant, widgetId, request: true });
    await sql`SELECT pg_notify('ga_conversations_gone', ${JSON.stringify({ i: "another", c: [far("tenant_x", "conv_elsewhere"), far(tenantId, "conv_far")] })})`;
    await sql`SELECT pg_notify('ga_conversations_gone', 'not one of ours')`;
    type Told = { conversationId: string; widgetId: string; request: boolean; kind: string };
    const told = async (res: Response, last: string) =>
      (await readEvents<Told>(res, (e) => e.some((x) => x.data?.conversationId === last), 6000)).filter((x) => x.event === "changed").map((x) => x.data!);
    const a = await told(sa!, "conv_far");
    expect(a.map((x) => x.conversationId).sort()).toEqual([mine.id, theirs.id, erased.id, plain, "conv_far"].sort());
    expect(a.every((x) => x.kind === "update" && x.widgetId === widgetId && x.request === (x.conversationId !== plain))).toBe(true);
    expect((await told(sb!, there.id)).map((x) => x.conversationId)).toEqual([there.id]);
  });

  it("tells of no conversation deleted once its person's sites changed: the stream ends instead", async () => {
    const [bruno, carla] = [await person("bruno60@shop.example", "agent", [widgetId]), await person("carla60@shop.example", "agent", [widgetId])];
    const r = await request();
    const [sb, sc] = await Promise.all([bruno, carla].map((p) => req("GET", "/v1/admin/conversations/events", { token: p.token })));
    await sql`UPDATE console_users SET widget_scope = ${[otherWidget]} WHERE id = ${bruno.id}`;
    expect((await req("DELETE", `/v1/admin/conversations/${r.id}`, { token: adminKey })).status).toBe(204);
    const at = Date.now();
    const read = async (res: Response) => (await readEvents<{ conversationId: string }>(res, (e) => e.some((x) => x.event), 6000)).filter((x) => x.event).map((x) => x.data!.conversationId);
    const [b, c] = await Promise.all([read(sb!).then((told) => ({ told, after: Date.now() - at })), read(sc!)]);
    expect(c).toEqual([r.id]);
    expect(b.told).toEqual([]);
    // Ended, not merely quiet.
    expect(b.after).toBeLessThan(5000);
  });

  it("ends a stream with nothing to tell soon after its person's sites changed, so the page reads its list again", async () => {
    const bruno = await person("bruno59@shop.example", "agent", [otherWidget]);
    const carla = await person("carla59@shop.example", "agent", [otherWidget]);
    const open = (token: string) => req("GET", "/v1/admin/conversations/events", { token });
    const [sb, sc] = await Promise.all([open(bruno.token), open(carla.token)]);
    await sql`UPDATE console_users SET widget_scope = ${[widgetId]} WHERE id = ${bruno.id}`;
    const at = Date.now();
    const lasts = async (res: Response) => (await readEvents(res, () => false, 18_000), Date.now() - at);
    const [ended, goes] = await Promise.all([lasts(sb), lasts(sc)]);
    expect(ended).toBeLessThan(17_000);
    expect(goes).toBeGreaterThanOrEqual(17_500);
    // Opened again: the mark says whether the person sees something else now, however the last stream ended.
    const mark = (res: Response) => res.headers.get("x-stream-rights");
    const [again, same] = await Promise.all([open(bruno.token), open(carla.token)]);
    expect(mark(sb)).toMatch(/^[\w-]{22}$/);
    expect(mark(again)).not.toBe(mark(sb));
    expect(mark(same)).toBe(mark(sc));
    for (const res of [again, same]) await res.body?.cancel();
  }, 30_000);

  it("ends an open stream before the next event once its sign-in, key, role or sites changed", async () => {
    const anna = await person("anna15@shop.example", "agent");
    const bruno = await person("bruno15@shop.example", "agent", [otherWidget]);
    const carla = await person("carla15@shop.example", "agent");
    const k = generateAdminKey();
    await insertAdminKey(sql, tenantId, "robot15", k.hash, k.prefix);
    const r = await request(otherWidget);
    await json(req("POST", `/v1/admin/conversations/${r.id}/assign`, { token: carla.token, body: {} }), 200);
    const open = async (token: string, path: string) => {
      const res = await req("GET", path, { token });
      expect(res.status).toBe(200);
      return res;
    };
    const inbox = "/v1/admin/conversations/events";
    const one = `/v1/admin/conversations/${r.id}/events`;
    const streams = {
      bruno: [await open(bruno.token, inbox), await open(bruno.token, one)],
      anna: [await open(anna.token, inbox), await open(anna.token, one)],
      robot: [await open(k.key, inbox), await open(k.key, one)],
      carla: [await open(carla.token, inbox), await open(carla.token, one)],
    };
    // Bruno no longer works on that site, Anna signed out, the robot's key was revoked; Carla is as she was.
    await sql`UPDATE console_users SET widget_scope = ${[widgetId]} WHERE id = ${bruno.id}`;
    await endSession(sql, anna.token);
    await sql`UPDATE admin_keys SET revoked_at = now() WHERE prefix = ${k.prefix}`;
    await json(req("POST", `/v1/conversations/${r.id}/messages`, { token: r.token, body: { content: "Grazie" } }), 201);
    const read = async (res: Response) => {
      const at = Date.now();
      const events = (await readEvents<{ conversationId?: string; conversation_id?: string }>(res, (e) => e.some((x) => x.event), 5000)).filter((x) => x.event);
      return { events, at };
    };
    const [inboxOf, oneOf] = [0, 1].map((i) => (who: keyof typeof streams) => read(streams[who][i]!));
    // Carla is told on both streams: the message did reach them.
    expect((await inboxOf!("carla")).events.length).toBeGreaterThan(0);
    expect((await oneOf!("carla")).events.length).toBeGreaterThan(0);
    for (const who of ["bruno", "anna", "robot"] as const) {
      for (const read of [inboxOf!, oneOf!]) {
        const { events, at } = await read(who);
        expect(events, who).toEqual([]);
        // Ended, not merely quiet.
        expect(Date.now() - at, who).toBeLessThan(4500);
      }
    }
    // Opened again, each is answered with what it may see now.
    expect((await req("GET", one, { token: bruno.token })).status).toBe(404);
    expect((await req("GET", inbox, { token: anna.token })).status).toBe(401);
    expect((await req("GET", inbox, { token: k.key })).status).toBe(401);
    await json(req("POST", `/v1/admin/conversations/${r.id}/release`, { token: adminKey, body: { resolve: true } }), 200);
  });

  it("writes nothing more of a batch once access changed while one of its writes waited for a slow connection", async () => {
    const bruno = await person("bruno19@shop.example", "agent", [otherWidget]);
    const r = await request(otherWidget);
    await json(req("POST", `/v1/admin/conversations/${r.id}/assign`, { token: bruno.token, body: {} }), 200);
    const before = ids.position(tenantId, await s.bus.lastConversationEventId(r.id));
    const words = ["primo", "secondo", "terzo", "quarto", "quinto", "sesto"];
    for (const w of words) await json(req("POST", `/v1/conversations/${r.id}/messages`, { token: r.token, body: { content: `Messaggio ${w}` } }), 201);
    // Both streams resume after the messages were written; nothing reads them yet, so their writes wait.
    const one = await req("GET", `/v1/admin/conversations/${r.id}/events`, { token: bruno.token, headers: { "last-event-id": before } });
    const inbox = await req("GET", "/v1/admin/conversations/events", { token: bruno.token, headers: { "last-event-id": before } });
    expect([one.status, inbox.status]).toEqual([200, 200]);
    await new Promise((ok) => setTimeout(ok, 1500));
    await sql`UPDATE console_users SET widget_scope = ${[widgetId]} WHERE id = ${bruno.id}`;
    await new Promise((ok) => setTimeout(ok, 400));
    const frames = await readEvents<{ data?: { message?: { content?: string } } }>(one, () => false, 4000);
    const said = JSON.stringify(frames);
    // What was handed over before the change may have gone; nothing after it.
    expect(said).not.toContain("Messaggio quinto");
    expect(said).not.toContain("Messaggio sesto");
    const changes = (await readEvents(inbox, () => false, 4000)).filter((x) => x.event === "changed");
    expect(changes.length).toBeLessThan(words.length);
    await json(req("POST", `/v1/admin/conversations/${r.id}/release`, { token: adminKey, body: { resolve: true } }), 200);
  });

  it("reads a session held in the browser's cookie again the same way", async () => {
    const bruno = await person("bruno16@shop.example", "agent", [otherWidget]);
    const c = await createCookieSession(sql, { userId: bruno.id }, { method: "sso", factor: null, hours: 1, ip: null, userAgent: null });
    const session = (await findCookieSession(sql, c.token, 0))!;
    const vars: Record<string, unknown> = {
      actor: { type: "user", id: bruno.id, name: "bruno16", email: null, role: "agent", tenantId, widgetScope: [otherWidget] },
      tenantId,
      cookieSession: session,
      consoleToken: c.token,
    };
    const still = streamAccess({ get: (k: string) => vars[k], req: { header: () => undefined } } as never, s);
    expect(await still()).toBe(true);
    await sql`UPDATE console_users SET role = 'viewer' WHERE id = ${bruno.id}`;
    expect(await still()).toBe(false);
    await sql`UPDATE console_users SET role = 'agent', widget_scope = ${[widgetId]} WHERE id = ${bruno.id}`;
    expect(await still()).toBe(false);
    await sql`UPDATE console_users SET widget_scope = ${[otherWidget]} WHERE id = ${bruno.id}`;
    expect(await still()).toBe(true);
    await sql`UPDATE console_users SET disabled = true WHERE id = ${bruno.id}`;
    expect(await still()).toBe(false);
  });

  it("closes only a request still handled as its person saw it, by a person or a key", async () => {
    const anna = await person("anna8@shop.example", "agent");
    const carla = await person("carla8@shop.example", "agent");
    const seen = async (id: string) => (await admin("GET", `/conversations/${id}`)).assignment as string;
    const close = (id: string, ifAssignment: string, status: number) => json(req("POST", `/v1/admin/conversations/${id}/release`, { token: anna.token, body: { resolve: true, ifAssignment } }), status);
    // Anna saw it waiting; Carla took it while Anna's question was open.
    const r = await request();
    const waiting = await seen(r.id);
    await json(req("POST", `/v1/admin/conversations/${r.id}/assign`, { token: carla.token, body: {} }), 200);
    expect((await close(r.id, waiting, 409)).error.details).toMatchObject({ reason: "already_handled", assignee: "carla8" });
    expect(await admin("GET", `/conversations/${r.id}`)).toMatchObject({ mode: "human", assignee: { id: carla.id } });
    // A console page from before 1.0.55 sends nothing to compare: refused, to be reloaded; Carla keeps it.
    const old = await json(req("POST", `/v1/admin/conversations/${r.id}/release`, { token: anna.token, body: { resolve: true } }), 409);
    expect(old.error.details).toMatchObject({ reason: "refresh" });
    expect(await admin("GET", `/conversations/${r.id}`)).toMatchObject({ mode: "human", assignee: { id: carla.id } });
    // As seen now (handled by Carla): closed.
    expect(await close(r.id, await seen(r.id), 200)).toMatchObject({ mode: "assistant", handoffEnded: "resolved" });
    // An admin key without it: as before 1.0.55.
    const bare = await request();
    expect(await admin("POST", `/conversations/${bare.id}/release`, { resolve: true })).toMatchObject({ mode: "assistant", handoffEnded: "resolved" });
    // A key handles it; another key takes it over by force while Anna's question is open: no person's id to compare, the token still differs.
    const k = generateAdminKey();
    await insertAdminKey(sql, tenantId, "desk8", k.hash, k.prefix);
    const keyed = await request();
    await json(req("POST", `/v1/admin/conversations/${keyed.id}/assign`, { token: adminKey, body: { displayName: "Bridge" } }), 200);
    const byKey = await seen(keyed.id);
    await json(req("POST", `/v1/admin/conversations/${keyed.id}/assign`, { token: k.key, body: { displayName: "Desk", force: true } }), 200);
    expect((await close(keyed.id, byKey, 409)).error.details).toMatchObject({ reason: "already_handled", assignee: "Desk" });
    expect(await admin("GET", `/conversations/${keyed.id}`)).toMatchObject({ mode: "human", assignee: { id: null, name: "Desk" } });
    // Taken and handed back meanwhile: it changed, and is left as it is.
    const back = await request();
    const before = await seen(back.id);
    await json(req("POST", `/v1/admin/conversations/${back.id}/assign`, { token: carla.token, body: {} }), 200);
    await releaseAs(carla.token, back.id, false);
    expect((await close(back.id, before, 409)).error.details).toMatchObject({ reason: "request_changed" });
    expect(await admin("GET", `/conversations/${back.id}`)).toMatchObject({ mode: "assistant", handoffEnded: "released" });
    // Anna took it over again in another tab: the same person, a new take-over; the page that saw her first one learns it.
    await json(req("POST", `/v1/admin/conversations/${back.id}/assign`, { token: anna.token, body: {} }), 200);
    const first = await seen(back.id);
    await releaseAs(anna.token, back.id, false);
    await json(req("POST", `/v1/admin/conversations/${back.id}/assign`, { token: anna.token, body: {} }), 200);
    expect((await close(back.id, first, 409)).error.details).toMatchObject({ reason: "request_changed" });
    for (const id of [keyed.id, back.id]) await json(req("POST", `/v1/admin/conversations/${id}/release`, { token: adminKey, body: { resolve: true } }), 200);
  });

  it("says who closed a request: a person by their name, a key by its name, nobody while it is open again", async () => {
    const anna = await person("anna24@shop.example", "agent");
    const closedBy = async (id: string) => (await admin("GET", `/conversations/${id}`)).handoffResolvedBy;
    // Closed with nobody closing it, as an idle channel's request or a wait that ran out is.
    const closedByNobody = (id: string) =>
      sql`UPDATE conversations SET mode = 'assistant', assignee_id = NULL, assignee_key_id = NULL, assignee_name = NULL, assigned_at = NULL, handoff_resolved_at = now() WHERE id = ${id}`;
    const r = await request();
    await json(req("POST", `/v1/admin/conversations/${r.id}/assign`, { token: anna.token, body: {} }), 200);
    await releaseAs(anna.token, r.id, true);
    expect(await closedBy(r.id)).toBe("anna24");
    // Taken over again, so open again: nobody has closed it, also once it is closed by nobody.
    await json(req("POST", `/v1/admin/conversations/${r.id}/assign`, { token: anna.token, body: {} }), 200);
    expect(await closedBy(r.id)).toBeNull();
    await closedByNobody(r.id);
    expect(await closedBy(r.id)).toBeNull();
    // A key that handled it under a name closes it: that name.
    await json(req("POST", `/v1/admin/conversations/${r.id}/assign`, { token: adminKey, body: { displayName: "Sportello" } }), 200);
    await json(req("POST", `/v1/admin/conversations/${r.id}/release`, { token: adminKey, body: { resolve: true } }), 200);
    expect(await closedBy(r.id)).toBe("Sportello");
    // The person asks again: open, nobody has closed it, also once it is closed by nobody.
    await json(req("POST", `/v1/conversations/${r.id}/handoff`, { token: r.token, body: { reason: "Ancora io" } }), 200);
    expect(await closedBy(r.id)).toBeNull();
    await closedByNobody(r.id);
    expect(await closedBy(r.id)).toBeNull();
    // A key that never handled it closes it: the key's own name. Handed back: nobody.
    await json(req("POST", `/v1/conversations/${r.id}/handoff`, { token: r.token, body: { reason: "Di nuovo" } }), 200);
    await json(req("POST", `/v1/admin/conversations/${r.id}/release`, { token: adminKey, body: { resolve: true } }), 200);
    expect(await closedBy(r.id)).toBe("bridge");
    const back = await request();
    await json(req("POST", `/v1/admin/conversations/${back.id}/assign`, { token: anna.token, body: {} }), 200);
    await releaseAs(anna.token, back.id, false);
    expect(await closedBy(back.id)).toBeNull();
  });

  it("tells a take-over from one in the same millisecond, and is not changed by what does not change the handling", async () => {
    const anna = await person("anna21@shop.example", "agent");
    const seen = async (id: string) => (await admin("GET", `/conversations/${id}`)).assignment as string;
    const r = await request();
    await json(req("POST", `/v1/admin/conversations/${r.id}/assign`, { token: anna.token, body: {} }), 200);
    await sql`UPDATE conversations SET assigned_at = date_trunc('milliseconds', assigned_at) + interval '100 microseconds' WHERE id = ${r.id}`;
    const first = await seen(r.id);
    // What is not the handling (the title, the last activity, the same mode written again) leaves it as it was read.
    await sql`UPDATE conversations SET title = 'Altro titolo', updated_at = now(), mode = mode WHERE id = ${r.id}`;
    expect(await seen(r.id)).toBe(first);
    // Anna takes it over again in another tab within the same millisecond: same person, same time to the millisecond.
    await sql`UPDATE conversations SET assigned_at = assigned_at + interval '500 microseconds' WHERE id = ${r.id}`;
    const second = await seen(r.id);
    expect(second).not.toBe(first);
    const close = (ifAssignment: string, status: number) => json(req("POST", `/v1/admin/conversations/${r.id}/release`, { token: anna.token, body: { resolve: true, ifAssignment } }), status);
    expect((await close(first, 409)).error.details).toMatchObject({ reason: "request_changed" });
    // Every take-over changes it, also one that writes nothing new.
    const [{ before }] = await sql<{ before: number }[]>`SELECT assignment_rev AS before FROM conversations WHERE id = ${r.id}`;
    await json(req("POST", `/v1/admin/conversations/${r.id}/assign`, { token: anna.token, body: {} }), 200);
    const [{ after }] = await sql<{ after: number }[]>`SELECT assignment_rev AS after FROM conversations WHERE id = ${r.id}`;
    expect(after).toBe(before + 1);
    expect(await close(await seen(r.id), 200)).toMatchObject({ mode: "assistant", handoffEnded: "resolved" });
    expect(second).not.toBe(await seen(r.id));
  });
});

/** Read SSE frames from a streaming response until `until` matches or the time runs out. */
async function readEvents<T>(res: Response, until: (events: { id: string | null; event: string; data: T | null }[]) => boolean, ms: number) {
  const reader = res.body!.pipeThrough(new TextDecoderStream()).getReader();
  const events: { id: string | null; event: string; data: T | null }[] = [];
  let buf = "";
  const deadline = Date.now() + ms;
  try {
    while (Date.now() < deadline && !until(events)) {
      const r = await Promise.race([reader.read(), new Promise<null>((ok) => setTimeout(() => ok(null), Math.max(0, deadline - Date.now())))]);
      if (!r || r.done) break;
      buf += r.value;
      let i: number;
      while ((i = buf.indexOf("\n\n")) >= 0) {
        const block = buf.slice(0, i);
        buf = buf.slice(i + 2);
        const get = (f: string) => block.split("\n").find((l) => l.startsWith(`${f}:`))?.slice(f.length + 1).trim() ?? null;
        const data = get("data");
        events.push({ id: get("id"), event: get("event") ?? "", data: data ? (JSON.parse(data) as T) : null });
      }
    }
  } finally {
    await reader.cancel().catch(() => {});
  }
  return events;
}
