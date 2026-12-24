/**
 * The e-mail reminder (1.0.55, inbox/reminders.ts): off for each person until they turn it on, offered only with mail
 * set up; one e-mail per person for the requests that have waited, nobody took and they have not opened (their read
 * position, sent by the console), never with what the visitor wrote; once per request and wait; the alerts' rule of who
 * may answer; never another organization's requests, nothing from a suspended one, nothing outside operator hours.
 */
import { afterAll, beforeAll, beforeEach, describe, expect, it } from "vitest";
import { OperatorHours } from "@m-ai-a/protocol";
import { generateAdminKey } from "../src/auth/adminKey.js";
import { createTenant, insertAdminKey, saveOperatorHours } from "../src/db/store.js";
import { createLogger } from "../src/lib/log.js";
import { newId } from "../src/lib/ids.js";
import { claimReminder, markRead, reminderLink, sendReminders } from "../src/inbox/reminders.js";
import { sendFailure, sendOrError, trySend } from "../src/lib/mail.js";
import { consoleApp, TestMailer, type ConsoleApp } from "./fixtures/consoleApp.js";

const DB = process.env.TEST_DATABASE_URL;
const SECRET = "Mario Rossi, codice fiscale RSSMRA80A01H501U";

/** What reminders.ts holds a person back for after `refusals` failures in a row (on operator_reminders `r`). */
const HOLD_SQL = "LEAST(interval '1 hour', interval '2 minutes' * power(2, GREATEST(LEAST(r.refusals, 10) - 1, 0)))";

/** Send errors as nodemailer gives them. */
const smtpError = (message: string, fields: Record<string, unknown>) => Object.assign(new Error(message), fields);
const addressRefused = (to: string) =>
  smtpError("Can't send mail - all recipients were rejected", { code: "EENVELOPE", command: "RCPT TO", responseCode: 550, response: `550 5.1.1 <${to}>: Recipient address rejected: User unknown` });
/** The mail server failing, whoever the e-mail is for. */
const SERVER_FAILURES = [
  smtpError("Connection closed unexpectedly", { code: "ECONNECTION" }),
  smtpError("connect ECONNREFUSED 127.0.0.1:25", { code: "ESOCKET" }),
  smtpError("Connection timeout", { code: "ETIMEDOUT" }),
  smtpError("Invalid login: 535 5.7.8 Authentication credentials invalid", { code: "EAUTH", command: "AUTH PLAIN", responseCode: 535, response: "535 5.7.8 Authentication credentials invalid" }),
  smtpError("Invalid greeting", { code: "EPROTOCOL", command: "CONN", responseCode: 554, response: "554 5.3.2 Service unavailable" }),
  smtpError("Mail command failed: 553 5.7.1 Sender address rejected", { code: "EENVELOPE", command: "MAIL FROM", responseCode: 553, response: "553 5.7.1 <noreply@console.example.com>: Sender address rejected" }),
  smtpError("Recipient command failed: 421 4.3.2 Service shutting down", { code: "EENVELOPE", command: "RCPT TO", responseCode: 421, response: "421 4.3.2 Service shutting down" }),
  smtpError('Invalid sender "no(reply@example.com"', { code: "EENVELOPE", command: "API" }),
  smtpError("Data command failed: 451 4.3.0 Try again later", { code: "EENVELOPE", command: "DATA", responseCode: 451, response: "451 4.3.0 Try again later" }),
];
/** Neither: the address refused for now, the message refused without naming it, an unknown error. */
const OTHER_FAILURES = (to: string) => [
  smtpError("Recipient command failed: 452 4.2.2 Mailbox full", { code: "EENVELOPE", command: "RCPT TO", responseCode: 452, response: "452 4.2.2 Mailbox full" }),
  smtpError("Recipient command failed: 451 4.3.0 Temporary lookup failure", { code: "EENVELOPE", command: "RCPT TO", responseCode: 451, response: "451 4.3.0 Temporary lookup failure" }),
  smtpError("Recipient command failed: 450 4.7.1 Rate limit", { code: "EENVELOPE", command: "RCPT TO", responseCode: 450, response: "450 4.7.1 Rate limit for the sender" }),
  smtpError("Message failed: 550 5.7.1 Delivery not authorized", { code: "EMESSAGE", command: "DATA", responseCode: 550, response: "550 5.7.1 Delivery not authorized, message refused" }),
  smtpError("Message failed: 554 5.7.1 Message rejected", { code: "EMESSAGE", command: "DATA", responseCode: 554, response: "554 5.7.1 Message rejected as spam" }),
  smtpError("Message failed: 451 4.2.0", { code: "EMESSAGE", command: "DATA", responseCode: 451, response: `451 4.2.0 <${to}>: try again later` }),
  smtpError("No recipients defined", { code: "EENVELOPE", command: "API" }),
  new Error("550 5.1.1 user unknown"),
];

