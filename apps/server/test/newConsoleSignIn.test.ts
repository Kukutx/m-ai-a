/**
 * Signing in from the new console ends in the browser's cookie (ADR 0008, 1.0.57), against Postgres (TEST_DATABASE_URL;
 * the schema is dropped and recreated), on every way a password sign-in ends: no token in any answer, the cookie's flags,
 * the checks of a call that sets it (another website, a form, plain http), a sign-in that goes on only where it started,
 * and the classic console and scripts exactly as before. Then what a tab relies on: a reload, a second tab, signing out
 * in one of them. The provider's console (CONSOLE_PREVIEW=platform) is in consolePlatformMode.test.ts.
 */
import { afterAll, beforeAll, beforeEach, describe, expect, it } from "vitest";
import { issueLink } from "../src/auth/links.js";
import { newTotpSecret } from "../src/auth/totp.js";
import { backgroundIdle } from "../src/lib/background.js";
import { encrypt, sha256 } from "../src/lib/crypto.js";
import { randomToken } from "../src/lib/ids.js";
import { consoleApp, ORIGIN, type ConsoleApp } from "./fixtures/consoleApp.js";
import { codeOf, cookieClient, cookieOf, PW, type Res, type Someone } from "./fixtures/consoleCookie.js";

const DB = process.env.TEST_DATABASE_URL;
const reasonOf = (r: { body: any }) => r.body?.error?.details?.reason ?? null;
/** Nothing in the answer opens a session by itself: neither kind of token, in any field. */
const noToken = (r: Res) => {
  expect(r.body.token).toBeUndefined();
  expect(JSON.stringify(r.body)).not.toMatch(/ga_c[cs]_/);
};

