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
import { type AlertConversation, type AlertDeps, deliverOperatorAlert } from "../src/inbox/alerts.js";
import type { OperatorHours } from "@m-ai-a/protocol";
import { deliverOperatorEscalation, dueAt, escalationRecipients, openFor, queueEscalation } from "../src/inbox/escalation.js";
import { sendReminders } from "../src/inbox/reminders.js";
import { JobWorker, type JobRow } from "../src/knowledge/jobs.js";
import { newId } from "../src/lib/ids.js";
import { createLogger } from "../src/lib/log.js";
import { ModelRegistry } from "../src/models/registry.js";
import { createServices } from "../src/services.js";
import { putJobBack } from "./fixtures/finishedJob.js";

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

describe("an escalation's reminder time counts within the group's hours", () => {
  const range = [{ from: "09:00", to: "12:30" }];
  const weekdays = { mon: range, tue: range, wed: range, thu: range, fri: range, sat: [], sun: [] };
  const office = (more: Partial<OperatorHours> = {}) => ({ timeZone: "Europe/Rome", weekly: weekdays, exceptions: [], ...more }) as unknown as OperatorHours;
  const at = (iso: string, hours: OperatorHours | null) => dueAt(hours, 15, new Date(iso))?.toISOString() ?? null;

  it("inside the hours with enough time left: the reminder time later", () => {
    // Tuesday 10:00 in Rome (UTC+1): 10:15.
    expect(at("2026-12-15T09:00:00Z", office())).toBe("2026-12-15T09:15:00.000Z");
  });

  it("10 minutes before closing: the 5 minutes left after the next opening", () => {
    // Tuesday 12:20: 10 minutes until 12:30, then Wednesday 09:05.
    expect(at("2026-12-15T11:20:00Z", office())).toBe("2026-12-16T08:05:00.000Z");
  });

  it("at night: the reminder time after the next opening", () => {
    expect(at("2026-12-15T21:00:00Z", office())).toBe("2026-12-16T08:15:00.000Z");
  });

  it("closed days in between: a holiday and a weekend are skipped", () => {
    const holiday = office({ exceptions: [{ date: "2026-12-16", yearly: false, ranges: [], note: null }] } as never);
    expect(at("2026-12-15T11:20:00Z", holiday)).toBe("2026-12-17T08:05:00.000Z");
    // Friday 12:20: Monday 09:05.
    expect(at("2026-12-18T11:20:00Z", office())).toBe("2026-12-21T08:05:00.000Z");
  });

  it("over a night the clocks change: the next opening in local time", () => {
    const daily = office({ weekly: { mon: range, tue: range, wed: range, thu: range, fri: range, sat: range, sun: range } } as never);
    // Saturday 24 October 12:20 summer time (UTC+2); Sunday 09:05 winter time (UTC+1).
    expect(at("2026-10-24T10:20:00Z", daily)).toBe("2026-10-25T08:05:00.000Z");
  });

  it("no hours: the reminder time later; hours that never open: none", () => {
    expect(at("2026-12-15T11:20:00Z", null)).toBe("2026-12-15T11:35:00.000Z");
    expect(at("2026-12-15T11:20:00Z", office({ weekly: { mon: [], tue: [], wed: [], thu: [], fri: [], sat: [], sun: [] } } as never))).toBeNull();
  });
});