describe("why a send failed (lib/mail.ts sendFailure)", () => {
  const to = "Anna@Shop.example";
  it("the address refused for good, or one the server cannot take", () => {
    expect(sendFailure(addressRefused(to), to)).toBe("address");
    expect(sendFailure(smtpError('Invalid recipient "a\\nb"', { code: "EENVELOPE", command: "API" }), to)).toBe("address");
    // Every recipient malformed: nodemailer 11 names them only in rejectedErrors.
    const malformed = { rejected: ["a@b@c"], rejectedErrors: [smtpError('Invalid recipient "a@b@c"', { code: "EENVELOPE", command: "API" })] };
    expect(sendFailure(smtpError("Can't send mail - none of the recipients is a valid address", { code: "EENVELOPE", command: "API", ...malformed }), to)).toBe("address");
    // Refused after the message, naming the address in another case (some relays check recipients only then).
    expect(sendFailure(smtpError("Message failed: 550 5.1.1", { code: "EMESSAGE", command: "DATA", responseCode: 550, response: "550 5.1.1 <anna@shop.example>: user unknown" }), to)).toBe("address");
  });
  it("the mail server failing, whoever the e-mail is for", () => {
    for (const err of SERVER_FAILURES) expect([err.message, sendFailure(err, to)]).toEqual([err.message, "server"]);
  });
  it("anything else", () => {
    for (const err of OTHER_FAILURES(to)) expect([err.message, sendFailure(err, to)]).toEqual([err.message, "other"]);
    expect(sendFailure(null, to)).toBe("other");
  });
  it("without mail set up nothing is sent, and that is a failure", async () => {
    const off = { configured: false, send: async () => {} };
    const message = { to, subject: "s", text: "t" };
    expect(await trySend(off, { warn: () => {} }, "test", message)).toBe(false);
    expect(await sendOrError(off, { warn: () => {} }, "test", message)).toBeInstanceOf(Error);
  });
});

