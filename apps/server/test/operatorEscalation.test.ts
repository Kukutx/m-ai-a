/**
 * A group's request nobody takes (1.0.55): after the reminder time the administrators its request alert did not reach
 * get that alert, once, only while the request still waits in the same group since the same arrival. Needs
 * TEST_DATABASE_URL (the schema is dropped and recreated); skipped otherwise.
 */
import { createDecipheriv, createECDH, hkdfSync, randomBytes } from "node:crypto";
import { createServer, type Server } from "node:http";
import type { AddressInfo } from "node:net";
import { afterAll, beforeAll, beforeEach, describe, expect, it } from "vitest";
import { generateAdminKey } from "../src/auth/adminKey.js";
import { createLoginCode, createUser, redeemLoginCode } from "../src/auth/console.js";
import { loadConfig } from "../src/config.js";
import { createSql, type Sql } from "../src/db/pool.js";
import { migrate } from "../src/db/migrate.js";
import { createTenant, insertAdminKey } from "../src/db/store.js";
import { createApp } from "../src/http/app.js";
import type { Services } from "../src/http/env.js";
import { forgetPushKeys, type AlertConversation, type AlertDeps } from "../src/inbox/alerts.js";
import { deliverOperatorEscalation, escalationRecipients, queueEscalation } from "../src/inbox/escalation.js";
import { JobWorker } from "../src/knowledge/jobs.js";
import { newId } from "../src/lib/ids.js";
import { createLogger } from "../src/lib/log.js";
import { ModelRegistry } from "../src/models/registry.js";
import { createServices } from "../src/services.js";

const DB = process.env.TEST_DATABASE_URL;
const ORIGIN = "https://www.example.org";
const VISITOR_TEXT = "Il mio codice fiscale è RSSMRA80A01H501U, chi mi aiuta?";

/** A browser's side of a subscription, and how it reads a push (RFC 8291, aes128gcm). */
function browser(endpoint: string) {
  const ecdh = createECDH("prime256v1");
  ecdh.generateKeys();
  const auth = randomBytes(16);
  const subscription = { endpoint, keys: { p256dh: ecdh.getPublicKey().toString("base64url"), auth: auth.toString("base64url") } };
  const open = (body: Buffer): Record<string, unknown> => {
    const salt = body.subarray(0, 16);
    const idlen = body[20]!;
    const serverKey = body.subarray(21, 21 + idlen);
    const record = body.subarray(21 + idlen);
    const info = Buffer.concat([Buffer.from("WebPush: info\0"), ecdh.getPublicKey(), serverKey]);
    const ikm = Buffer.from(hkdfSync("sha256", ecdh.computeSecret(serverKey), auth, info, 32));
    const cek = Buffer.from(hkdfSync("sha256", ikm, salt, Buffer.from("Content-Encoding: aes128gcm\0"), 16));
    const nonce = Buffer.from(hkdfSync("sha256", ikm, salt, Buffer.from("Content-Encoding: nonce\0"), 12));
    const d = createDecipheriv("aes-128-gcm", cek, nonce);
    d.setAuthTag(record.subarray(record.length - 16));
    const plain = Buffer.concat([d.update(record.subarray(0, record.length - 16)), d.final()]);
    let end = plain.length - 1;
    while (end >= 0 && plain[end] === 0) end--;
    return JSON.parse(plain.subarray(0, end).toString("utf8"));
  };
  return { subscription, open };
}