describe("an escalation due at a closing still sends", () => {
  const morning = [{ from: "09:00", to: "13:00" }];
  const office = {
    timeZone: "Europe/Rome",
    weekly: { mon: morning, tue: morning, wed: morning, thu: morning, fri: morning, sat: [], sun: [] },
    exceptions: [],
  } as unknown as OperatorHours;
  const closing = Date.parse("2026-12-16T12:00:00Z");
  const min = 60_000;

  it("time that runs out exactly at a closing is due then, not at the next opening", () => {
    // Tuesday 22:00 in Rome with «After 4 hours»: Wednesday 13:00, the closing.
    expect(dueAt(office, 240, new Date("2026-12-15T21:00:00Z"))?.toISOString()).toBe("2026-12-16T12:00:00.000Z");
  });

  it("sends at the closing and a few minutes after it, mid-hours as ever; not well after it", () => {
    expect(openFor(office, new Date(closing), new Date(closing + 500))).toBe(true);
    expect(openFor(office, new Date(closing - 5 * min), new Date(closing + 3 * min))).toBe(true);
    expect(openFor(office, new Date(closing - 5 * min), new Date(closing + 20 * min))).toBe(false);
    expect(openFor(office, new Date(closing - 60 * min), new Date(closing - 59 * min))).toBe(true);
    // Due while closed, or queued before the due time was kept: only while open.
    expect(openFor(office, new Date(closing + 60 * min), new Date(closing + 61 * min))).toBe(false);
    expect(openFor(office, null, new Date(closing + 500))).toBe(false);
    // Open now: it sends whatever the due time (queued before it was kept, or run well late on a later opening).
    expect(openFor(office, null, new Date(closing - 30 * min))).toBe(true);
    expect(openFor(office, new Date(closing - 24 * 60 * min - 5 * min), new Date(closing - 30 * min))).toBe(true);
    expect(openFor(null, null, new Date(closing + 500))).toBe(true);
  });
});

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
  type Job = { id: string; payload: { conversationId: string; teamId: string; since: string; due?: string }; status: string; due_in: number };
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
    const [r] = await sql<{ number: number }[]>`SELECT number FROM request_numbers WHERE conversation_id = ${conv}`;
    expect(payload).toEqual({ v: 1, kind: "request", title: "Nuova richiesta", body: `n. ${r!.number} · Sito main`, conversationId: conv, view: "waiting", event: `reminder:${conv}:${teams.anagrafe}:${job!.payload.since}`, who: `${tenantId}:${people.otto.id}` });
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

  /** The request alerts queued so far, sent: what they say they are about, as the list the console's tab reads names it too. */
  const alertsOf = async (conv: string) => {
    received.length = 0;
    const alerts = new JobWorker(sql, deps.log, { operator_alert: (job) => deliverOperatorAlert(deps, job).then(() => {}) });
    while (await alerts.tick(["operator_alert"]));
    const l = (await admin("GET", "/conversations?handoff=waiting&sort=waiting_oldest&limit=200")).items.find((c: { id: string }) => c.id === conv);
    const names = new Set(received.map((r) => browsers[r.path.slice(1)]!.open(r.body).event));
    expect([...names]).toEqual([`request:${conv}:${l.team.id}:${l.assignment}:${l.handoffNotifiedAt}`]);
    return { name: [...names][0], assignment: l.assignment as string };
  };

  it("a request moved to another group and back is a new alert to the first one, also in the list the console's tab reads", async () => {
    const { conv } = await waiting(teams.anagrafe);
    const first = await alertsOf(conv);
    await admin("POST", `/conversations/${conv}/transfer`, { teamId: teams.tributi });
    const moved = await alertsOf(conv);
    await admin("POST", `/conversations/${conv}/transfer`, { teamId: teams.anagrafe });
    const back = await alertsOf(conv);
    // Each move counts as a change of the request: a page read before it cannot close it.
    expect(new Set([first.assignment, moved.assignment, back.assignment]).size).toBe(3);
    expect(new Set([first.name, moved.name, back.name]).size).toBe(3);
  });

  it("a request the visitor asks again after ten minutes is a new alert, also in the list the console's tab reads", async () => {
    const { token, conv } = await waiting(teams.anagrafe);
    await sql`UPDATE conversations SET handoff_at = handoff_at - interval '11 minutes', handoff_notified_at = handoff_notified_at - interval '11 minutes' WHERE id = ${conv}`;
    // Its alert goes as it is now: the ask is made older, not the alert.
    await sql`UPDATE jobs SET payload = payload - 'entry' WHERE type = 'operator_alert'`;
    const first = await alertsOf(conv);
    await json(req("POST", `/v1/conversations/${conv}/handoff`, { token, body: { reason: VISITOR_TEXT } }), 200);
    const again = await alertsOf(conv);
    expect(again.assignment).toBe(first.assignment);
    expect(again.name).not.toBe(first.name);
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
    // The group closed since: nothing. Today and tomorrow are closed days, as shortly before midnight the reminder is due tomorrow.
    const day = (n: number) => new Date(Date.now() + n * 86_400_000).toISOString().slice(0, 10);
    const [today, tomorrow] = [day(0), day(1)];
    const closedOn = (date: string) => ({ date, yearly: false, ranges: [], note: null });
    const allDay = [{ from: "00:00", to: "23:59" }];
    const week = { mon: allDay, tue: allDay, wed: allDay, thu: allDay, fri: allDay, sat: allDay, sun: allDay };
    await sql`UPDATE teams SET hours = ${sql.json({ timeZone: "UTC", weekly: week, exceptions: [closedOn(today), closedOn(tomorrow)] })} WHERE id = ${teams.tributi}`;
    expect(await runDue()).toEqual([]);
    // A request that comes while it is closed is due the reminder time after it opens.
    const late = await waiting(teams.anagrafe);
    await admin("POST", `/conversations/${late.conv}/transfer`, { teamId: teams.tributi });
    const opens = (Date.parse(`${tomorrow}T00:00:00Z`) + 86_400_000 - Date.now()) / 1000;
    const [, due] = await escalations(late.conv);
    expect(due!.payload.teamId).toBe(teams.tributi);
    expect(due!.due_in).toBeGreaterThan(opens + 14 * 60);
    expect(due!.due_in).toBeLessThanOrEqual(opens + 15 * 60);
    await admin("POST", `/conversations/${late.conv}/release`, { resolve: true });
    await sql`UPDATE teams SET hours = NULL`;
    await putJobBack(sql, back[2]!.id, "queued");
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
  /** Hours every day, `from` to `to` minutes from `now`, in a fixed zone where it is about noon: they never wrap past midnight. */
  const noonHours = (from: number, to: number, now: Date) => {
    const shift = 12 - now.getUTCHours();
    const timeZone = shift === 0 ? "Etc/GMT" : shift > 0 ? `Etc/GMT-${shift}` : `Etc/GMT+${-shift}`;
    const m = 12 * 60 + now.getUTCMinutes();
    const hhmm = (x: number) => `${String(Math.floor(x / 60)).padStart(2, "0")}:${String(x % 60).padStart(2, "0")}`;
    const r = [{ from: hhmm(m + from), to: hhmm(m + to) }];
    return { timeZone, weekly: { mon: r, tue: r, wed: r, thu: r, fri: r, sat: r, sun: r }, exceptions: [] };
  };

  it("a request that comes shortly before the group closes is due the rest of its reminder time after it opens again", async () => {
    // Open from an hour ago until 5 minutes from now, every day.
    await sql`UPDATE teams SET hours = ${sql.json(noonHours(-60, 5, new Date()))} WHERE id = ${teams.anagrafe}`;
    const { conv } = await waiting(teams.anagrafe);
    // What is left after the closing (15 minutes less the open time before it) runs from tomorrow's opening, 23 h 55 min
    // after the closing less the hour before: 82,500 s plus 900 s from the arrival.
    const [job] = await escalations(conv);
    expect(job!.due_in).toBeGreaterThan(82_500 + 900 - 15);
    expect(job!.due_in).toBeLessThanOrEqual(82_500 + 900);
    // The due time travels with the job, for delivery at a closing.
    expect(Math.abs((Date.parse(job!.payload.due!) - Date.now()) / 1000 - job!.due_in)).toBeLessThan(5);
    // Run now, while the group is still open: it sends.
    expect(await runDue()).toEqual(["/otto"]);
  });

  it("sends one due exactly at the group's closing and run just after it; not one well after a closing", async () => {
    const { conv } = await waiting(teams.anagrafe);
    const [job] = await sql<{ tenant_id: string; payload: Record<string, unknown> }[]>`
      DELETE FROM jobs WHERE type = 'operator_escalation' AND payload->>'conversationId' = ${conv} RETURNING tenant_id, payload`;
    const now = new Date();
    const closing = new Date(now);
    closing.setUTCSeconds(0, 0);
    const at = (due: Date) => ({ ...job!, payload: { ...job!.payload, due: due.toISOString() } });
    // Closed since this minute began; due at that closing.
    await sql`UPDATE teams SET hours = ${sql.json(noonHours(-60, 0, now))} WHERE id = ${teams.anagrafe}`;
    expect(await deliverOperatorEscalation(deps, at(closing))).toBe(1);
    // Due 5 minutes before a closing 20 minutes ago: closed, nothing.
    await sql`UPDATE teams SET hours = ${sql.json(noonHours(-80, -20, now))} WHERE id = ${teams.anagrafe}`;
    expect(await deliverOperatorEscalation(deps, at(new Date(closing.getTime() - 25 * 60_000)))).toBe(0);
  });

  it("a request asked again after a hand-back is due the reminder time after the new ask, not at once", async () => {
    const { token, conv } = await waiting(teams.anagrafe);
    await admin("POST", `/conversations/${conv}/assign`, {}, 200, people.aldo.token);
    await admin("POST", `/conversations/${conv}/release`, { resolve: false });
    // Handed back an hour ago: the queue lists it from then, the visitor asks again now.
    await sql`UPDATE conversations SET handoff_at = handoff_at - interval '2 hours', handoff_released_at = now() - interval '1 hour' WHERE id = ${conv}`;
    await sql`DELETE FROM jobs`;
    await json(req("POST", `/v1/conversations/${conv}/handoff`, { token, body: { reason: VISITOR_TEXT, teamId: teams.anagrafe } }), 200);
    const [job] = await escalations(conv);
    expect(job!.due_in).toBeGreaterThan(15 * 60 - 15);
    expect(job!.due_in).toBeLessThanOrEqual(15 * 60);
  });

  it("sends nothing once «No reminder» is chosen after it was queued", async () => {
    const { conv } = await waiting(teams.anagrafe);
    expect((await escalations(conv)).length).toBe(1);
    await admin("PUT", "/handoff-mail", { addresses: [], reminderMinutes: null });
    expect(await runDue()).toEqual([]);
  });

  it("concurrent queuing for one arrival queues one job", async () => {
    for (let round = 0; round < 4; round++) {
      const { conv } = await waiting(teams.anagrafe);
      await sql`DELETE FROM jobs`;
      await Promise.all(Array.from({ length: 4 }, () => queueEscalation(sql, { id: conv, tenant_id: tenantId }, deps.log)));
      expect((await escalations(conv)).length, `round ${round}`).toBe(1);
    }
  });

  it("sends nothing for a deleted conversation, and queues nothing where nobody turned alerts on", async () => {
    const { conv } = await waiting(teams.anagrafe);
    await sql`UPDATE conversations SET deleted_at = now() WHERE id = ${conv}`;
    expect(await runDue()).toEqual([]);
    await sql`DELETE FROM operator_push_devices WHERE tenant_id = ${tenantId}`;
    try {
      const quiet = await waiting(teams.anagrafe);
      expect(await escalations(quiet.conv)).toEqual([]);
    } finally {
      for (const name of ["tina", "otto", "olga", "aldo"] as const) await computer(name, people[name]);
    }
  });

  it("with the e-mail reminder on: the group's members get the e-mail and no escalation, administrators outside it the escalation and no e-mail, each once", async () => {
    // Everyone turned the e-mail reminder on before the request (its own setting, 5 minutes on this server).
    for (const name of ["tina", "otto", "olga", "aldo"] as const) {
      await sql`INSERT INTO operator_reminders (user_id, tenant_id, since) VALUES (${people[name].id}, ${tenantId}, now() - interval '2 hours')`;
    }
    const mails: string[] = [];
    const mailer = { configured: true, send: async (m: { to: string }) => void mails.push(m.to.split("-")[0]!) };
    const remind = () => sendReminders({ sql, mailer: mailer as never, log: deps.log, cfg: { ...deps.cfg, OPERATOR_REMINDER_MINUTES: 5 } });
    try {
      // The escalation's time is the office e-mail's reminder: 30 minutes, not the e-mail reminder's 5.
      await admin("PUT", "/handoff-mail", { addresses: [], reminderMinutes: 30 });
      const { conv } = await waiting(teams.anagrafe);
      const [queued] = await escalations(conv);
      expect(queued!.due_in).toBeGreaterThan(30 * 60 - 15);
      expect(queued!.due_in).toBeLessThanOrEqual(30 * 60);
      // An hour later, past both, still waiting.
      await sql`UPDATE conversations SET handoff_at = handoff_at - interval '1 hour' WHERE id = ${conv}`;
      await sql`DELETE FROM jobs`;
      await queueEscalation(sql, { id: conv, tenant_id: tenantId }, deps.log);
      // Both run in the same moment: the e-mail to Anagrafe's members, the escalation to the owner outside it.
      const [pushed] = await Promise.all([runDue(), remind()]);
      expect(pushed).toEqual(["/otto"]);
      expect(mails.sort()).toEqual(["aldo", "olga"]);
      // Neither again: no second escalation (queued again or run again), no second e-mail for this wait.
      mails.length = 0;
      await queueEscalation(sql, { id: conv, tenant_id: tenantId }, deps.log);
      expect((await escalations(conv)).length).toBe(1);
      expect(await runDue()).toEqual([]);
      expect(await remind()).toBe(0);
      expect(mails).toEqual([]);
    } finally {
      await sql`DELETE FROM operator_reminders WHERE tenant_id = ${tenantId}`;
      await sql`DELETE FROM operator_reads WHERE tenant_id = ${tenantId}`;
    }
  });

  it("a reminder sent late goes within an hour of the group's opening; later it is given up, with one line in the log that says why", async () => {
    const warned: Record<string, unknown>[] = [];
    const log = { warn: (o: Record<string, unknown>, text: string) => void warned.push({ ...o, text }) } as unknown as AlertDeps["log"];
    const { conv } = await waiting(teams.anagrafe);
    const [job] = await sql<JobRow[]>`SELECT * FROM jobs WHERE type = 'operator_escalation' AND payload->>'conversationId' = ${conv}`;
    const late = (ms: number) => ({ ...job!, payload: { ...job!.payload, due: new Date(Date.now() - ms).toISOString() } });
    const minute = 60_000;
    received.length = 0;
    expect(await deliverOperatorEscalation({ ...deps, log }, late(61 * minute))).toBe(0);
    expect(await deliverOperatorEscalation({ ...deps, log }, late(24 * 60 * minute))).toBe(0);
    expect(received).toEqual([]);
    expect(warned).toEqual(Array(2).fill({ job: job!.id, type: "operator_escalation", computers: 1, reason: "due more than 60 minutes of the group's hours ago", text: "an operator alert was given up" }));
    expect(await deliverOperatorEscalation({ ...deps, log }, late(59 * minute))).toBe(1);
    expect(received.map((r) => r.path)).toEqual(["/otto"]);

    // Its time counts in the opening hours: due 5 minutes before yesterday's closing, the group open again for half an hour.
    const now = new Date();
    const yesterday = late(24 * 60 * minute - 55 * minute);
    await sql`UPDATE teams SET hours = ${sql.json(noonHours(-30, 60, now))} WHERE id = ${teams.anagrafe}`;
    expect(await deliverOperatorEscalation({ ...deps, log }, yesterday)).toBe(1);
    warned.length = 0;
    await sql`UPDATE teams SET hours = ${sql.json(noonHours(-70, 60, now))} WHERE id = ${teams.anagrafe}`;
    expect(await deliverOperatorEscalation({ ...deps, log }, yesterday)).toBe(0);
    // Closed by the time it goes: said too.
    await sql`UPDATE teams SET hours = ${sql.json(noonHours(-80, -20, now))} WHERE id = ${teams.anagrafe}`;
    expect(await deliverOperatorEscalation({ ...deps, log }, late(25 * minute))).toBe(0);
    expect(warned.map((w) => w.reason)).toEqual(["due more than 60 minutes of the group's hours ago", "its group closed before it went"]);
    // The request itself came yesterday, shortly before the closing: it waits, and is not called new.
    await sql`UPDATE teams SET hours = ${sql.json(noonHours(-30, 60, now))} WHERE id = ${teams.anagrafe}`;
    await sql`UPDATE conversations SET handoff_at = ${yesterday.payload.due as string}::timestamptz, handoff_asked_at = NULL WHERE id = ${conv}`;
    await sql`DELETE FROM jobs`;
    await queueEscalation(sql, { id: conv, tenant_id: tenantId }, deps.log);
    expect(await runDue()).toEqual(["/otto"]);
    expect(browsers.otto!.open(received[0]!.body)).toMatchObject({ kind: "request", title: "Richiesta ancora in attesa", conversationId: conv });
    // Taken meanwhile: nothing to give up, nothing said.
    warned.length = 0;
    await sql`UPDATE conversations SET mode = 'human', assignee_id = ${people.aldo.id} WHERE id = ${conv}`;
    expect(await deliverOperatorEscalation({ ...deps, log }, late(24 * 60 * minute))).toBe(0);
    expect(warned).toEqual([]);
  });

  it("a reminder its push service refused for now is sent once more, in a job of its own", async () => {
    const { conv } = await waiting(teams.anagrafe);
    await sql`DELETE FROM jobs WHERE type <> 'operator_escalation'`;
    let answer = 503;
    let calls = 0;
    const send = async () => (calls++, answer);
    const w = new JobWorker(sql, deps.log as never, { operator_escalation: (job) => deliverOperatorEscalation({ ...deps, send, services: new Map() }, job).then(() => {}) });
    await sql`UPDATE jobs SET run_after = now()`;
    expect(await w.tick()).toBe(true);
    expect((await escalations(conv)).map((j) => [j.status, Math.round(j.due_in / 5) * 5])).toEqual([["succeeded", expect.any(Number)], ["queued", 30]]);
    // The visitor asks again meanwhile: no other is queued for the same arrival.
    await queueEscalation(sql, { id: conv, tenant_id: tenantId }, deps.log);
    expect(await escalations(conv)).toHaveLength(2);
    answer = 201;
    await sql`UPDATE jobs SET run_after = now() WHERE status = 'queued'`;
    while (await w.tick());
    expect(calls).toBe(2);
    expect((await escalations(conv)).map((j) => j.status)).toEqual(["succeeded", "succeeded"]);
  });

  it("where the key pair cannot be read, fails for a request that still waits and closes quietly for one already taken", async () => {
    const { conv } = await waiting(teams.anagrafe);
    const [job] = await sql<{ tenant_id: string; payload: Record<string, unknown> }[]>`
      DELETE FROM jobs WHERE type = 'operator_escalation' AND payload->>'conversationId' = ${conv} RETURNING tenant_id, payload`;
    const said: string[] = [];
    const log = { ...deps.log, warn: (_: unknown, text: string) => void said.push(text) } as unknown as AlertDeps["log"];
    const blind = { ...deps, log, key: randomBytes(32) };
    received.length = 0;
    await expect(deliverOperatorEscalation(blind, job!)).rejects.toThrow(/SECRET_KEY/);
    expect(said).toHaveLength(1);
    expect(said[0]).toMatch(/SECRET_KEY.*SECRET_KEY_PREVIOUS/);
    // Alerts switched off on this server: not a failure.
    expect(await deliverOperatorEscalation({ ...blind, cfg: { ...deps.cfg, WEB_PUSH: false } }, job!)).toBe(0);
    await sql`UPDATE conversations SET mode = 'human', assignee_id = ${people.aldo.id} WHERE id = ${conv}`;
    expect(await deliverOperatorEscalation(blind, job!)).toBe(0);
    expect(said).toHaveLength(1);
    expect(received).toEqual([]);
  });

  it("reads the request again before each batch of computers: one taken while slow push services answer sends no more", async () => {
    const more: Person[] = [];
    for (let i = 0; i < 8; i++) {
      const p = await person(`amm${i}`, "admin");
      await computer(`amm${i}`, p);
      more.push(p);
    }
    try {
      const { conv } = await waiting(teams.anagrafe);
      const [job] = await sql<{ tenant_id: string; payload: Record<string, unknown> }[]>`
        DELETE FROM jobs WHERE type = 'operator_escalation' AND payload->>'conversationId' = ${conv} RETURNING tenant_id, payload`;
      // Otto and the eight: nine computers, two batches. Aldo takes it while the first batch is sent.
      let first = true;
      const send: NonNullable<AlertDeps["send"]> = async () => {
        if (first) {
          first = false;
          await sql`UPDATE conversations SET mode = 'human', assignee_id = ${people.aldo.id} WHERE id = ${conv}`;
        }
        return 201;
      };
      expect(await deliverOperatorEscalation({ ...deps, send }, job!)).toBe(8);
    } finally {
      await sql`UPDATE console_users SET disabled = true WHERE id = ANY(${more.map((p) => p.id)})`;
    }
  });
});
