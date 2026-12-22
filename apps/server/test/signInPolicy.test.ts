/**
 * The sign-in policy of an organization (1.0.54), against Postgres (TEST_DATABASE_URL; the schema is dropped and
 * recreated): who may change it and how far, the guard that its author meets it first, a second factor for everyone
 * with its grace, the promotion grace, the session maximum and the "no console open" limit, the provider's own
 * organization, and the scenario that matters most: an owner who does not meet a new rule is not locked out.
 */
import { Secret, TOTP } from "otpauth";
import { afterAll, beforeAll, beforeEach, describe, expect, it } from "vitest";
import { createCookieSession, findCookieSession } from "../src/auth/cookieSession.js";
import { updateUser } from "../src/auth/console.js";
import { accountColumns, type AccountRow } from "../src/auth/signIn.js";
import { idleMinutesOf, policyOf, PLATFORM, STANDARD, STRICT, within, floorOf } from "../src/auth/signInPolicy.js";
import { sessionInfo } from "../src/http/consoleSession.js";
import { backgroundIdle } from "../src/lib/background.js";
import { consoleApp, type ConsoleApp } from "./fixtures/consoleApp.js";

const DB = process.env.TEST_DATABASE_URL;
const PW = "a quiet bookshelf in the corner";
const DAY = 86_400_000;

const codeOf = (secret: string, at = Date.now()) =>
  new TOTP({ algorithm: "SHA1", digits: 6, period: 30, secret: Secret.fromBase32(secret.replace(/\s/g, "")) }).generate({ timestamp: at });

describe("sign-in policy rules (no database)", () => {
  const cfg = { CONSOLE_SESSION_HOURS: 12, CONSOLE_IDLE_MINUTES: 60 };

  it("keeps the installation's rules until an owner chooses, and never goes below the floor", () => {
    expect(policyOf(null, cfg)).toEqual({ policy: { preset: "standard", ...STANDARD }, chosen: false });
    // A shorter floor wins over a preset; an organization's shorter rule wins over the floor.
    expect(policyOf({ preset: "standard", ...STANDARD }, { CONSOLE_SESSION_HOURS: 4, CONSOLE_IDLE_MINUTES: 20 }).policy).toMatchObject({ sessionHours: 4, idleMinutes: 20 });
    expect(policyOf({ preset: "strict", ...STRICT }, cfg).policy).toEqual({ preset: "strict", ...STRICT });
    // A floor without an idle limit: the organization's own applies.
    expect(within(STRICT, floorOf({ CONSOLE_SESSION_HOURS: 12, CONSOLE_IDLE_MINUTES: 0 })).idleMinutes).toBe(30);
    expect(idleMinutesOf(0, null)).toBe(0);
    expect(idleMinutesOf(60, { preset: "strict", ...STRICT })).toBe(30);
    expect(idleMinutesOf(20, { preset: "strict", ...STRICT })).toBe(20);
  });

  it("reads a damaged stored value as Strict, never as looser", () => {
    expect(policyOf({ preset: "custom", secondFactor: "nobody" }, cfg).policy).toEqual({ preset: "strict", ...STRICT });
  });

  it("gives the provider's organization fixed rules", () => {
    expect(PLATFORM).toEqual({ secondFactor: "everyone", graceDays: 0, adminGraceDays: 0, sessionHours: 8, idleMinutes: 30 });
  });
});