// Each test makes several requests and moves through the API: more than the default time on a busy machine.
describe.skipIf(!DB)("escalation of a group's request nobody takes (postgres)", { timeout: 60_000 }, () => {
  let sql: Sql;
  let s: Services;
  let app: ReturnType<typeof createApp>;
  let deps: AlertDeps;
  let worker: JobWorker;
  let adminKey: string;
  let tenantId: string;
  let pushService: Server;
  let pushUrl: string;
  const sites: Record<"main" | "other", string> = {} as never;
  const received: { path: string; body: Buffer }[] = [];
  const browsers: Record<string, ReturnType<typeof browser>> = {};
  type Person = { id: string; token: string };
  const people: Record<"tina" | "otto" | "olga" | "aldo", Person> = {} as never;
  const teams: Record<"tributi" | "anagrafe", string> = {} as never;

  const req = (method: string, path: string, opts: { token?: string; body?: unknown; origin?: string | null } = {}) =>
    app.request(path, {
      method,
      headers: {
        ...(opts.origin === null ? {} : { origin: ORIGIN }),
        ...(opts.token ? { authorization: `Bearer ${opts.token}` } : {}),
        ...(opts.body !== undefined ? { "content-type": "application/json" } : {}),
      },
      body: opts.body !== undefined ? JSON.stringify(opts.body) : undefined,
    });
  const json = async (res: Response | Promise<Response>, status?: number) => {
    const r = await res;
    const text = await r.text();
    if (status !== undefined) expect(r.status, text).toBe(status);
    return text ? JSON.parse(text) : null;
  };
  const admin = (method: string, path: string, body?: unknown, status = 200, token = adminKey) =>
    json(req(method, `/v1/admin${path}`, { token, body, origin: token === adminKey ? null : ORIGIN }), status);
  const person = async (name: string, role: "agent" | "editor" | "viewer" | "admin" | "owner", tenant = tenantId, widgetScope: string[] | null = null): Promise<Person> => {
    const u = await createUser(sql, tenant, { email: `${name}-${Math.random().toString(36).slice(2, 8)}@example.org`, name, role, widgetScope });
    const token = (await redeemLoginCode(sql, await createLoginCode(sql, u!.id), 1, { ip: null, userAgent: null }))!.token;
    return { id: u!.id, token };
  };
  /** Alerts turned on at this person's computer, whose pushes reach the test's push service at /<name>. */
  const computer = async (name: string, p: Person) => {
    browsers[name] = browser(`${pushUrl}/${name}`);
    await json(req("PUT", "/v1/admin/me/alerts/device", { token: p.token, body: { subscription: browsers[name]!.subscription, language: "it" } }), 200);
  };
  /** A visitor of the main site whose request for a person waits, in group `teamId` (null: the general queue). */
  const waiting = async (teamId: string | null) => {
    const token = (await json(req("POST", "/v1/sessions", { body: { widgetId: sites.main, anonymousId: `esc-${Math.random().toString(36).slice(2)}-abcdefghijkl` } }), 201)).token as string;
    const conv = (await json(req("POST", "/v1/conversations", { token, body: {} }), 201)).id as string;
    await sql`INSERT INTO messages ${sql({ id: newId("msg"), tenant_id: tenantId, conversation_id: conv, role: "user", content: VISITOR_TEXT, status: "complete" })}`;
    await json(req("POST", `/v1/conversations/${conv}/handoff`, { token, body: { reason: VISITOR_TEXT, teamId } }), 200);
    return { token, conv };
  };
  type Job = { id: string; payload: { conversationId: string; teamId: string; since: string }; status: string; due_in: number };
  const escalations = (conv?: string) =>
    sql<Job[]>`SELECT id, payload, status, extract(epoch FROM run_after - now())::float AS due_in FROM jobs
      WHERE type = 'operator_escalation' ${conv ? sql`AND payload->>'conversationId' = ${conv}` : sql``} ORDER BY created_at, id`;
  /** The escalations queued so far made due, and run as the worker runs them; the paths their pushes reached. */
  const runDue = async () => {
    received.length = 0;
    await sql`UPDATE jobs SET run_after = now() WHERE type = 'operator_escalation' AND status = 'queued'`;
    while (await worker.tick(["operator_escalation"]));
    return received.map((r) => r.path).sort();
  };
  const row = async (conv: string) =>
    (await sql<AlertConversation[]>`SELECT id, tenant_id, widget_id, mode, assignee_id, team_id FROM conversations WHERE id = ${conv}`)[0]!;

  beforeAll(async () => {
    pushService = createServer((r, res) => {
      const chunks: Buffer[] = [];
      r.on("data", (c: Buffer) => chunks.push(c));
      r.on("end", () => {
        received.push({ path: r.url ?? "", body: Buffer.concat(chunks) });
        res.writeHead(201).end();
      });
    });
    await new Promise<void>((ok) => pushService.listen(0, "127.0.0.1", ok));
    pushUrl = `http://127.0.0.1:${(pushService.address() as AddressInfo).port}`;

    sql = createSql(DB!, 6);
    await sql.unsafe("DROP SCHEMA IF EXISTS public CASCADE; CREATE SCHEMA public;");
    await migrate(sql);
    const cfg = loadConfig({ SECRET_KEY: "test-secret-key-0123456789abcdefghijkl", DATABASE_URL: DB, LOG_LEVEL: "silent", SERVE_WIDGET: "false", SERVE_CONSOLE: "false", PUBLIC_BASE_URL: "https://assist.example.org", DEFAULT_DAILY_TOKEN_BUDGET: "0", OUTBOUND_ALLOW_PRIVATE_NETWORKS: "true" });
    const models = new ModelRegistry({ deployments: [{ id: "extractive", provider: "builtin-extractive" }], aliases: { standard: ["extractive"] } });
    const log = createLogger("silent");
    s = createServices(cfg, { sql, log, models });
    await s.bus.listen();
    app = createApp(s);
    deps = { sql, log, cfg, key: s.secretsKey };
    worker = new JobWorker(sql, log, { operator_escalation: (job) => deliverOperatorEscalation(deps, job).then(() => {}) });
    forgetPushKeys();
    tenantId = await createTenant(sql, "Ente di prova");
    const k = generateAdminKey();
    await insertAdminKey(sql, tenantId, "test", k.hash, k.prefix);
    adminKey = k.key;
    for (const site of ["main", "other"] as const) {
      const a = await admin("POST", "/assistants", { name: `Assistente ${site}`, mainLanguage: "it", handoff: { enabled: true, message: "Un operatore ti risponderà.", url: null, label: null } }, 201);
      sites[site] = (await admin("POST", "/widgets", { assistantId: a.id, name: `Sito ${site}`, allowedOrigins: [ORIGIN], defaultLocale: "it" }, 201)).widget.id;
    }
    await admin("PUT", "/saved-replies/greeting", { enabled: false });
    // Tributi: Tina (who answers) and Otto (an owner); Anagrafe: Aldo (who answers) and Olga (an administrator).
    people.tina = await person("tina", "agent");
    people.otto = await person("otto", "owner");
    people.olga = await person("olga", "admin");
    people.aldo = await person("aldo", "agent");
    teams.tributi = (await admin("POST", "/teams", { name: "Tributi", description: "TARI e IMU", hours: null, contacts: null, memberIds: [people.tina.id, people.otto.id] }, 201)).id;
    teams.anagrafe = (await admin("POST", "/teams", { name: "Anagrafe", description: "Certificati", hours: null, contacts: null, memberIds: [people.aldo.id, people.olga.id] }, 201)).id;
    for (const name of ["tina", "otto", "olga", "aldo"] as const) await computer(name, people[name]);
  });

  beforeEach(async () => {
    await sql`UPDATE conversations SET mode = 'assistant', assignee_id = NULL, handoff_resolved_at = now() WHERE tenant_id = ${tenantId} AND handoff_at IS NOT NULL AND handoff_resolved_at IS NULL`;
    await sql`DELETE FROM jobs`;
    await sql`DELETE FROM handoff_mail_settings`;
    await sql`UPDATE teams SET hours = NULL`;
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

  it("alerts once, after the reminder time, the administrators the request alert did not reach, without the visitor's words", async () => {
    const { conv } = await waiting(teams.anagrafe);
    // Queued with the request, due after the reminder (15 minutes unless the organization chose another).
    const [job, ...more] = await escalations(conv);
    expect(more).toEqual([]);
    expect(job!.payload).toMatchObject({ conversationId: conv, teamId: teams.anagrafe });
    expect(job!.due_in).toBeGreaterThan(14 * 60);
    expect(job!.due_in).toBeLessThanOrEqual(15 * 60);
    // Not before it is due.
    expect(await worker.tick(["operator_escalation"])).toBe(false);
    // Queued again for the same arrival (the visitor asks again, a contact is left): still one.
    await queueEscalation(sql, { id: conv, tenant_id: tenantId }, deps.log);
    expect((await escalations(conv)).length).toBe(1);

    // Anagrafe's alert went to Aldo and Olga: the escalation goes to Otto, the administrator it did not reach.
    expect(await runDue()).toEqual(["/otto"]);
    const payload = browsers.otto!.open(received[0]!.body);
    expect(payload).toEqual({ v: 1, kind: "request", title: "Nuova richiesta", body: "Sito main", conversationId: conv, view: "waiting" });
    expect(JSON.stringify(payload)).not.toContain("RSSMRA80A01H501U");

    // Sent once: one done counts as queued.
    await queueEscalation(sql, { id: conv, tenant_id: tenantId }, deps.log);
    expect((await escalations(conv)).map((j) => j.status)).toEqual(["succeeded"]);
    expect(await runDue()).toEqual([]);

    // The organization's reminder time; «No reminder»: none.
    await admin("PUT", "/handoff-mail", { addresses: [], reminderMinutes: 5 });
    const five = await waiting(teams.anagrafe);
    expect((await escalations(five.conv))[0]!.due_in).toBeLessThanOrEqual(5 * 60);
    await admin("PUT", "/handoff-mail", { addresses: [], reminderMinutes: null });
    const none = await waiting(teams.anagrafe);
    expect(await escalations(none.conv)).toEqual([]);
    // The general queue's alert reaches every administrator already: none there.
    await admin("PUT", "/handoff-mail", { addresses: [], reminderMinutes: 15 });
    const general = await waiting(null);
    expect(await escalations(general.conv)).toEqual([]);
  });

  it("sends nothing once the request is taken, moved or closed, and escalates a move in its new group", async () => {
    const taken = await waiting(teams.tributi);
    const moved = await waiting(teams.tributi);
    const closed = await waiting(teams.tributi);
    expect((await escalations()).length).toBe(3);
    await admin("POST", `/conversations/${taken.conv}/assign`, {}, 200, people.tina.token);
    await admin("POST", `/conversations/${moved.conv}/transfer`, { teamId: teams.anagrafe, note: "Per l'anagrafe" });
    await admin("POST", `/conversations/${closed.conv}/release`, { resolve: true });
    // Only the move's own escalation sends: Anagrafe's alert reached Aldo and Olga, so Otto gets it.
    expect((await escalations(moved.conv)).map((j) => j.payload.teamId)).toEqual([teams.tributi, teams.anagrafe]);
    expect(await runDue()).toEqual(["/otto"]);
    expect(JSON.stringify(browsers.otto!.open(received[0]!.body))).toContain(moved.conv);

    // Moved back to Tributi: a new arrival there, escalated again (to Olga, whom Tributi's alert did not reach).
    await admin("POST", `/conversations/${moved.conv}/transfer`, { teamId: teams.tributi });
    const back = await escalations(moved.conv);
    expect(back.length).toBe(3);
    expect(back[2]!.payload.teamId).toBe(teams.tributi);
    expect(back[2]!.payload.since).not.toBe(back[0]!.payload.since);
    // The group closed since (today is a closed day, it opens at midnight UTC): nothing.
    const today = new Date().toISOString().slice(0, 10);
    const allDay = [{ from: "00:00", to: "23:59" }];
    const week = { mon: allDay, tue: allDay, wed: allDay, thu: allDay, fri: allDay, sat: allDay, sun: allDay };
    await sql`UPDATE teams SET hours = ${sql.json({ timeZone: "UTC", weekly: week, exceptions: [{ date: today, yearly: false, ranges: [], note: null }] })} WHERE id = ${teams.tributi}`;
    expect(await runDue()).toEqual([]);
    // A request that comes while it is closed is due the reminder time after it opens.
    const late = await waiting(teams.anagrafe);
    await admin("POST", `/conversations/${late.conv}/transfer`, { teamId: teams.tributi });
    const opens = (Date.parse(`${today}T00:00:00Z`) + 86_400_000 - Date.now()) / 1000;
    const [, due] = await escalations(late.conv);
    expect(due!.payload.teamId).toBe(teams.tributi);
    expect(due!.due_in).toBeGreaterThan(opens + 14 * 60);
    expect(due!.due_in).toBeLessThanOrEqual(opens + 15 * 60);
    await admin("POST", `/conversations/${late.conv}/release`, { resolve: true });
    await sql`UPDATE teams SET hours = NULL`;
    await sql`UPDATE jobs SET status = 'queued' WHERE id = ${back[2]!.id}`;
    expect(await runDue()).toEqual(["/olga"]);

    // Moved away and back before any is due: only the latest arrival's escalation sends, once.
    const twice = await waiting(teams.tributi);
    await admin("POST", `/conversations/${twice.conv}/transfer`, { teamId: teams.anagrafe });
    await admin("POST", `/conversations/${twice.conv}/transfer`, { teamId: teams.tributi });
    expect((await escalations(twice.conv)).length).toBe(3);
    expect(await runDue()).toEqual(["/olga"]);
  });

  it("goes only to administrators who were not alerted: not to people who cannot change the settings, disabled ones or another organization's", async () => {
    const agnes = await person("agnes", "agent");
    const edo = await person("edo", "editor");
    const vera = await person("vera", "viewer");
    const ada = await person("ada", "admin");
    await sql`UPDATE console_users SET disabled = true WHERE id = ${ada.id}`;
    // A stored site limit does not hold for administrators (they reach every site through the settings), as for every alert.
    const sara = await person("sara", "admin", tenantId, [sites.other]);
    const elsewhere = await createTenant(sql, "Altro ente");
    await person("elena", "admin", elsewhere);
    const { conv } = await waiting(teams.tributi);
    const r = await row(conv);
    // Tributi's alert reached Tina and Otto: Olga and Sara, not Agnes, Edo, Vera, Ada or Elena.
    expect((await escalationRecipients(sql, r)).sort()).toEqual([people.olga.id, sara.id].sort());
    for (const p of [agnes, edo, vera, ada]) expect(await escalationRecipients(sql, r)).not.toContain(p.id);
    // A group without members: its alert went to everyone who may answer, administrators too, so nobody is left.
    const empty = (await admin("POST", "/teams", { name: "Servizi sociali", description: "", hours: null, contacts: null, memberIds: [] }, 201)).id;
    expect(await escalationRecipients(sql, { ...r, team_id: empty })).toEqual([]);
    // Agnes, at her computer, gets nothing: only Olga's and Sara's computers do (Sara turned none on).
    await computer("agnes", agnes);
    expect(await runDue()).toEqual(["/olga"]);
    await admin("DELETE", `/teams/${empty}`, undefined, 204);
  });
});
