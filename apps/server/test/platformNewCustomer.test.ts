/**
 * A new customer whose first owner is invited (1.0.59) on a real database (TEST_DATABASE_URL; the schema is dropped and
 * recreated): no key made or shown, everything or nothing saved, one customer however many times and at once the request
 * arrives, the invitation e-mailed after it and sent again or corrected while nobody took it up, what the provider reads
 * about it and until when, what the invited person meets, and the old way unchanged for scripts and keys.
 */
import type { PlatformRole } from "@m-ai-a/protocol";
import { Secret, TOTP } from "otpauth";
import { afterAll, beforeAll, beforeEach, describe, expect, it } from "vitest";
import { createLoginCode, redeemLoginCode } from "../src/auth/console.js";
import { newTotpSecret } from "../src/auth/totp.js";
import { backgroundIdle } from "../src/lib/background.js";
import { encrypt } from "../src/lib/crypto.js";
import { createPlatformKey } from "../src/platform/keys.js";
import { createOperator } from "../src/platform/operators.js";
import { sendDueRecoveries } from "../src/platform/lifecycleJobs.js";
import { ensurePlatformOrganization } from "../src/platform/organization.js";
import { createApp } from "../src/http/app.js";
import { createServices } from "../src/services.js";
import { consoleApp, lockWaiters, TestMailer, type ConsoleApp } from "./fixtures/consoleApp.js";

const DB = process.env.TEST_DATABASE_URL;
const SHARED_TOKEN = "platform-token-0123456789abcdefghijklmnop";
const PASSWORD = "seven quiet lanterns 42";