describe.skipIf(!DB)("sign-in policy (postgres)", () => {
  let t: ConsoleApp;
  let n = 0;
  const ip = () => {
    n++;
    return `10.47.${Math.floor(n / 250)}.${(n % 250) + 1}`;
  };

  beforeAll(async () => {
    t = await consoleApp(DB!);
  });
  afterAll(async () => {
    await t?.close();
  });
  beforeEach(async () => {
    await backgroundIdle();
    await t.sql`DELETE FROM console_users`;
    await t.sql`UPDATE tenants SET sign_in_policy = NULL`;
    t.mail.sent = [];
  });

  const signIn = async (email: string) => {
    const r = await t.auth("/auth/password", { email, password: PW }, { ip: ip() });
    await backgroundIdle();
    return r;
  };
  /** A person with a password (and, with `totp`, an authenticator app), signed in with single sign-on for `token`. */
  const person = async (role: "owner" | "admin" | "editor" | "agent", opts: { totp?: boolean; due?: Date | null } = {}) => {
    const u = await t.user(role);
    await t.sql`UPDATE console_users SET password_hash = ${await t.passwords.hash(PW)}, second_factor_due_at = ${opts.due ?? null} WHERE id = ${u.id}`;
    let secret: string | null = null;
    if (opts.totp) {
      const s = (await t.call(u.token, "POST", "/me/totp", { current: PW })).body;
      expect((await t.call(u.token, "POST", "/me/totp/confirm", { code: codeOf(s.secret) })).status).toBe(200);
      secret = s.secret;
    }
    return { ...u, secret };
  };
  /** A password session of a person with an authenticator app. */
  const passwordSession = async (u: { email: string; secret: string | null }) => {
    const step = (await signIn(u.email)).body;
    expect(step.next).toBe("second-factor");
    const done = await t.auth("/auth/second-factor", { pending: step.pending, code: codeOf(u.secret!, Date.now() + 30_000) }, { ip: ip() });
    expect(done.body.next).toBe("done");
    return done.body.token as string;
  };
  const put = (token: string, body: unknown) => t.call(token, "PUT", "/settings/sign-in-policy", body);
  const view = () => t.admin("GET", "/settings/sign-in-policy");
  const due = async (id: string) => (await t.sql<{ d: Date | null }[]>`SELECT second_factor_due_at AS d FROM console_users WHERE id = ${id}`)[0]!.d;

  it("shows the installation's rules before any choice, and who has no second factor yet", async () => {
    await person("owner", { totp: true });
    await person("admin");
    await person("editor");
    const r = await view();
    expect(r.status).toBe(200);
    expect(r.body).toMatchObject({ chosen: false, policy: { preset: "standard", ...STANDARD }, floor: { sessionHours: 12, idleMinutes: 60, graceDays: 7 } });
    expect(r.body.presets.strict).toEqual(STRICT);
    // The admin without a factor; the editor is not asked while the policy asks owners and admins only.
    expect(r.body.withoutSecondFactor).toBe(1);
  });

  it("is changed by owners only, and confirmed by an e-mail to every owner", async () => {
    const owner = await person("owner", { totp: true });
    const other = await person("owner", { totp: true });
    const admin = await person("admin", { totp: true });
    // The "second factor added" e-mails of the set-up above.
    await backgroundIdle();
    t.mail.sent = [];
    const refused = await put(admin.token, { preset: "strict" });
    expect(refused.status).toBe(403);
    expect(refused.body.error.details).toMatchObject({ reason: "owner_only", action: "settings.sign-in-policy" });
    expect((await view()).body.chosen).toBe(false);
    const ok = await put(owner.token, { preset: "strict" });
    expect(ok.status).toBe(200);
    expect(ok.body).toMatchObject({ chosen: true, policy: { preset: "strict", ...STRICT } });
    await backgroundIdle();
    expect(t.mail.to(owner.email).map((m) => m.subject)).toEqual(["Sign-in policy changed: Acme console"]);
    expect(t.mail.to(other.email)).toHaveLength(1);
    expect(t.mail.to(admin.email)).toHaveLength(0);
    expect(t.mail.to(other.email)[0]!.text).toContain(`By: ${owner.email}`);
    // The same policy saved again: no notice.
    t.mail.sent = [];
    expect((await put(owner.token, { preset: "strict" })).status).toBe(200);
    await backgroundIdle();
    expect(t.mail.sent).toEqual([]);
    const [entry] = await t.sql<{ action: string; changes: any }[]>`SELECT action, changes FROM audit_log WHERE action = 'sign-in-policy.upsert' ORDER BY at LIMIT 1`;
    expect(entry?.changes).toEqual({ preset: "strict" });
  });

  it("refuses rules looser than the installation's", async () => {
    const owner = await person("owner", { totp: true });
    const custom = { preset: "custom", secondFactor: "admins", graceDays: 7, adminGraceDays: 7, sessionHours: 12, idleMinutes: 60 };
    expect((await put(owner.token, custom)).status).toBe(200);
    for (const [rule, value] of [["sessionHours", 13], ["idleMinutes", 61], ["idleMinutes", 0]] as const) {
      const r = await put(owner.token, { ...custom, [rule]: value });
      expect(r.status, `${rule} ${value}`).toBe(400);
      expect(r.body.error.details).toMatchObject({ reason: "below_floor", rule });
    }
    expect((await put(owner.token, { ...custom, graceDays: 8 })).status).toBe(400);
    expect((await put(owner.token, { ...custom, idleMinutes: 5 })).body.error.details).toMatchObject({ reason: "idle_too_short" });
    expect((await view()).body.policy).toMatchObject({ preset: "custom", sessionHours: 12, idleMinutes: 60 });
  });

  it("is refused to an owner signed in with a password who has no second factor yet", async () => {
    const owner = await person("owner", { due: new Date(Date.now() + 2 * DAY) });
    const step = (await signIn(owner.email)).body;
    expect(step).toMatchObject({ next: "setup", postponable: true });
    const session = (await t.auth("/auth/setup/postpone", { pending: step.pending }, { ip: ip() })).body.token as string;
    const refused = await put(session, { preset: "strict" });
    expect(refused.status).toBe(409);
    expect(refused.body.error.details).toMatchObject({ reason: "second_factor_first" });
    expect((await view()).body.chosen).toBe(false);
    // The same owner through single sign-on (the provider handles the second factor), and an admin key: allowed.
    expect((await put(owner.token, { preset: "strict" })).status).toBe(200);
    expect((await t.admin("PUT", "/settings/sign-in-policy", { preset: "standard" })).status).toBe(200);
    // With a factor, their password session may change it.
    const ready = await person("owner", { totp: true });
    expect((await put(await passwordSession(ready), { preset: "strict" })).status).toBe(200);
  });

  it("asks everyone for a second factor, with the grace, and lets nobody's sign-in fail for it", async () => {
    const owner = await person("owner", { totp: true });
    // A second owner with a password and no factor (promoted, within their days), and an editor without one.
    const late = await person("owner", { due: new Date(Date.now() + 5 * DAY) });
    const editor = await person("editor");
    expect((await signIn(editor.email)).body.next).toBe("done");

    expect((await put(await passwordSession(owner), { preset: "strict" })).status).toBe(200);
    // The editor gets Strict's 3 days from now; the second owner keeps the days they had.
    expect(Math.abs((await due(editor.id))!.getTime() - (Date.now() + 3 * DAY))).toBeLessThan(60_000);
    expect(Math.abs((await due(late.id))!.getTime() - (Date.now() + 5 * DAY))).toBeLessThan(60_000);
    expect((await view()).body.withoutSecondFactor).toBe(2);

    // Not locked out: each signs in, is asked to set up a factor (or to postpone within the days), and gets in.
    const step = (await signIn(late.email)).body;
    expect(step).toMatchObject({ next: "setup", postponable: true });
    const setup = (await t.auth("/auth/setup/totp", { pending: step.pending }, { ip: ip() })).body;
    const done = await t.auth("/auth/setup/totp/confirm", { pending: step.pending, code: codeOf(setup.secret) }, { ip: ip() });
    expect(done.body.next).toBe("done");
    expect((await t.call(done.body.token, "GET", "/me")).status).toBe(200);

    const asked = (await signIn(editor.email)).body;
    expect(asked).toMatchObject({ next: "setup", postponable: true });
    const later = await t.auth("/auth/setup/postpone", { pending: asked.pending }, { ip: ip() });
    expect(later.body.next).toBe("done");
    expect((await t.call(later.body.token, "GET", "/me")).status).toBe(200);
    expect((await t.call(later.body.token, "GET", "/me/security")).body).toMatchObject({ secondFactorRequired: true });

    // After the days, the editor sets one up before getting in: asked, never refused.
    await t.sql`UPDATE console_users SET second_factor_due_at = now() - interval '1 minute' WHERE id = ${editor.id}`;
    expect((await signIn(editor.email)).body).toMatchObject({ next: "setup", postponable: false });
  });

  it("keeps a factor for everyone it asks, and forgets the dates when it asks only owners and admins again", async () => {
    const owner = await person("owner", { totp: true });
    const editor = await person("editor", { totp: true });
    const plain = await person("editor");
    expect((await put(owner.token, { preset: "strict" })).status).toBe(200);
    const removed = await t.call(editor.token, "DELETE", "/me/totp", { current: PW });
    expect(removed.status).toBe(409);
    expect(removed.body.error.details).toMatchObject({ reason: "second_factor_required" });
    expect(await due(plain.id)).not.toBeNull();
    expect((await put(owner.token, { preset: "standard" })).status).toBe(200);
    expect(await due(plain.id)).toBeNull();
    expect((await signIn(plain.email)).body.next).toBe("done");
    expect((await t.call(editor.token, "DELETE", "/me/totp", { current: PW })).status).toBe(204);
  });

  it("gives a promotion the organization's grace, and none where it already asked the person", async () => {
    const owner = await person("owner", { totp: true });
    const a = await person("editor");
    await updateUser(t.sql, t.tenantId, a.id, { role: "admin" });
    expect(Math.abs((await due(a.id))!.getTime() - (Date.now() + 7 * DAY))).toBeLessThan(60_000);

    const custom = { preset: "custom", secondFactor: "admins", graceDays: 7, adminGraceDays: 2, sessionHours: 12, idleMinutes: 60 };
    expect((await put(owner.token, custom)).status).toBe(200);
    const b = await person("editor");
    await updateUser(t.sql, t.tenantId, b.id, { role: "admin" });
    expect(Math.abs((await due(b.id))!.getTime() - (Date.now() + 2 * DAY))).toBeLessThan(60_000);

    // Already asked by a policy for everyone: a promotion keeps the date the person had.
    expect((await put(owner.token, { preset: "strict" })).status).toBe(200);
    const d = await person("editor");
    await t.sql`UPDATE console_users SET second_factor_due_at = now() + interval '1 day' WHERE id = ${d.id}`;
    await updateUser(t.sql, t.tenantId, d.id, { role: "admin" });
    expect(Math.abs((await due(d.id))!.getTime() - (Date.now() + DAY))).toBeLessThan(60_000);
    const e = await person("editor");
    await t.sql`UPDATE tenants SET sign_in_policy = jsonb_set(sign_in_policy, '{secondFactor}', '"admins"')`;
    await updateUser(t.sql, t.tenantId, e.id, { role: "admin" });
    // Strict's owners and admins: at once.
    expect(Math.abs((await due(e.id))!.getTime() - Date.now())).toBeLessThan(60_000);
  });

  it("ends sessions past the organization's maximum, now and for every new one", async () => {
    const owner = await person("owner", { totp: true });
    const old = await person("editor");
    await t.sql`UPDATE console_sessions SET created_at = now() - interval '3 hours' WHERE user_id = ${old.id}`;
    expect((await t.call(old.token, "GET", "/me")).status).toBe(200);
    const custom = { preset: "custom", secondFactor: "admins", graceDays: 7, adminGraceDays: 7, sessionHours: 2, idleMinutes: 60 };
    expect((await put(owner.token, custom)).status).toBe(200);
    expect((await t.call(old.token, "GET", "/me")).status).toBe(401);
    expect((await t.call(owner.token, "GET", "/me")).status).toBe(200);
    const fresh = await signIn((await person("editor")).email);
    expect(new Date(fresh.body.expiresAt).getTime()).toBeLessThanOrEqual(Date.now() + 2 * 3_600_000 + 5_000);
    // A key's session in the cookie too.
    const [k] = await t.sql<{ id: string }[]>`SELECT id FROM admin_keys LIMIT 1`;
    const keyed = await createCookieSession(t.sql, { keyId: k!.id }, { method: "key", factor: null, hours: 12, ip: null, userAgent: null });
    expect(keyed.expiresAt.getTime()).toBeLessThanOrEqual(Date.now() + 2 * 3_600_000 + 5_000);
  });

  it("ends a session in the cookie after the organization's shorter time with no console open", async () => {
    const owner = await person("owner", { totp: true });
    const s = await createCookieSession(t.sql, { userId: owner.id }, { method: "sso", factor: null, hours: 12, ip: null, userAgent: null });
    await t.sql`UPDATE console_sessions SET last_seen_at = now() - interval '20 minutes' WHERE public_id = ${s.publicId}`;
    expect(await findCookieSession(t.sql, s.token, 60)).not.toBeNull();
    await t.sql`UPDATE console_sessions SET last_seen_at = now() - interval '20 minutes' WHERE public_id = ${s.publicId}`;
    expect((await put(owner.token, { preset: "custom", secondFactor: "admins", graceDays: 7, adminGraceDays: 7, sessionHours: 12, idleMinutes: 15 })).status).toBe(200);
    expect(await findCookieSession(t.sql, s.token, 60)).toBeNull();
    // A floor without an idle limit still applies the organization's.
    expect(await findCookieSession(t.sql, s.token, 0)).toBeNull();
    const live = await createCookieSession(t.sql, { userId: owner.id }, { method: "sso", factor: null, hours: 12, ip: null, userAgent: null });
    await t.sql`UPDATE console_sessions SET last_seen_at = now() - interval '10 minutes' WHERE public_id = ${live.publicId}`;
    const found = await findCookieSession(t.sql, live.token, 60);
    expect(found).not.toBeNull();
    // The console is told the organization's limit, read with the account.
    const [account] = await t.sql<AccountRow[]>`SELECT ${accountColumns(t.sql)} FROM console_users u JOIN tenants t ON t.id = u.tenant_id WHERE u.id = ${owner.id}`;
    expect(sessionInfo({ CONSOLE_IDLE_MINUTES: 60 }, found!, account!).idleMinutes).toBe(15);
  });

  it("keeps the provider's own organization on its fixed rules", async () => {
    // The platform line's column (`tenants.kind`), as its migration adds it.
    await t.sql`ALTER TABLE tenants ADD COLUMN IF NOT EXISTS kind text NOT NULL DEFAULT 'customer'`;
    try {
      await t.sql`UPDATE tenants SET kind = 'platform' WHERE id = ${t.tenantId}`;
      const owner = await person("owner", { totp: true });
      const r = await view();
      expect(r.body.policy).toEqual({ preset: "platform", ...PLATFORM });
      const refused = await put(owner.token, { preset: "standard" });
      expect(refused.status).toBe(409);
      expect(refused.body.error.details).toMatchObject({ reason: "platform_policy" });
      // Whatever writes the row, the rules stay.
      await t.sql`UPDATE tenants SET sign_in_policy = NULL WHERE id = ${t.tenantId}`;
      expect((await view()).body.policy).toEqual({ preset: "platform", ...PLATFORM });
      const editor = await person("editor");
      expect((await signIn(editor.email)).body).toMatchObject({ next: "setup", postponable: false });
      // Only that organization: a customer one cannot hold or keep the Platform rules.
      await t.sql`UPDATE tenants SET kind = 'customer' WHERE id = ${t.tenantId}`;
      expect((await view()).body.chosen).toBe(false);
      await t.sql`UPDATE tenants SET sign_in_policy = ${t.sql.json({ preset: "platform", ...PLATFORM } as never)} WHERE id = ${t.tenantId}`;
      expect((await view()).body.chosen).toBe(false);
    } finally {
      await t.sql`UPDATE tenants SET kind = 'customer'`;
      await t.sql`UPDATE tenants SET sign_in_policy = NULL`;
      await t.sql`ALTER TABLE tenants DROP COLUMN kind`;
    }
  });

  it("lets the platform read a customer's policy and the floor", async () => {
    const platform = await consoleApp(DB!, { PLATFORM_ADMIN_TOKEN: "platform-token-0123456789abcdef-0123456789" }, { keepSchema: true });
    try {
      const get = (path: string) => platform.app.request(path, { headers: { authorization: "Bearer platform-token-0123456789abcdef-0123456789" } });
      const r = await get(`/v1/platform/tenants/${t.tenantId}/sign-in-policy`);
      expect(r.status).toBe(200);
      expect(await r.json()).toMatchObject({ chosen: false, policy: { preset: "standard" } });
      expect((await get("/v1/platform/tenants/ten_missing/sign-in-policy")).status).toBe(404);
      const floor = await get("/v1/platform/sign-in-policy/floor");
      expect(await floor.json()).toEqual({ floor: { secondFactor: "admins", graceDays: 7, adminGraceDays: 7, sessionHours: 12, idleMinutes: 60 }, presets: { standard: STANDARD, strict: STRICT } });
      expect((await platform.app.request("/v1/platform/sign-in-policy/floor")).status).toBe(401);
    } finally {
      await platform.close();
    }
  });
});