describe.skipIf(!DB)("e-mail reminders (postgres)", () => {
  let t: ConsoleApp;
  let assistantId: string;
  let siteA: string;
  let siteB: string;
  const log = createLogger("silent");
  const round = () => sendReminders({ sql: t.sql, mailer: t.mail, log, cfg: t.s.cfg });

  beforeAll(async () => {
    t = await consoleApp(DB!);
    assistantId = (await t.admin("POST", "/assistants", { name: "Reminders" })).body.id;
    siteA = (await t.admin("POST", "/widgets", { assistantId, name: "Front desk" })).body.widget.id;
    siteB = (await t.admin("POST", "/widgets", { assistantId, name: "Second site" })).body.widget.id;
  });
  afterAll(async () => {
    await t?.close();
  });
  beforeEach(async () => {
    t.mail.sent = [];
    t.mail.fail = false;
    await t.sql`DELETE FROM conversations`;
    await t.sql`DELETE FROM operator_reminders`;
    await saveOperatorHours(t.sql, t.tenantId, null);
  });

  /** A request for a person that has waited `minutes`, with what the visitor wrote in its title and a message. */
  const waiting = async (minutes: number, widgetId = siteA, tenantId = t.tenantId, assistant = assistantId) => {
    const id = newId("conv");
    await t.sql`
      INSERT INTO conversations (id, tenant_id, assistant_id, widget_id, subject_id, subject_kind, title, handoff_at)
      VALUES (${id}, ${tenantId}, ${assistant}, ${widgetId}, 'anon:visitor', 'anonymous', ${SECRET}, now() - make_interval(mins => ${minutes}))`;
    await t.sql`INSERT INTO messages ${t.sql({ id: newId("msg"), tenant_id: tenantId, conversation_id: id, role: "user", content: SECRET, status: "complete" })}`;
    return id;
  };
  /** A person who turned the reminder on in the console, as if an hour ago (only requests waiting since then count). */
  const remindedPerson = async (role: "agent" | "admin" | "owner" = "agent") => {
    const u = await t.user(role);
    const r = await t.call(u.token, "PUT", "/me/reminders", { on: true, language: "en" });
    expect(r.status).toBe(200);
    expect(r.body).toMatchObject({ on: true, available: true, reason: null, minutes: 5, answers: true });
    await t.sql`UPDATE operator_reminders SET since = now() - interval '1 hour' WHERE user_id = ${u.id}`;
    return u;
  };
  /** A group (1.0.55) with these members, and these requests put in it. */
  const group = async (members: string[], requests: string[] = []) => {
    const id = `team_${newId("t")}`;
    await t.sql`INSERT INTO teams (id, tenant_id, name) VALUES (${id}, ${t.tenantId}, ${id})`;
    for (const m of members) await t.sql`INSERT INTO team_members (tenant_id, team_id, user_id) VALUES (${t.tenantId}, ${id}, ${m})`;
    await t.sql`UPDATE conversations SET team_id = ${id} WHERE id = ANY(${requests})`;
    return id;
  };

  it("is off until the person turns it on, and then reminds once, without the visitor's words", async () => {
    const u = await t.user("agent");
    expect((await t.call(u.token, "GET", "/me/reminders")).body).toEqual({ available: true, reason: null, on: false, minutes: 5, answers: true });
    const id = await waiting(10);
    expect(await round()).toBe(0);
    expect(t.mail.sent).toHaveLength(0);

    await t.call(u.token, "PUT", "/me/reminders", { on: true, language: "it" });
    // Turned on now: a request already waiting is not mailed about (the person is looking at the console).
    expect(await round()).toBe(0);
    await t.sql`UPDATE operator_reminders SET since = now() - interval '1 hour' WHERE user_id = ${u.id}`;
    expect(await round()).toBe(1);
    const [mail] = t.mail.to(u.email);
    expect(mail!.subject).toBe("Una richiesta in attesa: console di Acme");
    expect(mail!.text).toContain("Front desk");
    expect(mail!.text).toContain(reminderLink(t.s.cfg.PUBLIC_BASE_URL, id));
    expect(mail!.text).toContain("https://console.example.com/admin/#/inbox?tab=waiting&c=");
    expect(`${mail!.subject}\n${mail!.text}`).not.toContain("Mario");
    expect(`${mail!.subject}\n${mail!.text}`).not.toContain("RSSMRA");
    // Once per request.
    expect(await round()).toBe(0);
    expect(t.mail.sent).toHaveLength(1);

    // Turned off: nothing more.
    expect((await t.call(u.token, "PUT", "/me/reminders", { on: false })).body.on).toBe(false);
    await waiting(10);
    expect(await round()).toBe(0);
  });

  it("waits for the delay, or less when the wait ends sooner, and forgets requests past a day", async () => {
    const u = await remindedPerson();
    const fresh = await waiting(2);
    await waiting(60 * 25);
    expect(await round()).toBe(0);
    // A wait with a limit that ends within the minute: reminded now.
    await t.sql`INSERT INTO handoff_waits (conversation_id, tenant_id, requested_at, expires_at) VALUES (${fresh}, ${t.tenantId}, now() - interval '2 minutes', now() + interval '30 seconds')`;
    expect(await round()).toBe(1);
    expect(t.mail.to(u.email)[0]!.subject).toBe("A request is waiting: Acme console");
  });

  it("merges the requests due for a person into one e-mail", async () => {
    const u = await remindedPerson();
    await waiting(10);
    await waiting(12, siteB);
    expect(await round()).toBe(1);
    const mails = t.mail.to(u.email);
    expect(mails).toHaveLength(1);
    expect(mails[0]!.subject).toBe("2 requests are waiting: Acme console");
    expect(mails[0]!.text).toContain("Front desk");
    expect(mails[0]!.text).toContain("Second site");
    // Several requests: the link opens the waiting list.
    expect(mails[0]!.text).toContain("/admin/#/inbox?tab=waiting\n");
  });

  it("never reminds a person of what they opened, nor anyone of a request taken", async () => {
    const reader = await remindedPerson();
    const other = await remindedPerson();
    const read = await waiting(10);
    const taken = await waiting(10);
    // The console showed the reader the request (the time of the newest thing on the page).
    const r = await t.call(reader.token, "POST", "/me/reads", { conversationId: read, at: new Date().toISOString() });
    expect(r.body).toEqual({ read: true });
    await t.sql`UPDATE conversations SET mode = 'human', assignee_id = ${other.id}, assigned_at = now() WHERE id = ${taken}`;
    expect(await round()).toBe(1);
    expect(t.mail.to(reader.email)).toHaveLength(0);
    expect(t.mail.to(other.email)).toHaveLength(1);
    expect(t.mail.to(other.email)[0]!.subject).toBe("A request is waiting: Acme console");

    // Handed back after it was read: it waits again, and what was read before does not count.
    t.mail.sent = [];
    await t.sql`UPDATE operator_reads SET read_at = now() - interval '9 minutes' WHERE user_id = ${reader.id} AND conversation_id = ${read}`;
    await t.sql`UPDATE conversations SET handoff_released_at = now() - interval '6 minutes' WHERE id = ${read}`;
    expect(await round()).toBe(1);
    expect(t.mail.to(reader.email)).toHaveLength(1);
  });

  it("a read position only moves forward, is never later than now, and is only for what the person may see", async () => {
    const u = await t.user("agent");
    const scoped = await t.user("agent");
    await t.sql`UPDATE console_users SET widget_scope = ${[siteB]} WHERE id = ${scoped.id}`;
    const id = await waiting(10);
    const at = async (who: string) => (await t.sql<{ read_at: Date }[]>`SELECT read_at FROM operator_reads WHERE user_id = ${who} AND conversation_id = ${id}`)[0]?.read_at ?? null;
    await t.call(u.token, "POST", "/me/reads", { conversationId: id, at: new Date(Date.now() + 3600_000).toISOString() });
    expect((await at(u.id))!.getTime()).toBeLessThanOrEqual(Date.now());
    const first = (await at(u.id))!.getTime();
    await t.call(u.token, "POST", "/me/reads", { conversationId: id, at: new Date(Date.now() - 3600_000).toISOString() });
    expect((await at(u.id))!.getTime()).toBe(first);
    expect((await t.call(scoped.token, "POST", "/me/reads", { conversationId: id, at: new Date().toISOString() })).status).toBe(404);
    expect(await at(scoped.id)).toBeNull();
    // Not a person: refused.
    expect((await t.admin("POST", "/me/reads", { conversationId: id, at: new Date().toISOString() })).status).toBe(403);
    expect((await t.call(u.token, "POST", "/me/reads", { conversationId: id, at: "yesterday" })).status).toBe(400);
  });

  it("goes only to those an alert would go to: who may answer, on that site, not disabled", async () => {
    const onSite = await remindedPerson();
    const elsewhere = await remindedPerson();
    await t.sql`UPDATE console_users SET widget_scope = ${[siteB]} WHERE id = ${elsewhere.id}`;
    const disabled = await remindedPerson();
    await t.sql`UPDATE console_users SET disabled = true WHERE id = ${disabled.id}`;
    // A role that may not answer cannot turn it on, and a row for one is not used.
    const editor = await t.user("editor");
    expect((await t.call(editor.token, "PUT", "/me/reminders", { on: true })).status).toBe(403);
    expect((await t.call(editor.token, "GET", "/me/reminders")).body).toMatchObject({ answers: false, on: false });
    await t.sql`INSERT INTO operator_reminders (user_id, tenant_id, since) VALUES (${editor.id}, ${t.tenantId}, now() - interval '1 hour')`;
    await waiting(10);
    expect(await round()).toBe(1);
    expect(t.mail.sent.map((m) => m.to)).toEqual([onSite.email]);
  });

  it("never mails another organization's requests, and nothing from a suspended one", async () => {
    const mine = await remindedPerson();
    const otherTenant = await createTenant(t.sql, "Other org");
    const k = generateAdminKey();
    await insertAdminKey(t.sql, otherTenant, "bootstrap", k.hash, k.prefix);
    const otherAssistant = (await t.call(k.key, "POST", "/assistants", { name: "Theirs" })).body.id;
    const otherSite = (await t.call(k.key, "POST", "/widgets", { assistantId: otherAssistant, name: "Their site" })).body.widget.id;
    const theirs = await t.user("agent", undefined, otherTenant);
    await t.call(theirs.token, "PUT", "/me/reminders", { on: true });
    await t.sql`UPDATE operator_reminders SET since = now() - interval '1 hour' WHERE user_id = ${theirs.id}`;
    const theirRequest = await waiting(10, otherSite, otherTenant, otherAssistant);

    // Their request is not ours to read either.
    expect((await t.call(mine.token, "POST", "/me/reads", { conversationId: theirRequest, at: new Date().toISOString() })).status).toBe(404);
    expect(await round()).toBe(1);
    expect(t.mail.sent.map((m) => m.to)).toEqual([theirs.email]);
    expect(t.mail.sent[0]!.text).toContain("Their site");
    expect(t.mail.sent[0]!.subject).toContain("Other org");

    t.mail.sent = [];
    await t.sql`UPDATE tenants SET status = 'suspended' WHERE id = ${otherTenant}`;
    await waiting(10, otherSite, otherTenant, otherAssistant);
    expect(await round()).toBe(0);
    expect(t.mail.sent).toHaveLength(0);
  });

  it("sends nothing outside the operator hours", async () => {
    const u = await remindedPerson();
    await waiting(10);
    // Open only on another day of the week than today (in UTC).
    const days = ["sun", "mon", "tue", "wed", "thu", "fri", "sat"];
    const other = days[(new Date().getUTCDay() + 3) % 7]!;
    await saveOperatorHours(t.sql, t.tenantId, OperatorHours.parse({ timeZone: "UTC", weekly: { [other]: [{ from: "09:00", to: "17:00" }] } }));
    expect(await round()).toBe(0);
    await saveOperatorHours(t.sql, t.tenantId, null);
    expect(await round()).toBe(1);
    expect(t.mail.to(u.email)).toHaveLength(1);
  });

  /** Another organization with a site and a person who turned the reminder on an hour ago. */
  const otherOrg = async () => {
    const tenant = await createTenant(t.sql, `Other org ${newId("x")}`);
    const k = generateAdminKey();
    await insertAdminKey(t.sql, tenant, "bootstrap", k.hash, k.prefix);
    const assistant = (await t.call(k.key, "POST", "/assistants", { name: "Theirs" })).body.id;
    const site = (await t.call(k.key, "POST", "/widgets", { assistantId: assistant, name: "Their site" })).body.widget.id;
    const person = await t.user("agent", undefined, tenant);
    await t.call(person.token, "PUT", "/me/reminders", { on: true });
    await t.sql`UPDATE operator_reminders SET since = now() - interval '1 hour' WHERE user_id = ${person.id}`;
    return { tenant, assistant, site, person };
  };
  /** `n` requests that have waited `minutes`, at once; their ids. */
  const manyWaiting = async (n: number, minutes: number, widgetId = siteA, tenantId = t.tenantId, assistant = assistantId) =>
    (
      await t.sql<{ id: string }[]>`
        INSERT INTO conversations (id, tenant_id, assistant_id, widget_id, subject_id, subject_kind, title, handoff_at)
        SELECT 'conv_' || md5(random()::text || g), ${tenantId}, ${assistant}, ${widgetId}, 'anon:visitor', 'anonymous', 'x',
          now() - make_interval(mins => ${minutes})
        FROM generate_series(1, ${n}) g
        RETURNING id`
    ).map((r) => r.id);

  it("requests nobody can be reminded of never hold up a newer one, in any organization", async () => {
    // Each kind alone fills a round (200): reminded already, opened, waiting since before the person turned it on, on a
    // site the only person does not work on, in a group whose member may answer it without the reminder on (alerts go to
    // that member alone), and an organization outside its operator hours.
    const u = await remindedPerson();
    await t.sql`UPDATE console_users SET widget_scope = ${[siteA]} WHERE id = ${u.id}`;
    const reminded = await manyWaiting(200, 30);
    await t.sql`
      INSERT INTO operator_reads (user_id, conversation_id, tenant_id, reminded_at)
      SELECT ${u.id}, id, tenant_id, now() FROM conversations WHERE id = ANY(${reminded})`;
    const opened = await manyWaiting(200, 30);
    await t.sql`
      INSERT INTO operator_reads (user_id, conversation_id, tenant_id, read_at)
      SELECT ${u.id}, id, tenant_id, now() FROM conversations WHERE id = ANY(${opened})`;
    await manyWaiting(200, 90);
    await manyWaiting(200, 30, siteB);
    await group([(await t.user("agent")).id], await manyWaiting(200, 30));
    // Of another group: those requests are not theirs to be reminded of.
    await group([u.id]);
    const other = await otherOrg();
    const days = ["sun", "mon", "tue", "wed", "thu", "fri", "sat"];
    const closed = days[(new Date().getUTCDay() + 3) % 7]!;
    await saveOperatorHours(t.sql, other.tenant, OperatorHours.parse({ timeZone: "UTC", weekly: { [closed]: [{ from: "09:00", to: "17:00" }] } }));
    await manyWaiting(200, 30, other.site, other.tenant, other.assistant);

    const fresh = await waiting(6);
    expect(await round()).toBe(1);
    expect(t.mail.sent.map((m) => m.to)).toEqual([u.email]);
    expect(t.mail.sent[0]!.text).toContain(reminderLink(t.s.cfg.PUBLIC_BASE_URL, fresh));
  });

  it("a group's request: only to its members, or to everyone who may answer when none of them may", async () => {
    const member = await remindedPerson();
    const outsider = await remindedPerson();
    await group([member.id], [await waiting(10)]);
    await group([outsider.id]);
    expect(await round()).toBe(1);
    expect(t.mail.sent.map((m) => m.to)).toEqual([member.email]);
    expect(t.mail.to(outsider.email)).toHaveLength(0);

    // Its only member may no longer answer: the alert goes to everyone who may, and so does the reminder.
    t.mail.sent = [];
    const gone = await t.user("agent");
    await t.sql`UPDATE console_users SET disabled = true WHERE id = ${gone.id}`;
    await group([gone.id], [await waiting(10)]);
    expect(await round()).toBe(2);
    expect(t.mail.sent.map((m) => m.to).sort()).toEqual([member.email, outsider.email].sort());
  });

  it("only of requests that began to wait after the person turned it on, whoever else has it on", async () => {
    const before = await remindedPerson();
    await waiting(10);
    // Turned on now, while the request has waited 10 minutes: only the colleague who had it on is reminded.
    const now = await t.user("agent");
    expect((await t.call(now.token, "PUT", "/me/reminders", { on: true, language: "en" })).status).toBe(200);
    expect(await round()).toBe(1);
    expect(t.mail.sent.map((m) => m.to)).toEqual([before.email]);
  });

  it("claims a reminder once, and only while the request still waits as read, unopened, with the reminder on", async () => {
    const u = await remindedPerson();
    const asRead = async (id: string) =>
      (
        await t.sql<{ id: string; tenant_id: string; queued_at: Date }[]>`
          SELECT id, tenant_id, date_trunc('milliseconds', GREATEST(handoff_at, handoff_released_at)) AS queued_at
          FROM conversations WHERE id = ${id}`
      )[0]!;
    const claim = (req: { id: string; tenant_id: string; queued_at: Date }, who = u.id) => claimReminder(t.sql, who, req, new Date());

    // Already claimed for this wait: not again (another round, or another instance).
    const once = await asRead(await waiting(10));
    expect(await claim(once)).toBe(true);
    expect(await claim(once)).toBe(false);

    // Taken, or closed, since it was read.
    const taken = await asRead(await waiting(10));
    await t.sql`UPDATE conversations SET mode = 'human', assignee_id = ${u.id} WHERE id = ${taken.id}`;
    expect(await claim(taken)).toBe(false);
    const closed = await asRead(await waiting(10));
    await t.sql`UPDATE conversations SET handoff_resolved_at = now() WHERE id = ${closed.id}`;
    expect(await claim(closed)).toBe(false);

    // Handed back since it was read: it waits again from a later time, and that wait is the next round's.
    const back = await asRead(await waiting(10));
    await t.sql`UPDATE conversations SET handoff_released_at = now() - interval '1 minute' WHERE id = ${back.id}`;
    expect(await claim(back)).toBe(false);
    expect(await claim(await asRead(back.id))).toBe(true);

    // Opened since it was read.
    const seen = await asRead(await waiting(10));
    expect(await markRead(t.sql, { tenantId: t.tenantId, userId: u.id, widgetScope: null }, seen.id, new Date())).toBe(true);
    expect(await claim(seen)).toBe(false);

    // The reminder turned off since.
    const off = await asRead(await waiting(10));
    expect((await t.call(u.token, "PUT", "/me/reminders", { on: false })).status).toBe(200);
    expect(await claim(off)).toBe(false);
  });

  it("an address the mail server refuses holds up nobody else; a round stops after three refusals", async () => {
    const refused = await remindedPerson();
    const fine = await remindedPerson();
    await t.sql`UPDATE console_users SET widget_scope = ${[siteA]} WHERE id = ${fine.id}`;
    // Only the refused person works on the older request's site, so they come first in the round.
    await waiting(20, siteB);
    await waiting(10);
    const mailer = {
      configured: true,
      send: async (m: { to: string }) => {
        if (m.to === refused.email) throw addressRefused(m.to);
        await t.mail.send(m as never);
      },
    };
    expect(await sendReminders({ sql: t.sql, mailer, log, cfg: t.s.cfg })).toBe(1);
    expect(t.mail.sent.map((m) => m.to)).toEqual([fine.email]);
    // Given back: tried again next round.
    expect((await t.sql`SELECT 1 FROM operator_reads WHERE user_id = ${refused.id} AND reminded_at IS NOT NULL`).length).toBe(0);

    // Four people with something due (the refused one is held back for now), each address refused: three tries, then
    // the round stops.
    let tries = 0;
    const all = {
      configured: true,
      send: async (m: { to: string }) => {
        tries++;
        throw addressRefused(m.to);
      },
    };
    for (let i = 0; i < 4; i++) await remindedPerson();
    expect(await sendReminders({ sql: t.sql, mailer: all, log, cfg: t.s.cfg })).toBe(0);
    expect(tries).toBe(3);
  });

  it("a mail server that fails stops the round at once and holds only the person tried, 2 minutes, without counting it", async () => {
    const people = [await remindedPerson(), await remindedPerson()];
    const held = async () => await t.sql<{ user_id: string; refusals: number }[]>`SELECT user_id, refusals FROM operator_reminders WHERE refused_at IS NOT NULL`;
    for (const failure of SERVER_FAILURES) {
      await t.sql`UPDATE operator_reminders SET refused_at = NULL, refusals = 0`;
      await waiting(10);
      let tries = 0;
      const failing = {
        configured: true,
        send: async () => {
          tries++;
          throw failure;
        },
      };
      expect(await sendReminders({ sql: t.sql, mailer: failing, log, cfg: t.s.cfg })).toBe(0);
      expect([failure.message, tries]).toEqual([failure.message, 1]);
      const [tried, ...more] = await held();
      expect([failure.message, tried?.refusals, more.length]).toEqual([failure.message, 0, 0]);
      // Recorded as refused now (not at a time still to come).
      const [when] = await t.sql<{ now: boolean }[]>`SELECT refused_at BETWEEN now() - interval '5 seconds' AND now() AS now FROM operator_reminders WHERE user_id = ${tried!.user_id}`;
      expect([failure.message, when?.now]).toEqual([failure.message, true]);
      // Back: the other person at once, the one tried 2 minutes later (still held after a minute and a half).
      expect([failure.message, await round()]).toEqual([failure.message, 1]);
      await t.sql`UPDATE operator_reminders SET refused_at = refused_at - interval '90 seconds' WHERE user_id = ${tried!.user_id}`;
      expect([failure.message, await round()]).toEqual([failure.message, 0]);
      await t.sql`UPDATE operator_reminders SET refused_at = refused_at - interval '60 seconds' WHERE user_id = ${tried!.user_id}`;
      expect([failure.message, await round()]).toEqual([failure.message, 1]);
    }
    expect(t.mail.to(people[0]!.email)).toHaveLength(SERVER_FAILURES.length);
    expect(t.mail.to(people[1]!.email)).toHaveLength(SERVER_FAILURES.length);
  });

  it("any other failure holds only that person back, longer each time up to 15 minutes: nobody is held up", async () => {
    // As with a refused address: 200 requests only they could be told of, or three of them first in the round.
    for (const failure of OTHER_FAILURES("x@example.com")) {
      await t.sql`DELETE FROM conversations`;
      await t.sql`DELETE FROM operator_reminders`;
      t.mail.sent = [];
      const bad = await remindedPerson();
      const good = await remindedPerson();
      await t.sql`UPDATE console_users SET widget_scope = ${[siteA]} WHERE id = ${good.id}`;
      await manyWaiting(200, 30, siteB);
      await waiting(6);
      const failing = {
        configured: true,
        send: async (m: { to: string }) => {
          if (m.to === bad.email) throw failure;
          await t.mail.send(m as never);
        },
      };
      for (let i = 0; i < 3; i++) await sendReminders({ sql: t.sql, mailer: failing, log, cfg: t.s.cfg });
      expect([failure.message, t.mail.to(good.email).length]).toEqual([failure.message, 1]);
      const [row] = await t.sql<{ refusals: number }[]>`SELECT refusals FROM operator_reminders WHERE user_id = ${bad.id} AND refused_at IS NOT NULL`;
      expect([failure.message, row?.refusals]).toEqual([failure.message, 1]);
    }

    await t.sql`DELETE FROM conversations`;
    await t.sql`DELETE FROM operator_reminders`;
    t.mail.sent = [];
    const unknown = new Error("550 5.1.1 user unknown");
    const bads = [await remindedPerson(), await remindedPerson(), await remindedPerson()];
    await t.sql`UPDATE console_users SET widget_scope = ${[siteB]} WHERE id = ANY(${bads.map((b) => b.id)})`;
    const fine = await remindedPerson();
    await t.sql`UPDATE console_users SET widget_scope = ${[siteA]} WHERE id = ${fine.id}`;
    await waiting(30, siteB);
    await waiting(6);
    const three = {
      configured: true,
      send: async (m: { to: string }) => {
        if (bads.some((b) => b.email === m.to)) throw unknown;
        await t.mail.send(m as never);
      },
    };
    for (let i = 0; i < 3; i++) await sendReminders({ sql: t.sql, mailer: three, log, cfg: t.s.cfg });
    expect(t.mail.to(fine.email)).toHaveLength(1);

    // Counted: 4 minutes after the second failure in a row.
    const leftOf = async (id: string) =>
      (
        await t.sql<{ refusals: number; minutes: number }[]>`
          SELECT refusals, round(extract(epoch FROM (refused_at + ${t.sql.unsafe(HOLD_SQL)}) - now()) / 60)::int AS minutes FROM operator_reminders r WHERE user_id = ${id}`
      )[0];
    await t.sql`UPDATE operator_reminders SET refused_at = refused_at - interval '3 minutes' WHERE user_id = ${bads[0]!.id}`;
    await sendReminders({ sql: t.sql, mailer: three, log, cfg: t.s.cfg });
    expect(await leftOf(bads[0]!.id)).toEqual({ refusals: 2, minutes: 4 });
    // At most 15 minutes, even after refusals of the address had made the hold longer.
    await t.sql`UPDATE operator_reminders SET refusals = 5, refused_at = now() - interval '40 minutes' WHERE user_id = ${bads[0]!.id}`;
    await sendReminders({ sql: t.sql, mailer: three, log, cfg: t.s.cfg });
    expect(await leftOf(bads[0]!.id)).toEqual({ refusals: 6, minutes: 15 });
    await t.sql`UPDATE operator_reminders SET refused_at = refused_at - interval '16 minutes' WHERE user_id = ${bads[0]!.id}`;
    let tried = 0;
    const counting = {
      configured: true,
      send: async (m: { to: string }) => {
        if (m.to === bads[0]!.email) tried++;
      },
    };
    await sendReminders({ sql: t.sql, mailer: counting, log, cfg: t.s.cfg });
    expect(tried).toBe(1);
  });

  /** A mail server that refuses these addresses and delivers the rest to the test mailbox; `tries` counts per address. */
  const refusing = (bad: Set<string>) => {
    const tries = new Map<string, number>();
    return {
      tries,
      mailer: {
        configured: true,
        send: async (m: { to: string }) => {
          tries.set(m.to, (tries.get(m.to) ?? 0) + 1);
          if (bad.has(m.to)) throw addressRefused(m.to);
          await t.mail.send(m as never);
        },
      },
    };
  };
  const roundWith = (mailer: { configured: boolean; send: (m: never) => Promise<void> }) =>
    sendReminders({ sql: t.sql, mailer: mailer as never, log, cfg: t.s.cfg });

  it("an address refused every time holds up nobody: neither with 200 requests only it could be told of, nor three of them", async () => {
    const bad = await remindedPerson();
    const good = await remindedPerson();
    await t.sql`UPDATE console_users SET widget_scope = ${[siteA]} WHERE id = ${good.id}`;
    await manyWaiting(200, 30, siteB);
    await waiting(6);
    const server = refusing(new Set([bad.email]));
    for (let i = 0; i < 3; i++) await roundWith(server.mailer);
    expect(t.mail.to(good.email)).toHaveLength(1);
    expect(server.tries.get(bad.email)).toBe(1);

    await t.sql`DELETE FROM conversations`;
    await t.sql`DELETE FROM operator_reminders`;
    t.mail.sent = [];
    const bads = [await remindedPerson(), await remindedPerson(), await remindedPerson()];
    await t.sql`UPDATE console_users SET widget_scope = ${[siteB]} WHERE id = ANY(${bads.map((b) => b.id)})`;
    const fine = await remindedPerson();
    await t.sql`UPDATE console_users SET widget_scope = ${[siteA]} WHERE id = ${fine.id}`;
    await waiting(30, siteB);
    await waiting(6);
    const three = refusing(new Set(bads.map((b) => b.email)));
    for (let i = 0; i < 3; i++) await roundWith(three.mailer);
    expect(t.mail.to(fine.email)).toHaveLength(1);
  });

  it("stops a round only after three refusals in a row: one sent in between starts the count again", async () => {
    // One site and one request each, oldest first, so the round goes: refused, sent, refused, refused, sent.
    const sites = [siteA, siteB];
    for (const name of ["Third site", "Fourth site", "Fifth site"]) sites.push((await t.admin("POST", "/widgets", { assistantId, name })).body.widget.id);
    const people = [];
    for (const [i, site] of sites.entries()) {
      const u = await remindedPerson();
      await t.sql`UPDATE console_users SET widget_scope = ${[site]} WHERE id = ${u.id}`;
      await waiting(50 - i * 10, site);
      people.push(u);
    }
    const server = refusing(new Set([people[0]!.email, people[2]!.email, people[3]!.email]));
    expect(await roundWith(server.mailer)).toBe(2);
    expect(t.mail.sent.map((m) => m.to)).toEqual([people[1]!.email, people[4]!.email]);
  });

  it("people whose e-mail keeps failing never stop a round before the others (rounds 30 s apart)", async () => {
    const roundsApart = async (n: number, mailer: { configured: boolean; send: (m: { to: string }) => Promise<void> }) => {
      for (let i = 0; i < n; i++) {
        await sendReminders({ sql: t.sql, mailer, log, cfg: t.s.cfg });
        await t.sql`UPDATE operator_reminders SET refused_at = refused_at - interval '30 seconds' WHERE refused_at IS NOT NULL`;
      }
    };
    const failingFor = (who: Set<string>, failure: () => Error) => ({
      configured: true,
      send: async (m: { to: string }) => {
        if (who.has(m.to)) throw failure();
        await t.mail.send(m as never);
      },
    });
    const dataRefused = () => smtpError("Data command failed: 554 5.7.1 not authorized", { code: "EENVELOPE", command: "DATA", responseCode: 554, response: "554 5.7.1 not authorized" });
    // Twelve whose e-mail fails for a reason that may pass, and four whose failure looks like the server's.
    for (const [count, failure] of [[12, () => new Error("554 5.7.1 rejected")], [4, dataRefused]] as const) {
      await t.sql`DELETE FROM conversations`;
      await t.sql`DELETE FROM operator_reminders`;
      t.mail.sent = [];
      const bads = [];
      for (let i = 0; i < count; i++) bads.push(await remindedPerson());
      await t.sql`UPDATE console_users SET widget_scope = ${[siteB]} WHERE id = ANY(${bads.map((b) => b.id)})`;
      const good = await remindedPerson();
      await t.sql`UPDATE console_users SET widget_scope = ${[siteA]} WHERE id = ${good.id}`;
      await waiting(30, siteB);
      await waiting(6);
      await roundsApart(12, failingFor(new Set(bads.map((b) => b.email)), failure));
      expect([count, t.mail.to(good.email).length]).toEqual([count, 1]);
    }
  });

  it("holds a refused address back for longer after each refusal, at most an hour", async () => {
    const bad = await remindedPerson();
    const good = await remindedPerson();
    const server = refusing(new Set([bad.email]));
    const tried = () => server.tries.get(bad.email) ?? 0;
    const backdate = (minutes: number) =>
      t.sql`UPDATE operator_reminders SET refused_at = now() - make_interval(mins => ${minutes}) WHERE user_id = ${bad.id}`;
    await waiting(10);
    await roundWith(server.mailer);
    expect([tried(), t.mail.to(good.email).length]).toEqual([1, 1]);
    // A newer request a colleague is reminded of: the held-back person is not tried for it.
    await waiting(8);
    await roundWith(server.mailer);
    expect([tried(), t.mail.to(good.email).length]).toEqual([1, 2]);
    // 2 minutes after the first refusal: tried again; then 4 minutes.
    await backdate(3);
    await roundWith(server.mailer);
    expect(tried()).toBe(2);
    await backdate(3);
    await roundWith(server.mailer);
    expect(tried()).toBe(2);
    await backdate(5);
    await roundWith(server.mailer);
    expect(tried()).toBe(3);
    // However many refusals, never longer than an hour.
    await t.sql`UPDATE operator_reminders SET refusals = 12, refused_at = now() - interval '61 minutes' WHERE user_id = ${bad.id}`;
    await roundWith(server.mailer);
    expect(tried()).toBe(4);
  });

  it("organizations take turns in a round, and a long list is cut in the e-mail", async () => {
    const p = await remindedPerson();
    await manyWaiting(250, 30);
    const other = await otherOrg();
    await waiting(6, other.site, other.tenant, other.assistant);
    expect(await round()).toBe(2);
    expect(t.mail.to(other.person.email)).toHaveLength(1);
    const [mail] = t.mail.to(p.email);
    expect(mail!.subject).toBe("199 requests are waiting: Acme console");
    expect(mail!.text.split("\n").filter((l) => l.includes(": waiting since "))).toHaveLength(20);
    expect(mail!.text).toContain("- and 179 more");
  });

  it("names the console while the organization still has the first setup's name", async () => {
    await t.sql`UPDATE tenants SET name = 'Default' WHERE id = ${t.tenantId}`;
    try {
      const p = await remindedPerson();
      await waiting(10);
      expect(await round()).toBe(1);
      expect(t.mail.to(p.email)[0]!.subject).toBe("A request is waiting: M-AI-A console");
    } finally {
      await t.sql`UPDATE tenants SET name = 'Acme' WHERE id = ${t.tenantId}`;
    }
  });

  it("tries an address the mail server refused again later, without sending twice", async () => {
    const u = await remindedPerson();
    await waiting(10);
    expect(await roundWith(refusing(new Set([u.email])).mailer)).toBe(0);
    expect((await t.sql`SELECT 1 FROM operator_reads WHERE user_id = ${u.id} AND reminded_at IS NOT NULL`).length).toBe(0);
    // Held back for 2 minutes after a refusal, then tried again; a reminder sent clears the count.
    expect(await round()).toBe(0);
    await t.sql`UPDATE operator_reminders SET refused_at = now() - interval '3 minutes' WHERE user_id = ${u.id}`;
    expect(await round()).toBe(1);
    expect(await round()).toBe(0);
    expect(t.mail.to(u.email)).toHaveLength(1);
    expect((await t.sql<{ refusals: number }[]>`SELECT refusals FROM operator_reminders WHERE user_id = ${u.id}`)[0]!.refusals).toBe(0);
  });
});

