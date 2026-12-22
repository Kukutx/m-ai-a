/**
 * CONSOLE_PREVIEW=platform: the new console for the provider's operators and the support sessions they open only.
 * On a real database (TEST_DATABASE_URL; the schema is dropped and recreated): a customer's own owner or admin key is
 * refused there (and the console sends them to the classic one), with nothing of their sign-in used up and no session
 * left; the classic console works as with the preview off; an operator signs in into the browser's cookie, which
 * survives a reload and ends as every other session; and an operator and a support session use the new console.
 */
import type { PlatformRole } from "@m-ai-a/protocol";
import { Secret, TOTP } from "otpauth";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { createLoginCode, redeemLoginCode } from "../src/auth/console.js";
import { createCookieSession } from "../src/auth/cookieSession.js";
import { recoveryCodesLeft, recoveryKeys, replaceRecoveryCodes } from "../src/auth/recoveryCodes.js";
import { newTotpSecret } from "../src/auth/totp.js";
import { createTenant } from "../src/db/store.js";
import { loadConfig } from "../src/config.js";
import { backgroundIdle } from "../src/lib/background.js";
import { encrypt } from "../src/lib/crypto.js";
import { createOperator, removeOperator, updateOperator } from "../src/platform/operators.js";
import { ensurePlatformOrganization } from "../src/platform/organization.js";
import { consoleApp, type ConsoleApp } from "./fixtures/consoleApp.js";
import { COOKIE_NAME, cookieClient, cookieOf, PW, type Someone, type Tab } from "./fixtures/consoleCookie.js";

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

  it("keeps the classic console as with the preview off: nothing offered, no session moved into the browser's cookie", async () => {
    const methods = await t.auth("/auth/methods");
    expect(methods.status).toBe(200);
    expect(methods.body.consolePreview).toBeUndefined();
    const owner = await t.user("owner");
    // A classic session, an operator's included, is never handed over here: the page signs in by itself.
    for (const bearer of [owner.token, (await operator("operations")).token, t.adminKey]) {
      const over = await c.page(null, "POST", "/auth/console-session/handover", { body: {}, h: { authorization: `Bearer ${bearer}` } });
      expect([over.status, over.headers.get("set-cookie")]).toEqual([404, null]);
    }
    const classic = await call(owner.token, "GET", "/v1/admin/me", {});
    expect([classic.status, classic.body.type]).toEqual([200, "user"]);
    expect((await call(t.adminKey, "GET", "/v1/admin/assistants", {})).status).toBe(200);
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

  it("gives no cookie and no session to a customer's person: refused at the end, with nothing of theirs used up", async () => {
    // Without a second factor: at the password. With one: only after it, so the password alone says nothing.
    const editor = await customerPerson("editor", false);
    const plain = await c.signInAnswer(editor);
    expect([plain.status, reasonOf(plain), plain.headers.get("set-cookie")]).toEqual([403, "console_platform_only", null]);

    const owner = await customerPerson("owner", true);
    const first = await c.page(null, "POST", "/auth/password", { body: { email: owner.email, password: PW } });
    expect(first.body).toMatchObject({ next: "second-factor", methods: ["totp", "recovery"] });
    const steps = [await c.freshCode(owner.id, owner.secret!), owner.codes[0]!];
    const step = async () => (await t.sql<{ totp_last_step: string | null }[]>`SELECT totp_last_step FROM console_users WHERE id = ${owner.id}`)[0]!.totp_last_step;
    const before = await step();
    for (const code of steps) {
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

  it("ends the operator's session as every other: expired, unused, revoked elsewhere, disabled, removed", async () => {
    const ways: [string, (x: Awaited<ReturnType<typeof signedIn>>) => Promise<unknown>][] = [
      ["expired", ({ who }) => t.sql`UPDATE console_sessions SET expires_at = now() - interval '1 second' WHERE user_id = ${who.id}`],
      ["unused", ({ who }) => t.sql`UPDATE console_sessions SET last_seen_at = now() - interval '61 minutes' WHERE user_id = ${who.id}`],
      ["revoked", async ({ who }) => expect((await c.admin(await c.signIn(who), "DELETE", "/me/sessions")).body).toEqual({ ended: 1 })],
      ["disabled", ({ who }) => t.sql.begin((tx) => updateOperator(tx, platformId, who.id, { disabled: true }))],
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
    // Another role holds from the next call, on the same session. (The provider's own organization cannot be suspended.)
    const x = await signedIn();
    await t.sql.begin((tx) => updateOperator(tx, platformId, x.who.id, { role: "viewer" }));
    expect((await provider(x.tab, "POST", "/tenants", { name: "Not a viewer's" })).status).toBe(403);
    expect((await provider(x.tab, "GET", "/tenants")).status).toBe(200);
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
    } finally {
      await open.close();
    }
  });
});