type Answer = { status: number; body: any; headers: Headers };
interface Operator {
  id: string;
  email: string;
  token: string;
  secret: string;
}
const reasonOf = (r: Answer) => r.body?.error?.details?.reason ?? null;
/** The set-password token inside an address or an e-mail. */
const tokenIn = (text: string) => decodeURIComponent(/set-password\?token=([^\s"]+)/.exec(text)![1]!);

describe.skipIf(!DB)("a new customer and its first owner's invitation (postgres)", () => {
  let t: ConsoleApp;
  let platformId: string;
  let ops: Operator;
  let n = 0;

  const operator = async (role: PlatformRole): Promise<Operator> => {
    const email = `new-op-${++n}@provider.example.org`;
    const op = await t.sql.begin((tx) => createOperator(tx, platformId, { email, name: `Operator ${n}`, role }));
    const secret = newTotpSecret();
    await t.sql`UPDATE console_users SET totp_secret_enc = ${encrypt(t.s.secretsKey, secret)}, totp_confirmed_at = now() WHERE id = ${op.id}`;
    const token = (await redeemLoginCode(t.sql, await createLoginCode(t.sql, op.id), 8, { ip: null, userAgent: null }))!.token;
    return { id: op.id, email, token, secret };
  };
  const code = async (op: Operator) => {
    await t.sql`UPDATE console_users SET totp_last_step = NULL WHERE id = ${op.id}`;
    return new TOTP({ algorithm: "SHA1", digits: 6, period: 30, secret: Secret.fromBase32(op.secret) }).generate();
  };
  const platform = async (token: string, method: string, path: string, body?: unknown, confirm?: string, app = t.app): Promise<Answer> => {
    const r = await app.request(`/v1/platform${path}`, {
      method,
      headers: {
        authorization: `Bearer ${token}`,
        "x-forwarded-for": "198.51.100.9",
        ...(confirm ? { "x-m-ai-a-code": confirm } : {}),
        ...(body !== undefined ? { "content-type": "application/json" } : {}),
      },
      body: body !== undefined ? JSON.stringify(body) : undefined,
    });
    const text = await r.text();
    return { status: r.status, body: text ? JSON.parse(text) : null, headers: r.headers };
  };
  const address = () => `owner-${++n}@body.example`;
  const wanted = (over: Record<string, unknown> = {}) => ({ name: `Body ${++n}`, sector: "public", owner: { email: address(), name: "Robin Sample", language: "it" }, ...over });
  const create = async (body: unknown, op = ops) => platform(op.token, "POST", "/tenants", body, await code(op));
  const again = async (id: string, body: unknown = {}, op = ops) => platform(op.token, "POST", `/tenants/${id}/owner-invitation`, body, await code(op));
  const page = async (id: string, token = ops.token) => (await platform(token, "GET", `/tenants/${id}`)).body;
  const signal = async (id: string) => (await platform(ops.token, "GET", "/tenants?health=true&limit=200")).body.items.find((c: { id: string }) => c.id === id).health.ownerInvitation;
  const logs = async (tenantId: string, action: string) => ({
    customer: await t.sql<{ actor_type: string; changes: any }[]>`SELECT actor_type, changes FROM audit_log WHERE tenant_id = ${tenantId} AND action = ${action}`,
    platform: await t.sql<{ actor_id: string; changes: any }[]>`SELECT actor_id, changes FROM audit_log WHERE tenant_id = ${platformId} AND about_tenant_id = ${tenantId} AND action = ${action}`,
  });
  const customers = async () => (await t.sql<{ n: number }[]>`SELECT count(*)::int AS n FROM tenants WHERE kind = 'customer'`)[0]!.n;
  const counts = async () => {
    const [r] = await t.sql`
      SELECT (SELECT count(*)::int FROM tenants) AS tenants, (SELECT count(*)::int FROM console_users) AS people, (SELECT count(*)::int FROM console_password_links) AS links,
        (SELECT count(*)::int FROM tenant_owner_invitations) AS invitations, (SELECT count(*)::int FROM audit_log) AS entries, (SELECT count(*)::int FROM admin_keys) AS keys`;
    return { ...r };
  };
  /** A recovery of access for an owner of record, due at once. */
  const recovery = async (id: string, email: string) => {
    const r = await platform(ops.token, "POST", `/tenants/${id}/recoveries`, { email, reason: "Nobody came in", ticket: "T-1" }, await code(ops));
    expect(r.status, JSON.stringify(r.body)).toBe(201);
    // The owners' notice that it started has left.
    await backgroundIdle();
    await t.sql`UPDATE tenant_recoveries SET send_after = now() - interval '1 minute' WHERE id = ${r.body.id}`;
    return r.body.id as string;
  };
  const recoveryRow = async (id: string) => (await t.sql<{ sent: boolean; by: string | null }[]>`SELECT sent_at IS NOT NULL AS sent, cancelled_by AS by FROM tenant_recoveries WHERE id = ${id}`)[0]!;
  /** Waits until the customer's invitation has an e-mail on its way (the mailer holds it). */
  const mailDue = async (email: string) => {
    for (let i = 0; i < 200; i++) {
      const [r] = await t.sql<{ tenant_id: string }[]>`
        SELECT i.tenant_id FROM tenant_owner_invitations i JOIN console_users u ON u.id = i.user_id WHERE u.email = ${email} AND i.mail_due_at IS NOT NULL`;
      if (r) return r.tenant_id;
      await new Promise((done) => setTimeout(done, 20));
    }
    throw new Error("no e-mail due");
  };
  const listed = async (query: string) => (await platform(ops.token, "GET", `/tenants?limit=200&${query}`)).body.items.map((c: { id: string }) => c.id) as string[];
  const setPassword = (token: string, password = PASSWORD) => t.auth("/auth/password-link", { token, password });
  const linkWorks = async (token: string) => (await t.auth("/auth/password-link/check", { token })).status === 200;

  beforeAll(async () => {
    t = await consoleApp(DB!, { PLATFORM_API: "on", PLATFORM_ADMIN_TOKEN: SHARED_TOKEN });
    platformId = (await ensurePlatformOrganization(t.sql)).id;
    ops = await operator("operations");
  });
  beforeEach(async () => {
    t.mail.fail = false;
    t.mail.release();
    t.mail.sent = [];
    // Ten codes a person in 15 minutes: each test starts with them unused.
    await t.sql`DELETE FROM rate_limits`;
  });
  afterAll(async () => {
    await t?.close();
  });

  it("invites the first owner by e-mail in the language asked for, and makes and shows no key and no link", async () => {
    const body = wanted({ externalId: "crm-001" });
    const made = await create(body);
    expect(made.status).toBe(201);
    expect(made.body).toMatchObject({
      tenant: { name: body.name, externalId: "crm-001", status: "active" },
      invitation: { email: body.owner.email, sent: true }, sameName: false, repeated: false,
    });
    const id = made.body.tenant.id;
    expect(made.body).not.toHaveProperty("adminKey");
    expect(made.body.invitation).not.toHaveProperty("url");
    expect(await t.sql`SELECT 1 FROM admin_keys WHERE tenant_id = ${id}`).toHaveLength(0);
    expect(Date.parse(made.body.invitation.expiresAt) - Date.now()).toBeGreaterThan(71.9 * 3_600_000);

    const [mail, ...more] = t.mail.to(body.owner.email);
    expect(more).toHaveLength(0);
    expect(mail!.subject).toContain(body.name);
    expect(mail!.subject).toContain("Attiva il tuo accesso");
    expect(mail!.text).toContain("app di autenticazione");
    expect(mail!.text).not.toContain("gestita dal fornitore");

    const [row] = await t.sql`SELECT sector, sector_chosen_at IS NOT NULL AS chosen, management FROM tenants WHERE id = ${id}`;
    expect({ ...row }).toEqual({ sector: "public", chosen: true, management: "status_only" });
    expect(await page(id)).toMatchObject({ ownerInvitation: { status: "pending", language: "it", sendFailed: false, email: body.owner.email, name: "Robin Sample" } });
    expect((await page(id)).ownerInvitation.sentAt).not.toBeNull();
    expect(await signal(id)).toBe("pending");
  });

  it("writes who made it in both logs, and never the link", async () => {
    const body = wanted();
    const { tenant } = (await create(body)).body;
    const { customer, platform: own } = await logs(tenant.id, "tenant.create");
    expect(customer).toHaveLength(1);
    expect(own).toHaveLength(1);
    expect(customer[0]!.actor_type).toBe("operator");
    expect(own[0]).toMatchObject({ actor_id: ops.id, changes: { name: body.name, sector: "public", owner: { email: body.owner.email, language: "it" } } });
    const token = tokenIn(t.mail.to(body.owner.email)[0]!.text);
    const all = await t.sql`SELECT * FROM audit_log WHERE tenant_id = ${tenant.id} OR about_tenant_id = ${tenant.id}`;
    expect(JSON.stringify(all)).not.toContain(token);
  });

  it("takes the operator's code, and lets neither a viewer nor a request without a code create", async () => {
    const before = await customers();
    expect(reasonOf(await platform(ops.token, "POST", "/tenants", wanted()))).toBe("confirm_required");
    expect((await create(wanted(), await operator("viewer"))).status).toBe(403);
    expect((await platform(ops.token, "POST", "/tenants", wanted(), "000000")).status).toBe(403);
    expect(await customers()).toBe(before);
    expect(t.mail.sent).toHaveLength(0);
  });

  it("keeps the old way for keys and the shared token: a first admin key, and an owner may be invited that way too", async () => {
    const key = (await createPlatformKey(t.sql, { name: "script", role: "operations", days: 30, createdBy: null })).key;
    const old = await platform(key, "POST", "/tenants", { name: "Scripted", adminKeyName: "first" });
    expect(old.status).toBe(201);
    expect(Object.keys(old.body).sort()).toEqual(["adminKey", "sameName", "tenant"]);
    expect((await t.call(old.body.adminKey, "GET", "/me")).body).toMatchObject({ tenantId: old.body.tenant.id });
    const [row] = await t.sql`SELECT sector, sector_chosen_at, management FROM tenants WHERE id = ${old.body.tenant.id}`;
    expect({ ...row }).toEqual({ sector: "general", sector_chosen_at: null, management: "status_only" });
    expect(await page(old.body.tenant.id)).not.toHaveProperty("ownerInvitation");
    expect(await signal(old.body.tenant.id)).toBeNull();
    expect((await logs(old.body.tenant.id, "tenant.create")).customer[0]!.changes).toEqual({ name: "Scripted", externalId: null, adminKeyName: "first" });

    // `owner: null` is a request without an owner, as before `owner` existed.
    const none = await platform(key, "POST", "/tenants", { name: "Owner left empty", owner: null });
    expect([none.status, Object.keys(none.body).sort()]).toEqual([201, ["adminKey", "sameName", "tenant"]]);

    const invited = await platform(SHARED_TOKEN, "POST", "/tenants", wanted());
    expect(invited.status).toBe(201);
    expect(invited.body).not.toHaveProperty("adminKey");
    // A key shown once cannot be answered again.
    expect((await platform(key, "POST", "/tenants", { name: "No owner", requestKey: "request-0001" })).status).toBe(400);
  });

  it("makes a customer managed only for a named operator, and tells the owner in the invitation", async () => {
    const key = (await createPlatformKey(t.sql, { name: "script", role: "operations", days: 30, createdBy: null })).key;
    const before = await customers();
    for (const credential of [SHARED_TOKEN, key]) {
      const refused = await platform(credential, "POST", "/tenants", wanted({ management: "managed" }));
      expect([refused.status, reasonOf(refused)]).toEqual([403, "operator_required"]);
      expect(reasonOf(await platform(credential, "POST", "/tenants", { name: "By key", management: "managed" }))).toBe("operator_required");
    }
    expect(await customers()).toBe(before);

    const body = wanted({ management: "managed" });
    const { tenant } = (await create(body)).body;
    expect((await page(tenant.id)).management).toBe("managed");
    const set = await logs(tenant.id, "tenant.management");
    expect(set.customer).toHaveLength(1);
    expect(set.platform[0]!.changes).toMatchObject({ management: "managed", before: "status_only" });
    // The owner reads in their console which operator set it.
    const [by] = await t.sql`SELECT management_set_by AS name FROM tenants WHERE id = ${tenant.id}`;
    expect(by).toEqual({ name: (await t.sql`SELECT name FROM console_users WHERE id = ${ops.id}`)[0]!.name });
    expect(t.mail.to(body.owner.email)).toHaveLength(1);
    expect(t.mail.to(body.owner.email)[0]!.text).toContain("gestita dal fornitore");
  });

  it("saves all of it or none: a failure at the last entry leaves nothing, and nothing is e-mailed", async () => {
    // The customer's own log entry is the last thing written for a customer looked after by itself.
    await t.sql.unsafe(`
      CREATE FUNCTION refuse_entry() RETURNS trigger LANGUAGE plpgsql AS $$ BEGIN
        IF NEW.action = 'tenant.create' AND NEW.about_tenant_id IS NULL THEN RAISE EXCEPTION 'no entry today'; END IF; RETURN NEW; END $$;
      CREATE TRIGGER refuse_entry BEFORE INSERT ON audit_log FOR EACH ROW EXECUTE FUNCTION refuse_entry();`);
    const before = await counts();
    try {
      for (const body of [wanted({ requestKey: "all-or-nothing" }), { name: "With a key" }]) {
        expect((await create(body)).status).toBe(500);
        expect(await counts()).toEqual(before);
      }
    } finally {
      await t.sql.unsafe("DROP TRIGGER refuse_entry ON audit_log; DROP FUNCTION refuse_entry();");
    }
    expect(t.mail.sent).toHaveLength(0);
  });

  it("makes one customer of two requests with the same key that arrive at once", async () => {
    const body = wanted({ requestKey: "double-click-1" });
    const before = await customers();
    const digits = await code(ops);
    // Both wait here at the same moment, then go on together.
    let open!: () => void;
    const held = new Promise<void>((r) => (open = r));
    const gate = t.sql.begin(async (tx) => {
      await tx`LOCK TABLE tenant_owner_invitations IN ACCESS EXCLUSIVE MODE`;
      await held;
    });
    const both = [1, 2].map(() => platform(ops.token, "POST", "/tenants", body, digits));
    try {
      await lockWaiters(t.sql, 2);
    } finally {
      open();
      await gate;
    }
    const [a, b] = await Promise.all(both);
    expect([a!.status, b!.status]).toEqual([201, 201]);
    expect(a!.body.tenant.id).toBe(b!.body.tenant.id);
    expect([a!.body.repeated, b!.body.repeated].sort()).toEqual([false, true]);
    expect(await customers()).toBe(before + 1);
    expect(t.mail.to(body.owner.email)).toHaveLength(1);
    expect((await logs(a!.body.tenant.id, "tenant.create")).platform).toHaveLength(1);
  });

  it("answers the same request sent later with the customer it made, without a link and without asking for a code; another request with its key is refused", async () => {
    t.mail.fail = true;
    const body = wanted({ requestKey: "sent-again-1" });
    const first = await create(body);
    expect(first.body.invitation.url).toBeTruthy();
    const before = await counts();
    const repeat = await platform(ops.token, "POST", "/tenants", body);
    expect(repeat.status).toBe(201);
    expect(repeat.body).toMatchObject({ repeated: true, tenant: { id: first.body.tenant.id }, invitation: { email: body.owner.email, sent: false } });
    expect(repeat.body.invitation).not.toHaveProperty("url");
    // The link of the first answer still works.
    expect(await linkWorks(tokenIn(first.body.invitation.url))).toBe(true);

    for (const other of [{ ...body, name: "Something else" }, { ...body, owner: { ...body.owner, email: address() } }, { ...body, management: "managed" }]) {
      const refused = await create(other);
      expect([refused.status, reasonOf(refused)]).toEqual([409, "request_key_used"]);
    }
    expect(await counts()).toEqual(before);
    // A key belongs to who used it: another operator's request with the same one is their own.
    const theirs = await create({ ...body, name: "Another operator's" }, await operator("platform_owner"));
    expect(theirs.body.repeated).toBe(false);
  });

  it("refuses an identifier in use, two at once included, and an operator's address; a name in use is only told", async () => {
    const body = wanted({ externalId: "crm-twice" });
    await create(body);
    const dup = await create(wanted({ externalId: "crm-twice" }));
    expect([dup.status, reasonOf(dup)]).toEqual([409, "external_id_taken"]);

    const before = await counts();
    const theirs = await create(wanted({ owner: { email: ops.email.toUpperCase() } }));
    expect([theirs.status, reasonOf(theirs)]).toEqual([409, "address_is_operator"]);
    expect(await counts()).toEqual(before);

    const same = await create(wanted({ name: ` ${body.name.toUpperCase()} ` }));
    expect([same.status, same.body.sameName]).toEqual([201, true]);
    // A name that only begins like another's is not the same, and the provider's own organization is no customer.
    expect((await create(wanted({ name: `${body.name} north` }))).body.sameName).toBe(false);
    expect((await create(wanted({ name: body.name.slice(0, 3) }))).body.sameName).toBe(false);
    const [own] = await t.sql<{ name: string }[]>`SELECT name FROM tenants WHERE kind = 'platform'`;
    expect((await create(wanted({ name: own!.name }))).body.sameName).toBe(false);

    const key = (await createPlatformKey(t.sql, { name: "script", role: "operations", days: 30, createdBy: null })).key;
    const race = await Promise.all([1, 2, 3].map(() => platform(key, "POST", "/tenants", wanted({ externalId: "crm-race" }))));
    expect(race.map((r) => r.status).sort()).toEqual([201, 409, 409]);
    expect(race.filter((r) => r.status === 409).map(reasonOf)).toEqual(["external_id_taken", "external_id_taken"]);
  });

  it("accepts the address of a person of another customer, active or only invited, answers as for any other, and keeps the two apart", async () => {
    const consultant = wanted();
    const first = (await create(consultant)).body;
    const firstLink = tokenIn(t.mail.to(consultant.owner.email)[0]!.text);
    const fresh = await create(wanted());

    // Only invited elsewhere: both links work, each for its own organization.
    const second = await create(wanted({ owner: { ...consultant.owner, email: consultant.owner.email.toUpperCase() } }));
    expect(second.status).toBe(201);
    const shape = (r: Answer) => JSON.stringify(r.body, (k, v) => (v && typeof v === "object" ? v : k === "" ? v : typeof v));
    expect(shape(second)).toBe(shape(fresh));
    expect(JSON.stringify(second.body)).not.toContain(first.tenant.id);
    expect(await linkWorks(firstLink)).toBe(true);
    expect((await setPassword(firstLink)).status).toBe(200);

    // Active elsewhere: the same answer again; its own password, and the other organization's still opens only its own.
    const third = await create(wanted({ owner: consultant.owner }));
    expect(shape(third)).toBe(shape(fresh));
    const mine = tokenIn(t.mail.to(consultant.owner.email).at(-1)!.text);
    expect((await setPassword(mine, "nine other lanterns 77")).status).toBe(200);
    const [{ people } = { people: 0 }] = await t.sql<{ people: number }[]>`SELECT count(DISTINCT password_hash)::int AS people FROM console_users WHERE lower(email) = lower(${consultant.owner.email}) AND password_hash IS NOT NULL`;
    expect(people).toBe(2);
    const whose = async (password: string) => {
      const step = await t.auth("/auth/password", { email: consultant.owner.email, password });
      const [p] = await t.sql<{ tenant_id: string }[]>`SELECT u.tenant_id FROM console_pending_sign_ins s JOIN console_users u ON u.id = s.user_id ORDER BY s.expires_at DESC LIMIT 1`;
      return [step.status, p?.tenant_id];
    };
    expect(await whose(PASSWORD)).toEqual([200, first.tenant.id]);
    expect(await whose("nine other lanterns 77")).toEqual([200, third.body.tenant.id]);
    // The first organization's page and log say nothing of the others.
    expect((await logs(first.tenant.id, "tenant.create")).customer).toHaveLength(1);
  });

  it("says when the e-mail did not leave, hands over the link that time only, and sends it again", async () => {
    t.mail.fail = true;
    const body = wanted();
    const made = (await create(body)).body;
    expect(made.invitation.sent).toBe(false);
    const handed = tokenIn(made.invitation.url);
    expect(await linkWorks(handed)).toBe(true);
    expect(await page(made.tenant.id)).toMatchObject({ ownerInvitation: { status: "pending", sentAt: null, sendFailed: true } });
    expect(JSON.stringify(await page(made.tenant.id))).not.toContain(handed);
    expect(await signal(made.tenant.id)).toBe("not_sent");

    t.mail.fail = false;
    const sent = await again(made.tenant.id);
    expect(sent.status).toBe(200);
    expect(sent.body).toMatchObject({ email: body.owner.email, sent: true });
    expect(sent.body).not.toHaveProperty("url");
    expect(await linkWorks(handed)).toBe(false);
    expect(await linkWorks(tokenIn(t.mail.to(body.owner.email)[0]!.text))).toBe(true);
    expect(await signal(made.tenant.id)).toBe("pending");
    const entry = await logs(made.tenant.id, "tenant.owner-invite");
    expect([entry.customer.length, entry.platform.length]).toEqual([1, 1]);
    expect(entry.platform[0]!.changes).toEqual({ email: body.owner.email, language: "it" });
  });

  it("without e-mail set up answers the link to hand over, which is no failure", async () => {
    const quiet = createServices(t.s.cfg, { sql: t.sql, log: t.s.log, models: t.s.models, mailer: new TestMailer(false), passwords: t.passwords });
    const app = createApp(quiet);
    const made = await platform(ops.token, "POST", "/tenants", wanted(), await code(ops), app);
    expect(made.body.invitation.sent).toBe(false);
    expect(await linkWorks(tokenIn(made.body.invitation.url))).toBe(true);
    expect(await page(made.body.tenant.id)).toMatchObject({ ownerInvitation: { status: "pending", sentAt: null, sendFailed: false } });
    expect(await signal(made.body.tenant.id)).toBe("pending");
  });

  it("corrects the address: the link sent to the wrong one stops at once, and the right one gets its own", async () => {
    const body = wanted();
    const id = (await create(body)).body.tenant.id;
    const wrong = tokenIn(t.mail.to(body.owner.email)[0]!.text);
    const right = address();
    const fixed = await again(id, { email: right, name: "Kim Sample", language: "en" });
    expect(fixed.body).toMatchObject({ email: right, sent: true });
    expect(await linkWorks(wrong)).toBe(false);
    expect((await setPassword(wrong)).status).toBe(410);
    expect(await page(id)).toMatchObject({ ownerInvitation: { email: right, name: "Kim Sample", language: "en" } });
    expect(t.mail.to(right)[0]!.subject).toContain("Set up your access");
    expect(await t.sql`SELECT 1 FROM console_users WHERE tenant_id = ${id}`).toHaveLength(1);
    expect((await logs(id, "tenant.owner-invite")).platform[0]!.changes).toEqual({ email: right, language: "en", was: body.owner.email });
    const op = await again(id, { email: ops.email });
    expect([op.status, reasonOf(op)]).toEqual([409, "address_is_operator"]);
    expect(await linkWorks(tokenIn(t.mail.to(right)[0]!.text))).toBe(true);
  });

  it("corrects no address to one that another person of the customer has", async () => {
    const body = wanted();
    const id = (await create(body)).body.tenant.id;
    const colleague = await t.user("admin", undefined, id);
    await t.sql`UPDATE console_users SET last_login_at = NULL WHERE id = ${colleague.id}`;
    const r = await again(id, { email: colleague.email.toUpperCase() });
    expect([r.status, reasonOf(r)]).toEqual([409, "email_taken"]);
    expect((await page(id)).ownerInvitation.email).toBe(body.owner.email);
    expect(await linkWorks(tokenIn(t.mail.to(body.owner.email)[0]!.text))).toBe(true);
    // The same address in other letters is the person's own.
    expect((await again(id, { email: body.owner.email.toUpperCase() })).status).toBe(200);
  });

  it("a correction of the address ends what was started for the old one, in the same transaction and in both logs", async () => {
    const body = wanted();
    const id = (await create(body)).body.tenant.id;
    const first = await recovery(id, body.owner.email);
    // Sent again to the same address: nothing changes for it.
    expect((await again(id)).status).toBe(200);
    expect(await recoveryRow(first)).toEqual({ sent: false, by: null });

    const right = address();
    // Both or neither: without the entry of what ended, the address stays too.
    await t.sql.unsafe(`
      CREATE FUNCTION refuse_entry() RETURNS trigger LANGUAGE plpgsql AS $$ BEGIN
        IF NEW.action = 'tenant.recovery-cancel' THEN RAISE EXCEPTION 'no entry today'; END IF; RETURN NEW; END $$;
      CREATE TRIGGER refuse_entry BEFORE INSERT ON audit_log FOR EACH ROW EXECUTE FUNCTION refuse_entry();`);
    try {
      expect((await again(id, { email: right })).status).toBe(500);
    } finally {
      await t.sql.unsafe("DROP TRIGGER refuse_entry ON audit_log; DROP FUNCTION refuse_entry();");
    }
    expect((await page(id)).ownerInvitation.email).toBe(body.owner.email);
    expect(await recoveryRow(first)).toEqual({ sent: false, by: null });

    t.mail.sent = [];
    expect((await again(id, { email: right })).status).toBe(200);
    expect(await recoveryRow(first)).toEqual({ sent: false, by: ops.email });
    const entries = await logs(id, "tenant.recovery-cancel");
    expect([entries.customer.length, entries.platform.length]).toEqual([1, 1]);
    expect(entries.platform[0]).toMatchObject({ actor_id: ops.id, changes: { by: ops.email, why: "address_changed" } });
    const token = tokenIn(t.mail.to(right)[0]!.text);
    expect(await sendDueRecoveries(t.s)).toBe(0);
    expect(t.mail.to(body.owner.email)).toHaveLength(0);
    expect(await linkWorks(token)).toBe(true);
    // One for the right address can be started, and goes there.
    await recovery(id, right);
    expect(await sendDueRecoveries(t.s)).toBe(1);
    expect(t.mail.sent.map((m) => m.to).filter((to) => to !== right)).toEqual([]);
  });

  it("a recovery due for an address that is no longer the person's ends without an e-mail", async () => {
    const body = wanted();
    const id = (await create(body)).body.tenant.id;
    const due = await recovery(id, body.owner.email);
    await t.sql`UPDATE console_users SET email = ${address()} WHERE tenant_id = ${id}`;
    t.mail.sent = [];
    expect(await sendDueRecoveries(t.s)).toBe(0);
    expect(t.mail.sent).toHaveLength(0);
    expect(await recoveryRow(due)).toEqual({ sent: false, by: "system: address_changed" });
  });

  it("a recovery cancelled while it is being sent stays cancelled, and nothing is sent", async () => {
    const body = wanted();
    const id = (await create(body)).body.tenant.id;
    const due = await recovery(id, body.owner.email);
    t.mail.sent = [];
    // The cancellation has the recovery and waits before its entry in the log: the sending starts in between.
    await t.sql.unsafe(`
      CREATE FUNCTION hold_entry() RETURNS trigger LANGUAGE plpgsql AS $$ BEGIN
        IF NEW.action = 'tenant.recovery-cancel' THEN PERFORM pg_advisory_xact_lock(1059); END IF; RETURN NEW; END $$;
      CREATE TRIGGER hold_entry BEFORE INSERT ON audit_log FOR EACH ROW EXECUTE FUNCTION hold_entry();`);
    try {
      const { cancelling, sending } = await t.sql.begin(async (tx) => {
        await tx`SELECT pg_advisory_xact_lock(1059)`;
        const cancelling = platform(ops.token, "POST", `/recoveries/${due}/cancel`, {}, await code(ops));
        await lockWaiters(t.sql, 1);
        const sending = sendDueRecoveries(t.s).catch((err: Error) => err.message);
        await lockWaiters(t.sql, 2);
        return { cancelling: [cancelling], sending: [sending] };
      });
      expect((await cancelling[0]!).status).toBe(200);
      expect(await sending[0]).toBe(0);
    } finally {
      await t.sql.unsafe("DROP TRIGGER hold_entry ON audit_log; DROP FUNCTION hold_entry();");
    }
    expect(await recoveryRow(due)).toEqual({ sent: false, by: ops.email });
    expect(t.mail.to(body.owner.email).filter((m) => /set-password/.test(m.text))).toEqual([]);
  });

  it("knows an e-mail on its way from one that never left, and a server that sends none from both", async () => {
    const seen = async (id: string) => (({ sentAt, sending, sendFailed }) => ({ sentAt: sentAt !== null, sending, sendFailed }))((await page(id)).ownerInvitation);
    t.mail.holding = true;
    const body = wanted();
    const first = create(body);
    const id = await mailDue(body.owner.email);
    expect(await seen(id)).toEqual({ sentAt: false, sending: true, sendFailed: false });
    expect(await signal(id)).toBe("pending");
    // The sending was cut short: long after it was due, nothing says how it went.
    await t.sql`UPDATE tenant_owner_invitations SET mail_due_at = now() - interval '3 minutes' WHERE tenant_id = ${id}`;
    expect(await seen(id)).toEqual({ sentAt: false, sending: false, sendFailed: true });
    expect(await signal(id)).toBe("not_sent");
    t.mail.release();
    expect((await first).body.invitation.sent).toBe(true);
    expect(await seen(id)).toEqual({ sentAt: true, sending: false, sendFailed: false });

    // With a new link nothing of the older e-mail is told any more: neither that it left nor that it failed.
    for (const failed of [false, true]) {
      if (failed) {
        t.mail.fail = true;
        expect((await again(id)).body.sent).toBe(false);
        expect(await seen(id)).toEqual({ sentAt: false, sending: false, sendFailed: true });
        t.mail.fail = false;
      }
      t.mail.holding = true;
      const next = again(id);
      await mailDue(body.owner.email);
      expect(await seen(id)).toEqual({ sentAt: false, sending: true, sendFailed: false });
      t.mail.release();
      expect((await next).body.sent).toBe(true);
    }

    const quiet = createApp(createServices(t.s.cfg, { sql: t.sql, log: t.s.log, models: t.s.models, mailer: new TestMailer(false), passwords: t.passwords }));
    expect((await platform(ops.token, "POST", `/tenants/${id}/owner-invitation`, {}, await code(ops), quiet)).body.url).toBeTruthy();
    expect(await seen(id)).toEqual({ sentAt: false, sending: false, sendFailed: false });
  });

  it("does not write an older e-mail's outcome on the newer link", async () => {
    t.mail.holding = true;
    const body = wanted();
    const first = create(body);
    const id = await mailDue(body.owner.email);
    t.mail.holding = false;
    expect((await again(id)).body.sent).toBe(true);
    // The first e-mail fails only now.
    t.mail.fail = true;
    t.mail.release();
    expect((await first).body.invitation.sent).toBe(false);
    expect(await page(id)).toMatchObject({ ownerInvitation: { sendFailed: false } });
    expect((await page(id)).ownerInvitation.sentAt).not.toBeNull();
    expect(await signal(id)).toBe("pending");
  });

  it("says that the customer is managed in an invitation sent again too", async () => {
    const body = wanted({ management: "managed" });
    const id = (await create(body)).body.tenant.id;
    t.mail.sent = [];
    await again(id);
    expect(t.mail.to(body.owner.email)[0]!.text).toContain("gestita dal fornitore");
  });

  it("keeps the names on one line, wherever they come from, and an e-mail's subject with them", async () => {
    const body = wanted({ name: "  Body\r\nof\tthe\u2028north  " });
    body.owner.name = "Robin\n Sample";
    const made = (await create(body)).body;
    expect(made.tenant.name).toBe("Body of the north");
    expect(t.mail.to(body.owner.email)[0]!.subject).toContain("Body of the north");
    expect((await page(made.tenant.id)).ownerInvitation.name).toBe("Robin Sample");
    expect((await platform(ops.token, "PATCH", `/tenants/${made.tenant.id}`, { name: "Body\nsouth" })).body.name).toBe("Body south");
    expect((await again(made.tenant.id, { name: "Kim\r\nSample" })).status).toBe(200);
    expect((await page(made.tenant.id)).ownerInvitation.name).toBe("Kim Sample");
    const { token } = await t.user("owner", undefined, made.tenant.id);
    const colleague = await t.call(token, "POST", "/users", { email: address(), name: "Lee\nSample", role: "viewer", send: false });
    expect([colleague.status, colleague.body.user?.name ?? colleague.body.name]).toEqual([201, "Lee Sample"]);
  });

  it("needs a code and the right to create customers to invite again", async () => {
    const id = (await create(wanted())).body.tenant.id;
    expect(reasonOf(await platform(ops.token, "POST", `/tenants/${id}/owner-invitation`, {}))).toBe("confirm_required");
    expect((await again(id, {}, await operator("viewer"))).status).toBe(403);
    expect((await logs(id, "tenant.owner-invite")).platform).toHaveLength(0);
    expect((await again("ten_unknown")).status).toBe(404);
    expect((await again(platformId)).status).toBe(404);
  });

  it("says that an invitation expired, also after the expired link is deleted, and invites again", async () => {
    const body = wanted();
    const id = (await create(body)).body.tenant.id;
    const old = tokenIn(t.mail.to(body.owner.email)[0]!.text);
    await t.sql`UPDATE console_password_links SET expires_at = now() - interval '1 minute' WHERE user_id = (SELECT user_id FROM tenant_owner_invitations WHERE tenant_id = ${id})`;
    await t.sql`UPDATE tenant_owner_invitations SET expires_at = now() - interval '1 minute' WHERE tenant_id = ${id}`;
    await t.sql`DELETE FROM console_password_links WHERE expires_at < now()`;
    expect((await setPassword(old)).status).toBe(410);
    expect((await page(id)).ownerInvitation.status).toBe("expired");
    expect(await signal(id)).toBe("expired");
    expect((await again(id)).body.sent).toBe(true);
    expect((await page(id)).ownerInvitation.status).toBe("pending");
  });

  it("lists apart those whose first owner has not come in, whatever their state, and changes no state", async () => {
    const waiting = (await create(wanted())).body.tenant.id;
    const stopped = (await create(wanted())).body.tenant.id;
    const expired = (await create(wanted())).body.tenant.id;
    const withKey = (await platform(ops.token, "POST", "/tenants", { name: `Body ${++n}` }, await code(ops))).body.tenant.id;
    await t.sql`UPDATE tenant_owner_invitations SET expires_at = now() - interval '1 hour' WHERE tenant_id = ${expired}`;
    await t.sql`UPDATE tenants SET status = 'suspended', suspended_at = now() WHERE id = ${stopped}`;
    const all = [waiting, stopped, expired, withKey];
    const among = async (query: string) => (await listed(query)).filter((id) => all.includes(id)).sort();
    expect(await among("ownerInvitation=open")).toEqual([waiting, stopped, expired].sort());
    expect(await among("ownerInvitation=none")).toEqual([withKey]);
    expect(await among("status=active&ownerInvitation=open")).toEqual([waiting, expired].sort());
    // Whoever asks as before is answered as before.
    expect(await among("status=active")).toEqual([waiting, expired, withKey].sort());
    expect(await among("status=suspended")).toEqual([stopped]);
    expect((await page(waiting)).status).toBe("active");
    await setPassword(tokenIn(t.mail.sent[0]!.text));
    expect(await among("status=active&ownerInvitation=open")).toEqual([expired]);
    expect(await among("status=active&ownerInvitation=none")).toEqual([waiting, withKey].sort());
    expect((await platform(ops.token, "GET", "/tenants?ownerInvitation=maybe")).status).toBe(400);
  });

  it("answers whom it is for only to who may create customers", async () => {
    const body = wanted();
    const id = (await create(body)).body.tenant.id;
    const seen = await page(id, (await operator("viewer")).token);
    expect(seen.ownerInvitation).toMatchObject({ status: "pending", language: "it" });
    expect(JSON.stringify(seen)).not.toContain(body.owner.email);
    expect(JSON.stringify(seen)).not.toContain("Robin Sample");
    const list = await platform(ops.token, "GET", "/tenants?health=true&limit=200");
    expect(JSON.stringify(list.body)).not.toContain(body.owner.email);
  });

  it("takes the invited owner through password, second factor and recovery codes into their own console, and the provider then reads their address no more", async () => {
    const body = wanted();
    const id = (await create(body)).body.tenant.id;
    const step = await setPassword(tokenIn(t.mail.to(body.owner.email)[0]!.text));
    expect(step.body).toMatchObject({ next: "setup", postponable: false });
    // From the password on they have a way in: the provider sends no other link and reads no address.
    expect(await page(id)).not.toHaveProperty("ownerInvitation");
    expect(await signal(id)).toBeNull();
    const late = await again(id, { email: address() });
    expect([late.status, reasonOf(late)]).toEqual([409, "no_invitation"]);

    const start = await t.auth("/auth/setup/totp", { pending: step.body.pending });
    const secret = start.body.secret as string;
    const digits = new TOTP({ algorithm: "SHA1", digits: 6, period: 30, secret: Secret.fromBase32(secret) }).generate();
    const done = await t.auth("/auth/setup/totp/confirm", { pending: step.body.pending, code: digits });
    expect(done.status).toBe(200);
    expect(done.body.recoveryCodes.length).toBeGreaterThan(5);
    const me = (await t.call(done.body.token, "GET", "/me")).body;
    expect(me).toMatchObject({ role: "owner", tenantId: id, tenantName: body.name, tenantNameFromSetup: false, teams: { label: "offices", count: 0 } });
  });

  it("stops inviting once anybody else has a way in: a person, or an admin key", async () => {
    const withKey = (await create(wanted())).body.tenant.id;
    expect((await platform(SHARED_TOKEN, "POST", `/tenants/${withKey}/keys`, { name: "recovery" })).status).toBe(201);
    const a = await again(withKey);
    expect([a.status, reasonOf(a)]).toEqual([409, "organization_in_use"]);

    const withPerson = (await create(wanted())).body.tenant.id;
    const colleague = await t.user("admin", undefined, withPerson);
    // Only added, with no sign-in yet: that is no way in, and the owner may still be invited again.
    await t.sql`UPDATE console_users SET last_login_at = NULL WHERE id = ${colleague.id}`;
    expect((await again(withPerson)).status).toBe(200);
    expect(await signal(withPerson)).toBe("pending");
    // A password, single sign-on or a sign-in: each is a way in.
    for (const way of [{ password_hash: "x" }, { oidc_issuer: "https://idp.example", oidc_subject: "s-1" }, { last_login_at: new Date() }]) {
      await t.sql`UPDATE console_users SET ${t.sql(way)} WHERE id = ${colleague.id}`;
      const b = await again(withPerson);
      expect([b.status, reasonOf(b)], Object.keys(way)[0]).toEqual([409, "organization_in_use"]);
      const none = Object.fromEntries(Object.keys(way).map((k) => [k, null]));
      await t.sql`UPDATE console_users SET ${t.sql(none)} WHERE id = ${colleague.id}`;
      expect(await signal(withPerson)).toBe("pending");
    }
    await t.sql`UPDATE console_users SET last_login_at = now() WHERE id = ${colleague.id}`;

    // The provider then waits for nobody: no invitation on the page, none in the list, no state to look at, expired or not.
    await t.sql`UPDATE tenant_owner_invitations SET expires_at = now() - interval '1 hour' WHERE tenant_id = ${withPerson}`;
    for (const id of [withKey, withPerson]) {
      expect(await page(id)).not.toHaveProperty("ownerInvitation");
      expect(await signal(id)).toBeNull();
      expect(await listed("ownerInvitation=open")).not.toContain(id);
      expect(await listed("ownerInvitation=none")).toContain(id);
    }
  });

  it("takes an owner who comes in through single sign-on for one who came in, and a disabled one for nobody to wait for", async () => {
    for (const change of [{ oidc_issuer: "https://idp.example", oidc_subject: "s-2" }, { disabled: true }]) {
      const id = (await create(wanted())).body.tenant.id;
      await t.sql`UPDATE console_users SET ${t.sql(change)} WHERE tenant_id = ${id}`;
      expect(await page(id)).not.toHaveProperty("ownerInvitation");
      expect(await signal(id)).toBeNull();
      const r = await again(id);
      expect([r.status, reasonOf(r)]).toEqual([409, "no_invitation"]);
    }
  });

  it("invites nobody again for a suspended customer, where passwords are off, or for a customer made with a key", async () => {
    const id = (await create(wanted())).body.tenant.id;
    await t.sql`UPDATE tenants SET local_passwords = false WHERE id = ${id}`;
    expect(reasonOf(await again(id))).toBe("passwords_off");
    await t.sql`UPDATE tenants SET local_passwords = true, status = 'suspended' WHERE id = ${id}`;
    expect(reasonOf(await again(id))).toBe("tenant_suspended");
    expect(reasonOf(await again(t.tenantId))).toBe("no_invitation");
  });

  it("does not take a password set at the same moment for an open invitation", async () => {
    const body = wanted();
    const id = (await create(body)).body.tenant.id;
    const token = tokenIn(t.mail.to(body.owner.email)[0]!.text);
    let open!: () => void;
    const held = new Promise<void>((r) => (open = r));
    const gate = t.sql.begin(async (tx) => {
      // The person's row, as the link's use takes it, with the password not yet saved.
      await tx`SELECT 1 FROM console_users WHERE tenant_id = ${id} FOR NO KEY UPDATE`;
      await tx`UPDATE console_users SET password_hash = 'x' WHERE tenant_id = ${id}`;
      await held;
    });
    await new Promise((r) => setTimeout(r, 100));
    const digits = await code(ops);
    const late = platform(ops.token, "POST", `/tenants/${id}/owner-invitation`, { email: address() }, digits);
    try {
      await lockWaiters(t.sql, 1);
    } finally {
      open();
      await gate;
    }
    const r = await late;
    expect([r.status, reasonOf(r)]).toEqual([409, "no_invitation"]);
    expect(await linkWorks(token)).toBe(true);
  });

  it("lets the kind of organization decide the word for groups until the first one, which then keeps it", async () => {
    const kind = (id: string, sector: string) => t.sql`UPDATE tenants SET sector = ${sector} WHERE id = ${id}`;
    const made = async (sector: string | undefined) => {
      const id = (await create(wanted({ sector }))).body.tenant.id as string;
      const { token } = await t.user("owner", undefined, id);
      const word = async () => {
        const [me, page] = [await t.call(token, "GET", "/me"), await t.call(token, "GET", "/teams")];
        expect(page.body.label).toBe(me.body.teams.label);
        return page.body.label as string;
      };
      return { id, token, word };
    };
    const body = await made("public");
    expect(await body.word()).toBe("offices");
    expect(await (await made("general")).word()).toBe("groups");
    expect(await (await made(undefined)).word()).toBe("groups");

    // Nothing saved yet: a change of kind moves the word. From the first group on it does not.
    await kind(body.id, "general");
    expect(await body.word()).toBe("groups");
    await kind(body.id, "public");
    expect((await t.call(body.token, "POST", "/teams", { name: "Registry" })).status).toBe(201);
    await kind(body.id, "general");
    expect(await body.word()).toBe("offices");
    await t.call(body.token, "PUT", "/team-settings", { label: "groups" });
    expect(await body.word()).toBe("groups");

    // A word chosen before the first group stays with it.
    const chosen = await made("public");
    await t.call(chosen.token, "PUT", "/team-settings", { label: "groups" });
    expect((await t.call(chosen.token, "POST", "/teams", { name: "Registry" })).status).toBe(201);
    expect(await chosen.word()).toBe("groups");

    // Choosing only who picks the group keeps the word of the moment, not another one.
    const other = await made("public");
    await t.call(other.token, "PUT", "/team-settings", { choice: "auto" });
    expect(await other.word()).toBe("offices");

    // Groups made by an older version saved no word: their people go on reading «groups», whenever they were made.
    for (const next of [(token: string) => t.call(token, "POST", "/teams", { name: "Taxes" }), (token: string) => t.call(token, "PUT", "/team-settings", { choice: "auto" })]) {
      const older = await made("public");
      await t.sql`INSERT INTO teams (id, tenant_id, name) VALUES (${`team_${older.id}`}, ${older.id}, 'Registry')`;
      expect(await older.word()).toBe("groups");
      expect((await next(older.token)).status).toBeLessThan(300);
      expect(await older.word()).toBe("groups");
    }
  });

  it("goes with the customer when it is deleted", async () => {
    const id = (await create(wanted())).body.tenant.id;
    await t.sql`DELETE FROM console_users WHERE tenant_id = ${id}`;
    expect(await t.sql`SELECT 1 FROM tenant_owner_invitations WHERE tenant_id = ${id}`).toHaveLength(0);
    expect(await page(id)).not.toHaveProperty("ownerInvitation");
  });
});
