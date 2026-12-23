/**
 * CONSOLE_PREVIEW=platform: the new console for the provider's operators and the support sessions they open only.
 * On a real database (TEST_DATABASE_URL; the schema is dropped and recreated): a customer's own owner or admin key is
 * refused there (and the console sends them to the classic one), with nothing of their sign-in used up and no session
 * left; the classic console works as with the preview off; an operator signs in into the browser's cookie, which
 * survives a reload and ends as every other session; an operator who signs in to the classic console is taken into the new
 * one with that sign-in, and nobody else is; and an operator and a support session use the new console.
 */
import { mkdtempSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import type { PlatformRole } from "@m-ai-a/protocol";
import { Secret, TOTP } from "otpauth";
import { afterAll, beforeAll, describe, expect, it, vi } from "vitest";
import { createLoginCode, redeemLoginCode } from "../src/auth/console.js";
import { createCookieSession } from "../src/auth/cookieSession.js";
import { HOLD_FAILURES } from "../src/auth/limits.js";
import { recoveryCodesLeft, recoveryKeys, replaceRecoveryCodes } from "../src/auth/recoveryCodes.js";
import { SignIns } from "../src/auth/signIn.js";
import { newTotpSecret } from "../src/auth/totp.js";
import { createTenant } from "../src/db/store.js";
import { loadConfig } from "../src/config.js";
import { backgroundIdle } from "../src/lib/background.js";
import { encrypt } from "../src/lib/crypto.js";
import { signIns } from "../src/http/routes/signIn.js";
import { createOperator, removeOperator, updateOperator } from "../src/platform/operators.js";
import { ensurePlatformOrganization } from "../src/platform/organization.js";
import { consoleApp, ORIGIN, type ConsoleApp } from "./fixtures/consoleApp.js";
import { codeOf, COOKIE_NAME, cookieClient, cookieOf, PW, type Someone, type Tab } from "./fixtures/consoleCookie.js";
import { SoftAuthenticator } from "./fixtures/softAuthenticator.js";

const DB = process.env.TEST_DATABASE_URL;
const SHARED_TOKEN = "platform-token-0123456789abcdefghijklmnop";
const BASE = { SECRET_KEY: "test-secret-key-0123456789abcdefghijkl" };

describe("CONSOLE_PREVIEW values", () => {
  it("reads platform as the new console for the provider only", () => {
    const platform = loadConfig({ ...BASE, CONSOLE_PREVIEW: "platform" });
    expect([platform.CONSOLE_PREVIEW, platform.CONSOLE_PREVIEW_PLATFORM]).toEqual([false, true]);
    for (const on of ["true", "1", "yes"]) expect([loadConfig({ ...BASE, CONSOLE_PREVIEW: on }).CONSOLE_PREVIEW_PLATFORM, loadConfig({ ...BASE, CONSOLE_PREVIEW: on }).CONSOLE_PREVIEW]).toEqual([false, true]);
    for (const off of ["false", "0", "no", undefined]) {
      const cfg = loadConfig({ ...BASE, ...(off ? { CONSOLE_PREVIEW: off } : {}) });
      expect([cfg.CONSOLE_PREVIEW, cfg.CONSOLE_PREVIEW_PLATFORM]).toEqual([false, false]);
    }
    expect(() => loadConfig({ ...BASE, CONSOLE_PREVIEW: "operators" })).toThrow(/CONSOLE_PREVIEW/);
  });
});

describe.skipIf(!DB)("CONSOLE_PREVIEW=platform (postgres)", () => {
  let t: ConsoleApp;
  let c: ReturnType<typeof cookieClient>;
  let platformId: string;
  let n = 0;
  const CONSOLE = { "x-m-ai-a-console": "1" };

  /** What the classic console asks to move its sign-in into the browser's cookie. */
  const handOver = (credential: string | null, o: { cookie?: string; h?: Record<string, string | null> } = {}) =>
    c.page(o.cookie ?? null, "POST", "/auth/console-session/handover", { body: {}, h: { ...(credential ? { authorization: `Bearer ${credential}` } : {}), ...o.h } });

  /** A call as the new console makes it (its header), or as the classic console does (none). */
  const call = async (token: string, method: string, path: string, headers: Record<string, string> = CONSOLE) => {
    const r = await t.app.request(path, { method, headers: { authorization: `Bearer ${token}`, ...headers } });
    const text = await r.text();
    return { status: r.status, body: text ? JSON.parse(text) : null };
  };
  const reasonOf = (r: { body: any }) => r.body?.error?.details?.reason ?? null;

  const operator = async (role: PlatformRole) => {
    const email = `console-op-${++n}@provider.example.org`;
    const op = await t.sql.begin((tx) => createOperator(tx, platformId, { email, name: `Operator ${n}`, role }));
    const secret = newTotpSecret();
    await t.sql`UPDATE console_users SET totp_secret_enc = ${encrypt(t.s.secretsKey, secret)}, totp_confirmed_at = now() WHERE id = ${op.id}`;
    const token = (await redeemLoginCode(t.sql, await createLoginCode(t.sql, op.id), 8, { ip: null, userAgent: null }))!.token;
    const code = async () => {
      await t.sql`UPDATE console_users SET totp_last_step = NULL WHERE id = ${op.id}`;
      return new TOTP({ algorithm: "SHA1", digits: 6, period: 30, secret: Secret.fromBase32(secret) }).generate();
    };
    return { token, code };
  };
  const platform = async (token: string, method: string, path: string, body: unknown, code: string) => {
    const r = await t.app.request(`/v1/platform${path}`, {
      method,
      headers: { authorization: `Bearer ${token}`, "content-type": "application/json", "x-m-ai-a-code": code, "x-forwarded-for": "198.51.100.9" },
      body: JSON.stringify(body),
    });
    return { status: r.status, body: await r.json() };
  };

  beforeAll(async () => {
    t = await consoleApp(DB!, { CONSOLE_PREVIEW: "platform", PLATFORM_API: "on", PLATFORM_ADMIN_TOKEN: SHARED_TOKEN });
    platformId = (await ensurePlatformOrganization(t.sql)).id;
    c = cookieClient(t);
  });
  afterAll(async () => {
    await t?.close();
  });

  it("keeps the classic console as with the preview off for a customer: nothing offered, no sign-in of theirs moved into the browser's cookie", async () => {
    const methods = await t.auth("/auth/methods");
    expect(methods.status).toBe(200);
    expect(methods.body.consolePreview).toBeUndefined();
    const owner = await t.user("owner");
    // Their sign-in, a key, a word that is neither and no credential at all: the answer of a route that does not exist.
    const unknown = await c.page(null, "POST", "/auth/console-session/no-such-route", { body: {} });
    for (const credential of [owner.token, t.adminKey, "ga_cs_not_a_session_at_all", "ga_ak_not_a_key_at_all", "something else", null]) {
      const over = await handOver(credential);
      expect([credential, over.status, over.body.error.message, over.headers.get("set-cookie")]).toEqual([credential, 404, unknown.body.error.message, null]);
    }
    expect(await t.sql`SELECT 1 FROM audit_log WHERE action LIKE 'auth.console-handover%' AND actor_id = ${owner.id}`).toHaveLength(0);
    const classic = await call(owner.token, "GET", "/v1/admin/me", {});
    expect([classic.status, classic.body.type, classic.body.providerConsole]).toEqual([200, "user", undefined]);
    expect((await call(t.adminKey, "GET", "/v1/admin/assistants", {})).status).toBe(200);
    expect((await call(t.adminKey, "GET", "/v1/admin/me", {})).body.providerConsole).toBeUndefined();
  });

  it("refuses the new console to a customer's own owner and admin key, and lets the sign-in made there end", async () => {
    const owner = await t.user("owner");
    const me = await call(owner.token, "GET", "/v1/admin/me");
    expect([me.status, reasonOf(me)]).toEqual([403, "console_platform_only"]);
    expect(reasonOf(await call(owner.token, "GET", "/v1/admin/assistants"))).toBe("console_platform_only");
    const key = await call(t.adminKey, "GET", "/v1/admin/me");
    expect([key.status, reasonOf(key)]).toEqual([403, "console_platform_only"]);
    // The console ends the session it made before sending the person to /admin/.
    expect((await call(owner.token, "POST", "/v1/admin/logout")).status).toBeLessThan(300);
    expect((await call(owner.token, "GET", "/v1/admin/me", {})).status).toBe(401);
  });

  it("lets an operator and the support session an operator opens use the new console", async () => {
    const ops = await operator("operations");
    const me = await call(ops.token, "GET", "/v1/admin/me");
    expect(me.status).toBe(200);
    expect(me.body.tenantId).toBe(platformId);

    const customer = await createTenant(t.sql, "Customer looked after by the provider");
    expect((await platform(ops.token, "PUT", `/tenants/${customer}/management`, { management: "managed" }, await ops.code())).status).toBe(200);
    const entered = await platform(ops.token, "POST", `/tenants/${customer}/enter`, { scope: "write", reason: "Checking the assistant for the customer" }, await ops.code());
    expect(entered.status).toBe(201);
    const inside = await call(entered.body.token, "GET", "/v1/admin/me");
    expect([inside.status, inside.body.type, inside.body.tenantId]).toEqual([200, "support", customer]);
    expect((await call(entered.body.token, "GET", "/v1/admin/sources")).status).toBe(200);
  });

  // ------------------------------------------------------------------ the operators' session in the browser's cookie

  /** A customer's person, with an authenticator app and recovery codes when `app`. */
  const customerPerson = async (role: "owner" | "editor", app: boolean): Promise<Someone & { codes: string[] }> => {
    const u = await t.user(role);
    const secret = app ? newTotpSecret() : null;
    await t.sql`
      UPDATE console_users SET password_hash = ${await t.passwords.hash(PW)},
        totp_secret_enc = ${secret ? encrypt(t.s.secretsKey, secret) : null}, totp_confirmed_at = ${secret ? new Date() : null}
      WHERE id = ${u.id}`;
    await t.sql`DELETE FROM console_sessions WHERE user_id = ${u.id}`;
    const codes = app ? await t.sql.begin((tx) => replaceRecoveryCodes(tx, recoveryKeys(t.s.cfg), u.id)) : [];
    return { id: u.id, email: u.email, secret, codes };
  };
  const signedIn = async (role: PlatformRole = "operations") => {
    const who = await c.operator(platformId, role);
    return { who, tab: await c.signIn(who) };
  };
  const provider = (tab: Tab, method: string, path: string, body?: unknown, h: Record<string, string | null> = {}) =>
    c.page(tab.cookie, method, `/v1/platform${path}`, { id: tab.id, body, h });

  it("signs an operator in into the cookie: a reload and a new tab are still in, on both APIs; signing out in one ends both", async () => {
    const who = await c.operator(platformId, "operations");
    const answer = await c.signInAnswer(who);
    expect(answer.body).toMatchObject({ next: "done", session: { method: "password", factor: "totp", tenantId: platformId, confirmWith: ["totp"] } });
    expect(answer.body.token).toBeUndefined();
    expect(answer.headers.get("set-cookie")).toMatch(/^__Host-ga_console=ga_cc_[\w-]{43}; Path=\/; HttpOnly; Secure; SameSite=Strict$/);
    const one: Tab = { cookie: cookieOf(answer)!, id: answer.body.session.id };

    const probe = await c.page(one.cookie, "GET", "/auth/console-session");
    expect(probe.body.session.id).toBe(one.id);
    const two: Tab = { cookie: one.cookie, id: probe.body.session.id };
    for (const tab of [one, two]) {
      expect((await c.admin(tab, "GET", "/me")).body).toMatchObject({ type: "operator", tenantId: platformId });
      expect((await provider(tab, "GET", "/tenants")).status).toBe(200);
    }
    expect((await c.admin(two, "POST", "/session/keep-alive")).status).toBe(204);
    expect((await c.admin(two, "POST", "/logout")).status).toBe(204);
    for (const r of [await c.admin(one, "GET", "/me"), await provider(one, "GET", "/tenants")]) expect([r.status, reasonOf(r)]).toEqual([401, "session_ended"]);
    expect((await c.page(one.cookie, "GET", "/auth/console-session")).body).toEqual({ session: null });
  });

  // ------------------------------------------------------------------ an operator who signs in to the classic console

  /** An operator signed in to the classic console (/admin/) with their password and a code: that sign-in's token. */
  const classicSignIn = async (who: Someone): Promise<string> => {
    const first = await t.auth("/auth/password", { email: who.email, password: PW }, { ip: c.ip() });
    const last = first.body.next === "second-factor" ? await t.auth("/auth/second-factor", { pending: first.body.pending, code: await c.freshCode(who.id, who.secret!) }, { ip: c.ip() }) : first;
    if (last.body.next !== "done") throw new Error(JSON.stringify(last.body));
    return last.body.token;
  };
  const cookieSessionsOf = (id: string) => t.sql`SELECT 1 FROM console_sessions WHERE user_id = ${id} AND carrier = 'cookie'`;

  it("moves an operator's classic sign-in into the cookie, once: the provider's console opens without a second sign-in", async () => {
    const who = await c.operator(platformId, "operations");
    const bearer = await classicSignIn(who);
    // The classic console learns that the provider's console is there, for them, with this sign-in.
    expect((await call(bearer, "GET", "/v1/admin/me", {})).body).toMatchObject({ type: "operator", providerConsole: "this-sign-in" });
    const [before] = await t.sql`SELECT expires_at FROM console_sessions WHERE user_id = ${who.id}`;

    // Not for another website's page, nor without the console's header: nothing is moved by that.
    for (const h of [{ "x-m-ai-a-console": null }, { origin: "https://evil.example" }, { origin: null }, { "sec-fetch-site": "cross-site" }] as Record<string, string | null>[]) {
      const r = await handOver(bearer, { h });
      expect([h, r.status, r.headers.get("set-cookie")]).toEqual([h, 403, null]);
    }
    const r = await handOver(bearer);
    expect([r.status, r.body.session]).toEqual([200, expect.objectContaining({ method: "password", factor: "totp", tenantId: platformId, confirmWith: ["totp"] })]);
    expect(new Date(r.body.session.expiresAt).getTime()).toBe(before!.expires_at.getTime());
    expect(JSON.stringify(r.body)).not.toMatch(/ga_c[sc]_/);
    const tab: Tab = { cookie: cookieOf(r)!, id: r.body.session.id };
    expect((await c.admin(tab, "GET", "/me")).body).toMatchObject({ type: "operator", tenantId: platformId, providerConsole: "this-sign-in" });
    expect((await provider(tab, "GET", "/tenants")).status).toBe(200);
    // It confirms as every session in the cookie: moved is not confirmed.
    const customer = await createTenant(t.sql, "Customer of a moved sign-in");
    expect(reasonOf(await provider(tab, "PUT", `/tenants/${customer}/management`, { management: "managed" }))).toBe("confirm_required");

    // The token of before is dead, and moves nothing a second time: the session it became stays.
    expect((await call(bearer, "GET", "/v1/admin/me", {})).status).toBe(401);
    const again = await handOver(bearer);
    expect([again.status, again.headers.get("set-cookie")]).toEqual([404, null]);
    expect((await c.admin(tab, "GET", "/me")).status).toBe(200);
    expect(await t.sql`SELECT changes FROM audit_log WHERE action = 'auth.console-handover' AND actor_id = ${who.id}`).toEqual([{ changes: { method: "password", factor: "totp" } }]);
  });

  it("moves it once when it is asked twice at the same moment", async () => {
    const who = await c.operator(platformId, "viewer");
    const bearer = await classicSignIn(who);
    const both = await Promise.all([handOver(bearer), handOver(bearer)]);
    expect(both.map((r) => r.status).sort()).toEqual([200, 404]);
    expect(await cookieSessionsOf(who.id)).toHaveLength(1);
  });

  it("leaves an operator in the classic console when their sign-in cannot confirm in the new one: a passkey alone, single sign-on", async () => {
    const who = await c.operator(platformId, "support");
    const bearer = await classicSignIn(who);
    const passkey = (id: string) => t.sql`INSERT INTO console_passkeys (id, user_id, credential_id, public_key, counter, rp_id, name) VALUES (${id}, ${who.id}, ${"cred-" + id}, '\\x00', 0, 'console.example.com', 'Laptop')`;
    await passkey("psk_op1");
    const [app] = await t.sql`SELECT totp_secret_enc FROM console_users WHERE id = ${who.id}`;
    await t.sql`UPDATE console_users SET totp_secret_enc = NULL, totp_confirmed_at = NULL WHERE id = ${who.id}`;
    const sso = await operator("operations");
    for (const token of [bearer, sso.token]) {
      const r = await handOver(token);
      expect([r.status, reasonOf(r), r.headers.get("set-cookie")]).toEqual([409, "confirm_unavailable", null]);
      // The classic console knows it before anybody clicks: the provider's console is another tab's, with its own sign-in.
      expect((await call(token, "GET", "/v1/admin/me", {})).body).toMatchObject({ type: "operator", providerConsole: "own-sign-in" });
    }
    expect(await cookieSessionsOf(who.id)).toHaveLength(0);
    // With the app beside the passkey, the same sign-in moves.
    await t.sql`UPDATE console_users SET totp_secret_enc = ${app!.totp_secret_enc}, totp_confirmed_at = now() WHERE id = ${who.id}`;
    expect((await call(bearer, "GET", "/v1/admin/me", {})).body.providerConsole).toBe("this-sign-in");
    expect((await handOver(bearer)).body.session.confirmWith).toEqual(["totp"]);
  });

  it("moves nothing of a sign-in that is over: expired, disabled, no longer an operator", async () => {
    const ways: [string, (id: string) => Promise<unknown>][] = [
      ["expired", (id) => t.sql`UPDATE console_sessions SET expires_at = now() - interval '1 second' WHERE user_id = ${id}`],
      ["disabled", (id) => t.sql`UPDATE console_users SET disabled = true WHERE id = ${id}`],
      ["no longer an operator", (id) => t.sql.begin((tx) => removeOperator(tx, platformId, id))],
    ];
    for (const [how, end] of ways) {
      const who = await c.operator(platformId, "operations");
      const bearer = await classicSignIn(who);
      await end(who.id);
      const r = await handOver(bearer);
      expect([how, r.status, r.headers.get("set-cookie"), (await cookieSessionsOf(who.id)).length]).toEqual([how, 404, null, 0]);
    }
  });

  it("meets nobody who is both an operator and a customer's person: the database keeps the two apart", async () => {
    const who = await c.operator(platformId, "operations");
    const owner = await t.user("owner");
    const refusal = (q: Promise<unknown>) => q.then(() => "allowed", (e: { detail?: string }) => e.detail);
    expect(await refusal(t.sql`UPDATE console_users SET email = ${who.email} WHERE id = ${owner.id}`)).toBe("address_is_operator");
    expect(await refusal(t.sql`UPDATE console_users SET platform_role = 'platform_owner' WHERE id = ${owner.id}`)).toBe("platform_role_outside");
    const r = await handOver(owner.token);
    expect([r.status, r.headers.get("set-cookie")]).toEqual([404, null]);
    expect((await call(owner.token, "GET", "/v1/admin/me", {})).body).toMatchObject({ type: "user", tenantId: t.tenantId });
  });

  it("ends the session of the cookie the browser had, and the customers' consoles opened from it go on for the same operator", async () => {
    const { who, tab } = await signedIn();
    const customer = await createTenant(t.sql, "Customer with a tab open");
    await t.sql`UPDATE tenants SET management = 'managed' WHERE id = ${customer}`;
    const entered = await provider(tab, "POST", `/tenants/${customer}/enter`, { scope: "write", reason: "Checking the assistant for the customer" }, { "x-m-ai-a-code": await c.freshCode(who.id, who.secret) });
    expect(entered.status, JSON.stringify(entered.body)).toBe(201);
    const inside: Tab = { cookie: tab.cookie, id: entered.body.session };
    expect((await c.admin(inside, "GET", "/me")).body.type).toBe("support");
    const r = await handOver(await classicSignIn(who), { cookie: tab.cookie });
    expect(r.status).toBe(200);
    expect(await cookieSessionsOf(who.id)).toHaveLength(1);
    const now = cookieOf(r)!;
    expect((await c.admin({ cookie: now, id: entered.body.session }, "GET", "/me")).body).toMatchObject({ type: "support", tenantId: customer });
    expect((await c.admin(inside, "GET", "/me")).status).toBe(401);
    expect(reasonOf(await c.admin({ cookie: now, id: tab.id }, "GET", "/me"))).toBe("session_changed");
    // Another operator's hand-over in the same browser ends them.
    const other = await handOver(await classicSignIn(await c.operator(platformId, "operations")), { cookie: now });
    expect(reasonOf(await c.admin({ cookie: cookieOf(other)!, id: entered.body.session }, "GET", "/me"))).toBe("support_ended");
  });

  it("lets an operator change their own sign-in from either console: password, recovery codes, authenticator app, other sessions", async () => {
    for (const from of ["classic", "new"]) {
      const who = await c.operator(platformId, "support");
      const other = await classicSignIn(who);
      const mine: { token: string } | { tab: Tab } = from === "classic" ? { token: await classicSignIn(who) } : { tab: await c.signIn(who) };
      const ask = (method: string, path: string, body?: unknown) => ("tab" in mine ? c.admin(mine.tab, method, path, body) : t.call(mine.token, method, path, body));
      const code = () => c.freshCode(who.id, who.secret);

      expect([from, (await ask("GET", "/me/security")).body.sessions.length]).toEqual([from, 2]);
      expect((await ask("DELETE", "/me/sessions")).body).toEqual({ ended: 1 });
      expect((await t.call(other, "GET", "/me")).status).toBe(401);

      const next = `${PW}, ${from}`;
      const wrong = await ask("PUT", "/me/password", { current: "not the password at all", password: next, code: await code() });
      expect([wrong.status, reasonOf(wrong)]).toEqual([403, "step_up"]);
      expect((await ask("PUT", "/me/password", { current: PW, password: next, code: await code() })).status).toBe(204);
      expect(reasonOf(await t.auth("/auth/password", { email: who.email, password: PW }, { ip: c.ip() }))).toBe("sign_in_failed");
      expect((await t.auth("/auth/password", { email: who.email, password: next }, { ip: c.ip() })).body.next).toBe("second-factor");

      expect((await ask("POST", "/me/recovery-codes", { code: await code() })).body.codes).toHaveLength(10);
      const setup = await ask("POST", "/me/totp", { code: await code() });
      expect(setup.status).toBe(200);
      expect((await ask("POST", "/me/totp/confirm", { code: codeOf(setup.body.secret) })).status).toBe(200);
      expect((await ask("GET", "/me")).body.type).toBe("operator");
    }
    // An admin key has no account.
    expect(reasonOf(await t.call(t.adminKey, "GET", "/me/security"))).toBe("not_a_user");
  });

  it("gives no cookie and no session to a customer's person: refused at the end, with nothing of theirs used up", async () => {
    // Without a second factor: at the password. With one: only after it, so the password alone says nothing.
    const editor = await customerPerson("editor", false);
    const plain = await c.signInAnswer(editor);
    expect([plain.status, reasonOf(plain), plain.headers.get("set-cookie")]).toEqual([403, "console_platform_only", null]);

    const owner = await customerPerson("owner", true);
    const steps = [await c.freshCode(owner.id, owner.secret!), owner.codes[0]!];
    const step = async () => (await t.sql<{ totp_last_step: string | null }[]>`SELECT totp_last_step FROM console_users WHERE id = ${owner.id}`)[0]!.totp_last_step;
    const before = await step();
    for (const code of steps) {
      const first = await c.page(null, "POST", "/auth/password", { body: { email: owner.email, password: PW } });
      expect(first.body).toMatchObject({ next: "second-factor", methods: ["totp", "recovery"] });
      const r = await c.page(null, "POST", "/auth/second-factor", { body: { pending: first.body.pending, code } });
      expect([r.status, reasonOf(r), r.headers.get("set-cookie"), r.body.token]).toEqual([403, "console_platform_only", null, undefined]);
    }
    expect(await step()).toBe(before);
    expect(await recoveryCodesLeft(t.sql, recoveryKeys(t.s.cfg), owner.id)).toBe(owner.codes.length);
    expect(await t.sql`SELECT 1 FROM console_sessions WHERE user_id IN ${t.sql([editor.id, owner.id])}`).toHaveLength(0);
    await backgroundIdle();
    const denied = await t.sql<{ actor_id: string; changes: unknown }[]>`SELECT actor_id, changes FROM audit_log WHERE action = 'auth.login-denied' AND actor_id IN ${t.sql([editor.id, owner.id])}`;
    expect(new Set(denied.map((d) => d.actor_id))).toEqual(new Set([editor.id, owner.id]));
    for (const d of denied) expect(d.changes).toEqual({ reason: "console_platform_only" });

    // The same recovery code opens the classic console, where the page sends them.
    const classic = await t.auth("/auth/password", { email: owner.email, password: PW }, { ip: c.ip() });
    const done = await t.auth("/auth/second-factor", { pending: classic.body.pending, code: owner.codes[0]! }, { ip: c.ip() });
    expect([done.status, typeof done.body.token]).toEqual([200, "string"]);
  });

  describe("the attempts of a sign-in refused there", () => {
    /** A sign-in at /console/ from one address, with the right password and, with an app, a right code: its last answer. */
    const refusedFrom = async (ip: string, who: Someone, tenant?: string) => {
      const h = { "x-forwarded-for": ip };
      const first = await c.page(null, "POST", "/auth/password", { body: { email: who.email, password: PW, ...(tenant ? { tenant } : {}) }, h });
      if (!who.secret) return { answer: first, pending: null };
      expect(first.body.next, JSON.stringify(first.body)).toBe("second-factor");
      const pending = first.body.pending as string;
      return { answer: await c.page(null, "POST", "/auth/second-factor", { body: { pending, code: await c.freshCode(who.id, who.secret) }, h }), pending };
    };
    /** What is counted for this e-mail from its addresses, and for the account's codes. */
    const counted = async (who: Someone) => {
      const s = signIns(t.s);
      const rows = await t.sql<{ failures: number }[]>`
        SELECT failures FROM console_sign_in_holds WHERE (subject = ${s.subject(who.email)} AND address <> '*') OR subject = ${s.accountSubject(who.id)}`;
      return rows.reduce((n, r) => n + r.failures, 0);
    };

    it("are taken back when the person was right: the classic console opens after as many as they like, and nobody gets a mail", async () => {
      for (const app of [false, true]) {
        const who = await customerPerson(app ? "owner" : "editor", app);
        // Two addresses: more than an address may count, then more than an account may count from all of them.
        const addresses = [c.ip(), c.ip()];
        for (const ip of addresses) {
          for (let i = 0; i <= HOLD_FAILURES; i++) expect([app, i, reasonOf((await refusedFrom(ip, who)).answer)]).toEqual([app, i, "console_platform_only"]);
        }
        expect([app, await counted(who)]).toEqual([app, 0]);
        await backgroundIdle();
        for (const ip of addresses) expect((await t.auth("/auth/password", { email: who.email, password: PW }, { ip })).body.next).toBe(app ? "second-factor" : "done");
        expect(await t.sql`SELECT 1 FROM audit_log WHERE action = 'auth.locked' AND target_id = ${who.id}`).toHaveLength(0);
        expect(t.mail.to(who.email)).toEqual([]);
      }
    });

    it("count as before when something was wrong: a password, or a code after the right password", async () => {
      const editor = await customerPerson("editor", false);
      const from = c.ip();
      const wrong = (ip: string, email: string) => c.page(null, "POST", "/auth/password", { body: { email, password: "not this one at all" }, h: { "x-forwarded-for": ip } });
      for (let i = 0; i < HOLD_FAILURES; i++) expect((await wrong(from, editor.email)).status).toBe(401);
      expect(reasonOf((await refusedFrom(from, editor)).answer)).toBe("sign_in_failed");
      expect(reasonOf(await t.auth("/auth/password", { email: editor.email, password: PW }, { ip: from }))).toBe("sign_in_failed");

      // The right password alone, with wrong codes: nothing of it is taken back.
      const owner = await customerPerson("owner", true);
      const at = c.ip();
      const h = { "x-forwarded-for": at };
      for (let round = 0; round < 2; round++) {
        const first = await c.page(null, "POST", "/auth/password", { body: { email: owner.email, password: PW }, h });
        for (let i = 0; i < 4; i++) expect((await c.page(null, "POST", "/auth/second-factor", { body: { pending: first.body.pending, code: "aaaa-bbbb-cccc" }, h })).status).toBe(401);
      }
      expect(reasonOf((await t.auth("/auth/password", { email: owner.email, password: PW }, { ip: at })))).toBe("sign_in_failed");
    });

    it("take back their own alone when the e-mail is another organization's too, and once: a refused sign-in is over", async () => {
      for (const app of [false, true]) {
        const who = await customerPerson(app ? "owner" : "editor", app);
        const other = await createTenant(t.sql, "Another organization with this address");
        await t.user("editor", who.email, other);
        const from = c.ip();
        for (let i = 0; i < 6; i++) await c.page(null, "POST", "/auth/password", { body: { email: who.email, password: "not this one at all", tenant: other }, h: { "x-forwarded-for": from } });
        expect([app, await counted(who)]).toEqual([app, 6]);
        const { answer, pending } = await refusedFrom(from, who, t.tenantId);
        expect([app, reasonOf(answer)]).toEqual([app, "console_platform_only"]);
        expect([app, await counted(who)]).toEqual([app, 6]);
        if (!pending) continue;
        const again = await c.page(null, "POST", "/auth/second-factor", { body: { pending, code: await c.freshCode(who.id, who.secret!) }, h: { "x-forwarded-for": from } });
        expect([again.status, reasonOf(again)]).toEqual([410, "pending_expired"]);
        expect(await counted(who)).toBe(6);
      }
    });

    it("are taken back once when two right codes end the same sign-in at the same moment", async () => {
      const who = await customerPerson("owner", true);
      const other = await createTenant(t.sql, "Another organization of this person");
      await t.user("editor", who.email, other);
      const h = { "x-forwarded-for": c.ip() };
      for (let i = 0; i < 6; i++) await c.page(null, "POST", "/auth/password", { body: { email: who.email, password: "not this one at all", tenant: other }, h });
      const { pending } = (await c.page(null, "POST", "/auth/password", { body: { email: who.email, password: PW, tenant: t.tenantId }, h })).body;
      /** Holds whoever comes until two are there. */
      const two = () => {
        let here = 0;
        let go = () => {};
        const both = new Promise<void>((r) => (go = r));
        return () => {
          if (++here === 2) go();
          return both;
        };
      };
      // Both codes are counted before either is looked at, and both refused before either takes back what was counted.
      const [bothCounted, bothRefused] = [two(), two()];
      const completing = SignIns.prototype.completing;
      const counting = vi.spyOn(SignIns.prototype, "completing").mockImplementation(async function (this: SignIns, ...args) {
        await bothCounted();
        return completing.apply(this, args);
      });
      const begin = t.s.sql.begin as (...args: unknown[]) => Promise<unknown>;
      const refusing = vi.spyOn(t.s.sql, "begin").mockImplementation((async (...args: unknown[]) => {
        try {
          return await begin(...args);
        } catch (err) {
          if ((err as { details?: { reason?: string } }).details?.reason === "console_platform_only") await bothRefused();
          throw err;
        }
      }) as never);
      try {
        const answers = await Promise.all(who.codes.slice(0, 2).map((code) => c.page(null, "POST", "/auth/second-factor", { body: { pending, code }, h })));
        expect(answers.map(reasonOf)).toEqual(["console_platform_only", "console_platform_only"]);
        expect(answers.map((r) => r.headers.get("set-cookie"))).toEqual([null, null]);
      } finally {
        counting.mockRestore();
        refusing.mockRestore();
      }
      // The six wrong passwords against the other organization stay counted.
      expect(await counted(who)).toBe(6);
    });

    it("are taken back after a passkey too", async () => {
      const who = await customerPerson("editor", false);
      const { token } = (await t.auth("/auth/password", { email: who.email, password: PW }, { ip: c.ip() })).body;
      const key = new SoftAuthenticator(new URL(ORIGIN).hostname, ORIGIN);
      const creation = (await t.call(token, "POST", "/me/passkeys/options", { current: PW })).body;
      expect((await t.call(token, "POST", "/me/passkeys", { response: key.register(creation), name: "Laptop" })).status).toBe(200);
      const h = { "x-forwarded-for": c.ip() };
      for (let i = 0; i < 6; i++) {
        const { pending } = (await c.page(null, "POST", "/auth/password", { body: { email: who.email, password: PW }, h })).body;
        const options = (await c.page(null, "POST", "/auth/passkey/options", { body: { pending }, h })).body;
        const r = await c.page(null, "POST", "/auth/passkey", { body: { pending, response: key.assert(options) }, h });
        expect([i, r.status, reasonOf(r)]).toEqual([i, 403, "console_platform_only"]);
      }
      expect(await counted(who)).toBe(0);
    });
  });

  it("does not set up a second factor for a console that will not open, and says nothing with a wrong password", async () => {
    const owner = await customerPerson("owner", false);
    const wrong = await c.page(null, "POST", "/auth/password", { body: { email: owner.email, password: "not this one at all" } });
    expect([wrong.status, reasonOf(wrong)]).toEqual([401, "sign_in_failed"]);
    const right = await c.signInAnswer(owner);
    expect([right.status, reasonOf(right)]).toEqual([403, "console_platform_only"]);
    expect(await t.sql`SELECT 1 FROM console_pending_sign_ins WHERE user_id = ${owner.id}`).toHaveLength(0);
  });

  it("answers every admin key the same, a right one included: this console is not for them", async () => {
    const answers = [];
    for (const key of [t.adminKey, "ga_ak_not_a_key_at_all"]) {
      const r = await c.page(null, "POST", "/auth/console-session/key", { body: { key } });
      const { requestId: _, ...error } = r.body.error;
      answers.push([r.status, error, r.headers.get("set-cookie")]);
    }
    expect(answers[0]).toEqual([403, expect.objectContaining({ details: { reason: "console_platform_only" } }), null]);
    expect(answers[1]).toEqual(answers[0]);
  });

  it("refuses a customer's cookie from before (another mode, a role taken away) on every call but signing out", async () => {
    const owner = await customerPerson("owner", true);
    const made = await t.sql.begin((tx) => createCookieSession(tx, { userId: owner.id }, { method: "password", factor: "totp", hours: 8, ip: null, userAgent: null }));
    const tab: Tab = { cookie: made.token, id: made.publicId };
    for (const path of ["/me", "/assistants", "/users"]) {
      const r = await c.admin(tab, "GET", path);
      expect([path, r.status, reasonOf(r)]).toEqual([path, 403, "console_platform_only"]);
    }
    expect((await provider(tab, "GET", "/tenants")).status).toBe(403);
    const out = await c.admin(tab, "POST", "/logout");
    expect([out.status, out.headers.get("set-cookie")]).toEqual([204, expect.stringContaining("Max-Age=0")]);
    expect((await c.admin(tab, "GET", "/me")).status).toBe(401);
  });

  it("ends the operator's session as every other: expired, unused, revoked elsewhere, disabled, another role, removed", async () => {
    const ways: [string, (x: Awaited<ReturnType<typeof signedIn>>) => Promise<unknown>][] = [
      ["expired", ({ who }) => t.sql`UPDATE console_sessions SET expires_at = now() - interval '1 second' WHERE user_id = ${who.id}`],
      ["unused", ({ who }) => t.sql`UPDATE console_sessions SET last_seen_at = now() - interval '61 minutes' WHERE user_id = ${who.id}`],
      ["revoked", async ({ who }) => expect((await c.admin(await c.signIn(who), "DELETE", "/me/sessions")).body).toEqual({ ended: 1 })],
      ["disabled", ({ who }) => t.sql.begin((tx) => updateOperator(tx, platformId, who.id, { disabled: true }))],
      ["given another role", ({ who }) => t.sql.begin((tx) => updateOperator(tx, platformId, who.id, { role: "viewer" }))],
      ["removed", ({ who }) => t.sql.begin((tx) => removeOperator(tx, platformId, who.id))],
    ];
    for (const [how, end] of ways) {
      const x = await signedIn();
      expect((await provider(x.tab, "GET", "/tenants")).status, how).toBe(200);
      await end(x);
      for (const r of [await c.admin(x.tab, "GET", "/me"), await provider(x.tab, "GET", "/tenants")]) {
        expect([how, r.status, reasonOf(r), r.headers.get("set-cookie")]).toEqual([how, 401, "session_ended", null]);
      }
    }
  });

  it("takes a marked call with a code beside it, once, or with a proof given before; never with neither, on the cookie alone", async () => {
    const { who, tab } = await signedIn();
    const customer = await createTenant(t.sql, "Customer the provider will look after");
    const path = `/tenants/${customer}/management`;
    const managed = { management: "managed" };
    const refused = await provider(tab, "PUT", path, managed);
    expect([refused.status, reasonOf(refused), refused.body.error.details.methods]).toEqual([403, "confirm_required", ["totp"]]);
    for (const wrong of ["000000", "", "abc"]) expect((await provider(tab, "PUT", path, managed, { "x-m-ai-a-code": wrong })).status).toBe(403);
    const code = await c.freshCode(who.id, who.secret);
    expect((await provider(tab, "PUT", path, managed, { "x-m-ai-a-code": code })).status).toBe(200);
    // The same code again, for another customer: used.
    const next = await createTenant(t.sql, "Another customer");
    expect((await provider(tab, "PUT", `/tenants/${next}/management`, managed, { "x-m-ai-a-code": code })).status).toBe(403);
    // A proof given first holds for that exact call only.
    const exact = { method: "PUT", path: `/v1/platform/tenants/${next}/management`, body: managed };
    expect((await c.confirm(tab, { ...exact, code: await c.freshCode(who.id, who.secret) })).status).toBe(204);
    const third = await createTenant(t.sql, "A third customer");
    expect((await provider(tab, "PUT", `/tenants/${third}/management`, managed)).status).toBe(403);
    expect((await provider(tab, "PUT", `/tenants/${next}/management`, managed)).status).toBe(200);
  });

  it("refuses another website's request that brings the operator's cookie, on both APIs", async () => {
    const { tab } = await signedIn();
    const cases: [string, Record<string, string | null>, string][] = [
      ["no console header", { "x-m-ai-a-console": null }, "console_header"],
      ["cross-site", { "sec-fetch-site": "cross-site" }, "fetch_site"],
      ["same site, another host", { "sec-fetch-site": "same-site" }, "fetch_site"],
      ["another origin", { origin: "https://evil.example" }, "origin"],
      ["a sandboxed page", { origin: "null" }, "origin"],
    ];
    for (const [how, h, reason] of cases) {
      for (const path of ["/v1/admin/logout", "/v1/platform/tenants"]) {
        const r = await c.page(tab.cookie, "POST", path, { id: tab.id, h, body: { name: "Made by another website" } });
        expect([how, path, r.status, reasonOf(r)]).toEqual([how, path, 403, reason]);
      }
    }
    expect((await c.admin(tab, "GET", "/me")).status).toBe(200);
    expect(await t.sql`SELECT 1 FROM tenants WHERE name = 'Made by another website'`).toHaveLength(0);
    // Without the header the classic console and scripts never read the cookie as a credential either.
    const headers = { cookie: `${COOKIE_NAME}=${tab.cookie}` };
    expect((await t.app.request("/v1/admin/me", { headers })).status).toBe(403);
    expect((await t.app.request("/mcp", { method: "POST", headers: { ...headers, "content-type": "application/json" }, body: "{}" })).status).toBe(401);
    expect((await t.app.request("/v1/conversations", { headers })).status).toBe(401);
  });

  it("leaves CONSOLE_PREVIEW=true as it was: the new console for everyone", async () => {
    const open = await consoleApp(DB!, { CONSOLE_PREVIEW: "true" }, { keepSchema: true });
    try {
      const owner = await open.user("owner");
      const r = await open.app.request("/v1/admin/me", { headers: { authorization: `Bearer ${owner.token}`, ...CONSOLE } });
      expect(r.status).toBe(200);
      expect((await open.auth("/auth/methods")).body.consolePreview).toBe(true);
      // An owner is taken nowhere by themselves; an operator is, there too.
      expect(r.body.providerConsole).toBeUndefined();
      const op = await operator("operations");
      const theirs = await open.app.request("/v1/admin/me", { headers: { authorization: `Bearer ${op.token}` } });
      expect(await theirs.json()).toMatchObject({ type: "operator", providerConsole: "own-sign-in" });
    } finally {
      await open.close();
    }
  });

  it("the classic console's page says that /console/ is there exactly where it is", async () => {
    const dir = mkdtempSync(join(tmpdir(), "console-next-"));
    const seen: Record<string, [boolean, number]> = {};
    for (const [name, preview, file] of [["platform, not built", "platform", false], ["off", "false", true], ["platform", "platform", true], ["true", "true", true]] as const) {
      if (file) writeFileSync(join(dir, "index.html"), '<!doctype html><html lang="en"></html>');
      const app = await consoleApp(DB!, { CONSOLE_PREVIEW: preview, SERVE_CONSOLE: "true", CONSOLE_NEXT_DIST_DIR: dir }, { keepSchema: true });
      try {
        const classic = await (await app.app.request("/admin/")).text();
        seen[name] = [/<html\b[^>]* data-new-console=""/.test(classic), (await app.app.request("/console/")).status];
      } finally {
        await app.close();
      }
    }
    expect(seen).toEqual({ "platform, not built": [false, 404], off: [false, 404], platform: [true, 200], true: [true, 200] });
  });

  it("changes nothing where the new console is off, or cannot sign in (production on plain http)", async () => {
    const op = await operator("operations");
    for (const [env, status] of [[{ CONSOLE_PREVIEW: "false" }, 404], [{ CONSOLE_PREVIEW: "platform", NODE_ENV: "production", PUBLIC_BASE_URL: "http://console.internal.example" }, 403]] as [Record<string, string>, number][]) {
      const app = await consoleApp(DB!, env, { keepSchema: true });
      try {
        const me = await app.app.request("/v1/admin/me", { headers: { authorization: `Bearer ${op.token}` } }).then((r) => r.json() as Promise<any>);
        expect([env, me.type, me.providerConsole]).toEqual([env, "operator", undefined]);
        const origin = env.PUBLIC_BASE_URL ?? "https://console.example.com";
        const over = await app.app.request("/auth/console-session/handover", { method: "POST", headers: { authorization: `Bearer ${op.token}`, "content-type": "application/json", origin, ...CONSOLE }, body: "{}" });
        expect([env, over.status, over.headers.get("set-cookie")]).toEqual([env, status, null]);
      } finally {
        await app.close();
      }
    }
  });
});