describe.skipIf(!DB)("e-mail reminders without mail, or turned off (postgres)", () => {
  it("are not offered without mail, nor sent; an administrator can turn them off for everyone", async () => {
    const noMail = await consoleApp(DB!, {}, { mail: new TestMailer(false) });
    try {
      const u = await noMail.user("agent");
      expect((await noMail.call(u.token, "GET", "/me/reminders")).body).toMatchObject({ available: false, reason: "mail_off", on: false });
      const r = await noMail.call(u.token, "PUT", "/me/reminders", { on: true });
      expect(r.status).toBe(409);
      expect(r.body.error.details.reason).toBe("mail_off");
      // A row left from when mail was set up sends nothing.
      await noMail.sql`INSERT INTO operator_reminders (user_id, tenant_id, since) VALUES (${u.id}, ${noMail.tenantId}, now() - interval '1 hour')`;
      expect(await sendReminders({ sql: noMail.sql, mailer: noMail.mail, log: createLogger("silent"), cfg: noMail.s.cfg })).toBe(0);
    } finally {
      await noMail.close();
    }
    const off = await consoleApp(DB!, { OPERATOR_REMINDER_MINUTES: "0" });
    try {
      const u = await off.user("agent");
      expect((await off.call(u.token, "GET", "/me/reminders")).body).toMatchObject({ available: false, reason: "reminders_off", minutes: 0 });
      expect((await off.call(u.token, "PUT", "/me/reminders", { on: true })).status).toBe(409);
    } finally {
      await off.close();
    }
  });
});
