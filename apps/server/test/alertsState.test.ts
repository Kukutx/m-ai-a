/**
 * What administrators see of the alerts with the console closed (1.0.56), on a real database (TEST_DATABASE_URL; the
 * schema is dropped and recreated): who of those who answer requests gets them, and whether a request made now would be
 * heard by nobody. Each organization by itself, and nobody else is told.
 */
import { createECDH, randomBytes } from "node:crypto";
import { afterAll, beforeAll, beforeEach, describe, expect, it, vi } from "vitest";
import { generateAdminKey } from "../src/auth/adminKey.js";
import { createLoginCode, createUser, endSession, redeemLoginCode } from "../src/auth/console.js";
import { createTenant, insertAdminKey } from "../src/db/store.js";
import { createApp } from "../src/http/app.js";
import { pushKeys } from "../src/inbox/alerts.js";
import { deriveKey, encrypt } from "../src/lib/crypto.js";
import { createMailer, type Mailer } from "../src/lib/mail.js";
import { createWebhook, newWebhookSecret } from "../src/webhooks/webhooks.js";
import { consoleApp, TestMailer, type ConsoleApp } from "./fixtures/consoleApp.js";

const DB = process.env.TEST_DATABASE_URL;

describe.skipIf(!DB)("the state of the alerts, for administrators (postgres)", () => {
  let t: ConsoleApp;
  let site: string;
  let otherSite: string;
  let assistant: string;
  let n = 0;

  /** A browser's push subscription, as the console sends it. */
  const subscription = () => {
    const ecdh = createECDH("prime256v1");
    ecdh.generateKeys();
    return { endpoint: `https://fcm.googleapis.com/fcm/send/${++n}`, keys: { p256dh: ecdh.getPublicKey().toString("base64url"), auth: randomBytes(16).toString("base64url") } };
  };
  const turnOn = async (token: string) => expect((await t.call(token, "PUT", "/me/alerts/device", { subscription: subscription(), language: "it" })).status).toBe(200);
  const alertsOf = async (token: string) => {
    const r = await t.call(token, "GET", "/users");
    expect(r.status).toBe(200);
    return new Map((r.body as { id: string; alertsOn?: boolean }[]).map((u) => [u.id, u.alertsOn]));
  };
  /** As t.user, noted as signed in, as the sign-in page does. */
  const person: ConsoleApp["user"] = async (...who) => {
    const p = await t.user(...who);
    await t.sql`UPDATE console_users SET last_login_at = now() WHERE id = ${p.id}`;
    return p;
  };
  /** `attention.nobodyAlerted`, or "absent". */
  const nobody = async (token: string) => {
    const r = await t.call(token, "GET", "/overview?days=7&tz=UTC");
    expect(r.status).toBe(200);
    return "nobodyAlerted" in r.body.attention ? r.body.attention.nobodyAlerted : "absent";
  };
  const requests = async (enabled: boolean, tenantId = t.tenantId) => t.sql`UPDATE assistants SET handoff = jsonb_set(handoff, '{enabled}', ${t.sql.json(enabled)}) WHERE tenant_id = ${tenantId}`;
  const makeSite = async (key: string, name: string, assistantId?: string) => {
    const a = assistantId ?? (await t.call(key, "POST", "/assistants", { name: "Help", handoff: { enabled: true, message: "A person will join.", url: null, label: null }, followUps: false, queryRewrite: false })).body.id;
    const w = await t.call(key, "POST", "/widgets", { assistantId: a, name, allowedOrigins: ["https://shop.example"] });
    expect(w.status, JSON.stringify(w.body)).toBe(201);
    return { assistant: a as string, site: w.body.widget.id as string };
  };

  beforeAll(async () => {
    t = await consoleApp(DB!);
    // As the server does at start-up (main.ts).
    await pushKeys({ sql: t.sql, cfg: t.s.cfg, key: t.s.secretsKey, log: t.s.log }, { make: true });
    ({ assistant, site } = await makeSite(t.adminKey, "Shop"));
    ({ site: otherSite } = await makeSite(t.adminKey, "Other site", assistant));
  });
  /** The same on a server with another mailer. */
  const nobodyWith = async (mailer: Mailer, token: string) => {
    const r = await createApp({ ...t.s, mailer }).request("/v1/admin/overview?days=7&tz=UTC", { headers: { authorization: `Bearer ${token}` } });
    return ((await r.json()) as { attention: { nobodyAlerted?: boolean } }).attention.nobodyAlerted;
  };
  const day = [{ from: "00:00", to: "24:00" }];
  const always = { timeZone: "UTC", weekly: { mon: day, tue: day, wed: day, thu: day, fri: day, sat: day, sun: day } };
  /** Closed now, and for three days. */
  const closed = () => ({ timeZone: "UTC", weekly: {}, exceptions: [{ date: new Date(Date.now() + 3 * 86_400_000).toISOString().slice(0, 10), ranges: [{ from: "09:00", to: "10:00" }] }] });
  const hours = async (h: object | null) => expect((await t.admin("PUT", "/operator-hours", { hours: h })).status).toBe(200);
  const officeMail = async (...addresses: string[]) => expect((await t.admin("PUT", "/handoff-mail", { addresses })).status).toBe(200);
  /** A mail server that is set and does not answer. */
  const deadMail = () => createMailer({ SMTP_URL: "smtp://127.0.0.1:1", MAIL_FROM: "Console <no-reply@example.com>" });

  beforeEach(async () => {
    await t.sql`DELETE FROM console_users`;
    await t.sql`DELETE FROM webhooks`;
    await t.sql`DELETE FROM teams`;
    await t.sql`DELETE FROM team_settings`;
    await t.sql`DELETE FROM handoff_mail_settings`;
    await t.sql`UPDATE tenants SET operator_hours = NULL`;
    await t.sql`UPDATE assistants SET handoff = jsonb_set(handoff, '{confirm}', 'false') - 'teamIds'`;
    await t.sql`UPDATE widgets SET paused_at = NULL`;
    await requests(true);
  });
  afterAll(async () => {
    await t?.close();
  });

  it("says of each person who may answer whether their alerts are on", async () => {
    const owner = await person("owner");
    const [anna, bruno, editor, gone] = [await person("agent"), await person("agent"), await person("editor"), await person("agent")];
    await t.sql`UPDATE console_users SET disabled = true WHERE id = ${gone.id}`;
    await turnOn(anna.token);
    const seen = await alertsOf(owner.token);
    // Undefined for who cannot answer: another role, a disabled account.
    expect([anna, bruno, owner, editor, gone].map((p) => seen.get(p.id))).toEqual([true, false, false, undefined, undefined]);
    // The administrator's key sees it too: it manages the same organization's people.
    expect((await alertsOf(t.adminKey)).get(anna.id)).toBe(true);
    // Two computers, and then one of them gone (signed out there): still on.
    const other = (await redeemLoginCode(t.sql, await createLoginCode(t.sql, anna.id), 1, { ip: null, userAgent: null }))!.token;
    await turnOn(other);
    await endSession(t.sql, anna.token);
    expect((await alertsOf(owner.token)).get(anna.id)).toBe(true);
    await endSession(t.sql, other);
    expect((await alertsOf(owner.token)).get(anna.id)).toBe(false);
  });

  it("counts only the computers alerts reach now", async () => {
    const owner = await person("owner");
    const anna = await person("agent");
    await turnOn(anna.token);
    expect([(await alertsOf(owner.token)).get(anna.id), await nobody(owner.token)]).toEqual([true, false]);
    // Her sign-in there ended by itself.
    await t.sql`UPDATE console_sessions SET expires_at = now() - interval '1 second' WHERE user_id = ${anna.id}`;
    expect([(await alertsOf(owner.token)).get(anna.id), await nobody(owner.token)]).toEqual([false, true]);
    await t.sql`UPDATE console_sessions SET expires_at = now() + interval '1 hour' WHERE user_id = ${anna.id}`;
    expect(await nobody(owner.token)).toBe(false);
    // Her computer saved under a SECRET_KEY this server does not have.
    await t.sql`UPDATE operator_push_devices SET subscription = ${encrypt(deriveKey("another-secret-key-0123456789abcdefgh", "x"), "{}")}`;
    expect([(await alertsOf(owner.token)).get(anna.id), await nobody(owner.token)]).toEqual([false, true]);
  });

  it("does not count a computer where what was sent never arrived, nor says anything of who never signed in", async () => {
    const owner = await person("owner");
    const anna = await person("agent");
    await turnOn(anna.token);
    // Newly registered, nothing sent yet: on.
    expect([(await alertsOf(owner.token)).get(anna.id), await nobody(owner.token)]).toEqual([true, false]);
    await t.sql`UPDATE operator_push_devices SET failures = 1`;
    expect([(await alertsOf(owner.token)).get(anna.id), await nobody(owner.token)]).toEqual([false, true]);
    // One arrived there: a failure after it says nothing yet.
    await t.sql`UPDATE operator_push_devices SET last_sent_at = now()`;
    expect([(await alertsOf(owner.token)).get(anna.id), await nobody(owner.token)]).toEqual([true, false]);
    const invited = await createUser(t.sql, t.tenantId, { email: "invited@acme.example", name: null, role: "agent" });
    const seen = await alertsOf(owner.token);
    expect([seen.has(invited!.id), seen.get(invited!.id)]).toEqual([true, undefined]);
  });

  it("says nothing while the office gets an e-mail about requests, unless the mail server is not set or does not work", async () => {
    const owner = await person("owner");
    expect(await nobody(owner.token)).toBe(true);
    await officeMail("office@acme.example");
    expect(await nobody(owner.token)).toBe(false);
    expect(await nobodyWith(new TestMailer(false), owner.token)).toBe(true);
    // Nothing known of it yet: the page does not wait for the mail server, and the next one knows.
    const dead = deadMail();
    expect(await nobodyWith(dead, owner.token)).toBe(false);
    await vi.waitFor(async () => expect(await nobodyWith(dead, owner.token)).toBe(true), 10_000);
    // The addresses taken away: the e-mail is off.
    await officeMail();
    expect(await nobody(owner.token)).toBe(true);
  });

  it("says nothing while a webhook takes the requests", async () => {
    const owner = await person("owner");
    const hook = await createWebhook(t.sql, t.s.secretsKey, t.tenantId, { url: "https://helpdesk.example/hooks", description: "", events: ["handoff.requested"], enabled: true }, newWebhookSecret());
    expect(await nobody(owner.token)).toBe(false);
    await t.sql`UPDATE webhooks SET enabled = false`;
    expect(await nobody(owner.token)).toBe(true);
    await t.sql`UPDATE webhooks SET enabled = true, events = '{message.completed}'`;
    expect(await nobody(owner.token)).toBe(true);
    // Its secret cannot be read: nothing is sent.
    await t.sql`UPDATE webhooks SET events = '{handoff.requested}', secret = ${encrypt(deriveKey("another-secret-key-0123456789abcdefgh", "x"), "s")} WHERE id = ${hook.id}`;
    expect(await nobody(owner.token)).toBe(true);
  });

  it("says nothing outside the operator hours: a message waits for the opening, or only the contacts are shown", async () => {
    const owner = await person("owner");
    await hours({ ...closed(), outsideHours: "contact" });
    expect(await nobody(owner.token)).toBe(false);
    await hours({ ...closed(), outsideHours: "message" });
    expect(await nobody(owner.token)).toBe(false);
    // Open, with nobody told.
    await hours({ ...always, outsideHours: "contact" });
    expect(await nobody(owner.token)).toBe(true);
  });

  it("looks at a group's own hours and people as the alerts do", async () => {
    const owner = await person("owner");
    const [member, other] = [await person("agent"), await person("agent")];
    await hours({ ...closed(), outsideHours: "contact" });
    const team = await t.admin("POST", "/teams", { name: "Tax", description: "", hours: always, contacts: null, memberIds: [member.id] });
    expect(team.status, JSON.stringify(team.body)).toBe(201);
    // The assistant does not offer groups: only the general queue, closed.
    expect(await nobody(owner.token)).toBe(false);
    await t.sql`UPDATE assistants SET handoff = jsonb_set(handoff, '{confirm}', 'true') WHERE tenant_id = ${t.tenantId}`;
    // The group is open: its members are told, not the others.
    expect(await nobody(owner.token)).toBe(true);
    await turnOn(other.token);
    expect(await nobody(owner.token)).toBe(true);
    await turnOn(member.token);
    expect(await nobody(owner.token)).toBe(false);
    // The general queue open too: anyone who may answer is told of its requests.
    await t.sql`DELETE FROM operator_push_devices WHERE user_id = ${member.id}`;
    await hours({ ...always, outsideHours: "contact" });
    expect(await nobody(owner.token)).toBe(false);
  });

  it("counts the groups requests go to by themselves, also of an assistant that does not ask first", async () => {
    const owner = await person("owner");
    const member = await person("agent");
    await hours({ ...closed(), outsideHours: "contact" });
    expect((await t.admin("POST", "/teams", { name: "Tax", description: "", hours: always, contacts: null, memberIds: [member.id] })).status).toBe(201);
    // The visitor chooses on the card, which this assistant does not show: only the general queue, closed.
    expect(await nobody(owner.token)).toBe(false);
    // The first group may have saved the organization's word for groups in the same row.
    await t.sql`INSERT INTO team_settings (tenant_id, choice) VALUES (${t.tenantId}, 'auto') ON CONFLICT (tenant_id) DO UPDATE SET choice = 'auto'`;
    expect(await nobody(owner.token)).toBe(true);
    await turnOn(member.token);
    expect(await nobody(owner.token)).toBe(false);
    // Limited to no group: again only the general queue.
    await t.sql`DELETE FROM operator_push_devices WHERE user_id = ${member.id}`;
    await t.sql`UPDATE assistants SET handoff = jsonb_set(handoff, '{teamIds}', '[]') WHERE tenant_id = ${t.tenantId}`;
    expect(await nobody(owner.token)).toBe(false);
  });

  it("says nothing while somebody who answers has the e-mail reminder on, within the hours and with mail that works", async () => {
    const owner = await person("owner");
    const [agent, editor] = [await person("agent"), await person("editor")];
    const remind = (id: string) => t.sql`INSERT INTO operator_reminders (user_id, tenant_id) VALUES (${id}, ${t.tenantId})`;
    await remind(editor.id);
    expect(await nobody(owner.token)).toBe(true);
    await remind(agent.id);
    expect(await nobody(owner.token)).toBe(false);
    // The last e-mail did not leave: the mail server does not answer.
    const dead = deadMail();
    await expect(dead.send({ to: "someone@acme.example", subject: "s", text: "t" })).rejects.toThrow();
    expect(await nobodyWith(dead, owner.token)).toBe(true);
    // Their address was just refused.
    await t.sql`UPDATE operator_reminders SET refused_at = now(), refusals = 1 WHERE user_id = ${agent.id}`;
    expect(await nobody(owner.token)).toBe(true);
    await t.sql`UPDATE operator_reminders SET refused_at = NULL, refusals = 0`;
    // Reminders keep to the organization's hours, also for a group open longer.
    await hours({ ...closed(), outsideHours: "message" });
    expect(await nobody(owner.token)).toBe(false);
    expect((await t.admin("POST", "/teams", { name: "Tax", description: "", hours: always, contacts: null, memberIds: [agent.id] })).status).toBe(201);
    await t.sql`UPDATE assistants SET handoff = jsonb_set(handoff, '{confirm}', 'true') WHERE tenant_id = ${t.tenantId}`;
    expect(await nobody(owner.token)).toBe(true);
  });

  it("says that nobody would be told only while visitors may ask for a person", async () => {
    const owner = await person("owner");
    const agent = await person("agent");
    expect(await nobody(owner.token)).toBe(true);
    await requests(false);
    expect(await nobody(owner.token)).toBe(false);
    await requests(true);
    // Paused, a site takes no requests.
    await t.sql`UPDATE widgets SET paused_at = now()`;
    expect(await nobody(owner.token)).toBe(false);
    await t.sql`UPDATE widgets SET paused_at = NULL`;
    expect(await nobody(owner.token)).toBe(true);
    await turnOn(agent.token);
    expect(await nobody(owner.token)).toBe(false);
    // Limited to a site that takes no requests: hers reach nobody's request.
    await t.sql`UPDATE console_users SET widget_scope = ${[otherSite]} WHERE id = ${agent.id}`;
    expect(await nobody(owner.token)).toBe(false);
    await t.sql`UPDATE widgets SET paused_at = now() WHERE id = ${otherSite}`;
    expect(await nobody(owner.token)).toBe(true);
    await t.sql`UPDATE console_users SET widget_scope = ${[site]} WHERE id = ${agent.id}`;
    expect(await nobody(owner.token)).toBe(false);
  });

  it("keeps each organization to itself", async () => {
    const owner = await person("owner");
    const agent = await person("agent");
    const elsewhere = await createTenant(t.sql, "Elsewhere");
    const k = generateAdminKey();
    await insertAdminKey(t.sql, elsewhere, "bootstrap", k.hash, k.prefix);
    await makeSite(k.key, "Elsewhere's shop");
    const theirOwner = await person("owner", "owner@elsewhere.example", elsewhere);
    const theirAgent = await person("agent", "agent@elsewhere.example", elsewhere);
    // Theirs on: nothing changes here, and nobody of theirs is listed here.
    await turnOn(theirAgent.token);
    const here = await alertsOf(owner.token);
    expect([...here.keys()].sort()).toEqual([owner.id, agent.id].sort());
    expect([...here.values()]).toEqual([false, false]);
    expect([await nobody(owner.token), await nobody(theirOwner.token)]).toEqual([true, false]);
    expect((await alertsOf(theirOwner.token)).get(theirAgent.id)).toBe(true);
    // Requests on elsewhere only: nothing to say here.
    await requests(false);
    await t.sql`DELETE FROM operator_push_devices`;
    expect([await nobody(owner.token), await nobody(theirOwner.token)]).toEqual([false, true]);
  });

  it("tells only those who manage people, and nothing when the server sends no alerts", async () => {
    const owner = await person("owner");
    const [admin, agent, editor, analyst] = [await person("admin"), await person("agent"), await person("editor"), await person("analyst")];
    expect(await nobody(admin.token)).toBe(true);
    for (const p of [editor, analyst]) expect(await nobody(p.token)).toBe("absent");
    for (const p of [agent, editor, analyst]) expect((await t.call(p.token, "GET", "/users")).status).toBe(403);
    await turnOn(agent.token);
    const quiet = createApp({ ...t.s, cfg: { ...t.s.cfg, WEB_PUSH: false } });
    const get = async (path: string) => (await quiet.request(`/v1/admin${path}`, { headers: { authorization: `Bearer ${owner.token}` } })).json() as Promise<any>;
    expect((await get("/users")).filter((u: object) => "alertsOn" in u)).toEqual([]);
    expect("nobodyAlerted" in (await get("/overview?days=7&tz=UTC")).attention).toBe(false);
  });
});