describe.skipIf(!DB)("signing in from the new console (postgres)", () => {
  let t: ConsoleApp;
  let c: ReturnType<typeof cookieClient>;

  beforeAll(async () => {
    t = await consoleApp(DB!, { CONSOLE_PREVIEW: "true" });
    c = cookieClient(t);
  });
  afterAll(async () => {
    await t?.close();
  });
  beforeEach(async () => {
    await backgroundIdle();
  });

  /** A person with a password, and an authenticator app when `app`; nobody signed in yet. */
  async function someone(role: "owner" | "admin" | "editor" | "viewer" = "editor", app = false): Promise<Someone> {
    const u = await t.user(role);
    const secret = app ? newTotpSecret() : null;
    await t.sql`
      UPDATE console_users SET password_hash = ${await t.passwords.hash(PW)},
        totp_secret_enc = ${secret ? encrypt(t.s.secretsKey, secret) : null}, totp_confirmed_at = ${secret ? new Date() : null}
      WHERE id = ${u.id}`;
    await t.sql`DELETE FROM console_sessions WHERE user_id = ${u.id}`;
    return { id: u.id, email: u.email, secret };
  }
  const sessionsOf = (id: string) => t.sql<{ carrier: string; method: string; factor: string | null; public_id: string; hours: number }[]>`
    SELECT carrier, method, factor, public_id, round(extract(epoch FROM expires_at - created_at) / 3600)::int AS hours FROM console_sessions WHERE user_id = ${id} ORDER BY created_at`;
  const password = (who: Someone, o: { cookie?: string | null; h?: Record<string, string | null> } = {}) =>
    c.page(o.cookie ?? null, "POST", "/auth/password", { body: { email: who.email, password: PW }, h: o.h });
  const secondStep = (pending: string, code: string, h: Record<string, string | null> = {}) => c.page(null, "POST", "/auth/second-factor", { body: { pending, code }, h });

  // ---------------------------------------------------------------- how a sign-in ends

  it("ends in the cookie, with its flags, and names the session: the token is in no answer", async () => {
    const who = await someone();
    const r = await password(who);
    expect([r.status, r.body.next]).toEqual([200, "done"]);
    noToken(r);
    expect(r.headers.get("set-cookie")).toMatch(/^__Host-ga_console=ga_cc_[\w-]{43}; Path=\/; HttpOnly; Secure; SameSite=Strict$/);
    expect(r.headers.get("cache-control")).toBe("no-store");
    expect(r.body.user).toMatchObject({ id: who.id, email: who.email });
    expect(r.body.session).toMatchObject({ method: "password", factor: null, idleMinutes: 60, tenantId: t.tenantId, confirmWith: ["password"], actor: { type: "user", id: who.id, role: "editor" } });
    expect(await sessionsOf(who.id)).toEqual([{ carrier: "cookie", method: "password", factor: null, public_id: r.body.session.id, hours: t.s.cfg.CONSOLE_SESSION_HOURS }]);
    const tab = { cookie: cookieOf(r)!, id: r.body.session.id as string };
    expect((await c.admin(tab, "GET", "/me")).body).toMatchObject({ type: "user", id: who.id });
    const [login] = await t.sql<{ changes: unknown }[]>`SELECT changes FROM audit_log WHERE action = 'auth.login' AND actor_id = ${who.id}`;
    expect(login!.changes).toEqual({ method: "password", factor: null, carrier: "cookie" });
  });

  it("asks for the second factor first: no cookie before it, none for a wrong code, one after the right code", async () => {
    const who = await someone("owner", true);
    const first = await password(who);
    expect(first.body).toMatchObject({ next: "second-factor", methods: ["totp"] });
    const wrong = await secondStep(first.body.pending, "000000");
    expect([wrong.status, reasonOf(wrong)]).toEqual([401, "code_wrong"]);
    for (const r of [first, wrong]) expect(r.headers.get("set-cookie")).toBeNull();
    expect(await sessionsOf(who.id)).toEqual([]);

    const done = await secondStep(first.body.pending, await c.freshCode(who.id, who.secret!));
    expect(done.body).toMatchObject({ next: "done", session: { factor: "totp", confirmWith: ["totp"] } });
    noToken(done);
    expect(cookieOf(done)).not.toBeNull();
    // Used once: the same pending sign-in opens no second session.
    const again = await secondStep(first.body.pending, await c.freshCode(who.id, who.secret!));
    expect([again.status, again.headers.get("set-cookie")]).toEqual([410, null]);
  });

  it("ends in the cookie after the set-up of an authenticator app, postponing it, and a set-password link", async () => {
    const owner = await someone("owner");
    const first = await password(owner);
    expect(first.body.next).toBe("setup");
    const setup = await c.page(null, "POST", "/auth/setup/totp", { body: { pending: first.body.pending } });
    expect(setup.status).toBe(200);
    const done = await c.page(null, "POST", "/auth/setup/totp/confirm", { body: { pending: first.body.pending, code: codeOf(setup.body.secret) } });
    expect(done.body).toMatchObject({ next: "done", session: { factor: "totp" } });
    expect(done.body.recoveryCodes.length).toBeGreaterThan(5);
    noToken(done);
    expect(cookieOf(done)).not.toBeNull();

    const later = await someone("admin");
    await t.sql`UPDATE console_users SET second_factor_due_at = now() + interval '3 days' WHERE id = ${later.id}`;
    const step = await password(later);
    expect(step.body).toMatchObject({ next: "setup", postponable: true });
    const postponed = await c.page(null, "POST", "/auth/setup/postpone", { body: { pending: step.body.pending } });
    expect(postponed.body).toMatchObject({ next: "done", session: { factor: null } });
    noToken(postponed);
    expect(cookieOf(postponed)).not.toBeNull();

    const invited = await someone("viewer");
    const link = await issueLink(t.sql, invited.id, "reset", "forgot-password");
    const set = await c.page(null, "POST", "/auth/password-link", { body: { token: link.token, password: "another quiet shelf by the window" } });
    expect(set.body).toMatchObject({ next: "done", session: { method: "password", actor: { id: invited.id } } });
    noToken(set);
    expect(cookieOf(set)).not.toBeNull();
  });

  it("ends the session of the cookie it replaces, whoever's it was, and of a planted second one", async () => {
    const a = await someone();
    const b = await someone();
    const first = await c.signIn(a);
    const second = await c.signIn(b, first.cookie);
    expect(await sessionsOf(a.id)).toEqual([]);
    // The tab left on the first person cannot write as the second: it learns who is here now.
    const late = await c.admin({ cookie: second.cookie, id: first.id }, "POST", "/assistants", { name: "x" });
    expect([late.status, reasonOf(late), late.body.error.details.session.actor.id]).toEqual([409, "session_changed", b.id]);

    const third = await c.signIn(a);
    const both = await password(b, { h: { cookie: `__Host-ga_console=${second.cookie}; __Host-ga_console=${third.cookie}` } });
    expect(both.status).toBe(200);
    expect((await sessionsOf(b.id)).map((s) => s.public_id)).toEqual([both.body.session.id]);
    expect(await sessionsOf(a.id)).toEqual([]);
  });

  // ---------------------------------------------------------------- from elsewhere

  it("refuses a sign-in that another website sends in someone's browser, before counting anything", async () => {
    const who = await someone();
    const cases: [string, Record<string, string | null>, number, string][] = [
      ["another site, by Fetch Metadata", { "sec-fetch-site": "cross-site" }, 403, "fetch_site"],
      ["another host of the same site", { "sec-fetch-site": "same-site" }, 403, "fetch_site"],
      ["another origin", { origin: "https://evil.example" }, 403, "origin"],
      ["a look-alike origin", { origin: `${ORIGIN}.evil.example` }, 403, "origin"],
      ["a sandboxed page", { origin: "null" }, 403, "origin"],
      ["no origin at all", { origin: null }, 403, "origin"],
      ["a form", { "content-type": "text/plain" }, 415, "json_required"],
    ];
    for (const [name, h, status, reason] of cases) {
      const r = await password(who, { h });
      expect([name, r.status, reasonOf(r)]).toEqual([name, status, reason]);
      expect(r.headers.get("set-cookie"), name).toBeNull();
    }
    expect(await sessionsOf(who.id)).toEqual([]);
    const [holds] = await t.sql<{ n: number }[]>`SELECT count(*)::int AS n FROM console_sign_in_holds WHERE subject = ${(await import("../src/http/routes/signIn.js")).signIns(t.s).subject(who.email)}`;
    expect(holds!.n).toBe(0);
  });

  it("sets no cookie without the console header: what another website can send ends in an answer it cannot read", async () => {
    const who = await someone();
    for (const h of [null, "0", "true", ""]) {
      const r = await password(who, { h: { "x-m-ai-a-console": h } });
      expect([h, r.status, r.body.next, typeof r.body.token, r.body.session, r.headers.get("set-cookie")]).toEqual([h, 200, "done", "string", undefined, null]);
    }
    expect((await sessionsOf(who.id)).every((s) => s.carrier === "bearer")).toBe(true);
  });

  it("refuses the sign-in on plain http in production, with nothing looked at, and leaves the classic one", async () => {
    const http = await consoleApp(DB!, { CONSOLE_PREVIEW: "true", NODE_ENV: "production", PUBLIC_BASE_URL: "http://console.internal.example" }, { keepSchema: true });
    try {
      const who = await someone();
      const h = { origin: "http://console.internal.example" };
      const r = await cookieClient(http).page(null, "POST", "/auth/password", { body: { email: who.email, password: PW }, h });
      expect([r.status, reasonOf(r), r.headers.get("set-cookie")]).toEqual([403, "https_required", null]);
      const classic = await http.auth("/auth/password", { email: who.email, password: PW }, { origin: h.origin });
      expect([classic.status, typeof classic.body.token]).toEqual([200, "string"]);
    } finally {
      await http.close();
    }
  });

  // ---------------------------------------------------------------- it goes on where it started

  it("goes on only in the console it started from: a pending sign-in never ends in the other kind of session", async () => {
    const who = await someone("owner", true);
    const outside = { "x-m-ai-a-console": null };
    const here = (await password(who)).body.pending as string;
    const there = (await password(who, { h: outside })).body.pending as string;
    const code = () => c.freshCode(who.id, who.secret!);

    // Started in the new console, finished without its header: no token for whoever took the pending sign-in elsewhere.
    const taken = await secondStep(here, await code(), outside);
    expect([taken.status, reasonOf(taken), taken.body.token]).toEqual([410, "pending_expired", undefined]);
    // Started outside, finished from the new console's page: no cookie for a sign-in somebody else began.
    const planted = await secondStep(there, await code());
    expect([planted.status, reasonOf(planted), planted.headers.get("set-cookie")]).toEqual([410, "pending_expired", null]);
    expect(await sessionsOf(who.id)).toEqual([]);

    // Each still ends where it started: nothing of it was used up.
    expect(cookieOf(await secondStep(here, await code()))).not.toBeNull();
    const classic = await secondStep(there, await code(), outside);
    expect([classic.status, typeof classic.body.token, classic.headers.get("set-cookie")]).toEqual([200, "string", null]);
  });

  it("holds that on every later step, not only the code", async () => {
    const who = await someone("owner");
    const outside = { "x-m-ai-a-console": null };
    const here = (await password(who)).body.pending as string;
    const there = (await password(who, { h: outside })).body.pending as string;
    const steps: [string, Record<string, unknown>][] = [
      ["/auth/setup/totp", {}],
      ["/auth/setup/totp/confirm", { code: "123456" }],
      ["/auth/setup/postpone", {}],
      ["/auth/setup/passkey/options", {}],
      ["/auth/setup/passkey", { response: {}, name: "Key" }],
      ["/auth/passkey/options", {}],
      ["/auth/passkey", { response: {} }],
    ];
    for (const [path, body] of steps) {
      const a = await c.page(null, "POST", path, { body: { pending: here, ...body }, h: outside });
      const b = await c.page(null, "POST", path, { body: { pending: there, ...body } });
      expect([path, a.status, reasonOf(a), b.status, reasonOf(b)]).toEqual([path, 410, "pending_expired", 410, "pending_expired"]);
    }
  });

  // ---------------------------------------------------------------- the browser's tabs

  it("a reload and a second tab find the session; signing out in one of them ends it in both", async () => {
    const who = await someone("admin", true);
    const one = await c.signIn(who);
    // A reload, or a new tab: the page knows nothing and asks.
    const probe = await c.page(one.cookie, "GET", "/auth/console-session");
    expect([probe.status, probe.body.session.id, probe.body.session.actor.id]).toEqual([200, one.id, who.id]);
    const two = { cookie: one.cookie, id: probe.body.session.id as string };
    for (const tab of [one, two]) expect((await c.admin(tab, "GET", "/assistants")).status).toBe(200);

    const out = await c.admin(two, "POST", "/logout");
    expect(out.status).toBe(204);
    expect(out.headers.get("set-cookie")).toMatch(/^__Host-ga_console=; Max-Age=0; Path=\/; HttpOnly; Secure; SameSite=Strict$/);
    // The first tab, even if its cookie were still there.
    const after = await c.admin(one, "GET", "/assistants");
    expect([after.status, reasonOf(after)]).toEqual([401, "session_ended"]);
    expect((await c.page(one.cookie, "GET", "/auth/console-session")).body).toEqual({ session: null });
    expect(await sessionsOf(who.id)).toEqual([]);
  });

  it("the same person signing in again in one tab: the other learns the new session, and reads as them", async () => {
    const who = await someone();
    const one = await c.signIn(who);
    const two = await c.signIn(who, one.cookie);
    const late = await c.admin({ cookie: two.cookie, id: one.id }, "GET", "/me");
    expect([late.status, reasonOf(late), late.body.error.details.session.id]).toEqual([409, "session_changed", two.id]);
    expect(JSON.stringify(late.body)).not.toContain(two.cookie);
    expect((await c.admin(two, "GET", "/me")).status).toBe(200);
  });

  it("a session made by a sign-in ends as every other: expired, unused, revoked elsewhere, disabled, suspended, passwords off", async () => {
    const ends: [string, (id: string) => Promise<unknown>, (() => Promise<unknown>)?][] = [
      ["expired", (id) => t.sql`UPDATE console_sessions SET expires_at = now() - interval '1 second' WHERE user_id = ${id}`],
      ["unused for the idle limit", (id) => t.sql`UPDATE console_sessions SET last_seen_at = now() - interval '61 minutes' WHERE user_id = ${id}`],
      ["disabled", (id) => t.sql`UPDATE console_users SET disabled = true WHERE id = ${id}`],
      ["organization suspended", () => t.sql`UPDATE tenants SET status = 'suspended' WHERE id = ${t.tenantId}`, () => t.sql`UPDATE tenants SET status = 'active' WHERE id = ${t.tenantId}`],
      ["passwords off", () => t.sql`UPDATE tenants SET local_passwords = false WHERE id = ${t.tenantId}`, () => t.sql`UPDATE tenants SET local_passwords = true WHERE id = ${t.tenantId}`],
    ];
    for (const [name, end, undo] of ends) {
      const who = await someone();
      const tab = await c.signIn(who);
      expect((await c.admin(tab, "GET", "/me")).status, name).toBe(200);
      await end(who.id);
      const r = await c.admin(tab, "GET", "/me");
      expect([name, r.status, reasonOf(r)]).toEqual([name, 401, "session_ended"]);
      expect((await c.page(tab.cookie, "GET", "/auth/console-session")).body, name).toEqual({ session: null });
      await undo?.();
    }
    // Revoked: signed out of the other browsers from one of them.
    const who = await someone();
    const lost = await c.signIn(who);
    const mine = await c.signIn(who);
    expect((await c.admin(mine, "DELETE", "/me/sessions")).body).toEqual({ ended: 1 });
    expect(reasonOf(await c.admin(lost, "GET", "/me"))).toBe("session_ended");
    expect((await c.admin(mine, "GET", "/me")).status).toBe(200);
  });

  it("shows the session in My account as this browser's, and opens nothing outside the console with it", async () => {
    const who = await someone();
    const tab = await c.signIn(who);
    const mine = await c.admin(tab, "GET", "/me/security");
    expect(mine.body.sessions).toEqual([expect.objectContaining({ id: tab.id, current: true, browser: true, method: "password" })]);
    // The cookie's token as a bearer, or in the wrong place, is nothing.
    expect((await t.call(tab.cookie, "GET", "/me")).status).toBe(401);
    expect((await t.app.request("/v1/admin/me", { headers: { authorization: "Bearer null", cookie: `__Host-ga_console=${tab.cookie}`, "x-m-ai-a-console": "1", "x-m-ai-a-session": tab.id } })).status).toBe(401);
    // A made-up cookie of the right shape.
    const made = await c.admin({ cookie: `ga_cc_${randomToken(32)}`, id: tab.id }, "GET", "/me");
    expect([made.status, reasonOf(made)]).toEqual([401, "session_ended"]);
    expect((await t.sql`SELECT 1 FROM console_sessions WHERE token_hash = ${sha256(tab.cookie)}`).length).toBe(1);
  });

  it("with the preview off, the console header changes nothing: a bearer token, no cookie", async () => {
    const off = await consoleApp(DB!, {}, { keepSchema: true });
    try {
      const who = await someone();
      const r = await cookieClient(off).page(null, "POST", "/auth/password", { body: { email: who.email, password: PW }, h: { origin: null } });
      expect([r.status, typeof r.body.token, r.body.session, r.headers.get("set-cookie")]).toEqual([200, "string", undefined, null]);
    } finally {
      await off.close();
    }
  });
});
