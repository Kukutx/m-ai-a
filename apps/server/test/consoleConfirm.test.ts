/**
 * Confirming again before a new way in (ADR 0008), against Postgres (TEST_DATABASE_URL; the schema is dropped and
 * recreated): on a console session in the browser's cookie, the marked calls are refused until the person confirms with
 * a proof a script cannot repeat; the proof is bound to the session and the exact request, lasts two minutes and is
 * used once; requests in Authorization are never asked.
 */
import { afterAll, beforeAll, beforeEach, describe, expect, it } from "vitest";
import { generateAdminKey } from "../src/auth/adminKey.js";
import { insertAdminKey } from "../src/db/store.js";
import { confirmWith } from "../src/http/consoleSession.js";
import { backgroundIdle } from "../src/lib/background.js";
import { sha256 } from "../src/lib/crypto.js";
import { consoleApp, type ConsoleApp } from "./fixtures/consoleApp.js";
import { cookieClient, PW } from "./fixtures/consoleCookie.js";

const DB = process.env.TEST_DATABASE_URL;

describe.skipIf(!DB)("confirming again on a console session in the browser (postgres)", () => {
  let t: ConsoleApp;
  let k: ReturnType<typeof cookieClient>;

  beforeAll(async () => {
    t = await consoleApp(DB!, { CONSOLE_PREVIEW: "true" });
    k = cookieClient(t);
  });
  afterAll(async () => {
    await t?.close();
  });
  beforeEach(async () => {
    await backgroundIdle();
  });

  /** The proofs a tab's session holds now. */
  const proofs = (tab: { cookie: string }) =>
    t.sql<{ method: string; path: string }[]>`SELECT method, path FROM console_session_proofs WHERE token_hash = ${sha256(tab.cookie)} ORDER BY id`;
  const refusedFor = (r: { status: number; body: any }, action: string) => {
    expect(r.status, JSON.stringify(r.body)).toBe(403);
    expect(r.body.error.details).toMatchObject({ reason: "confirm_required", action });
  };

  describe("the marked calls", () => {
    it("are refused on a cookie session, each naming its action and the proofs this session can give; in Authorization nothing is asked", async () => {
      const tab = await k.keyTab();
      const w = (await t.admin("POST", "/widgets", { assistantId: (await t.admin("POST", "/assistants", { name: "A" })).body.id, name: "W" })).body.widget;
      const u = await t.user("viewer");
      const ch = (await t.admin("POST", "/widgets", { kind: "channel", assistantId: w.assistantId, name: "Channel", defaultLocale: "en" })).body.widget.id as string;
      expect((await t.admin("PUT", `/widgets/${ch}/channel`, { provider: "simulator", settings: {} })).status).toBe(200);
      const calls: [string, string, unknown, string][] = [
        ["POST", "/keys", { name: "ci" }, "keys.create"],
        ["PUT", "/sso", { issuer: "https://idp.example", clientId: "c" }, "sso.change"],
        ["DELETE", "/sso", undefined, "sso.remove"],
        ["POST", "/users", { email: "new@acme.example", role: "viewer" }, "users.invite"],
        ["POST", `/users/${u.id}/password-link`, { purpose: "reset", send: false }, "users.password-link"],
        ["DELETE", `/users/${u.id}/second-factors`, undefined, "users.second-factor-reset"],
        ["POST", "/widgets", { assistantId: w.assistantId, name: "W2" }, "widgets.create"],
        ["POST", `/widgets/${w.id}/rotate-secret`, undefined, "widgets.identity-secret"],
        ["POST", `/widgets/${ch}/channel/reveal`, undefined, "channels.reveal"],
      ];
      for (const [method, path, body, action] of calls) {
        const r = await k.admin(tab, method, path, body);
        refusedFor(r, action);
        expect(r.body.error.details.methods, path).toEqual(["key"]);
      }
      // Nothing was made, and no proof was spent.
      expect((await t.admin("GET", "/keys")).body.map((x: { name: string }) => x.name)).toEqual(["bootstrap"]);
      expect(await proofs(tab)).toEqual([]);
      // The same calls with the key in Authorization, as before.
      expect((await t.admin("POST", "/keys", { name: "ci" })).status).toBe(201);
      expect((await t.admin("POST", `/widgets/${w.id}/rotate-secret`)).status).toBe(200);
      expect((await t.admin("POST", `/widgets/${ch}/channel/reveal`)).body.generated.secret).toMatch(/\S{16,}/);
    });

    it("gives a channel's values to copy only from the reveal call, once the person confirmed it (1.0.52)", async () => {
      // As text: a Date keeps milliseconds only, and the reveal the test before ended with could count as made after it.
      const [{ since }] = await t.sql<{ since: string }[]>`SELECT clock_timestamp()::text AS since`;
      const tab = await k.keyTab();
      const assistantId = (await t.admin("POST", "/assistants", { name: "Channel" })).body.id;
      const ch = (await t.admin("POST", "/widgets", { kind: "channel", assistantId, name: "Simulator", defaultLocale: "en" })).body.widget.id as string;
      const path = `/widgets/${ch}/channel`;
      const saved = await k.admin(tab, "PUT", path, { provider: "simulator", settings: {} });
      expect(saved.status).toBe(200);
      const secret = (await t.admin("POST", `${path}/reveal`)).body.generated.secret as string;
      expect(secret).toMatch(/\S{16,}/);
      // The connection's answers carry no generated value, on either carrier.
      for (const r of [saved, await k.admin(tab, "GET", path), await t.admin("GET", path), await k.admin(tab, "GET", "/channels")]) {
        expect(r.status).toBe(200);
        expect(JSON.stringify(r.body)).not.toContain(secret);
      }
      refusedFor(await k.admin(tab, "POST", `${path}/reveal`), "channels.reveal");
      expect((await k.confirm(tab, { method: "POST", path: `/v1/admin${path}/reveal`, key: t.adminKey })).status).toBe(204);
      const shown = await k.admin(tab, "POST", `${path}/reveal`);
      expect(shown.status).toBe(200);
      expect(shown.body.generated).toEqual({ secret });
      // The proof is used once.
      refusedFor(await k.admin(tab, "POST", `${path}/reveal`), "channels.reveal");
      // Each reveal that answered is recorded with the channel, and no row holds the value.
      const audit = await t.sql<{ action: string; target_type: string; target_id: string | null; status: number }[]>`
        SELECT action, target_type, target_id, status FROM audit_log WHERE route = ${`/v1/admin/widgets/{id}/channel/reveal`} AND at >= ${since}::text::timestamptz ORDER BY at`;
      expect(audit).toEqual([
        { action: "channels.reveal", target_type: "channels", target_id: ch, status: 200 },
        { action: "channels.reveal", target_type: "channels", target_id: ch, status: 200 },
      ]);
      expect(JSON.stringify(await t.sql`SELECT * FROM audit_log`)).not.toContain(secret);
    });

    it("ask on a change of access only: a raised role or a person enabled again; lowering, renaming, disabling go through", async () => {
      const tab = await k.keyTab();
      const u = await t.user("editor");
      expect((await k.admin(tab, "PATCH", `/users/${u.id}`, { role: "viewer" })).status).toBe(200);
      expect((await k.admin(tab, "PATCH", `/users/${u.id}`, { name: "Ed" })).status).toBe(200);
      expect((await k.admin(tab, "PATCH", `/users/${u.id}`, { disabled: true })).status).toBe(200);
      refusedFor(await k.admin(tab, "PATCH", `/users/${u.id}`, { disabled: false }), "users.grant");
      refusedFor(await k.admin(tab, "PATCH", `/users/${u.id}`, { role: "admin" }), "users.grant");
      const [row] = await t.sql<{ role: string; disabled: boolean }[]>`SELECT role, disabled FROM console_users WHERE id = ${u.id}`;
      expect(row).toEqual({ role: "viewer", disabled: true });
      // Settings: passwords on or off asks; other settings, or the same value, do not.
      expect((await k.admin(tab, "PATCH", "/settings", { weeklyDigest: false })).status).toBe(200);
      expect((await k.admin(tab, "PATCH", "/settings", { localPasswords: true })).status).toBe(200);
      await t.sql`UPDATE tenants SET local_passwords = false WHERE id = ${t.tenantId}`;
      try {
        refusedFor(await k.admin(tab, "PATCH", "/settings", { localPasswords: true }), "settings.local-passwords");
        const [p] = await t.sql<{ local_passwords: boolean }[]>`SELECT local_passwords FROM tenants WHERE id = ${t.tenantId}`;
        expect(p!.local_passwords).toBe(false);
        // Confirmed: it goes through.
        expect((await k.confirm(tab, { method: "PATCH", path: "/v1/admin/settings", body: { localPasswords: true }, key: t.adminKey })).status).toBe(204);
        expect((await k.admin(tab, "PATCH", "/settings", { localPasswords: true })).status).toBe(200);
      } finally {
        await t.sql`UPDATE tenants SET local_passwords = true WHERE id = ${t.tenantId}`;
      }
    });

    it("ask when a person gets more sites (every site, or a site not had), as for a raised role; fewer sites go through", async () => {
      const tab = await k.keyTab();
      const assistantId = (await t.admin("POST", "/assistants", { name: "Sites" })).body.id;
      const [w1, w2, w3] = await Promise.all(["S1", "S2", "S3"].map(async (name) => (await t.admin("POST", "/widgets", { assistantId, name })).body.widget.id as string));
      const u = await t.user("agent");
      const sites = async () => (await t.sql<{ widget_scope: string[] | null }[]>`SELECT widget_scope FROM console_users WHERE id = ${u.id}`)[0]!.widget_scope;

      // Fewer sites: from every site to some, and from some to fewer.
      expect((await k.admin(tab, "PATCH", `/users/${u.id}`, { widgetScope: [w1, w2] })).status).toBe(200);
      expect((await k.admin(tab, "PATCH", `/users/${u.id}`, { widgetScope: [w1] })).status).toBe(200);
      expect((await k.admin(tab, "PATCH", `/users/${u.id}`, { widgetScope: [w1], name: "Same sites" })).status).toBe(200);
      expect(await sites()).toEqual([w1]);

      // More sites: one added, one swapped for another, every site.
      refusedFor(await k.admin(tab, "PATCH", `/users/${u.id}`, { widgetScope: [w1, w2] }), "users.grant");
      refusedFor(await k.admin(tab, "PATCH", `/users/${u.id}`, { widgetScope: [w3] }), "users.grant");
      refusedFor(await k.admin(tab, "PATCH", `/users/${u.id}`, { widgetScope: null }), "users.grant");
      expect(await sites()).toEqual([w1]);
      // In Authorization nothing is asked; confirmed on the cookie, it goes through.
      expect((await t.admin("PATCH", `/users/${u.id}`, { widgetScope: [w1, w2] })).status).toBe(200);
      const all = { method: "PATCH", path: `/v1/admin/users/${u.id}`, body: { widgetScope: null } };
      expect((await k.confirm(tab, { ...all, key: t.adminKey })).status).toBe(204);
      expect((await k.admin(tab, "PATCH", `/users/${u.id}`, all.body)).status).toBe(200);
      expect(await sites()).toBeNull();

      // A role that reaches every site keeps the stored sites unused; back to a limited role, they apply again: fewer.
      expect((await t.admin("PATCH", `/users/${u.id}`, { widgetScope: [w1] })).status).toBe(200);
      expect((await t.admin("PATCH", `/users/${u.id}`, { role: "admin" })).status).toBe(200);
      expect((await k.admin(tab, "PATCH", `/users/${u.id}`, { role: "agent" })).status).toBe(200);
      expect(await sites()).toEqual([w1]);
    });
  });

  describe("a proof", () => {
    it("is for this exact request, once: the key's session confirms with its own key", async () => {
      const tab = await k.keyTab();
      const other = generateAdminKey();
      await insertAdminKey(t.sql, t.tenantId, "other", other.hash, other.prefix);
      const request = { method: "POST", path: "/v1/admin/keys", body: { name: "deploy", scopes: ["admin"] } };
      for (const key of [undefined, "ga_admin_wrong", other.key]) {
        const r = await k.confirm(tab, { ...request, ...(key ? { key } : {}) });
        expect(r.status, String(key).slice(0, 12)).toBe(403);
        expect(r.body.error.details).toMatchObject({ reason: "step_up", methods: ["key"] });
      }
      expect((await k.confirm(tab, { ...request, key: t.adminKey })).status).toBe(204);
      // Another body, path or method is not this proof.
      refusedFor(await k.admin(tab, "POST", "/keys", { name: "deploy", scopes: ["mcp"] }), "keys.create");
      refusedFor(await k.admin(tab, "POST", "/users", { email: "deploy@acme.example", role: "viewer" }), "users.invite");
      // The same value spelled differently is the same request.
      const made = await k.admin(tab, "POST", "/keys", { scopes: ["admin"], name: "deploy" });
      expect(made.status, JSON.stringify(made.body)).toBe(201);
      expect(made.body.key).toMatch(/^ga_admin_/);
      expect(await proofs(tab)).toEqual([]);
      refusedFor(await k.admin(tab, "POST", "/keys", request.body), "keys.create");
      // The query is part of the path; another method on the same path is another request.
      expect((await k.confirm(tab, { method: "POST", path: "/v1/admin/keys?for=ci", body: { name: "q" }, key: t.adminKey })).status).toBe(204);
      refusedFor(await k.admin(tab, "POST", "/keys", { name: "q" }), "keys.create");
      expect((await k.admin(tab, "POST", "/keys?for=ci", { name: "q" })).status).toBe(201);
      expect((await k.confirm(tab, { method: "PUT", path: "/v1/admin/sso", key: t.adminKey })).status).toBe(204);
      refusedFor(await k.admin(tab, "DELETE", "/sso"), "sso.remove");
    });

    it("binds the body the route reads: a marked call's body in another type than JSON is refused before any proof is used", async () => {
      const tab = await k.keyTab();
      const v = await t.user("viewer");
      // A proof for each request with no body, then the body sent as text or as a form (the route would parse it as JSON).
      const calls = [
        ["POST", "/v1/admin/keys", { name: "as-text", scopes: ["admin"] }],
        ["PATCH", `/v1/admin/users/${v.id}`, { role: "owner" }],
      ] as const;
      for (const [method, path, body] of calls) {
        expect((await k.confirm(tab, { method, path, key: t.adminKey })).status).toBe(204);
        for (const type of ["text/plain;charset=UTF-8", "application/x-www-form-urlencoded"]) {
          const r = await k.page(tab.cookie, method, path, { id: tab.id, body, h: { "content-type": type } });
          expect(r.status, `${method} ${path} as ${type}`).toBe(415);
          expect(r.body.error.details.reason).toBe("json_required");
        }
      }
      expect((await t.admin("GET", "/keys")).body.map((x: { name: string }) => x.name)).not.toContain("as-text");
      const [row] = await t.sql<{ role: string }[]>`SELECT role FROM console_users WHERE id = ${v.id}`;
      expect(row!.role).toBe("viewer");
      // Neither proof was used; a call that reads no body still goes through without one.
      expect(await proofs(tab)).toHaveLength(2);
      expect((await k.admin(tab, "PATCH", `/users/${v.id}`, { name: "Vi" })).status).toBe(200);
      // In Authorization nothing changes: a body in another type is read as before.
      const plain = await t.app.request("/v1/admin/keys", {
        method: "POST",
        headers: { authorization: `Bearer ${t.adminKey}`, "content-type": "text/plain;charset=UTF-8", "x-forwarded-for": "198.51.100.9" },
        body: JSON.stringify({ name: "as-text-bearer" }),
      });
      expect(plain.status).toBe(201);
    });

    it("belongs to its session: another tab's session cannot spend it", async () => {
      const a = await k.keyTab();
      const b = await k.keyTab();
      expect((await k.confirm(a, { method: "POST", path: "/v1/admin/keys", body: { name: "x" }, key: t.adminKey })).status).toBe(204);
      refusedFor(await k.admin(b, "POST", "/keys", { name: "x" }), "keys.create");
      expect(await proofs(a)).toEqual([{ method: "POST", path: "/v1/admin/keys" }]);
      // Signing out ends the session and its proofs with it.
      expect((await k.admin(a, "POST", "/logout")).status).toBe(204);
      expect(await proofs(a)).toEqual([]);
    });

    it("lasts two minutes", async () => {
      const tab = await k.keyTab();
      expect((await k.confirm(tab, { method: "POST", path: "/v1/admin/keys", body: { name: "late" }, key: t.adminKey })).status).toBe(204);
      const [{ seconds }] = await t.sql<{ seconds: number }[]>`SELECT extract(epoch FROM expires_at - now())::int AS seconds FROM console_session_proofs WHERE token_hash = ${sha256(tab.cookie)}`;
      expect(seconds).toBeGreaterThan(110);
      expect(seconds).toBeLessThanOrEqual(120);
      await t.sql`UPDATE console_session_proofs SET expires_at = now() - interval '1 second' WHERE token_hash = ${sha256(tab.cookie)}`;
      refusedFor(await k.admin(tab, "POST", "/keys", { name: "late" }), "keys.create");
    });

    it("is spent once when two requests race for it", async () => {
      const tab = await k.keyTab();
      expect((await k.confirm(tab, { method: "POST", path: "/v1/admin/keys", body: { name: "race" }, key: t.adminKey })).status).toBe(204);
      const [a, b] = await Promise.all([k.admin(tab, "POST", "/keys", { name: "race" }), k.admin(tab, "POST", "/keys", { name: "race" })]);
      expect([a.status, b.status].sort()).toEqual([201, 403]);
      expect(await t.sql`SELECT 1 FROM admin_keys WHERE name = 'race'`).toHaveLength(1);
    });

    it("is given back when the call fails, so the person need not confirm again for the corrected request", async () => {
      const tab = await k.keyTab();
      const taken = await t.user("viewer", "taken@acme.example");
      expect(taken.id).toBeTruthy();
      const invite = { email: "taken@acme.example", role: "viewer" };
      expect((await k.confirm(tab, { method: "POST", path: "/v1/admin/users", body: invite, key: t.adminKey })).status).toBe(204);
      const expiry = () => t.sql<{ expires_at: Date }[]>`SELECT expires_at FROM console_session_proofs WHERE token_hash = ${sha256(tab.cookie)} AND path = '/v1/admin/users'`;
      const given = await expiry();
      const r = await k.admin(tab, "POST", "/users", invite);
      expect(r.status).toBe(409);
      expect(await proofs(tab)).toEqual([{ method: "POST", path: "/v1/admin/users" }]);
      // With its own two minutes, not new ones.
      expect(await expiry()).toEqual(given);
      // Taken under the handler's lock: a change refused there rolls the proof back with it (passwords off needs single sign-on).
      const off = { localPasswords: false };
      expect((await k.confirm(tab, { method: "PATCH", path: "/v1/admin/settings", body: off, key: t.adminKey })).status).toBe(204);
      const refused = await k.admin(tab, "PATCH", "/settings", off);
      expect(refused.status).toBe(409);
      expect(refused.body.error.details.reason).toBe("sso_required");
      expect(await proofs(tab)).toEqual([{ method: "POST", path: "/v1/admin/users" }, { method: "PATCH", path: "/v1/admin/settings" }]);
    });

    it("is not asked of, and cannot be given by, a request in Authorization", async () => {
      const count = async () => (await t.sql<{ n: number }[]>`SELECT count(*)::int AS n FROM console_session_proofs`)[0]!.n;
      const before = await count();
      const r = await t.admin("POST", "/session/confirm", { method: "POST", path: "/v1/admin/keys", body: { name: "x" }, key: t.adminKey });
      expect(r.status).toBe(409);
      expect(r.body.error.details.reason).toBe("cookie_only");
      expect(await count()).toBe(before);
    });
  });

  describe("what a person confirms with", () => {
    it("a person with an authenticator app: a code, never the password alone", async () => {
      const p = await k.person("admin");
      const tab = await k.handedOver(p.bearer);
      const invite = { email: "someone@acme.example", role: "viewer" };
      const r = await k.admin(tab, "POST", "/users", invite);
      refusedFor(r, "users.invite");
      expect(r.body.error.details.methods).toEqual(["totp"]);
      const about = { method: "POST", path: "/v1/admin/users", body: invite };
      const pw = await k.confirm(tab, { ...about, password: PW });
      expect(pw.status).toBe(403);
      expect(pw.body.error.details).toMatchObject({ reason: "step_up", methods: ["totp"] });
      const wrong = await k.confirm(tab, { ...about, code: "000000" });
      expect([wrong.status, wrong.body.error.details]).toEqual([403, { reason: "step_up", cause: "code_wrong", methods: ["totp"] }]);
      expect((await k.confirm(tab, { ...about, code: await k.freshCode(p.id, p.secret!), password: PW })).status).toBe(204);
      expect((await k.admin(tab, "POST", "/users", invite)).status).toBe(201);
    });

    it("a person without a second factor: the password; a code is no proof", async () => {
      const p = await k.person("editor");
      const tab = await k.handedOver(p.bearer);
      const about = { method: "POST", path: "/v1/admin/assistants", body: { name: "x" } };
      expect((await k.confirm(tab, { ...about, code: "123456" })).status).toBe(403);
      expect((await k.confirm(tab, { ...about, password: "wrong password here" })).status).toBe(403);
      expect((await k.confirm(tab, { ...about, password: PW })).status).toBe(204);
    });

    it("records each proof given and each refused, never the proof itself; the confirm call and the keep-alive leave no other entry", async () => {
      const p = await k.person("editor");
      const tab = await k.handedOver(p.bearer);
      const about = { method: "POST", path: "/v1/admin/assistants", body: { name: "x" } };
      await k.confirm(tab, { ...about, password: "wrong password here" });
      await k.confirm(tab, { ...about, password: PW });
      expect((await k.admin(tab, "POST", "/session/keep-alive")).status).toBe(204);
      const rows = await t.sql<{ action: string; changes: any }[]>`SELECT action, changes FROM audit_log WHERE actor_id = ${p.id} AND action LIKE 'auth.step-up%' ORDER BY at`;
      expect(rows).toEqual([
        { action: "auth.step-up-denied", changes: { check: "password", action: "confirm POST /v1/admin/assistants" } },
        { action: "auth.step-up", changes: { proof: "password", method: "POST", path: "/v1/admin/assistants" } },
      ]);
      expect(await t.sql`SELECT action FROM audit_log WHERE route LIKE '/v1/admin/session/%' AND action NOT LIKE 'auth.step-up%'`).toEqual([]);
      const all = JSON.stringify(await t.sql`SELECT changes FROM audit_log WHERE actor_id = ${p.id}`);
      expect(all).not.toContain(PW);
      // A key's session: recorded as the key, without the key.
      const kt = await k.keyTab();
      await k.confirm(kt, { method: "POST", path: "/v1/admin/keys", body: { name: "z" }, key: t.adminKey });
      const [kr] = await t.sql<{ actor_type: string; changes: any }[]>`SELECT actor_type, changes FROM audit_log WHERE action = 'auth.step-up' AND actor_type = 'api_key' ORDER BY at DESC LIMIT 1`;
      expect(kr).toEqual({ actor_type: "api_key", changes: { proof: "key", method: "POST", path: "/v1/admin/keys" } });
      expect(JSON.stringify(await t.sql`SELECT changes FROM audit_log`)).not.toContain(t.adminKey);
    });
  });

  it("names the proofs each session can give: a key, a code with an app, else the password; none for single sign-on or a passkey alone in this version", () => {
    const none = { password_hash: null, totp_secret_enc: null, has_passkey: false };
    const pw = { ...none, password_hash: "phc" };
    expect(confirmWith({ method: "key" }, null)).toEqual(["key"]);
    expect(confirmWith({ method: "password" }, pw)).toEqual(["password"]);
    expect(confirmWith({ method: "password" }, { ...pw, totp_secret_enc: "enc" })).toEqual(["totp"]);
    expect(confirmWith({ method: "password" }, { ...pw, totp_secret_enc: "enc", has_passkey: true })).toEqual(["totp"]);
    expect(confirmWith({ method: "password" }, { ...pw, has_passkey: true })).toEqual([]);
    expect(confirmWith({ method: "password" }, none)).toEqual([]);
    expect(confirmWith({ method: "password" }, null)).toEqual([]);
    expect(confirmWith({ method: "sso" }, pw)).toEqual([]);
    expect(confirmWith({ method: "sso" }, { ...pw, totp_secret_enc: "enc" })).toEqual([]);
  });

  describe("the person's own sign-in settings on a cookie session", () => {
    it("with an authenticator app: a code, not the password alone; in Authorization as before", async () => {
      const p = await k.person("editor", { totp: true });
      const tab = await k.handedOver(p.bearer);
      const pw = await k.admin(tab, "POST", "/me/recovery-codes", { current: PW });
      expect(pw.status).toBe(403);
      expect(pw.body.error.details).toMatchObject({ reason: "step_up", methods: ["totp"] });
      expect((await k.admin(tab, "POST", "/me/recovery-codes", { code: await k.freshCode(p.id, p.secret!) })).status).toBe(200);
      // The password: the current one and a code.
      const change = { current: PW, password: "another quiet bookshelf here" };
      expect((await k.admin(tab, "PUT", "/me/password", change)).status).toBe(403);
      expect((await k.admin(tab, "PUT", "/me/password", { ...change, current: "not my password at all", code: await k.freshCode(p.id, p.secret!) })).status).toBe(403);
      expect((await k.admin(tab, "PUT", "/me/password", { ...change, code: await k.freshCode(p.id, p.secret!) })).status).toBe(204);
      // A classic session of the same person: the password alone, as before.
      const classic = await t.auth("/auth/password", { email: p.email, password: change.password }, { ip: k.ip() });
      const step = classic.body.next === "second-factor"
        ? await t.auth("/auth/second-factor", { pending: classic.body.pending, code: await k.freshCode(p.id, p.secret!) }, { ip: k.ip() })
        : classic;
      expect((await t.call(step.body.token, "POST", "/me/recovery-codes", { current: change.password })).status).toBe(200);
    });

    it("with an authenticator app: every route that asks takes a code, not the password", async () => {
      const p = await k.person("editor", { totp: true });
      const tab = await k.handedOver(p.bearer);
      await t.sql`INSERT INTO console_passkeys (id, user_id, credential_id, public_key, counter, rp_id, name) VALUES ('psk_mine', ${p.id}, 'cred-mine', '\\x00', 0, 'console.example.com', 'Laptop')`;
      for (const [method, path] of [["POST", "/me/totp"], ["DELETE", "/me/totp"], ["POST", "/me/passkeys/options"], ["DELETE", "/me/passkeys/psk_mine"]] as const) {
        const r = await k.admin(tab, method, path, { current: PW });
        expect(r.status, `${method} ${path}`).toBe(403);
        expect(r.body.error.details, path).toMatchObject({ reason: "step_up", methods: ["totp"] });
      }
    });

    it("without a second factor: the password", async () => {
      const p = await k.person("editor");
      const tab = await k.handedOver(p.bearer);
      expect((await k.admin(tab, "PUT", "/me/password", { current: PW, password: "another quiet bookshelf here" })).status).toBe(204);
    });

    it("with a passkey as the only factor: not in this version", async () => {
      const p = await k.person("editor");
      const tab = await k.handedOver(p.bearer);
      await t.sql`INSERT INTO console_passkeys (id, user_id, credential_id, public_key, counter, rp_id, name) VALUES ('psk_only', ${p.id}, 'cred-only', '\\x00', 0, 'console.example.com', 'Laptop')`;
      const r = await k.admin(tab, "PUT", "/me/password", { current: PW, password: "another quiet bookshelf here" });
      expect(r.status).toBe(409);
      expect(r.body.error.details.reason).toBe("confirm_unavailable");
      expect((await k.confirm(tab, { method: "POST", path: "/v1/admin/assistants", body: { name: "x" }, password: PW })).status).toBe(409);
    });
  });
});
